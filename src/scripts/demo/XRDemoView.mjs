const manager = 'src/scripts/core/XRManager.mjs';
const presenter = 'src/scripts/core/XRPresenter.mjs';
const renderer = 'src/scripts/core/Renderer.mjs';
const interaction = 'src/scripts/systems/Interaction.mjs';
const teleport = 'src/scripts/systems/Teleport.mjs';
const manipulation = 'src/scripts/systems/Manipulation.mjs';
const diagnostics = 'src/scripts/core/XRDiagnostics.mjs';
const bodyScene = 'src/scripts/scenes/BodyScene.mjs';
const handTracking = 'src/scripts/core/XRHandTracking.mjs';
const demoHands = 'src/scripts/demo/XRDemoHands.mjs';

export const XR_DEMO_SCENARIOS = [
	{
		id: 'detect', phase: 1, title: 'Détecter WebXR',
		description: 'Le moteur vérifie la disponibilité du mode immersif auprès du runtime IWER isolé. En usage normal, il interroge navigator.xr.',
		api: [ 'navigator.xr', 'XRSystem.isSessionSupported()' ], files: [ manager ],
	},
	{
		id: 'start', phase: 1, title: 'Ouvrir une session immersive',
		description: 'La session demande un repère dont l’origine est au sol. Le moteur suspend le rendu bureau et démarre la boucle de rendu immersive.',
		api: [ 'XRSystem.requestSession()', 'XRSession.requestReferenceSpace()', 'XRSession.requestAnimationFrame()' ],
		files: [ manager, presenter, 'src/scripts/core/Engine.mjs' ],
	},
	{
		id: 'concurrent', phase: 1, title: 'Refuser une demande concurrente',
		description: 'Deux entrées sont demandées dans la même opération. Le verrou du gestionnaire protège la session et réserve un seul appel à WebXR.',
		api: [ 'XRSystem.requestSession()' ], files: [ manager ],
	},
	{
		id: 'head', phase: 2, title: 'Suivre le casque',
		description: 'Déplace ou incline le casque virtuel. Les caméras adoptent à chaque image les positions et orientations des vues envoyées par WebXR.',
		api: [ 'XRFrame.getViewerPose()', 'XRView.transform' ], files: [ presenter ],
	},
	{
		id: 'stereo', phase: 2, title: 'Afficher les deux yeux',
		description: 'Chaque œil fournit sa propre projection et sa propre zone de rendu. Les deux fenêtres montrent les pixels soumis à la couche WebXR.',
		api: [ 'XRViewerPose.views', 'XRView.projectionMatrix', 'XRWebGLLayer.getViewport()' ],
		files: [ presenter, renderer ],
	},
	{
		id: 'controllers', phase: 3, title: 'Suivre les manettes',
		description: 'Bouge les deux manettes et observe les rayons de sélection. Le moteur lit séparément la pose du rayon et celle de la prise.',
		api: [ 'XRSession.inputSources', 'XRInputSource.targetRaySpace', 'XRInputSource.gripSpace', 'XRFrame.getPose()' ],
		files: [ manager ],
	},
	{
		id: 'select', phase: 3, title: 'Sélectionner une structure anatomique',
		description: 'La gâchette déclenche une sélection. Le moteur teste le rayon calculé avec la pose de l’événement contre la structure anatomique.',
		api: [ 'XRSession · select', 'XRInputSourceEvent.frame', 'XRFrame.getPose()' ], files: [ manager, interaction, bodyScene ],
	},
	{
		id: 'grab', phase: 3, title: 'Saisir et déplacer un objet',
		description: 'Le grip saisit un objet. Déplace la manette pendant la prise pour observer le déplacement, puis actionne à nouveau le grip pour lâcher.',
		api: [ 'XRSession · squeezestart / squeeze / squeezeend', 'XRInputSource.gripSpace' ],
		files: [ manager, interaction, manipulation, bodyScene ],
	},
	{
		id: 'reconnect', phase: 3, title: 'Déconnecter et reconnecter une manette',
		description: 'Retire puis rétablis une source. Le rayon disparaît à sa déconnexion et réapparaît quand sa pose est à nouveau disponible.',
		api: [ 'XRSession · inputsourceschange', 'XRInputSourcesChangeEvent.added / removed' ], files: [ manager ],
	},
	{
		id: 'tracking', phase: 3, title: 'Annuler une prise après perte de suivi',
		description: 'Le suivi est interrompu pendant une prise. Le moteur invalide le rayon, annule la saisie et libère l’objet.',
		api: [ 'XRFrame.getPose()', 'XRSession · squeezeend' ], files: [ manager, interaction, bodyScene ],
	},
	{
		id: 'locomotion', phase: 3, title: 'Se téléporter et tourner par paliers',
		description: 'La gâchette active un point au sol. Le joystick pivote ensuite le joueur de 30° autour de la position du casque.',
		api: [ 'XRSession · select', 'XRInputSource.gamepad', 'Gamepad.axes' ],
		files: [ manager, teleport, manipulation ],
	},
	{
		id: 'recenter', phase: 3, title: 'Recentrer l’espace',
		description: 'IWER recentre le repère virtuel et émet reset. Le transform de cet événement simulé est indisponible. Le moteur applique le transform lorsque le runtime le fournit.',
		api: [ 'XRReferenceSpace · reset', 'XRReferenceSpaceEvent.transform', 'XRReferenceSpace.getOffsetReferenceSpace()' ],
		files: [ presenter, manager ],
	},
	{
		id: 'end', phase: 1, title: 'Fermer la session et revenir au bureau',
		description: 'La fin de session libère les ressources XR, remet la caméra bureau en place et reprend le rendu sur l’écran.',
		api: [ 'XRSession.end()', 'XRSession · end', 'XRSession.cancelAnimationFrame()' ],
		files: [ manager, presenter, 'src/scripts/core/Engine.mjs' ],
	},
	{
		id: 'export', phase: 4, title: 'Exporter le diagnostic JSON',
		description: 'Le rapport local exporte les informations réellement disponibles, y compris l’instantané de la dernière session terminée.',
		api: [ 'XRSession.enabledFeatures', 'XRSession.inputSources', 'XRWebGLLayer.getViewport()' ],
		files: [ diagnostics, manager, presenter ],
	},
];

