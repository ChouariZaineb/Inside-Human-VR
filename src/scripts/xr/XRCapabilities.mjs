/**
 * XRCapabilities.mjs — Les 10 fonctionnalités de la WebXR Device API demandées pour le projet,
 * leur usage pédagogique, et la détection de ce que l'appareil sait réellement faire.
 *
 * Trois niveaux de réponse, du moins sûr au plus sûr :
 *   1. « API présente » : le navigateur connaît l'interface (ex. window.XRHand). Ne garantit rien sur l'appareil.
 *   2. « mode pris en charge » : navigator.xr.isSessionSupported('immersive-vr' | 'immersive-ar').
 *   3. « active » : une session de test est ouverte avec la fonctionnalité en optionalFeatures, puis
 *      session.enabledFeatures dit si elle a vraiment été accordée. C'est la seule preuve fiable ;
 *      elle demande un geste de l'utilisateur (clic) et un appareil XR (casque, téléphone, émulateur).
 *
 * Confidentialité : aucune image de caméra, profondeur, plan ou maillage n'est enregistré ni envoyé ;
 * ces données restent sur l'appareil, le temps de la session.
 */

/**
 * Catalogue : identifiant WebXR, nom, sessions concernées, usage dans le projet, repli.
 * `api` : interfaces dont la présence indique que le navigateur connaît la fonctionnalité.
 */
export const XR_FEATURES = Object.freeze( [
	{
		id: 'hit-test', nom: 'Hit-test', modes: [ 'immersive-ar' ], api: [ 'XRHitTestSource' ],
		usage: 'Réticule qui suit la table ou le sol ; un clic pose le corps humain (40 à 60 cm).',
		repli: 'Pose devant l\'utilisateur, à 1 m, à hauteur de table.'
	},
	{
		id: 'anchors', nom: 'Ancres', modes: [ 'immersive-ar' ], api: [ 'XRAnchor' ],
		usage: 'Le modèle posé reste fixé à la table pendant toute la session ; on peut le replacer ou le retirer.',
		repli: 'Position mémorisée dans l\'espace de référence (peut dériver légèrement).'
	},
	{
		id: 'light-estimation', nom: 'Estimation de la lumière', modes: [ 'immersive-ar' ], api: [ 'XRLightProbe' ],
		usage: 'L\'éclairage des organes suit la lumière réelle de la pièce.',
		repli: 'Éclairage du thème du projet.'
	},
	{
		id: 'depth-sensing', nom: 'Profondeur', modes: [ 'immersive-ar' ], api: [ 'XRDepthInformation' ],
		usage: 'Occlusion : une main ou le bord de la table passe devant les organes virtuels.',
		repli: 'Rendu sans occlusion (les organes restent toujours au premier plan).'
	},
	{
		id: 'hand-tracking', nom: 'Suivi des mains', modes: [ 'immersive-vr', 'immersive-ar' ], api: [ 'XRHand' ],
		usage: 'Pincer les doigts pour choisir un organe, un vaisseau ou un chapitre ; mains affichées discrètement.',
		repli: 'Manettes (gâchette), puis souris en mode bureau.'
	},
	{
		id: 'dom-overlay', nom: 'Interface HTML superposée', modes: [ 'immersive-ar' ], api: [ 'XRDOMOverlayState' ],
		usage: 'Sur téléphone, les sous-titres, la légende et les boutons de la visite restent en HTML par-dessus la caméra.',
		repli: 'Panneau 3D de la visite (casques sans interface HTML).'
	},
	{
		id: 'plane-detection', nom: 'Détection des plans', modes: [ 'immersive-ar' ], api: [ 'XRPlane' ],
		usage: 'Contours de la table, du sol et des murs : seuls les plans horizontaux acceptent le modèle.',
		repli: 'Hit-test seul, sans contour de plan.'
	},
	{
		id: 'mesh-detection', nom: 'Maillage de la pièce', modes: [ 'immersive-ar' ], api: [ 'XRMesh' ],
		usage: 'Les globules et molécules rebondissent sur les objets réels ; « scan de la pièce » discret.',
		repli: 'Pas de collision avec la pièce (maillage masqué).'
	},
	{
		id: 'image-tracking', nom: 'Suivi d\'image', modes: [ 'immersive-ar' ], api: [ 'XRImageTrackingResult' ],
		usage: 'Quand l\'appareil voit l\'affiche du projet, les poumons apparaissent dessus.',
		repli: 'Bouton « Placer manuellement ».'
	},
	{
		id: 'layers', nom: 'Couches (layers)', modes: [ 'immersive-vr', 'immersive-ar' ], api: [ 'XRWebGLBinding', 'XRQuadLayer' ],
		usage: 'Sous-titres, légende et panneau de la visite en couche WebXR : texte net dans le casque.',
		repli: 'Panneau texturé dans la scène 3D.'
	}
] );

