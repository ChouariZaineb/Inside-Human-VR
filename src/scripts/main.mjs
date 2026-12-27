/**
 * Point d'entrée de l'application Inside Human VR.
 *
 * Assemble le moteur et les systèmes, puis charge la scène de départ :
 *   Engine (rendu + boucle) → XRManager (VR) + DesktopControls (bureau)
 *   → Interaction (pointage) → Teleport (déplacement)
 *   → LevelManager : scène du corps humain (« home »), puis niveaux du cœur et des poumons.
 *
 * Adresse : ?test pour la scène de test du moteur, ?level=heart ou ?level=lungs pour ouvrir un niveau.
 */
import { Engine } from './core/Engine.mjs';
import { XRManager } from './core/XRManager.mjs';
import { DesktopControls } from './core/DesktopControls.mjs';
import { Interaction } from './systems/Interaction.mjs';
import { Teleport } from './systems/Teleport.mjs';
import { Manipulation } from './systems/Manipulation.mjs';
import { UIPanel } from './systems/UIPanel.mjs';
import { createTestScene } from './debug/TestScene.mjs';
import { createBodyScene } from './scenes/BodyScene.mjs';
import { LevelManager } from './core/LevelManager.mjs';
import { HeartLevel } from './levels/HeartLevel.mjs';
import { LungsLevel } from './levels/LungsLevel.mjs';
import { BrainLevel } from './levels/BrainLevel.mjs';
import { gameState } from './data/GameState.mjs';
import { eventBus, EVENTS } from './systems/EventBus.mjs';
import { restoreProgress, bindProgressAutoSave } from './data/Storage.mjs';
import { Voice } from './core/Voice.mjs';
import { Effects } from './systems/Effects.mjs';
import { loadLevelContent } from './levels/BaseLevel.mjs';
import { XR_FEATURES, apiPresent, detectModes } from './xr/XRCapabilities.mjs';
import { createLegendPanel } from './ui/legend.mjs';
import { installAnatomyLighting } from './shaders/organMaterials.mjs';
import { registerServiceWorker, initNetworkBadge, initInstallButton } from './pwa.mjs';
import { AudioManager } from './core/AudioManager.mjs';
import { mountDashboard } from './systems/Dashboard.mjs';

const home = document.getElementById( 'home' );
const status = document.getElementById( 'status' );
const vrButton = document.getElementById( 'btn-vr' );
const webcamButton = document.getElementById( 'btn-webcam-hands' );
const params = new URLSearchParams( location.search );
const demoRequested = params.get( 'demoXR' ) === '1';

// PWA : badge de connexion et bouton d'installation, dès le début (l'événement d'installation
// peut arriver tôt, et le badge doit rester visible même si WebGPU manque).
initNetworkBadge();
initInstallButton();

const demo = demoRequested ? await import( './demo/XRDemo.mjs' ).then( ( { XRDemo } ) => new XRDemo() ).catch( ( error ) => {

	status.textContent = 'Impossible de charger la démonstration WebXR. Revenez à l’accueil depuis la barre d’adresse.';
	throw error;

} ) : null;
if ( demo ) home.hidden = true;

// 1. Moteur
const engine = new Engine( demo?.view.desktop ?? document.getElementById( 'app' ) );
const debugXR = params.get( 'debugXR' ) === '1';
let diagnosticXR = null;
let startupError = null;
if ( demo ) {

	diagnosticXR = new XRManager( engine, null, demo.runtime );
	demo.attachXR( { xr: diagnosticXR, engine, getStartupError: () => startupError } );

} else if ( debugXR ) {

	diagnosticXR = new XRManager( engine, vrButton );
	const stopDiagnostics = diagnosticXR.enableDiagnostics();
	void import( './core/XRDiagnostics.mjs' ).then( ( { mountXRDiagnostics } ) => {

		mountXRDiagnostics( { xr: diagnosticXR, engine, getStartupError: () => startupError } );

	} ).catch( ( error ) => {

		stopDiagnostics();
		console.warn( '[XR] Diagnostic indisponible.', error );

	} );

}
try {

	await engine.init();

	// Rendu réaliste des organes : éclairage d'environnement (reflets humides) et mappage tonal neutre.
	installAnatomyLighting( engine.renderer, engine.scene );

} catch ( error ) {

	startupError = engine.deviceLossError ? 'device-lost' : 'renderer-init';
	if ( diagnosticXR ) {

		diagnosticXR.button = null;
		void diagnosticXR.init();

	}
	// WebGPU indisponible : on l'explique sur l'écran d'accueil et on bloque les boutons.
	status.textContent = engine.deviceLossError
		? 'Le périphérique WebGPU a été perdu. Rechargez la page pour reprendre.'
		: 'WebGPU est obligatoire. ' + error.message;
	for ( const id of [ 'btn-desktop', 'btn-vr', 'btn-resume' ] ) {

		const button = document.getElementById( id );
		if ( button ) button.disabled = true;

	}
	vrButton.textContent = 'WebGPU requis';
	demo?.view.status( status.textContent, { error: true } );
	throw error;

}