export const XR_DEMO_HAND_SCENARIOS = [
	{
		id: 'hand-detect', phase: 6, title: 'Détecter les mains',
		description: 'La session immersive demande hand-tracking. IWER active deux sources articulaires dans la session courante.',
		api: [ 'XRSystem.requestSession()', 'XRSession.enabledFeatures', 'XRInputSource.hand' ],
		files: [ manager, handTracking, demoHands ],
	},
	{
		id: 'hand-joints', phase: 6, title: 'Observer les 25 articulations',
		description: 'Chaque œil montre les points et segments des deux mains calculés à partir des poses articulaires WebXR.',
		api: [ 'XRHand', 'XRJointSpace', 'XRJointPose', 'XRFrame.getJointPose()', 'XRFrame.fillPoses()', 'XRFrame.fillJointRadii()' ],
		files: [ handTracking, presenter ],
	},
	{
		id: 'hand-fingers', phase: 6, title: 'Fléchir un doigt',
		description: 'IWER fléchit le majeur gauche. Le déplacement de son extrémité est mesuré dans le repère de la session.',
		api: [ 'XRFrame.getJointPose()', 'XRJointPose.transform' ],
		files: [ handTracking, demoHands ],
	},
	{
		id: 'hand-pinch', phase: 6, title: 'Pincer avec le pouce et l’index',
		description: 'Le moteur mesure l’écart entre les extrémités des deux doigts. Deux seuils distincts stabilisent le passage entre main ouverte et main pincée.',
		api: [ 'XRHand.get()', 'XRFrame.getJointPose()', 'XRPose.transform' ],
		files: [ handTracking ],
	},
	{
		id: 'hand-select', phase: 6, title: 'Sélectionner une structure par geste',
		description: 'Le rayon de la main vise le cerveau. Un pincement complet déclenche la sélection dans la galerie anatomique.',
		api: [ 'XRInputSource.targetRaySpace', 'XRFrame.getPose()', 'XRJointPose' ],
		files: [ handTracking, interaction, bodyScene ],
	},
	{
		id: 'hand-grab', phase: 6, title: 'Saisir et déposer une molécule',
		description: 'Dans l’atelier respiratoire, la molécule suit la main en position et en orientation. Le vrai niveau valide le dépôt dans sa destination.',
		api: [ 'XRFrame.getJointPose()', 'XRJointPose.transform' ],
		files: [ handTracking, interaction, 'src/scripts/levels/LungsLevel.mjs' ],
	},
	{
		id: 'hand-loss', phase: 6, title: 'Perdre puis retrouver le suivi',
		description: 'IWER rend les poses articulaires indisponibles pendant une prise. Le moteur restaure la molécule et retrouve la main lorsque les poses reviennent.',
		api: [ 'XRFrame.getJointPose()', 'XRFrame.fillPoses()', 'XRSession.inputSources' ],
		files: [ handTracking, interaction, diagnostics, demoHands ],
	},
];

