/**
 * XRManager.mjs — Gestion de la réalité virtuelle avec l'API WebXR Device.
 *
 * - Relie le bouton « Entrer en VR » à navigator.xr.requestSession('immersive-vr'),
 *   avec la fonctionnalité obligatoire 'local-floor'.
 * - Confie l'affichage à XRPresenter (rendu WebGPU des deux yeux, copie vers le casque).
 * - Suit les manettes avec session.inputSources et frame.getPose() : rayon (targetRaySpace)
 *   et main (gripSpace), placés dans `engine.player` pour suivre les téléportations.
 * - Délègue les XRInputSource.hand au suivi articulaire dans la même image XR.
 * - Si WebXR n'est pas disponible, le bouton affiche « VR non disponible » sans planter.
 *
 * Événements émis (THREE.EventDispatcher) :
 *   - 'sessionstart' / 'sessionend'
 *   - 'error' { error, stage } : échec de la demande, de la présentation ou de la fermeture
 *   - 'select' / 'squeezestart' / 'squeeze' { controller, rayMatrix } : sélection, prise et lâcher
 *   - 'squeezeend' / 'inputlost' { controller, reason } : annulation ou perte d'une entrée
 *
 * Retour et entrées supplémentaires (API Gamepad de chaque inputSource) :
 *   - pulse(controller, intensité, durée) : vibration de la manette (retour haptique) ;
 *   - getThumbstick(controller) : position du joystick { x, y } entre -1 et 1.
 *
 * Testé sans casque avec l'extension Chrome « Immersive Web Emulator ».
 */
import * as THREE from 'three/webgpu';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRPresenter } from './XRPresenter.mjs';
import { eventBus, EVENTS } from '../systems/EventBus.mjs';
import { XRHandTracking } from './XRHandTracking.mjs';

/** Longueur par défaut du rayon des manettes (m). */
export const RAY_LENGTH = 5;

/** Options de la session WebXR : 'local-floor' obligatoire (origine au sol). */
const SESSION_INIT = {
	requiredFeatures: [ 'local-floor' ],
	// Les manettes restent disponibles si le runtime ne peut pas accorder le suivi des mains.
	// 'layers' : sous-titres et légende en couches nettes (xr/features/layers.mjs).
	// 'secondary-views' : vues supplémentaires (observateur, capture) rendues dans la même passe.
	// 'body-tracking' : le corps de l'utilisateur, sur lequel on place ses propres organes (xr/features/bodyTracking.mjs).
	optionalFeatures: [ 'bounded-floor', 'hand-tracking', 'layers', 'secondary-views', 'body-tracking' ]
};

const TRANSITION_LABELS = {

	requesting: 'Demande de session VR…',
	initializing: 'Initialisation de la VR…',
	closing: 'Fermeture de la VR…'

};

export class XRManager extends THREE.EventDispatcher {

