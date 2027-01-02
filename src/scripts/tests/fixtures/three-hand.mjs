import { createRequire } from 'node:module';
import { Group as SceneGroup, Matrix4 as SceneMatrix, Vector3 as SceneVector } from './three-interaction.mjs';

export { EventDispatcher } from './three-xr.mjs';

const { mat4, quat, vec3 } = createRequire( import.meta.resolve( 'iwer' ) )( 'gl-matrix' );
export const DynamicDrawUsage = 35048;

export class Vector3 extends SceneVector {

	setScalar( scalar ) { return this.set( scalar, scalar, scalar ); }
	addVectors( a, b ) { return this.set( a.x + b.x, a.y + b.y, a.z + b.z ); }
	subVectors( a, b ) { return this.set( a.x - b.x, a.y - b.y, a.z - b.z ); }
	multiplyScalar( scalar ) { return this.set( this.x * scalar, this.y * scalar, this.z * scalar ); }
	lengthSq() { return this.x ** 2 + this.y ** 2 + this.z ** 2; }
	distanceTo( other ) { return Math.hypot( this.x - other.x, this.y - other.y, this.z - other.z ); }
	normalize() { return this.multiplyScalar( 1 / Math.sqrt( this.lengthSq() ) ); }

}

export class Quaternion {

	elements = quat.create();
	setFromRotationMatrix( matrix ) { mat4.getRotation( this.elements, matrix.elements ); return this; }
	setFromUnitVectors( a, b ) { quat.rotationTo( this.elements, [ a.x, a.y, a.z ], [ b.x, b.y, b.z ] ); return this; }
	normalize() { quat.normalize( this.elements, this.elements ); return this; }

}

export class Matrix4 extends SceneMatrix {

	fromArray( source, offset = 0 ) { return super.fromArray( Array.from( source ).slice( offset, offset + 16 ) ); }
	compose( p, q, s ) {

		mat4.fromRotationTranslationScale( this.elements, q.elements, vec3.fromValues( p.x, p.y, p.z ), vec3.fromValues( s.x, s.y, s.z ) );
		return this;

	}

}

export class Group extends SceneGroup {

	position = new Vector3();
	scale = new Vector3( 1, 1, 1 );
	matrix = new Matrix4();

}

class Resource {

	disposed = false;
	dispose() { this.disposed = true; }

}

export class SphereGeometry extends Resource {}
export class MeshBasicMaterial extends Resource {}
export class LineBasicMaterial extends Resource {}
export class BufferGeometry extends Resource {

	setFromPoints( points ) { this.points = points; return this; }
	setAttribute( name, attribute ) { this[ name ] = attribute; return this; }
	setDrawRange( start, count ) { this.drawRange = { start, count }; }

}

export class BufferAttribute {

	constructor( array ) { this.array = array; }
	setUsage() {}
	setXYZ( index, x, y, z ) { this.array.set( [ x, y, z ], index * 3 ); }

}

export class Mesh extends Group {

	constructor( geometry, material ) {

		super();
		this.geometry = geometry;
		this.material = material;

	}

}

export const Line = Mesh;
export const LineSegments = Mesh;
