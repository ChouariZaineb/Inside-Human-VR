import { Group as SceneGroup, Matrix4 as SceneMatrix, Vector3 as SceneVector } from './three-xr.mjs';

export { EventDispatcher, MathUtils, XRControllerModelFactory } from './three-xr.mjs';
export class Vector2 {}

export class Vector3 extends SceneVector {

	set( x, y, z ) { super.set( x, y, z ); return this; }
	clone() { return new Vector3( this.x, this.y, this.z ); }
	copy( { x, y, z } ) { return this.set( x, y, z ); }

	setFromMatrixPosition( { elements } ) {

		return this.set( elements[ 12 ], elements[ 13 ], elements[ 14 ] );

	}

	transformDirection( { elements } ) {

		const { x, y, z } = this;
		const nx = elements[ 0 ] * x + elements[ 4 ] * y + elements[ 8 ] * z;
		const ny = elements[ 1 ] * x + elements[ 5 ] * y + elements[ 9 ] * z;
		const nz = elements[ 2 ] * x + elements[ 6 ] * y + elements[ 10 ] * z;
		const length = Math.hypot( nx, ny, nz );
		return this.set( nx / length, ny / length, nz / length );

	}

}

export class Matrix4 extends SceneMatrix {

	clone() { return new Matrix4().copy( this ); }

}

export class Quaternion {

	elements = [ 0, 0, 0, 1 ];

	clone() { return new Quaternion().copy( this ); }
	copy( { elements } ) { this.elements = [ ...elements ]; return this; }

}

export class Group extends SceneGroup {

	position = new Vector3();
	quaternion = new Quaternion();
	scale = new Vector3( 1, 1, 1 );
	matrix = new Matrix4();
	matrixWorld = new Matrix4();
	visible = true;

	add( object ) {

		object.removeFromParent();
		super.add( object );

	}

	removeFromParent() {

		if ( ! this.parent ) return;
		this.parent.children = this.parent.children.filter( ( child ) => child !== this );
		this.parent = null;

	}

	updateWorldMatrix( parents ) {

		if ( parents ) this.parent?.updateWorldMatrix( true, false );
		this.updateMatrixWorld();

	}

	getWorldPosition( target ) {

		this.updateWorldMatrix( true, false );
		return target.setFromMatrixPosition( this.matrixWorld );

	}

	attach( object ) {

		this.updateWorldMatrix( true, false );
		object.updateWorldMatrix( true, false );
		const local = object.matrixWorld.clone().premultiply( this.matrixWorld.clone().invert() );
		this.add( object );
		object.matrix.copy( local ).decompose( object.position, object.quaternion, object.scale );
		object.updateWorldMatrix( false, true );

	}

}

export class Raycaster {

	ray = { origin: new Vector3(), direction: new Vector3() };

	setFromXRController( { matrixWorld } ) {

		this.ray.origin.setFromMatrixPosition( matrixWorld );
		this.ray.direction.set( 0, 0, -1 ).transformDirection( matrixWorld );

	}

	intersectObjects( objects ) {

		const { origin, direction } = this.ray;
		const hits = [];
		for ( const object of objects ) {

			const point = object.getWorldPosition( new Vector3() );
			const x = point.x - origin.x;
			const y = point.y - origin.y;
			const z = point.z - origin.z;
			const distance = x * direction.x + y * direction.y + z * direction.z;
			const gap = Math.hypot( x - distance * direction.x, y - distance * direction.y, z - distance * direction.z );
			if ( distance > 0 && gap < 0.01 ) hits.push( { object, point, distance } );

		}
		return hits.sort( ( a, b ) => a.distance - b.distance );

	}

}