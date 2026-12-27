import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const threeStub = new URL( './fixtures/three-xr.mjs', import.meta.url ).href;
const controllerFactory = 'three/addons/webxr/XRControllerModelFactory.js';
const hooks = registerHooks( {
	resolve( specifier, context, nextResolve ) {

		if ( specifier === 'three/webgpu' || specifier === controllerFactory ) {

			return { url: threeStub, shortCircuit: true };

		}
		return nextResolve( specifier, context );

	}
} );
const { Engine } = await import( '../core/Engine.mjs' );
const { XRManager } = await import( '../core/XRManager.mjs' );
hooks.deregister();
const { Matrix4, WebGPUCoordinateSystem } = await import( threeStub );

function translation( x, y, z ) {

	return Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1 );

}

function xrView( eye, { x = 0, y = 0, width = 1000, height = 1000, shift = 0, offset = 0 } = {} ) {

	// Projection WebGL d'un frustum asymétrique, profondeur NDC [-1, 1].
	const near = 0.1;
	const far = 50;
	return {
		eye,
		viewport: { x, y, width, height },
		projectionMatrix: Float32Array.of( 1.2, 0, 0, 0, 0, 1.5, 0, 0, shift, 0.125, -( far + near ) / ( far - near ), -1, 0, 0, -2 * far * near / ( far - near ), 0 ),
		transform: { matrix: translation( 1 + offset, 2, 3 ) }
	};

}

function viewerPose( ...views ) {

	return { transform: { matrix: translation( 1, 2, 3 ) }, views };

}

class FakeReferenceSpace extends EventTarget {

	offsets = [];

	getOffsetReferenceSpace( transform ) {

		const offset = new FakeReferenceSpace();
		this.offsets.push( { transform, offset } );
		return offset;

	}

	reset( inverse ) {

		const transform = inverse ? { inverse: { matrix: inverse } } : null;
		this.dispatchEvent( Object.assign( new Event( 'reset' ), { transform } ) );

	}

}

class FakeSession extends EventTarget {

	inputSources = [];
	frames = new Map();
	listenersByType = new Map();
	endCalls = 0;
	frameId = 0;
	referenceSpaceRequested = Promise.withResolvers();
	referenceSpace = Promise.resolve( new FakeReferenceSpace() );
	visibilityState = 'visible';
	finish = async () => this.endFromDevice();

	addEventListener( type, listener, options ) {

		if ( ! this.listenersByType.has( type ) ) this.listenersByType.set( type, new Set() );
		this.listenersByType.get( type ).add( listener );
		super.addEventListener( type, listener, options );

	}

	removeEventListener( type, listener, options ) {

		this.listenersByType.get( type )?.delete( listener );
		super.removeEventListener( type, listener, options );

	}

	updateRenderState( { baseLayer } ) { this.baseLayer = baseLayer; }

	requestReferenceSpace( type ) {

		assert.equal( type, 'local-floor' );
		this.referenceSpaceRequested.resolve();
		return this.referenceSpace;

	}

	requestAnimationFrame( callback ) {

		assert.equal( this.frames.size, 0, 'a session may schedule only one callback' );
		assert.equal( this.engine.renderer.desktopLoop, null, 'desktop must yield before XR schedules a frame' );
		this.frames.set( ++ this.frameId, callback );
		return this.frameId;

	}

	cancelAnimationFrame( id ) { this.frames.delete( id ); }

	end() {

		this.endCalls ++;
		return this.finish();

	}

	endFromDevice() {

		this.dispatchEvent( Object.assign( new Event( 'end' ), { session: this } ) );

	}

	changeVisibility( state ) {

		this.visibilityState = state;
		this.dispatchEvent( new Event( 'visibilitychange' ) );

	}

	takeFrame() {

		const [ id, callback ] = this.frames.entries().next().value;
		return ( getViewerPose = () => viewerPose( xrView( 'none', { width: 2000 } ) ) ) => {

			this.frames.delete( id );
			callback( 16, { session: this, getViewerPose, getPose: () => null } );

		};

	}

}

class FakeXR extends EventTarget {

	requests = 0;
	open = async () => this.session;

	async isSessionSupported() { return true; }

	requestSession( mode, { requiredFeatures } ) {

		assert.equal( mode, 'immersive-vr' );
		assert.deepEqual( requiredFeatures, [ 'local-floor' ] );
		this.requests ++;
		return this.open();

	}

}

class FakeWebGLLayer {

	framebufferWidth = 2000;
	framebufferHeight = 1000;

	constructor( session, gl ) { this.framebuffer = gl.layerFramebuffer; }
	getViewport( view ) { return view.viewport; }

}

class FakeWebGL2 {

