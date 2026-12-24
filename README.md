# Felt & Brass

**Play it now:** [felt-and-brass.openwebarcade.com](https://felt-and-brass.openwebarcade.com) · [Open Web Arcade listing](https://openwebarcade.com/games/felt-and-brass)

[![Listed on Open Web Arcade](https://openwebarcade.com/badge.svg)](https://openwebarcade.com/games/felt-and-brass)

Open Web Arcade also lists other [open-source Three.js games](https://openwebarcade.com/engine/three-js).

A Cycles-baked photorealistic 3D billiards roguelike (*Balatro* meets velvet-parlor pool) built with Three.js, WebGL2 AgX post-processing, deterministic 240 Hz TypeScript billiards physics, and 100% procedural WebAudio.

![Felt & Brass — Rainy Midnight Parlor](docs/cover.jpg)

| Brass Bumper & Magnetic Field Combo | Between-Rack Brass Relic Draft |
| --- | --- |
| ![Ante III Brass Bumper action shot](docs/action-shot.jpg) | ![Brass Relic Draft screen](docs/relic-draft.jpg) |

## Features
- **Cycles-Baked Victorian Velvet Parlor:** Blender 4.4 Metal GPU multi-bounce HDR lightmaps (`lm_table.webp`, `lm_arch.webp`, `lm_props.webp`), a 360° indoor parlor reflection probe (`env_parlor.hdr`) for razor-sharp clearcoat lamp reflections on every rolling ball, live overhead shadows, and drifting lamplight dust motes.
- **Deterministic 240 Hz Billiards Physics:** Authentic follow/draw sliding friction, side-English cushion throw, custom ball masses (including the `2.8×` mass Cast-Iron 8-Ball), cushion jaw knuckles, and honest predictive chalk aiming with ghost-ball contact visualization.
- **Exotic Roguelike Balls & 10 Brass Relics:** Glass Balls that shatter on high-speed impact into 3 scoring crystal shards, `2.5×` Gold Bullion Balls, trajectory-bending Magnet Balls, bank-purifiable Obsidian Hazard Balls, Rotating `2×` Golden Pockets, and 10 synergistic Brass Relics that physically sit on the mahogany rail tray.
- **8 Escalating Antes + Endless Parlor + Daily Parlor:** Climb through eight themed formations with Chips × Mult scoring, multi-pot chains, dramatic `0.35×` slow-mo highlights, and a deterministic calendar-seeded Daily Parlor leaderboard.
- **100% Procedural WebAudio:** Synthesized phenolic ball clacks, maple cue strikes, felt cushion thumps, leather pocket drops, crystalline glass shatters, brass bumper chimes, and ascending parlor vibraphone combo chords.

## Controls
| Action | Input |
|---|---|
| Aim | Click or tap a ball, drag left/right, or `A` / `D` (`←` / `→`); hold `Shift` for fine precision |
| Cue Power & Strike | Drag downward & release, drag the Brass Power Gauge, or hold & release `Space` |
| Cancel Stroke | Right-click or `Esc` while pulling back |
| Cue-Ball English Spin | Click/drag bottom-right cue ball pad, or `W`/`S` (follow/draw), `Q`/`E` (side), `C` (center) |
| Overhead Tactical View | `V` or `Tab` |
| Pause / Restart / Mute | `P` or `Esc` / `R` / `M` |

## Development
```bash
npm install
npm run dev       # Vite dev server on http://localhost:5201
npm test          # Deterministic physics & roguelike unit tests
npm run typecheck # Strict TypeScript check
npm run build     # Production build in ./dist (base: './')
```

### Re-baking the 3D Parlor in Blender
Requires Blender 4.4+ and CC0 Poly Haven assets in `assets_raw/`:
```bash
/Applications/Blender.app/Contents/MacOS/Blender --background --python blender/build_and_bake.py
```

## Remix it
Make it your own: change the balls, the relics, the racks or the rules, by hand or with an AI agent. [REMIX.md](REMIX.md) explains how, the fun values are in [`src/remix.config.ts`](src/remix.config.ts), and [openwebarcade.com/games/felt-and-brass/remix](https://openwebarcade.com/games/felt-and-brass/remix) shows how to publish your version.

## License
MIT License — see [LICENSE](LICENSE). External CC0 asset attributions are listed in [ASSETS.md](ASSETS.md).
