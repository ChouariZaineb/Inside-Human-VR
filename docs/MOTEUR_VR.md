# Le moteur et la VR (partie de Chouari Zaineb)

Ce document explique chaque fichier du moteur : ce qu'il fait, comment il le fait et pourquoi.

| Fichier | En une phrase |
|---|---|
| `vite.config.mjs` | Configure l'outil de développement Vite |
| `src/scripts/main.mjs` | Assemble toutes les pièces et lance l'application |
| `src/scripts/core/Renderer.mjs` | Crée la scène, la caméra, les lumières et le WebGPURenderer |
| `src/scripts/core/Engine.mjs` | L'API centrale que tout le monde utilise, et la boucle de rendu |
| `src/scripts/core/XRManager.mjs` | Gère la session et associe les sources WebXR aux deux emplacements de manette |
| `src/scripts/core/XRPresenter.mjs` | Rend les vues XR actives en WebGPU et copie l'image dans la couche de présentation |
| `src/scripts/core/XRDiagnostics.mjs` | Affiche et exporte les données de diagnostic avec `?debugXR=1` |
| `src/scripts/core/DesktopControls.mjs` | Le mode bureau : regarder à la souris, viser au réticule |
| `src/scripts/systems/Interaction.mjs` | Savoir ce que l'utilisateur vise et sélectionne (raycasting) |
| `src/scripts/systems/Teleport.mjs` | Se déplacer par téléportation, avec un fondu au noir |
| `src/scripts/systems/Manipulation.mjs` | Joysticks : tourner sur soi, faire tourner et approcher l'objet tenu |
| `src/scripts/scenes/BodyScene.mjs` | La scène de départ : le corps humain |
| `src/scripts/core/LevelManager.mjs` | Charge un niveau à la fois et passe de l'un à l'autre |
| `src/scripts/levels/LungsLevel.mjs` | Le niveau 2 : les poumons et les échanges gazeux |
| `src/scripts/debug/TestScene.mjs` | Une scène de test du moteur, sans modèle |
| `src/scripts/pwa.mjs`, `src/sw.mjs`, `src/manifest.webmanifest` | La Progressive Web App : installation, hors ligne, badge de connexion |

---

## 1. `vite.config.mjs` : la configuration

**Vite** est l'outil qui lance le serveur de développement (`npm run dev`) et fabrique la version finale (`npm run build`).

| Réglage | Explication |
|---|---|
| `base: './'` | Les chemins sont relatifs : le site marche aussi dans un sous-dossier, comme sur GitHub Pages. |
| Plugin `inside-human-three-cdn` et carte d’importation HTML | Réécrivent et résolvent les imports de Three.js vers la même version `0.187.0` sur jsDelivr. |
| `target: 'esnext'` | On produit du JavaScript moderne : WebGPU n'existe de toute façon que dans les navigateurs récents. |
| `server.https` | Active le HTTPS lorsque le projet trouve les deux fichiers PEM correspondant au certificat et à sa clé dans `certs/` ou `certificates/`. |

## 2. `src/scripts/main.mjs` : l'assemblage

C'est le point d'entrée, chargé par `src/index.html`. Il crée les objets dans l'ordre :

1. `new Engine(...)` puis `await engine.init()` : le moteur et le renderer.
2. `new XRManager(engine, bouton)` puis `xr.init()` : la VR (vérification en parallèle, sans bloquer).
3. `new DesktopControls(engine, réticule)` : le mode bureau, relié au bouton « Mode bureau ».
4. `new Interaction(engine, xr, desktop)` et `new Teleport(engine, interaction)` : les systèmes.
5. Il cache l'écran d'accueil quand on entre en VR ou en mode bureau, et le réaffiche en sortant.
6. Il charge `createBodyScene(...)`, ou `createTestScene(...)` si l'adresse contient `?test`.
7. En développement seulement : un compteur d'images/s et `window.app` pour déboguer dans la console.
8. `engine.start()` lance la boucle.

