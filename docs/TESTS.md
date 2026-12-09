# Tests d'Inside Human VR

**Auteur** : Chouari Zaineb · **Date** : 12 novembre 2026 · **Rôle** : qualité, tests d'intégration de bout en bout

Le projet utilise deux suites automatisées.

| Niveau | Outil | Commande | Ce qui est testé |
|---|---|---|---|
| Tests unitaires | `node --test` | `npm test` | Progression, tableau de bord, visite, ressources, cycle de vie XR, contrôleurs, interactions, téléportation et diagnostics. |
| Tests de bout en bout | Playwright et IWER | `npm run test:e2e` | Navigateur Chromium ou Chrome avec WebGPU, VR simulée, trois systèmes anatomiques, progression, diagnostics et PWA hors ligne. |

---

## 1. Principe des tests de bout en bout

La configuration standard démarre Vite en développement sur le port 5173 et sert le build de production sur le port 4173
pour les tests PWA. La CI teste aussi les parcours fonctionnels sur un build dédié au port 4174. Playwright utilise Chrome
sous Windows et macOS, et Chromium avec SwiftShader sous Linux. Sans `HEADLESS=1`, le navigateur s'ouvre dans une fenêtre.
[playwright.config.mjs](../playwright.config.mjs), [workflow](../.github/workflows/ci-cd.yml).

Les scénarios immersifs injectent IWER avant le chargement et pilotent les poses et boutons d’un Quest 3 simulé. Le test de
stéréoscopie active explicitement les deux yeux. Il contrôle les projections asymétriques, la conversion des viewports,
les changements de nombre de vues et la couleur des pixels après copie. La validation physique est décrite séparément.
[stereo.spec.mjs](../src/scripts/tests/e2e/stereo.spec.mjs), [VALIDATION_QUEST.md](VALIDATION_QUEST.md).

## 2. Couverture des scénarios

| Domaine | Suites principales | Contrôles |
|---|---|---|
| WebGPU, scène d’accueil, Three.js r187 | `demarrage.spec.mjs`, `cdn.spec.mjs` | Backend, corps humain et chargement des modules depuis jsDelivr. |
| Cycle de vie XR | `xr-lifecycle.test.mjs`, `vr.spec.mjs` | Démarrages concurrents, erreurs, fin pendant initialisation, trois allers-retours bureau/VR. |
| Stéréoscopie | `stereo.spec.mjs` | Première image et suivantes, deux viewports non vides et décalés verticalement, projections converties, vues dynamiques, repères distincts et déplacement du joueur. |
| Entrées, navigation et interruptions XR | `xr-input.test.mjs`, `xr-interaction.test.mjs`, `teleport.test.mjs`, `vr.spec.mjs`, `xr-exit.spec.mjs`, `xr-interruptions.spec.mjs` | Déduplication, perte de suivi, sélection sur pose d’événement, saisie exclusive, annulations, reprise, sorties et conservation de la progression après une interruption. |
| Anatomie et progression | `coeur.spec.mjs`, `respiration.spec.mjs`, `poumons.spec.mjs`, `nerveux.spec.mjs`, `biologie.spec.mjs`, `parcours.spec.mjs` | Modèles, interactions des trois systèmes, scores, déblocages, reprise après rechargement et libération des ressources. |
| PWA | `demarrage.spec.mjs`, `pwa.spec.mjs` | Manifeste, icônes, Service Worker et redémarrage après passage hors ligne. |
| Diagnostic | `xr-diagnostics.test.mjs`, `xr-diagnostics.spec.mjs` | Activation explicite, indisponibilité de WebXR, identification d’IWER, télémétrie des deux yeux et des contrôleurs, historique, export JSON et filtrage des données. |

## 3. Lancer les tests

```powershell
npm ci
npm test
npm run test:e2e
npm run test:e2e:report
npm exec -- playwright test stereo.spec.mjs
```

Le mode `INSIDE_HUMAN_LOCAL=1` utilise le serveur de développement Node du projet sur `http://127.0.0.1:5180`.
Les mêmes scénarios s’y exécutent, y compris la PWA, avec le Service Worker et les fichiers servis par ce mode.
Le build et son aperçu Vite se vérifient avec `npm run build` et la configuration standard. Pour lancer les tests
locaux sous PowerShell sans ouvrir de fenêtre de navigateur :

```powershell
$env:INSIDE_HUMAN_LOCAL = '1'
$env:HEADLESS = '1'
npm run test:e2e
```

Playwright garde un rapport HTML, des captures et des traces des tests en échec dans les dossiers locaux
`playwright-report/` et `test-results/`. Pour vérifier les pages d’essai des visuels, les ouvrir depuis `npm run dev`
à l’adresse `/assets/models/sandbox/<page>.html`.

## 4. Résultats de la phase 4

| Vérification | Résultat local |
|---|---|
| Tests unitaires, Node.js 26.13.1 | **43/43 tests réussis**, dont 4 nouveaux tests de diagnostic. |
| Playwright ciblé sur les diagnostics | **2/2 scénarios réussis** en 11,8 s. |
| Suite Playwright complète | **30/30 scénarios réussis** en 2,2 min avec Chrome en mode sans fenêtre, le serveur `INSIDE_HUMAN_LOCAL=1` et IWER pour les scénarios immersifs. |
| Build de production Vite | La stratégie Windows de contrôle des applications bloque le chargement de la liaison native de Rolldown. |

Le premier passage Playwright a réussi 29 scénarios sur 30. Le canvas en plein écran IWER interceptait le clic sur le panneau HTML.
Le scénario vérifie désormais l’instantané du gestionnaire pendant l’immersion, puis le panneau et le rapport JSON après la sortie.
Les résultats Playwright valident le rendu simulé. Les essais physiques et la cadence du compositeur restent à vérifier sur
casque. [Protocole Meta Quest 3](VALIDATION_QUEST.md).

## 5. Un bug trouvé par les tests

Au premier passage, le scénario « 6 molécules » a échoué : 2 des 3 places d'arrivée du CO₂ dans l'alvéole étaient à
1,28 m de son centre, alors que la zone de dépôt de l'alvéole s'arrête à 1,25 m (`LungsLevel._zoneAt`). Une molécule
déposée à ces places n'était donc pas reconnue. Les places ont été rapprochées de la paroi (15 cm au lieu de 25 cm) :
toutes sont maintenant à moins de 1,20 m du centre (voir `docs/PIPELINE_XR.md`, section 11).
