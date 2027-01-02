/**
 * Transforme les 21 repères image de MediaPipe en intentions d'entrée bureau.
 * Toutes les distances sont des rapports ou des distances dans l'image, sans unité métrique.
 */
const HANDS = [ 'left', 'right' ];
const LANDMARK_COUNT = 21;
const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_MCP = 5;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const PINKY_MCP = 17;
const MIN_PALM_SIZE = 0.035;
const FINGERS = [ [ 5, 6, 8 ], [ 9, 10, 12 ], [ 13, 14, 16 ], [ 17, 18, 20 ] ];

export const WEBCAM_GESTURE_DEFAULTS = Object.freeze( {
	closeDistance: 0.22,
	openDistance: 0.36,
	closeDwellMs: 45,
	openDwellMs: 50,
	maxFrameGapMs: 300,
	zoomDwellMs: 180
} );

export const DEFAULT_WEBCAM_CALIBRATION = Object.freeze( { minX: 0.15, minY: 0.15, maxX: 0.85, maxY: 0.85 } );

function clamp( value, low, high ) {

	return Math.min( high, Math.max( low, value ) );

}

function finitePoint( point ) {

	return Number.isFinite( point?.x ) && Number.isFinite( point?.y );

}

function imageDistance( a, b, aspect ) {

	return Math.hypot( ( a.x - b.x ) * aspect, a.y - b.y );

}

function mapAxis( value, min, max ) {

	return clamp( ( value - min ) / ( max - min ), 0, 1 );

}

function smooth( value, target, dt, timeConstant ) {

	return value + ( target - value ) * ( 1 - Math.exp( - dt / timeConstant ) );

}

function smoothAngle( angle, target, dt ) {

	const difference = target - angle;
	const shortestDifference = Math.atan2( Math.sin( difference ), Math.cos( difference ) );
	return smooth( angle, angle + shortestDifference, dt, 65 );

}

function validCalibration( { minX, minY, maxX, maxY } ) {

	const values = [ minX, minY, maxX, maxY ];
	return values.every( ( value ) => Number.isFinite( value ) && value >= 0 && value <= 1 ) &&
		maxX - minX >= 0.15 && maxY - minY >= 0.15;

}

/** Centre la zone active sur un point image déjà orienté comme l'aperçu. */
export function centerWebcamCalibration( point, bounds = DEFAULT_WEBCAM_CALIBRATION ) {

	if ( ! finitePoint( point ) || ! validCalibration( bounds ) ) return null;
	const width = bounds.maxX - bounds.minX;
	const height = bounds.maxY - bounds.minY;
	const minX = clamp( point.x - width / 2, 0, 1 - width );
	const minY = clamp( point.y - height / 2, 0, 1 - height );
	return { minX, minY, maxX: minX + width, maxY: minY + height };

}

function extendedFinger( landmarks, [ base, middle, tip ], aspect, palmSize ) {

	const fingerLength = imageDistance( landmarks[ base ], landmarks[ tip ], aspect );
	const segmentLength = imageDistance( landmarks[ base ], landmarks[ middle ], aspect ) +
		imageDistance( landmarks[ middle ], landmarks[ tip ], aspect );
	return fingerLength >= 0.82 * segmentLength &&
		imageDistance( landmarks[ WRIST ], landmarks[ tip ], aspect ) >
			imageDistance( landmarks[ WRIST ], landmarks[ middle ], aspect ) + palmSize * 0.12;

}

function readObservation( landmarks, categories, aspect, mirrored ) {

	const category = categories?.[ 0 ];
	const label = ( category?.categoryName || category?.displayName || '' ).toLowerCase();
	const preferred = HANDS.includes( label ) ? label : null;
	const count = landmarks.slice( 0, LANDMARK_COUNT ).filter( finitePoint ).length;
	const wrist = finitePoint( landmarks[ WRIST ] ) ? landmarks[ WRIST ] : null;
	const detail = { preferred, wrist, validLandmarks: count };
	if ( count < LANDMARK_COUNT ) return detail;

	const palmLength = imageDistance( wrist, landmarks[ MIDDLE_MCP ], aspect );
	const palmWidth = imageDistance( landmarks[ INDEX_MCP ], landmarks[ PINKY_MCP ], aspect );
	const palmSize = Math.max( palmLength, palmWidth );
	if ( ! Number.isFinite( palmSize ) || palmSize < MIN_PALM_SIZE ) return detail;

	const index = landmarks[ INDEX_TIP ];
	const middle = landmarks[ MIDDLE_MCP ];
	const distance = imageDistance( index, landmarks[ THUMB_TIP ], aspect ) / palmSize;
	const extended = FINGERS.map( ( finger ) => extendedFinger( landmarks, finger, aspect, palmSize ) );
	return {
		...detail,
		rawPoint: { x: mirrored ? 1 - index.x : index.x, y: index.y },
		palmCenter: { x: ( wrist.x + middle.x ) * 0.5, y: ( wrist.y + middle.y ) * 0.5 },
		palmSize,
		distance,
		// Le poignet et le majeur définissent le roulis dans le plan image.
		roll: palmLength > MIN_PALM_SIZE * 0.5
			? Math.atan2( ( middle.x - wrist.x ) * aspect * ( mirrored ? - 1 : 1 ), wrist.y - middle.y )
			: null,
		pointing: extended[ 0 ],
		openPalm: extended.every( Boolean ) && distance >= 0.52
	};

}

