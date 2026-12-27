# Tâches de Hentati Yessmine — visuels, shaders et son

Suivi de la fiche « Répartition des tâches sur 3 semaines ». Chaque ligne renvoie aux fichiers du dépôt.

## Semaine 1 — le cœur bat et le sang circule

| Tâche | État | Fichiers |
|---|---|---|
| Modèles 3D libres (cœur, vaisseaux), allégés, exportés en GLB compressé (Draco) | ✅ | `src/assets/models/heart.glb` (NIH 3D, CC0, Draco : 3,99 Mo → 0,89 Mo), `vessels.glb` (Z-Anatomy, CC BY-SA 4.0, 4 065 841 → 196 289 triangles, Draco) |
| `CREDITS.md` avec la licence de chaque modèle et de chaque son | ✅ | `CREDITS.md`, `ATTRIBUTION.md` |
| `Particles` : globules rouges en `InstancedMesh` | ✅ | `src/scripts/systems/Particles.mjs` (utilisé par `CardiacCircuit.mjs` et `LungsLevel.mjs`) |
| Shaders TSL `bloodFlow` et `tissuePulse` | ✅ | `src/scripts/shaders/bloodFlow.mjs`, `tissuePulse.mjs` (battement du cœur dans `HeartLevel.mjs`) |

## Semaine 2 — les poumons respirent, les neurones s'allument, le son est en place

| Tâche | État | Fichiers |
|---|---|---|
| Modèles des poumons et du cerveau (GLB Draco), `CREDITS.md` complété | ✅ | `src/assets/models/lungs.glb`, `brain.glb`, `skeleton.glb`, `neuron.glb` (Draco) |
| Respiration et sang bleu → rouge en TSL | ✅ | `src/scripts/shaders/breathing.mjs`, `lungTissue.mjs`, `bloodFlow.mjs` |
| Shader `neuronSignal` : influx nerveux lumineux | ✅ | `src/scripts/shaders/neuronSignal.mjs` (utilisé par `NervousAtlas.mjs`) |
| `AudioManager` : battements, respiration, ambiance, son spatialisé | ✅ | `src/scripts/core/AudioManager.mjs` (Web Audio, HRTF, touche M) |

## Semaine 3 — la vidéo et les supports marketing sont prêts

| Tâche | État | Fichiers |
|---|---|---|
| Finitions : brouillard, lumières, effets de réussite et d'erreur | ✅ | `src/scripts/systems/Effects.mjs` (ambiance et fond par organe), `src/scripts/shaders/organMaterials.mjs` (matières physiques et éclairage d'environnement), captures avant / après dans `docs/marketing/rendu/` |
| Lecture des explications à voix haute (Web Speech API) | ✅ | `src/scripts/core/Voice.mjs`, `Narration.mjs` (repli MP3 sur le casque) |
| Vidéo de démonstration (5 min, voix off, sans musique, diapositive de garde) | ✅ | `docs/marketing/video/inside-human-vr-demo.mp4`, générée par `src/assets/models/tools/video/generer-video.mjs` ; texte dans `scenes.mjs` et `docs/marketing/script-video.md` |
| Affiche et dossier de presse court | ✅ | `docs/marketing/poster.html` → `affiche.png`, `affiche.pdf` ; `docs/marketing/dossier-presse.md` |
| Design Notebook : diagrammes de cas d'utilisation et de classes | ✅ | `docs/design-notebook/use-case.mmd` / `.png`, `classes.mmd` / `.png` |

## Points à faire valider

- **Voix off** : générée avec la voix Windows « Microsoft Hortense » ; ses droits de diffusion restent à vérifier. Pour utiliser votre propre voix, enregistrez un fichier par scène (`00-titre.wav`, `01-accueil.wav`, …) puis lancez `node src/assets/models/tools/video/generer-video.mjs --voix=dossier`.
- **Contenu scientifique** : à faire relire par un enseignant de biologie (voir `src/assets/missions/missions.json`).

## Refaire la vidéo

```bash
npx vite build --mode e2e --outDir dist-video     # build qui expose window.app (dans src/dist-video)
npx vite preview --outDir dist-video --port 4175  # dans un autre terminal
node src/assets/models/tools/video/generer-video.mjs --url=https://localhost:4175
node src/assets/models/tools/video/generer-video.mjs --url=https://localhost:4175 --seulement=02-coeur   # une seule scène
```

Il faut Chrome, ffmpeg dans le `PATH` et Windows (pour la synthèse vocale). Supprimez ensuite `src/dist-video/`.