/** Affiche du projet, cible du suivi d'image (largeur réelle imprimée, en mètres). */
export const POSTER = { url: 'assets/markers/affiche.png', widthInMeters: 0.42 };

/** Vrai si toutes les interfaces de la fonctionnalité existent dans ce navigateur. */
export function apiPresent( feature ) {

	return feature.api.every( ( name ) => typeof globalThis[ name ] !== 'undefined' );

}

/**
 * Modes de session pris en charge par l'appareil (répond en moins de `timeout` ms).
 * @returns {Promise<{ xr: boolean, 'immersive-vr': ?boolean, 'immersive-ar': ?boolean }>}
 */
export async function detectModes( timeout = 3000 ) {

	const result = { xr: 'xr' in navigator, 'immersive-vr': false, 'immersive-ar': false };
	if ( ! result.xr ) return result;
	await Promise.all( [ 'immersive-vr', 'immersive-ar' ].map( async ( mode ) => {

		const timer = new Promise( ( resolve ) => setTimeout( () => resolve( null ), timeout ) );
		try {

			result[ mode ] = await Promise.race( [ navigator.xr.isSessionSupported( mode ), timer ] );

		} catch {

			result[ mode ] = false;

		}

	} ) );
	return result;

}

/**
 * Options de session : `local-floor` obligatoire, tout le reste facultatif (jamais d'échec à cause
 * d'une fonctionnalité absente). Les dictionnaires exigés par certaines fonctionnalités sont fournis.
 * @param {string[]} features - Identifiants voulus (facultatifs).
 * @param {{ overlayRoot?: Element, trackedImages?: { image: ImageBitmap, widthInMeters: number }[] }} [extra]
 */
export function sessionInit( features, { overlayRoot = null, trackedImages = null } = {} ) {

	const init = { requiredFeatures: [ 'local-floor' ], optionalFeatures: [ ...features ] };
	if ( features.includes( 'dom-overlay' ) && overlayRoot ) init.domOverlay = { root: overlayRoot };
	if ( features.includes( 'depth-sensing' ) ) {

		init.depthSensing = { usagePreference: [ 'cpu-optimized', 'gpu-optimized' ], dataFormatPreference: [ 'luminance-alpha', 'float32' ] };

	}
	if ( features.includes( 'image-tracking' ) && trackedImages?.length ) init.trackedImages = trackedImages;
	return init;

}

/**
 * Session de test : on demande les fonctionnalités, on lit celles qui sont accordées, on referme.
 * À appeler depuis un clic. Aucune image ni donnée de capteur n'est lue.
 * @param {'immersive-vr'|'immersive-ar'} mode
 * @param {string[]} features
 * @returns {Promise<{ ok: boolean, enabled: string[], error?: string }>}
 */
export async function probeSession( mode, features, extra = {} ) {

	if ( ! ( 'xr' in navigator ) ) return { ok: false, enabled: [], error: 'WebXR absent (navigateur, ou page non sécurisée : HTTPS requis)' };
	let session = null;
	try {

		session = await navigator.xr.requestSession( mode, sessionInit( features, extra ) );
		// enabledFeatures : liste officielle des fonctionnalités accordées (absente des navigateurs anciens).
		const enabled = session.enabledFeatures ? [ ...session.enabledFeatures ] : [];
		return { ok: true, enabled };

	} catch ( error ) {

		return { ok: false, enabled: [], error: error.message || String( error ) };

	} finally {

		await session?.end().catch( () => {} );

	}

}

/** Charge l'affiche du projet pour le suivi d'image (null si indisponible). */
export async function loadPoster( base = import.meta.env?.BASE_URL ?? './' ) {

	try {

		const blob = await ( await fetch( `${base}${POSTER.url}` ) ).blob();
		return { image: await createImageBitmap( blob ), widthInMeters: POSTER.widthInMeters };

	} catch {

		return null;

	}

}
