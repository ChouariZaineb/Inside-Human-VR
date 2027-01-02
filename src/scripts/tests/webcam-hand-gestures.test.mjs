import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	centerWebcamCalibration, DEFAULT_WEBCAM_CALIBRATION, WebcamHandGestures
} from '../webcam/WebcamHandGestures.mjs';
import { webcamHand } from './fixtures/webcam-landmarks.mjs';

const left = [ { categoryName: 'Left', score: 0.98 } ];
const right = [ { categoryName: 'Right', score: 0.99 } ];

function almost( actual, expected, tolerance = 1e-8 ) {

	assert.ok( Math.abs( actual - expected ) < tolerance, `${actual} ≠ ${expected}` );

}

function drive( gestures, timestamp = 0 ) {

	return ( poses, handedness = [ left ], repetitions = 1, step = 40, dimensions = [ 500, 500 ] ) => {

		const results = [];
		for ( let index = 0; index < repetitions; index ++ ) {

			results.push( gestures.update( { landmarks: poses, handedness, timestamp, width: dimensions[ 0 ], height: dimensions[ 1 ] } ) );
			timestamp += step;

		}
		return results;

	};

}

const edges = ( results ) => results.flatMap( ( { events } ) => events.map( ( event ) => event.type ) );

test( 'le pincement webcam est normalisé par une taille de paume et le rapport largeur/hauteur', () => {

	for ( const aspect of [ 1, 16 / 9, 3 / 4 ] ) {

		for ( const size of [ 0.08, 0.19 ] ) {

			const gestures = new WebcamHandGestures();
			const [ { hands: [ hand ] } ] = drive( gestures )(
				[ webcamHand( { size, aspect, pinchRatio: 0.41 } ) ], [ left ], 1, 40, [ 720 * aspect, 720 ]
			);
			assert.equal( hand.validLandmarks, 21 );
			assert.equal( hand.pointing, true );
			almost( hand.palmSize, size );
			almost( hand.distance, 0.41 );

		}

	}

} );

test( 'le pointage met en miroir puis applique la calibration, avec lissage du déplacement', () => {

	const gestures = new WebcamHandGestures();
	const frame = drive( gestures );
	const landmarks = webcamHand( { x: 0.4, y: 0.68 } );
	const [ result ] = frame( [ landmarks ] );
	const [ first ] = result.hands;
	almost( first.rawPoint.x, 1 - landmarks[ 8 ].x );
	almost( first.point.x, ( first.rawPoint.x - 0.15 ) / 0.7 );
	assert.equal( first.rawPoint.y, landmarks[ 8 ].y );

	const bounds = centerWebcamCalibration( first.rawPoint );
	assert.deepEqual( gestures.setCalibration( bounds ).events, [ { type: 'handlost', hand: 'left', reason: 'calibration' } ] );
	const [ centered ] = frame( [ landmarks ] );
	almost( centered.hands[ 0 ].point.x, 0.5 );
	almost( centered.hands[ 0 ].point.y, 0.5 );
	const [ moved ] = frame( [ webcamHand( { x: 0.49, y: 0.68 } ) ] );
	assert.ok( moved.hands[ 0 ].point.x < centered.hands[ 0 ].point.x );
	assert.ok( moved.hands[ 0 ].point.x > ( moved.hands[ 0 ].rawPoint.x - bounds.minX ) / 0.7 );
	assert.equal( centerWebcamCalibration( { x: NaN, y: 0.5 } ), null );
	const edge = centerWebcamCalibration( { x: 1, y: 0 } );
	almost( edge.maxX, 1 );
	almost( edge.minY, 0 );
	assert.throws( () => gestures.setCalibration( { ...DEFAULT_WEBCAM_CALIBRATION, maxY: 0.2 } ), RangeError );

} );

test( 'le pincement webcam exige une ouverture, ignore une fermeture brève et conserve son état dans l’hystérésis', () => {

	const gestures = new WebcamHandGestures();
	const frame = drive( gestures );
	const closed = webcamHand( { pinchRatio: 0.06 } );
	const intermediate = webcamHand( { pinchRatio: 0.29 } );
	const open = webcamHand();

	assert.deepEqual( edges( frame( [ closed ], [ left ], 5 ) ), [] );
	assert.deepEqual( edges( frame( [ open ], [ left ], 5 ) ), [] );
	assert.deepEqual( edges( frame( [ closed ] ) ), [] );
	assert.deepEqual( edges( frame( [ open ], [ left ], 3 ) ), [] );
	assert.deepEqual( edges( frame( [ closed ], [ left ], 6 ) ), [ 'pinchstart' ] );
	const inBand = frame( [ intermediate ], [ left ], 5 );
	assert.deepEqual( edges( inBand ), [] );
	assert.equal( inBand.at( - 1 ).hands[ 0 ].pinching, true );
	assert.deepEqual( edges( frame( [ open ], [ left ], 6 ) ), [ 'pinchend' ] );

} );

