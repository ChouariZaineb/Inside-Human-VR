/**
 * depthSensing.mjs — Fonctionnalité « depth-sensing » : les objets réels cachent les organes virtuels.
 *
 * Principe (WebGPU) : avant la scène, un plein écran par œil écrit dans le tampon de profondeur la
 * distance RÉELLE mesurée par l'appareil, sans écrire de couleur. Un organe situé derrière la main ou
 * derrière le bord de la table échoue alors au test de profondeur : il disparaît à cet endroit.
 * Aucun matériau de la scène n'est modifié. La profondeur n'est ni enregistrée ni envoyée.
 *
 * Deux sources possibles, selon l'appareil :
 *   - « cpu-optimized » (téléphone, émulateur) : frame.getDepthInformation(view) ;
 *   - « gpu-optimized » (Meta Quest) : texture WebGL, relue en mètres par un petit shader.
 * Repli : sans profondeur, rendu sans occlusion (les organes restent devant).
 */
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { float, positionGeometry, texture, uniform, uv, vec2, vec4 } from 'three/tsl';

/** Calques des yeux : l'occulteur gauche n'est dessiné que pour l'œil gauche (voir XRPresenter). */
const EYE_LAYERS = [ 1, 2 ];
/** Taille de relecture des textures de profondeur GPU. */
const READ_SIZE = 160;

export class DepthSensing {

	constructor( { parent } ) {

		this.active = false;
		/** 'cpu' | 'gpu' | null : source réellement utilisée. */
		this.usage = null;
		/** Images de profondeur reçues (diagnostic et tests). */
		this.frames = 0;
		this.eyes = EYE_LAYERS.map( ( layer ) => createEye( layer ) );
		for ( const eye of this.eyes ) parent.add( eye.mesh );

	}

	init( session, referenceSpace, { binding, gl } = {} ) {

		this.referenceSpace = referenceSpace;
		this.binding = binding;
		this.gl = gl;
		this.frames = 0;
		this.active = Boolean( session.enabledFeatures?.includes( 'depth-sensing' ) );
		this.usage = this.active ? ( session.depthUsage === 'gpu-optimized' ? 'gpu' : 'cpu' ) : null;

	}

	update( frame ) {

		if ( ! this.active ) return;
		const viewer = frame.getViewerPose( this.referenceSpace );
		if ( ! viewer ) return;
		viewer.views.forEach( ( view, i ) => {

			const eye = this.eyes[ i ];
			if ( ! eye ) return;
			let ready = false;
			try {

				ready = this.usage === 'gpu' ? this._readGpu( eye, view ) : this._readCpu( eye, frame, view );

			} catch ( error ) {

				console.info( '[AR] profondeur indisponible :', error.message );
				this.active = false;

			}
			// Profondeur du tampon = -P[10] + P[14] / distance (mêmes matrices que les objets virtuels).
			eye.p10.value = view.projectionMatrix[ 10 ];
			eye.p14.value = view.projectionMatrix[ 14 ];
			eye.mesh.visible = ready;
			if ( ready ) this.frames ++;

		} );

	}

	_readCpu( eye, frame, view ) {

		const info = frame.getDepthInformation( view );
		if ( ! info ) return false;
		const data = buffer( eye, info.width, info.height );
		const raw = info.data.byteLength >= info.width * info.height * 4 ? new Float32Array( info.data ) : new Uint16Array( info.data );
		for ( let i = 0; i < data.length; i ++ ) data[ i ] = raw[ i ] * info.rawValueToMeters;
		commit( eye, info.normDepthBufferFromNormView );
		return true;

	}

	/** Texture de profondeur WebGL → mètres (en millimètres sur deux octets) → DataTexture. */
	_readGpu( eye, view ) {

		const info = this.binding?.getDepthInformation( view );
		if ( ! info?.texture ) return false;
		const gl = this.gl;
		const program = ( this._program ??= createReadProgram( gl ) );
		const previous = gl.getParameter( gl.FRAMEBUFFER_BINDING );
		gl.bindFramebuffer( gl.FRAMEBUFFER, program.framebuffer );
		gl.viewport( 0, 0, READ_SIZE, READ_SIZE );
		gl.useProgram( program.program );
		gl.activeTexture( gl.TEXTURE1 );
		gl.bindTexture( gl.TEXTURE_2D_ARRAY, info.texture );
		gl.uniform1i( program.sampler, 1 );
		gl.uniform1i( program.layer, info.imageIndex ?? 0 );
		gl.uniform1f( program.scale, info.rawValueToMeters );
		gl.uniform1f( program.near, info.depthNear ?? 0 );
		const far = info.depthFar;
		gl.uniform1f( program.invFar, Number.isFinite( far ) && far > 0 ? 1 / far : 0 );
		gl.drawArrays( gl.TRIANGLES, 0, 3 );
		gl.readPixels( 0, 0, READ_SIZE, READ_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, program.pixels );
		gl.bindTexture( gl.TEXTURE_2D_ARRAY, null );
		gl.activeTexture( gl.TEXTURE0 );
		gl.bindFramebuffer( gl.FRAMEBUFFER, previous );
		const data = buffer( eye, READ_SIZE, READ_SIZE );
		for ( let i = 0; i < data.length; i ++ ) data[ i ] = ( program.pixels[ i * 4 ] * 256 + program.pixels[ i * 4 + 1 ] ) / 1000;
		commit( eye, info.normDepthBufferFromNormView );
		return true;

	}

