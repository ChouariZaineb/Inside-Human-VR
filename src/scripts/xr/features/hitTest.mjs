/**
 * hitTest.mjs — Fonctionnalité « hit-test » : réticule posé sur les surfaces réelles.
 *
 * Usage : le réticule suit la table ou le sol ; un clic (gâchette, pincement, toucher) y pose le corps.
 * Vert : surface horizontale acceptée. Rouge : mur ou surface inclinée (refusée).
 * Repli : sans hit-test, le réticule reste 1 m devant l'utilisateur, à hauteur de table (0,75 m).
 */
import * as THREE from 'three/webgpu';

const FALLBACK_DISTANCE = 1;
const TABLE_HEIGHT = 0.75;

export class HitTest {

	constructor( { parent } ) {

		this.active = false;
		/** Réticule (repère de la session). */
		this.reticle = new THREE.Group();
		this.reticle.name = 'reticule-ar';
		this._material = new THREE.MeshBasicMaterial( { color: 0x66e08a, side: THREE.DoubleSide, fog: false } );
		this.reticle.add(
			new THREE.Mesh( new THREE.RingGeometry( 0.055, 0.07, 40 ).rotateX( - Math.PI / 2 ), this._material ),
			new THREE.Mesh( new THREE.CircleGeometry( 0.01, 20 ).rotateX( - Math.PI / 2 ), this._material )
		);
		this.reticle.visible = false;
		parent.add( this.reticle );
		/** Vrai si la position courante peut recevoir le modèle. */
		this.valid = false;
		/** Dernier résultat du hit-test (pour créer une ancre). @type {?XRHitTestResult} */
		this.result = null;

	}

	async init( session, referenceSpace ) {

		this.referenceSpace = referenceSpace;
		this.source = null;
		this.active = false;
		if ( ! session.enabledFeatures?.includes( 'hit-test' ) ) return;
		try {

			const viewer = await session.requestReferenceSpace( 'viewer' );
			this.source = await session.requestHitTestSource( { space: viewer } );
			this.active = true;

		} catch ( error ) {

			console.info( '[AR] hit-test indisponible :', error.message );

		}

	}

	update( frame ) {

		this.result = null;
		if ( this.active ) {

			const hit = frame.getHitTestResults( this.source )[ 0 ];
			const pose = hit?.getPose( this.referenceSpace );
			this.reticle.visible = Boolean( pose );
			this.valid = false;
			if ( ! pose ) return;
			this.result = hit;
			this.reticle.position.copy( pose.transform.position );
			this.reticle.quaternion.copy( pose.transform.orientation );
			// L'axe Y de la pose suit la normale de la surface.
			const { x, z } = pose.transform.orientation;
			this.valid = 1 - 2 * ( x * x + z * z ) > 0.8;

		} else {

			const viewer = frame.getViewerPose( this.referenceSpace );
			if ( ! viewer ) return;
			const m = viewer.transform.matrix;
			const length = Math.hypot( m[ 8 ], m[ 10 ] ) || 1; // direction du regard, à plat
			this.reticle.position.set(
				viewer.transform.position.x - m[ 8 ] / length * FALLBACK_DISTANCE,
				TABLE_HEIGHT,
				viewer.transform.position.z - m[ 10 ] / length * FALLBACK_DISTANCE
			);
			this.reticle.quaternion.identity();
			this.reticle.visible = true;
			this.valid = true;

		}
		this._material.color.setHex( this.valid ? 0x66e08a : 0xef6a6a );

	}

	dispose() {

		this.source?.cancel?.();
		this.source = null;
		this.active = false;
		this.reticle.visible = false;

	}

}
