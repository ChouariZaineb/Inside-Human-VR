/**
 * planeDetection.mjs — Fonctionnalité « plane-detection » : contours de la table, du sol et des murs.
 *
 * Usage : montre où le modèle peut être posé (horizontal : turquoise ; vertical : orange) et sert de
 * sol aux molécules qui rebondissent. Les plans restent sur l'appareil et ne sont pas enregistrés.
 * Repli : sans détection, aucun contour (le hit-test seul permet de poser le modèle).
 */
import * as THREE from 'three/webgpu';

export class PlaneDetection {

	constructor( { parent } ) {

		this.active = false;
		this.group = new THREE.Group();
		this.group.name = 'plans-detectes';
		this.group.visible = false;
		parent.add( this.group );
		this._planes = new Map();
		this._materials = {
			horizontal: new THREE.LineBasicMaterial( { color: 0x4ee6c8, fog: false } ),
			vertical: new THREE.LineBasicMaterial( { color: 0xffa64d, fog: false } )
		};

	}

	/** Nombre de plans suivis. */
	get count() {

		return this._planes.size;

	}

	init( session, referenceSpace ) {

		this.referenceSpace = referenceSpace;
		this.active = Boolean( session.enabledFeatures?.includes( 'plane-detection' ) );

	}

	update( frame ) {

		const planes = frame.detectedPlanes;
		if ( ! this.active || ! planes ) return;
		for ( const [ plane, entry ] of this._planes ) {

			if ( planes.has( plane ) ) continue;
			this._remove( entry );
			this._planes.delete( plane );

		}
		for ( const plane of planes ) {

			let entry = this._planes.get( plane );
			const pose = frame.getPose( plane.planeSpace, this.referenceSpace );
			if ( ! pose ) continue;
			if ( ! entry || entry.changed !== plane.lastChangedTime ) {

				if ( entry ) this._remove( entry );
				const points = plane.polygon.map( ( p ) => new THREE.Vector3( p.x, p.y, p.z ) );
				points.push( points[ 0 ] ); // contour fermé (WebGPU ne connaît pas LineLoop)
				const horizontal = plane.orientation !== 'vertical';
				const line = new THREE.Line( new THREE.BufferGeometry().setFromPoints( points ), this._materials[ horizontal ? 'horizontal' : 'vertical' ] );
				line.matrixAutoUpdate = false;
				line.geometry.computeBoundingBox();
				this.group.add( line );
				entry = { line, changed: plane.lastChangedTime, box: new THREE.Box3(), horizontal };
				this._planes.set( plane, entry );

			}
			entry.line.matrix.fromArray( pose.transform.matrix );
			entry.line.matrixWorldNeedsUpdate = true;
			entry.box.copy( entry.line.geometry.boundingBox ).applyMatrix4( entry.line.matrix );

		}

	}

	/** Hauteur du plus haut plan horizontal situé sous le point, sinon -Infinity. */
	heightUnder( point ) {

		let height = - Infinity;
		for ( const { box, horizontal } of this._planes.values() ) {

			if ( horizontal && point.x >= box.min.x && point.x <= box.max.x && point.z >= box.min.z && point.z <= box.max.z && box.max.y <= point.y + 0.03 ) height = Math.max( height, box.max.y );

		}
		return height;

	}

	setVisible( visible ) {

		this.group.visible = visible;

	}

	_remove( entry ) {

		entry.line.removeFromParent();
		entry.line.geometry.dispose();

	}

	dispose() {

		for ( const entry of this._planes.values() ) this._remove( entry );
		this._planes.clear();
		this.active = false;

	}

}