const POSE_FIELDS = [
	{ key: 'x', label: 'X', unit: 'm', step: 0.05 },
	{ key: 'y', label: 'Y', unit: 'm', step: 0.05 },
	{ key: 'z', label: 'Z', unit: 'm', step: 0.05 },
	{ key: 'yaw', label: 'Lacet', unit: '°', step: 1 },
	{ key: 'pitch', label: 'Tangage', unit: '°', step: 1 },
	{ key: 'roll', label: 'Roulis', unit: '°', step: 1 },
];

const CONTROLLER_ACTIONS = [
	{ id: 'aim', label: 'Viser la structure' },
	{ id: 'select', label: 'Gâchette' },
	{ id: 'grip', label: 'Saisir' },
	{ id: 'turn-left', label: 'Joystick ←', accessible: 'Joystick vers la gauche' },
	{ id: 'turn-right', label: 'Joystick →', accessible: 'Joystick vers la droite' },
	{ id: 'connect', label: 'Connecter' },
];

const DEVICES = [
	{ id: 'head', label: 'Casque' },
	{ id: 'left', label: 'Manette gauche' },
	{ id: 'right', label: 'Manette droite' },
];

function axesMarkup( label ) {
	return `
		<div class="xr-demo-pose-grid">
			${ POSE_FIELDS.map( ( { key, label: field, unit, step } ) => `
				<label>
					<span>${ field } <small>${ unit }</small></span>
					<input type="number" step="${ step }" value="0" data-xr-demo-axis="${ key }" aria-label="${ label } · ${ field } (${ unit })" />
				</label>
			` ).join( '' ) }
		</div>`;
}

function poseMarkup( { id, label } ) {
	return `
		<fieldset class="xr-demo-device" data-xr-demo-device="${ id }" disabled>
			<legend>${ label }</legend>
			${ id === 'head' ? '' : '<p class="xr-demo-source-state" data-xr-demo-source>Connexion non disponible</p>' }
			${ axesMarkup( label ) }
			${ id === 'head' ? '' : `<div class="xr-demo-device-actions">
				${ CONTROLLER_ACTIONS.map( ( { id: action, label: name, accessible = name } ) => `
					<button type="button" data-xr-demo-controller="${ action }" aria-label="${ label } · ${ accessible }">${ name }</button>
				` ).join( '' ) }
			</div>` }
		</fieldset>`;
}