test( 'un repère invalide ou un trou d’inférence annule la prise, puis impose une nouvelle ouverture', () => {

	const gestures = new WebcamHandGestures();
	const frame = drive( gestures );
	const open = webcamHand();
	const closed = webcamHand( { pinchRatio: 0.08 } );
	frame( [ open ], [ left ], 4 );
	assert.deepEqual( edges( frame( [ closed ], [ left ], 6 ) ), [ 'pinchstart' ] );
	const partial = closed.map( ( point, index ) => index === 8 ? { x: NaN, y: NaN } : point );
	const [ lost ] = frame( [ partial ] );
	assert.deepEqual( lost.events, [ { type: 'handlost', hand: 'left', reason: 'tracking' } ] );
	assert.equal( lost.hands[ 0 ].tracked, false );
	assert.equal( lost.hands[ 0 ].validLandmarks, 20 );
	assert.equal( lost.hands[ 0 ].distance, null );
	assert.deepEqual( edges( frame( [ closed ], [ left ], 5 ) ), [] );
	frame( [ open ], [ left ], 4 );
	assert.deepEqual( edges( frame( [ closed ], [ left ], 5 ) ), [ 'pinchstart' ] );
	assert.deepEqual(
		gestures.update( { landmarks: [ open ], handedness: [ left ], timestamp: 6000 } ).events,
		[ { type: 'handlost', hand: 'left', reason: 'stale-frame' } ]
	);
	assert.deepEqual( gestures.reset( 'camera-changed' ).events, [ { type: 'handlost', hand: 'left', reason: 'camera-changed' } ] );
	assert.deepEqual( gestures.reset( 'camera-changed' ).events, [] );

} );

test( 'le roulis filtre le chemin angulaire court au passage de π et −π', () => {

	const gestures = new WebcamHandGestures();
	const frame = drive( gestures );
	const [ previous ] = frame( [ webcamHand( { roll: Math.PI - 0.08, x: 0.52, y: 0.42 } ) ] );
	const [ current ] = frame( [ webcamHand( { roll: - Math.PI + 0.08, x: 0.52, y: 0.42 } ) ] );
	const delta = current.hands[ 0 ].roll - previous.hands[ 0 ].roll;
	assert.ok( Math.abs( delta ) > 0.02 && Math.abs( delta ) < 0.16 );

} );

test( 'les deux paumes ouvertes activent un zoom progressif, malgré un ordre de détection variable', () => {

	const gestures = new WebcamHandGestures();
	const frame = drive( gestures );
	const first = webcamHand( { x: 0.70, size: 0.10 } );
	const second = webcamHand( { x: 0.31, size: 0.10 } );
	const prepared = frame( [ first, second ], [ left, right ], 6 );
	assert.equal( prepared[ 0 ].zoom.active, false );
	assert.equal( prepared.at( - 1 ).zoom.active, true );
	assert.equal( prepared.at( - 1 ).zoom.scale, 1 );
	const spread = frame(
		[ webcamHand( { x: 0.24, size: 0.10 } ), webcamHand( { x: 0.79, size: 0.10 } ) ], [ right, left ], 4
	);
	assert.deepEqual( spread[ 0 ].hands.map( ( hand ) => hand.handedness ), [ 'left', 'right' ] );
	assert.ok( spread.some( ( { zoom } ) => zoom.scale > 1 ) );
	assert.ok( spread.every( ( { zoom } ) => zoom.scale <= Math.exp( 0.06 ) ) );
	assert.deepEqual( edges( spread ), [] );
	const [ lost ] = frame( [ first ], [ left ] );
	assert.deepEqual( lost.events, [ { type: 'handlost', hand: 'right', reason: 'tracking' } ] );
	assert.deepEqual( lost.zoom, { active: false, scale: 1 } );

} );
