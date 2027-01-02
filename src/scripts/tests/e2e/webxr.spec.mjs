/**
 * webxr.spec.mjs — Les fonctionnalités de la WebXR Device API, avec le Quest 3 émulé.
 *
 * « Émulateur » : hit-test, anchors, plane-detection, mesh-detection, depth-sensing, hand-tracking
 * (simulés par iwer avec la pièce virtuelle de room.mjs).
 * « Simulé » : layers, light-estimation, dom-overlay, image-tracking (interfaces factices).
 * XR_CAPTURES=1 enregistre des captures dans docs/marketing/xr/.
 */
import { test, expect } from '@playwright/test';
import { installQuest3, openApp } from './helpers.mjs';
import { installRoom, installSimulatedFeatures } from './room.mjs';

const capture = ( page, name ) => process.env.XR_CAPTURES ? page.screenshot( { path: `docs/marketing/xr/${name}.png` } ) : null;

/** Ignore l'avertissement connu du modèle de manette de l'émulateur. */
function watchErrors( page ) {

	const errors = [];
	page.on( 'pageerror', ( error ) => errors.push( error.message ) );
	page.on( 'console', ( message ) => {

		if ( message.type() === 'error' && ! /Service Worker|PWA/.test( message.text() ) ) errors.push( message.text() );

	} );
	return errors;

}

async function enterAR( page, url = './' ) {

	await openApp( page, url );
	await page.locator( '#btn-ar' ).waitFor( { state: 'visible', timeout: 60_000 } );
	// Regarder 35° vers le bas : le réticule tombe sur la table.
	await page.evaluate( () => window.__xrDevice.quaternion.set( Math.sin( - 0.305 ), 0, 0, Math.cos( - 0.305 ) ) );
	await page.locator( '#btn-ar' ).click();
	await page.waitForFunction( () => window.__ar.active && window.__ar.body && window.__ar.hitTest.valid, null, { timeout: 60_000 } );

}

async function press( page ) {

	await page.evaluate( () => window.__xrDevice.controllers.right.updateButtonValue( 'trigger', 1 ) );
	// La gâchette reste appuyée au moins 3 images : sans carte graphique (CI), 250 ms peuvent tenir entre deux images.
	await page.evaluate( () => new Promise( ( resolve ) => {

		let frames = 0;
		const stop = window.app.engine.onUpdate( () => {

			if ( ++ frames === 3 ) { stop(); resolve(); }

		} );

	} ) );
	await page.evaluate( () => window.__xrDevice.controllers.right.updateButtonValue( 'trigger', 0 ) );

}

test( 'AR (émulateur) : réticule, pose ancrée, plans, maillage, profondeur, molécules, retour intact', async ( { page } ) => {

	const errors = watchErrors( page );
	await installQuest3( page );
	await installRoom( page );
	await enterAR( page );
	await capture( page, 'ar-reticule' );

	await press( page );
	await page.waitForFunction( () => window.__ar.placed && window.__ar.anchors.anchor, null, { timeout: 60_000 } );
	const state = await page.evaluate( () => ( { y: window.__ar.model.position.y, planes: window.__ar.planes.count, meshes: window.__ar.meshes.count, depth: window.__ar.depth.usage, frames: window.__ar.depth.frames } ) );
	expect( state.y ).toBeCloseTo( 0.75, 1 ); // posé sur la table
	expect( state ).toMatchObject( { planes: 3, meshes: 1, depth: 'cpu' } );
	expect( state.frames ).toBeGreaterThan( 0 );

	await page.evaluate( () => { window.__ar.action( 'molecules' ); window.__ar.action( 'scan' ); } );
	// Le delta est borné à 0,1 s par image : à 3 images/s (CI sans carte graphique), la chute dure environ 50 s.
	await page.waitForFunction( () => window.__ar.molecules.bounces > 0, null, { timeout: 90_000 } );
	await capture( page, 'ar-corps-sur-table' );
	await page.evaluate( () => { window.__roomDepth = { near: 0.2, share: 0.5 }; } );
	await page.waitForTimeout( 800 );
	await capture( page, 'ar-occlusion-profondeur' );
	await page.evaluate( () => { window.__roomDepth = { near: 10, share: 0.5 }; window.__ar.action( 'quit' ); } );

	await page.waitForFunction( () => ! window.__ar.active );
	const after = await page.evaluate( () => ( {
		home: ! document.getElementById( 'home' ).hidden,
		level: window.app.levels.currentId,
		gallery: window.app.engine.scene.getObjectByName( 'body-scene' ).visible,
		ar: Boolean( window.app.engine.scene.getObjectByName( 'experience-ar' ) )
	} ) );
	expect( after ).toEqual( { home: true, level: 'home', gallery: true, ar: false } );
	expect( errors ).toEqual( [] );

} );

