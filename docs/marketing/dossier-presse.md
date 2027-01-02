# Dossier de presse — Inside Human VR

**Inside Human VR** est une application de réalité virtuelle et augmentée (WebXR) qui fait explorer le corps humain aux élèves : le cœur, les poumons et le cerveau, à travers des missions courtes.

## En une phrase
Un voyage immersif dans le corps humain, jouable dans un casque, sur un téléphone posé sur la table (réalité augmentée) ou dans un navigateur, sans installation et même hors ligne.

## Le projet
- **Public** : collégiens, lycéens, étudiants et curieux.
- **Principe** : trois niveaux (cœur → poumons → cerveau), chacun avec une phase d'exploration, une mission et un score ; un niveau se débloque quand le précédent est réussi.
- **Points forts** : organes 3D réalistes qui battent et respirent, visite guidée commentée du système respiratoire, réalité augmentée « Voir sur ma table », sélection avec les mains, sons spatialisés, explications lues à voix haute, reprise de partie.
- **Technique** : Three.js (WebGPU), shaders TSL, WebXR Device API (VR, AR, hit-test, ancres, plans, maillage, profondeur, mains, couches), application web progressive (PWA, hors ligne).
- **Confidentialité** : en réalité augmentée, les images de la caméra et les données de la pièce restent sur l'appareil ; rien n'est enregistré ni envoyé.

## L'équipe (École Supérieure des Communications de Tunis — Sup'Com)
- **Chouari Zaineb** — moteur et réalité virtuelle
- **Hentati Yessmine** — visuels, shaders, son
- **Malouli Melek** — jeu, données, interface

## Chiffres et faits à citer
- 3 organes, 3 missions, 1 application web.
- Cœur au repos : environ 72 battements/minute ; respiration : environ 15 cycles/minute (valeurs utilisées dans l'application, modifiables).

## Visuels disponibles
- `affiche.png` / `affiche.pdf` (A4)
- `rendu/` : captures des trois missions (avant / après le rendu réaliste)
- `xr/` : captures de la réalité augmentée et des mains en VR
- `video/inside-human-vr-demo.mp4` : vidéo de démonstration (5 min, voix off, sans musique)

## Mentions
- Modèles 3D sous licence libre (CC0, CC BY, CC BY-SA) ; voir `ATTRIBUTION.md` et `CREDITS.md`.
- Contenu pédagogique à faire relire par un enseignant de biologie avant diffusion publique.
- Contact : dépôt https://github.com/ChouariZaineb/Inside-Human-VR