function handMarkup( hand, label ) {
	return `
		<fieldset class="xr-demo-device xr-demo-hand" data-xr-demo-device="hand-${ hand }" disabled>
			<legend>${ label }</legend>
			<p class="xr-demo-source-state" data-xr-demo-hand-state>En attente de poses</p>
			${ axesMarkup( label ) }
			<div class="xr-demo-hand-shape">
				<label>Pose
					<select data-xr-demo-hand-shape="pose" aria-label="${ label } · Pose">
						<option value="default">Au repos</option>
						<option value="open">Ouverte</option>
						<option value="point">Index tendu</option>
						<option value="fist">Poing</option>
					</select>
				</label>
				<label>Fermeture pouce–index
					<input data-xr-demo-hand-shape="pinch" type="range" min="0" max="1" step="0.05" value="0" aria-label="${ label } · Fermeture pouce–index" />
				</label>
				<label>Doigt
					<select data-xr-demo-hand-shape="finger" aria-label="${ label } · Doigt">
						<option value="thumb">Pouce</option><option value="index">Index</option>
						<option value="middle" selected>Majeur</option><option value="ring">Annulaire</option>
						<option value="pinky">Auriculaire</option>
					</select>
				</label>
				<label>Flexion du doigt
					<input data-xr-demo-hand-shape="curl" type="range" min="0" max="1" step="0.05" value="0" aria-label="${ label } · Flexion du doigt" />
				</label>
			</div>
			<div class="xr-demo-device-actions">
				<button type="button" data-xr-demo-hand-action="organ">Viser le cerveau</button>
				<button type="button" data-xr-demo-hand-action="heart">S’approcher du cœur</button>
				<button type="button" data-xr-demo-hand-action="molecule">Viser une molécule</button>
				<button type="button" data-xr-demo-hand-action="tracking">Simuler une perte de suivi</button>
			</div>
		</fieldset>`;
}

function query( root, selector ) {
	return root.querySelector( selector );
}

function codeList( container, entries ) {
	const document = container.ownerDocument;
	container.replaceChildren( ...entries.map( ( entry ) => {
		const code = document.createElement( 'code' );
		code.textContent = entry;
		return code;
	} ) );
}

export class XRDemoView {