`await` au niveau du module (« top-level await ») est possible grâce à `target: 'esnext'`.

## 3. `src/scripts/core/Renderer.mjs` : le rendu

**Ce qu'il crée :**
- `scene` : la scène 3D, avec une couleur de fond.
- `camera` : une `PerspectiveCamera` (champ de vision 70°, `near` = 0,01 m car on est miniaturisé, `far` = 200 m), placée à 1,6 m (hauteur des yeux).
- une `HemisphereLight` et deux `DirectionalLight` pour l’éclairage commun.
- le **`WebGPURenderer`** : `antialias` (bords lisses), `pixelRatio` limité à 2 en mode bureau. Son gestionnaire XR intégré est désactivé (`xr.enabled = false`) : la VR passe par `XRManager` et `XRPresenter`.

**Points importants :**
- `await renderer.init()` : WebGPU s'initialise de façon **asynchrone** (il faut demander la carte graphique). La console affiche `[Renderer] Backend : WebGPU`.
- **WebGPU obligatoire** : le `WebGPURenderer` de Three.js sait repasser tout seul sur WebGL 2 quand le navigateur n'a pas WebGPU. Nous refusons ce repli : si `navigator.gpu` n'existe pas, ou si le backend obtenu n'est pas WebGPU, `init()` lève une erreur, et `main.mjs` l'affiche sur l'écran d'accueil en bloquant les boutons.
- `render()` : mode bureau, une caméra, via `DirectRenderPipeline`.
- `renderStereo(arrayCamera)` transmet au renderer WebGPU une sous-caméra par vue active valide, avec sa projection et son viewport.
- `setXRSize(l, h)` / `restoreSize()` : en VR, le canvas prend la taille de l'image du casque (pixel ratio 1) ; on revient à la taille de la fenêtre en sortant.

## 4. `src/scripts/core/Engine.mjs` : l'API centrale

C'est une **façade** : une seule entrée simple pour tout le moteur.

| Membre | Rôle |
|---|---|
| `engine.scene`, `engine.camera`, `engine.renderer` | Accès aux objets du rendu |
| `engine.player` | Un `Group` qui contient la caméra et les manettes. **On déplace le joueur en déplaçant ce groupe**, car en VR la position de la caméra est imposée par le casque. |
| `engine.onUpdate(cb)` | Enregistre une fonction appelée à chaque image avec `(delta, elapsed)`. Renvoie une fonction pour se désabonner. |
| `engine.isVR()` | Vrai pendant une session VR (`engine.xrActive`, mis à jour par `XRManager`). |
| `engine.step(t)` | Met à jour la logique d'une image (toutes les fonctions `onUpdate`). Appelé par la boucle du bureau ET par celle du casque. |
| `engine.renderStereo(cam)` | Rendu VR des vues actives (voir `Renderer`). |
| `engine.pauseDesktopLoop(oui/non)` | Arrête la boucle de la fenêtre pendant la VR, la relance après. |
| `engine.resetCameraPose()` | Remet la caméra à 1,6 m, regard droit devant (en sortie de VR). |
| `engine.start()` | Lance la boucle du mode bureau avec `setAnimationLoop`. |

