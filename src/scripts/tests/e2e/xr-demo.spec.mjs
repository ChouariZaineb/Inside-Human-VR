import { text } from 'node:stream/consumers';
import { expect, test } from '@playwright/test';
import { openApp } from './helpers.mjs';

const choice = ( page ) => page.locator( '[data-xr-demo-choose]' );
const run = ( page ) => page.locator( '[data-xr-demo-run]' );
const status = ( page ) => page.locator( '[data-xr-demo-status]' );
const mode = ( page ) => page.locator( '[data-xr-demo-mode]' );
const eye = ( page, side ) => page.locator( `[data-xr-demo-eye="${ side }"]` );
const controls = ( page, device ) => page.locator( `[data-xr-demo-device="${ device }"]` );
const guide = ( page, action ) => page.locator( `[data-xr-demo-guide="${ action }"]` );
const journal = ( page ) => page.getByRole( 'log', { name: 'Journal des événements WebXR' } );

async function openDemo( page ) {

	await page.goto( './?demoXR=1' );
	await expect( page.getByText( 'Mode XR simulé — IWER', { exact: true } ) ).toBeVisible();
	await expect( run( page ) ).toBeEnabled();

}

async function runScenario( page, id ) {

	await choice( page ).selectOption( id );
	await run( page ).click();
	// Un scénario dure plusieurs images : plus d'une minute sans carte graphique (CI).
	await expect( run( page ) ).toBeEnabled( { timeout: 180_000 } );
	await expect( status( page ) ).toHaveAttribute( 'data-error', 'false' );

}

async function waitForStereo( page ) {

	await expect( mode( page ) ).toHaveText( 'Session immersive' );
	for ( const side of [ 'left', 'right' ] ) {

		await expect( eye( page, side ) ).toBeVisible();
		await expect( eye( page, side ) ).toHaveAttribute( 'data-presented', '' );

	}

}

async function finishMission( page, level, next ) {

	return page.evaluate( async ( [ levelId, nextLevelId ] ) => {

		const { gameState, persistence } = window.app;
		gameState.startLevel( levelId );
		gameState.setPhase( 'exploration' );
		gameState.setPhase( 'mission' );
		gameState.recordCorrect();
		gameState.finishLevel( { nextLevelId } );
		await persistence?.flush();
		return gameState.toJSON();

	}, [ level, next ] );

}

test( 'la démonstration ne charge IWER que sur demande et isole la progression et WebXR du navigateur', async ( { page } ) => {

	await page.addInitScript( () => {

		window.__originalXR = navigator.xr;
		window.__originalXRLayer = window.XRWebGLLayer;

	} );
	const demoRequests = [];
	page.on( 'request', ( request ) => {

		if ( /iwer|xr-?demo/i.test( new URL( request.url() ).pathname ) ) demoRequests.push( request.url() );

	} );
	const unchangedXR = () => page.evaluate( () => navigator.xr === window.__originalXR && window.XRWebGLLayer === window.__originalXRLayer );
	await openApp( page, './?demoXR=0' );
	await expect( page.locator( '#xr-demo' ) ).toHaveCount( 0 );
	expect( demoRequests ).toEqual( [] );
	expect( await unchangedXR() ).toBe( true );
	const saved = await finishMission( page, 'heart', 'lungs' );
	await page.getByRole( 'link', { name: 'Démonstration WebXR', exact: true } ).click();
	await expect( page ).toHaveURL( /[?&]demoXR=1\b/ );
	await expect( run( page ) ).toBeEnabled();
	expect( await unchangedXR() ).toBe( true );
	await expect( choice( page ).locator( 'option' ) ).toHaveCount( 14 );
	await expect( page.locator( '[data-xr-demo-api]' ) ).toContainText( 'XRSystem.isSessionSupported()' );
	await expect( page.locator( '[data-xr-demo-files]' ) ).toContainText( 'src/scripts/core/XRManager.mjs' );
	await runScenario( page, 'detect' );
	expect( await page.evaluate( () => window.app.xr.getDiagnostics() ) ).toMatchObject( {
		xrAvailable: true, immersiveVRSupported: true, supportStatus: 'resolved', runtime: 'iwer', state: 'idle',
	} );
	expect( await page.evaluate( () => window.app.gameState.toJSON().results ) ).toEqual( {} );
	const transient = await finishMission( page, 'lungs', 'brain' );
	expect( transient.results ).toHaveProperty( 'lungs' );
	await page.getByRole( 'button', { name: 'Quitter la démonstration', exact: true } ).click();
	await expect( page.locator( '#home' ) ).toBeVisible();
	await expect( page.locator( '#xr-demo' ) ).toHaveCount( 0 );
	await page.waitForFunction( () => window.app?.levels?.currentId === 'home' );
	expect( await page.evaluate( () => window.app.gameState.toJSON() ) ).toEqual( saved );
	expect( await unchangedXR() ).toBe( true );

} );

