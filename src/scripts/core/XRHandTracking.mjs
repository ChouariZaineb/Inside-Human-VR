/**
 * Suivi articulaire et gestes de la session WebXR gérée par XRManager.
 * Les matrices et les distances sont exprimées dans le repère XR courant, en mètres.
 */
import * as THREE from 'three/webgpu';

const FINGERS = [
	[ 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip' ],
	...[ 'index', 'middle', 'ring', 'pinky' ].map( ( finger ) => [
		'metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'
	].map( ( joint ) => `${finger}-finger-${joint}` ) )
];
export const HAND_JOINTS = Object.freeze( [ 'wrist', ...FINGERS.flat() ] );
const WRIST = HAND_JOINTS.indexOf( 'wrist' );
const THUMB = HAND_JOINTS.indexOf( 'thumb-tip' );
const INDEX = HAND_JOINTS.indexOf( 'index-finger-tip' );
const INDEX_DISTAL = HAND_JOINTS.indexOf( 'index-finger-phalanx-distal' );
const BONES = FINGERS.flatMap( ( finger ) => finger.map( ( joint, index ) => [
	index === 0 ? WRIST : HAND_JOINTS.indexOf( finger[ index - 1 ] ),
	HAND_JOINTS.indexOf( joint )
] ) );
const SIDES = [ 'left', 'right' ];
const COLOR = { left: 0x66e8d4, right: 0xffb4a4 };
const POINT_DISPLAY_RADIUS = 0.008;
const RAY_LENGTH = 5;
export const PINCH_THRESHOLDS = Object.freeze( { closeDistance: 0.022, openDistance: 0.035 } );

function isRigidMatrix( matrix, offset = 0 ) {

	if ( ! matrix || matrix.length < offset + 16 ) return false;
	for ( let index = offset; index < offset + 16; index ++ ) if ( ! Number.isFinite( matrix[ index ] ) ) return false;
	if ( Math.abs( matrix[ offset + 15 ] - 1 ) > 0.001 ) return false;
	for ( let column = 0; column < 12; column += 4 ) {

		const index = offset + column;
		const axisLength = Math.hypot( matrix[ index ], matrix[ index + 1 ], matrix[ index + 2 ] );
		if ( Math.abs( axisLength - 1 ) > 0.01 ) return false;

	}
	return true;

}

function fill( frame, method, args ) {

	try {

		return frame[ method ]?.( ...args ) === true;

	} catch {

		// Certaines implémentations exposent une méthode groupée sans traiter XRJointSpace.
		return false;

	}

}

function readPose( frame, method, space, referenceSpace ) {

	try {

		return frame[ method ]?.( space, referenceSpace ) ?? null;

	} catch {

		return null;

	}

}

function createHand( player, source ) {

	const { handedness } = source;
	const color = COLOR[ handedness ];
	const root = new THREE.Group();
	root.name = `xr-hand-${handedness}`;
	root.visible = false;
	player.add( root );
	const holder = new THREE.Group();
	holder.name = `${root.name}-grip`;
	holder.matrixAutoUpdate = false;
	root.add( holder );
	const ray = new THREE.Group();
	ray.name = `${root.name}-ray`;
	ray.matrixAutoUpdate = false;
	root.add( ray );

	const jointGeometry = new THREE.SphereGeometry( 1, 10, 6 );
	const jointsMaterial = new THREE.MeshBasicMaterial( { color } );
	const tipsMaterial = new THREE.MeshBasicMaterial( { color: 0xf3faff } );
	const segmentsMaterial = new THREE.LineBasicMaterial( { color, transparent: true, opacity: 0.8 } );
	const rayMaterial = new THREE.LineBasicMaterial( { color, transparent: true, opacity: 0.6 } );
	const joints = HAND_JOINTS.map( ( name, index ) => {

		const mesh = new THREE.Mesh( jointGeometry, index === THUMB || index === INDEX ? tipsMaterial : jointsMaterial );
		mesh.name = name;
		mesh.visible = false;
		root.add( mesh );
		return { space: source.hand.get( name ), mesh, valid: false };

	} );

	const boneGeometry = new THREE.BufferGeometry();
	const bonePositions = new THREE.BufferAttribute( new Float32Array( BONES.length * 6 ), 3 );
	bonePositions.setUsage( THREE.DynamicDrawUsage );
	boneGeometry.setAttribute( 'position', bonePositions );
	boneGeometry.setDrawRange( 0, 0 );
	const bones = new THREE.LineSegments( boneGeometry, segmentsMaterial );
	bones.frustumCulled = false;
	root.add( bones );

	const rayGeometry = new THREE.BufferGeometry().setFromPoints( [
		new THREE.Vector3(), new THREE.Vector3( 0, 0, - 1 )
	] );
	const line = new THREE.Line( rayGeometry, rayMaterial );
	line.scale.z = RAY_LENGTH;
	ray.add( line );

	return {
		source, root, joints, bonePositions, boneGeometry,
		spaces: joints.map( ( { space } ) => space ),
		matrices: new Float32Array( joints.length * 16 ),
		radii: new Float32Array( joints.length ),
		wristMatrix: new THREE.Matrix4(),
		direction: new THREE.Vector3(),
		forward: new THREE.Vector3( 0, 0, - 1 ),
		center: new THREE.Vector3(),
		rotation: new THREE.Quaternion(),
		unitScale: new THREE.Vector3( 1, 1, 1 ),
		pointer: { id: `hand-${handedness}`, handedness, holder, ray, line },
		tracked: false,
		jointCount: 0,
		pinchDistance: null,
		pinching: false,
		armed: false,
		dispose() {

			player.remove( root );
			for ( const resource of [ jointGeometry, boneGeometry, rayGeometry, jointsMaterial, tipsMaterial, segmentsMaterial, rayMaterial ] ) resource.dispose();

		}
	};

}

export class XRHandTracking extends THREE.EventDispatcher {

	constructor( engine, { closeDistance = PINCH_THRESHOLDS.closeDistance, openDistance = PINCH_THRESHOLDS.openDistance } = {} ) {

		super();
		if ( ! Number.isFinite( closeDistance ) || ! Number.isFinite( openDistance ) || closeDistance <= 0 || openDistance <= closeDistance ) {

			throw new RangeError( 'Les seuils de pincement doivent vérifier 0 < fermeture < ouverture.' );

		}
		this.player = engine.player;
		this.closeDistance = closeDistance;
		this.openDistance = openDistance;
		this._hands = new Map();
		this._interruption = 0;

	}

	setSources( sources ) {

		const candidates = Array.from( sources ?? [] ).filter( ( { hand } ) => typeof hand?.get === 'function' );
		for ( const side of SIDES ) {

			const previous = this._hands.get( side );
			if ( previous && candidates.includes( previous.source ) ) continue;
			if ( previous ) {

				this._invalidate( previous, 'disconnected' );
				previous.dispose();
				this._hands.delete( side );

			}
			const source = candidates.find( ( { handedness } ) => handedness === side );
			if ( source ) this._hands.set( side, createHand( this.player, source ) );

		}

	}

	update( frame, referenceSpace ) {

		const interruption = this._interruption;
		for ( const hand of this._hands.values() ) {

			if ( interruption !== this._interruption ) break;
			this._updateHand( hand, frame, referenceSpace );

		}

	}

	getPointers() {

		return Array.from( this._hands.values(), ( hand ) => hand.tracked ? hand.pointer : null ).filter( Boolean );

	}

	getDiagnostics() {

		return Array.from( this._hands.values(), ( hand ) => ( {
			handedness: hand.pointer.handedness,
			tracked: hand.tracked,
			jointCount: hand.jointCount,
			pinchDistance: hand.pinchDistance,
			pinching: hand.tracked ? hand.pinching : null
		} ) );

	}

	interrupt( reason ) {

		this._interruption ++;
		for ( const hand of this._hands.values() ) {

			hand.root.visible = false;
			hand.jointCount = 0;
			hand.pinchDistance = null;
			this._invalidate( hand, reason );

		}

	}

	clear( reason ) {

		this.interrupt( reason );
		for ( const hand of this._hands.values() ) hand.dispose();
		this._hands.clear();

	}

	/** @private */
	_readJoints( hand, frame, referenceSpace ) {

		const { joints, spaces, matrices, radii, wristMatrix } = hand;
		matrices.fill( NaN );
		radii.fill( NaN );
		const canReadJointPose = typeof frame.getJointPose === 'function';
		const useBulk = ( hand.tracked || ! canReadJointPose ) && spaces.every( Boolean );
		const bulkMatrices = useBulk && fill( frame, 'fillPoses', [ spaces, referenceSpace, matrices ] );
		const bulkRadii = useBulk && fill( frame, 'fillJointRadii', [ spaces, radii ] );
		let count = 0;

		for ( let index = 0; index < joints.length; index ++ ) {

			const joint = joints[ index ];
			const offset = index * 16;
			const rigidBulkPose = bulkMatrices && isRigidMatrix( matrices, offset );
			const critical = index === WRIST || index === THUMB || index === INDEX;
			// Lire directement les XRJointPose du geste, et toutes les autres en repli.
			const readSingle = joint.space && canReadJointPose && ( critical || ! rigidBulkPose || ! bulkRadii );
			const pose = readSingle ? readPose( frame, 'getJointPose', joint.space, referenceSpace ) : null;
			const matrix = readSingle ? pose?.transform?.matrix : matrices;
			const matrixOffset = readSingle ? 0 : offset;
			joint.valid = readSingle ? isRigidMatrix( matrix ) : rigidBulkPose;
			joint.mesh.visible = joint.valid;
			if ( ! joint.valid ) continue;

			joint.mesh.position.set( matrix[ matrixOffset + 12 ], matrix[ matrixOffset + 13 ], matrix[ matrixOffset + 14 ] );
			const measuredRadius = bulkRadii ? radii[ index ] : pose?.radius;
			const radius = Number.isFinite( measuredRadius ) && measuredRadius > 0 ? measuredRadius : POINT_DISPLAY_RADIUS;
			joint.mesh.scale.setScalar( radius );
			if ( index === WRIST ) wristMatrix.fromArray( matrix, matrixOffset );
			count ++;

		}
		hand.root.visible = count > 0;
		hand.jointCount = count;

	}

	/** @private */
	_updateBones( { joints, bonePositions, boneGeometry } ) {

		let index = 0;
		for ( const [ start, end ] of BONES ) {

			if ( ! joints[ start ].valid || ! joints[ end ].valid ) continue;
			const a = joints[ start ].mesh.position;
			const b = joints[ end ].mesh.position;
			bonePositions.setXYZ( index ++, a.x, a.y, a.z );
			bonePositions.setXYZ( index ++, b.x, b.y, b.z );

		}
		bonePositions.needsUpdate = true;
		boneGeometry.setDrawRange( 0, index );

	}

	/** @private */
	_updateRay( hand, frame, referenceSpace ) {

		const { pointer: { ray }, source, joints, direction, rotation, forward, unitScale } = hand;
		const nativeRay = source.targetRaySpace && readPose( frame, 'getPose', source.targetRaySpace, referenceSpace );
		if ( isRigidMatrix( nativeRay?.transform?.matrix ) ) {

			ray.matrix.fromArray( nativeRay.transform.matrix );
			return true;

		}
		const tip = joints[ INDEX ].mesh.position;
		direction.subVectors( tip, joints[ INDEX_DISTAL ].mesh.position );
		if ( direction.lengthSq() < 1e-10 ) return false;
		rotation.setFromUnitVectors( forward, direction.normalize() );
		ray.matrix.compose( tip, rotation, unitScale );
		return true;

	}

	/** @private */
	_updateHand( hand, frame, referenceSpace ) {

		this._readJoints( hand, frame, referenceSpace );
		this._updateBones( hand );
		const { joints, pointer, center, rotation, unitScale, wristMatrix } = hand;
		const thumb = joints[ THUMB ].mesh.position;
		const index = joints[ INDEX ].mesh.position;
		hand.pinchDistance = joints[ THUMB ].valid && joints[ INDEX ].valid ? thumb.distanceTo( index ) : null;
		if ( hand.jointCount !== HAND_JOINTS.length || ! this._updateRay( hand, frame, referenceSpace ) ) {

			this._invalidate( hand, 'tracking' );
			return;

		}

		// Le geste vise avec le rayon, tandis que l’objet suit le point de contact et le poignet.
		center.addVectors( thumb, index ).multiplyScalar( 0.5 );
		rotation.setFromRotationMatrix( wristMatrix ).normalize();
		pointer.holder.matrix.compose( center, rotation, unitScale );
		pointer.holder.updateMatrixWorld( true );
		pointer.ray.updateMatrixWorld( true );
		pointer.ray.visible = true;
		hand.tracked = true;

		if ( ! hand.armed ) {

			hand.armed = hand.pinchDistance >= this.openDistance;
			return;

		}
		if ( ! hand.pinching && hand.pinchDistance <= this.closeDistance ) {

			hand.pinching = true;
			this.dispatchEvent( { type: 'pinchstart', pointer } );

		} else if ( hand.pinching && hand.pinchDistance >= this.openDistance ) {

			hand.pinching = false;
			this.dispatchEvent( { type: 'pinchend', pointer } );

		}

	}

	/** @private */
	_invalidate( hand, reason ) {

		const wasTracked = hand.tracked;
		hand.tracked = false;
		hand.pinching = false;
		hand.armed = false;
		hand.pointer.ray.visible = false;
		if ( wasTracked ) this.dispatchEvent( { type: 'handlost', pointer: hand.pointer, reason } );

	}

}
