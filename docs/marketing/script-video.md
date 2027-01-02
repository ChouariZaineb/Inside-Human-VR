# Vidéo de démonstration — script (voix off, sans musique)

Vidéo : `docs/marketing/video/inside-human-vr-demo.mp4` (1280×720, 30 i/s, 2:58).
Elle est **filmée automatiquement dans le vrai jeu** par `src/assets/models/tools/video/generer-video.mjs` ; le texte de la voix off est dans `src/assets/models/tools/video/scenes.mjs` (ce tableau en est la copie). **Pas de musique** ; diapositive de garde au début.

| # | Temps | Image | Voix off |
|---|-------|-------|----------|
| 0 | 0:00–0:10 | Diapositive de garde : titre, sous-titre, noms de l'équipe, Sup'Com. | « Inside Human VR. Un voyage à l'intérieur du corps humain, en réalité virtuelle et augmentée, directement dans le navigateur. » |
| 1 | 0:10–0:36 | Écran d'accueil de l'application : les trois missions, puis la galerie des organes. | « Notre projet est une application web WebXR, et une application installable qui fonctionne hors ligne. Elle s'ouvre dans un casque de réalité virtuelle ou dans un simple navigateur, sans installation. Le parcours compte trois missions : le cœur, les poumons et le cerveau. Chaque mission réussie débloque la suivante, et la progression est sauvegardée sur l'appareil. » |
| 2 | 0:36–1:05 | Mission du cœur : le modèle 3D bat, puis le schéma de la circulation (sang violet / rouge). | « Première mission : le cœur. Le modèle anatomique bat au rythme d'un cœur au repos, avec une matière de tissu humide qui reflète la lumière. Le schéma de circulation montre le trajet du sang : pauvre en oxygène, en violet, il arrive par la veine cave et traverse le cœur droit vers les poumons ; riche en oxygène, en rouge, il revient au cœur gauche puis repart vers le corps. La mission consiste à suivre ce chemin dans le bon ordre. » |
| 3 | 1:05–1:29 | Mission des poumons : respiration du modèle, puis vue intérieure (alvéole, échanges O₂ / CO₂). | « Deuxième mission : les poumons. Ils respirent grâce à un shader qui déforme le vrai modèle : la base descend quand le diaphragme se contracte. À l'intérieur, l'oxygène passe de l'air au sang et le dioxyde de carbone du sang à l'air. Dans la mission, il faut déplacer chaque molécule au bon endroit, à la manette, à la souris ou avec les mains. » |
| 4 | 1:29–1:47 | Visite guidée des poumons : chapitre 3, sous-titres affichés. | « Un clic sur les poumons lance une visite guidée commentée, du corps entier jusqu'à l'arbre bronchique et aux alvéoles. Les sous-titres restent affichés, la voix peut être coupée, et en réalité virtuelle les changements de point de vue se font par fondus, pour éviter le mal des transports. » |
| 5 | 1:47–2:09 | Mission du système nerveux : encéphale, neurone 3D, puis la chaîne du réflexe. | « Troisième mission : le système nerveux. Un message nerveux est une impulsion électrique qui voyage d'un neurone à l'autre. On explore l'encéphale, puis un vrai neurone, puis le réflexe : neurone sensoriel, neurone relais, neurone moteur. Une erreur déclenche un flash rouge et coûte des points. » |
| 6 | 2:09–2:38 | Réalité augmentée (casque Quest 3 émulé, pièce de synthèse) : réticule, corps posé sur la table, plans détectés, occultation par la profondeur. | « Avec un téléphone ou un casque compatible, le bouton « Voir sur ma table » passe en réalité augmentée. Un réticule suit les surfaces réelles ; un appui pose le corps humain sur la table, et une ancre le garde en place. Les plans et le maillage de la pièce sont détectés, les molécules rebondissent sur la table, et la profondeur permet à un objet réel de cacher les organes. Aucune image de la caméra n'est enregistrée. » |
| 7 | 2:38–2:55 | Diapositive technique : Three.js WebGPU, TSL, Service Worker, WebXR Device API. | « Côté technique : Three.js avec WebGPU, des shaders écrits en TSL pour la respiration, le flux sanguin et l'influx nerveux, un Service Worker pour le mode hors ligne, et les fonctionnalités de la WebXR Device API, testées avec un casque émulé. » |
| 8 | 2:55–2:58 | Diapositive finale : lien du dépôt, équipe, mention de relecture scientifique. | « Merci de votre attention. » |

## Refaire la vidéo
Voir `docs/TACHES_YESSMINE.md` (section « Refaire la vidéo »). Pour une seule scène : `--seulement=02-coeur`.

## Voix off
- Par défaut : voix Windows « Microsoft Hortense » (synthèse locale). **Droits de diffusion à vérifier** avant une publication.
- Pour enregistrer votre propre voix : un fichier par scène (`00-titre.wav`, `01-accueil.wav`, …) dans un dossier, puis `--voix=dossier`. La durée de chaque scène suit alors la durée de chaque enregistrement.
- Enregistrer dans une pièce calme (Audacity), lire le texte ci-dessus sans le modifier.

## Vérifications
- Tous les faits viennent de `src/assets/missions/missions.json` (relu par l'équipe ; relecture par un enseignant à faire).
- Aucune image, aucun son et aucun texte externe ; aucune image de caméra (la pièce de la scène 6 est une pièce de synthèse de l'émulateur).
