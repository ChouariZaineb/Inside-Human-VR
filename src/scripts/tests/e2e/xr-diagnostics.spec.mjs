import { text } from 'node:stream/consumers';
import { expect, test } from '@playwright/test';
import { enterVR, installQuest3, openApp } from './helpers.mjs';

async function exportReport( page ) {

	const exported = page.waitForEvent( 'download', { timeout: 15_000 } );
	await page.getByRole( 'button', { name: 'Exporter le rapport JSON' } ).click();
	const download = await exported;
	expect( download.suggestedFilename() ).toBe( 'diagnostic-webxr.json' );
	return JSON.parse( await text( await download.createReadStream() ) );

}

function field( page, label ) {

	return page.locator( '#xr-diagnostics' ).getByText( label, { exact: true } ).locator( 'xpath=following-sibling::dd[1]' );

}

test( 'le diagnostic est désactivé par défaut et explique l’absence de WebXR', async ( { page } ) => {

	await page.addInitScript( () => { Object.defineProperty( navigator, 'xr', { value: undefined, configurable: true } ); } );
	await openApp( page );
	await expect( page.locator( '#xr-diagnostics' ) ).toHaveCount( 0 );
	await openApp( page, './?debugXR=0' );
	await expect( page.locator( '#xr-diagnostics' ) ).toHaveCount( 0 );

	await openApp( page, './?debugXR=1&localTest=do-not-export' );
	await page.locator( '#xr-diagnostics summary' ).click();
	await expect( field( page, 'navigator.xr' ) ).toHaveText( 'non' );
	await expect( field( page, "isSessionSupported('immersive-vr')" ) ).toHaveText( 'non disponible' );
	const report = await exportReport( page );
	expect( report ).toMatchObject( {
		xrAvailable: false, immersiveVRSupported: null, supportStatus: 'unavailable', state: 'idle', backend: 'WebGPU',
		runtime: null, presentation: null, connectedCount: null, grantedFeatures: null, lastSession: null
	} );
	expect( JSON.stringify( report ) ).not.toContain( 'do-not-export' );

} );

test( 'IWER expose les deux yeux, les transferts, les contrôleurs et les interruptions dans le rapport', async ( { page } ) => {

	await installQuest3( page );
	// Scène de test, très légère : la cadence n'est mesurée qu'au-dessus d'une image par seconde, or l'accueil complet
	// passe en dessous sur une machine sans carte graphique (CI).
	await page.goto( './?test&debugXR=1' );
	await page.waitForFunction( () => window.app?.engine?.isReady );
	await expect( page.locator( '#xr-diagnostics' ) ).toHaveCount( 1 );
	await enterVR( page );
	// Le canvas est en plein écran sous IWER, le panneau DOM redevient accessible à la sortie.
	const readSession = () => page.evaluate( () => window.app.xr.getDiagnostics() );
	await expect.poll( async () => ( await readSession() ).presentation?.callbackRateHz ?? 0 ).toBeGreaterThan( 0 );
	const active = await readSession();
	expect( active ).toMatchObject( {
		xrAvailable: true, immersiveVRSupported: true, supportStatus: 'resolved', state: 'presenting', runtime: 'iwer',
		connectedCount: 2, requestedFeatures: { required: [ 'local-floor' ], optional: [ 'bounded-floor', 'hand-tracking', 'layers', 'secondary-views', 'body-tracking' ] },
		presentation: { layer: 'XRWebGLLayer', referenceSpace: 'local-floor', firstFrameSubmitted: true, headTracked: true, activeViewCount: 2 }
	} );
	expect( active.grantedFeatures ).toEqual( await page.evaluate( () => {

		const features = window.app.xr.presenter.session.enabledFeatures;
		return features ? Array.from( features ) : null;

	} ) );
	expect( active.presentation.submittedFrames ).toBeGreaterThan( 1 );
	expect( active.presentation.callbackRateHz ).toBeGreaterThan( 0 );
	expect( active.presentation.cpuTransferMs ).toBeGreaterThanOrEqual( 0 );
	expect( active.presentation.views.map( ( { eye } ) => eye ) ).toEqual( [ 'left', 'right' ] );
	for ( const viewport of active.presentation.views ) {

		expect( viewport.width ).toBeGreaterThan( 0 );
		expect( viewport.height ).toBeGreaterThan( 0 );
		expect( viewport.drawable ).toBe( true );

	}
	expect( active.presentation.views[ 1 ].x ).toBeGreaterThan( active.presentation.views[ 0 ].x );
	expect( active.controllers.map( ( source ) => source.handedness ).sort() ).toEqual( [ 'left', 'right' ] );
	for ( const source of active.controllers ) {

		expect( source ).toMatchObject( { type: 'gamepad', targetRayMode: 'tracked-pointer', tracked: true, gamepadMapping: 'xr-standard' } );
		expect( source.profiles.length ).toBeGreaterThan( 0 );

	}

	await page.evaluate( () => window.__xrDevice.updateVisibilityState( 'visible-blurred' ) );
	await expect.poll( async () => ( await readSession() ).presentation?.activeViewCount ).toBeNull();
	await page.evaluate( () => window.__xrDevice.updateVisibilityState( 'visible' ) );
	await expect.poll( async () => ( await readSession() ).presentation?.activeViewCount ).toBe( 2 );
	await page.keyboard.press( 'Escape' );
	await expect( page.locator( '#home' ) ).toBeVisible();
	await page.locator( '#xr-diagnostics summary' ).click();
	await expect( field( page, 'État de la session' ) ).toHaveText( 'En attente' );
	await expect( field( page, 'Mesures affichées' ) ).toHaveText( 'Dernière session (instantané)' );
	await expect( field( page, 'Origine de la session XR / du runtime' ) ).toHaveText( 'IWER (simulation)' );
	await expect( field( page, 'Vues actives' ) ).toHaveText( '2' );
	await expect( field( page, 'Erreurs et interruptions' ) ).toContainText( 'Interruption · visibilité de la session' );
	await expect( field( page, 'Erreurs et interruptions' ) ).toContainText( 'Reprise · visibilité de la session' );
	const ended = await exportReport( page );
	expect( ended ).toMatchObject( { state: 'idle', backend: 'WebGPU', presentation: null, lastSession: { runtime: 'iwer' } } );
	expect( ended.lastSession.presentation.submittedFrames ).toBeGreaterThanOrEqual( active.presentation.submittedFrames );
	expect( ended.lastSession.presentation.views ).toEqual( active.presentation.views );
	expect( ended.events ).toEqual( [
		{ type: 'interrupt', stage: null, reason: 'visibility', name: null },
		{ type: 'resume', stage: null, reason: 'visibility', name: null },
	] );

} );
