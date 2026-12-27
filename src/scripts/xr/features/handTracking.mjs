/**
 * handTracking.mjs — Fonctionnalité « hand-tracking » : mains suivies (XRHand).
 *
 * Usage : les articulations sont affichées en petites billes translucides (elles ne masquent pas les
 * organes) et deviennent jaunes quand on pince. Le pincement déclenche l'événement « select » du
 * navigateur, déjà relié à l'interaction (comme la gâchette).
 * Repli : sans mains suivies, rien n'est affiché ; les manettes puis la souris fonctionnent comme avant.
 */
import * as THREE from 'three/webgpu';

const JOINTS = 25;
const PINCH_DISTANCE = 0.02; // m, entre le bout du pouce et de l'index

const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _rotation = new THREE.Quaternion();
const _thumb = new THREE.Vector3();
const _index = new THREE.Vector3();

export class HandTracking {

	/**
	 * @param {Object} options
	 * @param {THREE.Object3D} options.parent - Groupe joueur (les poses sont dans son repère).
	 * @param {import('../../core/XRManager.mjs').XRManager} options.xr
	 */
	constructor( { parent, xr } ) {

		this.parent = parent;
		this.xr = xr;
		this.active = false;
		/** Nombre de mains vues à la dernière image (diagnostic et tests). */
		this.visibleHands = 0;
		this.pinching = false;
		this._meshes = [];

	}

	init( session, referenceSpace ) {

		this.session = session;
		this.referenceSpace = referenceSpace;
		this.active = Boolean( session.enabledFeatures?.includes( 'hand-tracking' ) );

	}

	update( frame ) {

		if ( ! this.active || ! frame.getJointPose ) return;
		let hand = 0;
		this.pinching = false;
		for ( const source of this.session.inputSources ) {

			if ( ! source.hand || hand >= 2 ) continue;
			const mesh = this._meshes[ hand ] ?? this._createMesh( hand );
			let count = 0;
			let seen = 0;
			for ( const joint of source.hand.values() ) {

				const pose = frame.getJointPose( joint, this.referenceSpace );
				if ( ! pose || count >= JOINTS ) continue;
				_position.copy( pose.transform.position );
				_scale.setScalar( ( pose.radius || 0.008 ) * 0.75 );
				mesh.setMatrixAt( count ++, _matrix.compose( _position, _rotation, _scale ) );
				if ( joint.jointName === 'thumb-tip' ) { _thumb.copy( _position ); seen ++; }
				if ( joint.jointName === 'index-finger-tip' ) { _index.copy( _position ); seen ++; }

			}
			mesh.count = count;
			mesh.instanceMatrix.needsUpdate = true;
			mesh.visible = count > 0;
			const pinch = seen === 2 && _thumb.distanceTo( _index ) < PINCH_DISTANCE;
			mesh.material.color.setHex( pinch ? 0xffd54f : 0x9fd8ff );
			this.pinching ||= pinch;
			this._hideController( source );
			hand ++;

		}
		for ( let i = hand; i < this._meshes.length; i ++ ) this._meshes[ i ].visible = false;
		this.visibleHands = hand;

	}

	/** Pas de modèle de manette par-dessus une main suivie. */
	_hideController( source ) {

		const controller = this.xr.controllers.find( ( c ) => c.userData.inputSource === source );
		if ( controller ) this.xr.grips[ controller.userData.index ].visible = false;

	}

	_createMesh( index ) {

		const mesh = new THREE.InstancedMesh(
			new THREE.SphereGeometry( 1, 8, 6 ),
			new THREE.MeshBasicMaterial( { color: 0x9fd8ff, transparent: true, opacity: 0.5, depthWrite: false, fog: false } ),
			JOINTS
		);
		mesh.name = `main-${index}`;
		mesh.frustumCulled = false;
		this.parent.add( mesh );
		this._meshes[ index ] = mesh;
		return mesh;

	}

	dispose() {

		for ( const mesh of this._meshes ) {

			mesh.removeFromParent();
			mesh.geometry.dispose();
			mesh.material.dispose();
			mesh.dispose?.();

		}
		this._meshes = [];
		this.active = false;
		this.visibleHands = 0;

	}

}