test( 'le miroir de chaque œil restitue les pixels de sa zone dans la couche XR et suit le casque', async ( { page } ) => {

	await openDemo( page );
	await page.evaluate( () => {

		const { demo, xr } = window.app;
		const { presenter } = xr;
		const requestSession = demo.runtime.system.requestSession.bind( demo.runtime.system );
		const probe = window.__demoStereo = { requests: 0, samples: [] };
		demo.runtime.system.requestSession = ( ...args ) => {

			probe.requests ++;
			return requestSession( ...args );

		};
		const readFrame = () => {

			const cameras = presenter.stereoCamera.cameras;
			if ( cameras.length !== 2 ) return;
			const { _gl: gl, _layer: layer } = presenter;
			const pixel = new Uint8Array( 4 );
			gl.bindFramebuffer( gl.READ_FRAMEBUFFER, layer.framebuffer );
			try {

				probe.samples = cameras.map( ( camera ) => {

					const side = camera.userData.xrEye;
					const canvas = document.querySelector( `[data-xr-demo-eye="${ side }"]` );
					const { width, height } = canvas;
					const pixels = canvas.getContext( '2d' ).getImageData( 0, 0, width, height ).data;
					const { x: originX, y: originY, z: viewportWidth, w: viewportHeight } = camera.viewport;
					const samples = [];
					let maximumError = 0;
					for ( let row = 1; row < 12; row ++ ) {

						for ( let column = 1; column < 12; column ++ ) {

							const x = Math.floor( width * column / 12 );
							const y = Math.floor( height * row / 12 );
							gl.readPixels( originX + x, layer.framebufferHeight - 1 - originY - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel );
							const mirrored = pixels.subarray( 4 * ( y * width + x ), 4 * ( y * width + x ) + 3 );
							maximumError = Math.max( maximumError, ...mirrored.map( ( value, index ) => Math.abs( value - pixel[ index ] ) ) );
							samples.push( Array.from( mirrored ).join( ',' ) );

						}

					}
					return { side, viewport: [ viewportWidth, viewportHeight ], canvas: [ width, height ], samples, maximumError };

				} );

			} finally {

				gl.bindFramebuffer( gl.READ_FRAMEBUFFER, null );
				presenter.removeEventListener( 'framesubmitted', readFrame );

			}

		};
		presenter.addEventListener( 'framesubmitted', readFrame );

	} );
	await runScenario( page, 'concurrent' );
	await waitForStereo( page );
	await expect( page.getByText( 'Œil gauche', { exact: true } ) ).toBeVisible();
	await expect( page.getByText( 'Œil droit', { exact: true } ) ).toBeVisible();
	const leftBox = await eye( page, 'left' ).boundingBox();
	const rightBox = await eye( page, 'right' ).boundingBox();
	expect( rightBox.x ).toBeGreaterThan( leftBox.x + leftBox.width );
	expect( rightBox.y ).toBeCloseTo( leftBox.y, 0 );
	await expect.poll( () => page.evaluate( () => window.__demoStereo.samples.length ) ).toBe( 2 );
	const { requests, samples } = await page.evaluate( () => window.__demoStereo );
	expect( requests ).toBe( 1 );
	expect( samples.map( ( entry ) => entry.side ) ).toEqual( [ 'left', 'right' ] );
	for ( const sample of samples ) {

		expect( sample.canvas ).toEqual( sample.viewport );
		expect( sample.maximumError ).toBeLessThanOrEqual( 2 );
		expect( new Set( sample.samples ).size ).toBeGreaterThan( 1 );

	}
	expect( samples[0].samples ).not.toEqual( samples[1].samples );
	await runScenario( page, 'stereo' );
	await expect( status( page ) ).toContainText( 'Deux XRView soumises' );
	const readHead = () => page.evaluate( () => {

		const { camera } = window.app.engine;
		return { x: camera.position.x, yaw: camera.quaternion.y };

	} );
	const initial = await readHead();
	await runScenario( page, 'head' );
	await expect.poll( async () => Math.abs( ( await readHead() ).x - initial.x ) ).toBeGreaterThan( 0.1 );
	await expect.poll( async () => Math.abs( ( await readHead() ).yaw - initial.yaw ) ).toBeGreaterThan( 0.1 );
	await controls( page, 'head' ).locator( '[data-xr-demo-axis="x"]' ).fill( '-0.25' );
	await controls( page, 'head' ).locator( '[data-xr-demo-axis="yaw"]' ).fill( '-25' );
	await expect.poll( async () => ( await readHead() ).x ).toBeLessThan( -0.1 );
	await expect.poll( async () => ( await readHead() ).yaw ).toBeLessThan( -0.1 );
	await page.evaluate( () => window.app.xr.presenter.session.addEventListener( 'end', () => {
		sessionStorage.setItem( 'demoXRSessionEnded', 'true' );
	} ) );
	await page.getByRole( 'button', { name: 'Quitter la démonstration', exact: true } ).click();
	await expect( page.locator( '#home' ) ).toBeVisible();
	expect( await page.evaluate( () => sessionStorage.getItem( 'demoXRSessionEnded' ) ) ).toBe( 'true' );

} );

