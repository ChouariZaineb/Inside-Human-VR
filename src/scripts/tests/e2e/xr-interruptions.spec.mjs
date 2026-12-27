import { expect, test } from '@playwright/test';
import { aim, enterVR, installQuest3, moveController, openApp, press, setButton, worldPosition } from './helpers.mjs';

const MOLECULE = 'window.app.levels.current.molecules[0].group';

async function grabMolecule( page ) {

	for ( let attempt = 0; attempt < 4; attempt ++ ) {

		await aim( page, 'right', await worldPosition( page, MOLECULE ) );
		await setButton( page, 'right', 'squeeze', 1 );
		if ( await page.evaluate( () => {

			const { interaction, levels } = window.app;
			return interaction.getHeld( 'vr-1' ) === levels.current.molecules[ 0 ].group;

		} ) ) return;
		await setButton( page, 'right', 'squeeze', 0 );

	}
	throw new Error( 'La manette droite n’a pas saisi la molécule.' );

}

function moleculeState( page ) {

	return page.evaluate( () => {

		const { gameState, interaction, levels } = window.app;
		const level = levels.current;
		const molecule = level.molecules[ 0 ];
		return {
			right: interaction.getHeld( 'vr-1' ) === molecule.group,
			left: interaction.getHeld( 'vr-0' ) === molecule.group,
			grabbed: molecule.grabbed,
			heldByLevel: level.held === molecule,
			parent: molecule.group.parent?.uuid,
			homeDistance: molecule.group.position.distanceTo( molecule.home ),
			arriving: Boolean( molecule.arriving ),
			done: molecule.done,
			score: {
				correct: gameState.correct,
				errors: gameState.errors,
				points: gameState.computeScore(),
				phase: gameState.phase,
				events: window.__xrScoreEvents
			},
			progression: gameState.toJSON()
		};

	} );

}

test( 'une interruption XR annule une prise sans dépôt, score ni déblocage', async ( { page } ) => {

	await installQuest3( page );
	await openApp( page );
	await page.evaluate( async () => {

		const { gameState, levels, persistence } = window.app;
		gameState.startLevel( 'heart' );
		gameState.setPhase( 'exploration' );
		gameState.setPhase( 'mission' );
		for ( let count = 0; count < 4; count ++ ) gameState.recordCorrect();
		gameState.finishLevel( { nextLevelId: 'lungs' } );
		await persistence.flush();
		await levels.load( 'lungs' );
		window.__xrScoreEvents = 0;
		for ( const type of [ 'scoreChanged', 'missionSuccess', 'levelUnlocked' ] ) {

			gameState.bus.on( type, () => window.__xrScoreEvents ++ );

		}

	} );
	await enterVR( page );
	for ( let step = 0; step < 2; step ++ ) {

		await aim( page, 'right', await worldPosition( page, 'window.app.levels.current.button.mesh' ) );
		await press( page, 'right', 'trigger' );

	}
	await expect.poll( () => page.evaluate( () => window.app.gameState.phase ) ).toBe( 'mission' );
	const initial = await moleculeState( page );
	expect( initial.progression ).toMatchObject( { unlocked: [ 'heart', 'lungs' ], results: { heart: { score: 100, correct: 4 } } } );

	await grabMolecule( page );
	await aim( page, 'left', await worldPosition( page, MOLECULE ) );
	await expect.poll( () => page.evaluate( () => {

		const { interaction, levels } = window.app;
		return interaction._hits.get( 'vr-0' )?.object === levels.current.molecules[ 0 ].group;

	} ) ).toBe( true );
	await setButton( page, 'left', 'squeeze', 1 );
	expect( await moleculeState( page ) ).toMatchObject( { right: true, left: false, grabbed: true, heldByLevel: true } );
	await setButton( page, 'left', 'squeeze', 0 );

	// La manette est débranchée dans une zone où un lâcher normal aurait marqué un point.
	const displacement = await page.evaluate( () => {

		const level = window.app.levels.current;
		const molecule = level.molecules[ 0 ];
		const goal = level.group.localToWorld( level._slot( molecule.kind.vers, 0, true ) );
		return goal.sub( molecule.group.getWorldPosition( molecule.group.position.clone() ) ).toArray();

	} );
	await moveController( page, 'right', displacement );
	expect( await page.evaluate( () => {

		const level = window.app.levels.current;
		const molecule = level.molecules[ 0 ];
		const world = molecule.group.getWorldPosition( molecule.group.position.clone() );
		return level._zoneAt( level.group.worldToLocal( world ) ) === molecule.kind.vers;

	} ) ).toBe( true );
	await page.evaluate( () => { window.__xrDevice.controllers.right.connected = false; } );
	await expect.poll( () => page.evaluate( () => window.app.xr.controllers[ 1 ].userData.connected ) ).toBe( false );
	const afterDisconnect = await moleculeState( page );
	expect( afterDisconnect ).toMatchObject( {
		right: false, left: false, grabbed: false, heldByLevel: false, parent: initial.parent, arriving: false, done: false,
		score: initial.score, progression: initial.progression
	} );
	expect( afterDisconnect.homeDistance ).toBeLessThan( 0.06 );

	await page.evaluate( () => {

		const right = window.__xrDevice.controllers.right;
		right.updateButtonValue( 'squeeze', 0 );
		right.connected = true;

	} );
	await expect.poll( () => page.evaluate( () => window.app.xr.controllers[ 1 ].visible ) ).toBe( true );
	await moveController( page, 'right', displacement.map( ( distance ) => - distance ) );
	await grabMolecule( page );
	await page.evaluate( () => window.__xrDevice.updateVisibilityState( 'visible-blurred' ) );
	await expect.poll( () => page.evaluate( () => window.app.xr.presenter.acceptsInput ) ).toBe( false );
	expect( await moleculeState( page ) ).toMatchObject( { grabbed: false, parent: initial.parent, score: initial.score } );

	await page.evaluate( () => {

		window.__xrDevice.controllers.right.updateButtonValue( 'squeeze', 0 );
		window.__xrDevice.updateVisibilityState( 'visible' );

	} );
	await expect.poll( () => page.evaluate( () => window.app.xr.presenter.acceptsInput && window.app.xr.controllers[ 1 ].visible ) ).toBe( true );
	expect( await moleculeState( page ) ).toMatchObject( {
		right: false, left: false, grabbed: false, heldByLevel: false, parent: initial.parent, arriving: false, done: false,
		score: initial.score, progression: initial.progression
	} );

	await page.keyboard.press( 'Escape' );
	await expect( page.locator( '#home' ) ).toBeVisible();
	await page.evaluate( () => window.app.persistence.flush() );
	await page.reload();
	await page.waitForFunction( () => window.app?.levels?.currentId === 'home' );
	expect( await page.evaluate( () => window.app.gameState.toJSON() ) ).toEqual( initial.progression );

} );