	/**
	 * @param {import('./Engine.mjs').Engine} engine
	 * @param {HTMLButtonElement} [button] - Bouton « Entrer en VR » (optionnel).
	 * @param {?Object} [runtime] - Liaisons WebXR propres au mode de démonstration.
	 */
	constructor( engine, button = null, runtime = null ) {

		super();

		this.engine = engine;
		this.button = button;
		this._runtime = runtime;

		/** Vrai si le navigateur accepte une session immersive-vr. @type {boolean} */
		this.supported = false;

		/** Les deux manettes (rayon + événements). @type {THREE.Group[]} */
		this.controllers = [];

		/** Les deux « grips » (modèles 3D des manettes). @type {THREE.Group[]} */
		this.grips = [];

		this._state = 'idle';
		this._current = null;
		this._supportCheck = 0;
		this._supportStatus = 'not-checked';
		this._immersiveVRSupported = null;
		this._requestedSession = false;
		this._init = SESSION_INIT;
		this.mode = null;
		this._diagnosticsRuntime = null;
		this._lastDiagnosticSession = null;
		this._deviceLost = Boolean( engine.deviceLossError );
		this._sources = new Set();
		this._modelFactory = new XRControllerModelFactory();
		this.handTracking = new XRHandTracking( engine );
		this._handInteractions = [];

		/** Affichage dans le casque (rendu WebGPU). */
		this.presenter = new XRPresenter( engine, runtime );
		this.presenter.addEventListener( 'frame', ( { frame, referenceSpace } ) => {

			if ( ! this.isPresenting ) return;
			this._updateControllers( frame, referenceSpace );
			this.handTracking.update( frame, referenceSpace );

		} );
		this.presenter.addEventListener( 'error', ( { session, error } ) => this._abortPresentation( session, error, error.stage ?? 'frame' ) );
		this.presenter.addEventListener( 'interrupt', ( { session, reason } ) => {

			if ( this._current?.session !== session ) return;
			for ( const controller of this.controllers ) this._invalidateController( controller, reason );
			this.handTracking.interrupt( reason );
			this.dispatchEvent( { type: 'interrupt', reason } );

		} );
		this.presenter.addEventListener( 'resume', ( { session, reason } ) => {

			if ( this._current?.session === session ) this.dispatchEvent( { type: 'resume', reason } );

		} );
		this.engine.addEventListener( 'ready', () => this._updateButton() );
		this.engine.addEventListener( 'devicelost', ( { error } ) => {

			this._deviceLost = true;
			this._updateButton();
			if ( this._current ) this._abortPresentation( this._current.session, error, 'device-lost' );
			else this._reportError( error, 'device-lost' );

		} );

		this._inputListeners = {
			inputsourceschange: ( event ) => this._onInputSourcesChange( event ),
			selectstart: ( event ) => this._beginSelect( event ),
			select: ( event ) => this._completeAction( 'select', 'selecting', event ),
			selectend: ( event ) => this._endAction( 'selecting', event ),
			squeezestart: ( event ) => this._beginSqueeze( event ),
			squeeze: ( event ) => this._completeAction( 'squeeze', 'squeezing', event ),
			squeezeend: ( event ) => this._endAction( 'squeezing', event )
		};

		// Manettes créées tout de suite : les systèmes peuvent les utiliser dès le départ.
		this._setupControllers();

		if ( this.button ) {

			this.button.disabled = true;
			this.button.textContent = 'Vérification de la VR…';
			this.button.addEventListener( 'click', () => this.toggle() );

		}

	}

	/**
	 * Vérifie le support WebXR et met à jour le bouton.
	 * Ne bloque jamais plus de `timeout` ms (certains navigateurs ne répondent pas).
	 * @param {number} [timeout=3000] - Délai maximal d'attente (ms).
	 * @returns {Promise<boolean>} Vrai si la VR est disponible.
	 */
	async init( timeout = 3000 ) {

		const checkId = ++ this._supportCheck;
		const xr = this._runtime?.system ?? navigator.xr;
		this._immersiveVRSupported = null;
		if ( ! xr ) {

			this._supportStatus = 'unavailable';
			console.info( '[XR] immersive-vr non disponible : WebXR absent (navigateur non compatible ou page non sécurisée, utilisez localhost ou HTTPS)' );
			this._setSupported( false );
			return false;

		}
		this._supportStatus = 'checking';

		// Un casque (ou l'émulateur) peut apparaître après le chargement : on revérifie.
		if ( ! this._listeningDevices ) {

			this._listeningDevices = true;
			xr.addEventListener( 'devicechange', () => {

				if ( this._state === 'idle' ) void this.init( timeout );

			} );

		}

		let reason = 'aucun casque détecté (cliquez sur l\'icône Immersive Web Emulator dans la barre d\'outils pour l\'activer sur ce site)';
		let result = null;
		let supportStatus = 'resolved';
		let timer;

		try {

			const check = xr.isSessionSupported( 'immersive-vr' );
			const deadline = new Promise( ( resolve ) => { timer = setTimeout( () => resolve( null ), timeout ); } );
			result = await Promise.race( [ check, deadline ] );

			if ( result === null ) {

				supportStatus = 'timeout';
				reason = `pas de réponse du navigateur en ${timeout} ms`;

			}

		} catch ( error ) {

			supportStatus = 'error';
			reason = `erreur lors de la vérification (${error.message})`;

		} finally {

			clearTimeout( timer );

		}

		if ( checkId !== this._supportCheck ) return this.supported;
		this._immersiveVRSupported = typeof result === 'boolean' ? result : null;
		this._supportStatus = supportStatus;
		const supported = result === true;
		this._setSupported( supported );

		if ( supported ) console.info( '[XR] immersive-vr disponible' );
		else console.info( `[XR] immersive-vr non disponible : ${reason}` );

		return supported;

	}