	constructor( { onScenario, onGuide, onPose, onController, onCategory, onHandShape, onHandControl, onExit } ) {

		this._style = document.createElement( 'link' );
		this._style.rel = 'stylesheet';
		this._style.href = new URL( '../../styles/xr-demo.css', import.meta.url ).href;
		document.head.append( this._style );
		this.root = document.createElement( 'main' );
		this.root.id = 'xr-demo';
		this.root.setAttribute( 'aria-labelledby', 'xr-demo-title' );
		this.root.innerHTML = `
			<header class="xr-demo-top">
				<div class="xr-demo-top-inner">
					<div class="xr-demo-brand">
						<span class="brand-mark" aria-hidden="true">✦</span>
						<span class="brand-name">INSIDE HUMAN <strong>VR</strong></span>
					</div>
					<span class="xr-demo-badge">Mode XR simulé — IWER</span>
					<button class="xr-demo-exit" type="button" data-xr-demo-exit>Quitter la démonstration</button>
				</div>
			</header>
			<div class="xr-demo-shell">
				<div class="xr-demo-intro">
					<h1 id="xr-demo-title">Démonstration <span>WebXR</span></h1>
					<p>Meta Quest 3 virtuel · Validation sur casque physique à effectuer</p>
				</div>
				<div class="xr-demo-workspace">
					<section class="xr-demo-panel xr-demo-stage" aria-labelledby="xr-demo-stage-title">
						<div class="xr-demo-panel-heading">
							<h2 id="xr-demo-stage-title">Rendu du moteur</h2>
							<span class="xr-demo-mode" data-xr-demo-mode>Mode bureau</span>
						</div>
						<div class="xr-demo-stereo" data-xr-demo-stereo hidden>
							<figure>
								<figcaption>Œil gauche</figcaption>
								<div class="xr-demo-eye"><canvas data-xr-demo-eye="left" aria-label="Rendu XR de l’œil gauche"></canvas></div>
							</figure>
							<figure>
								<figcaption>Œil droit</figcaption>
								<div class="xr-demo-eye"><canvas data-xr-demo-eye="right" aria-label="Rendu XR de l’œil droit"></canvas></div>
							</figure>
							<p class="xr-demo-frame-note" data-xr-demo-frame>En attente d’une image stéréoscopique</p>
						</div>
						<div class="xr-demo-desktop" data-xr-demo-desktop aria-label="Rendu bureau" role="region"></div>
					</section>
					<section class="xr-demo-panel xr-demo-scenarios" aria-labelledby="xr-demo-scenarios-title">
						<div class="xr-demo-panel-heading">
							<h2 id="xr-demo-scenarios-title">Scénarios WebXR</h2>
							<span class="xr-demo-phase" data-xr-demo-phase></span>
						</div>
						<label class="xr-demo-choice">
							<span>Catégorie</span>
							<select data-xr-demo-category><option value="device">WebXR Device API</option><option value="hands">Hand Tracking</option></select>
						</label>
						<label class="xr-demo-choice">
							<span>Choisir un scénario</span>
							<select data-xr-demo-choose></select>
						</label>
						<p class="xr-demo-explanation" data-xr-demo-explanation></p>
						<dl class="xr-demo-reference">
							<div><dt>API utilisée</dt><dd data-xr-demo-api></dd></div>
							<div><dt>Fichiers du projet</dt><dd data-xr-demo-files></dd></div>
						</dl>
						<button type="button" class="xr-demo-run" data-xr-demo-run disabled>Exécuter ce scénario</button>
						<div class="xr-demo-guide" aria-label="Présentation guidée" role="group">
							<button type="button" class="xr-demo-guide-start" data-xr-demo-guide="start" disabled>Lancer la démonstration guidée</button>
							<div class="xr-demo-guide-state" data-xr-demo-progress-wrap hidden>
								<progress data-xr-demo-progress max="${ XR_DEMO_SCENARIOS.length }" aria-label="Progression de la présentation"></progress>
								<span data-xr-demo-progress-label></span>
							</div>
							<div class="xr-demo-guide-actions">
								<button type="button" data-xr-demo-guide="previous" disabled>Précédent</button>
								<button type="button" data-xr-demo-guide="pause" disabled>Pause</button>
								<button type="button" data-xr-demo-guide="next" disabled>Suivant</button>
								<button type="button" data-xr-demo-guide="restart" disabled>Recommencer</button>
							</div>
						</div>
						<p class="xr-demo-result" data-xr-demo-status role="status">Initialisation du moteur WebXR…</p>
					</section>
					<section class="xr-demo-panel xr-demo-controls" aria-labelledby="xr-demo-controls-title">
						<div class="xr-demo-panel-heading"><h2 id="xr-demo-controls-title">Commandes du casque et des manettes</h2></div>
						<div class="xr-demo-devices">${ DEVICES.map( poseMarkup ).join( '' ) }</div>
						<section class="xr-demo-hand-controls" aria-labelledby="xr-demo-hand-title" data-xr-demo-hand-controls hidden>
							<div class="xr-demo-panel-heading"><h3 id="xr-demo-hand-title">Mains IWER</h3></div>
							<p>Le Quest 3 émulé par IWER alterne entre mains et manettes. Les commandes alimentent les articulations de la session WebXR.</p>
							<button type="button" data-xr-demo-hand-mode aria-pressed="false">Activer les mains IWER</button>
							<div class="xr-demo-devices">
								${ handMarkup( 'left', 'Main gauche' ) }
								${ handMarkup( 'right', 'Main droite' ) }
							</div>
						</section>
					</section>
				</div>
				<div class="xr-demo-observability">
					<section class="xr-demo-panel xr-demo-journal" aria-labelledby="xr-demo-journal-title">
						<div class="xr-demo-panel-heading"><h2 id="xr-demo-journal-title">Journal des événements WebXR</h2></div>
						<p data-xr-demo-event-placeholder>En attente d’un événement WebXR.</p>
						<ol data-xr-demo-events role="log" aria-labelledby="xr-demo-journal-title"></ol>
					</section>
					<div class="xr-demo-panel xr-demo-diagnostics" data-xr-demo-diagnostics></div>
				</div>
			</div>`;

		const find = ( selector ) => query( this.root, selector );
		this.eyes = { left: find( '[data-xr-demo-eye="left"]' ), right: find( '[data-xr-demo-eye="right"]' ) };
		this.desktop = find( '[data-xr-demo-desktop]' );
		this.diagnostics = find( '[data-xr-demo-diagnostics]' );
		this._stereo = find( '[data-xr-demo-stereo]' );
		this._mode = find( '[data-xr-demo-mode]' );
		this._frame = find( '[data-xr-demo-frame]' );
		this._select = find( '[data-xr-demo-choose]' );
		this._category = find( '[data-xr-demo-category]' );
		this._handControls = find( '[data-xr-demo-hand-controls]' );
		this._handMode = find( '[data-xr-demo-hand-mode]' );
		this._deviceTitle = find( '#xr-demo-controls-title' );
		this._phase = find( '[data-xr-demo-phase]' );
		this._explanation = find( '[data-xr-demo-explanation]' );
		this._api = find( '[data-xr-demo-api]' );
		this._files = find( '[data-xr-demo-files]' );
		this._progressWrap = find( '[data-xr-demo-progress-wrap]' );
		this._progress = find( '[data-xr-demo-progress]' );
		this._progressLabel = find( '[data-xr-demo-progress-label]' );
		this._status = find( '[data-xr-demo-status]' );
		this._run = find( '[data-xr-demo-run]' );
		this._guideButtons = new Map( Array.from( this.root.querySelectorAll( '[data-xr-demo-guide]' ), ( button ) => [
			button.dataset.xrDemoGuide, button,
		] ) );
		this._journal = find( '[data-xr-demo-events]' );
		this._eventPlaceholder = find( '[data-xr-demo-event-placeholder]' );
		this._devices = new Map();
		this._hands = new Map();
		this._handsActive = false;
		this._ready = false;
		this._immersive = false;
		this._guide = { index: 0, running: false, started: false, busy: false };
		this._openedAt = performance.now();

		this._select.addEventListener( 'change', () => this.scenario( this._select.value ) );
		this._category.addEventListener( 'change', () => {

			this.setCategory( this._category.value );
			onCategory( this._category.value );

		} );
		this._run.addEventListener( 'click', () => onScenario( this._select.value ) );
		this._handMode.addEventListener( 'click', () => onHandControl( null, 'mode' ) );
		find( '[data-xr-demo-exit]' ).addEventListener( 'click', () => onExit() );
		for ( const [ action, button ] of this._guideButtons ) {
			button.addEventListener( 'click', () => onGuide( action ) );
		}
		for ( const { id, label } of DEVICES ) {
			const fieldset = find( `[data-xr-demo-device="${ id }"]` );
			const inputs = new Map( Array.from( fieldset.querySelectorAll( 'input' ), ( input ) => [
				input.dataset.xrDemoAxis, input,
			] ) );
			const buttons = new Map( Array.from( fieldset.querySelectorAll( '[data-xr-demo-controller]' ), ( button ) => [
				button.dataset.xrDemoController, button,
			] ) );
			const state = query( fieldset, '[data-xr-demo-source]' );
			this._devices.set( id, { fieldset, inputs, buttons, state, label } );
			fieldset.addEventListener( 'input', () => {
				const pose = Object.fromEntries( Array.from( inputs, ( [ key, input ] ) => [ key, input.valueAsNumber ] ) );
				if ( Object.values( pose ).every( Number.isFinite ) ) onPose( id, pose );
			} );
			for ( const [ action, button ] of buttons ) {
				button.addEventListener( 'click', () => onController( id, action ) );
			}
		}
		for ( const hand of [ 'left', 'right' ] ) {

			const id = `hand-${hand}`;
			const fieldset = find( `[data-xr-demo-device="${id}"]` );
			const inputs = new Map( Array.from( fieldset.querySelectorAll( '[data-xr-demo-axis]' ), ( input ) =>
				[ input.dataset.xrDemoAxis, input ] ) );
			const shape = new Map( Array.from( fieldset.querySelectorAll( '[data-xr-demo-hand-shape]' ), ( input ) =>
				[ input.dataset.xrDemoHandShape, input ] ) );
			const state = query( fieldset, '[data-xr-demo-hand-state]' );
			const tracking = query( fieldset, '[data-xr-demo-hand-action="tracking"]' );
			this._hands.set( hand, { shape, state, tracking } );
			this._devices.set( id, { fieldset, inputs } );
			for ( const input of inputs.values() ) {

				input.addEventListener( 'input', () => {

					const pose = Object.fromEntries( Array.from( inputs, ( [ key, axis ] ) => [ key, axis.valueAsNumber ] ) );
					if ( Object.values( pose ).every( Number.isFinite ) ) onPose( id, pose );

				} );

			}
			for ( const [ key, input ] of shape ) {

				input.addEventListener( 'input', () => onHandShape( hand, Object.fromEntries(
					Array.from( shape, ( [ name, field ] ) => [ name, field.type === 'range' ? field.valueAsNumber : field.value ] )
				), key ) );

			}
			for ( const button of fieldset.querySelectorAll( '[data-xr-demo-hand-action]' ) ) {

				button.addEventListener( 'click', () => onHandControl( hand, button.dataset.xrDemoHandAction ) );

			}

		}
		this.setCategory( 'device' );
		this.setController( 'left' );
		this.setController( 'right' );

	}