// Initialiser le système audio
const audio = new AudioManager({ eventBus });

// Connecter l'audio au moteur Three.js
audio.attach(engine);

let activeAudioLevel = 'home';

eventBus.on(EVENTS.LEVEL_STARTED, ({ levelId }) => {
  activeAudioLevel = levelId;

  // Ne pas jouer l'ambiance lorsque le menu est affiché.
  if (!home.hidden) {
    audio.setOrgan(null);
  }
});

console.log("AudioManager connecté au moteur");

// Restaurer les niveaux déjà réussis AVANT toute navigation (IndexedDB, EF-10).
if ( ! demo ) await restoreProgress( gameState );
const persistence = demo ? null : bindProgressAutoSave( gameState, eventBus );

function updateProgressSummary() {
	const summary = document.getElementById( 'progress-summary' );
	if ( ! summary ) return;
	const names = { heart: 'Cœur', lungs: 'Poumons', brain: 'Cerveau' };
	const ids = Object.keys( names );
	const completed = ids.filter( ( id ) => Boolean( gameState.results[ id ] ) ).length;
	summary.textContent = `${completed} / 3 missions réussies · Progression locale`;
	const nextLevel = ids.find( ( id ) => gameState.isUnlocked( id ) && ! gameState.results[ id ] );
	const resumeButton = document.getElementById( 'btn-resume' );
	if ( resumeButton ) {
		resumeButton.hidden = completed === 0 || ! nextLevel;
		resumeButton.dataset.level = nextLevel ?? '';
		if ( nextLevel ) resumeButton.textContent = `Reprendre : ${names[ nextLevel ]}`;
	}
	for ( const id of ids ) {
		const indicator = document.querySelector( `[data-progress-level=\"${id}\"]` );
		if ( ! indicator ) continue;
		const state = gameState.results[ id ] ? 'Réussi' : gameState.isUnlocked( id ) ? 'Accessible' : 'Verrouillé';
		indicator.textContent = state;
		indicator.dataset.state = gameState.results[ id ] ? 'done' : gameState.isUnlocked( id ) ? 'available' : 'locked';
	}
}

eventBus.on( EVENTS.MISSION_SUCCESS, updateProgressSummary );
eventBus.on( EVENTS.LEVEL_UNLOCKED, updateProgressSummary );
updateProgressSummary();

// Ambiance lumineuse et effets de réussite/erreur, voix off (touche V). Le son (touche M) est créé plus haut.
const fx = new Effects( { scene: engine.scene, camera: engine.camera } ).attach();
engine.onUpdate( ( dt ) => fx.update( dt ) );
let levelsContent = null;
const levelContent = async ( id ) => {

	levelsContent ??= await ( await fetch( `${import.meta.env.BASE_URL}assets/missions/missions.json` ) ).json();
	return levelsContent.levels.find( ( l ) => l.id === id );

};
const voice = new Voice().attach( levelContent );

/** Relit l'introduction du niveau affiché (l'accueil n'a pas de texte dans missions.json). */
function readCurrentLevel() {

	levelContent( activeAudioLevel ).then( ( content ) => voice.readLevel( content ) )
		.catch( ( error ) => console.warn( 'Voix indisponible :', error.message ) );

}

// Semaine 3 (Melek) : tableau de bord des résultats locaux.
// Monté après restoreProgress() ; la PWA de Zaineb est inchangée.
mountDashboard({
  container: document.getElementById('dashboard-content'),
  gameState,
  eventBus,
});

// 2. Entrées : VR et mode bureau
const xr = diagnosticXR ?? new XRManager( engine, vrButton );
let graphicsUnavailable = false;

// La détection s'exécute pendant le chargement. Le bouton attend aussi Engine.start().
xr.addEventListener( 'supportchange', ( { supported } ) => {

	if ( ! graphicsUnavailable ) status.textContent = supported ? '' : 'VR non disponible : utilisez le mode bureau (ou Immersive Web Emulator).';

} );
const xrSupport = xr.init();

