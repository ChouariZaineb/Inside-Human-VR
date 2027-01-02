# WebXR Hand Tracking dans Inside Human VR

Le suivi des mains utilise la session `immersive-vr` ouverte par le moteur. Les poses articulaires et les gestes sont traités pendant son callback XR. Le rendu WebGPU avec Three.js r187 et le transfert vers `XRWebGLLayer` servent aussi à dessiner les mains.

## Audit avant la phase 6

| Fichier | Comportement observé à la phase 5 |
| --- | --- |
| [XRManager.mjs](../src/scripts/core/XRManager.mjs) | Demandait déjà `hand-tracking` comme fonctionnalité optionnelle. Une source de main pouvait occuper un emplacement de pointeur suivi, avec lecture de `targetRaySpace` et traitement des événements de sélection du runtime. |
| [Interaction.mjs](../src/scripts/systems/Interaction.mjs) | Partageait le raycast, la réservation d’objet, le relâchement et l’annulation entre souris et manettes. Le chemin VR consommait les poses de rayon des contrôleurs et leurs événements de gâchette ou de grip. |
| [XRPresenter.mjs](../src/scripts/core/XRPresenter.mjs) | Possédait déjà la session, son `XRFrame` actif, le repère `local-floor` et les signaux d’interruption nécessaires au suivi des mains. |
| [XRDemo.mjs](../src/scripts/demo/XRDemo.mjs) | Pilotait un casque et deux manettes IWER dans un runtime dédié. La scène et son framebuffer servaient déjà de support à la démonstration. |

