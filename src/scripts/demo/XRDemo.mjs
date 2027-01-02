import * as THREE from 'three/webgpu';
import { metaQuest3, P_SPACE, XRDevice, XRSession, XRSystem, XRWebGLLayer, XRRigidTransform } from 'iwer';
import { mountXRDiagnostics } from '../core/XRDiagnostics.mjs';
import { XRDemoHands } from './XRDemoHands.mjs';
import { mountStereoPreview } from './XRDemoStereo.mjs';
import { XRDemoView, XR_DEMO_HAND_SCENARIOS, XR_DEMO_SCENARIOS } from './XRDemoView.mjs';

const HANDS = [ 'left', 'right' ];
const HAND_LABEL = { left: 'gauche', right: 'droite' };
const ORGAN_LABEL = { heart: 'Cœur', lungs: 'Poumons', brain: 'Cerveau' };
const INPUT_EVENTS = [ 'selectstart', 'select', 'selectend', 'squeezestart', 'squeeze', 'squeezeend' ];
const DWELL_MS = 4500;
const ANGLE = THREE.MathUtils;

function xyz( vector ) {

	return [ vector.x, vector.y, vector.z ].map( ( value ) => value.toFixed( 2 ) ).join( ' / ' );

}

function wait( milliseconds ) {

	return new Promise( ( resolve ) => setTimeout( resolve, milliseconds ) );

}

/** Conserve le runtime WebXR d’IWER dans le moteur de démonstration, sans installation globale. */
class DemoXRSystem extends XRSystem {

	requests = 0;

	requestSession( ...args ) {

		this.requests ++;
		return super.requestSession( ...args );

	}

}

export class XRDemo {

	constructor() {

		this.device = new XRDevice( metaQuest3, { stereoEnabled: true, visibilityMask: null } );
		this.hands = new XRDemoHands( this );
		this.category = 'device';
		this.runtime = {
			system: new DemoXRSystem( this.device ),
			Layer: XRWebGLLayer,
			RigidTransform: XRRigidTransform
		};
		this.view = new XRDemoView( {
			onScenario: ( id ) => {

				this.stopGuide();
				this.runScenario( id );

			},
			onGuide: ( action ) => this.guide( action ),
			onPose: ( device, pose ) => this.writePose( device, pose ),
			onController: ( hand, action ) => this.run( () => this.control( hand, action ) ),
			onCategory: ( category ) => {

				this.category = category;
				this.guideIndex = -1;
				this.stopGuide();
				if ( category === 'device' ) this.hands.controllers();

			},
			onHandShape: ( hand, shape, changed ) => this.hands.shape( hand, shape, changed ),
			onHandControl: ( hand, action ) => this.run( () => this.hands.control( hand, action ) ),
			onExit: () => void this.leave()
		} );
		document.body.append( this.view.root );
		this.view.setReady( false );
		this.frames = 0;
		this.resets = 0;
		this.guideIndex = -1;
		this.playing = false;
		this.inFlight = null;
		this.leaving = false;
		this.lastOrgan = null;
		this.active = false;
		const devices = [ 'head', ...HANDS, ...HANDS.map( ( hand ) => `hand-${hand}` ) ];
		this.initialPoses = Object.fromEntries( devices.map( ( name ) => [ name, this.readPose( name ) ] ) );
		for ( const [ name, pose ] of Object.entries( this.initialPoses ) ) this.view.setPose( name, pose );
		this.view.status( 'Initialisation de WebGPU et de la galerie anatomique…' );

	}