const desktop = new DesktopControls( engine, document.getElementById( 'reticle' ) );
document.getElementById( 'btn-desktop' ).addEventListener( 'click', () => desktop.lock() );
let webcam = null;
// Arrêter la caméra avant une demande XR, même si le navigateur refuse ensuite la session.
vrButton.addEventListener( 'click', () => webcam?.close(), { capture: true } );

// 3. Systèmes
const interaction = new Interaction( engine, xr, desktop );
const teleport = new Teleport( engine, interaction );
// Joysticks (rotation sur soi, rotation et distance des objets tenus), molette et touches Q / E en bureau.
const manipulation = new Manipulation( engine, xr, desktop, interaction );
xr.presenter.addEventListener( 'framesubmitted', () => teleport.confirmFrameSubmitted() );

// 4. Écran d'accueil : caché pendant la VR ou le mode bureau.
const xrActions = document.getElementById( 'xr-actions' );
const xrExitButton = document.getElementById( 'btn-exit-vr' );
const xrStatus = document.getElementById( 'xr-status' );
let xrExitPanel = null;

async function requestXRExit() {

	if ( ! xr.isPresenting ) return;
	xrExitButton.disabled = true;
	if ( ! await xr.exit() ) xrExitButton.disabled = false;

}

xrExitButton.addEventListener( 'click', requestXRExit );
window.addEventListener( 'keydown', ( event ) => {

	if ( event.key !== 'Escape' ) return;
	if ( ! xr.isPresenting && ! webcam?.isOpen ) return;
	event.preventDefault();
	event.stopPropagation();
	if ( xr.isPresenting ) void requestXRExit();
	else webcam.close();

}, { capture: true } );

xr.addEventListener( 'interrupt', ( { reason } ) => {

	teleport.cancelJump();
	const messages = {
		visibility: 'Session VR en pause.',
		tracking: 'En attente du suivi du casque.',
		'reference-space': 'Recentrage du repère VR.'
	};
	xrStatus.textContent = messages[ reason ] ?? '';

} );
xr.addEventListener( 'resume', () => { xrStatus.textContent = ''; } );

// Entrée dans le mode bureau : reprendre le son du niveau
desktop.addEventListener('lock', () => {
  webcam?.close();
  home.hidden = true;
  audio.setOrgan(activeAudioLevel);
});

// Sortie du mode bureau : arrêter l'ambiance (sauf pendant la visite guidée, qui libère la souris)
let tourActive = false;
desktop.addEventListener('unlock', () => {
  if (tourActive || engine.isVR() || webcam?.active) return;
  home.hidden = false;
  audio.setOrgan(null);
});

xr.addEventListener( 'sessionstart', ( { mode } ) => {

	webcam?.close();
	teleport.cancelJump();
	desktop.setEnabled( false );
	home.hidden = true;
	status.textContent = '';
	if ( demo ) return;
	if ( mode === 'immersive-ar' ) return; // la réalité augmentée gère son propre affichage (ARExperience)
	xrActions.hidden = false;
	xrExitButton.disabled = false;
	xrExitButton.focus( { preventScroll: true } );

	xrExitPanel = new UIPanel( { width: 0.36, height: 0.12, variant: 'button', billboard: false } );
	xrExitPanel.setContent( { title: 'Quitter la VR' } );
	// Les commandes de jeu à hauteur de main restent dégagées.
	xrExitPanel.setPosition( -0.45, 0.32, -0.9 );
	xrExitPanel.mesh.name = 'xr-exit';
	xrExitPanel.mesh.material.depthTest = false;
	xrExitPanel.mesh.material.depthWrite = false;
	xrExitPanel.mesh.renderOrder = 10;
	engine.camera.add( xrExitPanel.mesh );
	interaction.addSelectable( xrExitPanel.mesh, { highlight: false, onSelect: requestXRExit } );

	// Son en VR : débloqué, ambiance du niveau en cours, puis lecture de son introduction (touche V = muet).
	// L'écouteur audio suit déjà la caméra, que XRPresenter place sur la tête à chaque image.
	audio.unlock();
	audio.setOrgan( activeAudioLevel );
	readCurrentLevel();

} );