	scenario( id ) {

		const scenario = this._entries.find( ( entry ) => entry.id === id );
		if ( ! scenario ) return;
		this._select.value = id;
		this._phase.textContent = `Phase ${ scenario.phase }`;
		this._explanation.textContent = scenario.description;
		codeList( this._api, scenario.api );
		codeList( this._files, scenario.files );

	}

	setCategory( category ) {

		this._category.value = category;
		this._entries = category === 'hands' ? XR_DEMO_HAND_SCENARIOS : XR_DEMO_SCENARIOS;
		this._handControls.hidden = category !== 'hands';
		for ( const hand of [ 'left', 'right' ] ) this._devices.get( hand ).fieldset.hidden = category === 'hands';
		this._deviceTitle.textContent = category === 'hands' ? 'Commandes du casque et des mains' : 'Commandes du casque et des manettes';
		this._select.replaceChildren( ...this._entries.map( ( { title, id } ) => new Option( title, id ) ) );
		this._progress.max = this._entries.length;
		this.scenario( this._entries[ 0 ].id );

	}

	setReady( ready ) {

		this._ready = ready;
		this.guide( this._guide );

	}

	guide( { index = 0, running = false, started = false, busy = false } = {} ) {

		this._guide = { index, running, started, busy };
		this._select.disabled = busy || running;
		this._run.disabled = ! this._ready || busy || running;
		this._guideButtons.get( 'start' ).disabled = ! this._ready || started || busy;
		const navigationDisabled = ! this._ready || ! started || busy;
		const last = index >= this._entries.length - 1;
		this._category.disabled = busy || running;
		this._guideButtons.get( 'previous' ).disabled = navigationDisabled || index <= 0;
		this._guideButtons.get( 'next' ).disabled = navigationDisabled || last;
		this._guideButtons.get( 'restart' ).disabled = navigationDisabled;
		const pause = this._guideButtons.get( 'pause' );
		pause.disabled = ! this._ready || ! started || ( ! running && ( busy || last ) );
		pause.textContent = running || ! started ? 'Pause' : 'Reprendre';
		this._progressWrap.hidden = ! started;
		this._progress.value = index + 1;
		this._progressLabel.textContent = `${ index + 1 } / ${ this._entries.length }`;
		this._updateDevices();

	}

