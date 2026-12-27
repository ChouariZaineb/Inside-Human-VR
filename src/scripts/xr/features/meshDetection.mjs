/**
 * meshDetection.mjs — Fonctionnalité « mesh-detection » : maillage de la pièce.
 *
 * Usage : affichage discret « scan de la pièce » (fil de fer), et collisions simples : les molécules
 * rebondissent sur le dessus des objets réels (boîte englobante de chaque maillage).
 * Le maillage reste sur l'appareil et n'est pas enregistré.
 * Repli : sans maillage, rien n'est affiché et il n'y a pas de collision avec la pièce.
 */
import * as THREE from 'three/webgpu';

export class MeshDetection {

	constructor( { parent } ) {

		this.active = false;
		this.group = new THREE.Group();
		this.group.name = 'maillage-piece';
		this.group.visible = false;
		parent.add( this.group );
		this._meshes = new Map();
		this._material = new THREE.MeshBasicMaterial( { color: 0x6fb7ff, wireframe: true, transparent: true, opacity: 0.25, depthWrite: false, fog: false } );

	}

	get count() {

		return this._meshes.size;

	}

	init( session, referenceSpace ) {

		this.referenceSpace = referenceSpace;
		this.active = Boolean( session.enabledFeatures?.includes( 'mesh-detection' ) );

	}

	update( frame ) {

		const meshes = frame.detectedMeshes;
		if ( ! this.active || ! meshes ) return;
		for ( const [ mesh, entry ] of this._meshes ) {

			if ( meshes.has( mesh ) ) continue;
			this._remove( entry );
			this._meshes.delete( mesh );

		}
		for ( const mesh of meshes ) {

			let entry = this._meshes.get( mesh );
			const pose = frame.getPose( mesh.meshSpace, this.referenceSpace );
			if ( ! pose ) continue;
			if ( ! entry || entry.changed !== mesh.lastChangedTime ) {

				if ( entry ) this._remove( entry );
				const geometry = new THREE.BufferGeometry();
				geometry.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( mesh.vertices ), 3 ) );
				geometry.setIndex( new THREE.BufferAttribute( new Uint32Array( mesh.indices ), 1 ) );
				geometry.computeBoundingBox();
				const object = new THREE.Mesh( geometry, this._material );
				object.matrixAutoUpdate = false;
				this.group.add( object );
				entry = { object, changed: mesh.lastChangedTime, box: new THREE.Box3() };
				this._meshes.set( mesh, entry );

			}
			entry.object.matrix.fromArray( pose.transform.matrix );
			entry.object.matrixWorldNeedsUpdate = true;
			entry.box.copy( entry.object.geometry.boundingBox ).applyMatrix4( entry.object.matrix );

		}

	}

	/** Dessus du plus haut objet situé sous le point, sinon -Infinity. */
	heightUnder( point ) {

		let height = - Infinity;
		for ( const { box } of this._meshes.values() ) {

			if ( point.x >= box.min.x && point.x <= box.max.x && point.z >= box.min.z && point.z <= box.max.z && box.max.y <= point.y + 0.03 ) height = Math.max( height, box.max.y );

		}
		return height;

	}

	setVisible( visible ) {

		this.group.visible = visible;

	}

	_remove( entry ) {

		entry.object.removeFromParent();
		entry.object.geometry.dispose();

	}

	dispose() {

		for ( const entry of this._meshes.values() ) this._remove( entry );
		this._meshes.clear();
		this.active = false;

	}

}