xr.addEventListener( 'sessionend', () => {

	teleport.cancelJump();
	if ( xrExitPanel ) {

		interaction.removeSelectable( xrExitPanel.mesh );
		xrExitPanel.dispose();
		xrExitPanel = null;

	}
	xrActions.hidden = true;
	xrStatus.textContent = '';
	desktop.setEnabled( ! graphicsUnavailable && ! demo );
	if ( ! demo ) {

		home.hidden = false;
		vrButton.focus( { preventScroll: true } );

	}
	audio.setOrgan( null );
	voice.stop();

} );

function showXRError( { error, stage } ) {

	if ( graphicsUnavailable && stage !== 'device-lost' ) return;

	if ( stage === 'device-lost' ) {

		graphicsUnavailable = true;
		webcam?.close();
		webcamButton.disabled = true;
		desktop.setEnabled( false );
		home.hidden = Boolean( demo );
		document.getElementById( 'btn-desktop' ).disabled = true;
		document.getElementById( 'btn-resume' ).disabled = true;

	}

	const messages = {
		request: 'Le navigateur n’a pas pu ouvrir la session VR.',
		'reference-space': 'Le suivi au sol est indisponible pour cette session VR.',
		presentation: 'L’affichage dans le casque n’a pas pu être initialisé.',
		interrupted: 'La session VR s’est arrêtée pendant son initialisation.',
		frame: 'Une erreur d’affichage a interrompu la session VR.',
		'context-lost': 'Le contexte graphique du casque a été perdu. Vous pouvez revenir en mode bureau.',
		'device-lost': 'Le périphérique WebGPU a été perdu. Rechargez la page pour reprendre.',
		closing: 'La fermeture de la session VR a échoué.'
	};
	if ( stage === 'request' && [ 'NotAllowedError', 'SecurityError' ].includes( error?.name ) ) {

		status.textContent = 'Le navigateur a refusé l’accès à la VR. Vérifiez les autorisations ou utilisez le mode bureau.';

	} else {

		status.textContent = messages[ stage ] ?? 'Une erreur est survenue pendant la session VR.';

	}
	if ( ! xrActions.hidden ) xrStatus.textContent = status.textContent;

}

xr.addEventListener( 'error', showXRError );
if ( engine.deviceLossError ) showXRError( { error: engine.deviceLossError, stage: 'device-lost' } );

// 5. Scènes et niveaux, gérés par le LevelManager (un seul en mémoire à la fois).
const levels = new LevelManager( { engine, interaction, teleport } );

// Scène de départ : le corps humain. Sélectionner le cœur lance le niveau 1.
levels.register( 'home', ( ctx ) => {

	let dispose = null;
	return {
		start: () => {

			dispose = createBodyScene( {
				...ctx,
				demonstration: Boolean( demo ),
				onOrganSelected: demo ? ( organ, source ) => demo.onOrganSelected( organ, source ) : ( organ ) => ctx.levels.load( organ )
			} );

		},
		dispose: () => dispose && dispose()
	};

} );

// Niveaux (classes de Melek et de Zaineb, basées sur BaseLevel).
levels.register( 'heart', ( ctx ) => new HeartLevel( { scene: ctx.engine.scene, camera: ctx.engine.camera } ) );
levels.register( 'lungs', ( ctx ) => new LungsLevel( { scene: ctx.engine.scene, camera: ctx.engine.camera } ) );
levels.register( 'brain', ( ctx ) => new BrainLevel( { scene: ctx.engine.scene, camera: ctx.engine.camera } ) );

// Visite guidée du système respiratoire (Yessmine) : demandée par un clic sur les poumons ou par
// le bouton « Découvrir le système respiratoire » du niveau des poumons (EVENTS.LUNGS_TOUR_REQUESTED).
// Accessible même si le niveau est verrouillé : c'est de la découverte (ni score, ni progression).
let lungsTour = null;
let tourLoading = null;
const tourButtons = [];
let tourReturn = null; // écran à rendre à la sortie : accueil, ou niveau en mode bureau
eventBus.on( EVENTS.LUNGS_TOUR_REQUESTED, async ( { source } = {} ) => {

	if ( lungsTour?.active || tourLoading ) return;
	if ( ! lungsTour ) {

		// Import paresseux : la visite n'alourdit pas le premier chargement de l'application.
		status.textContent = 'Chargement de la visite…';
		tourLoading = Promise.all( [ import( './systems/LungsTour.mjs' ), loadLevelContent( 'lungs' ) ] );
		try {

			const [ { LungsTour }, content ] = await tourLoading;
			lungsTour = new LungsTour( {
				scene: engine.scene, camera: engine.camera, anchor: engine.player, chapters: content.apercu.chapitres,
				isVR: () => engine.isVR(), eventBus, gameState, voice, audio, effects: fx
			} );
			engine.onUpdate( ( delta ) => lungsTour.update( delta ) );
			status.textContent = '';

		} catch ( error ) {

			status.textContent = `Visite indisponible : ${error.message}`;
			return;

		} finally {

			tourLoading = null;

		}

	}
	lungsTour.start( 0, { source } );

} );