**La boucle**, à chaque image :
1. `Timer` calcule `delta` (temps depuis l'image précédente) et `elapsed` (temps total).
2. `delta` est **borné entre 0 et 0,1 s** : au premier affichage, il pouvait être légèrement négatif (ce qui faisait planter l'animation du sang), et après une pause il peut être énorme.
3. Toutes les fonctions `onUpdate` sont appelées (`step`).
4. La scène est dessinée : `render()` en bureau, `renderStereo()` en VR.

En mode bureau, le moteur utilise `setAnimationLoop`. En VR, il suspend cette boucle et utilise les callbacks
`session.requestAnimationFrame` pour appeler `step` puis `renderStereo` lorsque les poses et les vues sont valides.

## 5. `src/scripts/core/XRManager.mjs` : la session VR avec l'API WebXR Device

**Vérification du support (`init`)** :
- Si `navigator.xr` n'existe pas, la VR est impossible (navigateur non compatible ou page non sécurisée).
- `navigator.xr.isSessionSupported('immersive-vr')` demande si un casque est disponible. Cette promesse pouvait ne jamais répondre : on la met en **course** (`Promise.race`) avec un minuteur de 3 secondes.
- L'événement `devicechange` relance la vérification si un casque (ou l'émulateur) apparaît plus tard.

**Démarrer la VR (`enter`)** :
1. Quand le moteur est prêt, le clic demande `immersive-vr` avec `local-floor` obligatoire. Le bouton est désactivé pendant les transitions.
2. La session suspend la boucle bureau et confie l'affichage à `XRPresenter`. `firstframe` indique que la première image a été copiée dans la couche XR.
3. En fin de session (`end`), les prises en cours sont annulées, les écouteurs et les ressources XR sont libérés et le bureau reprend.

**Les manettes** :
- Deux emplacements dans `engine.player` suivent les téléportations. L'identité de `XRInputSource` déduplique les notifications. Les mains gauche et droite ont chacune un emplacement préféré. Au retrait d'une source, une source encore présente peut reprendre l'emplacement libre.
- `targetRaySpace` donne le rayon et `gripSpace` donne la pose du modèle de manette. Les poses sont calculées dans le repère actif. Une pose perdue invalide le pointeur et annule la prise.
- `selectstart` arme la sélection, `select` la déclenche une fois et `selectend` termine le geste. `squeezestart` tente la prise, `squeeze` effectue le lâcher et `squeezeend` annule une prise qui reste active. La sélection, la saisie et le lâcher lisent la pose dans le `XRInputSourceEvent.frame` associé.

Une session masquée ou défocalisée suspend le rendu applicatif et les interactions jusqu'au retour d'une pose visible. Un `reset` du repère annule les interactions en cours et compense le changement d'origine quand le navigateur fournit une transformation. Une perte du contexte WebGL du casque termine l'immersion et rend le bureau. La perte du périphérique WebGPU commun demande de recharger la page.

Le bouton « Quitter la VR » est disponible dans la scène et dans la page miroir. Dans le miroir, il est accessible au clavier et Échap demande aussi la sortie. Le menu système du casque permet également de terminer la session.

**Fonctionnalités négociées en option.** `hand-tracking` permet d'utiliser une main lorsque le navigateur l'expose comme un `tracked-pointer` avec des événements standards. Les articulations, les modèles de mains et les gestes dédiés sont hors périmètre. `bounded-floor` peut être accordé à la session. L'application utilise `local-floor` et ne lit pas `boundsGeometry`.

## 6. `src/scripts/core/DesktopControls.mjs` : le mode bureau

- `PointerLockControls` (addon de Three.js) : la souris est **capturée** par la page et oriente le regard. Échap la libère (comportement du navigateur).
- Un **réticule** (petit point au centre de l'écran) sert de viseur.
- **Clic gauche** : émet `select`. **Clic droit maintenu** : émet `grabstart`, puis `grabend` au relâchement (saisir un objet, comme le grip en VR). Le menu contextuel du navigateur est bloqué pendant la capture.
- `setEnabled(false)` désactive tout pendant la VR.
- `lock()` doit être appelé depuis un clic de l'utilisateur : c'est une règle de sécurité du navigateur.

## 7. `src/scripts/systems/Interaction.mjs` : viser et sélectionner

**Le raycasting** : on lance un rayon invisible et on cherche le premier objet touché.
- En VR : un rayon par manette (`raycaster.setFromXRController(controller)`).
- En bureau : un rayon depuis le centre de l'écran (`raycaster.setFromCamera(centre, camera)`).

C'est le **patron Strategy** : la même logique avec deux sources d'entrée différentes.

**À chaque image (`update`)** :
1. Pour chaque pointeur actif, on lance le rayon sur les objets enregistrés.
2. On compare avec l'image précédente : début de survol → `onHover({ hovered: true })`, fin → `onHover({ hovered: false })`.
3. Par défaut, l'objet survolé s'allume (couleur `emissive` du matériau).
4. En VR, la ligne du rayon s'arrête sur l'objet touché.

**La sélection.** En VR, le rayon de l'événement recalcule l'intersection à l'instant de l'action. En bureau, la sélection utilise le réticule. Dans les deux cas, la cible reçoit `onSelect({ object, point, source })`.

**La saisie (grab)** :
- Un objet enregistré avec `grabbable: true` peut être saisi : bouton **grip** en VR (`squeezestart`), **clic droit maintenu** en bureau.
- L'objet visé est accroché à la manette (ou à la caméra) avec `holder.attach(objet)`, qui garde sa position dans le monde : il suit la main.
- Une seule source peut tenir un objet. Après un lâcher terminé, `onRelease({ object, position })` reçoit sa position dans le monde.
- Si la prise est annulée, l'objet retrouve son parent et sa transformation locale d'origine. `onCancel` rétablit l'état du niveau sans déclencher de dépôt ni de score.

**API** — `addSelectable(objet, { onHover, onSelect, highlight, grabbable, canGrab, onGrab, onRelease, onCancel })`, `removeSelectable(objet)`, `clear()`, `isHeld(objet)`.
Un objet enregistré l'est avec tous ses enfants : viser un enfant compte comme viser le parent.

## 8. `src/scripts/systems/Teleport.mjs` : se déplacer

- `setPoints([{ position, rotationY }])` crée un **disque bleu** au sol pour chaque point et l'enregistre dans `Interaction`.
- Viser un disque le fait grossir et tourner ; le sélectionner lance `teleportTo(point)`.
- Une sphère autour de la caméra devient opaque en 0,15 s. En VR, le déplacement attend la soumission d'une image au noir à la couche XR. Le fondu se relève après le saut. Un changement de niveau ou une interruption annule le saut en attente.
- **Déplacement (`_move`)**. Le moteur déplace `engine.player` et compense le décalage horizontal de la tête pour rejoindre le point visé, en conservant la hauteur dans le repère au sol.
- Touches 1 à 9 en mode bureau : téléportation directe vers le point n°1 à 9.
- **Pourquoi la téléportation ?** Un déplacement continu en VR provoque le mal des transports (les yeux voient bouger, le corps ne sent rien).

## 9. `src/scripts/scenes/BodyScene.mjs` : la scène du corps humain

C'est la scène affichée au démarrage. Elle répond à la demande : *afficher le modèle 3D du corps humain dans l'environnement immersive-vr*.

1. Elle appelle `createXrayBody()` (module de Yessmine) : un corps humain « radio » généré par code, avec la cage thoracique, les poumons, le cœur, les artères et les veines.
2. Le corps mesure environ 10 unités ; on le met à l'échelle 0,35, donc environ **3,5 m** : l'utilisateur se sent déjà petit devant lui. Ses pieds sont posés sur le sol, 4 m devant le point de départ.
3. Une plateforme ronde bleu nuit avec un anneau lumineux.
4. Trois points de téléportation : vue d'ensemble, devant le thorax, vue de côté.
5. Le **cœur est sélectionnable** : il grossit au survol, et sa sélection lance le niveau 1 (`HeartLevel` de Melek).
   Il est aussi **saisissable** : il vient dans la main, à taille réelle (environ 35 cm), pour l'observer sous tous les angles ; lâché, il revient en 0,8 s à sa place dans la poitrine (`lerp` de la position, `slerp` de la rotation).
6. `engine.onUpdate((delta) => body.update(delta))` : le cœur bat et les flèches du sang avancent à chaque image.
7. La fonction `dispose()` renvoyée libère tout proprement (utile quand on changera de niveau).

## 10. `src/scripts/debug/TestScene.mjs` : la scène de test

Une scène sans modèle externe pour tester le moteur seul : un tunnel (`TubeGeometry`) qui évoque un vaisseau sanguin,
un sol, 3 points de téléportation et 3 sphères sélectionnables (globule rouge, globule blanc, plaquette).
Elle sert aussi d'exemple d'utilisation de l'API du moteur. On l'ouvre avec `http://localhost:5173/?test`.

## 11. `src/scripts/core/LevelManager.mjs` : passer d'un niveau à l'autre

Il garde **un seul niveau en mémoire** à la fois. Pour charger un niveau (`load(id)`) :

1. il libère le niveau courant : ses objets pointables sont retirés d'`Interaction`, ses points de téléportation effacés, puis son `dispose()` est appelé ;
2. il crée le nouveau niveau avec la « fabrique » enregistrée par `register(id, fabrique)`, puis attend `load()` ;
3. il installe ses points de téléportation (`getTeleportPoints()`) et place le joueur sur le premier ;
4. il relie ses objets pointables (`getInteractables()`) à `Interaction` ;
5. il appelle `start()`, puis `update(delta, elapsed)` à chaque image.

**Le lien avec le code de Melek** : `BaseLevel` attend l'événement `EVENTS.OBJECT_SELECTED` sur l'`EventBus`. Quand `Interaction` signale une sélection, `LevelManager` émet cet événement : les niveaux de Melek fonctionnent donc avec le moteur sans modification.

**La suite des niveaux** : quand un niveau émet `EVENTS.LEVEL_COMPLETED`, `LevelManager` charge le niveau qu'il débloque (champ `unlocks` de `missions.json`) s'il existe, sinon il revient à la scène de départ (`home`).

Dans `main.mjs` : `home` (le corps humain), `heart` (`HeartLevel` de Melek) et `lungs` (`LungsLevel`) sont enregistrés. Sélectionner le cœur dans la scène de départ lance le niveau 1. Pour tester un niveau directement : `http://localhost:5173/?level=lungs`.

## 12. `src/scripts/levels/LungsLevel.mjs` : le niveau des poumons

Il **hérite de `BaseLevel`** (classe de Melek, patron Template Method) : il ne redéfinit que les « crochets » `onLoad`, `onStart`, `onSelect`, `onUpdate` et `onDispose`. Les textes viennent de `missions.json`.

- **Décor généré par code** : une bronche (cylindre), une alvéole (sphère rose transparente qui « respire ») et un capillaire (demi-anneau autour de l'alvéole).
- **Molécules** : 3 O₂ (deux atomes rouges) devant l'alvéole et 3 CO₂ (un atome gris entre deux rouges) devant le capillaire.
- **Déroulé** (machine à états `GameState` de Melek) : arrivée (bouton « Explorer ») → exploration (pointer un élément affiche son rôle) → mission → résultat (bouton « Continuer ») → terminé.
- **Mission, deux façons de jouer**, en VR comme en bureau :
  - **saisir** une molécule (grip ou clic droit), la porter et la **lâcher** dans l'alvéole ou dans le capillaire : `_zoneAt()` regarde dans quelle zone elle se trouve (distance au centre de l'alvéole, distance à l'arc du capillaire) ; hors zone, elle retourne à sa place ;
  - ou sélectionner une molécule (elle grossit et s'allume en jaune), puis sélectionner sa destination.
  - Bonne destination : `gameState.recordCorrect()`, la molécule traverse la paroi en 0,8 s.
  - Mauvaise destination : `gameState.recordError()` et message d'erreur de `missions.json` (−10 points).
  - Même endroit que le départ : la molécule est simplement relâchée.
- **Le sang change de couleur** : la couleur du capillaire passe du bleu au rouge selon le nombre d'O₂ arrivés (`Color.lerp`).
- À la fin : `gameState.finishLevel()` enregistre le score et débloque le niveau du cerveau.

## 13. `src/scripts/core/XRPresenter.mjs` : la VR rendue en WebGPU

Il fait le lien entre la session WebXR et le `WebGPURenderer`.

`start` configure le contexte WebGL 2 et la couche `XRWebGLLayer` avec `session.updateRenderState`, demande une
référence `local-floor` et programme la boucle XR.

1. `frame.getViewerPose(referenceSpace)` fournit la tête et les vues. La pose de la tête est copiée dans `engine.camera`.
2. `XRManager` met à jour les manettes et `engine.step()` exécute la logique des interactions, de la téléportation et des niveaux.
3. Les poses des vues sont composées avec la matrice du joueur mise à jour. Les viewports sont convertis à partir du coin inférieur
   gauche de WebGL et la profondeur de chaque projection est convertie vers WebGPU. La liste des sous-caméras suit les vues valides.
4. `engine.renderStereo(arrayCamera)` dessine ces vues dans le canvas WebGPU. Le présentateur relit la taille de la couche à chaque image.
5. `_present()` valide la destination et copie la couleur avec `texImage2D`, `UNPACK_FLIP_Y_WEBGL` et `blitFramebuffer`. Un transfert
   réussi déclenche `firstframe` lors du premier succès et `framesubmitted` après chaque succès.

Cette architecture utilise le pont WebGL 2 et `XRWebGLLayer`. Les conventions de projection, les étapes de la copie et la comparaison
avec `XRGPUBinding` figurent dans [WEBXR_DEVICE_API.md](WEBXR_DEVICE_API.md). Le paramètre `?debugXR=1` affiche l’état du moteur XR,
les métriques disponibles et les erreurs de présentation. [Panneau de diagnostic](WEBXR_DEVICE_API.md#panneau-facultatif-et-export-json).

## 14. La Progressive Web App (PWA)

| Fichier | Rôle |
|---|---|
| `src/manifest.webmanifest` | Nom, description, icônes (192, 512, maskable), couleurs, `display: standalone`, `start_url` et `scope` relatifs (`./`) : l'application est **installable** |
| `src/sw.mjs` | Le **Service Worker** : à l'installation, il range la coquille de l'application ; ensuite, stratégie « **réseau d'abord, cache en secours** » : chaque fichier téléchargé est copié dans le cache, et hors ligne il est servi depuis le cache |
| `src/scripts/pwa.mjs` | `navigator.serviceWorker.register('./sw.mjs', { type: 'module' })`, envoi au Service Worker des fichiers déjà chargés (`performance.getEntriesByType('resource')`), badge de connexion, bouton d'installation |
| `src/index.html` | `<link rel="manifest">`, icônes, `theme-color`, badge de connexion, bouton d'installation |

**Ce que voit l'utilisateur** :
- un **badge de connexion**, toujours visible en haut de l'écran : vert « En ligne », ou **orange clignotant « Hors ligne · mode cache »** (événements `online` et `offline` du navigateur, `navigator.onLine`) ;
- un bouton **« Installer l'application »** : quand l'application est installable, le navigateur émet `beforeinstallprompt`. On garde cet événement (`preventDefault()`) et on affiche le bouton ; au clic, `prompt()` ouvre la fenêtre d'installation du navigateur. Le bouton disparaît une fois l'application installée (`appinstalled`, ou `display-mode: standalone`).

Deux détails techniques :
- `ignoreVary: true` dans `caches.match` : les scripts de Vite sont chargés avec l'attribut `crossorigin`, donc avec un en-tête `Origin` que n'avaient pas les copies rangées à l'installation.
- Le nom du cache contient une version (`inside-human-vr-v2`) : à chaque changement de version, l'activation supprime les anciens caches.

**Vérifier** : `npm run build` puis `npm run preview`, Chrome → F12 → onglet **Application** → *Manifest* (nom, icônes) et *Service Workers* (activé). Cocher **Offline**, recharger : l'application démarre, et le badge passe à « Hors ligne · mode cache ». Le test automatique `src/scripts/tests/e2e/pwa.spec.mjs` vérifie la même chose.

## 15. Interactivité avancée : vibrations et joysticks

**Retour haptique (`XRManager.pulse`)**. Si le gamepad expose un actionneur, le moteur demande une vibration via
`hapticActuators[0].pulse` ou `vibrationActuator.playEffect` selon l’interface disponible. Les interactions utilisent les valeurs suivantes.

| Action | Intensité | Durée |
|---|---|---|
| Le rayon arrive sur un nouvel objet | 0,15 | 15 ms |
| Sélection (gâchette) | 0,6 | 50 ms |
| Saisie (grip) | 0,8 | 70 ms |
| Lâcher | 0,3 | 30 ms |
| Palier de rotation sur soi | 0,3 | 30 ms |

**Joysticks (`XRManager.getThumbstick`).** Le mapping `xr-standard` réserve les axes 2 et 3 au joystick. Les axes 0 et 1 correspondent au pavé tactile. Pour une manette sans mapping standard, seuls les axes d'un composant `thumbstick` identifié dans son profil sont utilisés. Après une perte de suivi ou une interruption, les axes doivent revenir au neutre avant une nouvelle rotation ou manipulation.

**`src/scripts/systems/Manipulation.mjs`** utilise ces axes à chaque image :
- **mains libres** : joystick à gauche ou à droite → **rotation sur soi de 30°** (*snap turn*). Un palier est déclenché au-delà de 0,7 et le suivant seulement après un retour sous 0,3 (hystérésis), pour ne pas enchaîner les rotations. La rotation se fait **autour de la tête** : on ramène la tête à l'origine, on fait tourner `player`, puis on remet la tête en place ;
- **objet en main** : gauche-droite → l'objet **tourne** sur lui-même (`rotateY`, 2,5 rad/s) ; haut-bas → il **s'éloigne ou se rapproche** de la main (de 0,15 m à 3 m, 1,2 m/s) ;
- **en mode bureau** : la **molette** règle la distance de l'objet tenu (clic droit), les touches **Q** et **E** le font tourner.

Une zone morte de 0,15 ignore les petits mouvements involontaires du joystick.

---

## Vocabulaire

| Terme | Définition |
|---|---|
| WebGPU | API graphique moderne du navigateur, qui succède à WebGL |
| WGSL | Langage de shaders de WebGPU |
| TSL | Langage de shaders de Three.js, écrit en JavaScript, traduit en WGSL ou en GLSL |
| WebXR Device API | API du navigateur pour la réalité virtuelle et augmentée (session, poses, manettes) |
| `XRWebGLLayer` | Couche par laquelle WebXR affiche une image dans le casque |
| Service Worker | Script qui intercepte les requêtes de la page : cache et fonctionnement hors ligne |
| Manifeste | Fichier JSON qui décrit une PWA (nom, icônes, affichage) pour l'installer |
| Retour haptique | Vibration de la manette pour confirmer une action |
| Snap turn | Rotation sur soi par paliers (ici 30°), plus confortable qu'une rotation continue |
| `ArrayCamera` | Caméra de Three.js qui regroupe une sous-caméra par vue XR valide |
| `immersive-vr` | Mode de session WebXR où l'on est entièrement dans le monde virtuel |
| `local-floor` | Espace de référence dont l'origine est au niveau du sol |
| Raycasting | Lancer un rayon pour savoir quel objet il touche |
| Shader | Petit programme exécuté par la carte graphique pour calculer formes et couleurs |
| InstancedMesh | Dessiner des milliers de copies d'un même objet en un seul appel |
| Façade, Strategy, Observer | Patrons de conception utilisés dans le moteur (voir `ARCHITECTURE.md`) |
