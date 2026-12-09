import { expect, test } from '@playwright/test';
import { installQuest3, openApp, waitFrames } from './helpers.mjs';

// IWER's ordinary browser controls switch both sides at once. Its host input
// fixture feeds valid native-format joint poses on the left and a controller on the right.
async function enterWithMixedInputs( page ) {

	await installQuest3( page );
	await openApp( page, './?debugXR=1' );
	await page.evaluate( () => {

		const host = window.__handHost = window.__xrDevice.enableHostInput();
		host.left.mode = IWER.XRHostInputMode.Hand;
		host.right.mode = IWER.XRHostInputMode.Controller;
		host.left.targetRay.set( [ - 0.28, 1.45, - 0.45, 0, 0, 0, 1 ] );
		host.right.targetRay.set( [ 0.28, 1.45, - 0.45, 0, 0, 0, 1 ] );
		host.right.grip.set( host.right.targetRay );
		host.left.targetRayValid = host.right.targetRayValid = host.right.gripValid = true;
		for ( let index = 0; index < 25; index ++ ) {

			host.left.joints.set( [ - 0.28, 1.45, - 0.5 - index * 0.005, 0, 0, 0, 1, 0.008 ], index * 8 );

		}
		host.left.joints[ 4 * 8 ] = - 0.22;
		host.left.joints[ 4 * 8 + 2 ] = host.left.joints[ 9 * 8 + 2 ];
		host.left.jointValid.fill( 1 );

	} );
	await page.locator( '#btn-vr' ).click();
	await expect.poll( () => page.evaluate( () => {

		const { xr } = window.app;
		return xr.presenter.hasSubmittedFrame && xr.handTracking.getDiagnostics()[ 0 ]?.jointCount === 25;

	} ) ).toBe( true );

}

async function aimInput( page, hand, expression, pointerId ) {

	for ( const alternative of [ 0, 1, 2 ] ) {

		await page.evaluate( async ( { hand, expression, alternative } ) => {

			const THREE = await import( 'three/webgpu' );
			const target = eval( expression ); // Expression fixed in the test.
			const input = window.__handHost[ hand ];
			const origin = new THREE.Vector3().fromArray( input.targetRay );
			const point = alternative === 0
				? target.getWorldPosition( new THREE.Vector3() )
				: new THREE.Box3().setFromObject( target ).getCenter( new THREE.Vector3() );
			if ( alternative === 2 ) point.add( new THREE.Vector3( 0.04, - 0.04, 0 ) );
			const forward = window.app.engine.player.worldToLocal( point ).sub( origin ).normalize();
			const q = new THREE.Quaternion().setFromUnitVectors( new THREE.Vector3( 0, 0, - 1 ), forward );
			input.targetRay.set( q.toArray(), 3 );

		}, { hand, expression, alternative } );
		await waitFrames( page, 2 );
		if ( await page.evaluate( ( { expression, pointerId } ) => window.app.interaction.getPointed( pointerId ) === eval( expression ), { expression, pointerId } ) ) return;

	}
	throw new Error( `Le pointeur ${pointerId} n’a pas atteint ${expression}` );

}

async function pinch( page, closed, nativeEvent = false ) {

	await page.evaluate( ( { closed, nativeEvent } ) => {

		const hand = window.__handHost.left;
		hand.joints[ 4 * 8 ] = hand.joints[ 9 * 8 ] + ( closed ? 0.012 : 0.06 );
		if ( nativeEvent ) {

			hand.buttonValues[ 0 ] = Number( closed );
			hand.buttonPressed[ 0 ] = Number( closed );

		}

	}, { closed, nativeEvent } );
	await waitFrames( page, 2 );

}

async function moveMolecule( page, index ) {

	await page.evaluate( ( index ) => {

		const { levels } = window.app;
		const level = levels.current;
		const molecule = level.molecules[ index ];
		const spot = level.group.localToWorld( level._slot( molecule.kind.vers, 0, true ) );
		const displacement = spot.sub( molecule.group.getWorldPosition( molecule.group.position.clone() ) );
		window.app.engine.player.updateWorldMatrix( true, false );
		const { player } = window.app.engine;
		const from = player.worldToLocal( player.getWorldPosition( displacement.clone().set( 0, 0, 0 ) ).add( displacement ) );
		const joints = window.__handHost.left.joints;
		for ( let offset = 0; offset < joints.length; offset += 8 ) {

			joints[ offset ] += from.x;
			joints[ offset + 1 ] += from.y;
			joints[ offset + 2 ] += from.z;

		}

	}, index );
	await waitFrames( page, 3 );
	expect( await page.evaluate( ( index ) => {

		const level = window.app.levels.current;
		const molecule = level.molecules[ index ];
		const world = molecule.group.getWorldPosition( molecule.group.position.clone() );
		return level._zoneAt( level.group.worldToLocal( world ) ) === molecule.kind.vers;

	}, index ) ).toBe( true );

}

