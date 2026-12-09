import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { EventDispatcher, Group, Matrix4, Vector3 } from './fixtures/three-interaction.mjs';

const fixture = new URL( './fixtures/three-interaction.mjs', import.meta.url ).href;
const hooks = registerHooks( { resolve( specifier, context, next ) {

	if ( specifier === 'three/webgpu' || specifier === 'three/addons/webxr/XRControllerModelFactory.js' ) {

		return { url: fixture, shortCircuit: true };

	}
	return next( specifier, context );

} } );
const { Interaction } = await import( '../systems/Interaction.mjs' );
hooks.deregister();

function pose( x = 0, y = 0, z = 0 ) {

	return new Matrix4().set( 1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1 ).elements;

}

function setup( t ) {

	const xr = new EventDispatcher();
	const player = new Group();
	player.position.x = 2;
	xr.controllers = [ new Group(), new Group() ];
	xr.controllers.forEach( ( controller, index ) => {

		controller.userData = { index, connected: true, inputSource: { targetRayMode: 'tracked-pointer' }, line: { scale: {} } };
		controller.matrixAutoUpdate = false;
		player.add( controller );

	} );
	xr.pulse = () => {};
	const engine = { player, isVR: () => true, onUpdate: () => () => {} };
	const interaction = new Interaction( engine, xr, new EventDispatcher() );
	t.after( () => interaction.dispose() );
	return { xr, interaction, left: xr.controllers[ 0 ], right: xr.controllers[ 1 ] };

}

test( 'la sélection VR utilise la pose de l’événement et écarte le rayon périmé', ( t ) => {

	const { interaction, xr, left, right } = setup( t );
	right.visible = false;
	const previous = new Group();
	previous.position.set( 2, 0, -3 );
	const current = new Group();
	current.position.set( 3, 0, -3 );
	const selected = [];
	const previousHover = [];
	interaction.addSelectable( previous, {
		highlight: false, onHover: ( { hovered } ) => previousHover.push( hovered ), onSelect: () => selected.push( previous )
	} );
	interaction.addSelectable( current, { highlight: false, onSelect: ( { object, point } ) => selected.push( [ object, point ] ) } );
	interaction.update();
	assert.deepEqual( previousHover, [ true ] );

	xr.dispatchEvent( { type: 'select', controller: left } );
	assert.deepEqual( selected, [] );
	xr.dispatchEvent( { type: 'select', controller: left, rayMatrix: pose( 1 ) } );
	assert.deepEqual( selected, [ [ current, new Vector3( 3, 0, -3 ) ] ] );

	left.visible = false;
	xr.dispatchEvent( { type: 'inputlost', controller: left, reason: 'tracking' } );
	interaction.update();
	assert.deepEqual( previousHover, [ true, false ] );
	left.visible = true;
	interaction.update();
	assert.deepEqual( previousHover, [ true, false, true ] );

} );

test( 'une saisie concurrente est refusée et une déconnexion restaure exactement l’objet', ( t ) => {

	const { interaction, xr, left, right } = setup( t );
	const parent = new Group();
	parent.position.set( 1, 0, 0 );
	const object = new Group();
	object.position.set( 1, 0, -3 );
	object.quaternion.elements = [ 0, 0, 0, 1 ];
	object.scale.set( 2, 3, 4 );
	parent.add( object );
	let grabs = 0;
	const cancellations = [];
	let deposits = 0;
	interaction.addSelectable( object, {
		highlight: false, grabbable: true, onGrab: () => grabs ++, onRelease: () => deposits ++,
		onCancel: ( event ) => cancellations.push( { ...event, parent: object.parent, position: object.position.clone() } )
	} );
	const squeeze = ( controller ) => xr.dispatchEvent( { type: 'squeezestart', controller, rayMatrix: pose() } );

	squeeze( left );
	squeeze( right );
	assert.equal( grabs, 1 );
	assert.equal( object.parent, left );
	assert.equal( interaction.getHeld( 'vr-0' ), object );
	assert.equal( interaction.getHeld( 'vr-1' ), null );
	object.position.set( 1, 2, 4 );
	object.quaternion.elements = [ 0, 1, 0, 0 ];
	object.scale.set( 5, 5, 5 );

	xr.dispatchEvent( { type: 'inputlost', controller: left, reason: 'disconnected' } );
	xr.dispatchEvent( { type: 'squeezeend', controller: left } );
	assert.equal( interaction.getHeld( 'vr-0' ), null );
	assert.equal( deposits, 0 );
	assert.deepEqual( cancellations, [ { object, source: 'vr', reason: 'disconnected', parent, position: new Vector3( 1, 0, -3 ) } ] );
	assert.deepEqual( object.quaternion.elements, [ 0, 0, 0, 1 ] );
	assert.deepEqual( object.scale, new Vector3( 2, 3, 4 ) );
	squeeze( right );
	assert.equal( interaction.getHeld( 'vr-1' ), object );
	assert.equal( grabs, 2 );

} );

test( 'seul un squeeze terminé livre l’objet, à la pose réelle du lâcher', ( t ) => {

	const { interaction, xr, left } = setup( t );
	const original = new Group();
	const object = new Group();
	object.position.set( 2, 0, -3 );
	original.add( object );
	const drops = [];
	const cancellations = [];
	interaction.addSelectable( object, {
		highlight: false, grabbable: true, onRelease: ( event ) => drops.push( event ), onCancel: ( event ) => cancellations.push( event.reason )
	} );
	xr.dispatchEvent( { type: 'squeezestart', controller: left, rayMatrix: pose() } );
	xr.dispatchEvent( { type: 'squeezeend', controller: left } );
	assert.deepEqual( drops, [] );
	assert.deepEqual( cancellations, [ 'squeeze-cancelled' ] );
	assert.deepEqual( object.position, new Vector3( 2, 0, -3 ) );

	xr.dispatchEvent( { type: 'squeezestart', controller: left, rayMatrix: pose() } );
	xr.dispatchEvent( { type: 'squeeze', controller: left, rayMatrix: pose( 1 ) } );
	xr.dispatchEvent( { type: 'squeezeend', controller: left } );
	assert.deepEqual( drops, [ { object, position: new Vector3( 3, 0, -3 ), source: 'vr' } ] );
	assert.deepEqual( cancellations, [ 'squeeze-cancelled' ] );
	assert.equal( object.parent, original );

} );
