# Felt & Brass

**Play it now:** [felt-and-brass.openwebarcade.com](https://felt-and-brass.openwebarcade.com) · [Open Web Arcade listing](https://openwebarcade.com/games/felt-and-brass)

[![Listed on Open Web Arcade](https://openwebarcade.com/badge.svg)](https://openwebarcade.com/games/felt-and-brass)

Open Web Arcade also lists other [open-source Three.js games](https://openwebarcade.com/engine/three-js).

Play a run of eight racks in a rainy Victorian billiards room, learn to leave the cue ball in position, or race the ghost to three. The table runs a deterministic 240 Hz simulation on desktop and touchscreens.

## Start at the practice table

**Shot school** has seven drills you can play in any order. Try the straight pot first. Pull down to the marked power and let go. The gold line shows the object ball’s path. The dashed blue line shows how the white will move after impact. The preview uses the recommended speed during a guided drill and 55% elsewhere, then follows your actual power as you pull back.

For **stop, follow and draw**, pot the numbered ball and leave the white inside the blue ring. Aim for a square hit and move the blue dot on the cue-ball pad toward the marked tip position. The lesson measures your finish in centimeters. Slow-mo repeats the shot at 45% speed. When it settles, the lines show the actual paths. Retry keeps your aim and spin. Hold Space to charge on a keyboard. The meter briefly holds at the suggested power in guided practice. Turn hints off to do it by feel.

**Right English** uses the cut shot layout again. Put the tip to the right of center, compensate for the change in line and use the short rail to get position. Watch both paths in slow motion to see where the cue ball turns.

**Beat the ghost** is a race to three racks inside Shot school. Tap clear cloth to place the white and choose *Set cue ball*. On a keyboard, the arrow keys move it, Shift makes smaller adjustments and Enter confirms. Hit the lowest ball first and sink 1, 2 and 3 in order. Clear all three without a miss to win a rack. A scratch, wrong first contact or out-of-order pot also gives the rack to the ghost. The format adapts [Dr. Dave’s three-ball drill](https://drdavepoolinfo.com/FAQ/drill/3-ball/) and [ghost practice](https://drdavepoolinfo.com/faq/rating/playing-the-ghost/). Only Parlor run and Daily parlor post scores. Drill progress stays on the device.

![Felt & Brass — Rainy Midnight Parlor](docs/cover.jpg)

| Brass Bumper & Magnetic Field Combo | Between-Rack Brass Relic Draft |
| --- | --- |
| ![Ante III Brass Bumper action shot](docs/action-shot.jpg) | ![Brass Relic Draft screen](docs/relic-draft.jpg) |

## The parlor

- Collect brass relics between racks, bank for multipliers, break glass into crystals and watch for the rotating gold pocket. Daily parlor gives everyone the same seed.
- Swept contacts resolve thin cuts and pocket jaws. Cloth slip, spin transfer, throw and cushion friction determine the next position. A right tip offset sends the cue ball slightly left and vice versa, using a 48 cm [natural pivot length](https://drdavepoolinfo.com/faq/cue/natural-pivot-length/). The chalk guide runs an isolated copy of those contacts. It stops at secondary balls and has a limited range. Ricochet Chalk extends it.
- The room combines three Cycles atlases, local directional probes, a spatial reflection atlas, live shadows and nearby ball reflections. A 4K night panorama sits behind the wet window. The WebGL2 scene resolves multisampled color and depth before bloom and AgX.
- Web Audio synthesizes the cue tip, rolling impacts, pocket drops, glass and combo chords.

## Controls

On a phone, the table opens overhead. Rotate to play either way. Tap a ball to aim, drag sideways to adjust, then pull down on the felt and release. Slide back up to cancel. Use the white pad for spin and the arrows for fine aim. The table icon switches to the cue view. Pause shows the full drill tips, active relics and rack rules.

| Action | Input |
|---|---|
| Aim | Click or tap a ball, drag sideways or use `A` / `D`. Hold `Shift` or use the on-screen fine aim arrows for small adjustments. |
| Cue Power & Strike | Drag downward & release, drag the Brass Power Gauge, or hold & release `Space` |
| Cancel Stroke | Slide back up, right-click or press `Esc` while pulling back |
| Cue-Ball English Spin | Click/drag bottom-right cue ball pad, or `W`/`S` (follow/draw), `Q`/`E` (side), `C` (center) |
| Overhead Tactical View | `V`, or `Tab` in a run |
| Pause / Restart / Mute | `P` or `Esc` / `R` / `M` |

## Development
```bash
npm install
npm run dev       # Vite dev server on http://localhost:5201
npm test          # Deterministic physics & roguelike unit tests
npm run typecheck # Strict TypeScript check
npm run build     # Production build in ./dist (base: './')
```

The `?mute=1` launch option keeps sound off without writing a preference. Use this for browser checks. With Playwright and Chromium installed and `dist/` built, run `LIGHT=1 node scripts/visual.mjs`. Add `CHECK_PLAY=1` for gameplay and score checks, `MOBILE=1` for touch and rotation, `MOBILE=1 SMALL_PHONE=1` for touch-only pots at 320 × 568 and 568 × 320 plus a full-power break, or `LIMITED_GL=1` to disable float targets and hardware multisampling. Use a different `OUT` folder per run. Each run verifies muted launch before navigating.

For a GPU comparison on a subscription-backed Mergestorm NVIDIA box, run `LIGHT=1 MOBILE=1 PACING=1 DPR=2 SLOWDOWN=8 node scripts/visual.mjs` for portrait. Add `LANDSCAPE=1` for landscape. To check a denser display, use `DPR=3 SLOWDOWN=4` in both orientations. Chrome emulates a 390×844 or 844×390 touch screen. The harness verifies full-resolution 4× MSAA (phones draw up to three million pixels, which covers both of these screens at 3x) and records frame intervals, main-thread submission time, draw calls and triangles across the whole frame. It reports the 99th percentile, worst frame and counts of intervals over 25 ms and 50 ms so a rounded average cannot hide skipped refreshes. It starts a fresh daily rack for the cue view. For a 60 Hz display, `steady60` requires at least 59.5 fps, a 95th percentile frame interval of at most 18 ms, no interval over 25 ms and a draw on every active frame in all three samples. Check multiple runs of both orientations before calling the result steady. Compare builds on the same machine and day. CPU slowdown does not emulate a phone GPU, memory pressure or thermal throttling.

Use `LIGHT=1 MOBILE=1 SMALL_PHONE=1 DPR=1 LIMITED_GL=1 node scripts/visual.mjs` to repeat the small-screen controls and rotation checks with two reported logical processors, no multisampling and no floating-point color targets. This changes the capabilities reported to the game. To check the separate HDR path on devices without multisampling, use `LIGHT=1 LIMITED_GL=hdr node scripts/visual.mjs`.

### Re-baking the 3D Parlor in Blender
Requires Blender 4.4+ and CC0 Poly Haven assets in `assets_raw/`:
```bash
/Applications/Blender.app/Contents/MacOS/Blender --background --python blender/build_and_bake.py
```

After exporting, follow the [surface preparation notes](ASSETS.md), [static lightmap instructions](docs/static-lightmaps.md), [table lightfield instructions](docs/lightfield.md) and [room reflection bake](docs/room-environment.md). Then rebuild the [phone files](docs/phone-files.md). The capture uses the finished room and the bundled exterior panorama.

## Remix it
Make it your own: change the balls, the relics, the racks or the rules, by hand or with an AI agent. [REMIX.md](REMIX.md) explains how, the fun values are in [`src/remix.config.ts`](src/remix.config.ts), and [openwebarcade.com/games/felt-and-brass/remix](https://openwebarcade.com/games/felt-and-brass/remix) shows how to publish your version.

## License
MIT License — see [LICENSE](LICENSE). External CC0 asset attributions are listed in [ASSETS.md](ASSETS.md).
