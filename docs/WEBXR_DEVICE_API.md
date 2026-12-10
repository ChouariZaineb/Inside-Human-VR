# WebXR Device API dans Inside Human VR

## Responsabilités des composants

| Composant | Rôle dans le projet |
|---|---|
| WebXR Device API | API du navigateur qui négocie la session immersive, expose les poses de la tête, des vues et des sources d’entrée, rythme les callbacks et gère la couche de présentation. |
| WebGPU | API graphique qui dessine la scène en mode bureau et pendant une session immersive. |
| Three.js r187 | Bibliothèque qui gère le graphe de scène, les caméras et les matériaux, et qui traduit les scènes en commandes WebGPU avec `WebGPURenderer`. |
| WebGL 2 | API graphique utilisée par `XRPresenter` pour transférer les pixels du canvas WebGPU dans le framebuffer de `XRWebGLLayer`. |

Le projet appelle WebXR directement dans `XRManager` et `XRPresenter`. Le gestionnaire XR intégré à Three.js est désactivé. `Renderer` vérifie le backend à l’initialisation et exige WebGPU. [WebXR Device API (W3C)](https://www.w3.org/TR/webxr/), [WebGPU (W3C)](https://www.w3.org/TR/webgpu/), [initialisation du renderer](../src/scripts/core/Renderer.mjs#L61-L75), [configuration XR](../src/scripts/core/Renderer.mjs#L148-L161).

## Architecture

```mermaid
flowchart LR
    User[Utilisateur] --> UI[Bouton VR]
    UI --> Manager[XRManager]
    Manager <-->|Session immersive et événements| WebXR[WebXR dans le navigateur]
    WebXR -->|XRFrame| Presenter[XRPresenter]
    Presenter -->|Poses et espace de référence| Manager
    Manager --> Actions[Interaction et Manipulation]
    Actions --> Game[Teleport et niveaux anatomiques]
    Game --> Engine[Engine et scène Three.js]
    Presenter -->|Vues actives et ArrayCamera| Engine
    Engine --> GPU[WebGPURenderer]
    GPU --> Canvas[Canvas WebGPU]
    Canvas -->|Copie WebGL 2| Layer[Framebuffer XRWebGLLayer]
    Layer --> Compositor[Compositeur XR du navigateur]
    Manager -.-> Diagnostics[XRDiagnostics facultatif]
    Presenter -.-> Diagnostics
    Diagnostics --> Panel[Panneau et export JSON local]
```

### API natives utilisées

| API ou événement | Utilisation | Code |
|---|---|---|
| `navigator.xr`, `XRSystem.isSessionSupported('immersive-vr')`, `devicechange` | Détection de WebXR et vérification de la disponibilité d’une session immersive. | [XRManager.mjs](../src/scripts/core/XRManager.mjs#L133-L193) |
| `XRSystem.requestSession('immersive-vr', options)` | Requête depuis l’activation utilisateur. `local-floor` est requis, `hand-tracking` et `bounded-floor` sont facultatifs. | [Options](../src/scripts/core/XRManager.mjs#L31), [requête](../src/scripts/core/XRManager.mjs#L299-L318) |
| `XRSession.end()` et `end` | Fermeture volontaire et détection d’une fin initiée par le runtime, y compris pendant l’initialisation. | [Écoute de `end`](../src/scripts/core/XRManager.mjs#L321-L333), [fermeture et nettoyage](../src/scripts/core/XRManager.mjs#L394-L450) |
| `makeXRCompatible()`, `XRWebGLLayer`, `XRSession.updateRenderState()` | Préparation du contexte WebGL 2 et enregistrement de la couche et des plans de coupe. | [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L186-L209) |
| `XRSession.requestReferenceSpace('local-floor')`, événement `reset`, `getOffsetReferenceSpace()`, `XRRigidTransform` | Repère au sol et compensation du changement d’origine lorsque le runtime fournit la transformation. | [Espace initial](../src/scripts/core/XRPresenter.mjs#L219-L226), [recentrage](../src/scripts/core/XRPresenter.mjs#L262-L285) |
| `XRSession.visibilityState` et `visibilitychange` | Suspension des interactions lorsque la visibilité est réduite. | [Conditions](../src/scripts/core/XRPresenter.mjs#L38-L43), [écoute](../src/scripts/core/XRPresenter.mjs#L186), [traitement](../src/scripts/core/XRPresenter.mjs#L255-L258) |
| `XRSession.requestAnimationFrame()`, `cancelAnimationFrame()`, `XRFrame.getViewerPose()` | Planification de la boucle immersive, lecture de la tête et des vues, annulation à la fermeture ou après perte de contexte. | [Boucle](../src/scripts/core/XRPresenter.mjs#L289-L368), [arrêt](../src/scripts/core/XRPresenter.mjs#L588-L618) |
| `XRView.eye`, `transform`, `projectionMatrix`, `XRWebGLLayer.getViewport()` | Orientation et projection des caméras, rectangles des vues actives et identification des yeux dans le diagnostic. | [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L428-L489) |
| `XRWebGLLayer.framebuffer`, `framebufferWidth`, `framebufferHeight` | Dimensionnement et destination du transfert de pixels. | [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L507-L580) |
| `XRSession.inputSources`, `inputsourceschange`, `XRFrame.getPose()` | Détection et suivi des sources, à partir de `targetRaySpace` et, lorsqu’il existe, de `gripSpace`. | [Sources](../src/scripts/core/XRManager.mjs#L347-L350), [association](../src/scripts/core/XRManager.mjs#L481-L520), [poses](../src/scripts/core/XRManager.mjs#L585-L621) |
| `selectstart`, `select`, `selectend`, `squeezestart`, `squeeze`, `squeezeend`, `XRInputSourceEvent.frame` | Cycles de sélection et de saisie. La pose est prélevée sur la frame associée à l’événement. | [Événements](../src/scripts/core/XRManager.mjs#L105-L113), [pose d’événement](../src/scripts/core/XRManager.mjs#L682-L694) |
| `XRInputSource.profiles`, `XRInputSource.gamepad` | Modèle de manette déterminé par le profil, axes et vibrations éventuelles selon le gamepad exposé. | [Profils](../src/scripts/core/XRManager.mjs#L243-L252), [modèle](../src/scripts/core/XRManager.mjs#L512-L535), [gamepad](../src/scripts/core/XRManager.mjs#L627-L669), [WebXR Gamepads Module (W3C)](https://www.w3.org/TR/webxr-gamepads-module-1/) |
| `XRSession.enabledFeatures` | Fonctionnalités accordées, lorsque l’interface de session les expose. | [XRManager.mjs](../src/scripts/core/XRManager.mjs#L256-L267) |

### Démarrage, première image et fermeture

```mermaid
sequenceDiagram
    actor U as Utilisateur
    participant M as XRManager
    participant X as Runtime WebXR
    participant P as XRPresenter
    participant E as Engine
    U->>M: Activer Entrer en VR
    M->>M: Vérifier le moteur et passer à requesting
    M->>X: requestSession immersive-vr
    alt Requête refusée
        X-->>M: Rejet
        M->>M: Signaler l’erreur et revenir à idle
    else Session ouverte
        X-->>M: XRSession
        M->>M: Passer à initializing et écouter end
        M->>E: Suspendre la boucle bureau
        M->>P: start(session)
        P->>X: Configurer XRWebGLLayer et demander local-floor
        alt Échec ou fin de session pendant l’initialisation
            Note over M,X: Le présentateur peut échouer ou le runtime émettre end
            M->>P: Libérer les ressources acquises
            M->>E: Reprendre la boucle bureau
            M->>M: Revenir à idle et signaler l’erreur
        else Initialisation réussie
            P->>X: requestAnimationFrame
            P-->>M: Initialisation terminée
            M->>M: Passer à presenting
            loop Callbacks XR actifs
                X-->>P: XRFrame
                P->>E: Mettre à jour la scène et rendre les vues valides
                P->>X: Copier les pixels vers le framebuffer XR
                P->>P: Émettre firstframe au premier succès et framesubmitted à chaque succès
            end
            alt Sortie demandée dans l’application
                U->>M: Activer Quitter la VR
                M->>M: Passer à closing
                M->>X: end()
            else Sortie native
                X-->>M: Événement end
            end
            M->>P: Annuler le callback et libérer les ressources XR
            M->>E: Restaurer la caméra et reprendre en bureau
            M->>M: Revenir à idle
        end
    end
```

Une seule boucle de rendu fonctionne à la fois. Le bouton VR est désactivé pendant `requesting`, `initializing` et `closing`. `presenting` indique que le présentateur a démarré. `firstframe` indique qu’un premier transfert a réussi du point de vue de l’application. Une pose absente ou des viewports invalides peuvent retarder cet événement. [XRManager.mjs](../src/scripts/core/XRManager.mjs#L299-L368), [Engine.mjs](../src/scripts/core/Engine.mjs#L119-L148), [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L352-L424).

Si le runtime rejette `session.end()` alors qu’une présentation saine est toujours active, le gestionnaire signale l’erreur et revient à `presenting` pour permettre une nouvelle tentative. [XRManager.mjs](../src/scripts/core/XRManager.mjs#L394-L420).

## Rendu stéréoscopique

Quand la visibilité le permet, le présentateur lit `getViewerPose()` puis transmet les poses d’entrée. La mise à jour du jeu peut déplacer le joueur. Ensuite, pour chaque vue active dotée d’un viewport valide, il compose la pose de l’œil `Tᵢ` avec la matrice monde du joueur `M`, puis calcule la matrice de vue `(M Tᵢ)⁻¹`. Les caméras du tableau sont ajustées à la liste courante, y compris lors du passage de deux vues à une seule. Les anciennes caméras sont retirées et les matrices communes sont réinitialisées si aucune vue n’est utilisable. Three.js reçoit l’`ArrayCamera` en un appel à `render`, avec une sous-caméra et un viewport par vue valide. [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L352-L499), [Renderer.mjs](../src/scripts/core/Renderer.mjs#L99-L108).

### Conversion des profondeurs de projection

La matrice `PGL` de WebXR exprime la projection WebGL. Après division par `w`, l’intervalle de profondeur est `[-1, 1]` en WebGL et `[0, 1]` en WebGPU. Le présentateur effectue une multiplication à gauche `PGPU = C PGL` en coordonnées homogènes avec des vecteurs colonnes.

```text
    [1  0   0    0 ]
C = [0  1   0    0 ]
    [0  0  1/2  1/2]
    [0  0   0    1 ]

z' = (z + w) / 2    et    w' = w
z' / w' = (z / w + 1) / 2
```

`x`, `y` et `w` restent identiques, y compris les décentrements des projections asymétriques des deux yeux. L’inverse est calculé à partir de `PGPU`. Les caméras sont configurées avec `WebGPUCoordinateSystem` dès leur création pour éviter que Three.js r187 ne régénère leur projection à la suite d’un changement de convention. Le présentateur fournit aussi les matrices locales et monde et désactive leur mise à jour automatique. [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L10-L26), [Three.js r187, `Renderer.js`](https://github.com/mrdoob/three.js/blob/r187/src/renderers/common/Renderer.js), [WebGPU, systèmes de coordonnées](https://www.w3.org/TR/webgpu/#coordinate-systems).

### Coordonnées des viewports

Pour un framebuffer de hauteur `H`, les bords WebGL sont `l = floor(x)`, `b = floor(y)`, `r = floor(x + width)` et `t = floor(y + height)`. Le viewport WebGPU vaut `(l, H − t, r − l, t − b)`. La conversion prend en compte les décalages verticaux. L’arrondi des bords communs garde les vues adjacentes contiguës même lorsque le runtime renvoie des fractions de pixel. Les rectangles vides ou hors framebuffer sont ignorés. [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L428-L489).

### Transfert vers `XRWebGLLayer`

1. Le présentateur lit la taille du framebuffer de la couche et ajuste le canvas WebGPU avant le rendu.
2. Dans le callback XR, le contexte WebGL 2 charge le canvas dans une texture avec `texImage2D` et `UNPACK_FLIP_Y_WEBGL`. Le retournement des lignes aligne les deux origines et place les pixels dans les rectangles WebGL correspondants.
3. La texture est attachée au framebuffer de lecture. À chaque changement de destination ou de taille, la complétude des framebuffers de lecture et de destination est contrôlée. Pour une couche émulée qui utilise le framebuffer par défaut, ses dimensions sont vérifiées.
4. `blitFramebuffer` copie le tampon de couleur. Après vérification des erreurs WebGL, le présentateur signale la première image et chaque transfert réussi.

Le pont ajoute un transfert sur le chemin par image. Le tampon de profondeur de la scène reste dans le rendu WebGPU. `firstframe` et `framesubmitted` attestent du succès du transfert côté application. Le compositeur du runtime décide quand et comment présenter l’image. [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L393-L424), [transfert](../src/scripts/core/XRPresenter.mjs#L507-L580).

### `XRWebGLLayer` et `XRGPUBinding`

| Interface | Fonction |
|---|---|
| `XRWebGLLayer` | Couche associée à un contexte WebGL compatible XR. Dans Inside Human VR, elle reçoit la couleur issue du canvas WebGPU via le pont. |
| `XRGPUBinding` | Interface du projet de spécification WebXR/WebGPU Binding. Elle associe une session à un `GPUDevice` compatible et fournit des sous-images GPU d’une couche de projection. Une intégration recevrait les cibles du runtime et adapterait la configuration de session et le chemin de rendu. |

La branche utilise `XRWebGLLayer`. Évaluer `XRGPUBinding` demanderait de confirmer la disponibilité des fonctionnalités dans les navigateurs et runtimes ciblés et la façon de fournir les textures de couche au moteur. [WebXR Device API](https://www.w3.org/TR/webxr/#xrwebgllayer-interface), [WebXR/WebGPU Binding (brouillon)](https://immersive-web.github.io/webxr-webgpu-binding/).

## Contrôleurs, navigation et interruptions

- `XRManager` déduplique chaque `XRInputSource` par identité. Il privilégie l’association gauche/droite dans les deux emplacements utilisés par le jeu. Lorsque le rayon ou le grip perd son suivi, les poses correspondantes sont invalidées et les interactions et les états des joysticks sont réinitialisés selon l’interruption. Au retour du suivi, les poses sont recalculées et les joysticks doivent repasser au neutre avant d’être utilisés à nouveau. Le mapping `xr-standard` utilise les axes 2 et 3. Pour les autres mappings, le moteur cherche un composant `thumbstick` déclaré par le profil.
- `selectstart` arme la sélection, `select` déclenche l’action à partir de la pose de `XRInputSourceEvent.frame`, puis `selectend` réinitialise l’état. Pour le grip, `squeezestart` prend l’objet, `squeeze` confirme le lâcher à partir de la pose d’événement et `squeezeend` annule une saisie encore en cours. `Interaction` réserve l’objet dès le début de la saisie. Une annulation restaure son parent et sa transformation enregistrés, puis appelle `onCancel`. Elle ne déclenche ni dépôt, ni validation de mission, ni changement de score.
- La téléportation attend la première image noire soumise avant de déplacer le joueur en VR, puis écarte une requête devenue caduque lors d’un changement de niveau ou d’une interruption. Le *snap-turn* compense le déplacement dû au pivot à hauteur de tête. Les matrices des yeux utilisent le repère joueur après mise à jour.
- Une visibilité réduite, un recentrage ou une pose de tête indisponible suspendent les interactions et annulent les actions en cours. Au recentrage, l’espace `local-floor` peut être décalé pour compenser le changement d’origine. Quand la présentation reprend avec une pose valide, les entrées repartent d’un état réinitialisé. Une perte du contexte WebGL du pont provoque une sortie et un retour à la boucle bureau. La perte du périphérique WebGPU partagé demande un rechargement pour récupérer le rendu.
- La sortie est accessible par le bouton de la scène, le bouton de la page miroir ou la touche Échap dans le miroir. Une fin native, par exemple depuis le menu système du casque, déclenche aussi le nettoyage.

[XRManager.mjs](../src/scripts/core/XRManager.mjs#L481), [Interaction.mjs](../src/scripts/systems/Interaction.mjs#L313), [Teleport.mjs](../src/scripts/systems/Teleport.mjs#L151), [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs#L255), [Engine.mjs](../src/scripts/core/Engine.mjs#L66), [sortie VR](../src/scripts/main.mjs#L190-L255).

| Fonctionnalité demandée | Usage actuel |
|---|---|
| `local-floor` | Obligatoire. Le moteur s’en sert comme repère au sol, éventuellement corrigé par un décalage après recentrage. |
| `bounded-floor` | Facultative. L’architecture n’exploite ni le polygone `boundsGeometry` ni un espace `bounded-floor`. |
| `hand-tracking` | Facultative. Depuis la phase 6, le moteur lit les articulations `XRHand` et reconnaît le pincement pouce–index pour sélectionner et manipuler les objets. [Suivi des mains et validation](WEBXR_HAND_TRACKING.md). |

## Corrections des phases 1 à 3

| Phase | Régression traitée |
|---|---|
| 1 · Cycle de vie | Entrées concurrentes, bouton activé trop tôt, fin de session pendant l’initialisation, nettoyage après erreur, exclusivité des boucles et restauration du mode bureau. |
| 2 · Stéréoscopie | Projections asymétriques préservées, profondeur convertie une seule fois, décalage vertical des viewports, vues dynamiques, cohérence après déplacement et contrôle du framebuffer. `firstframe` et `framesubmitted` suivent le transfert effectif. |
| 3 · Interactions et interruptions | Déduplication et suivi des sources, poses d’événement, annulation des saisies et téléportations, gestion du recentrage, des états de visibilité et de la perte de contexte. |

## Panneau facultatif et export JSON

Ajouter `?debugXR=1` à l’adresse de l’application. Pour la scène de test, utiliser `?test&debugXR=1`. Déplier **Diagnostic WebXR** en bas à gauche de la page. Le runtime peut afficher le canvas en plein écran pendant l’immersion. Après la sortie, déplier le panneau pour consulter les mesures de la dernière session. **État de la session** indique l’état courant et **Mesures affichées** indique l’origine des mesures. Le bouton **Exporter le rapport JSON** télécharge `diagnostic-webxr.json` avec l’instantané de la dernière session. L’interface est repliée au départ. Une fois ouverte, elle se rafraîchit toutes les 750 ms et suspend les mises à jour quand la page est masquée. [Chargement de l’option](../src/scripts/main.mjs#L45-L59), [XRDiagnostics.mjs](../src/scripts/core/XRDiagnostics.mjs#L282).

| Données | Interprétation |
|---|---|
| Support et session | Le panneau affiche la présence de `navigator.xr`, la réponse immersive si elle a été renvoyée, l’état et la visibilité de la session. Une réponse négative est distincte d’un délai dépassé ou d’une erreur de vérification. |
| Origine du runtime | L’identification d’IWER s’appuie sur les classes exposées. Une session native est reconnue à partir de l’API du navigateur lorsqu’elle est identifiable. L’origine reste indisponible lorsque la détection est incertaine. |
| Backend, couche et espace | Le backend vient du renderer de Three.js, la couche du présentateur et le repère de l’espace acquis. Le panneau indique également la correction éventuelle après recentrage. |
| Fonctionnalités | Les options demandées proviennent de la requête réelle. Les fonctionnalités accordées proviennent de `XRSession.enabledFeatures` lorsque le runtime les expose. |
| Vues, poses et sources | Le nombre de vues vient de la pose de tête. Les dimensions et l’origine des viewports sont celles renvoyées par WebXR, depuis le coin inférieur gauche. Un viewport inutilisable est signalé. Les sources viennent de `XRSession.inputSources`. Le suivi correspond au rayon de la source connue du moteur. |
| Soumissions et cadence | Les compteurs de première image et d’images soumises progressent après un transfert réussi. La cadence est calculée avec `performance.now()` à l’entrée des callbacks XR, sur des fenêtres d’au moins 500 ms. Après plus d’une seconde sans callback, la cadence courante devient indisponible. Cette métrique ne mesure pas la cadence du compositeur. |
| Durée du transfert | Temps CPU écoulé entre le début des appels WebGL du dernier transfert réussi et la fin du nettoyage des liaisons. La mesure ne confirme ni la fin du travail GPU ni l’affichage par le compositeur. |

Les champs indisponibles apparaissent comme « non disponible » et valent `null` dans le JSON. Le rapport conserve en mémoire le dernier instantané de session et jusqu’à 20 erreurs, interruptions ou reprises. L’export exclut les coordonnées des poses, l’URL, les identifiants et les textes d’exception. Il reste local. [Mesures](../src/scripts/core/XRPresenter.mjs#L120-L162), [transfert](../src/scripts/core/XRPresenter.mjs#L526-L571), [rapport et export](../src/scripts/core/XRDiagnostics.mjs#L105-L137).

## Tests et limites

Les tests unitaires couvrent le cycle de vie, les sources et leurs changements de pose, les saisies concurrentes et annulées, la téléportation et la production d’un rapport de diagnostic. Playwright utilise IWER avec la stéréoscopie explicitement activée. Le test lit le framebuffer après le transfert et vérifie le pixel RGBA `[255, 0, 0, 255]` à gauche et `[0, 255, 0, 255]` à droite. Il contrôle aussi que les pixels aux positions inversées restent noirs, que les projections restent asymétriques et que les caméras suivent la séquence `2 → 2 → 1 → 2` avant et après un déplacement. Les autres scénarios immersifs couvrent la reprise, la progression et l’export du rapport. [Test stéréoscopique](../src/scripts/tests/e2e/stereo.spec.mjs), [commandes et résultats](TESTS.md).

La validation locale de la phase 4 a réussi **43/43 tests unitaires** et **30/30 scénarios Playwright**. Le build de production a été bloqué sur le poste par le contrôle des applications Windows lors du chargement de la liaison native de Rolldown. [Détail des résultats](TESTS.md#4-résultats-de-la-phase-4).

La simulation couvre le chemin de rendu dans le navigateur, y compris les pixels copiés. La validation sur Meta Quest 3 physique reste à réaliser pour l’ouverture native, la composition des deux yeux, le suivi, le recentrage, les interruptions et le confort. Les performances du transfert sur casque restent à mesurer. Voir [VALIDATION_QUEST.md](VALIDATION_QUEST.md).

Hors ligne, l’ouverture du panneau dépend de la mise en cache préalable de son module et de sa feuille de style, chargés à la demande. [Service Worker](../src/sw.mjs#L81).