	/** État de l'entrée, de la présentation et de la sortie XR. */
	get state() {

		return this._state;

	}

	/** Vrai si une session est en cours. @type {boolean} */
	get isPresenting() {

		return this._state === 'presenting';

	}

	enableDiagnostics( classifyRuntime = () => null ) {

		this._diagnosticsRuntime = classifyRuntime;
		const stop = this.presenter.enableDiagnostics();
		return () => {

			this._diagnosticsRuntime = null;
			this._lastDiagnosticSession = null;
			stop();

		};

	}

	getDiagnostics() {

		return { ...this._readDiagnosticState(), lastSession: this._lastDiagnosticSession };

	}

	/** Publie les interactions abouties par Interaction, séparément des événements natifs. */
	recordHandInteraction( { handedness }, action, reason ) {

		this._handInteractions.push( { handedness, type: action, ...( reason ? { reason } : {} ) } );
		if ( this._handInteractions.length > 20 ) this._handInteractions.shift();
		this.dispatchEvent( { type: 'handinteraction', handedness, action, reason } );

	}

	/** @private */
	_readDiagnosticState() {

		const xrSystem = this._runtime?.system ?? globalThis.navigator?.xr;
		const current = this._current;
		const session = current?.session;
		const hands = this.handTracking.getDiagnostics();
		const grantedFeatures = session?.enabledFeatures ? Array.from( session.enabledFeatures ) : null;
		const controllers = session?.inputSources ? Array.from( session.inputSources, ( source ) => {

			const controller = this._controllerFor( source );
			const hand = source.hand && hands.find( ( state ) => state.handedness === source.handedness );
			return {
				type: source.hand ? 'hand' : ( source.gamepad ? 'gamepad' : null ),
				targetRayMode: source.targetRayMode,
				handedness: source.handedness,
				profiles: source.profiles ? Array.from( source.profiles ) : null,
				gamepadMapping: source.gamepad?.mapping ?? null,
				tracked: hand ? hand.tracked : controller && this.presenter.acceptsInput ? controller.visible : null
			};

		} ) : null;
		return {
			xrAvailable: Boolean( xrSystem ),
			immersiveVRSupported: this._immersiveVRSupported,
			supportStatus: this._supportStatus,
			runtime: this._diagnosticsRuntime?.( current?.xrSystem ?? xrSystem, session ) ?? null,
			state: this.state,
			visibilityState: session?.visibilityState ?? null,
			requestedFeatures: this._requestedSession ? { required: this._init.requiredFeatures, optional: this._init.optionalFeatures } : null,
			grantedFeatures,
			connectedCount: controllers?.length ?? null,
			controllers,
			handTracking: {
				available: hands.length > 0 ? true : grantedFeatures?.includes( 'hand-tracking' ) ?? null,
				hands,
				interactions: this._handInteractions.slice()
			},
			presentation: this.presenter.getDiagnostics()
		};

	}

