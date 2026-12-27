# Architecture d'Inside Human VR

Inside Human VR est une application web (PWA) de réalité virtuelle construite avec **Three.js** et son
**`WebGPURenderer`**. Elle fonctionne dans Chrome ou Edge sur PC, en mode VR (testé avec Immersive Web Emulator)
ou en mode bureau (souris et clavier).

## 1. Technologies

| Technologie | Version | Rôle |
|---|---|---|
| Three.js (`three/webgpu`) | r187 | Scène, caméras, géométries, matériaux, chargement des modèles et commandes WebGPU |
| WebGPU | API du navigateur | Rendu graphique de toute la scène, en mode bureau comme en VR |
| TSL (Three Shading Language) | inclus dans Three.js | Shaders écrits en JavaScript, compilés en WGSL pour WebGPU |
| WebXR Device API | API du navigateur | Session `immersive-vr`, `local-floor`, pose de la tête, des yeux et des manettes, événements gâchette et grip |
| Service Worker + Web App Manifest | API du navigateur | PWA : installation et fonctionnement hors ligne |
| Immersive Web Emulator | extension Chrome 2.0 | Simule un casque Meta Quest et ses manettes sur PC |
| Vite | 8 | Serveur de développement et build de production |
| JavaScript (ES modules) | ES2022 | Langage de tout le projet, sans framework |

