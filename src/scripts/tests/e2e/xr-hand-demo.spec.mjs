import { text } from 'node:stream/consumers';
import { expect, test } from '@playwright/test';

const status = ( page ) => page.locator( '[data-xr-demo-status]' );
const choice = ( page ) => page.locator( '[data-xr-demo-choose]' );
const run = ( page ) => page.locator( '[data-xr-demo-run]' );

async function runScenario( page, id ) {

	await choice( page ).selectOption( id );
	await run( page ).click();
	// Un scénario dure plusieurs images : plus d'une minute sans carte graphique (CI).
	await expect( run( page ) ).toBeEnabled( { timeout: 180_000 } );
	await expect( status( page ) ).toHaveAttribute( 'data-error', 'false' );

}

function measureLeftWrist( page ) {

	return page.evaluate( async () => {

		const { presenter } = window.app.xr;
		return new Promise( ( resolve ) => {

			const measure = ( { frame, referenceSpace } ) => {

				const source = Array.from( frame.session.inputSources ).find( ( source ) => source.hand && source.handedness === 'left' );
				const joint = source?.hand.get( 'wrist' );
				const pose = joint && frame.getJointPose( joint, referenceSpace );
				if ( ! pose ) return;
				presenter.removeEventListener( 'frame', measure );
				resolve( pose.transform.position.x );

			};
			presenter.addEventListener( 'frame', measure );

		} );

	} );

}

test( 'la démo Hand Tracking pilote les articulations IWER, les gestes anatomiques et le diagnostic', async ( { page } ) => {

	await page.goto( './?demoXR=1' );
	await expect( run( page ) ).toBeEnabled();
	await page.locator( '[data-xr-demo-category]' ).selectOption( 'hands' );
	await expect( choice( page ).locator( 'option' ) ).toHaveCount( 7 );
	await runScenario( page, 'hand-detect' );
	await runScenario( page, 'hand-joints' );
	await expect( page.locator( '[data-xr-demo-api]' ) ).toContainText( 'XRFrame.getJointPose()' );
	for ( const hand of [ 'left', 'right' ] ) {

		await expect( page.locator( `[data-xr-demo-eye="${ hand }"]` ) ).toHaveAttribute( 'data-presented', '' );

	}
	const readHands = () => page.evaluate( () => window.app.xr.getDiagnostics().handTracking );
	await expect.poll( readHands ).toMatchObject( {
		available: true,
		hands: [
			{ handedness: 'left', tracked: true, jointCount: 25, pinching: false },
			{ handedness: 'right', tracked: true, jointCount: 25, pinching: false },
		],
	} );

	const position = page.locator( '[data-xr-demo-device="hand-left"] [data-xr-demo-axis="x"]' );
	const wristBefore = await measureLeftWrist( page );
	await position.fill( String( Number( await position.inputValue() ) + 0.2 ) );
	const wristAfter = await measureLeftWrist( page );
	expect( wristAfter - wristBefore ).toBeCloseTo( 0.2, 1 );
	await runScenario( page, 'hand-fingers' );
	await runScenario( page, 'hand-pinch' );
	await runScenario( page, 'hand-select' );
	expect( ( await readHands() ).interactions ).toContainEqual( {
		type: 'select', handedness: expect.stringMatching( /^(left|right)$/ ),
	} );
	await runScenario( page, 'hand-grab' );
	expect( ( await readHands() ).interactions.map( ( action ) => action.type ) ).toEqual(
		expect.arrayContaining( [ 'grab', 'release' ] )
	);
	const readScore = () => page.evaluate( () => {

		const { correct, errors } = window.app.gameState;
		return { correct, errors };

	} );
	const score = await readScore();
	expect( score ).toEqual( { correct: 1, errors: 0 } );

	await page.evaluate( () => {

		const { xr } = window.app;
		window.__handDemoLost = [];
		xr.addEventListener( 'handinteraction', ( { action, handedness, reason } ) => {

			if ( action !== 'cancel' ) return;
			const source = Array.from( xr.presenter.session.inputSources ).find( ( source ) => source.hand && source.handedness === handedness );
			window.__handDemoLost.push( { connected: Boolean( source ), reason } );

		} );

	} );
	await runScenario( page, 'hand-loss' );
	expect( await readScore() ).toEqual( score );
	expect( await page.evaluate( () => window.__handDemoLost ) ).toContainEqual( { connected: true, reason: 'tracking' } );
	await expect.poll( async () => ( await readHands() ).hands.filter( ( hand ) => hand.tracked && hand.jointCount === 25 ).length ).toBe( 2 );
	const diag = page.locator( '#xr-diagnostics' );
	await diag.locator( 'summary' ).click();
	await expect( diag.getByText( 'Mains détectées', { exact: true } ).locator( 'xpath=following-sibling::dd[1]' ) ).toHaveText( 'gauche, droite' );
	await expect( diag.getByText( 'Main gauche', { exact: true } ).locator( 'xpath=following-sibling::dd[1]' ) ).toContainText( 'articulations 25/25' );
	await expect( diag.getByText( 'Interactions déclenchées par les mains', { exact: true } ).locator( 'xpath=following-sibling::dd[1]' ) ).toContainText( 'Annulation' );
	const downloaded = page.waitForEvent( 'download' );
	await diag.getByRole( 'button', { name: 'Exporter le rapport JSON' } ).click();
	const download = await downloaded;
	const report = JSON.parse( await text( await download.createReadStream() ) );
	expect( report ).toMatchObject( { runtime: 'iwer', handTracking: { available: true } } );
	expect( report.handTracking.interactions ).toContainEqual( {
		type: 'cancel', handedness: expect.stringMatching( /^(left|right)$/ ), reason: 'tracking',
	} );

} );
