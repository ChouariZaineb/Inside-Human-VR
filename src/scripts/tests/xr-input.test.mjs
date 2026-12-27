import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const threeStub = new URL( './fixtures/three-xr.mjs', import.meta.url ).href;
const presenterStub = 'data:text/javascript,' + encodeURIComponent( [
	'export class XRPresenter extends EventDispatcher {',
	'	constructor( engine ) { super(); this.engine = engine; }',
	'	async start( session ) { this.session = session; this.referenceSpace = {}; this.acceptsInput = true; return true; }',
	'	stop() { this.session = this.referenceSpace = null; this.acceptsInput = false; }',
	'}',
	'import { EventDispatcher } from ' + JSON.stringify( threeStub ) + ';'
].join( '\n' ) );
const hooks = registerHooks( {
	resolve( specifier, context, nextResolve ) {

		if ( specifier === 'three/webgpu' || specifier === 'three/addons/webxr/XRControllerModelFactory.js' ) {

			return { url: threeStub, shortCircuit: true };

		}
		if ( specifier === './XRPresenter.mjs' ) return { url: presenterStub, shortCircuit: true };
		return nextResolve( specifier, context );

	}
} );
const { XRManager } = await import( '../core/XRManager.mjs' );
hooks.deregister();
const { EventDispatcher, Group, Matrix4 } = await import( threeStub );

function source( handedness, gamepad = null ) {

	return { handedness, targetRayMode: 'tracked-pointer', targetRaySpace: {}, gripSpace: {}, gamepad };

}

function poseAt( x ) {

	const matrix = new Matrix4();
	matrix.elements[ 12 ] = x;
	return { transform: { matrix: Float32Array.from( matrix.elements ) } };

}

async function openSession( t, ...inputSources ) {

	const session = Object.assign( new EventTarget(), {
		inputSources,
		async end() { this.dispatchEvent( new Event( 'end' ) ); }
	} );
	const globalNavigator = Object.getOwnPropertyDescriptor( globalThis, 'navigator' );
	const xr = Object.assign( new EventTarget(), {
		async isSessionSupported() { return true; },
		async requestSession() { return session; }
	} );
	Object.defineProperty( globalThis, 'navigator', { value: { xr }, configurable: true } );
	t.after( () => Object.defineProperty( globalThis, 'navigator', globalNavigator ) );
	t.mock.method( console, 'info', () => {} );

	const engine = Object.assign( new EventDispatcher(), {
		isReady: true,
		player: new Group(),
		pauseDesktopLoop() {},
		resetCameraPose() {}
	} );
	const manager = new XRManager( engine );
	await manager.init();
	assert.equal( await manager.enter(), true );
	t.after( () => manager.exit() );

	const frame = ( pose ) => ( {
		session,
		getPose: ( space, referenceSpace ) => {

			assert.equal( referenceSpace, manager.presenter.referenceSpace );
			return typeof pose === 'function' ? pose( space ) : pose;

		}
	} );
	const emit = ( type, data ) => session.dispatchEvent( Object.assign( new Event( type ), data ) );
	return {
		manager,
		change: ( added, removed ) => emit( 'inputsourceschange', { added, removed } ),
		update: ( pose ) => manager.presenter.dispatchEvent( { type: 'frame', frame: frame( pose ), referenceSpace: manager.presenter.referenceSpace } ),
		action: ( type, source, pose ) => emit( type, { inputSource: source, frame: frame( pose ) } )
	};

}

test( 'une source n’est liée qu’une fois et une source disponible reprend l’emplacement libéré', async ( t ) => {

	const left = source( 'left' );
	const right = source( 'right' );
	const spare = source( 'right' );
	const gaze = { ...source( 'none' ), targetRayMode: 'gaze' };
	const { manager, change, update } = await openSession( t, right, right, left, gaze, spare );
	const attached = () => manager.controllers.map( ( controller ) => controller.userData.inputSource );
	assert.deepEqual( attached(), [ left, right ] );
	change( [ right, left ], [] );
	assert.deepEqual( attached(), [ left, right ] );

	update( poseAt( 1 ) );
	const lost = [];
	manager.addEventListener( 'inputlost', ( { controller, reason } ) => lost.push( [ controller.userData.index, reason ] ) );
	change( [], [ right ] );
	assert.deepEqual( attached(), [ left, spare ] );
	assert.equal( manager.controllers[ 1 ].visible, false );
	assert.deepEqual( lost, [ [ 1, 'disconnected' ] ] );
	change( [ right ], [ spare ] );
	assert.deepEqual( attached(), [ left, right ] );
	update( poseAt( 2 ) );
	assert.equal( manager.controllers[ 1 ].matrix.elements[ 12 ], 2 );

} );