	status( message, { error = false } = {} ) {

		this._status.textContent = message;
		this._status.dataset.error = String( error );

	}

	event( type, detail = '' ) {

		const row = this.root.ownerDocument.createElement( 'li' );
		const timestamp = this.root.ownerDocument.createElement( 'span' );
		const name = this.root.ownerDocument.createElement( 'code' );
		timestamp.textContent = `${ ( ( performance.now() - this._openedAt ) / 1000 ).toFixed( 1 ) } s`;
		name.textContent = type;
		row.append( timestamp, name );
		if ( detail ) {
			const context = this.root.ownerDocument.createElement( 'span' );
			context.textContent = detail;
			row.append( context );
		}
		this._journal.prepend( row );
		this._eventPlaceholder.hidden = true;
		if ( this._journal.childElementCount > 30 ) this._journal.lastElementChild.remove();

	}

	setImmersive( active ) {

		this._immersive = active;
		this.desktop.hidden = active;
		this._stereo.hidden = ! active;
		this._mode.textContent = active ? 'Session immersive' : 'Mode bureau';
		this._mode.dataset.immersive = String( active );
		if ( ! active ) this.setFrameAvailable( false );
		this._updateDevices();

	}

	setFrameAvailable( active ) {

		if ( this._frame.hidden !== active ) this._frame.hidden = active;

	}