	READ_FRAMEBUFFER = 0x8ca8;
	DRAW_FRAMEBUFFER = 0x8ca9;
	FRAMEBUFFER_COMPLETE = 0x8cd5;
	FRAMEBUFFER_INCOMPLETE_ATTACHMENT = 0x8cd6;
	NO_ERROR = 0;
	INVALID_OPERATION = 0x0502;
	drawingBufferWidth = 2000;
	drawingBufferHeight = 1000;
	layerFramebuffer = {};
	textures = new Set();
	framebuffers = new Set();
	bindings = new Map();
	framebufferStatus = new Map();
	checks = [];
	blits = [];
	blitError = this.NO_ERROR;
	lastError = this.NO_ERROR;
	compatible = async () => {};

	makeXRCompatible() { return this.compatible(); }
	isContextLost() { return false; }
	getError() {

		const error = this.lastError;
		this.lastError = this.NO_ERROR;
		return error;

	}
	checkFramebufferStatus( target ) {

		this.checks.push( [ target, this.bindings.get( target ) ] );
		return this.framebufferStatus.get( target ) ?? this.FRAMEBUFFER_COMPLETE;

	}

	createTexture() {

		const texture = {};
		this.textures.add( texture );
		return texture;

	}

	createFramebuffer() {

		const framebuffer = {};
		this.framebuffers.add( framebuffer );
		return framebuffer;

	}

	deleteTexture( texture ) { assert.ok( this.textures.delete( texture ) ); }
	deleteFramebuffer( framebuffer ) { assert.ok( this.framebuffers.delete( framebuffer ) ); }
	bindTexture() {}
	texParameteri() {}
	bindFramebuffer( target, framebuffer ) { this.bindings.set( target, framebuffer ); }
	framebufferTexture2D() {}
	pixelStorei() {}
	texImage2D() {}
	blitFramebuffer( ...args ) {

		this.blits.push( args );
		this.lastError = this.blitError;

	}

}

function stubGlobal( t, name, value ) {

	const descriptor = Object.getOwnPropertyDescriptor( globalThis, name );
	Object.defineProperty( globalThis, name, { value, configurable: true } );
	t.after( () => {

		if ( descriptor ) Object.defineProperty( globalThis, name, descriptor );
		else delete globalThis[ name ];

	} );

}

async function setup( t ) {

	const xr = new FakeXR();
	const navigator = { xr, gpu: {} };
	const window = Object.assign( new EventTarget(), { innerWidth: 800, innerHeight: 600, devicePixelRatio: 2 } );
	const canvas = Object.assign( new EventTarget(), { getContext: () => xr.gl } );
	stubGlobal( t, 'navigator', navigator );
	stubGlobal( t, 'window', window );
	stubGlobal( t, 'document', { createElement: () => canvas } );
	stubGlobal( t, 'XRWebGLLayer', FakeWebGLLayer );
	stubGlobal( t, 'XRRigidTransform', class {

		constructor( position, orientation ) { Object.assign( this, { position, orientation } ); }

	} );
	t.mock.method( console, 'info', () => {} );
	t.mock.method( console, 'error', () => {} );

	const engine = new Engine( { appendChild() {} } );
	await engine.init();
	const button = new EventTarget();
	const manager = new XRManager( engine, button );
	const events = [];
	for ( const type of [ 'sessionstart', 'sessionend', 'error', 'supportchange' ] ) {

		manager.addEventListener( type, ( event ) => events.push( event ) );

	}
	await manager.init();

	function newSession() {

		const session = new FakeSession();
		session.engine = engine;
		xr.session = session;
		xr.gl = new FakeWebGL2();
		return { session, gl: xr.gl };

	}

	return { manager, engine, button, xr, navigator, canvas, events, newSession };

}

function assertDesktop( { manager, engine, button } ) {

	assert.equal( manager.state, 'idle' );
	assert.equal( manager.isPresenting, false );
	assert.equal( manager.presenter.session, null );
	assert.equal( manager.presenter.referenceSpace, null );
	assert.equal( engine.isVR(), false );
	assert.equal( typeof engine.renderer.desktopLoop, 'function' );
	assert.equal( button.disabled, false );
	assert.equal( button.textContent, 'Entrer en VR' );

}

function assertClean( session, gl ) {

	assert.equal( session.frames.size, 0 );
	for ( const [ type, listeners ] of session.listenersByType ) assert.equal( listeners.size, 0, type );
	if ( gl ) {

		assert.equal( gl.textures.size, 0 );
		assert.equal( gl.framebuffers.size, 0 );

	}

}

