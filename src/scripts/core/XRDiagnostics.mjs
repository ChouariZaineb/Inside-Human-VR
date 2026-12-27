/**
 * Observateur WebXR facultatif. Il lit les mesures du gestionnaire et du
 * présentateur, sans demander de session ni ajouter de travail par image au DOM.
 */
const REFRESH_MS = 750;
const HISTORY_LIMIT = 20;
const UNAVAILABLE = 'non disponible';

const RUNTIMES = [ 'native', 'iwer' ];
const BACKENDS = [ 'WebGPU', 'WebGL' ];
const STATES = [ 'idle', 'requesting', 'initializing', 'presenting', 'closing' ];
const SUPPORT_STATES = [ 'not-checked', 'checking', 'resolved', 'timeout', 'error', 'unavailable' ];
const VISIBILITY_STATES = [ 'visible', 'visible-blurred', 'hidden' ];
const LAYERS = [ 'XRWebGLLayer' ];
const REFERENCE_SPACES = [ 'viewer', 'local', 'local-floor', 'bounded-floor', 'unbounded' ];
const EYES = [ 'left', 'right', 'none' ];
const RAY_MODES = [ 'gaze', 'tracked-pointer', 'screen', 'transient-pointer' ];
const HANDEDNESSES = [ 'left', 'right', 'none' ];
const HANDS = [ 'left', 'right' ];
const HAND_INTERACTIONS = [ 'select', 'grab', 'release', 'cancel' ];
const HAND_JOINT_COUNT = 25;
const INPUT_TYPES = [ 'gamepad', 'hand' ];
const GAMEPAD_MAPPINGS = [ '', 'standard', 'xr-standard' ];
const EVENT_TYPES = [ 'error', 'interrupt', 'resume' ];
const STAGES = [ 'request', 'reference-space', 'presentation', 'interrupted', 'frame', 'context-lost', 'device-lost', 'closing' ];
const REASONS = [ 'visibility', 'tracking', 'reference-space', 'context-lost', 'device-lost', 'frame' ];
const HAND_CANCEL_REASONS = [ ...REASONS, 'closing', 'sessionend', 'disconnected', 'selectable-removed' ];
const STARTUP_ERRORS = [ 'device-lost', 'renderer-init' ];
const ERROR_NAMES = [
	'AbortError', 'Error', 'InvalidStateError', 'NetworkError', 'NotAllowedError',
	'NotFoundError', 'NotReadableError', 'NotSupportedError', 'OperationError',
	'RangeError', 'SecurityError', 'TimeoutError', 'TypeError', 'UnknownError',
];

function enumerated( value, allowed ) {
	return allowed.includes( value ) ? value : null;
}

function boolean( value ) {
	return typeof value === 'boolean' ? value : null;
}

function coordinate( value ) {
	return Number.isFinite( value ) ? value : null;
}

function measure( value ) {
	return Number.isFinite( value ) && value >= 0 ? value : null;
}

function count( value ) {
	return Number.isSafeInteger( value ) && value >= 0 ? value : null;
}

function list( values, read ) {
	return Array.isArray( values ) ? Array.from( values, ( value ) => read( value ?? {} ) ) : null;
}

// Les noms de fonctionnalités et profils publics sont des jetons techniques.
function tokens( values ) {
	if ( ! Array.isArray( values ) ) return null;
	return values.filter( ( value ) => (
		typeof value === 'string' && value.length <= 64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test( value )
	) );
}

function readPresentation( value ) {
	if ( ! value ) return null;
	return {
		layer: enumerated( value.layer, LAYERS ),
		referenceSpace: enumerated( value.referenceSpace, REFERENCE_SPACES ),
		referenceSpaceOffset: boolean( value.referenceSpaceOffset ),
		activeViewCount: count( value.activeViewCount ),
		views: list( value.views, ( view ) => ( {
			eye: enumerated( view.eye, EYES ),
			x: coordinate( view.x ),
			y: coordinate( view.y ),
			width: measure( view.width ),
			height: measure( view.height ),
			drawable: boolean( view.drawable ),
		} ) ),
		firstFrameSubmitted: boolean( value.firstFrameSubmitted ),
		headTracked: boolean( value.headTracked ),
		submittedFrames: count( value.submittedFrames ),
		callbackRateHz: measure( value.callbackRateHz ),
		cpuTransferMs: measure( value.cpuTransferMs ),
	};
}

