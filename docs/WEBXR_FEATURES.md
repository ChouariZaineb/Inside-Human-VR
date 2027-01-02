# WebXR Device API dans Inside Human VR

Les 10 fonctionnalités demandées, leur usage pédagogique, leur prise en charge et leur repli.

## Comment les montrer

1. `npm run dev`, puis `https://localhost:5173/assets/models/sandbox/xr-capabilities.html` : statut réel sur l'appareil, boutons « Tester en VR » et « Tester en AR ».
2. Sur l'accueil : panneau « Capacités de l'appareil » ; bouton **« Voir sur ma table »** (visible seulement si `immersive-ar` est pris en charge).
3. Au casque ou au téléphone : ouvrir l'adresse « Network » affichée par Vite, en **HTTPS** (certificat mkcert).

Paramètres de dépannage : `?nolayers` (désactive les couches), `?depth=gpu` (préfère la profondeur GPU).

## Usage, repli et état

| Fonctionnalité | Sessions | Usage dans le projet | Repli | Code (`src/scripts/xr/features/`) | État |
|---|---|---|---|---|---|
| `hit-test` | AR | Réticule sur la table ou le sol (vert : accepté, rouge : mur) ; un appui pose le corps (50 cm) | Réticule 1 m devant, à 0,75 m ; bouton « Poser devant moi » | `hitTest.mjs` | Testé sur émulateur |
| `anchors` | AR | Le corps reste fixé ; « Replacer », « Retirer » | Position conservée dans l'espace de référence | `anchors.mjs` | Testé sur émulateur |
| `plane-detection` | AR | Contours des plans (horizontal turquoise, vertical orange) ; sol pour les molécules | Pas de contour | `planeDetection.mjs` | Testé sur émulateur |
| `mesh-detection` | AR | « Plans et pièce » : fil de fer discret ; les molécules rebondissent dessus | Pas de collision avec la pièce | `meshDetection.mjs` | Testé sur émulateur |
| `depth-sensing` | AR | Les objets réels cachent les organes (occlusion), sources CPU et GPU | Pas d'occlusion | `depthSensing.mjs` | Testé sur émulateur (CPU et GPU) |
| `light-estimation` | AR | La lumière de la pièce éclaire les organes | Éclairage du thème | `lightEstimation.mjs` | **Interface factice seulement** |
| `hand-tracking` | VR, AR | Articulations affichées ; pincer sélectionne (organes, boutons) | Manettes, puis souris | `handTracking.mjs` | Testé sur émulateur |
| `dom-overlay` | AR | Boutons, légende et visite en HTML par-dessus la caméra (téléphone) | Panneaux 3D (casque) | `domOverlay.mjs` | **Interface factice seulement** |
| `image-tracking` | AR | L'affiche du projet fait apparaître les poumons | Bouton « Poumons (manuel) » | `imageTracking.mjs` | **Interface factice seulement** |
| `layers` | VR, AR | Sous-titres, légende et panneaux en couches nettes | Panneaux 3D dans la scène | `layers.mjs` | **Interface factice seulement** |

« Testé sur émulateur » : Meta Quest 3 simulé par `iwer`, avec la pièce virtuelle de `src/scripts/tests/e2e/room.mjs`.
« Interface factice seulement » : l'émulateur ne simule pas la fonction ; le test vérifie que notre code s'exécute sans erreur, **pas** que la fonction marche.
**Aucune fonctionnalité n'a encore été essayée sur un casque ou un téléphone réel.**

## Prise en charge attendue (à confirmer sur les appareils)

Indications d'après la documentation des navigateurs ; la page de diagnostic fait foi.

| Fonctionnalité | Meta Quest Browser | Chrome Android (ARCore) | Émulateur `iwer` |
|---|---|---|---|
| `hit-test`, `anchors` | oui | oui | oui |
| `plane-detection` | oui (pièce scannée) | derrière un drapeau | oui |
| `mesh-detection` | oui (pièce scannée) | non | oui |
| `depth-sensing` | oui (GPU) | oui (CPU) | oui |
| `light-estimation` | non garanti | oui | non |
| `hand-tracking` | oui | non | oui |
| `dom-overlay` | non | oui | non |
| `image-tracking` | non | derrière un drapeau | non |
| `layers` | oui | non | non |

## Architecture

- `core/XRManager.mjs` : session VR ou AR ; `local-floor` obligatoire, tout le reste facultatif ; émet `XR_SESSION_STARTED/ENDED` et `XR_FEATURE_ENABLED/UNAVAILABLE` à partir de `session.enabledFeatures`.
- `core/XRPresenter.mjs` : rendu WebGPU copié dans la couche du casque ; fond transparent en AR ; couche de projection si `layers` est accordé, sinon `XRWebGLLayer`.
- `xr/XRCapabilities.mjs` : catalogue des 10 fonctionnalités, détection, options de session.
- `xr/ARExperience.mjs` : déroulé « Voir sur ma table ».

### Choix du moteur : WebGPU conservé

Le gestionnaire XR de Three.js r187 gère WebXR en WebGPU seulement avec `XRGPUBinding`, encore expérimental. Le projet rend en WebGPU puis **copie** l'image dans une couche WebGL ; ce contexte WebGL sert aussi aux couches et à la lecture de la profondeur GPU. Aucune scène n'est dessinée en WebGL, il n'a donc pas été nécessaire de basculer le moteur sur WebGL 2.

## Confidentialité

Les images de la caméra, la profondeur, les plans et le maillage **restent sur l'appareil**, le temps de la session. Rien n'est enregistré ni envoyé. Cette mention est affichée dans l'interface AR et sur la page de diagnostic.

## Limites connues

- Performances non mesurées sur casque : le corps complet compte environ 900 000 triangles (squelette surtout). L'AR n'affiche pas l'intérieur des poumons (alvéoles) pour alléger la scène ; la cible de 72 i/s reste à vérifier.
- La circulation animée dans les vaisseaux n'est pas construite : l'AR montre les vaisseaux et des molécules qui sortent de la bouche.
- En AR, la visite commentée reprend les textes et la voix de la visite des poumons et met en évidence les organes ; elle n'a pas les trajectoires de caméra de la version VR.
- Suivi d'image : la largeur imprimée attendue de l'affiche est 42 cm (`POSTER` dans `XRCapabilities.mjs`). La copie utilisée est `assets/markers/affiche.png`.
