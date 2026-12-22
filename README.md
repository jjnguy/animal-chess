# Animal Chess Studio — Rabbit vs. Squirrel

Browser-based 3D STL chess set generator built with Three.js. Preloaded with Rabbit and Squirrel models (or upload any custom `.stl` mascots) to generate FDM support-free chess pieces with customizable ranked pedestal bases, role relief icons, and headgear.

## Live App
Once GitHub Pages finishes deploying, the generator is hosted at:
**https://jjnguy.github.io/animal-chess/**

## Features
- **Two Preloaded Teams + Custom STL Upload:** Rabbit vs. Squirrel out of the box, normalized to matching chess scale with automatic rank progression (*Pawn 1.00×*, *Rook/Knight/Bishop 1.16×*, *Queen/King 1.25×*), or swap either mascot with your own `.stl`.
- **Support-Free FDM Pedestals & Icons:** Turned circular pedestals (*38 mm* Fortress, Heraldic Shield, and Mitre Column; *46 mm* two-tier Queen and King bases) with beveled 3D role relief icons (castle turret, horse head, bishop mitre, queen tiara, king cross pattée).
- **Support-Free Headgear + Live 3D Gizmo:** *Acorn Beret*, *Castle Turret*, *Chess Horse-Head Crest*, *Slotted Bishop Mitre*, *8-Pointed Queen Coronet*, and *Staunton Open Royal King Crown*, with interactive 3D Move/Tilt gizmos and a live **🔥 FDM Overhang Check (>45°)** preview shader.
- **Slicer-Ready Binary STL & Full-Set ZIP Export:** Export single pieces, 6-piece team sets, or a full 12-piece Z-up binary STL archive with a `PRINT_MANIFEST.txt`.