test( 'VR (émulateur) : les deux mains sont suivies (sélection par pincement : xr-hand-tracking.spec)', async ( { page } ) => {

	const errors = watchErrors( page );
	await installQuest3( page );
	await openApp( page );
	await page.evaluate( () => { window.__xrDevice.primaryInputMode = 'hand'; } );
	await page.locator( '#btn-vr' ).click();
	// Suivi des mains de Melek (core/XRHandTracking.mjs) : les deux mains doivent être suivies.
	await page.waitForFunction( () => window.app.engine.isVR() && window.app.xr.handTracking.getDiagnostics().filter( ( hand ) => hand.tracked ).length === 2, null, { timeout: 60_000 } );
	expect( await page.evaluate( () => window.app.xr.enabledFeatures ) ).toContain( 'hand-tracking' );
	await capture( page, 'vr-mains' );
	await page.evaluate( () => window.app.xr.exit() );
	await page.waitForFunction( () => ! window.app.engine.isVR() );
	expect( errors ).toEqual( [] );

} );

test( 'AR (simulé) : lumière estimée, dom-overlay, affiche, profondeur GPU', async ( { page } ) => {

	const errors = watchErrors( page );
	await installQuest3( page );
	await installSimulatedFeatures( page );
	await installRoom( page );
	await enterAR( page, './?depth=gpu' );

	await page.waitForFunction( () => window.__ar.light.estimating && window.__ar.depth.frames > 0 );
	expect( await page.evaluate( () => ( { overlay: window.__ar.overlay.type, depth: window.__ar.depth.usage, menu: Boolean( window.__ar._menu ) } ) ) )
		.toEqual( { overlay: 'screen', depth: 'gpu', menu: false } );
	await page.locator( '#ar-overlay [data-ar="front"]' ).dispatchEvent( 'click' ); // le canvas de l'émulateur recouvre la page
	await page.waitForFunction( () => window.__ar.placed );
	await page.locator( '#ar-overlay [data-ar="tour"]' ).dispatchEvent( 'click' ); // le canvas de l'émulateur recouvre la page
	await expect( page.locator( '#ar-overlay .tour__title' ) ).toHaveText( 'Les poumons dans le corps' );
	await page.evaluate( () => {

		window.__sim.imageSpace = window.app.xr.presenter.referenceSpace.getOffsetReferenceSpace( new XRRigidTransform( { x: 0.45, y: 0.8, z: - 1 } ) );

	} );
	await page.waitForFunction( () => window.__ar.images.visible && window.__ar.root.getObjectByName( 'poumons-affiche' )?.visible, null, { timeout: 60_000 } );
	expect( await page.evaluate( () => window.__sim.gl.getError() ) ).toBe( 0 );
	await page.locator( '#ar-overlay [data-ar="quit"]' ).dispatchEvent( 'click' ); // le canvas de l'émulateur recouvre la page
	await page.waitForFunction( () => ! window.__ar.active );
	await expect( page.locator( '#ar-overlay' ) ).toBeHidden();
	expect( errors ).toEqual( [] );

} );

test( 'AR (simulé) : interface HTML lisible et profondeur GPU qui cache le modèle', async ( { page } ) => {

	const errors = watchErrors( page );
	await installQuest3( page );
	await installSimulatedFeatures( page );
	await installRoom( page );
	await enterAR( page, './?depth=gpu&nolayers' );
	await page.locator( '#ar-overlay [data-ar="front"]' ).dispatchEvent( 'click' );
	await page.waitForFunction( () => window.__ar.placed && window.__ar.depth.frames > 10 );
	// Le canvas de l'émulateur passe au-dessus de la page : on remonte l'interface pour la capture.
	await page.evaluate( () => { document.getElementById( 'ar-overlay' ).style.zIndex = '100000'; } );
	await capture( page, 'ar-dom-overlay' );
	await page.evaluate( () => { window.__roomDepth = { near: 0.2, share: 0.5 }; } );
	await page.waitForTimeout( 800 );
	await capture( page, 'ar-occlusion-gpu' );
	expect( await page.evaluate( () => window.__sim.gl.getError() ) ).toBe( 0 );
	expect( errors ).toEqual( [] );

} );

test( 'VR (simulé) : couche de projection et panneaux de la visite en couches de texte', async ( { page } ) => {

	const errors = watchErrors( page );
	await installQuest3( page );
	await installSimulatedFeatures( page );
	await openApp( page );
	await page.locator( '#btn-vr' ).click();
	await page.waitForFunction( () => window.app.engine.isVR() && window.app.xr.presenter.layers.active, null, { timeout: 60_000 } );
	await page.evaluate( () => document.querySelector( '.organ-preview' ).click() );
	await page.waitForFunction( () => window.app.xr.presenter.layers.count === 2 && window.__sim.quads.every( ( q ) => ! q.needsRedraw ), null, { timeout: 60_000 } );
	expect( await page.evaluate( () => window.__sim.gl.getError() ) ).toBe( 0 );
	await page.evaluate( () => window.app.lungsTour().stop() );
	await page.waitForFunction( () => window.app.xr.presenter.layers.count === 0 );
	await page.evaluate( () => window.app.xr.exit() );
	await page.waitForFunction( () => ! window.app.engine.isVR() );
	expect( errors ).toEqual( [] );

} );