function readHandTracking( value ) {
	if ( ! value ) return null;
	return {
		available: boolean( value.available ),
		hands: Array.isArray( value.hands ) ? HANDS.flatMap( ( handedness ) => {
			const hand = value.hands.find( ( hand ) => hand?.handedness === handedness );
			if ( ! hand ) return [];
			const joints = count( hand.jointCount );
			return [ {
				handedness,
				tracked: boolean( hand.tracked ),
				jointCount: joints <= HAND_JOINT_COUNT ? joints : null,
				pinchDistance: measure( hand.pinchDistance ),
				pinching: boolean( hand.pinching ),
			} ];
		} ) : null,
		interactions: Array.isArray( value.interactions ) ? value.interactions
			.filter( ( action ) => HANDS.includes( action?.handedness ) && HAND_INTERACTIONS.includes( action.type ) )
			.slice( -HISTORY_LIMIT )
			.map( ( { handedness, type, reason } ) => type === 'cancel'
				? { handedness, type, reason: enumerated( reason, HAND_CANCEL_REASONS ) }
				: { handedness, type }
			) : null,
	};
}

function readSession( manager, presentation ) {
	return {
		state: enumerated( manager.state, STATES ),
		runtime: enumerated( manager.runtime, RUNTIMES ),
		visibilityState: enumerated( manager.visibilityState, VISIBILITY_STATES ),
		requestedFeatures: manager.requestedFeatures ? {
			required: tokens( manager.requestedFeatures.required ),
			optional: tokens( manager.requestedFeatures.optional ),
		} : null,
		grantedFeatures: tokens( manager.grantedFeatures ),
		connectedCount: count( manager.connectedCount ),
		controllers: list( manager.controllers, ( source ) => ( {
			type: enumerated( source.type, INPUT_TYPES ),
			targetRayMode: enumerated( source.targetRayMode, RAY_MODES ),
			handedness: enumerated( source.handedness, HANDEDNESSES ),
			profiles: tokens( source.profiles ),
			tracked: boolean( source.tracked ),
			gamepadMapping: enumerated( source.gamepadMapping, GAMEPAD_MAPPINGS ),
		} ) ),
		presentation: readPresentation( presentation ),
		handTracking: readHandTracking( manager.handTracking ),
	};
}

function readEvents( value ) {
	if ( ! Array.isArray( value ) ) return null;
	return value.slice( - HISTORY_LIMIT )
		.filter( ( event ) => EVENT_TYPES.includes( event?.type ) )
		.map( ( event ) => ( {
			type: event.type,
			stage: enumerated( event.stage, STAGES ),
			reason: enumerated( event.reason, REASONS ),
			name: enumerated( event.name, ERROR_NAMES ),
		} ) );
}

/** Construit le schéma du rapport sans copier les objets XR ni les erreurs brutes. */
export function createXRDiagnosticReport( {
	manager = {}, presentation = manager.presentation, backend, runtime = manager.runtime, startupError,
} = {} ) {
	return {
		schemaVersion: 1,
		xrAvailable: boolean( manager.xrAvailable ),
		immersiveVRSupported: boolean( manager.immersiveVRSupported ),
		supportStatus: enumerated( manager.supportStatus, SUPPORT_STATES ),
		backend: enumerated( backend, BACKENDS ),
		...readSession( manager, presentation ),
		runtime: enumerated( runtime, RUNTIMES ),
		events: readEvents( manager.events ),
		startupError: enumerated( startupError, STARTUP_ERRORS ),
		lastSession: manager.lastSession ? readSession( manager.lastSession, manager.lastSession.presentation ) : null,
	};
}

function nativeFunction( value ) {
	return typeof value === 'function' && /\{\s*\[native code\]\s*\}$/.test( Function.prototype.toString.call( value ) );
}