	attachXR( { xr, engine, getStartupError } ) {

		this.xr = xr;
		this.engine = engine;
		this.diagnostics = mountXRDiagnostics( {
			xr, engine, getStartupError, container: this.view.diagnostics,
			systemLabel: 'XRSystem IWER dédié',
			classifyRuntime: ( system, session ) =>
				system === this.runtime.system && ( ! session || session instanceof XRSession ) ? 'iwer' : null
		} );
		const { presenter } = xr;
		this.disposeStereo = mountStereoPreview( presenter, this.device, this.view.eyes );
		presenter.addEventListener( 'framesubmitted', () => {

			this.frames ++;
			this.view.setFrameAvailable( Object.values( this.view.eyes ).every( ( canvas ) => canvas.hasAttribute( 'data-presented' ) ) );
			this.refreshControllers();
			if ( this.hands.active ) this.hands.refresh();

		} );
		presenter.addEventListener( 'firstframe', () => this.view.event( 'Moteur · firstframe', 'Image soumise à XRWebGLLayer' ) );
		xr.addEventListener( 'sessionstart', () => {

			this.watchSession( presenter.session, presenter.referenceSpace );
			this.view.setImmersive( true );
			this.view.event( 'Moteur · sessionstart', 'Session immersive-vr initialisée' );

		} );
		xr.addEventListener( 'sessionend', () => {

			this.view.setImmersive( false );
			this.hands.controllers();
			this.refreshControllers();
			this.view.event( 'Moteur · sessionend', 'Boucle de rendu bureau rétablie' );
			if ( ! this.inFlight ) this.view.status( 'Session fermée. Le rendu bureau a repris.' );

		} );
		xr.addEventListener( 'inputlost', ( { controller, reason } ) => {

			this.view.event( 'Moteur · inputlost', `${controller.userData.inputSource?.handedness ?? '—'} · ${reason}` );
			this.refreshControllers();

		} );
		xr.addEventListener( 'handinteraction', ( { action, handedness, reason } ) => {

			this.view.event( `Moteur · main ${action}`, [ handedness, reason ].filter( Boolean ).join( ' · ' ) );

		} );
		for ( const type of [ 'interrupt', 'resume' ] ) {

			xr.addEventListener( type, ( { reason } ) => {

				if ( type === 'interrupt' ) this.view.setFrameAvailable( false );
				this.view.event( `Moteur · ${type}`, reason );

			} );

		}
		xr.addEventListener( 'error', ( { stage, error } ) => {

			this.view.event( 'Moteur · error', `${stage} · ${error?.name ?? 'Error'}` );
			this.view.status( `Erreur XR (${stage}).`, { error: true } );
			if ( stage === 'device-lost' ) {

				this.active = false;
				this.stopGuide();
				this.view.setReady( false );

			}

		} );

	}

	attachScene( { interaction, teleport, levels } ) {

		this.interaction = interaction;
		this.teleport = teleport;
		this.levels = levels;
		this.refreshControllers();

	}

	ready( supported ) {

		this.active = supported && this.engine.isReady;
		this.view.setReady( this.active );
		this.view.status( this.active ? 'Le moteur est prêt. Lancez la présentation ou choisissez un scénario.' : 'IWER n’a pas déclaré la session immersive disponible.', { error: ! this.active } );

	}

	watchSession( session, referenceSpace ) {

		const listeners = new AbortController();
		const options = { signal: listeners.signal };
		const log = ( { type }, detail ) => this.view.event( `WebXR · ${type}`, detail );
		for ( const type of INPUT_EVENTS ) session.addEventListener( type, ( event ) => log( event, event.inputSource.handedness ), options );
		session.addEventListener( 'inputsourceschange', ( event ) => {

			const describe = ( list, sign ) => Array.from( list, ( source ) => `${sign}${source.handedness}` );
			log( event, [ ...describe( event.added, '+' ), ...describe( event.removed, '−' ) ].join( ', ' ) );

		}, options );
		session.addEventListener( 'visibilitychange', ( event ) => log( event, session.visibilityState ), options );
		referenceSpace.addEventListener( 'reset', ( event ) => {

			this.resets ++;
			log( event, event.transform ? 'local-floor · transform reçu' : 'local-floor · sans transform' );

		}, options );
		session.addEventListener( 'end', ( event ) => {

			log( event, 'XRSession' );
			listeners.abort();

		}, { once: true } );

	}