	dispose() {

		for ( const eye of this.eyes ) eye.mesh.visible = false;
		if ( this._program && this.gl ) {

			this.gl.deleteProgram( this._program.program );
			this.gl.deleteFramebuffer( this._program.framebuffer );
			this.gl.deleteTexture( this._program.target );

		}
		this._program = null;
		this.active = false;

	}

}

function buffer( eye, width, height ) {

	if ( eye.data?.length !== width * height ) {

		eye.data = new Float32Array( width * height );
		eye.map.dispose();
		eye.map.image = { data: eye.data, width, height };

	}
	return eye.data;

}

function commit( eye, transform ) {

	eye.matrix.value.fromArray( transform.matrix );
	eye.map.needsUpdate = true;

}

function createEye( layer ) {

	const map = new THREE.DataTexture( new Float32Array( 1 ), 1, 1, THREE.RedFormat, THREE.FloatType );
	map.needsUpdate = true;
	const matrix = uniform( new THREE.Matrix4() );
	const p10 = uniform( - 1 );
	const p14 = uniform( - 0.02 );
	const material = new MeshBasicNodeMaterial( { depthTest: false, depthWrite: true, fog: false } );
	material.colorWrite = false;
	material.vertexNode = vec4( positionGeometry.xy, 0, 1 );
	// Coordonnées « vue normalisée » : origine en haut à gauche.
	const depthUv = matrix.mul( vec4( vec2( uv().x, uv().y.oneMinus() ), 0, 1 ) ).xy;
	const meters = texture( map, depthUv ).r;
	const depth = p10.negate().add( p14.div( meters.max( 0.001 ) ) ).clamp( 0, 1 );
	material.depthNode = meters.greaterThan( 0.001 ).select( depth, float( 1 ) ); // 0 = inconnu : rien n'est caché
	const mesh = new THREE.Mesh( new THREE.PlaneGeometry( 2, 2 ), material );
	mesh.name = `occlusion-${layer}`;
	mesh.layers.set( layer );
	mesh.renderOrder = - 1000;
	mesh.frustumCulled = false;
	mesh.visible = false;
	return { mesh, map, matrix, p10, p14, data: null };

}

/** Petit programme WebGL qui relit la texture de profondeur GPU en millimètres. */
function createReadProgram( gl ) {

	const compile = ( type, source ) => {

		const shader = gl.createShader( type );
		gl.shaderSource( shader, source );
		gl.compileShader( shader );
		if ( ! gl.getShaderParameter( shader, gl.COMPILE_STATUS ) ) throw new Error( gl.getShaderInfoLog( shader ) );
		return shader;

	};
	const program = gl.createProgram();
	gl.attachShader( program, compile( gl.VERTEX_SHADER, `#version 300 es
out vec2 vUv;
void main() {
	vUv = vec2( ( gl_VertexID << 1 ) & 2, gl_VertexID & 2 );
	gl_Position = vec4( vUv * 2.0 - 1.0, 0.0, 1.0 );
}` ) );
	gl.attachShader( program, compile( gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec2 vUv;
out vec4 color;
uniform sampler2DArray depthMap;
uniform int layer;
uniform float scale, near, invFar;
void main() {
	float raw = texture( depthMap, vec3( vUv, float( layer ) ) ).r;
	// Profondeur projetée (near connu) : mètres = near / ( 1 - raw * ( 1 - near / far ) ) ; sinon valeur linéaire.
	float meters = near > 0.0 ? ( raw > 0.0 && raw < 1.0 ? near / ( 1.0 - raw * ( 1.0 - near * invFar ) ) : 0.0 ) : raw * scale;
	float mm = clamp( meters * 1000.0, 0.0, 65535.0 );
	color = vec4( floor( mm / 256.0 ) / 255.0, floor( mod( mm, 256.0 ) ) / 255.0, 0.0, 1.0 );
}` ) );
	gl.linkProgram( program );
	if ( ! gl.getProgramParameter( program, gl.LINK_STATUS ) ) throw new Error( gl.getProgramInfoLog( program ) );
	const target = gl.createTexture();
	gl.bindTexture( gl.TEXTURE_2D, target );
	gl.texStorage2D( gl.TEXTURE_2D, 1, gl.RGBA8, READ_SIZE, READ_SIZE );
	const framebuffer = gl.createFramebuffer();
	gl.bindFramebuffer( gl.FRAMEBUFFER, framebuffer );
	gl.framebufferTexture2D( gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0 );
	gl.bindFramebuffer( gl.FRAMEBUFFER, null );
	gl.bindTexture( gl.TEXTURE_2D, null );
	return {
		program, framebuffer, target,
		pixels: new Uint8Array( READ_SIZE * READ_SIZE * 4 ),
		sampler: gl.getUniformLocation( program, 'depthMap' ),
		layer: gl.getUniformLocation( program, 'layer' ),
		scale: gl.getUniformLocation( program, 'scale' ),
		near: gl.getUniformLocation( program, 'near' ),
		invFar: gl.getUniformLocation( program, 'invFar' )
	};

}