test( 'la gâchette utilise la frame de select, une seule fois par geste suivi', async ( t ) => {

	const right = source( 'right' );
	const { manager, action, update } = await openSession( t, right );
	update( poseAt( 1 ) );
	const selected = [];
	const lost = [];
	manager.addEventListener( 'select', ( { rayMatrix } ) => selected.push( rayMatrix[ 12 ] ) );
	manager.addEventListener( 'inputlost', ( { reason } ) => lost.push( reason ) );

	action( 'selectstart', right, poseAt( 2 ) );
	assert.deepEqual( selected, [] );
	action( 'select', right, poseAt( 3 ) );
	action( 'select', right, poseAt( 4 ) );
	action( 'selectend', right );
	assert.deepEqual( selected, [ 3 ] );

	action( 'selectstart', right );
	update( null );
	const controller = manager.controllers[ 1 ];
	assert.equal( controller.visible, false );
	assert.equal( controller.matrix.elements[ 12 ], 0 );
	update( null );
	assert.deepEqual( lost, [ 'tracking' ] );
	update( poseAt( 5 ) );
	assert.equal( controller.visible, true );
	action( 'select', right, poseAt( 6 ) );
	action( 'selectend', right );
	assert.deepEqual( selected, [ 3 ] );

	action( 'selectstart', right );
	action( 'select', right, poseAt( 7 ) );
	action( 'selectend', right );
	assert.deepEqual( selected, [ 3, 7 ] );

} );

test( 'le grip distingue un lâcher complet d’une annulation, même après une pose perdue', async ( t ) => {

	const right = source( 'right' );
	const { manager, action, update } = await openSession( t, right );
	update( poseAt( 1 ) );
	const actions = [];
	for ( const type of [ 'squeezestart', 'squeeze', 'squeezeend', 'inputlost' ] ) {

		manager.addEventListener( type, ( { rayMatrix } ) => actions.push( [ type, rayMatrix?.[ 12 ] ] ) );

	}
	action( 'squeezestart', right, poseAt( 2 ) );
	action( 'squeezestart', right, poseAt( 3 ) );
	action( 'squeeze', right, poseAt( 4 ) );
	action( 'squeezeend', right );
	action( 'squeezestart', right, poseAt( 5 ) );
	action( 'squeezeend', right );
	action( 'squeezestart', right, poseAt( 6 ) );
	action( 'squeeze', right, ( space ) => space === right.targetRaySpace ? poseAt( 7 ) : null );
	action( 'squeezeend', right );
	assert.deepEqual( actions, [
		[ 'squeezestart', 2 ], [ 'squeeze', 4 ],
		[ 'squeezestart', 5 ], [ 'squeezeend', undefined ],
		[ 'squeezestart', 6 ], [ 'inputlost', undefined ]
	] );

} );

test( 'les axes du pavé tactile restent distincts des axes du joystick', async ( t ) => {

	const gamepad = { mapping: 'xr-standard', axes: [ 0.8, 0.9 ] };
	const right = source( 'right', gamepad );
	const { manager, update } = await openSession( t, right );
	const controller = manager.controllers[ 1 ];
	update( poseAt( 1 ) );
	assert.deepEqual( manager.getThumbstick( controller ), { x: 0, y: 0 } );
	gamepad.axes.push( 0.3, -0.5 );
	assert.deepEqual( manager.getThumbstick( controller ), { x: 0.3, y: -0.5 } );

	gamepad.mapping = '';
	const model = manager.grips[ 1 ].userData.controllerModel;
	assert.deepEqual( manager.getThumbstick( controller ), { x: 0, y: 0 } );
	model.motionController = {
		xrInputSource: right,
		components: {
			pad: { type: 'touchpad', gamepadIndices: { xAxis: 0, yAxis: 1 } },
			stick: { type: 'thumbstick', gamepadIndices: { xAxis: 3, yAxis: 2 } }
		}
	};
	assert.deepEqual( manager.getThumbstick( controller ), { x: -0.5, y: 0.3 } );
	delete model.motionController.components.stick.gamepadIndices.yAxis;
	assert.deepEqual( manager.getThumbstick( controller ), { x: -0.5, y: 0 } );
	update( null );
	assert.deepEqual( manager.getThumbstick( controller ), { x: 0, y: 0 } );

} );
