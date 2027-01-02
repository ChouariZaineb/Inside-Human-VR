# Intégration et déploiement continus (CI/CD)

**Auteur** : Chouari Zaineb · **Date** : 12 novembre 2026, mise à jour le 28 novembre 2026 (workflow unique) ·
**Rôle** : automatisation des tests et de la mise en ligne

Le projet utilise **GitHub Actions** : un seul fichier de configuration, **`.github/workflows/ci-cd.yml`**, que GitHub
exécute automatiquement sur ses serveurs. Il enchaîne trois jobs : **build → e2e → deploy**.
Le site n'est mis en ligne **que si tous les tests passent** (tests unitaires ET tests de bout en bout en VR simulée).

```mermaid
flowchart LR
    A["git push<br/>ou pull request"] --> B["job build<br/>npm ci · npm test · npm run build"]
    B -->|✅| C["job e2e<br/>tests de bout en bout<br/>Playwright + VR simulée"]
    B -->|❌| F["Croix rouge :<br/>on corrige avant de fusionner"]
    C -->|❌| F
    C -->|✅ push sur main| D["job deploy<br/>artefact validé → GitHub Pages"]
    C -->|✅ autre branche / PR| E["Coche verte :<br/>la branche peut être fusionnée"]
    D --> G["GitHub Pages (HTTPS)<br/>chouarizaineb.github.io/Inside-Human-VR"]
```

## 1. Déclencheurs et environnement

| Réglage | Valeur |
|---|---|
| Déclencheurs | `push` sur `main`, `develop` et `feature/**` ; `pull_request` vers `main` et `develop` ; `workflow_dispatch` (bouton *Run workflow* de l'onglet **Actions**) |
| Machine | `runs-on: ubuntu-26.04` pour les trois jobs (version fixe plutôt que `ubuntu-latest`, pour que la machine ne change pas sans qu'on le décide) |
| Node.js | **26.13.1**, version LTS « Lithium » (`actions/setup-node` avec `cache: npm`) ; la même version est indiquée dans `.nvmrc` et dans `package.json` (`"engines": { "node": ">=26.13.1" }`) |
| Actions officielles | `actions/checkout@v7`, `actions/setup-node@v7`, `actions/upload-artifact@v7`, `actions/download-artifact@v8`, `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`, `actions/deploy-pages@v5` |
| Annulation | Un nouveau push sur la même branche annule le passage précédent, sauf sur `main` (on n'interrompt jamais une publication) |

## 2. Job `build` : installation, tests unitaires et build

| Étape | Commande | Ce qui est vérifié |
|---|---|---|
| 1 | `npm ci` | Le projet s'installe avec les versions exactes de `package-lock.json` |
| 2 | `npm test` | Les tests unitaires (`src/scripts/tests/*.test.mjs` : progression, score, tableau de bord, visite et libération des ressources) passent |
| 3 | `npm run build` | Le build de production est transmis aux jobs Playwright et déploiement |

## 3. Job `e2e` : tests de bout en bout (`needs: build`)

| Étape | Commande | Ce qui est vérifié |
|---|---|---|
| 1 | `npm ci` | Installation |
| 2 | `npx playwright install --with-deps chromium` | Le navigateur de test est installé |
| 3 | Téléchargement du build | Playwright teste les ressources et la PWA sur le build produit par le job build |
| 4 | `npm run test:e2e -- --shard=N/8` | Les **44 tests**, répartis sur 8 machines en parallèle, couvrent WebGPU, WebXR, le réticule, les missions anatomiques, les scores, les sauvegardes et la PWA. Les tests fonctionnels utilisent un build Vite en mode e2e, sous `/Inside-Human-VR/` |
| 5 | Envoi du rapport (`if: always()`) | Le rapport Playwright (captures et traces en cas d'échec) est téléchargeable 14 jours depuis l'onglet **Actions** (un artefact `rapport-playwright-N` par machine) |

Sur les serveurs Linux de GitHub, il n'y a pas de carte graphique : WebGPU passe par **SwiftShader**, le rendu logiciel
de Chromium (options dans `playwright.config.mjs`). Le code testé est exactement le même que sur un PC.

**Pourquoi 8 machines ?** Sans carte graphique, l'accueil et les poumons (682 000 triangles) tournent à environ 0,5 image
par seconde en VR (mesure faite sur une machine à 2 processeurs). Chaque action simulée attend plusieurs images, et la suite entière dépassait la limite de 45 minutes.
`strategy.matrix` lance 8 copies du job `e2e` ; chacune exécute un huitième des tests (`--shard`). Avec `fail-fast: false`,
une partie en échec n'arrête pas les autres. Le site n'est publié que si les 8 parties réussissent.

## 4. Job `deploy` : mise en ligne (`needs: [build, e2e]`)

**Quand ?** Seulement pour un `push` sur `main` (`if: github.event_name == 'push' && github.ref == 'refs/heads/main'`),
et seulement si `build` ET `e2e` ont réussi.

| Étape | Ce qui se passe |
|---|---|
| 1 | Récupération du dossier `dist/` validé par Playwright |
| 2 | `actions/configure-pages` prépare GitHub Pages |
| 3 | `actions/upload-pages-artifact` envoie `dist/` |
| 4 | `actions/deploy-pages` publie : **https://chouarizaineb.github.io/Inside-Human-VR/** |

Ce job a ses propres droits (`pages: write`, `id-token: write`), l'environnement `github-pages` (l'adresse publiée
s'affiche dans le résumé du passage) et `concurrency: { group: pages, cancel-in-progress: false }` : un seul
déploiement à la fois, et un déploiement commencé n'est jamais interrompu.

**Pourquoi ça fonctionne sans modification du code :**
- `vite.config.mjs` utilise `base: './'` : tous les chemins sont relatifs, donc l'application marche dans le sous-dossier `/Inside-Human-VR/` ;
- `missions.json`, les modèles `.glb` et le décodeur Draco (`assets/models/tools/draco/`) sont chargés avec le chemin de base de Vite (`import.meta.env.BASE_URL`) ;
- le plugin `inside-human-static-files` copie `src/assets/`, `src/sw.mjs` et `src/manifest.webmanifest` tels quels dans `dist/`,
  sauf `src/assets/models/sandbox/` (pages d'essai, construites par Vite dans `dist/assets/models/sandbox/`) et les outils de
  `src/assets/models/tools/` (seul `tools/draco/` est publié : jamais de `.blend`, `.py`, `.ps1` ni de script de migration) ;
  les autres fichiers gardent
  leurs adresses (`/sw.mjs`, `/manifest.webmanifest`, `/assets/models/*.glb`…) ;
- le Service Worker est enregistré avec une portée relative (`./sw.mjs`, `scope: './'`) ;
- GitHub Pages fournit le **HTTPS**, obligatoire pour WebXR et pour le Service Worker.

## 5. Mise en place (une seule fois)

1. Sur GitHub : **Settings → Pages → Build and deployment → Source : GitHub Actions**.
2. Fusionner `.github/workflows/ci-cd.yml` dans `main`.
3. Onglet **Actions** : le workflow **CI/CD** apparaît et se lance.

## 6. Lire les résultats

- **Onglet Actions** : la liste des passages, avec leur durée et leur résultat. Un clic sur un passage montre les trois jobs, chaque étape et ses messages.
- **Pull request** : en bas, la section *Checks* indique l'état des jobs `build` et `e2e` avant la fusion.
- **Badge** en haut du README : l'état du workflow `ci-cd.yml`.
- **Lien de démo** en haut du README : la dernière version publiée.