	/** @private */
	_captureDiagnosticSession( current ) {

		if ( ! this._diagnosticsRuntime || current.diagnosticSnapshot ) return;
		try {

			current.diagnosticSnapshot = this._readDiagnosticState();

		} catch {

			// Un accesseur XR indisponible à la fermeture ne doit pas bloquer le retour au bureau.

		}

	}

	/** Session en cours, ou null. @type {?XRSession} */
	get session() {

		return this._current?.session ?? null;

	}

	/** Fonctionnalités accordées à la session en cours (session.enabledFeatures). @type {string[]} */
	get enabledFeatures() {

		const session = this.session;
		return session?.enabledFeatures ? Array.from( session.enabledFeatures ) : [];

	}

	/**
	 * Annonce sur l'EventBus les fonctionnalités accordées et refusées (chaque système applique son repli).
	 * @private
	 */
	_announceFeatures( session, mode, init ) {

		const enabled = session.enabledFeatures ? Array.from( session.enabledFeatures ) : [];
		eventBus.emit( EVENTS.XR_SESSION_STARTED, { mode, enabledFeatures: enabled } );
		for ( const feature of init.optionalFeatures ?? [] ) {

			const granted = enabled.includes( feature );
			eventBus.emit( granted ? EVENTS.XR_FEATURE_ENABLED : EVENTS.XR_FEATURE_UNAVAILABLE, { feature, mode } );
			console.info( `[XR] ${feature} : ${granted ? 'activé' : 'indisponible (repli)'}` );

		}

	}

	/** Entre en VR, ou en sort si une session est déjà ouverte. */
	toggle() {

		return this.isPresenting ? this.exit() : this.enter();

	}

	/**
	 * Démarre une session immersive en espace 'local-floor' : VR par défaut, AR pour xr/ARExperience.mjs.
	 * @param {'immersive-vr'|'immersive-ar'} [mode]
	 * @param {XRSessionInit} [init]
	 * @returns {Promise<boolean>} Vrai si la session a démarré.
	 */
	async enter( mode = 'immersive-vr', init = SESSION_INIT ) {

		if ( this._state !== 'idle' || ( mode === 'immersive-vr' && ! this.supported ) || ! this.engine.isReady || this._deviceLost ) return false;
		/** Mode et options de la session demandée. */
		this.mode = mode;
		this._init = init;
		this._setState( 'requesting' );

		const xrSystem = this._runtime?.system ?? navigator.xr;
		this._requestedSession = true;
		let session;
		try {

			// Appel direct depuis le clic, pendant l'activation utilisateur.
			session = await xrSystem.requestSession( mode, init );

		} catch ( error ) {

			this._setState( 'idle' );
			this._reportError( error, 'request' );
			return false;

		}

		const current = { session, xrSystem, started: false, failed: false };
		current.ended = new Promise( ( resolve ) => { current.resolveEnd = resolve; } );
		current.onEnd = () => {

			if ( this._current !== current ) return;
			const interrupted = this._state === 'initializing';
			this._finishSession( current );
			if ( interrupted ) this._reportError( new Error( 'Session XR terminée pendant son initialisation.' ), 'interrupted' );

		};

		this._current = current;
		this._setState( 'initializing' );
		session.addEventListener( 'end', current.onEnd );
		this.engine.pauseDesktopLoop( true );

		if ( this._deviceLost ) {

			await this._closeSession( current );
			return false;

		}

		try {

			const started = await Promise.race( [ this.presenter.start( session, { alpha: mode === 'immersive-ar' } ), current.ended ] );
			if ( this._current !== current ) return false;
			if ( ! started ) throw new Error( 'La présentation XR a été interrompue.' );

			for ( const [ type, handler ] of Object.entries( this._inputListeners ) ) session.addEventListener( type, handler );
			this._onInputSourcesChange( { added: session.inputSources, removed: [] } );

		} catch ( error ) {

			if ( this._current !== current ) return false;
			this._captureDiagnosticSession( current );
			this.presenter.stop( session );
			await this._closeSession( current );
			this._reportError( error, error?.stage ?? 'presentation' );
			return false;

		}

		current.started = true;
		this.engine.xrActive = true;
		this._setState( 'presenting' );
		this._announceFeatures( session, mode, init );
		this.dispatchEvent( { type: 'sessionstart', mode } );
		return true;

	}

