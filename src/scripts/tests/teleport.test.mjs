import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { EventBus } from '../systems/EventBus.mjs';

const fixture = new URL( './fixtures/three-xr.mjs', import.meta.url );
const stub = 'data:text/javascript,' + encodeURIComponent( [
	'import { Group as BaseGroup, Vector3 as BaseVector } from ' + JSON.stringify( fixture.href ) + ';',
	'export class Vector3 extends BaseVector {',
	'  copy( v ) { this.set( v.x, v.y, v.z ); return this; }',
	'  sub( v ) { this.set( this.x - v.x, this.y - v.y, this.z - v.z ); return this; }',
	'  add( v ) { this.set( this.x + v.x, this.y + v.y, this.z + v.z ); return this; }',
	'  applyAxisAngle( axis, angle ) {',
	'    const c = Math.cos( angle ), s = Math.sin( angle );',
	'    this.set( this.x * c + this.z * s, this.y, -this.x * s + this.z * c );',
	'    return this;',
	'  }',
	'}',
	'export class Group extends BaseGroup {',
	'  position = new Vector3();',
	'  rotation = { set( x, y, z ) { Object.assign( this, { x, y, z } ); }, y: 0 };',
	'  remove( object ) { this.children = this.children.filter( child => child !== object ); }',
	'}',
	'export class Mesh extends Group {',
	'  constructor( geometry, material ) { super(); this.material = material; }',
	'  scale = { setScalar() {} };',
	'}',
	'export class Color { copy() {} }',
	'export class MeshBasicMaterial {',
	'  constructor( options ) { Object.assign( this, options ); }',
	'  dispose() {}',
	'}',
	'class Geometry { rotateX() { return this; } }',
	'export const CircleGeometry = Geometry, RingGeometry = Geometry, SphereGeometry = Geometry;',
	'export const Object3D = { DEFAULT_UP: new Vector3( 0, 1, 0 ) };',
	'export const MathUtils = { degToRad: degrees => degrees * Math.PI / 180 };'
].join( '\n' ) );
const hooks = registerHooks( { resolve: ( specifier, context, next ) =>
	specifier === 'three/webgpu' ? { url: stub, shortCircuit: true } : next( specifier, context ) } );
const { Teleport } = await import( '../systems/Teleport.mjs' );
const { Manipulation } = await import( '../systems/Manipulation.mjs' );
const { LevelManager } = await import( '../core/LevelManager.mjs' );
hooks.deregister();
const { Group, Vector3 } = await import( stub );

function setup( t ) {

	const previousWindow = globalThis.window;
	globalThis.window = new EventTarget();
	const player = new Group();
	const camera = new Group();
	camera.position.set( 0.5, 1.6, -0.25 );
	camera.getWorldPosition = ( position ) => {

		player.updateMatrixWorld();
		const { elements } = camera.matrixWorld;
		position.set( elements[ 12 ], elements[ 13 ], elements[ 14 ] );
		return position;

	};
	player.add( camera );
	const engine = { scene: new Group(), player, camera, isVR: () => true, onUpdate: () => () => {} };
	const interaction = { addSelectable() {}, removeSelectable() {}, getHeld: () => null };
	const teleport = new Teleport( engine, interaction );
	t.after( () => {

		teleport.dispose();
		globalThis.window = previousWindow;

	} );
	return { engine, interaction, teleport };

}

function positionNear( actual, expected ) {

	for ( const key of [ 'x', 'y', 'z' ] ) assert.ok( Math.abs( actual[ key ] - expected[ key ] ) < 1e-6, key );

}