test( 'le diagnostic mesure uniquement les transferts réussis et conserve les données de la session fermée', async ( t ) => {

	const { manager, engine, xr, newSession } = await setup( t );
	let clock = 0;
	stubGlobal( t, 'performance', { now: () => clock } );
	assert.equal( manager.getDiagnostics().presentation, null );
	xr.isSessionSupported = () => new Promise( () => {} );
	assert.equal( await manager.init( 1 ), false );
	assert.equal( manager.getDiagnostics().supportStatus, 'timeout' );
	assert.equal( manager.getDiagnostics().immersiveVRSupported, null );
	xr.isSessionSupported = async () => true;
	await manager.init();
	const disable = manager.enableDiagnostics( () => 'iwer' );
	engine.start();
	const { session, gl } = newSession();
	session.enabledFeatures = [ 'local-floor' ];
	assert.equal( await manager.enter(), true );
	let snapshot = manager.getDiagnostics();
	assert.deepEqual( snapshot.grantedFeatures, [ 'local-floor' ] );
	assert.equal( snapshot.presentation.firstFrameSubmitted, false );
	assert.equal( snapshot.presentation.headTracked, null );
	assert.equal( snapshot.presentation.submittedFrames, 0 );
	assert.equal( snapshot.presentation.callbackRateHz, null );

	t.mock.method( gl, 'texImage2D', () => { clock += 2; } );
	const left = xrView( 'left', { y: 18, height: 960 } );
	const right = xrView( 'right', { x: 1000, y: 25, height: 960 } );
	session.takeFrame()( () => viewerPose( left, right ) );
	snapshot = manager.getDiagnostics();
	assert.equal( snapshot.presentation.firstFrameSubmitted, true );
	assert.equal( snapshot.presentation.submittedFrames, 1 );
	assert.equal( snapshot.presentation.activeViewCount, 2 );
	assert.deepEqual( snapshot.presentation.views.map( ( { y } ) => y ), [ 18, 25 ] );
	assert.equal( snapshot.presentation.cpuTransferMs, 2 );

	clock = 500;
	session.takeFrame()( () => viewerPose( left ) );
	snapshot = manager.getDiagnostics();
	assert.equal( snapshot.presentation.submittedFrames, 2 );
	assert.equal( snapshot.presentation.activeViewCount, 1 );
	assert.equal( snapshot.presentation.callbackRateHz, 2 );
	assert.equal( snapshot.presentation.headTracked, true );
	clock = 1600;
	assert.equal( manager.getDiagnostics().presentation.callbackRateHz, null );

	session.takeFrame()( () => null );
	snapshot = manager.getDiagnostics();
	assert.equal( snapshot.presentation.headTracked, false );
	assert.equal( snapshot.presentation.activeViewCount, null );
	assert.equal( snapshot.presentation.submittedFrames, 2 );

	gl.blitError = gl.INVALID_OPERATION;
	session.takeFrame()( () => viewerPose( left, right ) );
	snapshot = manager.getDiagnostics();
	assert.equal( snapshot.state, 'idle' );
	assert.equal( snapshot.presentation, null );
	assert.equal( snapshot.lastSession.presentation.submittedFrames, 2 );
	assert.equal( snapshot.lastSession.presentation.firstFrameSubmitted, true );
	assertClean( session, gl );
	disable();
	assert.equal( manager.getDiagnostics().lastSession, null );

} );

test( 'le support VR ne suffit pas à entrer tant que le moteur ne tourne pas', async ( t ) => {

	const app = await setup( t );
	const { manager, engine, button, xr, events, navigator } = app;
	assert.equal( manager.supported, true );
	assert.equal( engine.isReady, false );
	assert.equal( button.disabled, true );
	assert.equal( await manager.enter(), false );
	assert.equal( xr.requests, 0 );
	engine.start();
	assert.equal( engine.isReady, true );
	assertDesktop( app );

	delete navigator.xr;
	assert.equal( await manager.init(), false );
	assert.equal( events.at( - 1 ).type, 'supportchange' );
	assert.equal( events.at( - 1 ).supported, false );
	assert.equal( button.disabled, true );

} );

test( 'le démarrage du moteur respecte une pause du bureau déjà demandée', async ( t ) => {

	const { engine } = await setup( t );
	let ready = 0;
	engine.addEventListener( 'ready', () => ready ++ );
	engine.pauseDesktopLoop( true );
	engine.start();
	engine.start();
	assert.equal( ready, 1 );
	assert.equal( engine.renderer.desktopLoop, null );
	engine.pauseDesktopLoop( false );
	assert.equal( typeof engine.renderer.desktopLoop, 'function' );

} );