Three.js r187 fournit `getHand()` dans son gestionnaire XR, des groupes par articulation alimentés par `getJointPose()`, un pincement interne avec hystérésis, ainsi qu’une fabrique de modèles primitifs ou maillés. Ce gestionnaire suppose que le renderer possède la session. Dans Inside Human VR, le présentateur du projet possède déjà ce cycle de vie. Le nouveau module utilise le graphe de scène de Three.js et les frames du présentateur. [Gestionnaire XR de Three.js r187](https://github.com/mrdoob/three.js/blob/r187/src/renderers/common/XRManager.js), [WebXRController r187](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webxr/WebXRController.js), [XRHandModelFactory r187](https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/jsm/webxr/XRHandModelFactory.js).

Le paquet IWER **2.8.0** installé expose deux `XRHandInput`, des poses de main et des articulations, un pincement pilotable et les trois méthodes de lecture de poses de WebXR. Son mode d’entrée public `primaryInputMode` sélectionne le groupe actif, mains ou manettes. Ses gestes simulés traversent le runtime IWER, y compris les callbacks de session. [Version verrouillée](../package-lock.json), [Guide d’émulation des mains IWER](https://meta-quest.github.io/immersive-web-emulation-runtime/getting-started.html#emulated-hands).

## API employées

| API WebXR | Usage dans le moteur |
| --- | --- |
| `XRSystem.requestSession('immersive-vr', options)` | Demande `local-floor` et propose `hand-tracking` dans `optionalFeatures`. Une session peut donc fonctionner avec ses manettes quand le runtime accorde seulement les autres fonctionnalités. |
| `XRSession.enabledFeatures`, `XRSession.inputSources`, `inputsourceschange` | Observe l’octroi de la fonctionnalité quand la liste est exposée et les sources présentes pendant la session. |
| `XRInputSource.hand`, `XRInputSource.handedness`, `XRHand.get()` | Identifie les mains gauche et droite et résout les 25 `XRJointSpace` nommés de chaque main. Leur ordre est celui du module Hand Input. |
| `XRFrame.getJointPose(jointSpace, referenceSpace)`, `XRJointPose.radius` | Lit une transformation articulaire et son rayon en mètres. Une pose indisponible invalide la mesure correspondante. |
| `XRFrame.fillPoses()`, `XRFrame.fillJointRadii()` | Lit les matrices et rayons par lot quand disponibles. Le module vérifie les valeurs et les retours des appels. |
| `XRFrame.getPose(targetRaySpace, referenceSpace)` | Lit le rayon de pointage proposé pour la main quand le runtime fournit sa pose. |
| Événements `visibilitychange`, `reset` de `XRReferenceSpace` et `end` de `XRSession` | Utilise les interruptions et la fin de session déjà gérées par le présentateur pour invalider les gestes et les saisies. |

Références des interfaces et de leurs conditions de validité. [WebXR Hand Input Module — W3C](https://www.w3.org/TR/webxr-hand-input-1/), [WebXR Device API — W3C](https://www.w3.org/TR/webxr/).

## Architecture et calculs

| Fichier | Responsabilité |
| --- | --- |
| [XRManager.mjs](../src/scripts/core/XRManager.mjs) | Associe chaque source de main ou de manette et propage les poses et interruptions du présentateur. Les événements natifs de gâchette et de grip restent le chemin des manettes. |
| [XRHandTracking.mjs](../src/scripts/core/XRHandTracking.mjs) | Lit les poses articulaires du frame XR actif, met à jour les articulations et segments visibles, reconnaît le pincement et expose un rayon et une pose de saisie. |
| [Interaction.mjs](../src/scripts/systems/Interaction.mjs) | Fait le raycast sur les objets enregistrés, attribue une seule propriété de saisie, applique les callbacks de sélection, de relâchement ou d’annulation des niveaux. |
| [XRDiagnostics.mjs](../src/scripts/core/XRDiagnostics.mjs) | Présente et exporte des mesures et les actions effectivement produites par la logique d’interaction. |
| [XRDemo.mjs](../src/scripts/demo/XRDemo.mjs), [XRDemoHands.mjs](../src/scripts/demo/XRDemoHands.mjs) et [XRDemoView.mjs](../src/scripts/demo/XRDemoView.mjs) | Pilotent les entrées d’IWER et présentent les scénarios dans les deux vues issues du framebuffer XR. |

Les articulations sont exprimées dans le repère de suivi courant. L’acquisition lit les 25 poses individuelles. Pendant le suivi stable, les lectures groupées renseignent les matrices et les rayons, avec des lectures individuelles pour les extrémités du pouce et de l’index ainsi que le poignet. Une lecture groupée indisponible ou invalide fait revenir aux lectures individuelles. Pour chaque articulation, le centre affiché est la translation de la pose et le rayon provient de WebXR lorsqu’il est utilisable. Le rayon d’affichage de 8 mm sert seulement à dessiner un repère si une pose valide ne fournit pas de rayon exploitable. Une liaison visible joint les deux centres lorsqu’ils sont disponibles. Les objets de rendu sont rattachés au repère joueur, comme les rayons des manettes.

Soient `p_p` et `p_i` les positions du bout du pouce et du bout de l’index dans ce repère. La distance et le milieu de prise sont calculés pour chaque image à partir des poses observées.

```text
v = p_i − p_p
d = sqrt(v.x² + v.y² + v.z²)
c = (p_p + p_i) / 2
```

Le pincement se ferme à **22 mm** ou moins et s’ouvre à **35 mm** ou plus avec les seuils par défaut. Entre les deux seuils, l’état précédent persiste. Une main acquise ou réacquise doit d’abord passer par l’état ouvert. Le geste requiert les 25 poses valides et un rayon utilisable. En cas de suivi partiel, les repères articulaires valides restent visibles et la prise est annulée. L’utilisateur peut réessayer après une nouvelle ouverture et fermeture.

Pour une saisie, la pose du support associe `c` à l’orientation courante du poignet. La transformation monde du support est le produit de la matrice monde du joueur et de cette transformation de prise locale. L’objet suit ainsi la translation et la rotation lorsque l’utilisateur tourne son poignet. Le rayon utilise d’abord la pose fournie par le runtime puis, lorsque la pose du rayon est indisponible, une direction déterminée par les articulations de l’index.

- Au début du pincement, `Interaction` examine l’objet visé. Une cible saisissable acquise est réservée à la main courante. La prise du cœur dans la galerie demande une proximité de **25 cm**, ce qui laisse disponible la sélection de la mission au rayon à distance.
- Une sélection en attente est confirmée à l’ouverture si le rayon vise toujours la même cible. Les événements natifs `select` et `squeeze` émis par les sources de main sont écartés du chemin des manettes. Un même pincement n’exécute donc qu’un cycle d’interaction.
- Une ouverture volontaire après une prise transmet le point de relâchement à la mission. Une invalidation du suivi, un retrait de source ou une interruption annule la prise et restaure l’objet. La validation de dépôt et le score restent réservés à la logique de mission.
- Le cœur et le système nerveux réutilisent les cibles d’exploration et de sélection. Les poumons réutilisent les objets saisissables O₂ et CO₂ ainsi que les règles de leurs zones de dépôt.

## Voir les mains sur ordinateur

Lancer `npm run dev:local`, puis ouvrir `http://127.0.0.1:5180/?demoXR=1` dans Chrome avec WebGPU disponible. Le bouton **Démonstration WebXR** de l’accueil ouvre la même interface. Choisir **Hand Tracking**, puis exécuter un scénario. Les contrôles pilotent la position et l’orientation de chaque source de main, la pose de base et la flexion d’un doigt. IWER les applique via `XRDevice.hands`, `poseId`, `setFingerPose()` et `clearFingerPoses()`. La fermeture et l’ouverture graduelles utilisent `updatePinchValue()`. Le moteur mesure ensuite la distance sur les articulations effectivement émises. Les scénarios ciblent les organes existants et les molécules de la mission des poumons dans la progression de démonstration. [Contrôles des mains IWER](https://meta-quest.github.io/immersive-web-emulation-runtime/api/xr-hand-input.html).

Le panneau **Diagnostic WebXR** affiche la disponibilité, les mains détectées, leur état de suivi, leur nombre d’articulations valides sur 25, leur distance pouce–index et leur état de pincement. L’export `diagnostic-webxr.json` ajoute `handTracking` aux mesures courantes et `lastSession.handTracking` à l’instantané de fin. La distance s’exprime en mètres dans le JSON. L’historique conserve jusqu’à 20 interactions récentes. Les valeurs indisponibles valent `null`. Les matrices de pose et les noms d’objets restent hors du rapport.

Le libellé **Mode XR simulé — IWER** identifie le runtime d’émulation. Les poses simulées sollicitent le chemin des frames, du raycast, du rendu et des missions. Pour reproduire une occlusion tout en gardant la source connectée, le scénario de perte de suivi invalide les espaces articulaires via le drapeau interne de suivi d’IWER. Ce réglage d’émulation est réservé à la démonstration. Sur casque, le navigateur décide quand une pose devient indisponible.

## Tests automatisés

Exécuter `npm test` pour les tests unitaires et `npm run test:e2e` pour les scénarios Chrome. Sur le poste Windows où le contrôle des applications bloque la liaison native Rolldown de Vite, le projet fournit le mode Playwright `INSIDE_HUMAN_LOCAL=1`. Dans PowerShell, définir cette variable avant de lancer la commande Playwright. Ce mode utilise le serveur `dev:local` sans changer la configuration de sécurité Windows. [Configuration Playwright](../playwright.config.mjs).

Le test navigateur de la démonstration utilise directement les sources articulaires d’IWER. Il vérifie le changement de la pose du poignet depuis l’interface, le passage des gestes par le moteur, la perte temporaire des articulations et les diagnostics affichés et exportés. Un test séparé présente simultanément une main et une manette dans la session pour vérifier la coexistence. [Scénario de démonstration](../src/scripts/tests/e2e/xr-hand-demo.spec.mjs), [scénario d’interactions WebXR](../src/scripts/tests/e2e/xr-hand-tracking.spec.mjs).

La vérification de la phase 6 a réussi **50 tests unitaires sur 50** et **37 scénarios Playwright sur 37** avec Chrome, IWER et le serveur `dev:local`. Les 43 tests unitaires et les 34 scénarios des phases précédentes font partie de ces résultats.

## Validation sur Meta Quest 3 physique

1. Préparer un serveur **HTTPS local** reconnu par le casque sur un réseau autorisé, à partir de la même révision locale. Relever les versions Meta Horizon OS et Meta Quest Browser et utiliser une origine de test dédiée pour les scores. Le serveur `dev:local` écoute sur la boucle locale de l’ordinateur. Le protocole existant décrit la configuration HTTPS locale de Vite et l’alternative d’un serveur interne déjà approuvé. [Préparation HTTPS locale](VALIDATION_QUEST.md#1-préparer-le-poste-et-laccès-https).
2. Activer **Suivi des mains et du corps** dans les réglages du casque. Ouvrir l’application normale avec `?debugXR=1` dans Meta Quest Browser. Utiliser **Entrer en VR**, puis poser les manettes pour permettre le passage aux mains. Déplier **Diagnostic WebXR** pendant l’immersion si le miroir est disponible, ou après la sortie pour retrouver l’instantané. [Réglages de suivi du Quest — Meta](https://www.meta.com/en-gb/help/quest/290147772643252/?hl=en_GB).
3. Exécuter les essais ci-dessous. Pour chacun, relever la valeur mesurée, l’action observée et son résultat. Consigner séparément les essais encore à effectuer. Les résultats sous IWER et les observations du casque doivent figurer sur des lignes distinctes.

| Essai | Manipulation et résultat attendu |
| --- | --- |
| Détection et affichage | Présenter les deux mains séparément, puis ensemble. Vérifier la latéralité, les doigts et les segments visibles. Relever le nombre d’articulations suivies et la disponibilité de la fonctionnalité. |
| Pincement et sélection | Pointer un bouton d’exploration, puis une structure du cœur et un élément nerveux. Ouvrir et fermer le pincement lentement, le maintenir, puis le relâcher. Observer une action par geste complet, y compris si le navigateur émet aussi une sélection native. |
| Saisie, déplacement et orientation | Saisir le cœur de près dans la galerie et tourner doucement le poignet. Dans la mission respiratoire, déplacer et déposer un O₂ et un CO₂ dans leurs destinations respectives. Vérifier une seule validation pour chaque dépôt valide. |
| Occlusion et récupération | Pendant une prise, cacher une main en sécurité ou la retirer du champ de suivi. Vérifier le retour de l’objet et l’absence de dépôt et de variation de score. Représenter la main fermée, l’ouvrir, puis reprendre l’objet avec un nouveau pincement. |
| Coexistence ou basculement | Reprendre les manettes et vérifier la gâchette et le grip. Si le runtime présente simultanément une main et une manette, vérifier l’indépendance des entrées et la réservation d’un même objet. Si le runtime alterne les modes, relever les sources observées et vérifier les transitions. |
| Fermeture de la session | Quitter la VR pendant ou après un geste et retrouver le rendu bureau. Exporter le rapport puis vérifier le retour d’une nouvelle session sans geste résiduel. |

Consigner le statut **Réussi**, **Échec**, **Bloqué** ou **Non exécuté** pour chaque essai. Observer sur le casque la stabilité, la précision du mouvement, les occultations, la coexistence réellement exposée par Meta Quest Browser et le confort visuel. Les tests automatisés sur ordinateur portent sur le runtime IWER et sur des cas unitaires contrôlés. La validation physique reste à réaliser.