/** Attribue le runtime aux liaisons observables du navigateur et d'IWER. */
export function detectXRRuntime( xrSystem, session, scope = globalThis ) {
	const iwer = scope.IWER;
	if ( typeof iwer?.XRSession === 'function' && session instanceof iwer.XRSession ) return 'iwer';
	if ( typeof iwer?.XRSystem === 'function' && xrSystem instanceof iwer.XRSystem ) {
		return ! session || typeof iwer.XRSession !== 'function' ? 'iwer' : null;
	}
	const nativeGetter = scope.Navigator && Object.getOwnPropertyDescriptor( scope.Navigator.prototype, 'xr' )?.get;
	const systemRequest = scope.XRSystem?.prototype?.requestSession;
	const sessionEnd = scope.XRSession?.prototype?.end;
	if (
		xrSystem && scope.navigator && ! Object.hasOwn( scope.navigator, 'xr' ) &&
		nativeFunction( nativeGetter ) && xrSystem === scope.navigator.xr &&
		nativeFunction( systemRequest ) && xrSystem.requestSession === systemRequest &&
		( ! session || ( nativeFunction( sessionEnd ) && session.end === sessionEnd ) )
	) return 'native';
	return null;
}

function detectBackend( engine ) {
	const backend = engine?.renderer?.backend;
	if ( backend?.isWebGPUBackend === true ) return 'WebGPU';
	if ( backend?.isWebGLBackend === true ) return 'WebGL';
	return null;
}

const WAYS_TO_SHOW = {
	runtime: { native: 'Natif (navigateur)', iwer: 'IWER (simulation)' },
	state: { idle: 'En attente', requesting: 'Demande en cours', initializing: 'Initialisation', presenting: 'Présentation', closing: 'Fermeture' },
	support: { 'not-checked': 'en attente de vérification', checking: 'vérification en cours', timeout: 'délai dépassé', error: 'échec de la vérification' },
	eyes: { left: 'gauche', right: 'droit', none: 'monoscopique' },
	hands: { left: 'gauche', right: 'droite' },
	handInteraction: { select: 'Sélection', grab: 'Saisie', release: 'Relâchement', cancel: 'Annulation' },
	event: { error: 'Erreur', interrupt: 'Interruption', resume: 'Reprise' },
	stage: {
		request: 'demande de session', 'reference-space': 'espace de référence', presentation: 'initialisation de la présentation',
		interrupted: 'interruption', frame: 'rendu XR', 'context-lost': 'perte du contexte WebGL',
		'device-lost': 'perte du périphérique WebGPU', closing: 'fermeture de la session',
	},
	reason: {
		visibility: 'visibilité de la session', tracking: 'suivi indisponible', 'reference-space': 'recentrage',
		'context-lost': 'perte du contexte WebGL', 'device-lost': 'perte du périphérique WebGPU', frame: 'rendu XR',
		closing: 'fermeture de session', sessionend: 'fin de session', disconnected: 'source retirée',
		'selectable-removed': 'objet retiré de la scène',
	},
	startup: { 'device-lost': 'Périphérique WebGPU perdu au démarrage', 'renderer-init': 'Échec de l’initialisation du moteur de rendu' },
};

function display( value ) {
	if ( typeof value === 'boolean' ) return value ? 'oui' : 'non';
	if ( Array.isArray( value ) ) return value.length ? value.join( ', ' ) : 'aucun';
	return value ?? UNAVAILABLE;
}