	/** Termine la session VR en cours. */
	async exit() {

		if ( ! this.isPresenting ) return false;
		return this._closeSession( this._current );

	}

	/** @private */
	_abortPresentation( session, error, stage ) {

		const current = this._current;
		if ( current?.session !== session ) return;
		current.failed = true;
		this._captureDiagnosticSession( current );
		for ( const controller of this.controllers ) this._invalidateController( controller, stage );
		this.handTracking.interrupt( stage );
		this.dispatchEvent( { type: 'interrupt', reason: stage } );
		this.presenter.stop( session );
		if ( this._state !== 'closing' ) void this._closeSession( current );
		this._reportError( error, stage );

	}

	/** @private */
	async _closeSession( current ) {

		this._captureDiagnosticSession( current );
		this._setState( 'closing' );
		for ( const controller of this.controllers ) this._invalidateController( controller, 'closing' );
		this.handTracking.interrupt( 'closing' );
		try {

			await Promise.race( [ current.session.end(), current.ended ] );

		} catch ( error ) {

			if ( this._current !== current ) return true;
			if ( current.started && ! current.failed ) {

				current.diagnosticSnapshot = null;
				this._setState( 'presenting' );

			}
			else this._finishSession( current );
			this._reportError( error, 'closing' );
			return false;

		}

		this._finishSession( current );
		return true;

	}

	/** @private */
	_finishSession( current ) {

		if ( this._current !== current ) return;
		this._captureDiagnosticSession( current );
		this.handTracking.clear( 'sessionend' );
		if ( current.diagnosticSnapshot ) {

			current.diagnosticSnapshot.handTracking.interactions = this._handInteractions.slice();
			this._lastDiagnosticSession = current.diagnosticSnapshot;

		}
		this._handInteractions.length = 0;
		this._current = null;
		current.resolveEnd();

		const { session } = current;
		session.removeEventListener( 'end', current.onEnd );
		for ( const [ type, handler ] of Object.entries( this._inputListeners ) ) session.removeEventListener( type, handler );
		this.presenter.stop( session );

		this._sources.clear();
		for ( const controller of this.controllers ) this._disconnect( controller, 'sessionend' );

		// En sortie de VR, la caméra reprend la pose du mode bureau et la boucle de la fenêtre repart.
		this.engine.xrActive = false;
		if ( current.started ) this.engine.resetCameraPose();
		this.engine.pauseDesktopLoop( false );

		this._setState( 'idle' );
		const mode = this.mode;
		if ( current.started ) {

			eventBus.emit( EVENTS.XR_SESSION_ENDED, { mode } );
			this.dispatchEvent( { type: 'sessionend', mode } );

		}

	}

	/** @private */
	_setState( state ) {

		this._state = state;
		this._updateButton();

	}

	/** @private */
	_setSupported( supported ) {

		this.supported = supported;
		this._updateButton();
		this.dispatchEvent( { type: 'supportchange', supported } );

	}

	/** @private */
	_reportError( error, stage ) {

		console.error( `[XR] Erreur (${stage}) :`, error );
		this.dispatchEvent( { type: 'error', error, stage } );

	}