test( 'les transitions bloquent les doubles demandes et les doubles fermetures', { timeout: 5000 }, async ( t ) => {

	const app = await setup( t );
	const { manager, engine, button, xr, newSession } = app;
	const { session, gl } = newSession();
	const request = Promise.withResolvers();
	const reference = Promise.withResolvers();
	const close = Promise.withResolvers();
	xr.open = () => request.promise;
	session.referenceSpace = reference.promise;
	session.finish = () => close.promise;
	engine.start();
	const enter = manager.enter();
	assert.equal( manager.state, 'requesting' );
	assert.equal( button.disabled, true );
	assert.ok( engine.renderer.desktopLoop );
	await manager.toggle();
	assert.equal( xr.requests, 1 );

	request.resolve( session );
	await session.referenceSpaceRequested.promise;
	assert.equal( manager.state, 'initializing' );
	assert.equal( button.disabled, true );
	assert.equal( engine.renderer.desktopLoop, null );
	await manager.toggle();
	assert.equal( session.endCalls, 0 );

	reference.resolve( new FakeReferenceSpace() );
	assert.equal( await enter, true );
	assert.equal( manager.state, 'presenting' );
	assert.equal( button.disabled, false );
	assert.equal( button.textContent, 'Quitter la VR' );

	const exit = manager.exit();
	assert.equal( manager.state, 'closing' );
	assert.equal( button.disabled, true );
	assert.equal( engine.renderer.desktopLoop, null );
	await manager.toggle();
	assert.equal( session.endCalls, 1 );
	session.endFromDevice();
	assert.equal( await exit, true );
	close.resolve();
	assertDesktop( app );
	assertClean( session, gl );

} );

for ( const boundary of [ 'makeXRCompatible', 'requestReferenceSpace' ] ) {

	test( `une fin native pendant ${boundary} nettoie immédiatement et la promesse révolue reste sans effet`, { timeout: 5000 }, async ( t ) => {

		const app = await setup( t );
		const { manager, engine, events, newSession } = app;
		const first = newSession();
		const pending = Promise.withResolvers();
		const compatibilityRequested = Promise.withResolvers();
		if ( boundary === 'makeXRCompatible' ) {

			first.gl.compatible = () => {

				compatibilityRequested.resolve();
				return pending.promise;

			};

		} else {

			first.session.referenceSpace = pending.promise;

		}
		engine.start();
		const enter = manager.enter();
		await ( boundary === 'makeXRCompatible' ? compatibilityRequested.promise : first.session.referenceSpaceRequested.promise );
		first.session.endFromDevice();
		assert.equal( await enter, false );
		assertDesktop( app );
		assertClean( first.session, first.gl );
		assert.equal( first.session.endCalls, 0 );
		assert.deepEqual( events.filter( ( event ) => event.type === 'error' ).map( ( event ) => event.stage ), [ 'interrupted' ] );
		assert.equal( events.some( ( event ) => event.type === 'sessionstart' || event.type === 'sessionend' ), false );

		const second = newSession();
		assert.equal( await manager.enter(), true );
		pending.resolve( new FakeReferenceSpace() );
		await Promise.resolve();
		assert.equal( manager.presenter.session, second.session );
		assert.equal( second.session.frames.size, 1 );
		assertClean( first.session, first.gl );
		await manager.exit();
		assertDesktop( app );
		assertClean( second.session, second.gl );

	} );

}

test( 'les erreurs de demande, de contexte et de repère laissent le bureau utilisable', { timeout: 5000 }, async ( t ) => {

	const app = await setup( t );
	const { manager, engine, xr, events, newSession } = app;
	engine.start();
	const desktop = engine.renderer.desktopLoop;
	const interrupted = new DOMException( 'Permission refusée', 'NotAllowedError' );
	xr.open = async () => { throw interrupted; };
	assert.equal( await manager.enter(), false );
	assert.equal( events.at( - 1 ).stage, 'request' );
	assert.equal( events.at( - 1 ).error, interrupted );
	assert.equal( engine.renderer.desktopLoop, desktop );
	assertDesktop( app );

	xr.open = async () => xr.session;
	const unavailable = newSession();
	xr.gl = null;
	assert.equal( await manager.enter(), false );
	assert.equal( events.at( - 1 ).stage, 'presentation' );
	assert.equal( unavailable.session.endCalls, 1 );
	assertClean( unavailable.session, unavailable.gl );
	assertDesktop( app );

	const missingFloor = newSession();
	const localFloor = Promise.withResolvers();
	missingFloor.session.referenceSpace = localFloor.promise;
	const enter = manager.enter();
	await missingFloor.session.referenceSpaceRequested.promise;
	assert.equal( missingFloor.gl.textures.size, 1 );
	assert.equal( missingFloor.gl.framebuffers.size, 1 );
	localFloor.reject( new DOMException( 'Repère indisponible', 'NotSupportedError' ) );
	assert.equal( await enter, false );
	assert.equal( events.at( - 1 ).stage, 'reference-space' );
	assert.equal( missingFloor.session.endCalls, 1 );
	assertClean( missingFloor.session, missingFloor.gl );
	assertDesktop( app );

} );