// Couches WebXR (layers) : ?nolayers force le rendu classique (dépannage pendant une démonstration).
xr.presenter.allowLayers = ! new URLSearchParams( location.search ).has( 'nolayers' );

// En VR, les sous-titres et la légende de la visite passent dans des couches nettes quand c'est possible.
let tourLegend = null;
eventBus.on( EVENTS.LUNGS_TOUR_STARTED, () => {

	if ( ! engine.isVR() || ! lungsTour ) return;
	tourLegend ??= createLegendPanel();
	tourLegend.mesh.position.set( 0, 0.08, - 1.7 );
	lungsTour.panel.vrGroup.add( tourLegend.mesh );
	xr.presenter.layers.attach( 'visite-texte', lungsTour.panel.vrText );
	xr.presenter.layers.attach( 'visite-legende', tourLegend );

} );
eventBus.on( EVENTS.LUNGS_TOUR_ENDED, () => {

	xr.presenter.layers.detach( 'visite-texte' );
	xr.presenter.layers.detach( 'visite-legende' );
	tourLegend?.mesh.removeFromParent();

} );

// Réalité augmentée « Voir sur ma table » : le bouton n'apparaît que si l'appareil prend en charge immersive-ar.
// Le module est chargé avant le clic, pour que la demande de session reste un geste de l'utilisateur.
detectModes().then( async ( modes ) => {

	if ( ! modes[ 'immersive-ar' ] ) return;
	const button = document.getElementById( 'btn-ar' );
	const [ { ARExperience }, content ] = await Promise.all( [ import( './xr/ARExperience.mjs' ), loadLevelContent( 'lungs' ) ] );
	const ar = new ARExperience( {
		engine, xr, interaction, audio, voice,
		chapters: content.apercu.chapitres,
		overlayRoot: document.getElementById( 'ar-overlay' )
	} );
	await ar.prepare();
	const preferGpuDepth = new URLSearchParams( location.search ).get( 'depth' ) === 'gpu';
	button.addEventListener( 'click', async () => {

		if ( ! await ar.enter( { preferGpuDepth } ) ) status.textContent = 'La réalité augmentée n\'a pas pu démarrer.';

	} );
	button.hidden = false;
	if ( window.app ) window.app.ar = ar;
	window.__ar = ar;

} ).catch( ( error ) => console.warn( 'Réalité augmentée indisponible :', error.message ) );

// Accueil : panneau « Capacités de l'appareil » (WebXR Device API), détection au premier dépliage.
document.getElementById( 'xr-panel' )?.addEventListener( 'toggle', async ( event ) => {

	const list = document.getElementById( 'xr-capabilities' );
	if ( ! event.target.open || list.dataset.done ) return;
	list.dataset.done = '1';
	const modes = await detectModes();
	const line = ( label, ok, text ) => `<li><b>${label}</b><em data-ok="${ok}">${text}</em></li>`;
	list.innerHTML = [
		line( 'Session VR', Boolean( modes[ 'immersive-vr' ] ), modes[ 'immersive-vr' ] ? 'prise en charge' : 'non' ),
		line( 'Session AR', Boolean( modes[ 'immersive-ar' ] ), modes[ 'immersive-ar' ] ? 'prise en charge' : 'non' ),
		...XR_FEATURES.map( ( feature ) => line( feature.nom, apiPresent( feature ), apiPresent( feature ) ? 'API présente' : 'absente' ) )
	].join( '' );

} );

// Accueil : carte « Les poumons » ou son bouton « Aperçu ».
for ( const element of document.querySelectorAll( '[data-tour="lungs"]' ) ) {

	element.addEventListener( 'click', ( event ) => {

		event.stopPropagation();
		audio.unlock();
		eventBus.emit( EVENTS.LUNGS_TOUR_REQUESTED, { source: 'accueil' } );

	} );

}

