# Crédits des ressources

Chaque ressource externe (modèle 3D, son, bibliothèque) est listée ici avec sa licence.
Les modèles externes utilisent les licences indiquées ci-dessous. Le volet « Crédits et licences des modèles 3D » de l'accueil reprend leurs attributions.

## Modèles 3D
| Élément | Origine | Licence |
|---|---|---|
| Cœur anatomique (ventricules, oreillettes, gros vaisseaux, coronaires) | Généré par code (`src/scripts/systems/ProceduralHeart.mjs`) | Création du projet |
| Corps humain, cage thoracique et poumons de démonstration | Générés par code (`XrayBody.mjs`, `LungsModel.mjs`) | Création du projet |
| Schémas vasculaires et réseau de branches | Générés par code (`CardiacCircuit.mjs`, `HeartAtlas.mjs`) | Création du projet |
| Poumons, bronches, circulation pulmonaire | Générés par code (`src/scripts/systems/LungsModel.mjs`) | Création du projet |
| Cerveau, cervelet, neurones | Générés par code (`src/scripts/systems/BrainModel.mjs`) | Création du projet |
| Squelette (`skeleton.glb`) | « Skeleton » par Huargenn, https://sketchfab.com/3d-models/skeleton-c5c20626d35e4689b2f2d23c5b262171, simplifié | CC BY 4.0 selon l'attribution du projet. La fiche d'origine n'a pas pu être vérifiée lors de l'audit. |
| Poumons (`lungs.glb`) | « Realistic Human Lungs » par neshallads, https://sketchfab.com/3d-models/realistic-human-lungs-ce09f4099a68467880f46e61eb9a3531, simplifié | CC BY 4.0 |
| Cerveau (`brain.glb`) | « Brain » par maheshshinde777, https://sketchfab.com/3d-models/brain-735ca31a3b22433281e6fa9606792faa, simplifié | CC BY 4.0 |
| Cœur (`heart.glb`) | « Human Heart 3d Model » par Sourav Pan, d'après Biology Notes Online, https://3d.nih.gov/entries/3DPX-022787 (NIH 3D), recentré et réorienté | CC0 1.0 selon l'attribution du projet. Le libellé de licence n'est pas visible dans le texte public de la fiche NIH consultée. |
| Neurone multipolaire (`neuron.glb`) | « Multipolar neuron » par Alain Sorazu, https://sketchfab.com/3d-models/multipolar-neuron-6834b20a2bc6473d85737587a20ff84f, modifié (simplifié, compressé) | CC BY-SA 4.0 |
| Vaisseaux sanguins (`vessels.glb`) | « Angiology » par Z-Anatomy, d'après BodyParts3D, https://sketchfab.com/3d-models/angiology-0caae8f894cc40b69f3f78adf14b9665, modifié (artères et veines seulement, simplifié) | CC BY-SA 4.0 |
| Globule rouge, plaquette, O₂ et CO₂ | Quatre GLB générés par l'équipe (`tools/blender/build_biology.py`), avec des formes de secours dans le code | Création du projet |

Les organes et vaisseaux viennent des fichiers `.glb` de `src/assets/models/`. La simplification et la compression Draco
dépendent du fichier. Le battement, la respiration et la couleur
du sang sont animés par code et par shaders. Les éléments « Générés par code » ci-dessus sont des formes de secours ou des schémas.

**Licence CC BY-SA 4.0** : `vessels.glb` (modifié de « Angiology ») et `neuron.glb` (modifié de « Multipolar neuron ») restent
sous CC BY-SA 4.0 (partage dans les mêmes conditions). Ces deux fichiers ne sont pas couverts par la licence du code du projet,
et les crédits à Z-Anatomy et Alain Sorazu doivent être conservés partout où le projet est partagé.
Attribution amont pour les vaisseaux : [BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html).

## Affiche reconnue en réalité augmentée
`src/assets/markers/affiche.png` : copie de l'affiche du projet (`docs/marketing/affiche.png`), création de l'équipe. Aucune bibliothèque externe ajoutée pour WebXR.

## Sons
Narration de la visite des poumons : fichiers générés avec la voix Windows « Microsoft Hortense » (`src/assets/models/tools/narration/generer-narration.ps1`) ; droits de diffusion à vérifier, ou à remplacer par une voix de l'équipe.
Voix off de la vidéo de démonstration : même voix Windows (`src/assets/models/tools/video/generer-video.mjs`), mêmes réserves ; pas de musique.
Les effets sonores sont synthétisés par code (Web Audio API, `src/scripts/core/AudioManager.mjs`).
La voix des explications est la synthèse vocale du navigateur (Web Speech API, `src/scripts/core/Voice.mjs`).

| Fichier | Titre | Auteur | Licence | Lien |
|---|---|---|---|---|

## Bibliothèques
| Bibliothèque | Licence | Lien |
|---|---|---|
| Three.js (rendu WebGPU, TSL, GLTFLoader, OrbitControls) | MIT | https://threejs.org |
| Décodeur Draco (fourni avec Three.js) | Apache 2.0 | https://github.com/google/draco |
| Vite | MIT | https://vite.dev |