test( 'une fermeture refusée peut être réessayée, une erreur de frame rend le bureau', { timeout: 5000 }, async ( t ) => {

	const app = await setup( t );
	const { manager, engine, button, events, newSession } = app;
	const { session, gl } = newSession();
	engine.start();
	assert.equal( await manager.enter(), true );
	session.finish = async () => { throw new Error( 'Fermeture refusée' ); };
	await manager.exit();
	assert.equal( events.at( - 1 ).stage, 'closing' );
	assert.equal( manager.state, 'presenting' );
	assert.equal( button.disabled, false );
	assert.equal( engine.renderer.desktopLoop, null );

	session.finish = async () => session.endFromDevice();
	const end = Promise.withResolvers();
	manager.addEventListener( 'sessionend', end.resolve );
	session.takeFrame()( () => { throw new Error( 'Échec du rendu XR' ); } );
	await end.promise;
	assert.equal( events.filter( ( event ) => event.type === 'error' ).at( - 1 ).stage, 'frame' );
	assert.equal( session.endCalls, 2 );
	assertClean( session, gl );
	assertDesktop( app );

} );

test( 'trois cycles XR successifs rendent la boucle, la taille et la caméra au bureau', { timeout: 5000 }, async ( t ) => {

	const app = await setup( t );
	const { manager, engine, events, newSession } = app;
	let steps = 0;
	let firstFrames = 0;
	engine.onUpdate( () => steps ++ );
	manager.presenter.addEventListener( 'firstframe', () => firstFrames ++ );
	engine.start();
	let staleXRFrame;
	for ( let cycle = 1; cycle <= 3; cycle ++ ) {

		const { session, gl } = newSession();
		const source = { handedness: 'right', targetRaySpace: {}, targetRayMode: 'tracked-pointer' };
		session.inputSources = [ source ];
		const desktop = engine.renderer.desktopLoop;
		assert.equal( await manager.enter(), true );
		assert.equal( engine.isVR(), true );
		assert.equal( engine.renderer.desktopLoop, null );
		assert.equal( manager.presenter.hasSubmittedFrame, false );
		session.dispatchEvent( Object.assign( new Event( 'inputsourceschange' ), { added: [ source ], removed: [] } ) );
		assert.deepEqual( manager.controllers.map( ( controller ) => controller.userData.connected ), [ false, true ] );

		desktop( 16 );
		staleXRFrame?.();
		assert.equal( steps, 2 * ( cycle - 1 ), 'callbacks from old loops must not update the game' );
		session.takeFrame()();
		assert.equal( engine.renderer.xrFrames, cycle );
		assert.equal( firstFrames, cycle );
		assert.equal( manager.presenter.hasSubmittedFrame, true );
		assert.equal( engine.renderer.domElement.width, 2000 );
		assert.equal( engine.renderer.pixelRatio, 1 );
		assert.equal( engine.camera.position.y, 2 );
		staleXRFrame = session.takeFrame();

		if ( cycle === 2 ) session.endFromDevice();
		else await manager.exit();

		assertDesktop( app );
		assertClean( session, gl );
		assert.deepEqual( manager.controllers.map( ( controller ) => controller.userData.inputSource ), [ null, null ] );
		assert.equal( engine.renderer.domElement.width, 800 );
		assert.equal( engine.renderer.pixelRatio, 2 );
		assert.equal( engine.camera.position.y, 1.6 );
		engine.renderer.desktopLoop( 32 );
		assert.equal( engine.renderer.desktopFrames, cycle );
		assert.equal( steps, 2 * cycle );

	}
	assert.deepEqual( events.filter( ( event ) => event.type.startsWith( 'session' ) ).map( ( event ) => event.type ), [
		'sessionstart', 'sessionend', 'sessionstart', 'sessionend', 'sessionstart', 'sessionend'
	] );

} );