test( 'les actions de la démo passent par les entrées XR, le suivi des prises et le recentrage', async ( { page } ) => {

	// Le scénario le plus long : il enchaîne presque toutes les étapes de la démonstration, image par image.
	if ( process.env.CI ) test.setTimeout( 1_500_000 );
	await openDemo( page );
	await runScenario( page, 'start' );
	await waitForStereo( page );
	await page.evaluate( () => {

		const { xr, interaction, engine } = window.app;
		const { session, referenceSpace } = xr.presenter;
		const probe = window.__demoActions = { events: [], movement: 0, cancelled: false };
		for ( const type of [ 'select', 'squeezestart', 'inputsourceschange' ] ) {

			session.addEventListener( type, ( event ) => probe.events.push( [ type, event.inputSource?.handedness ?? null, event.added?.length ?? 0, event.removed?.length ?? 0 ] ) );

		}
		referenceSpace.addEventListener( 'reset', () => probe.events.push( [ 'reset' ] ) );
		let heldPose = null;
		const readHeld = () => interaction._held.get( 'vr-0' );
		const vector = engine.camera.position.clone();
		xr.addEventListener( 'squeezestart', () => {

			const held = readHeld();
			if ( held ) heldPose = held;

		} );
		xr.presenter.addEventListener( 'framesubmitted', () => {

			const held = readHeld();
			if ( ! held ) return;
			const original = held.parent.localToWorld( held.position.clone() );
			const current = held.object.getWorldPosition( vector );
			probe.movement = Math.max( probe.movement, current.distanceTo( original ) );

		} );
		xr.addEventListener( 'inputlost', ( { reason, controller } ) => {

			if ( reason !== 'tracking' || controller.userData.index !== 0 || ! heldPose ) return;
			probe.cancelled = ! readHeld() && heldPose.object.parent === heldPose.parent && heldPose.object.position.distanceTo( heldPose.position ) < 1e-6;

		} );

	} );
	await runScenario( page, 'controllers' );
	await expect.poll( () => page.evaluate( () => window.app.xr.controllers.map( ( controller ) => controller.userData.line.visible ) ) ).toEqual( [ true, true ] );
	const right = controls( page, 'right' );
	const connection = right.locator( '[data-xr-demo-controller="connect"]' );
	await connection.click();
	await expect( right.locator( '[data-xr-demo-source]' ) ).toHaveText( 'Déconnectée' );
	await expect.poll( () => page.evaluate( () => window.app.xr.controllers[ 1 ].userData.line.visible ) ).toBe( false );
	await connection.click();
	await expect( right.locator( '[data-xr-demo-source]' ) ).toHaveAttribute( 'data-tracked', 'true' );
	await runScenario( page, 'reconnect' );
	await runScenario( page, 'select' );
	await expect.poll( () => page.evaluate( () => window.app.demo.lastOrgan ) ).toBe( 'heart' );
	await runScenario( page, 'grab' );
	await expect.poll( () => page.evaluate( () => window.__demoActions.movement ) ).toBeGreaterThan( 0.1 );
	await runScenario( page, 'tracking' );
	await expect.poll( () => page.evaluate( () => window.__demoActions.cancelled ) ).toBe( true );
	const readRig = () => page.evaluate( () => {

		const { player } = window.app.engine;
		return { position: player.position.toArray(), yaw: player.rotation.y };

	} );
	const before = await readRig();
	await runScenario( page, 'locomotion' );
	const after = await readRig();
	expect( after.position ).not.toEqual( before.position );
	expect( Math.abs( after.yaw - before.yaw ) ).toBeGreaterThan( 0.3 );
	await runScenario( page, 'recenter' );
	const { events } = await page.evaluate( () => window.__demoActions );
	expect( events ).toEqual( expect.arrayContaining( [
		[ 'select', expect.stringMatching( /left|right/ ), 0, 0 ],
		[ 'squeezestart', 'left', 0, 0 ],
		[ 'inputsourceschange', null, 0, 1 ], [ 'inputsourceschange', null, 1, 0 ], [ 'reset' ],
	] ) );
	for ( const type of [ 'inputsourceschange', 'select', 'squeezestart', 'reset' ] ) {

		await expect( journal( page ).getByText( new RegExp( `\\b${ type }\\b` ) ).first() ).toBeVisible();

	}

} );