test( 'suivi des mains natif : main et manette mixtes, cœur et système nerveux, un seul geste par sélection', async ( { page } ) => {

	await enterWithMixedInputs( page );
	const handState = await page.evaluate( () => {

		const { xr, engine } = window.app;
		window.__handNativeSelect = 0;
		xr.presenter.session.addEventListener( 'select', ( { inputSource } ) => { if ( inputSource.hand ) window.__handNativeSelect ++; } );
		return {
			...xr.getDiagnostics().handTracking,
			manettes: xr.controllers.map( ( controller ) => controller.userData.inputSource?.handedness ?? null ),
			jointMeshes: engine.player.getObjectByName( 'xr-hand-left' ).children.filter( ( child ) => child.isMesh && child.visible ).length
		};

	} );
	expect( handState ).toMatchObject( {
		available: true, manettes: [ null, 'right' ], jointMeshes: 25,
		hands: [ { handedness: 'left', jointCount: 25, tracked: true, pinching: false } ]
	} );

	await page.waitForFunction( () => Boolean( window.app.engine.scene.getObjectByName( 'coeur' ) ) );
	const heart = "window.app.engine.scene.getObjectByName('coeur')";
	await aimInput( page, 'left', heart, 'hand-left' );
	await page.evaluate( () => {

		const { engine } = window.app;
		const hand = window.__handHost.left;
		window.__leftRestingJoints = hand.joints.slice();
		const organ = engine.scene.getObjectByName( 'coeur' );
		window.__heartHome = organ.position.clone();
		const center = organ.getWorldPosition( engine.camera.position.clone() );
		const near = engine.player.worldToLocal( center ).addScaledVector( engine.camera.position.clone().set( 0, 0, 1 ), 0.13 );
		near.x -= hand.joints[ 9 * 8 ];
		near.y -= hand.joints[ 9 * 8 + 1 ];
		near.z -= hand.joints[ 9 * 8 + 2 ];
		for ( let offset = 0; offset < hand.joints.length; offset += 8 ) {

			hand.joints[ offset ] += near.x;
			hand.joints[ offset + 1 ] += near.y;
			hand.joints[ offset + 2 ] += near.z;

		}

	} );
	await pinch( page, true );
	expect( await page.evaluate( () => window.app.interaction.getHeld( 'hand-left' )?.name ) ).toBe( 'coeur' );
	await pinch( page, false );
	await page.evaluate( () => { window.__handHost.left.joints.set( window.__leftRestingJoints ); } );
	await expect.poll( () => page.evaluate( () =>
		window.app.engine.scene.getObjectByName( 'coeur' ).position.distanceTo( window.__heartHome ) ) ).toBeLessThan( 0.02 );
	await aimInput( page, 'left', heart, 'hand-left' );
	await pinch( page, true, true );
	expect( await page.evaluate( () => window.app.levels.currentId ) ).toBe( 'home' );
	await pinch( page, false, true );
	await page.waitForFunction( () => window.app.levels.currentId === 'heart' );
	expect( await page.evaluate( () => ( {
		native: window.__handNativeSelect,
		actions: window.app.xr.getDiagnostics().handTracking.interactions
	} ) ) ).toEqual( {
		native: 1,
		actions: [ 'grab', 'release', 'select' ].map( ( type ) => ( { handedness: 'left', type } ) )
	} );

	await aimInput( page, 'right', 'window.app.levels.current.button.mesh', 'vr-1' );
	await page.evaluate( () => { window.__handHost.right.buttonPressed[ 0 ] = window.__handHost.right.buttonValues[ 0 ] = 1; } );
	await waitFrames( page );
	await page.evaluate( () => { window.__handHost.right.buttonPressed[ 0 ] = window.__handHost.right.buttonValues[ 0 ] = 0; } );
	await expect.poll( () => page.evaluate( () => window.app.gameState.phase ) ).toBe( 'exploration' );

	await page.evaluate( async () => {

		window.app.gameState.unlock( 'brain' );
		const brain = await window.app.levels.load( 'brain' );
		brain.beginExploration();
		brain.beginMission();

	} );
	const firstNervousStructure = 'window.app.levels.current.elements.get(window.app.levels.current.content.mission.sequence[0].id)';
	await aimInput( page, 'left', firstNervousStructure, 'hand-left' );
	await pinch( page, true );
	await pinch( page, false );
	await expect.poll( () => page.evaluate( () => window.app.gameState.correct ) ).toBe( 1 );
	await page.keyboard.press( 'Escape' );
	await expect( page.locator( '#home' ) ).toBeVisible();
	expect( await page.evaluate( () => window.app.engine.player.getObjectByName( 'xr-hand-left' ) ) ).toBeUndefined();

} );