function getRows( report, systemLabel ) {
	const showLast = report.state === 'idle' && report.lastSession;
	const session = showLast || report;
	const { presentation, requestedFeatures, handTracking } = session;
	const supportStatus = WAYS_TO_SHOW.support[ report.supportStatus ];
	const rows = [
		[ systemLabel, display( report.xrAvailable ) ],
		[ "isSessionSupported('immersive-vr')", supportStatus ? `${ UNAVAILABLE } (${ supportStatus })` : display( report.immersiveVRSupported ) ],
		[ 'État de la session', display( WAYS_TO_SHOW.state[ report.state ] ) ],
		[ 'Backend du rendu Three.js', display( report.backend ) ],
		[ 'Mesures affichées', showLast ? 'Dernière session (instantané)' : 'État courant' ],
		[ 'Origine de la session XR / du runtime', display( WAYS_TO_SHOW.runtime[ session.runtime ] ) ],
		[ 'Visibilité de la session', display( session.visibilityState ) ],
		[ 'Couche de présentation', display( presentation?.layer ) ],
		[ 'Espace de référence', display( presentation?.referenceSpace ) ],
		[ 'Décalage appliqué à l’espace de référence', display( presentation?.referenceSpaceOffset ) ],
		[ 'Fonctionnalités requises demandées', display( requestedFeatures?.required ) ],
		[ 'Fonctionnalités optionnelles demandées', display( requestedFeatures?.optional ) ],
		[ 'Fonctionnalités accordées', display( session.grantedFeatures ) ],
		[ 'Vues actives', display( presentation?.activeViewCount ) ],
		[ 'Viewports XR (origine en bas à gauche)', showViewports( presentation?.activeViewCount == null ? null : presentation.views ) ],
		[ 'Pose de la tête disponible', display( presentation?.headTracked ) ],
		[ 'Première image soumise au framebuffer XR', display( presentation?.firstFrameSubmitted ) ],
		[ 'Images soumises au framebuffer XR', display( presentation?.submittedFrames ) ],
		[ 'Cadence des callbacks XR (indépendante du compositeur)', formatMeasurement( presentation?.callbackRateHz, 'Hz' ) ],
		[ 'Durée CPU du dernier transfert (temps écoulé)', formatMeasurement( presentation?.cpuTransferMs, 'ms' ) ],
		[ 'Sources XRInputSource connectées', display( session.connectedCount ) ],
		[ 'Sources et suivi', showSources( session.controllers ) ],
		[ 'Fonctionnalité hand-tracking disponible', display( handTracking?.available ) ],
		[ 'Mains détectées', display( handTracking?.hands?.map( ( hand ) => WAYS_TO_SHOW.hands[ hand.handedness ] ) ?? null ) ],
		...HANDS.map( ( handedness ) => [
			`Main ${ WAYS_TO_SHOW.hands[ handedness ] }`,
			showHand( handTracking?.hands, handedness ),
		] ),
		[ 'Interactions déclenchées par les mains', showHandInteractions( handTracking?.interactions ) ],
		[ 'Erreurs et interruptions', showEvents( report.events, report.startupError ) ],
	];
	return rows;
}

function formatMeasurement( value, unit ) {
	return value == null ? UNAVAILABLE : `${ value.toFixed( 1 ) } ${ unit }`;
}

function showViewports( views ) {
	return display( views?.map( ( { eye, width, height, x, y, drawable } ) => {
		const name = display( WAYS_TO_SHOW.eyes[ eye ] );
		if ( [ width, height, x, y ].includes( null ) ) return `${ name } · ${ UNAVAILABLE }`;
		const dimensions = `${ name } · ${ width } × ${ height } px · x ${ x }, y ${ y }`;
		return drawable === false ? `${ dimensions } · inutilisable` : dimensions;
	} ) ?? null );
}

function showSources( controllers ) {
	return display( controllers?.map( ( { type, targetRayMode, handedness, profiles, tracked, gamepadMapping } ) => {
		const description = [
			display( type ), `rayon ${ display( targetRayMode ) }`, `main ${ display( handedness ) }`,
			`profils ${ display( profiles ) }`, `suivi ${ display( tracked ) }`,
		];
		if ( type === 'gamepad' ) description.push( `mapping ${ gamepadMapping === '' ? 'vide' : display( gamepadMapping ) }` );
		return description.join( ' · ' );
	} ) ?? null );
}

function showHand( hands, handedness ) {
	if ( ! hands ) return UNAVAILABLE;
	const hand = hands.find( ( hand ) => hand.handedness === handedness );
	if ( ! hand ) return 'non détectée';
	const { tracked, jointCount, pinchDistance, pinching } = hand;
	const joints = jointCount == null ? UNAVAILABLE : `${ jointCount }/${ HAND_JOINT_COUNT }`;
	const distance = pinchDistance == null ? UNAVAILABLE : formatMeasurement( pinchDistance * 100, 'cm' );
	return [
		`Suivi ${ display( tracked ) }`, `articulations ${ joints }`,
		`distance pouce–index ${ distance }`, `pincement ${ display( pinching ) }`,
	].join( ' · ' );
}

function showHandInteractions( interactions ) {
	return display( interactions?.map( ( { handedness, type, reason } ) => [
		WAYS_TO_SHOW.handInteraction[ type ], `main ${ WAYS_TO_SHOW.hands[ handedness ] }`, WAYS_TO_SHOW.reason[ reason ],
	].filter( Boolean ).join( ' · ' ) ) ?? null );
}