	setPose( id, pose ) {

		for ( const [ key, input ] of this._devices.get( id ).inputs ) {
			if ( ! Number.isFinite( pose[ key ] ) ) continue;
			const value = Number( pose[ key ].toFixed( 3 ) );
			if ( input.valueAsNumber !== value ) input.value = value;
		}

	}

	setController( hand, { connected = null, tracked = null, grabbing = false } = {} ) {

		const device = this._devices.get( hand );
		const { buttons, state, label, previous } = device;
		if ( previous && previous.connected === connected && previous.tracked === tracked && previous.grabbing === grabbing ) return;
		device.previous = { connected, tracked, grabbing };
		state.textContent = connected === null ? 'Connexion non disponible' : connected
			? tracked === true ? 'Connectée · Suivie' : tracked === false ? 'Connectée · Suivi perdu' : 'Connectée'
			: 'Déconnectée';
		state.dataset.tracked = String( tracked );
		const grip = buttons.get( 'grip' );
		const connection = buttons.get( 'connect' );
		grip.textContent = grabbing ? 'Lâcher' : 'Saisir';
		grip.setAttribute( 'aria-label', `${ label } · ${ grip.textContent }` );
		grip.setAttribute( 'aria-pressed', String( grabbing ) );
		connection.textContent = connected ? 'Déconnecter' : 'Connecter';
		connection.setAttribute( 'aria-label', `${ label } · ${ connection.textContent }` );
		for ( const [ action, button ] of buttons ) {
			button.disabled = action === 'connect' ? connected === null : ! connected;
		}

	}

	setHandMode( active ) {

		if ( this._handsActive === active ) return;
		this._handsActive = active;
		this._handMode.textContent = active ? 'Revenir aux manettes IWER' : 'Activer les mains IWER';
		this._handMode.setAttribute( 'aria-pressed', String( active ) );
		this._updateDevices();

	}

	setHandShape( hand, shape ) {

		const fields = this._hands.get( hand ).shape;
		for ( const [ key, value ] of Object.entries( shape ) ) fields.get( key ).value = value;

	}

	setHandState( hand, state ) {

		const { state: output, tracking } = this._hands.get( hand );
		const label = state?.tracked ? `Suivie · ${state.jointCount}/25 articulations${state.pinching ? ' · Pincement' : ''}`
			: state ? `Suivi indisponible · ${state.jointCount}/25 articulations` : 'En attente de poses';
		if ( output.textContent !== label ) output.textContent = label;
		const tracked = String( state?.tracked ?? null );
		if ( output.dataset.tracked !== tracked ) output.dataset.tracked = tracked;
		const action = state?.tracked === false ? 'Rétablir le suivi' : 'Simuler une perte de suivi';
		if ( tracking.textContent !== action ) tracking.textContent = action;

	}

	_updateDevices() {

		const busy = ! this._ready || this._guide.busy || this._guide.running;
		this._handMode.disabled = busy;
		for ( const [ id, { fieldset } ] of this._devices ) {
			fieldset.disabled = busy || ! this._immersive || ( id.startsWith( 'hand-' ) && ! this._handsActive );
		}

	}

	dispose() {

		this.root.remove();
		this._style.remove();

	}

}