test( 'une session XR masquée ou défocalisée reprend seulement avec une pose fraîche', async ( t ) => {

	const { manager, engine, newSession } = await setup( t );
	const { session, gl } = newSession();
	const interruptions = [];
	const resumptions = [];
	let steps = 0;
	let submissions = 0;
	engine.onUpdate( () => steps ++ );
	manager.presenter.addEventListener( 'framesubmitted', () => submissions ++ );
	manager.addEventListener( 'interrupt', ( { reason } ) => interruptions.push( reason ) );
	manager.addEventListener( 'resume', ( { reason } ) => resumptions.push( reason ) );
	engine.start();
	assert.equal( await manager.enter(), true );
	assert.equal( manager.presenter.acceptsInput, false );
	session.takeFrame()();
	assert.equal( manager.presenter.acceptsInput, true );

	for ( const state of [ 'hidden', 'visible-blurred' ] ) {

		session.changeVisibility( state );
		assert.equal( manager.presenter.acceptsInput, false );
		assert.equal( manager.presenter.stereoCamera.cameras.length, 0 );
		assert.equal( manager.isPresenting, true );
		assert.equal( engine.renderer.desktopLoop, null );
		assert.equal( session.frames.size, 1 );
		const stepsBeforePause = steps;
		const renderBeforePause = submissions;
		session.takeFrame()( () => { assert.fail( 'aucune pose ne doit être lue pendant une interruption de visibilité' ); } );
		session.changeVisibility( 'visible' );
		assert.equal( manager.presenter.acceptsInput, false );
		session.takeFrame()( () => null );
		assert.equal( steps, stepsBeforePause );
		assert.equal( submissions, renderBeforePause );
		assert.equal( manager.presenter.acceptsInput, false );
		session.takeFrame()();
		assert.equal( manager.presenter.acceptsInput, true );
		assert.equal( steps, stepsBeforePause + 1 );
		assert.equal( submissions, renderBeforePause + 1 );

	}

	assert.deepEqual( interruptions, [ 'visibility', 'tracking', 'visibility', 'tracking' ] );
	assert.deepEqual( resumptions, [ 'tracking', 'tracking' ] );
	await manager.exit();
	assertClean( session, gl );

} );

test( 'le recentrage cumule les corrections connues et attend la nouvelle pose sans delta connu', async ( t ) => {

	const { manager, engine, newSession } = await setup( t );
	const { session, gl } = newSession();
	const native = await session.referenceSpace;
	const { presenter } = manager;
	engine.start();
	assert.equal( await manager.enter(), true );
	session.takeFrame()();
	assert.equal( presenter.acceptsInput, true );
	assert.equal( getEventListeners( native, 'reset' ).length, 1 );

	native.reset( translation( -2, 0, 1 ) );
	assert.equal( presenter.acceptsInput, false );
	assert.deepEqual( { ...native.offsets[ 0 ].transform.position }, { x: -2, y: 0, z: 1 } );
	const secondInverse = Float32Array.of( 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1 );
	native.reset( secondInverse );
	const { transform, offset } = native.offsets[ 1 ];
	assert.deepEqual( { ...transform.position }, { x: 1, y: 0, z: 2 } );
	assert.ok( Math.abs( transform.orientation.y - Math.SQRT1_2 ) < 1e-6 );
	assert.equal( presenter.referenceSpace, offset );

	native.reset();
	assert.equal( presenter.referenceSpace, offset );
	assert.equal( presenter.acceptsInput, false );
	session.takeFrame()( () => viewerPose( xrView( 'left' ) ) );
	assert.equal( presenter.acceptsInput, true );
	await manager.exit();
	assert.equal( getEventListeners( native, 'reset' ).length, 0 );
	assertClean( session, gl );

} );

test( 'la perte WebGL du casque ferme la session et permet de réentrer avec un nouveau contexte', async ( t ) => {

	const app = await setup( t );
	const { manager, engine, canvas, events, newSession } = app;
	const { session, gl } = newSession();
	engine.start();
	assert.equal( await manager.enter(), true );
	session.takeFrame()();
	const oldFrame = session.takeFrame();
	const lost = new Event( 'webglcontextlost', { cancelable: true } );
	canvas.dispatchEvent( lost );
	assert.equal( lost.defaultPrevented, false );
	assert.equal( events.find( ( event ) => event.type === 'error' )?.stage, 'context-lost' );
	assert.equal( getEventListeners( canvas, 'webglcontextlost' ).length, 0 );
	assertDesktop( app );
	assertClean( session, gl );

	const second = newSession();
	assert.equal( await manager.enter(), true );
	oldFrame();
	assert.equal( second.gl.blits.length, 0 );
	session.dispatchEvent( new Event( 'visibilitychange' ) );
	second.session.takeFrame()();
	assert.equal( second.gl.blits.length, 1 );
	await manager.exit();
	assertClean( second.session, second.gl );

} );

test( 'la perte du périphérique WebGPU termine la VR et interdit un rendu sur le GPU perdu', async ( t ) => {

	const { manager, engine, button, events, newSession } = await setup( t );
	const { session, gl } = newSession();
	engine.start();
	const staleDesktop = engine.renderer.desktopLoop;
	assert.equal( await manager.enter(), true );
	session.takeFrame()();
	const info = { api: 'WebGPU', reason: 'unknown', message: 'GPU de test perdu' };
	engine.renderer.onDeviceLost( info );
	assert.equal( engine.renderer.lastDeviceLoss, info );
	assert.equal( engine.deviceLossError.cause, info );
	assert.equal( events.find( ( event ) => event.type === 'error' )?.stage, 'device-lost' );
	assert.equal( manager.state, 'idle' );
	assert.equal( engine.isVR(), false );
	assert.equal( engine.isReady, false );
	assert.equal( button.disabled, true );
	assert.equal( engine.renderer.desktopLoop, null );
	staleDesktop( 32 );
	assert.equal( engine.renderer.desktopFrames, 0 );
	assert.equal( await manager.enter(), false );
	assertClean( session, gl );

} );