	/**
	 * Mains et manettes ajoutées ou retirées (API WebXR : session.inputSources).
	 * La manette gauche prend l'index 0, la droite l'index 1.
	 * @private
	 */
	_onInputSourcesChange( { added, removed } ) {

		for ( const source of removed ) {

			this._sources.delete( source );
			const controller = this._controllerFor( source );
			if ( controller ) this._disconnect( controller, 'disconnected' );

		}

		for ( const source of added ) {

			if ( source.hand || ( source.targetRayMode === 'tracked-pointer' && source.targetRaySpace ) ) this._sources.add( source );

		}
		this.handTracking.setSources( this._sources );

		const available = [ ...this._sources ].filter( ( source ) => ! source.hand && ! this._controllerFor( source ) );
		// Donner leur emplacement habituel aux deux mains avant de remplir les places restantes.
		for ( const [ index, hand ] of [ 'left', 'right' ].entries() ) {

			if ( this.controllers[ index ].userData.connected ) continue;
			const preferred = available.findIndex( ( source ) => source.handedness === hand );
			if ( preferred >= 0 ) this._connect( this.controllers[ index ], available.splice( preferred, 1 )[ 0 ] );

		}
		for ( const controller of this.controllers ) {

			if ( ! controller.userData.connected && available.length ) this._connect( controller, available.shift() );

		}

	}

	/** @private */
	_controllerFor( source ) {

		// Le runtime peut aussi émettre select/squeeze pour une main. Le pincement
		// articulaire est le seul chemin de cette source vers Interaction.
		if ( source && ! source.hand ) return this.controllers.find( ( controller ) => controller.userData.inputSource === source );

	}

	/** @private */
	_connect( controller, source ) {

		controller.userData.connected = true;
		controller.userData.inputSource = source;
		if ( ! source.gamepad ) return;

		const grip = this.grips[ controller.userData.index ];
		// Les chargements asynchrones du profil d'une ancienne connexion restent sur son groupe détaché.
		const modelGroup = new THREE.Group();
		grip.userData.modelGroup = modelGroup;
		grip.userData.controllerModel = this._modelFactory.createControllerModel( modelGroup );
		modelGroup.add( grip.userData.controllerModel );
		grip.add( modelGroup );
		modelGroup.dispatchEvent( { type: 'connected', data: source } );

	}

	/** @private */
	_disconnect( controller, reason ) {

		if ( ! controller.userData.connected ) return;
		this._invalidateController( controller, reason, reason === 'disconnected' );
		controller.userData.connected = false;
		controller.userData.inputSource = null;

		const grip = this.grips[ controller.userData.index ];
		const modelGroup = grip.userData.modelGroup;
		if ( modelGroup ) {

			modelGroup.dispatchEvent( { type: 'disconnected' } );
			grip.remove( modelGroup );
			grip.userData.modelGroup = null;
			grip.userData.controllerModel = null;

		}

	}

	/** @private */
	_invalidateController( controller, reason, force = false ) {

		const grip = this.grips[ controller.userData.index ];
		const { line, selecting, squeezing } = controller.userData;
		if ( ! force && ! controller.visible && ! grip.visible && ! selecting && ! squeezing ) return;
		controller.visible = false;
		line.visible = false;
		grip.visible = false;
		controller.userData.selecting = false;
		controller.userData.squeezing = false;
		controller.matrix.identity();
		grip.matrix.identity();
		controller.updateMatrixWorld( true );
		grip.updateMatrixWorld( true );
		this.dispatchEvent( { type: 'inputlost', controller, reason } );

	}

	/**
	 * Place les manettes à chaque image avec frame.getPose() (API WebXR).
	 * @private
	 * @param {XRFrame} frame
	 * @param {XRReferenceSpace} referenceSpace
	 */
	_updateControllers( frame, referenceSpace ) {

		if ( ! this.isPresenting ) return;
		for ( const controller of this.controllers ) {

			const source = controller.userData.inputSource;
			const grip = this.grips[ controller.userData.index ];
			if ( ! source ) continue;

			const rayPose = frame.getPose( source.targetRaySpace, referenceSpace );
			if ( ! rayPose ) {

				this._invalidateController( controller, 'tracking' );
				continue;

			}

			const gripPose = source.gripSpace ? frame.getPose( source.gripSpace, referenceSpace ) : null;
			if ( grip.visible && ! gripPose ) this._invalidateController( controller, 'tracking' );

			controller.visible = true;
			controller.userData.line.visible = true;
			controller.matrix.fromArray( rayPose.transform.matrix );
			controller.updateMatrixWorld( true );
			grip.visible = Boolean( gripPose );
			if ( gripPose ) {

				grip.matrix.fromArray( gripPose.transform.matrix );
				grip.updateMatrixWorld( true );

			}

		}

	}