test( 'le guide se pilote et le vrai diagnostic reste exportable après le retour bureau', async ( { page } ) => {

	if ( process.env.CI ) test.setTimeout( 1_500_000 );
	await openDemo( page );
	await guide( page, 'start' ).click();
	await expect( choice( page ) ).toHaveValue( 'start' );
	await guide( page, 'pause' ).click();
	await expect( guide( page, 'pause' ) ).toHaveText( 'Reprendre' );
	await waitForStereo( page );
	// Le guide avance tout seul : sur une machine lente, il a pu dépasser « start » avant la pause.
	// On vérifie donc « Suivant » et « Précédent » par rapport à l'étape où il s'est arrêté.
	await expect( run( page ) ).toBeEnabled( { timeout: 180_000 } );
	const [ paused, following ] = await choice( page ).evaluate( ( select ) => {

		const ids = Array.from( select.options, ( option ) => option.value );
		return ids.slice( ids.indexOf( select.value ) );

	} );
	await guide( page, 'next' ).click();
	await expect( choice( page ) ).toHaveValue( following );
	await guide( page, 'previous' ).click( { timeout: 180_000 } );
	await expect( choice( page ) ).toHaveValue( paused );
	await guide( page, 'restart' ).click();
	await expect( choice( page ) ).toHaveValue( 'detect' );
	if ( await guide( page, 'pause' ).textContent() === 'Pause' ) await guide( page, 'pause' ).click();
	await expect( run( page ) ).toBeEnabled();
	await runScenario( page, 'start' );
	await waitForStereo( page );
	await runScenario( page, 'end' );
	await expect( mode( page ) ).toHaveText( 'Mode bureau' );
	await expect( page.locator( '[data-xr-demo-desktop] canvas' ) ).toBeVisible();
	await expect( eye( page, 'left' ) ).toBeHidden();
	await expect( eye( page, 'right' ) ).toBeHidden();
	await expect( journal( page ).getByText( /\bend\b/ ).first() ).toBeVisible();
	await expect( page.locator( '[data-xr-demo-diagnostics] #xr-diagnostics' ) ).toBeVisible();
	const downloaded = page.waitForEvent( 'download' );
	await runScenario( page, 'export' );
	const download = await downloaded;
	expect( download.suggestedFilename() ).toBe( 'diagnostic-webxr.json' );
	const report = JSON.parse( await text( await download.createReadStream() ) );
	expect( report ).toMatchObject( {
		state: 'idle', backend: 'WebGPU', presentation: null,
		lastSession: { runtime: 'iwer', connectedCount: 2, presentation: { layer: 'XRWebGLLayer', activeViewCount: 2, firstFrameSubmitted: true } },
	} );

} );