function assertMatrixNear( matrix, expected ) {

	for ( const [ index, value ] of expected.entries() ) {

		assert.ok( Math.abs( matrix.elements[ index ] - value ) < 1e-6, `élément ${index}, attendu ${value}, reçu ${matrix.elements[ index ]}` );

	}

}

function assertGPUProjection( camera, view ) {

	const input = view.projectionMatrix;
	const expected = [ ...input ];
	for ( const index of [ 2, 6, 10, 14 ] ) expected[ index ] = ( input[ index ] + input[ index + 1 ] ) / 2;
	assert.equal( camera.coordinateSystem, WebGPUCoordinateSystem );
	assertMatrixNear( camera.projectionMatrix, expected );
	assertMatrixNear( new Matrix4().multiplyMatrices( camera.projectionMatrix, camera.projectionMatrixInverse ), new Matrix4().elements );

	const matrix = camera.projectionMatrix.elements;
	const depthAt = ( z ) => ( matrix[ 10 ] * z + matrix[ 14 ] ) / ( matrix[ 11 ] * z + matrix[ 15 ] );
	assert.ok( Math.abs( depthAt( -0.1 ) ) < 1e-6 );
	assert.ok( Math.abs( depthAt( -50 ) - 1 ) < 1e-6 );

}

test( 'le premier rendu et les mises à jour conservent les projections asymétriques et les viewports des deux yeux', async ( t ) => {

	const { manager, engine, newSession } = await setup( t );
	const { session, gl } = newSession();
	const { presenter } = manager;
	const left = xrView( 'left', { y: 73, width: 880, height: 700, shift: -0.25 } );
	const right = xrView( 'right', { x: 1000, y: 37, width: 960, height: 900, shift: 0.5 } );
	const sourceMatrices = [ [ ...left.projectionMatrix ], [ ...right.projectionMatrix ] ];
	const submitted = [];
	presenter.addEventListener( 'firstframe', ( event ) => {

		assert.equal( presenter.hasSubmittedFrame, true );
		submitted.push( { session: event.session, blits: gl.blits.length } );

	} );
	engine.start();
	assert.equal( await manager.enter(), true );
	assert.equal( presenter.hasSubmittedFrame, false );

	session.takeFrame()( () => null );
	session.takeFrame()( () => viewerPose( xrView( 'left', { width: 0 } ) ) );
	assert.equal( engine.renderer.xrFrames, 0 );
	assert.equal( presenter.hasSubmittedFrame, false );
	assert.deepEqual( submitted, [] );

	for ( let frame = 1; frame <= 2; frame ++ ) {

		session.takeFrame()( () => viewerPose( left, right ) );
		const { cameras } = presenter.stereoCamera;
		assert.equal( engine.renderer.xrFrames, frame );
		assert.deepEqual( cameras.map( ( { viewport: { x, y, z, w } } ) => [ x, y, z, w ] ), [ [ 0, 227, 880, 700 ], [ 1000, 63, 960, 900 ] ] );
		assertGPUProjection( cameras[ 0 ], left );
		assertGPUProjection( cameras[ 1 ], right );
		assert.deepEqual( [ [ ...left.projectionMatrix ], [ ...right.projectionMatrix ] ], sourceMatrices );

	}

	assert.deepEqual( gl.blits[ 0 ].slice( 0, 8 ), [ 0, 0, 2000, 1000, 0, 0, 2000, 1000 ] );
	const firstChecks = [ [ gl.READ_FRAMEBUFFER, [ ...gl.framebuffers ][ 0 ] ], [ gl.DRAW_FRAMEBUFFER, gl.layerFramebuffer ] ];
	assert.deepEqual( gl.checks, firstChecks );

	Object.assign( session.baseLayer, { framebufferWidth: 2200, framebufferHeight: 1100 } );
	session.takeFrame()( () => viewerPose( left, right ) );
	assert.deepEqual( gl.blits[ 2 ].slice( 0, 8 ), [ 0, 0, 2200, 1100, 0, 0, 2200, 1100 ] );
	assert.deepEqual( gl.checks, [ ...firstChecks, ...firstChecks ] );
	assert.deepEqual( submitted, [ { session, blits: 1 } ] );
	assert.equal( await manager.exit(), true );
	assert.equal( presenter.hasSubmittedFrame, false );

} );