	getDevice( name ) {

		if ( name === 'head' ) return this.device;
		if ( name.startsWith( 'hand-' ) ) return this.device.hands[ name.slice( 5 ) ];
		return this.device.controllers[ name ];

	}

	readPose( name ) {

		const { position: { x, y, z }, quaternion: { x: qx, y: qy, z: qz, w: qw } } = this.getDevice( name );
		const euler = new THREE.Euler().setFromQuaternion( new THREE.Quaternion( qx, qy, qz, qw ), 'YXZ' );
		return { x, y, z, yaw: ANGLE.radToDeg( euler.y ), pitch: ANGLE.radToDeg( euler.x ), roll: ANGLE.radToDeg( euler.z ) };

	}

	writePose( name, { x, y, z, yaw, pitch, roll } ) {

		const device = this.getDevice( name );
		const q = new THREE.Quaternion().setFromEuler( new THREE.Euler(
			ANGLE.degToRad( pitch ), ANGLE.degToRad( yaw ), ANGLE.degToRad( roll ), 'YXZ'
		) );
		device.position.set( x, y, z );
		device.quaternion.set( q.x, q.y, q.z, q.w );

	}

	setPose( name, pose ) {

		this.writePose( name, { ...this.readPose( name ), ...pose } );
		this.view.setPose( name, this.readPose( name ) );

	}

	controller( hand ) {

		return this.xr.controllers[ HANDS.indexOf( hand ) ];

	}

	pointer( hand ) {

		if ( hand.startsWith( 'hand-' ) ) return hand;
		return `vr-${this.controller( hand ).userData.index}`;

	}

	refreshControllers() {

		for ( const hand of HANDS ) {

			const controller = this.controller( hand );
			this.view.setController( hand, {
				connected: controller.userData.inputSource?.handedness === hand,
				tracked: controller.visible,
				grabbing: Boolean( this.interaction?.getHeld( this.pointer( hand ) ) )
			} );

		}

	}

	onOrganSelected( organ, source ) {

		this.lastOrgan = organ;
		const method = { vr: 'le rayon XR', desktop: 'le rayon bureau', hand: 'pincement' }[ source ];
		this.view.status( `${ORGAN_LABEL[ organ ]} sélectionné dans la galerie par ${method}.` );

	}

	async waitFor( condition, description ) {

		const start = performance.now();
		let value;
		while ( ! ( value = condition() ) ) {

			if ( performance.now() - start > 12_000 ) throw new Error( description );
			await wait( 32 );

		}
		return value;

	}

	nextFrames( count = 2 ) {

		const { presenter } = this.xr;
		const session = presenter.session;
		const goal = this.frames + count;
		return this.waitFor( () => {

			if ( ! session || presenter.session !== session ) throw new Error( 'La session s’est terminée pendant le scénario.' );
			return this.frames >= goal;

		}, 'Le moteur n’a pas soumis les images XR attendues.' );

	}

	async ensureSession() {

		if ( ! this.xr.isPresenting && ! await this.xr.enter() ) throw new Error( 'La session immersive n’a pas démarré.' );
		await this.waitFor( () => this.xr.presenter.hasSubmittedFrame, 'Aucune image XR soumise.' );

	}

	async connect( hand, connected ) {

		const input = this.getDevice( hand );
		const controller = this.controller( hand );
		if ( connected && ! input.connected ) {

			input.updateButtonValue( 'squeeze', 0 );
			input.updateButtonValue( 'trigger', 0 );
			input.updateAxes( 'thumbstick', 0, 0 );

		}
		input.connected = connected;
		await this.waitFor( () => controller.userData.connected === connected && ( ! connected || controller.visible ), `Le changement de connexion de la manette ${HAND_LABEL[ hand ]} n’a pas été reçu.` );

	}

	async setButton( hand, button, value ) {

		this.getDevice( hand ).updateButtonValue( button, value );
		await this.nextFrames();

	}

