/**
 * layers.mjs — Fonctionnalité « layers » : panneaux de texte en couches WebXR (XRQuadLayer).
 *
 * Usage : sous-titres, légende et panneau de la visite sont composés directement par le casque, sans
 * repasser par le rendu 3D : le texte est net. Chaque panneau reste un canvas (UIPanel) : on copie ce
 * canvas dans la texture de la couche quand son contenu change.
 * Repli : sans « layers », les panneaux restent des plans texturés dans la scène (comme avant).
 *
 * XRPresenter crée la couche de projection (l'image 3D) ; ce module ajoute les couches de texte.
 */
import * as THREE from 'three/webgpu';

const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _rotation = new THREE.Quaternion();
const _scale = new THREE.Vector3();

export class QuadLayers {

	constructor() {

		/** clé → { panel, layer, version, matrix, shown } */
		this._entries = new Map();
		this.active = false;
		/** Nombre de couches de texte affichées (diagnostic et tests). */
		this.count = 0;

	}

	init( session, referenceSpace, { binding, gl, projection } ) {

		this.session = session;
		this.referenceSpace = referenceSpace;
		this.binding = binding;
		this.gl = gl;
		this.projection = projection;
		this.active = Boolean( binding && projection );
		this._signature = '';

	}

	/**
	 * Affiche un panneau dans une couche. Sans couches, le panneau 3D reste tel quel.
	 * @param {string} key
	 * @param {{ canvas: HTMLCanvasElement, texture: THREE.Texture, mesh: THREE.Mesh, width: number, height: number }} panel
	 * @returns {boolean} Vrai si une couche est utilisée.
	 */
	attach( key, panel ) {

		if ( ! this.active ) return false;
		this.detach( key );
		this._entries.set( key, { panel, layer: null, version: - 1, matrix: new THREE.Matrix4(), shown: false } );
		return true;

	}

	detach( key ) {

		const entry = this._entries.get( key );
		if ( ! entry ) return;
		entry.panel.mesh.visible = true; // retour au panneau 3D
		this._entries.delete( key );
		this._signature = null; // la liste des couches sera redéclarée à la prochaine image
		entry.retired = entry.layer;
		if ( entry.retired ) ( this._retired ??= [] ).push( entry.retired );

	}

	/** À chaque image, après la mise à jour de la scène. */
	update( frame, player ) {

		if ( ! this.active ) return;
		let signature = '';
		for ( const [ key, entry ] of this._entries ) {

			const { panel } = entry;
			// Le panneau n'est affiché que si tous ses parents le sont.
			let shown = true;
			for ( let node = panel.mesh.parent; node; node = node.parent ) if ( ! node.visible ) shown = false;
			panel.mesh.visible = false;
			entry.shown = shown;
			if ( ! shown ) continue;

			panel.mesh.updateWorldMatrix( true, false );
			_matrix.copy( player.matrixWorld ).invert().multiply( panel.mesh.matrixWorld );
			if ( ! entry.layer || ! entry.matrix.equals( _matrix ) ) {

				entry.matrix.copy( _matrix );
				_matrix.decompose( _position, _rotation, _scale );
				const transform = new XRRigidTransform( _position, _rotation );
				if ( ! entry.layer ) {

					entry.layer = this.binding.createQuadLayer( {
						space: this.referenceSpace,
						transform,
						// Demi-dimensions, comme dans le gestionnaire XR de Three.js.
						width: panel.width * _scale.x / 2,
						height: panel.height * _scale.y / 2,
						viewPixelWidth: panel.canvas.width,
						viewPixelHeight: panel.canvas.height
					} );
					entry.version = - 1;

				} else entry.layer.transform = transform;

			}
			signature += `${key};`;

		}

		if ( signature !== this._signature ) {

			this._signature = signature;
			const quads = [ ...this._entries.values() ].filter( ( e ) => e.shown && e.layer ).map( ( e ) => e.layer );
			this.count = quads.length;
			this.session.updateRenderState( { layers: [ this.projection, ...quads ] } );
			for ( const layer of this._retired?.splice( 0 ) ?? [] ) layer.destroy?.();
			return; // les textures sont disponibles à partir de l'image suivante

		}

		const gl = this.gl;
		for ( const entry of this._entries.values() ) {

			if ( ! entry.shown || ! entry.layer ) continue;
			const version = entry.panel.texture.version;
			if ( version === entry.version && ! entry.layer.needsRedraw ) continue;
			const { colorTexture } = this.binding.getSubImage( entry.layer, frame );
			gl.bindTexture( gl.TEXTURE_2D, colorTexture );
			gl.pixelStorei( gl.UNPACK_FLIP_Y_WEBGL, true );
			gl.pixelStorei( gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true );
			gl.texSubImage2D( gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, entry.panel.canvas );
			gl.bindTexture( gl.TEXTURE_2D, null );
			entry.version = version;

		}

	}

	dispose() {

		for ( const key of [ ...this._entries.keys() ] ) this.detach( key );
		this._retired = [];
		this.active = false;
		this.count = 0;

	}

}