function showEvents( events, startupError ) {
	const messages = events?.map( ( { type, stage, reason, name } ) => (
		[ WAYS_TO_SHOW.event[ type ], WAYS_TO_SHOW.stage[ stage ], WAYS_TO_SHOW.reason[ reason ], name ]
			.filter( Boolean ).join( ' · ' )
	) ) ?? null;
	if ( startupError ) return display( [ WAYS_TO_SHOW.startup[ startupError ], ...( messages ?? [] ) ] );
	return display( messages );
}

function makeElement( document, name, content ) {
	const element = document.createElement( name );
	if ( content ) element.textContent = content;
	return element;
}

function download( report, document, browser ) {
	const blob = new browser.Blob( [ JSON.stringify( report, null, 2 ) ], { type: 'application/json' } );
	const url = browser.URL.createObjectURL( blob );
	const link = makeElement( document, 'a' );
	link.href = url;
	link.download = 'diagnostic-webxr.json';
	link.hidden = true;
	document.body.append( link );
	try {
		link.click();
	} finally {
		link.remove();
		browser.setTimeout( () => browser.URL.revokeObjectURL( url ), 1000 );
	}
}

/** Active la collecte locale et monte le panneau pour la durée de la page. */
export function mountXRDiagnostics( { xr, engine, container = globalThis.document.body, getStartupError, classifyRuntime, systemLabel = 'navigator.xr' } ) {
	const document = container.ownerDocument;
	const browser = document.defaultView;
	const events = [];
	const rememberEvent = ( { type, stage, reason, error } ) => {
		events.push( {
			type, stage: enumerated( stage, STAGES ), reason: enumerated( reason, REASONS ),
			name: enumerated( error?.name, ERROR_NAMES ),
		} );
		if ( events.length > HISTORY_LIMIT ) events.shift();
	};
	const disable = xr?.enableDiagnostics( classifyRuntime ?? ( ( system, session ) => detectXRRuntime( system, session, browser ) ) );
	for ( const type of EVENT_TYPES ) xr?.addEventListener( type, rememberEvent );
	const read = () => {
		return createXRDiagnosticReport( {
			manager: { ...xr?.getDiagnostics(), events },
			backend: detectBackend( engine ),
			startupError: getStartupError?.(),
		} );
	};

	const style = makeElement( document, 'link' );
	style.rel = 'stylesheet';
	style.href = new URL( '../../styles/xr-diagnostics.css', import.meta.url ).href;
	document.head.append( style );
	const panel = makeElement( document, 'details' );
	panel.id = 'xr-diagnostics';
	const title = makeElement( document, 'summary', 'Diagnostic WebXR' );
	const content = makeElement( document, 'div' );
	content.className = 'xr-diagnostics-content';
	const data = makeElement( document, 'dl' );
	const exportButton = makeElement( document, 'button', 'Exporter le rapport JSON' );
	exportButton.type = 'button';
	content.append( data, exportButton );
	panel.append( title, content );
	container.append( panel );

	const values = new Map();
	const refresh = () => {
		if ( ! panel.open || document.hidden ) return;
		for ( const [ label, value ] of getRows( read(), systemLabel ) ) {
			if ( ! values.has( label ) ) {
				const description = makeElement( document, 'dd' );
				values.set( label, description );
				data.append( makeElement( document, 'dt', label ), description );
			}
			const description = values.get( label );
			const next = String( value );
			if ( description.textContent !== next ) description.textContent = next;
		}
	};
	const exportReport = () => download( read(), document, browser );
	const interval = browser.setInterval( refresh, REFRESH_MS );
	panel.addEventListener( 'toggle', refresh );
	document.addEventListener( 'visibilitychange', refresh );
	exportButton.addEventListener( 'click', exportReport );
	refresh();

	return {
		read,
		exportReport,
		panel,
		dispose() {
			browser.clearInterval( interval );
			panel.removeEventListener( 'toggle', refresh );
			document.removeEventListener( 'visibilitychange', refresh );
			exportButton.removeEventListener( 'click', exportReport );
			for ( const type of EVENT_TYPES ) xr?.removeEventListener( type, rememberEvent );
			panel.remove();
			style.remove();
			disable?.();
		},
	};
}