	async trigger( hand ) {

		await this.setButton( hand, 'trigger', 1 );
		await this.setButton( hand, 'trigger', 0 );

	}

	async turn( hand, x ) {

		const input = this.getDevice( hand );
		input.updateAxes( 'thumbstick', x, 0 );
		try {

			await this.nextFrames();

		} finally {

			input.updateAxes( 'thumbstick', 0, 0 );

		}
		await this.nextFrames();

	}

	async galleryPose() {

		this.setPose( 'head', this.initialPoses.head );
		for ( const hand of HANDS ) {

			this.getDevice( hand ).updateButtonValue( 'squeeze', 0 );
			this.setPose( hand, this.initialPoses[ hand ] );

		}
		await this.nextFrames();
		this.teleport.teleportTo( this.teleport.points[ 0 ], { instant: true } );
		await this.nextFrames();

	}

	heart() {

		return this.waitFor( () => this.engine.scene.getObjectByName( 'coeur' ), 'Le modèle du cœur n’est pas disponible. Vérifiez le chargement des modèles GLB.' );

	}

	async aim( hand, target ) {

		const input = this.getDevice( hand );
		const { x, y, z } = input.position;
		const origin = new THREE.Vector3( x, y, z );
		const point = target.getWorldPosition( new THREE.Vector3() );
		// La géométrie du cœur présente des ouvertures. Essayer aussi le centre de son volume et
		// un point de surface, toujours en validant le rayon réellement suivi par Interaction.
		const center = new THREE.Box3().setFromObject( target ).getCenter( new THREE.Vector3() );
		const offsets = [ point, center, center.clone().add( new THREE.Vector3( 0.05, - 0.05, 0 ) ) ];
		for ( const world of offsets ) {

			const direction = this.engine.player.worldToLocal( world ).sub( origin ).normalize();
			const q = new THREE.Quaternion().setFromUnitVectors( new THREE.Vector3( 0, 0, - 1 ), direction );
			input.quaternion.set( q.x, q.y, q.z, q.w );
			this.view.setPose( hand, this.readPose( hand ) );
			await this.nextFrames();
			if ( this.interaction.getPointed( this.pointer( hand ) ) === target ) return;

		}
		throw new Error( 'Le rayon XR ne touche pas la cible depuis cette position.' );

	}

	async grabHeart( hand ) {

		await this.connect( hand, true );
		if ( this.interaction.getHeld( this.pointer( hand ) ) ) await this.setButton( hand, 'squeeze', 0 );
		const heart = await this.heart();
		await this.aim( hand, heart );
		await this.setButton( hand, 'squeeze', 1 );
		if ( this.interaction.getHeld( this.pointer( hand ) ) !== heart ) {

			await this.setButton( hand, 'squeeze', 0 );
			throw new Error( 'Le cœur n’a pas été saisi par Interaction.' );

		}
		return heart;

	}

	async control( hand, action ) {

		if ( ! this.xr.isPresenting ) throw new Error( 'Ouvrez une session pour utiliser les boutons des manettes.' );
		const controller = this.controller( hand );
		if ( action === 'connect' ) return this.connect( hand, ! controller.userData.connected );
		if ( ! controller.visible ) throw new Error( 'La manette doit être suivie pour cette action.' );
		if ( action === 'select' ) return this.trigger( hand );
		if ( action === 'grip' ) {

			const pointer = this.pointer( hand );
			const held = this.interaction.getHeld( pointer );
			await this.setButton( hand, 'squeeze', held ? 0 : 1 );
			if ( ! held && ! this.interaction.getHeld( pointer ) ) {

				await this.setButton( hand, 'squeeze', 0 );
				throw new Error( 'Aucun objet saisissable ne se trouve sur le rayon.' );

			}
			return;

		}
		if ( action === 'aim' ) return this.aim( hand, await this.heart() );
		if ( action === 'turn-left' || action === 'turn-right' ) return this.turn( hand, action === 'turn-left' ? - 1 : 1 );

	}