eventBus.on( EVENTS.LUNGS_TOUR_STARTED, () => {

	tourActive = true;
	tourReturn = { home: ! home.hidden, points: teleport.points };
	teleport.clear();
	desktop.unlock(); // la souris sert aux boutons de la visite
	home.hidden = true;
	// En VR, les boutons du panneau de la visite se visent au rayon des manettes.
	for ( const mesh of lungsTour.getInteractables() ) {

		interaction.addSelectable( mesh, { highlight: false, onSelect: () => lungsTour.handleSelect( mesh ) } );
		tourButtons.push( mesh );

	}

} );

eventBus.on( EVENTS.LUNGS_TOUR_ENDED, ( { gesture } ) => {

	tourActive = false;
	for ( const mesh of tourButtons.splice( 0 ) ) interaction.removeSelectable( mesh );
	const back = tourReturn;
	tourReturn = null;
	if ( back?.points.length ) teleport.setPoints( back.points ); // mêmes points, sans déplacer l'utilisateur
	if ( engine.isVR() || webcam?.active ) return;
	// Lancée depuis l'accueil : retour à l'accueil. Depuis un niveau : « Quitter » reprend le niveau ;
	// Échap ou fin de visite affichent l'accueil, qui propose de reprendre.
	if ( back?.home || ! gesture ) home.hidden = false;
	else desktop.lock();

} );

// Reprendre directement le premier niveau débloqué et non encore terminé.
// La capture de la souris doit venir du clic, pas d'une continuation asynchrone.
document.getElementById( 'btn-resume' ).addEventListener( 'click', () => {
	const id = document.getElementById( 'btn-resume' ).dataset.level;
	if ( ! id || ! gameState.isUnlocked( id ) ) return;
	levels.load( id ).catch( ( error ) => {
		status.textContent = `Impossible de reprendre le niveau : ${error.message}`;
		desktop.unlock();
	} );
	desktop.lock();
} );

// Adresse : ?test → scène de test du moteur ; ?level=lungs → ouvre directement un niveau (pour tester).
if ( demo ) {

	desktop.setEnabled( false );
	await levels.load( 'home' );
	demo.attachScene( { interaction, teleport, levels } );

} else if ( params.has( 'test' ) ) createTestScene( { engine, interaction, teleport } );
else {
	const requested = params.get( 'level' );
	const allowed = requested && levels.has( requested ) && ( requested === 'home' || gameState.isUnlocked( requested ) );
	await levels.load( allowed ? requested : 'home' );
	if ( requested && ! allowed ) status.textContent = `Niveau « ${requested} » verrouillé ou inconnu : termine d'abord la mission précédente.`;
}

// 6. Compteur d'images/s, seulement en développement (retiré du build).
if ( import.meta.env?.DEV && ! demo ) {

	const { default: Stats } = await import( 'three/addons/libs/stats.module.js' );
	const stats = new Stats();
	stats.dom.style.zIndex = '20'; // au-dessus de l'écran d'accueil
	document.body.appendChild( stats.dom );
	engine.onUpdate( () => stats.update() );

}

// Le build de test conserve l'accès aux objets de scène sans activer les outils de développement.
if ( import.meta.env?.DEV || import.meta.env?.MODE === 'e2e' ) {

	window.app = { lungsTour: () => lungsTour, engine, xr, desktop, interaction, teleport, manipulation, levels, gameState, persistence, audio, fx, voice, demo, webcam: () => webcam };

}

engine.start();
if ( demo ) demo.ready( await xrSupport );
else if ( engine.isReady ) {

	webcamButton.disabled = false;
	webcamButton.addEventListener( 'click', async () => {

		if ( graphicsUnavailable || xr.state !== 'idle' || desktop.isLocked || document.hidden ) return;
		audio.unlock();
		if ( webcam ) {

			webcam.open();
			return;

		}
		webcamButton.disabled = true;
		try {

			const { WebcamDesktop } = await import( './webcam/WebcamDesktop.mjs' );
			if ( graphicsUnavailable || xr.state !== 'idle' || desktop.isLocked || document.hidden ) return;
			webcam = new WebcamDesktop( {
				engine, interaction,
				onModeChange: ( active ) => {

					if ( engine.isVR() || desktop.isLocked ) return;
					home.hidden = active || tourActive;
					audio.setOrgan( active ? activeAudioLevel : null );

				},
				onMouse: () => desktop.lock()
			} );
			webcam.open();

		} catch ( error ) {

			status.textContent = `Suivi webcam indisponible : ${error.message}`;

		} finally {

			webcamButton.disabled = graphicsUnavailable;

		}

	} );

}

// 7. Progressive Web App : Service Worker (installation et fonctionnement hors ligne), sans bloquer le démarrage.
registerServiceWorker();