## 2. Les couches de l'application

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ PRÉSENTATION   src/index.html, src/styles/styles.css,                        │
│                scripts/systems/UIPanel.mjs (panneaux 3D)                     │
├──────────────────────────────────────────────────────────────────────────────┤
│ SCÈNES ET NIVEAUX   scripts/scenes/BodyScene.mjs, scripts/debug/TestScene.mjs, │
│                     scripts/levels/ (BaseLevel, HeartLevel, LungsLevel, BrainLevel) │
├──────────────────────────────────────────────────────────────────────────────┤
│ LOGIQUE DE JEU   scripts/data/GameState.mjs (machine à états, score),         │
│                  scripts/systems/EventBus.mjs                                │
├──────────────────────────────────────────────────────────────────────────────┤
│ SYSTÈMES   scripts/systems/ (Interaction, Teleport, Manipulation, Particles) │
│ VISUELS    scripts/systems/ (XrayBody, RealBody, HeartAtlas), scripts/shaders/ │
├──────────────────────────────────────────────────────────────────────────────┤
│ MOTEUR   scripts/core/ (Engine, Renderer, XRManager, XRPresenter,             │
│          DesktopControls, LevelManager, AudioManager, Voice)                 │
├──────────────────────────────────────────────────────────────────────────────┤
│ DONNÉES  src/assets/ (missions/missions.json, models/*.glb, icons/)          │
├──────────────────────────────────────────────────────────────────────────────┤
│ PLATEFORME   Navigateur · WebGPU · WebXR Device API · Service Worker (src/sw.mjs) │
└──────────────────────────────────────────────────────────────────────────────┘
```

Les chemins `scripts/…` sont relatifs à `src/` (par exemple `src/scripts/core/Engine.mjs`).

Chaque couche n'utilise que les couches situées en dessous. Une scène ou un niveau ne crée jamais
de renderer ni de session VR : il reçoit `engine`, `interaction` et `teleport` et s'en sert.

## 3. Démarrage de l'application (`src/scripts/main.mjs`)

1. `Engine` crée la scène, la caméra et le `WebGPURenderer`, puis attend `renderer.init()`.
2. `XRManager` vérifie en parallèle si la VR est disponible (au maximum 3 secondes d'attente) et prépare les manettes.
3. `DesktopControls` prépare le mode bureau (bouton « Mode bureau »).
4. `Interaction` (pointage) et `Teleport` (déplacement) sont créés.
5. La scène de départ est chargée : `BodyScene` (le corps humain), ou `TestScene` avec `?test` dans l'adresse.
6. `engine.start()` lance la boucle de rendu (`setAnimationLoop`).

Le bouton VR devient utilisable lorsque le support de la session immersive est confirmé et que le moteur est prêt. Le panneau
facultatif `?debugXR=1` observe le gestionnaire et le présentateur. [Diagnostic WebXR](WEBXR_DEVICE_API.md#panneau-facultatif-et-export-json).

## 4. Une image de la boucle de rendu

```
setAnimationLoop  →  Engine._loop(timestamp)
                       ├─ calcule delta (borné entre 0 et 0,1 s) et elapsed
                       ├─ appelle chaque fonction enregistrée avec engine.onUpdate :
                       │     Interaction.update()   → raycasting, survol
                       │     Teleport._update()     → animation des disques, fondu
                       │     BodyScene              → battement du cœur, flux du sang
                       └─ Renderer.render()       → dessine la scène
```

## 5. WebGPU et VR : comment la scène arrive dans le casque

```
navigator.xr.requestSession('immersive-vr', options)                         ← XRManager
        │
        ▼  session.requestAnimationFrame(onFrame)                             ← XRPresenter
frame.getViewerPose(localFloor)  → tête (engine.camera) + vues actives (pose, projection)
frame.getPose(inputSource.targetRaySpace / gripSpace) → rayon et main de chaque manette
        │
        ▼
engine.step()      → Interaction, Teleport, niveaux (même code qu'en mode bureau)
WebGPURenderer.render(scene, ArrayCamera) → une sous-caméra par vue valide, projection WebGPU et viewport
        │
        ▼
texImage2D(canvas WebGPU) + blitFramebuffer → framebuffer XRWebGLLayer → compositeur XR
```

- Three.js r187 dessine la scène en WebGPU. Le pont WebGL 2 copie la couleur dans le framebuffer de la couche XR.
- Après chaque mise à jour du jeu, le présentateur compose les poses des yeux avec le repère du joueur. Il ajuste les projections
  et les rectangles aux vues actives renvoyées par WebXR.
- Pendant la session immersive, la boucle du mode bureau est suspendue. Le runtime WebXR planifie les callbacks XR.
- Le framebuffer est validé dans le callback. Une session ouverte et une première image soumise correspondent à deux états distincts.

Les diagrammes de session, les API natives et la comparaison avec `XRGPUBinding` figurent dans [WEBXR_DEVICE_API.md](WEBXR_DEVICE_API.md).

## 6. Communication entre les modules

| Mécanisme | Utilisé pour | Exemple |
|---|---|---|
| `engine.onUpdate(cb)` | Code exécuté à chaque image | animer le cœur, mettre à jour le raycasting |
| Événements `THREE.EventDispatcher` | Signaux du cycle de vie, des entrées et du transfert | `sessionstart`, `sessionend`, `inputlost`, `select`, `squeezestart`, `squeeze`, `squeezeend`, `firstframe`, `framesubmitted` |
| `EventBus` (Melek) | Événements du jeu | `missionSuccess`, `levelUnlocked`, `objectSelected` |
| Callbacks d'`interaction.addSelectable` | Réaction à un objet visé, sélectionné ou saisi | `onHover`, `onSelect`, `onGrab`, `onRelease`, `onCancel` |

## 7. Patrons de conception

| Patron | Où | Pourquoi |
|---|---|---|
| Façade | `Engine.mjs` | Une seule API simple cache le renderer, la scène et la boucle |
| Strategy | `Interaction.mjs` | Même code de sélection et de saisie avec deux entrées : manette VR ou souris |
| Observer | `EventDispatcher`, `EventBus`, `onUpdate` | Les modules réagissent sans dépendre les uns des autres |
| Template Method | `BaseLevel.mjs` | Déroulé commun des niveaux (`load`, `start`, `update`, `dispose`) |
| State | `GameState.mjs` | Phases d'un niveau : arrivée, exploration, mission, résultat, terminé |

## 8. Progressive Web App

| Élément | Fichier | Rôle |
|---|---|---|
| Manifeste | `src/manifest.webmanifest` | Nom, icônes, couleurs, `display: standalone` : l'application est installable |
| Service Worker | `src/sw.mjs` (servi à la racine du site : `./sw.mjs`) | Stratégie « réseau d'abord, cache en secours » : hors ligne, tout est servi depuis le cache |
| Enregistrement | `src/scripts/pwa.mjs` | `navigator.serviceWorker.register('./sw.mjs', { type: 'module' })`, puis envoi des fichiers déjà chargés au cache |
| Icônes | `src/assets/icons/` | 192 et 512 px, version « maskable », icône Apple |

Vérification : Chrome → F12 → onglet **Application** → *Manifest* et *Service Workers* ; cocher *Offline* puis recharger.

## 9. Déploiement

`npm run build` produit le dossier `dist/` avec des chemins relatifs (`base: './'`), prêt pour GitHub Pages,
qui fournit le HTTPS obligatoire pour WebXR. En développement, `localhost` est accepté sans HTTPS.

## 10. Arborescence du projet

Toute l'application est dans `src/`, qui est la **racine de Vite** (`root: 'src'` dans `vite.config.mjs`) :
l'adresse d'un fichier sur le site est son chemin à partir de `src/` (`src/assets/models/heart.glb` → `/assets/models/heart.glb`).

```
src/
├── index.html              Page d'accueil (point d'entrée du site)
├── manifest.webmanifest    Manifeste de la PWA
├── sw.mjs                  Service Worker
├── assets/                 Fichiers servis tels quels
│   ├── models/             Modèles 3D .glb
│   │   ├── sandbox/        Pages d'essai des visuels, chaque page .html avec son script .mjs
│   │   │                   (atlas, biologie, body, circulation, lungs-tour, organs, xray)
│   │   └── tools/          Outils de développement : draco/ (décodeur Draco de Three.js, publié),
│   │                       blender/, narration/, scripts de migration (jamais publiés)
│   ├── missions/           missions.json : textes, explications et missions de chaque organe
│   ├── icons/              Icônes de l'application
│   └── audio/              Sons, et narration/ (narration de la visite des poumons, lungs-01.mp3 … lungs-09.mp3)
├── styles/                 styles.css
└── scripts/                Tout le JavaScript de l'application (.mjs)
    ├── main.mjs, pwa.mjs   Point d'entrée et enregistrement du Service Worker
    ├── core/               Moteur (Engine, Renderer, XRManager, XRPresenter, LevelManager…)
    ├── systems/            Systèmes réutilisables (Interaction, Teleport, Particles, UIPanel…)
    ├── levels/             Niveaux (BaseLevel, HeartLevel, LungsLevel, BrainLevel)
    ├── scenes/             Scène de départ (BodyScene)
    ├── data/               État du jeu et sauvegarde (GameState, Storage)
    ├── shaders/            Shaders TSL
    ├── debug/              Scène de test du moteur
    ├── ui/                 Panneaux de la visite guidée des poumons (TourPanel) et thème visuel commun (theme)
    └── tests/              Tests unitaires (*.test.mjs) et de bout en bout (e2e/*.spec.mjs)
```

| Dossier | Pourquoi |
|---|---|
| `src/index.html`, `src/assets/models/sandbox/` | Les pages HTML. Le build construit l'accueil et les 7 pages d'essai (`build.rollupOptions.input`), publiées dans `dist/assets/models/sandbox/`. Chaque page d'essai est à côté de son script `.mjs`, qui importe le code de `src/scripts/`. |
| `src/sw.mjs`, `src/manifest.webmanifest` | Restent à la racine de `src/`, donc à la racine du site : la portée d'un Service Worker est limitée au dossier d'où il est servi, il doit être à la racine pour contrôler toute l'application. |
| `src/assets/` | Remplace l'ancien dossier `public/`. Ces fichiers sont chargés par leur nom pendant l'exécution (`assets/models/heart.glb`, `assets/missions/missions.json`, décodeur Draco) : leur adresse doit rester fixe. Le plugin `inside-human-static-files` de `vite.config.mjs` les sert sans transformation en développement et les copie tels quels dans `dist/` au build. |
| `src/assets/models/sandbox/`, `src/assets/models/tools/` | Rangés sous `models/` à la demande du superviseur (voir plus bas). Exceptions du plugin `inside-human-static-files` : en développement, `sandbox/` n'est pas servi tel quel (ses pages passent par Vite, pour `import.meta.env` et le CDN Three.js) ; au build, ni `sandbox/` (construit par Vite) ni `tools/` ne sont copiés, sauf `tools/draco/`. |
| `src/scripts/` | Tout le code JavaScript, rangé par rôle (moteur, systèmes, niveaux…). Les noms des fichiers qui exportent une classe sont en PascalCase (`Engine.mjs`). |
| `src/scripts/tests/` | Les tests sont à côté du code qu'ils vérifient. Ils ne sont importés par aucune page : ils n'arrivent jamais dans `dist/`. |
| `src/styles/` | Feuilles de style ; Vite les regroupe et les minifie au build. |

**Ce qui reste à la racine du projet, et pourquoi :**

- `package.json`, `package-lock.json`, `vite.config.mjs`, `playwright.config.mjs`, `.nvmrc` : npm, Vite et Playwright
  cherchent leur configuration à la racine du projet (c'est aussi de là que sont lancées toutes les commandes `npm`).
- `docs/` et les fichiers `.md` : documentation du projet.
- `.github/workflows/ci-cd.yml` : GitHub Actions ne lit les workflows qu'à cet emplacement.
- `dist/` (non suivi par git) : résultat du build, publié sur GitHub Pages.

**Pages d'essai et outils de développement sous `src/assets/models/` :** à la demande du superviseur, les pages
d'essai sont dans `src/assets/models/sandbox/` et tous les outils de développement dans `src/assets/models/tools/`
(`blender/` : script Blender et source `.blend` ; `narration/` : `generer-narration.ps1` ; scripts de migration
déjà exécutés, conservés pour l'historique). Le décodeur Draco, chargé par le site, est dans `tools/draco/`.
Comme `tools/` est maintenant dans `src/`, le build l'exclut explicitement (`isPublished` dans `vite.config.mjs`) :
il ne publie que `tools/draco/`, et jamais de `.blend`, `.py`, `.ps1` ni de script de migration.