test( 'suivi des mains natif : dépôts O₂ et CO₂, rotation de la prise et perte de pose sans score', async ( { page } ) => {

	await enterWithMixedInputs( page );
	const indices = await page.evaluate( async () => {

		window.app.gameState.unlock( 'lungs' );
		const lungs = await window.app.levels.load( 'lungs' );
		lungs.beginExploration();
		lungs.beginMission();
		return [ 'o2', 'co2' ].map( ( id ) => lungs.molecules.findIndex( ( molecule ) => molecule.kind.id === id ) );

	} );
	const [ oxygen, carbon ] = indices;
	const grab = async ( index ) => {

		await aimInput( page, 'left', `window.app.levels.current.molecules[${index}].group`, 'hand-left' );
		await pinch( page, true );
		await expect.poll( () => page.evaluate( ( index ) =>
			window.app.interaction.getHeld( 'hand-left' ) === window.app.levels.current.molecules[ index ].group, index ) ).toBe( true );

	};
	await grab( oxygen );
	const rotation = await page.evaluate( ( oxygen ) => {

		const object = window.app.levels.current.molecules[ oxygen ].group;
		return object.getWorldQuaternion( object.quaternion.clone() ).toArray();

	}, oxygen );
	await page.evaluate( () => {

		const joints = window.__handHost.left.joints;
		joints[ 4 ] = Math.sin( Math.PI / 12 );
		joints[ 6 ] = Math.cos( Math.PI / 12 );

	} );
	await waitFrames( page );
	expect( await page.evaluate( ( { oxygen, rotation } ) => {

		const object = window.app.levels.current.molecules[ oxygen ].group;
		const before = object.quaternion.clone().fromArray( rotation );
		return object.getWorldQuaternion( object.quaternion.clone() ).angleTo( before );

	}, { oxygen, rotation } ) ).toBeGreaterThan( 0.4 );
	await moveMolecule( page, oxygen );
	await pinch( page, false );
	await expect.poll( () => page.evaluate( () => window.app.gameState.correct ) ).toBe( 1 );

	await grab( carbon );
	await moveMolecule( page, carbon );
	await page.evaluate( () => { window.__handHost.left.jointValid[ 9 ] = 0; } );
	await expect.poll( () => page.evaluate( () => {

		const { xr, interaction, gameState } = window.app;
		return {
			joints: xr.handTracking.getDiagnostics()[ 0 ]?.jointCount,
			held: Boolean( interaction.getHeld( 'hand-left' ) ),
			correct: gameState.correct, wrong: gameState.errors,
			rightAvailable: xr.controllers[ 1 ].visible
		};

	} ) ).toEqual( { joints: 24, held: false, correct: 1, wrong: 0, rightAvailable: true } );
	await page.evaluate( () => { window.__handHost.left.jointValid[ 9 ] = 1; } );
	await waitFrames( page );
	expect( await page.evaluate( () => window.app.interaction.getHeld( 'hand-left' ) ) ).toBeNull();
	await pinch( page, false );
	await grab( carbon );
	await moveMolecule( page, carbon );
	await pinch( page, false );
	await expect.poll( () => page.evaluate( () => window.app.gameState.correct ) ).toBe( 2 );
	expect( await page.evaluate( () => window.app.xr.getDiagnostics().handTracking.interactions.map( ( { type } ) => type ) ) )
		.toEqual( [ 'grab', 'release', 'grab', 'cancel', 'grab', 'release' ] );

} );
