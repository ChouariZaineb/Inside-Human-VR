import { createRequire } from 'node:module';

// Reuse the matrix library already installed with IWER for the scene doubles.
const { mat4, quat } = createRequire( import.meta.resolve( 'iwer' ) )( 'gl-matrix' );

export const WebGLCoordinateSystem = 2000;
export const WebGPUCoordinateSystem = 2001;
export class EventDispatcher {

	_listeners = new Map();

	addEventListener( type, callback ) {

		if ( ! this._listeners.has( type ) ) this._listeners.set( type, new Set() );
		this._listeners.get( type ).add( callback );

	}

	removeEventListener( type, callback ) {

		this._listeners.get( type )?.delete( callback );

	}

	dispatchEvent( event ) {

		for ( const listener of [ ...this._listeners.get( event.type ) ?? [] ] ) listener.call( this, event );

	}

}

export class Vector3 {

	constructor( x = 0, y = 0, z = 0 ) { this.set( x, y, z ); }
	set( x, y, z ) { Object.assign( this, { x, y, z } ); }

}

export class Quaternion {

	elements = quat.create();
	get x() { return this.elements[ 0 ]; }
	get y() { return this.elements[ 1 ]; }
	get z() { return this.elements[ 2 ]; }
	get w() { return this.elements[ 3 ]; }
	identity() { quat.identity( this.elements ); }

}

export class Matrix4 {

	elements = Array.from( mat4.create() );

	set( ...rows ) {

		for ( let column = 0; column < 4; column ++ ) {

			for ( let row = 0; row < 4; row ++ ) this.elements[ column * 4 + row ] = rows[ row * 4 + column ];

		}
		return this;

	}

	identity() { mat4.identity( this.elements ); return this; }
	fromArray( value ) { mat4.copy( this.elements, value ); return this; }
	copy( matrix ) { return this.fromArray( matrix.elements ); }
	invert() { mat4.invert( this.elements, this.elements ); return this; }
	premultiply( matrix ) { return this.multiplyMatrices( matrix, this ); }
	multiplyMatrices( a, b ) { mat4.multiply( this.elements, a.elements, b.elements ); return this; }

	decompose( position, quaternion, scale ) {

		const translation = mat4.getTranslation( [], this.elements );
		position.set( ...translation );
		mat4.getRotation( quaternion.elements, this.elements );
		scale.set( ...mat4.getScaling( [], this.elements ) );
		return this;

	}

}

/** Masque de visibilité, comme THREE.Layers : un bit par couche, la couche 0 est active au départ. */
export class Layers {

	mask = 1;
	set( channel ) { this.mask = ( 1 << channel ) >>> 0; }
	enable( channel ) { this.mask |= 1 << channel; }
	disable( channel ) { this.mask &= ~ ( 1 << channel ); }
	test( layers ) { return ( this.mask & layers.mask ) !== 0; }

}

export class Group extends EventDispatcher {

	layers = new Layers();
	children = [];
	parent = null;
	position = new Vector3();
	rotation = { y: 0 };
	quaternion = new Quaternion();
	scale = new Vector3( 1, 1, 1 );
	matrix = new Matrix4();
	matrixWorld = new Matrix4();
	matrixAutoUpdate = true;
	matrixWorldAutoUpdate = true;
	userData = {};

	add( child ) { child.parent = this; this.children.push( child ); }

	remove( child ) {

		const index = this.children.indexOf( child );
		if ( index === -1 ) return;
		this.children.splice( index, 1 );
		child.parent = null;

	}

	updateMatrixWorld() {

		if ( this.matrixAutoUpdate ) {

			const yaw = quat.setAxisAngle( quat.create(), [ 0, 1, 0 ], this.rotation.y );
			const rotation = quat.multiply( yaw, yaw, this.quaternion.elements );
			const { position, scale } = this;
			mat4.fromRotationTranslationScale( this.matrix.elements, rotation, [ position.x, position.y, position.z ], [ scale.x, scale.y, scale.z ] );

		}
		if ( this.matrixWorldAutoUpdate ) {

			if ( this.parent ) this.matrixWorld.multiplyMatrices( this.parent.matrixWorld, this.matrix );
			else this.matrixWorld.copy( this.matrix );

		}
		for ( const child of this.children ) child.updateMatrixWorld();

	}

}

export class PerspectiveCamera extends Group {

	coordinateSystem = WebGLCoordinateSystem;
	projectionMatrix = new Matrix4();
	projectionMatrixInverse = new Matrix4();
	matrixWorldInverse = new Matrix4();

	updateProjectionMatrix() { this.projectionMatrix.identity(); }
	updateMatrixWorld() { super.updateMatrixWorld(); this.matrixWorldInverse.copy( this.matrixWorld ).invert(); }

}

export class ArrayCamera extends PerspectiveCamera {

	constructor( cameras = [] ) {

		super();
		this.cameras = cameras;

	}

}

export const Scene = Group;
export const Color = class {};
export const HemisphereLight = Group;
export const DirectionalLight = Group;
export const Vector4 = class {

	set( x, y, z, w ) { Object.assign( this, { x, y, z, w } ); }

};
export const BufferGeometry = class { setFromPoints() { return this; } };
export const LineBasicMaterial = class {};
export const Line = Group;
export const UnsignedByteType = 0;
export const MathUtils = { clamp: ( value, min, max ) => Math.max( min, Math.min( max, value ) ) };

export class Timer {

	reset() {}
	update() {}
	getDelta() { return 0; }
	getElapsed() { return 0; }

}

export class XRControllerModelFactory {

	createControllerModel() { return new Group(); }

}

export class WebGPURenderer {

	backend = { isWebGPUBackend: true };
	xr = {};
	domElement = {};
	desktopLoop = null;
	desktopFrames = 0;
	xrFrames = 0;

	async init() {}
	onDeviceLost( info ) { this.lastDeviceLoss = info; }
	setPixelRatio( pixelRatio ) { this.pixelRatio = pixelRatio; }
	setSize( width, height ) { Object.assign( this.domElement, { width, height } ); }
	setAnimationLoop( callback ) { this.desktopLoop = callback; }
	render( scene, camera ) {

		// Model the r187 mutations that a custom XR ArrayCamera must opt out of.
		if ( camera.coordinateSystem !== WebGPUCoordinateSystem ) {

			for ( const view of [ camera, ...camera.cameras ] ) {

				view.coordinateSystem = WebGPUCoordinateSystem;
				view.updateProjectionMatrix();

			}

		}
		if ( camera.parent === null && camera.matrixWorldAutoUpdate ) camera.updateMatrixWorld();
		this.xrFrames ++;

	}

}

export class DirectRenderPipeline {

	constructor( renderer ) { this.renderer = renderer; }
	render() { this.renderer.desktopFrames ++; }

}