	async scenario( id ) {

		const { xr, engine } = this;
		if ( id.startsWith( 'hand-' ) ) return this.hands.scenario( id );
		const hand = 'left';
		const tracked = ( name ) => this.controller( name ).visible;
		if ( id === 'detect' ) {

			const supported = await xr.init();
			return `navigator.xr du navigateur : ${navigator.xr ? 'présent' : 'absent'}. XRSystem.isSessionSupported('immersive-vr') sur IWER : ${supported}.`;

		}
		if ( id === 'end' ) {

			if ( xr.isPresenting && ! await xr.exit() ) throw new Error( 'La session n’a pas pu se terminer.' );
			return 'Session inactive. Le moteur affiche la galerie en mode bureau.';

		}
		if ( id === 'export' ) {

			this.diagnostics.exportReport();
			return 'Le rapport de diagnostic JSON a été envoyé au navigateur.';

		}
		if ( id === 'concurrent' ) {

			if ( xr.isPresenting && ! await xr.exit() ) throw new Error( 'Impossible de fermer la session précédente.' );
			this.hands.controllers();
			const before = this.runtime.system.requests;
			const [ first, second ] = await Promise.all( [ xr.enter(), xr.enter() ] );
			const count = this.runtime.system.requests - before;
			if ( ! first || second || count !== 1 ) throw new Error( `Démarrages : ${first} / ${second}. Demandes au runtime : ${count}.` );
			await this.ensureSession();
			return `Deux appels au gestionnaire. ${count} appel à XRSystem.requestSession. La deuxième entrée a été bloquée.`;

		}

		this.hands.controllers();
		if ( this.levels.currentId !== 'home' ) await this.levels.goHome();
		await this.ensureSession();
		switch ( id ) {

			case 'start':
				return 'Session immersive ouverte. La première image a été soumise à XRWebGLLayer.';
			case 'head': {

				const x = this.device.position.x > 0.1 ? - 0.25 : 0.25;
				const yaw = x > 0 ? 16 : - 16;
				this.setPose( 'head', { x, yaw } );
				await this.nextFrames();
				const angle = ANGLE.radToDeg( new THREE.Euler().setFromQuaternion( engine.camera.quaternion, 'YXZ' ).y );
				return `Pose reçue par le moteur. XYZ : ${xyz( engine.camera.position )} m. Lacet : ${angle.toFixed( 1 )}°.`;

			}
			case 'stereo': {

				const { left, right } = await this.waitFor( () => {

					const views = this.diagnostics.read().presentation?.views ?? [];
					const left = views.find( ( view ) => view.eye === 'left' && view.drawable );
					const right = views.find( ( view ) => view.eye === 'right' && view.drawable );
					return left && right && { left, right };

				}, 'La couche XR n’a pas fourni deux viewports.' );
				return `Deux XRView soumises. Œil gauche : ${left.width} × ${left.height} px. Œil droit : ${right.width} × ${right.height} px.`;

			}
			case 'controllers':
				await Promise.all( HANDS.map( ( name ) => this.connect( name, true ) ) );
				for ( const name of HANDS ) this.setPose( name, { y: this.readPose( name ).y < 1.45 ? 1.55 : 1.30, yaw: name === 'left' ? 12 : - 12 } );
				await this.nextFrames();
				return `Poses suivies. Gauche : ${xyz( new THREE.Vector3().setFromMatrixPosition( this.controller( 'left' ).matrix ) )} m. Droite : ${xyz( new THREE.Vector3().setFromMatrixPosition( this.controller( 'right' ).matrix ) )} m.`;
			case 'select':
				await this.galleryPose();
				await this.connect( hand, true );
				await this.aim( hand, await this.heart() );
				this.lastOrgan = null;
				await this.trigger( hand );
				if ( this.lastOrgan !== 'heart' ) throw new Error( 'Le rayon XR n’a pas sélectionné le cœur.' );
				return 'Cœur sélectionné. Le rayon XR a déclenché le gestionnaire de la galerie.';
			case 'grab': {

				await this.galleryPose();
				const heart = await this.grabHeart( hand );
				const before = heart.getWorldPosition( new THREE.Vector3() );
				const pose = this.readPose( hand );
				try {

					this.setPose( hand, { x: pose.x + 0.28, y: pose.y + 0.14 } );
					await this.nextFrames( 4 );
					const distance = heart.getWorldPosition( new THREE.Vector3() ).distanceTo( before );
					if ( distance < 0.05 ) throw new Error( 'Le déplacement de l’objet saisi n’a pas été observé.' );
					await wait( 650 );
					return `Cœur saisi, déplacé de ${distance.toFixed( 2 )} m, puis relâché.`;

				} finally {

					await this.setButton( hand, 'squeeze', 0 );
					this.setPose( hand, pose );
					await wait( 850 );

				}

			}
			case 'reconnect':
				await this.connect( 'right', true );
				await this.connect( 'right', false );
				await wait( 600 );
				await this.connect( 'right', true );
				return 'Manette droite retirée puis retrouvée par la session. Consultez inputsourceschange dans le journal.';
			case 'tracking': {

				await this.galleryPose();
				const heart = await this.grabHeart( hand );
				const source = this.controller( hand ).userData.inputSource;
				// Le drapeau IWER de cet espace fait renvoyer null par XRFrame.getPose().
				// La source demeure dans session.inputSources pendant la perte de suivi.
				const space = source.targetRaySpace[ P_SPACE ];
				const previous = space.tracked;
				try {

					space.tracked = false;
					await this.waitFor( () => ! tracked( hand ) && ! this.interaction.isHeld( heart ), 'La prise n’a pas été annulée pendant la perte de suivi.' );
					if ( ! Array.from( xr.presenter.session.inputSources ).includes( source ) ) throw new Error( 'La source suivie a été déconnectée.' );
					await wait( 600 );

				} finally {

					await this.setButton( hand, 'squeeze', 0 ).finally( () => { space.tracked = previous; } );

				}
				await this.waitFor( () => tracked( hand ), 'La pose de la manette n’est pas revenue.' );
				return 'Prise annulée après perte de pose. La manette est restée connectée et son suivi a repris.';

			}
			case 'locomotion': {

				await this.galleryPose();
				await this.connect( hand, true );
				const point = this.teleport.points[ 1 ];
				await this.aim( hand, this.teleport.group.children[ 1 ] );
				await this.trigger( hand );
				await this.waitFor( () => engine.camera.getWorldPosition( new THREE.Vector3() ).setY( 0 ).distanceTo( point.position ) < 0.05, 'Le point de téléportation n’a pas été atteint.' );
				const yaw = engine.player.rotation.y;
				await this.turn( hand, 1 );
				const change = ANGLE.radToDeg( engine.player.rotation.y - yaw );
				if ( Math.abs( change ) < 1 ) throw new Error( 'Le snap-turn n’a pas été observé.' );
				return `Point atteint à ${xyz( point.position )} m. Le joystick a appliqué une rotation de ${change.toFixed( 0 )}°.`;

			}
			case 'recenter': {

				this.setPose( 'head', { x: 0.3, z: 0.22, yaw: 20 } );
				await this.nextFrames();
				const before = this.resets;
				this.device.recenter();
				await this.waitFor( () => this.resets > before, 'Aucun événement reset n’a été reçu.' );
				await this.nextFrames();
				for ( const name of Object.keys( this.initialPoses ) ) this.view.setPose( name, this.readPose( name ) );
				return `Le repère local-floor a émis reset. Pose de la tête après recentrage : ${xyz( engine.camera.position )} m.`;

			}

		}

	}

