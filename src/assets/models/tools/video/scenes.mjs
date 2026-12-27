/**
 * scenes.mjs — Script de la vidéo de démonstration (5 minutes, voix off, sans musique).
 * Même texte dans docs/marketing/script-video.md. Utilisé par generer-video.mjs.
 *
 * type 'slide' : diapositive (HTML) ; type 'app' : scène filmée dans l'application.
 * actions : [fraction de la durée de la voix, nom de l'action] (voir generer-video.mjs).
 */
export const SCENES = [
	{
		id: '00-titre', type: 'slide', slide: 'title',
		voix: "Inside Human VR. Un voyage à l'intérieur du corps humain, en réalité virtuelle et augmentée, directement dans le navigateur."
	},
	{
		id: '01-accueil', type: 'app', setup: 'home', actions: [ [ 0.55, 'revealGallery' ] ],
		voix: "Notre projet est une application web WebXR, et une application installable qui fonctionne hors ligne. Elle s'ouvre dans un casque de réalité virtuelle ou dans un simple navigateur, sans installation. Le parcours compte trois missions : le cœur, les poumons et le cerveau. Chaque mission réussie débloque la suivante, et la progression est sauvegardée sur l'appareil."
	},
	{
		id: '02-coeur', type: 'app', setup: 'heart', actions: [ [ 0.45, 'heartCircuit' ] ],
		voix: "Première mission : le cœur. Le modèle anatomique bat au rythme d'un cœur au repos, avec une matière de tissu humide qui reflète la lumière. Le schéma de circulation montre le trajet du sang : pauvre en oxygène, en violet, il arrive par la veine cave et traverse le cœur droit vers les poumons ; riche en oxygène, en rouge, il revient au cœur gauche puis repart vers le corps. La mission consiste à suivre ce chemin dans le bon ordre."
	},
	{
		id: '03-poumons', type: 'app', setup: 'lungs', actions: [ [ 0.5, 'lungsInside' ] ],
		voix: "Deuxième mission : les poumons. Ils respirent grâce à un shader qui déforme le vrai modèle : la base descend quand le diaphragme se contracte. À l'intérieur, l'oxygène passe de l'air au sang et le dioxyde de carbone du sang à l'air. Dans la mission, il faut déplacer chaque molécule au bon endroit, à la manette, à la souris ou avec les mains."
	},
	{
		id: '04-visite', type: 'app', setup: 'tour', actions: [ [ 0.4, 'tourChapter3' ] ],
		voix: "Un clic sur les poumons lance une visite guidée commentée, du corps entier jusqu'à l'arbre bronchique et aux alvéoles. Les sous-titres restent affichés, la voix peut être coupée, et en réalité virtuelle les changements de point de vue se font par fondus, pour éviter le mal des transports."
	},
	{
		id: '05-cerveau', type: 'app', setup: 'brain', actions: [ [ 0.33, 'brainNeuron' ], [ 0.68, 'brainReflex' ] ],
		voix: "Troisième mission : le système nerveux. Un message nerveux est une impulsion électrique qui voyage d'un neurone à l'autre. On explore l'encéphale, puis un vrai neurone, puis le réflexe : neurone sensoriel, neurone relais, neurone moteur. Une erreur déclenche un flash rouge et coûte des points."
	},
	{
		id: '06-realite-augmentee', type: 'app', setup: 'ar', actions: [ [ 0.3, 'arPlace' ], [ 0.55, 'arScan' ], [ 0.8, 'arOcclusion' ] ],
		voix: "Avec un téléphone ou un casque compatible, le bouton « Voir sur ma table » passe en réalité augmentée. Un réticule suit les surfaces réelles ; un appui pose le corps humain sur la table, et une ancre le garde en place. Les plans et le maillage de la pièce sont détectés, les molécules rebondissent sur la table, et la profondeur permet à un objet réel de cacher les organes. Aucune image de la caméra n'est enregistrée."
	},
	{
		id: '07-technique', type: 'slide', slide: 'tech',
		voix: "Côté technique : Three.js avec WebGPU, des shaders écrits en TSL pour la respiration, le flux sanguin et l'influx nerveux, un Service Worker pour le mode hors ligne, et les fonctionnalités de la WebXR Device API, testées avec un casque émulé."
	},
	{
		id: '08-fin', type: 'slide', slide: 'end',
		voix: "Merci de votre attention."
	}
];