test( 'la téléportation VR attend une image noire soumise, même quand le fondu dépasse son seuil', ( t ) => {

	const { engine, teleport } = setup( t );
	const point = { position: new Vector3( 4, 0, 7 ), rotationY: Math.PI / 2 };
	teleport.teleportTo( point );
	teleport._update( 0.1, 0 );
	assert.ok( teleport._fade.material.opacity < 1 );
	teleport._update( 0.1, 0.1 );
	teleport._update( 0.1, 0.2 );
	assert.equal( teleport._fade.material.opacity, 1 );
	positionNear( engine.player.position, new Vector3() );

	teleport.confirmFrameSubmitted();
	teleport._update( 0.1, 0.3 );
	assert.equal( teleport._fade.material.opacity, 1 );
	assert.equal( engine.player.rotation.y, Math.PI / 2 );
	positionNear( engine.camera.getWorldPosition( new Vector3() ), new Vector3( 4, 1.6, 7 ) );

	teleport._update( 0.1, 0.4 );
	assert.ok( teleport._fade.material.opacity < 1 );
	teleport._update( 0.1, 0.5 );
	assert.equal( teleport._fade.visible, false );
	assert.equal( teleport._fade.material.opacity, 0 );

} );

test( 'un changement de niveau annule le saut et empêche le fondu de reprendre après chargement', async ( t ) => {

	const { engine, interaction, teleport } = setup( t );
	const levels = new LevelManager( { engine, interaction, teleport, eventBus: new EventBus(), gameState: { isUnlocked: () => true } } );
	t.after( () => levels.dispose() );
	const start = { position: new Vector3() };
	const obsolete = { position: new Vector3( -30, 0, 30 ) };
	const next = { position: new Vector3( 3, 0, 12 ) };
	const started = Promise.withResolvers();
	const loaded = Promise.withResolvers();
	levels.register( 'home', () => ( { getTeleportPoints: () => [ start, obsolete ] } ) );
	levels.register( 'next', () => ( {
		load() { started.resolve(); return loaded.promise; },
		getTeleportPoints: () => [ next ]
	} ) );
	await levels.load( 'home' );
	teleport.teleportTo( obsolete );
	teleport._update( 0.1, 0 );
	assert.equal( teleport._fade.visible, true );

	const changingLevel = levels.load( 'next' );
	await started.promise;
	assert.equal( teleport._fade.visible, false );
	teleport.confirmFrameSubmitted();
	teleport._update( 0.1, 0.1 );
	positionNear( engine.camera.getWorldPosition( new Vector3() ), new Vector3( 0, 1.6, 0 ) );

	loaded.resolve();
	await changingLevel;
	teleport._update( 0.1, 0.2 );
	positionNear( engine.camera.getWorldPosition( new Vector3() ), new Vector3( 3, 1.6, 12 ) );
	assert.equal( teleport._fade.visible, false );

} );

test( 'le snap-turn conserve la position de la tête et attend le neutre après une perte de suivi', ( t ) => {

	const { engine, interaction } = setup( t );
	const controller = { visible: true, userData: { connected: true, index: 0 } };
	let stick = 1;
	let vertical = 0;
	const xr = Object.assign( new EventTarget(), {
		controllers: [ controller ], getThumbstick: () => ( { x: stick, y: vertical } ), pulse() {}
	} );
	const manipulation = new Manipulation( engine, xr, {}, interaction );
	const head = engine.camera.getWorldPosition( new Vector3() );
	try {

		manipulation.update( 0.1 );
		assert.equal( engine.player.rotation.y, -Math.PI / 6 );
		positionNear( engine.camera.getWorldPosition( new Vector3() ), head );

		controller.visible = false;
		xr.dispatchEvent( Object.assign( new Event( 'inputlost' ), { controller } ) );
		manipulation.update( 0.1 );
		controller.visible = true;
		manipulation.update( 0.1 );
		assert.equal( engine.player.rotation.y, -Math.PI / 6 );

		// Le joystick est toujours incliné verticalement après récupération.
		stick = 0;
		vertical = 1;
		interaction.getHeld = () => ( { position: { length() { assert.fail( 'Un axe déjà incliné ne doit pas manipuler un nouvel objet' ); } } } );
		manipulation.update( 0.1 );
		interaction.getHeld = () => null;
		vertical = 0;
		manipulation.update( 0.1 );
		stick = 1;
		manipulation.update( 0.1 );
		assert.equal( engine.player.rotation.y, -Math.PI / 3 );
		positionNear( engine.camera.getWorldPosition( new Vector3() ), head );

	} finally {

		manipulation.dispose();

	}

} );