	/**
	 * Fait vibrer une manette (retour haptique), si le matériel le permet.
	 * @param {THREE.Group} controller - Une des deux manettes (this.controllers).
	 * @param {number} [intensity=0.5] - Force, de 0 à 1.
	 * @param {number} [duration=40] - Durée en millisecondes.
	 */
	pulse( controller, intensity = 0.5, duration = 40 ) {

		const gamepad = controller && controller.userData.inputSource && controller.userData.inputSource.gamepad;
		if ( ! gamepad ) return;

		const actuator = gamepad.hapticActuators && gamepad.hapticActuators[ 0 ];
		if ( actuator && actuator.pulse ) {

			actuator.pulse( intensity, duration ).catch( () => {} );

		} else if ( gamepad.vibrationActuator && gamepad.vibrationActuator.playEffect ) {

			gamepad.vibrationActuator.playEffect( 'dual-rumble', { duration, strongMagnitude: intensity, weakMagnitude: intensity } ).catch( () => {} );

		}

	}

	/**
	 * Position du joystick d'une manette (mapping « xr-standard » : axes 2 et 3).
	 * @param {THREE.Group} controller
	 * @returns {{ x: number, y: number }} Entre -1 et 1 ; { 0, 0 } sans joystick.
	 */
	getThumbstick( controller ) {

		const source = controller?.userData.inputSource;
		const gamepad = source?.gamepad;
		if ( ! controller?.visible || ! gamepad?.axes || ! this.presenter.acceptsInput ) return { x: 0, y: 0 };

		let indices = { xAxis: 2, yAxis: 3 };
		if ( gamepad.mapping !== 'xr-standard' ) {

			const model = this.grips[ controller.userData.index ].userData.controllerModel;
			const motion = model?.motionController;
			if ( motion?.xrInputSource !== source ) return { x: 0, y: 0 };
			const stick = Object.values( motion.components ).find( ( component ) => component.type === 'thumbstick' );
			indices = stick?.gamepadIndices;

		}

		const x = gamepad.axes[ indices?.xAxis ];
		const y = gamepad.axes[ indices?.yAxis ];
		return { x: Number.isFinite( x ) ? x : 0, y: Number.isFinite( y ) ? y : 0 };

	}

	/** @private */
	_eventController( { frame, inputSource } ) {

		if ( ! this.isPresenting || ! this.presenter.acceptsInput || frame?.session !== this._current?.session ) return;
		return this._controllerFor( inputSource );

	}

	/** Lit la pose dans le callback natif avant l'expiration du XRFrame de l'événement. @private */
	_eventRay( controller, frame, requireGrip = false ) {

		try {

			const { targetRaySpace, gripSpace } = controller.userData.inputSource;
			const referenceSpace = this.presenter.referenceSpace;
			// Le bouton peut être relâché avant que la boucle ait signalé la perte du grip.
			if ( requireGrip && gripSpace && ! frame.getPose( gripSpace, referenceSpace ) ) return;
			return frame.getPose( targetRaySpace, referenceSpace )?.transform.matrix;

		} catch ( error ) {

			if ( error.name !== 'InvalidStateError' ) throw error;

		}

	}

	/** @private */
	_beginSelect( event ) {

		const controller = this._eventController( event );
		if ( controller ) controller.userData.selecting = true;

	}

