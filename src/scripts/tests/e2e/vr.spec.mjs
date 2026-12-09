/**
 * vr.spec.mjs — Session WebXR immersive-vr simulée (Meta Quest 3) et interactions avec les manettes.
 *
 * @author Chouari Zaineb
 * @date   2026-11-12
 * @role   Qualité : vérifie la session WebXR Device API, le rendu WebGPU en VR, la gâchette,
 *         la saisie au grip, le retour haptique et la rotation sur soi au joystick.
 */
import { test, expect } from '@playwright/test';
import { installQuest3, openApp, enterVR, worldPosition, aim, press, setButton, thumbstick } from './helpers.mjs';

/**
 * Expression qui désigne le cœur sélectionnable de la scène de départ (objet nommé « coeur »).
 * On le cherche par son nom : les poumons et le cerveau de la galerie sont aussi sélectionnables.
 */
const HEART = `[ ...window.app.interaction._selectables.keys() ].find( ( o ) => o.name === 'coeur' )`;

test.describe( 'Réalité virtuelle (casque Meta Quest 3 simulé)', () => {

	test.beforeEach( async ( { page } ) => {

		await installQuest3( page );
		await openApp( page );

		// Espion du retour haptique : on enregistre chaque vibration demandée.
		await page.evaluate( () => {

			window.__pulses = [];
			const xr = window.app.xr;
			const pulse = xr.pulse.bind( xr );
			xr.pulse = ( controller, intensity, duration ) => {

				window.__pulses.push( { hand: controller.userData.index, intensity, duration } );
				pulse( controller, intensity, duration );

			};

		} );

		await enterVR( page );

		// Les modèles .glb se chargent en arrière-plan : on attend que le cœur soit pointable.
		await page.waitForFunction( HEART, null, { timeout: 60_000 } );

	} );

	test( 'la session immersive-vr est rendue en WebGPU avec les deux manettes suivies', async ( { page } ) => {

		const state = await page.evaluate( () => ( {
			vr: window.app.engine.isVR(),
			webgpu: window.app.engine.renderer.backend.isWebGPUBackend === true,
			drawCalls: window.app.engine.renderer.info.render.drawCalls,
			controllers: window.app.xr.controllers.map( ( c ) => c.userData.connected && c.visible )
		} ) );

		expect( state.vr ).toBe( true );
		expect( state.webgpu ).toBe( true );
		expect( state.drawCalls ).toBeGreaterThan( 0 );
		expect( state.controllers ).toEqual( [ true, true ] );

	} );

	test( 'la gâchette sur le cœur ouvre le niveau du cœur et fait vibrer la manette', async ( { page } ) => {

		await aim( page, 'right', await worldPosition( page, HEART ) );
		await press( page, 'right', 'trigger' );

		await expect.poll( () => page.evaluate( () => window.app.levels.currentId ) ).toBe( 'heart' );
		const pulses = await page.evaluate( () => window.__pulses );
		expect( pulses.some( ( p ) => p.intensity === 0.6 ) ).toBe( true ); // vibration de sélection

	} );

	test( 'le grip saisit le cœur, le joystick le tourne, il revient à sa place une fois lâché', async ( { page } ) => {

		// La scène d'accueil affiche maintenant les vrais modèles 3D (squelette, vaisseaux, organes) :
		// en rendu logiciel (serveur CI sans carte graphique), chaque image est longue.
		test.setTimeout( 360_000 );

		await aim( page, 'right', await worldPosition( page, HEART ) );
		await setButton( page, 'right', 'squeeze', 1 );

		const held = await page.evaluate( () => window.app.interaction.getHeld( 'vr-1' ) !== null );
		expect( held ).toBe( true );

		const before = await page.evaluate( () => window.app.interaction.getHeld( 'vr-1' ).rotation.y );
		// Joystick poussé : le cœur tourne tant qu'on le maintient (vitesse × temps de chaque image).
		// Sur un serveur CI lent, il y a peu d'images par seconde : au lieu d'un délai fixe,
		// on attend que la rotation dépasse 0,3 rad (environ 17°), avec 2 minutes au maximum.
		await thumbstick( page, 'right', 0.9, 0 );
		await expect.poll(
			() => page.evaluate( ( before ) => Math.abs( window.app.interaction.getHeld( 'vr-1' ).rotation.y - before ), before ),
			{ timeout: 120_000 }
		).toBeGreaterThan( 0.3 );
		await thumbstick( page, 'right', 0, 0 );

		await setButton( page, 'right', 'squeeze', 0 );
		expect( await page.evaluate( () => window.app.interaction.getHeld( 'vr-1' ) ) ).toBe( null );

		const pulses = await page.evaluate( () => window.__pulses );
		expect( pulses.some( ( p ) => p.intensity === 0.8 ) ).toBe( true ); // vibration de saisie

	} );

	test( 'le joystick fait tourner l\'utilisateur de 30° (snap turn)', async ( { page } ) => {

		const before = await page.evaluate( () => window.app.engine.player.rotation.y );
		await thumbstick( page, 'right', 1, 0 );
		await thumbstick( page, 'right', 0, 0 );
		const after = await page.evaluate( () => window.app.engine.player.rotation.y );

		expect( Math.abs( after - before ) * 180 / Math.PI ).toBeCloseTo( 30, 3 );

	} );

} );

test( 'trois entrées et sorties VR rétablissent le menu et le rendu bureau', async ( { page } ) => {

	await installQuest3( page );
	await openApp( page );
	const vrButton = page.locator( '#btn-vr' );
	const home = page.locator( '#home' );
	await page.evaluate( () => {

		const { engine } = window.app;
		window.__desktopFramesAfterXR = 0;
		engine.onUpdate( () => {

			if ( ! engine.isVR() ) window.__desktopFramesAfterXR ++;

		} );

	} );

	for ( let cycle = 0; cycle < 3; cycle ++ ) {

		await enterVR( page );
		await expect( home ).toBeHidden();
		const desktopFrames = await page.evaluate( () => window.__desktopFramesAfterXR );
		await page.evaluate( ( nativeEnd ) => {

			const { xr } = window.app;
			return nativeEnd ? xr.presenter.session.end() : xr.exit();

		}, cycle === 1 );
		await expect( home ).toBeVisible();
		await expect( vrButton ).toBeEnabled();
		await expect( vrButton ).toHaveText( 'Entrer en VR' );
		await expect.poll( () => page.evaluate( () => window.__desktopFramesAfterXR ) ).toBeGreaterThan( desktopFrames );

	}

} );
