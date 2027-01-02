import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { Group } from './fixtures/three-hand.mjs';

const three = new URL( './fixtures/three-hand.mjs', import.meta.url ).href;
const hook = registerHooks( {
	resolve( specifier, context, next ) {

		if ( specifier === 'three/webgpu' ) return { url: three, shortCircuit: true };
		return next( specifier, context );

	}
} );
const { HAND_JOINTS, XRHandTracking } = await import( '../core/XRHandTracking.mjs' );
hook.deregister();

const REFERENCE = {};
const THUMB = 'thumb-tip';
const INDEX = 'index-finger-tip';

function source( handedness ) {

	return {
		handedness,
		targetRaySpace: { handedness },
		hand: new Map( HAND_JOINTS.map( ( jointName ) => [ jointName, { jointName, handedness } ] ) )
	};

}

function transform( x, y, z, yaw = 0 ) {

	const sin = Math.sin( yaw );
	const cos = Math.cos( yaw );
	return new Float32Array( [
		cos, 0, - sin, 0, 0, 1, 0, 0, sin, 0, cos, 0, x, y, z, 1
	] );

}

function sample( { distance = 0.06, x = 0, yaw = 0, invalid, malformed, noBatch = false, noRay = false, invalidRadius = false } = {} ) {

	const calls = { joint: [], matrices: 0, radii: 0 };
	const radius = invalidRadius ? NaN : 0.012;
	const matrixFor = ( { jointName, handedness } ) => {

		if ( jointName === invalid ) return null;
		const handX = ( handedness === 'left' ? - 0.3 : 0.3 ) + x;
		if ( jointName === THUMB ) return transform( handX + distance, 1.2, - 0.3 );
		if ( jointName === INDEX ) return transform( jointName === malformed ? NaN : handX, 1.2, - 0.3 );
		if ( jointName === 'index-finger-phalanx-distal' ) return transform( handX, 1.2, - 0.2 );
		return transform( handX, 1.15, - 0.15, yaw );

	};
	const frame = {
		getJointPose( space, referenceSpace ) {

			assert.equal( referenceSpace, REFERENCE );
			calls.joint.push( space.jointName );
			const matrix = matrixFor( space );
			return matrix ? { radius, transform: { matrix } } : null;

		},
		fillPoses( spaces, referenceSpace, array ) {

			assert.equal( referenceSpace, REFERENCE );
			assert.ok( array instanceof Float32Array );
			assert.equal( array.length, 25 * 16 );
			calls.matrices ++;
			if ( noBatch ) throw new TypeError( 'Ce runtime refuse les XRJointSpace dans fillPoses' );
			for ( const [ index, space ] of spaces.entries() ) {

				const matrix = matrixFor( space );
				if ( matrix ) array.set( matrix, index * 16 );

			}
			return ! invalid;

		},
		fillJointRadii( spaces, radii ) {

			assert.ok( radii instanceof Float32Array );
			assert.equal( radii.length, spaces.length );
			calls.radii ++;
			if ( noBatch ) return false;
			radii.fill( radius );
			return ! invalid && ! invalidRadius;

		},
		getPose( space, referenceSpace ) {

			assert.equal( referenceSpace, REFERENCE );
			if ( noRay ) throw new DOMException( 'Rayon non suivi', 'InvalidStateError' );
			return { transform: { matrix: transform( space.handedness === 'left' ? - 0.7 : 0.7, 1.1, - 0.1 ) } };

		}
	};
	return { frame, calls };

}

function fixture( inputs = [ source( 'left' ) ], thresholds ) {

	const player = new Group();
	const tracker = new XRHandTracking( { player }, thresholds );
	tracker.setSources( inputs );
	const events = [];
	for ( const type of [ 'pinchstart', 'pinchend', 'handlost' ] ) tracker.addEventListener( type, ( { pointer, reason } ) => events.push( [ type, pointer.id, reason ?? null ] ) );
	const update = ( options ) => {

		const { frame, calls } = sample( options );
		tracker.update( frame, REFERENCE );
		return calls;

	};
	return { player, tracker, events, update };

}

function closeTo( actual, expected ) {

	assert.ok( Math.abs( actual - expected ) < 1e-6, `${actual} doit être proche de ${expected}` );

}

test( 'chaque main acquiert les 25 XRJointPose puis remplit les matrices et rayons en lot', () => {

	const { tracker, player, update } = fixture( [ source( 'left' ), source( 'right' ) ] );
	const initial = update();
	assert.deepEqual( initial.joint, [ ...HAND_JOINTS, ...HAND_JOINTS ] );
	assert.equal( initial.matrices, 0 );
	const batched = update( { x: 0.15, yaw: Math.PI / 2 } );
	assert.equal( batched.matrices, 2 );
	assert.equal( batched.radii, 2 );
	assert.deepEqual( batched.joint, [ 'wrist', THUMB, INDEX, 'wrist', THUMB, INDEX ] );
	assert.deepEqual( tracker.getDiagnostics().map( ( { handedness, tracked, jointCount } ) => [ handedness, tracked, jointCount ] ),
		[ [ 'left', true, 25 ], [ 'right', true, 25 ] ] );

	const [ left, right ] = tracker.getPointers();
	const leftRoot = player.children.find( ( group ) => group.name === 'xr-hand-left' );
	const thumbMesh = leftRoot.children.find( ( mesh ) => mesh.name === THUMB );
	const bones = leftRoot.children.find( ( mesh ) => mesh.geometry?.drawRange );
	assert.equal( leftRoot.children.filter( ( mesh ) => HAND_JOINTS.includes( mesh.name ) && mesh.visible ).length, 25 );
	assert.equal( bones.geometry.drawRange.count, 48 );
	closeTo( thumbMesh.position.x, - 0.09 );
	closeTo( thumbMesh.scale.x, 0.012 );
	closeTo( left.holder.matrix.elements[ 12 ], - 0.12 );
	closeTo( left.holder.matrix.elements[ 8 ], 1 );
	closeTo( left.ray.matrix.elements[ 12 ], - 0.7 );
	closeTo( right.holder.matrix.elements[ 12 ], 0.48 );

} );