	run( task ) {

		if ( ! this.active || this.inFlight || this.leaving ) return;
		this.inFlight = Promise.resolve().then( task ).then( ( message ) => {

			if ( message ) this.view.status( message );

		} ).catch( ( error ) => {

			this.stopGuide();
			this.view.status( error.message, { error: true } );

		} ).finally( () => {

			this.inFlight = null;
			this.updateGuide();
			if ( this.playing ) this.timer = setTimeout( () => this.nextGuided(), DWELL_MS );

		} );
		this.updateGuide();
		return this.inFlight;

	}

	runScenario( id ) {

		return this.run( () => {

			this.view.scenario( id );
			this.view.status( 'Scénario en cours…' );
			return this.scenario( id );

		} );

	}

	updateGuide() {

		this.view.guide( { index: this.guideIndex, running: this.playing, started: this.guideIndex >= 0, busy: Boolean( this.inFlight ) } );

	}

	stopGuide() {

		clearTimeout( this.timer );
		this.playing = false;
		this.updateGuide();

	}

	get guidedScenarios() {

		return this.category === 'hands' ? XR_DEMO_HAND_SCENARIOS : XR_DEMO_SCENARIOS;

	}

	nextGuided() {

		if ( this.guideIndex + 1 >= this.guidedScenarios.length ) {

			this.stopGuide();
			return;

		}
		this.runGuided( this.guideIndex + 1 );

	}