/** Conserve des identités indépendantes de l'ordre MediaPipe sur la dernière image. */
function assignHands( observations, previous, aspect ) {

	const cost = ( current, id ) => {

		const prior = previous.get( id );
		const labelCost = current.preferred && current.preferred !== id ? 0.16 : 0;
		if ( prior?.wrist && current.wrist ) return imageDistance( prior.wrist, current.wrist, aspect ) + labelCost;
		const expected = current.wrist?.x >= 0.5 ? 'left' : 'right';
		return 0.18 + labelCost + ( ! current.preferred && expected !== id ? 0.08 : 0 );

	};
	const [ first, second ] = observations;
	if ( ! first ) return [];
	const [ left, right ] = HANDS;
	const primary = cost( first, left ) + ( second ? cost( second, right ) : 0 ) <=
		cost( first, right ) + ( second ? cost( second, left ) : 0 ) ? 0 : 1;
	return second ? [ [ HANDS[ primary ], first ], [ HANDS[ 1 - primary ], second ] ] : [ [ HANDS[ primary ], first ] ];

}

function publicHand( id, track ) {

	return {
		id, handedness: id, tracked: Boolean( track.rawPoint ), validLandmarks: track.validLandmarks,
		point: track.point ?? null, rawPoint: track.rawPoint ?? null, palmSize: track.palmSize ?? null,
		distance: track.distance ?? null, roll: track.roll ?? null,
		pointing: track.pointing ?? false, pinching: track.pinching ?? false
	};

}

export class WebcamHandGestures {

	constructor( { calibration = DEFAULT_WEBCAM_CALIBRATION, mirrored = true, ...gestureOptions } = {} ) {

		this.options = { ...WEBCAM_GESTURE_DEFAULTS, ...gestureOptions };
		const { closeDistance, openDistance, closeDwellMs, openDwellMs, maxFrameGapMs, zoomDwellMs } = this.options;
		if ( ! [ closeDistance, openDistance, closeDwellMs, openDwellMs, maxFrameGapMs, zoomDwellMs ].every( Number.isFinite ) ||
			closeDistance <= 0 || openDistance <= closeDistance || closeDwellMs < 0 || openDwellMs < 0 ||
			maxFrameGapMs <= 0 || zoomDwellMs < 0 ) throw new RangeError( 'Paramètres de gestes webcam invalides.' );

		this.mirrored = mirrored;
		this._hands = new Map();
		this.setCalibration( calibration );

	}

	get calibration() {

		return { ...this._calibration };

	}

	setCalibration( bounds ) {

		if ( ! validCalibration( bounds ) ) throw new RangeError( 'Définissez une zone de calibration valide dans l’image.' );
		this._calibration = { ...bounds };
		return this.reset( 'calibration' );

	}

	reset( reason = 'tracking' ) {

		const events = [];
		for ( const [ hand, track ] of this._hands ) {

			if ( track.rawPoint ) events.push( { type: 'handlost', hand, reason } );

		}
		this._hands.clear();
		this._lastTime = null;
		this._resetZoom();
		return { hands: [], events, zoom: { active: false, scale: 1 } };

	}