test( 'un runtime incompatible avec les méthodes groupées utilise les poses et le rayon articulaire', () => {

	const { tracker, update } = fixture();
	update();
	const fallback = update( { noBatch: true, noRay: true, invalidRadius: true, x: 0.1 } );
	assert.equal( fallback.matrices, 1 );
	assert.equal( fallback.radii, 1 );
	assert.deepEqual( fallback.joint, HAND_JOINTS );
	const [ result ] = tracker.getDiagnostics();
	assert.equal( result.jointCount, 25 );
	assert.equal( result.tracked, true );
	closeTo( result.pinchDistance, 0.06 );
	const [ { ray } ] = tracker.getPointers();
	closeTo( ray.matrix.elements[ 12 ], - 0.2 );
	closeTo( ray.matrix.elements[ 14 ], - 0.3 );
	closeTo( ray.matrix.elements[ 10 ], 1 );

} );

test( 'le pincement configurable déclenche une seule prise et un seul relâchement avec hystérésis', () => {

	const { tracker, events, update } = fixture( undefined, { closeDistance: 0.025, openDistance: 0.04 } );
	update( { distance: 0.018 } );
	assert.deepEqual( events, [] ); // Acquisition initiale main fermée.
	update( { distance: 0.045 } );
	update( { distance: 0.031 } );
	update( { distance: 0.023 } );
	assert.equal( tracker.getDiagnostics()[ 0 ].pinching, true );
	update( { distance: 0.039 } );
	update( { distance: 0.017 } );
	update( { distance: 0.041 } );
	update( { distance: 0.052 } );
	assert.equal( tracker.getDiagnostics()[ 0 ].pinching, false );
	assert.deepEqual( events, [ [ 'pinchstart', 'hand-left', null ], [ 'pinchend', 'hand-left', null ] ] );
	assert.throws( () => fixture( undefined, { closeDistance: 0.04, openDistance: 0.03 } ), RangeError );

} );

test( 'une pose manquante annule sans déposer et exige une nouvelle ouverture au retour du suivi', () => {

	const { tracker, player, events, update } = fixture();
	update();
	update( { distance: 0.015 } );
	update( { invalid: INDEX } );
	assert.deepEqual( tracker.getDiagnostics(), [ {
		handedness: 'left', tracked: false, jointCount: 24, pinchDistance: null, pinching: null
	} ] );
	assert.deepEqual( tracker.getPointers(), [] );
	assert.equal( player.children[ 0 ].children.find( ( mesh ) => mesh.name === INDEX ).visible, false );
	update( { invalid: INDEX } );
	update( { distance: 0.012 } );
	update( { distance: 0.028 } );
	assert.deepEqual( events, [ [ 'pinchstart', 'hand-left', null ], [ 'handlost', 'hand-left', 'tracking' ] ] );
	update( { distance: 0.048 } );
	update( { distance: 0.011 } );
	assert.deepEqual( events.at( - 1 ), [ 'pinchstart', 'hand-left', null ] );
	update( { malformed: INDEX } );
	assert.equal( tracker.getDiagnostics()[ 0 ].jointCount, 24 );
	assert.deepEqual( events.at( - 1 ), [ 'handlost', 'hand-left', 'tracking' ] );

} );

test( 'le suivi des deux mains survit à une interruption et la désinscription libère les objets Three.js', () => {

	const left = source( 'left' );
	const right = source( 'right' );
	const sameSide = source( 'left' );
	const controller = { handedness: 'right', hand: null };
	const { player, tracker, events, update } = fixture( [ left, right, controller ] );
	update();
	update( { distance: 0.014 } );
	tracker.interrupt( 'visibility' );
	assert.deepEqual( tracker.getDiagnostics().map( ( { tracked, jointCount } ) => [ tracked, jointCount ] ), [ [ false, 0 ], [ false, 0 ] ] );
	assert.equal( player.children.every( ( child ) => ! child.visible ), true );
	update();
	tracker.setSources( [ right, sameSide, controller ] );
	assert.notEqual( tracker.getDiagnostics().find( ( hand ) => hand.handedness === 'left' ).tracked, true );
	assert.equal( tracker.getDiagnostics().find( ( hand ) => hand.handedness === 'right' ).tracked, true );
	const rightJoint = player.children.find( ( hand ) => hand.name === 'xr-hand-right' ).children.find( ( mesh ) => mesh.name === THUMB );
	tracker.clear( 'sessionend' );
	assert.deepEqual( player.children, [] );
	assert.deepEqual( tracker.getDiagnostics(), [] );
	assert.equal( rightJoint.geometry.disposed, true );
	assert.deepEqual( events, [
		[ 'pinchstart', 'hand-left', null ], [ 'pinchstart', 'hand-right', null ],
		[ 'handlost', 'hand-left', 'visibility' ], [ 'handlost', 'hand-right', 'visibility' ],
		[ 'handlost', 'hand-left', 'disconnected' ], [ 'handlost', 'hand-right', 'sessionend' ]
	] );

} );
