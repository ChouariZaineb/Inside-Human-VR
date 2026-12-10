# Suivi des mains par webcam — phase 7

## Périmètre

Ce mode bureau facultatif utilise MediaPipe Tasks Vision (Hand Landmarker). Ce n'est pas WebXR Hand Input : le suivi par casque, ses 25 articulations et la démonstration IWER demeurent distincts. Aucune modification du dépôt distant n'est nécessaire pour le tester.

## Utilisation

1. Depuis la racine, `npm run dev:local` (ou `node .\src\assets\models\tools\dev-local.mjs`).
2. Dans Chrome, ouvrir `http://127.0.0.1:5180/` (pas `?demoXR=1`). Cliquer sur « Activer le suivi des mains », puis autoriser la caméra.
3. Attendre le chargement du modèle. Placer une main bien éclairée devant la caméra, avec les doigts visibles. Le panneau affiche les repères, l'état du geste et la cadence d'inférence.
4. Viser en déplaçant l'index. Ouvrir la main avant de pincer. Pincer puis relâcher pour sélectionner. Pour un objet saisissable, pincer, déplacer la main, ouvrir pour déposer. Le bouton « Recentrer l’index » permet d'ajuster la zone active.
5. Cocher « Saisir / orienter les organes » pour privilégier la saisie d'un organe manipulable plutôt que l'ouverture de son niveau. Deux paumes ouvertes et écartées permettent un zoom progressif de la caméra ; rapprocher les paumes inverse le zoom. Les commandes anatomiques de zoom et rotation existantes restent sélectionnables avec le geste.
6. Échap, la croix ou « Clavier et souris » arrêtent la caméra. Une page masquée, une entrée en VR, une erreur ou une déconnexion arrêtent également le suivi. Ne pas utiliser d'émulateur XR pour ce test bureau.

Le premier démarrage exige Internet : le module ES MediaPipe Tasks Vision 0.10.21 et WASM proviennent de jsDelivr, le modèle Hand Landmarker float16 version 1 de Google. Ce choix de version et ces URL n'ont pas été vérifiés sur le réseau dans l'environnement de préparation de cette correction. Le projet suit déjà une architecture CDN pour Three.js ; aucune modification de package.json ou du lockfile n'est nécessaire. Une indisponibilité du CDN ou du modèle donne un message d'erreur et arrête la caméra. La caméra ne transmet pas ses images à une API distante dans le code d'intégration ; l'inférence est locale, sans microphone ni enregistrement. Ce mode ne garantit pas l'accès hors ligne aux composants MediaPipe.

## Architecture

`main.mjs` importe `WebcamDesktop` uniquement au clic. `WebcamHandTracking` gère `getUserMedia`, la permission, le choix du périphérique, le chargement tardif du détecteur et sa fermeture. Le détecteur utilise CPU par défaut, avec une cadence limitée à 20 inférences/s et un flux idéal de 640 × 480 ; le rendu reste WebGPU. Le traitement MediaPipe est synchrone sur le fil principal dans cette version ; un Worker est une amélioration possible si les mesures sur PC montrent un ralentissement. `WebcamHandGestures` filtre les repères image et produit des intentions ; `WebcamDesktop` transforme la position calibrée en coordonnées NDC et délègue les interactions à `Interaction.mjs`. `WebcamHandView` affiche l'aperçu miroir, les segments, le curseur, les états et les mesures.

La distance pouce-index est normalisée par la taille apparente de la paume, en tenant compte du rapport largeur/hauteur. Les seuils de fermeture et d'ouverture sont respectivement 0,22 et 0,36 (sans unité) avec temporisation et hystérésis. Les positions sont lissées. La profondeur de saisie est une estimation de profondeur à partir de la taille apparente de la paume, bornée ; ce n'est pas une position métrique 3D reconstruite. Le pincement nécessite une ouverture initiale ou après interruption. Une pose invalide, un changement de source ou une absence prolongée de données invalide le pointeur et annule la prise via la logique de mission existante. Le lâcher volontaire, lui, appelle les règles de dépôt existantes.

## Validation à effectuer

- `node --test src/scripts/tests/webcam*.test.mjs` (tests de gestes sur repères synthétiques et doubles de caméra/détecteur).
- `npm test` avec les dépendances installées, sous la version Node déclarée par le projet.
- Avec `INSIDE_HUMAN_LOCAL=1` et `HEADLESS=1`, exécuter la suite Playwright existante, dont `webcam-hands.spec.mjs`. Les nouveaux scénarios utilisent des repères synthétiques et un flux généré, pas une vraie webcam.
- Essai manuel : autorisation, repères en direct, sélection d'un bouton du cœur, sélection des zones anatomiques, rotation/zoom, saisie et dépôt dans les poumons, perte de suivi sans score, fermeture et voyant caméra éteint, retour au bureau, puis régression de la démonstration XR.

Résultats de la préparation : 12/12 tests webcam réussis sous Node 22.16.0. La tentative globale donne 27 tests réussis et 5 fichiers de tests qui ne se chargent pas faute du paquet `iwer` dans l'archive (node_modules exclu). La validation Chrome locale dans l'environnement de préparation a été bloquée à la navigation par une politique administrateur. Les nouveaux scénarios Playwright, le build Vite et le modèle MediaPipe réel n'ont pas été exécutés/validés ici. Les six phases précédentes ne sont pas réputées revalidées par ces résultats. Le mode doit être validé sur le PC avant publication.