	update( { landmarks = [], handedness = [], width, height, timestamp } ) {

		if ( ! Number.isFinite( timestamp ) ) return this.reset( 'invalid-frame' );
		if ( timestamp === this._lastTime ) return this._result( [], { active: this._zoomAnchor !== null, scale: 1 } );
		const elapsed = this._lastTime === null ? 0 : timestamp - this._lastTime;
		const events = elapsed < 0 || elapsed > this.options.maxFrameGapMs ? this.reset( 'stale-frame' ).events : [];
		const dt = this._lastTime === null ? 0 : elapsed;
		this._lastTime = timestamp;
		const ratio = width / height;
		const aspect = Number.isFinite( ratio ) && ratio > 0 ? ratio : 1;
		const candidates = landmarks.slice( 0, 2 ).map( ( points, i ) => readObservation( points ?? [], handedness[ i ], aspect, this.mirrored ) );
		const assigned = new Map( assignHands( candidates, this._hands, aspect ) );
		for ( const id of HANDS ) {

			const former = this._hands.get( id );
			const current = assigned.get( id );
			// Un déplacement abrupt du poignet peut correspondre à une autre main
			// ou à une relocalisation du détecteur. Il annule une éventuelle prise.
			const jump = former?.wrist && current?.wrist && imageDistance( former.wrist, current.wrist, aspect ) > 0.4;
			if ( former?.rawPoint && ( ! current?.rawPoint || jump ) ) events.push( { type: 'handlost', hand: id, reason: 'tracking' } );
			if ( ! current ) this._hands.delete( id );
			else if ( ! current.rawPoint ) this._hands.set( id, current );
			else this._updateHand( id, current, jump ? null : former, timestamp, dt, events );

		}
		return this._result( events, this._readZoom( timestamp, aspect, dt ) );

	}

	_updateHand( id, current, former, now, dt, events ) {

		const { minX, minY, maxX, maxY } = this._calibration;
		const point = { x: mapAxis( current.rawPoint.x, minX, maxX ), y: mapAxis( current.rawPoint.y, minY, maxY ) };
		const track = {
			...current, point, roll: current.roll ?? former?.roll ?? 0,
			armed: false, pinching: false, edgeSince: null
		};
		if ( former?.rawPoint ) {

			track.point = {
				x: smooth( former.point.x, point.x, dt, 52 ),
				y: smooth( former.point.y, point.y, dt, 52 )
			};
			track.roll = smoothAngle( former.roll, track.roll, dt );
			track.palmSize = smooth( former.palmSize, track.palmSize, dt, 65 );
			track.distance = smooth( former.distance, track.distance, dt, 27 );
			track.armed = former.armed;
			track.pinching = former.pinching;
			track.edgeSince = former.edgeSince;

		}
		const closing = track.armed && ! track.pinching;
		const beyondThreshold = closing ? track.distance <= this.options.closeDistance : track.distance >= this.options.openDistance;
		track.edgeSince = beyondThreshold ? track.edgeSince ?? now : null;
		const dwell = closing ? this.options.closeDwellMs : this.options.openDwellMs;
		if ( track.edgeSince !== null && now - track.edgeSince >= dwell ) {

			if ( track.armed ) events.push( { type: closing ? 'pinchstart' : 'pinchend', hand: id } );
			track.pinching = closing;
			track.armed = true;
			track.edgeSince = null;

		}
		this._hands.set( id, track );

	}

	_resetZoom() {

		this._zoomSince = null;
		this._zoomDistance = null;
		this._zoomAnchor = null;

	}

	_readZoom( now, aspect, dt ) {

		const [ left, right ] = HANDS.map( ( id ) => this._hands.get( id ) );
		const valid = left?.openPalm && right?.openPalm && ! left.pinching && ! right.pinching;
		const separation = valid ? imageDistance( left.palmCenter, right.palmCenter, aspect ) : 0;
		if ( separation < 0.20 ) {

			this._resetZoom();
			return { active: false, scale: 1 };

		}
		this._zoomSince ??= now;
		this._zoomDistance = this._zoomDistance === null ? separation : smooth( this._zoomDistance, separation, dt, 80 );
		if ( now - this._zoomSince < this.options.zoomDwellMs ) return { active: false, scale: 1 };
		this._zoomAnchor ??= this._zoomDistance;
		const change = Math.log( this._zoomDistance / this._zoomAnchor );
		const step = Math.abs( change ) < 0.015 ? 0 : clamp( change, - 0.06, 0.06 );
		const scale = Math.exp( step );
		this._zoomAnchor *= scale;
		return { active: true, scale };

	}

	_result( events, zoom ) {

		const hands = [];
		for ( const id of HANDS ) {

			const track = this._hands.get( id );
			if ( track ) hands.push( publicHand( id, track ) );

		}
		return { hands, events, zoom };

	}

}