test( 'les vues actives peuvent disparaître et changer d’ordre sans réutiliser des matrices périmées', async ( t ) => {

	const { manager, engine, newSession } = await setup( t );
	const { session, gl } = newSession();
	const camera = manager.presenter.stereoCamera;
	const left = xrView( 'left', { shift: -0.125 } );
	const right = xrView( 'right', { x: 1000, shift: 0.25 } );
	engine.start();
	assert.equal( await manager.enter(), true );

	session.takeFrame()( () => viewerPose( left, right ) );
	assert.equal( camera.cameras.length, 2 );
	session.takeFrame()( () => viewerPose( xrView( 'left', { width: 0 } ), right ) );
	assert.equal( camera.cameras.length, 1 );
	assertGPUProjection( camera.cameras[ 0 ], right );

	session.takeFrame()( () => viewerPose() );
	assert.equal( camera.cameras.length, 0 );
	assert.equal( engine.renderer.xrFrames, 2 );
	assert.equal( gl.blits.length, 2 );

	const nextLeft = xrView( 'left', { shift: -0.375, offset: -0.125 } );
	session.takeFrame()( () => viewerPose( right, nextLeft ) );
	assert.equal( camera.cameras.length, 2 );
	assertGPUProjection( camera.cameras[ 0 ], right );
	assertGPUProjection( camera.cameras[ 1 ], nextLeft );
	assertMatrixNear( camera.cameras[ 1 ].matrixWorld, nextLeft.transform.matrix );
	assert.equal( await manager.exit(), true );
	assert.equal( camera.cameras.length, 0 );

} );

test( 'les deux yeux et la caméra commune suivent la translation et le snap-turn dans la même image', async ( t ) => {

	const { manager, engine, newSession } = await setup( t );
	const { session } = newSession();
	const left = xrView( 'left', { offset: -0.125 } );
	const right = xrView( 'right', { x: 1000, offset: 0.125 } );
	engine.onUpdate( () => {

		assert.deepEqual( engine.camera.matrixWorld.elements.slice( 12, 15 ), [ 1, 2, 3 ] );
		engine.player.position.set( 4, 0, -3 );
		engine.player.rotation.y = Math.PI / 2;

	} );
	engine.start();
	assert.equal( await manager.enter(), true );
	session.takeFrame()( () => viewerPose( left, right ) );
	const { stereoCamera } = manager.presenter;
	const rotatedAndMoved = ( z ) => [ 0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 7, 2, z, 1 ];
	assertMatrixNear( stereoCamera.matrixWorld, rotatedAndMoved( -4 ) );
	assertMatrixNear( stereoCamera.cameras[ 0 ].matrixWorld, rotatedAndMoved( -3.875 ) );
	assertMatrixNear( stereoCamera.cameras[ 1 ].matrixWorld, rotatedAndMoved( -4.125 ) );
	for ( const view of [ stereoCamera, ...stereoCamera.cameras ] ) {

		assertMatrixNear( new Matrix4().multiplyMatrices( view.matrixWorld, view.matrixWorldInverse ), new Matrix4().elements );

	}
	assert.equal( await manager.exit(), true );

} );

test( 'la première image peut être soumise au framebuffer par défaut de l’émulateur', async ( t ) => {

	const { manager, engine, newSession } = await setup( t );
	const { session, gl } = newSession();
	gl.layerFramebuffer = null;
	engine.start();
	assert.equal( await manager.enter(), true );
	session.takeFrame()();
	assert.equal( manager.presenter.hasSubmittedFrame, true );
	assert.ok( gl.checks.some( ( [ target, framebuffer ] ) => target === gl.DRAW_FRAMEBUFFER && framebuffer === null ) );
	assert.equal( await manager.exit(), true );

} );

for ( const failure of [ 'READ_FRAMEBUFFER', 'DRAW_FRAMEBUFFER', 'blit' ] ) {

	test( `un échec ${failure} ne signale aucune image soumise et restaure le bureau`, async ( t ) => {

		const app = await setup( t );
		const { manager, engine, events, newSession } = app;
		const { session, gl } = newSession();
		if ( failure === 'blit' ) gl.blitError = gl.INVALID_OPERATION;
		else gl.framebufferStatus.set( gl[ failure ], gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT );
		let firstFrames = 0;
		manager.presenter.addEventListener( 'firstframe', () => firstFrames ++ );
		engine.start();
		assert.equal( await manager.enter(), true );
		session.takeFrame()();
		assert.equal( gl.blits.length, failure === 'blit' ? 1 : 0 );
		assert.equal( firstFrames, 0 );
		assert.equal( manager.presenter.hasSubmittedFrame, false );
		assert.equal( events.find( ( event ) => event.type === 'error' )?.stage, 'frame' );
		assert.equal( gl.bindings.get( gl.READ_FRAMEBUFFER ), null );
		assert.equal( gl.bindings.get( gl.DRAW_FRAMEBUFFER ), null );
		assertDesktop( app );
		assertClean( session, gl );

	} );

}
