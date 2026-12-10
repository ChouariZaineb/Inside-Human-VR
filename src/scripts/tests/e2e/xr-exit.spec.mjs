import { expect, test } from '@playwright/test';
import { enterVR, installQuest3, openApp, setButton, waitFrames } from './helpers.mjs';

test( 'le recentrage reprend la session et les sorties clavier et manette restent accessibles', async ( { page } ) => {

	await installQuest3( page );
	await openApp( page );
	await enterVR( page );

	const home = page.locator( '#home' );
	const enter = page.getByRole( 'button', { name: 'Entrer en VR' } );
	const exit = page.getByRole( 'button', { name: 'Quitter la VR' } );
	await expect( exit ).toBeVisible();
	await expect( exit ).toBeFocused();

	await page.evaluate( () => {

		const { xr } = window.app;
		const session = xr.presenter.session;
		window.__xrReset = [];
		for ( const phase of [ 'interrupt', 'resume' ] ) {

			xr.addEventListener( phase, ( { reason } ) => {

				window.__xrReset.push( [ phase, reason, xr.presenter.acceptsInput, xr.presenter.session === session ] );

			} );

		}
		window.__xrDevice.recenter();

	} );
	await expect.poll( () => page.evaluate( () => window.__xrReset ) ).toEqual( [
		[ 'interrupt', 'reference-space', false, true ],
		[ 'resume', 'reference-space', true, true ]
	] );
	await expect( exit ).toBeFocused();
	await page.keyboard.press( 'Enter' );
	await expect( home ).toBeVisible();
	await expect( exit ).toBeHidden();
	await expect( enter ).toBeFocused();

	await enterVR( page );
	await page.evaluate( () => {

		const { engine } = window.app;
		const target = engine.camera.getObjectByName( 'xr-exit' );
		const controller = window.__xrDevice.controllers.right;
		const Vector = engine.player.position.constructor;
		const Quaternion = engine.player.quaternion.constructor;
		const position = engine.player.worldToLocal( target.getWorldPosition( new Vector() ) );
		const direction = position.sub( new Vector( controller.position.x, controller.position.y, controller.position.z ) ).normalize();
		const aim = new Quaternion().setFromUnitVectors( new Vector( 0, 0, - 1 ), direction );
		controller.quaternion.set( aim.x, aim.y, aim.z, aim.w );

	} );
	await waitFrames( page );
	await expect.poll( () => page.evaluate( () => window.app.interaction._hits.get( 'vr-1' )?.object?.name ) ).toBe( 'xr-exit' );
	await setButton( page, 'right', 'trigger', 1 );
	await page.evaluate( () => window.__xrDevice.controllers.right.updateButtonValue( 'trigger', 0 ) );
	await expect( home ).toBeVisible();
	await expect( exit ).toBeHidden();
	await expect( enter ).toBeFocused();

} );