	/** @private */
	_beginSqueeze( event ) {

		const controller = this._eventController( event );
		if ( ! controller || controller.userData.squeezing ) return;
		const rayMatrix = this._eventRay( controller, event.frame, true );
		if ( ! rayMatrix ) {

			this._invalidateController( controller, 'tracking' );
			return;

		}
		controller.userData.squeezing = true;
		this.dispatchEvent( { type: 'squeezestart', controller, rayMatrix } );

	}

	/** Le navigateur émet select ou squeeze uniquement pour une action terminée. @private */
	_completeAction( type, flag, event ) {

		const controller = this._eventController( event );
		if ( ! controller?.userData[ flag ] ) return;
		const rayMatrix = this._eventRay( controller, event.frame, type === 'squeeze' );
		if ( ! rayMatrix ) {

			this._invalidateController( controller, 'tracking' );
			return;

		}
		controller.userData[ flag ] = false;
		this.dispatchEvent( { type, controller, rayMatrix } );

	}

	/** Un squeezeend sans squeeze préalable indique une annulation. @private */
	_endAction( flag, { inputSource } ) {

		const controller = this._controllerFor( inputSource );
		if ( ! controller?.userData[ flag ] ) return;
		controller.userData[ flag ] = false;
		if ( flag === 'squeezing' ) this.dispatchEvent( { type: 'squeezeend', controller, reason: 'cancelled' } );

	}

	/** Met à jour le texte et l'état du bouton. @private */
	_updateButton() {

		if ( ! this.button ) return;

		const transitionLabel = TRANSITION_LABELS[ this._state ];
		this.button.disabled = Boolean( transitionLabel ) || ( ! this.isPresenting && ( ! this.supported || ! this.engine.isReady || this._deviceLost ) );

		if ( transitionLabel ) this.button.textContent = transitionLabel;
		else if ( this.isPresenting ) this.button.textContent = 'Quitter la VR';
		else if ( this._deviceLost ) this.button.textContent = 'Affichage indisponible';
		else if ( ! this.supported ) this.button.textContent = 'VR non disponible';
		else if ( ! this.engine.isReady ) this.button.textContent = 'Chargement de la scène…';
		else this.button.textContent = 'Entrer en VR';

	}

	/**
	 * Crée les deux manettes : un groupe pour le rayon, un groupe pour la main (modèle 3D).
	 * Leur position est écrite à chaque image par _updateControllers().
	 * @private
	 */
	_setupControllers() {

		const player = this.engine.player;

		for ( let i = 0; i < 2; i ++ ) {

			// Manette « target ray » : origine et direction du rayon.
			const controller = new THREE.Group();
			controller.name = `controller-${i}`;
			controller.matrixAutoUpdate = false;
			controller.visible = false;
			controller.userData.index = i;
			controller.userData.connected = false;
			controller.userData.inputSource = null;
			controller.userData.selecting = false;
			controller.userData.squeezing = false;
			controller.userData.line = this._createRayLine();
			controller.add( controller.userData.line );
			player.add( controller );
			this.controllers.push( controller );

			// Manette « grip » : position de la main, avec le modèle 3D officiel.
			const grip = new THREE.Group();
			grip.name = `grip-${i}`;
			grip.matrixAutoUpdate = false;
			grip.visible = false;
			player.add( grip );
			this.grips.push( grip );

		}

	}

	/**
	 * Crée le rayon visible d'une manette (ligne de 1 m mise à l'échelle sur Z).
	 * @private
	 * @returns {THREE.Line}
	 */
	_createRayLine() {

		const geometry = new THREE.BufferGeometry().setFromPoints( [
			new THREE.Vector3( 0, 0, 0 ),
			new THREE.Vector3( 0, 0, - 1 )
		] );

		const material = new THREE.LineBasicMaterial( { color: 0x7fe8ff, transparent: true, opacity: 0.8 } );
		const line = new THREE.Line( geometry, material );
		line.name = 'ray';
		line.scale.z = RAY_LENGTH;
		line.visible = false;
		return line;

	}

}