	runGuided( index ) {

		const entry = this.guidedScenarios[ index ];
		if ( ! entry ) return;
		this.guideIndex = index;
		if ( entry.id === 'export' ) {

			this.stopGuide();
			this.view.scenario( entry.id );
			this.view.status( 'Cliquez sur « Exécuter ce scénario » pour télécharger le rapport JSON.' );

		} else this.runScenario( entry.id );

	}

	guide( action ) {

		if ( action === 'pause' && this.playing ) return this.stopGuide();
		if ( this.inFlight || ! this.active ) return;
		clearTimeout( this.timer );
		if ( action === 'start' || action === 'restart' ) {

			this.playing = true;
			this.guideIndex = 0;
			this.run( async () => {

				const first = this.guidedScenarios[ 0 ].id;
				this.view.scenario( first );
				if ( this.category === 'hands' ) {

					if ( this.hands.active && this.xr.isPresenting ) {

						await Promise.all( HANDS.map( ( hand ) => this.hands.prepareGesture( hand ) ) );

					}
					this.hands.reset();
					if ( this.levels.currentId !== 'home' ) await this.levels.goHome();
					return this.scenario( first );

				}
				if ( this.xr.isPresenting && ! await this.xr.exit() ) throw new Error( 'La session en cours doit être fermée pour recommencer.' );
				if ( this.levels.currentId !== 'home' ) await this.levels.goHome();
				for ( const [ name, pose ] of Object.entries( this.initialPoses ) ) {

					this.setPose( name, pose );
					if ( ! HANDS.includes( name ) ) continue;
					const input = this.getDevice( name );
					input.connected = true;
					input.updateButtonValue( 'squeeze', 0 );
					input.updateButtonValue( 'trigger', 0 );
					input.updateAxes( 'thumbstick', 0, 0 );

				}
				this.teleport.teleportTo( this.teleport.points[ 0 ], { instant: true } );
				this.lastOrgan = null;
				return this.scenario( first );

			} );

		} else if ( action === 'pause' ) {

			this.playing = true;
			this.nextGuided();

		} else {

			this.stopGuide();
			this.runGuided( this.guideIndex + ( action === 'previous' ? - 1 : 1 ) );

		}

	}

	async leave() {

		if ( this.leaving ) return;
		this.leaving = true;
		this.stopGuide();
		this.view.setReady( false );
		await this.inFlight;
		if ( this.xr?.isPresenting && ! await this.xr.exit() ) {

			this.leaving = false;
			this.view.setReady( this.active );
			this.view.status( 'La session XR doit être terminée avant le retour à l’accueil.', { error: true } );
			return;

		}
		this.disposeStereo?.();
		this.diagnostics?.dispose();
		this.view.dispose();
		const url = new URL( location.href );
		url.search = '';
		url.hash = '';
		location.assign( url );

	}

}
