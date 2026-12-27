# Remix Felt & Brass

Felt & Brass is billiards played as a run of eight racks: the player aims the cue, pots balls for points and multipliers, and picks a relic that bends the rules after each rack. Reach the target before the shots run out, or the run ends; after the eighth rack it goes on without an end. It is built with TypeScript, Vite and Three.js, its billiards run in plain code at 240 steps a second, and its sounds are made in code.

## Start here

Node 22.18 or newer. No key, no Blender and no other download is needed.

```bash
npm ci
npm run dev       # http://localhost:5201
npm test          # must stay green
npm run build     # type check, then the finished game in dist/
```

To publish, follow `https://openwebarcade.com/games/felt-and-brass/remix.md`.

## Change the numbers

They are all in `src/remix.config.ts`, with the unit and a sensible range next to each. Change values, never delete keys. The most fun ones:

| Value | What a player notices | Range |
| --- | --- | --- |
| `shot.maxSpeed`, `shot.minSpeed` | How hard a full and a soft stroke are, in metres a second | 3 to 9, 0.2 to 1.5 |
| `shot.pivotLength` | Natural pivot length in meters. A longer pivot reduces deflection when using side spin. | 0.32 to 0.65 |
| `shot.topSpin`, `shot.sideSpin` | Spin leverage per radius of vertical tip offset, then maximum side spin in radians per second at full power | 0 to 4, 0 to 230 |
| `table.rollFriction`, `table.ballBounce`, `table.railBounce` | Ice or tall grass; how lively balls and cushions are | 0.004 to 0.05, 0.5 to 1, 0.4 to 1 |
| `balls.colors`, `balls.ivory`, `balls.cueDots` | The paint of the balls; keep eight colors | hex |
| `balls.iron`, `balls.gold`, `balls.glass`, `balls.magnet` | Weight (`mass`), points (`chips`) and words of each special ball | 0.3 to 4, 0 to 1000 |
| `balls.obsidian.bankedChips`, `balls.obsidian.curseChips` | What the cursed ball pays after a cushion, and costs without one | 0 to 1000, 0 to 500 |
| `balls.magnetRange`, `balls.magnetPull` | How far and how hard magnets pull; a pull below 0 pushes | 0.1 to 0.8, -6 to 6 |
| `balls.glassBreakSpeed`, `balls.glassBreakChips`, `balls.shardChips` | How easily glass breaks, what it pays, and what each shard pays | 0.3 to 6, 0 to 1000, 0 to 500 |
| `bumper.x`, `bumper.z`, `bumper.bounce`, `bumper.chips` | Where the brass pin stands, its kick and its points | see the file |
| `scoring.bankMult`, `scoring.chainMult`, `scoring.scratchPenalty` | What tricky shots are worth, what losing the cue ball costs | 0 to 4, 0 to 3, 0 to 300 |
| `relicPower.breakMass`, `relicPower.pocketScale`, `relicPower.refundShots` | How strong the relics are; there are more in the file | see the file |
| `relics` | Name, sign, color and text of each relic. Numbers in a text are plain words: change them too | short |
| `levels`, `endlessGrowth` | The racks: `title`, `formation`, `targetScore`, `shots`, special balls; add or remove entries, but keep at least one. How fast the endless racks get harder | 1 to 12 racks, 1.1 to 2 |
| `look.clothTint`, `look.woodTint` | Shade of the cloth and the wood; red, green, blue | 0 to 1 each |
| `look.tableLight`, `look.cueShaft`, `look.aimLine`, `look.lampGlass` | Light on the table, cue, aiming line, lamp shades | hex |
| `look.tableLightPower`, `look.slowMotion` | How bright the table is, the speed of time in big moments | 0 to 2.5, 0.1 to 1 |
| `sound.volume`, `sound.roomTone`, `sound.chime` | Loudness, the hum of the room, the notes for potted balls | 0 to 1, 0 to 0.1, hertz |
| `words.winTitle`, `words.loseTitle`, `words.bumperName` | The last screens and the name of the pin | short |

## Change what things are

One unit is a metre, y is up, the table lies along x, and the cloth is at y = 0.82 (`FELT_Y`). An angle of 0 points along +x, from the cue ball to the rack.

| Thing | Look | What the code expects | Sound in `src/audio/parlor-audio.ts` |
| --- | --- | --- | --- |
| Balls | `BallMaterialLibrary.getMaterial` in `src/render/ball-textures.ts` paints them, `syncBallMeshes` in `src/main.ts` makes and rolls them | One mesh for each ball, its origin in the middle, 0.0286 from the cloth | `playBallClack`, `playPocketPot`, `playGlassShatter` |
| Relics on the rail | `syncRelicTokens` in `src/render/vfx.ts`, by the `shape` in `src/sim/relics.ts` | A small group up to 0.05 wide, its foot at y = 0 | `playRelicSelect`, `playRelicProc` |
| Brass pin | `bumperGroup` in `src/render/vfx.ts` | Foot at y = 0, 0.044 around; it swells when hit | `playBumperPing` |
| Cue | `buildCueStick` in `src/render/cue-and-aim.ts` | Tip at x = 0, the stick goes 1.48 along -x | `playCueStrike` |
| Table, lamps, room | `public/models/parlor.glb`, dressed in `src/render/lightmap-material.ts` | Keep the names of the parts: the light on them is looked up by name | `playRailThump`, `startRoomTone` |

- **What balls and relics do**: `handleBallCollisionMechanics`, `handleBallPotted` and every `hasRelic(` in `src/sim/billiards-sim.ts`. The keys (`iron8`, `glass`, `crystal_rack` and so on) stay; looks and words change.
- **A model of your own**: put a `.glb` in `public/models/`. In `loadParlorAssets` in `src/main.ts`, before `dracoLoader.dispose()`, load it with `const cat = (await gltfLoader.loadAsync('./models/cat.glb')).scene;`, keep it in a field, and in `syncBallMeshes` add `cat.clone()` to the mesh of each ball. Origin in the middle of the ball, facing +x, about 0.06 wide. Keep it under 2 MB and 4,000 triangles: up to 14 are on the table. Set `castShadow` on its meshes.

### Example: turn the balls into cats

The cue ball, its phantom twin and the glass shards stay as they are; all other balls become cats that sit upright, hop along and look where they go. The physics does not change, the number or sign of the ball stays on their side, and heads touch a little in a tight rack.

1. Make this new file:

```ts
// src/render/cat.ts
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { REMIX } from '../remix.config.ts';
import type { BallState } from '../sim/billiards-sim.ts';
import { BALL_RADIUS } from '../sim/constants.ts';
import { patchParlorBounceMaterial } from './parlor-bounce.ts';

const COATS: Record<string, string> = { iron8: '#33363e', gold: '#ffc93c', glass: '#a5ecff', magnet: '#2f5fb5', obsidian: '#3a2230' };
const FUR = patchParlorBounceMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
const BODY = new THREE.SphereGeometry(BALL_RADIUS, 32, 24);
const heads = new Map<string, THREE.BufferGeometry>();

export const isCat = (b: BallState): boolean => b.kind !== 'cue' && b.kind !== 'phantom' && b.kind !== 'shard';

/** Head, ears, tail and paws in one geometry, so a cat costs two draws. It faces +x. */
function catParts(coat: string): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string, x: number, y: number, z: number) => {
    const c = new THREE.Color(color), n = g.getAttribute('position').count;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => [c.r, c.g, c.b][i % 3]!), 3));
    parts.push(g.translate(x, y, z));
  };
  add(new THREE.SphereGeometry(0.021, 20, 14), coat, 0.013, 0.028, 0);
  add(new THREE.SphereGeometry(0.0085, 12, 8), '#fffaf0', 0.030, 0.022, 0);
  add(new THREE.SphereGeometry(0.0026, 8, 6), '#f07a8c', 0.038, 0.0245, 0);
  for (const side of [-1, 1]) {
    add(new THREE.ConeGeometry(0.0095, 0.02, 4).rotateX(side * 0.3), coat, 0.009, 0.051, side * 0.0125);
    add(new THREE.ConeGeometry(0.0055, 0.013, 4).rotateX(side * 0.3), '#f4a6b0', 0.0135, 0.0495, side * 0.0125);
    add(new THREE.SphereGeometry(0.0052, 10, 8), '#c6f26a', 0.0305, 0.032, side * 0.0085);
    add(new THREE.SphereGeometry(0.0028, 8, 6), '#101010', 0.0345, 0.032, side * 0.009);
    for (const x of [-0.012, 0.02]) add(new THREE.SphereGeometry(0.0085, 10, 8), '#fffaf0', x, -0.021, side * 0.014);
  }
  const tail = [[-0.024, -0.008], [-0.040, 0.004], [-0.040, 0.028], [-0.030, 0.046]].map(([x, y]) => new THREE.Vector3(x, y, 0));
  add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tail), 14, 0.0046, 7), coat, 0, 0, 0);
  return mergeGeometries(parts)!;
}

/** The painted ball is the body, so its number or sign stays on both sides. */
export function buildCat(b: BallState, paint: THREE.Material): THREE.Mesh {
  const coat = COATS[b.kind] ?? REMIX.balls.colors[(b.number - 1) % 8]!;
  if (!heads.has(coat)) heads.set(coat, catParts(coat));
  const cat = new THREE.Mesh(BODY, paint), parts = new THREE.Mesh(heads.get(coat)!, FUR);
  parts.castShadow = parts.receiveShadow = true;
  cat.add(parts);
  cat.rotation.y = Math.PI + Math.sin(b.id * 7) * 0.5; // looks at the player
  return cat;
}

/** Hops along and turns toward where it is going. Call it after the position is set. */
export function moveCat(cat: THREE.Object3D, b: BallState, dt: number): void {
  const speed = Math.hypot(b.vx, b.vz), d = cat.userData;
  if (b.potted || speed < 0.03) return;
  d.way = ((d.way as number) ?? 0) + speed * dt;
  cat.position.y += Math.abs(Math.sin(d.way * 22)) * Math.min(0.018, speed * 0.02);
  const gap = -Math.atan2(b.vz, b.vx) - cat.rotation.y;
  cat.rotation.y += Math.atan2(Math.sin(gap), Math.cos(gap)) * Math.min(1, dt * 12);
}
```

2. In `src/main.ts` add `import { buildCat, isCat, moveCat } from './render/cat.ts';` at the top. Then change `syncBallMeshes` in three places:

```ts
// was: const mesh = new THREE.Mesh(geo, mat);
const mesh = isCat(b) ? buildCat(b, mat) : new THREE.Mesh(geo, mat);
// was: mesh.rotation.set(   (keep its three lines of numbers)
if (!isCat(b)) mesh.rotation.set(
// was: if (!b.potted && dt > 0) {   (keep what is inside: other balls still roll)
if (isCat(b)) moveCat(vis.mesh, b, dt);
else if (!b.potted && dt > 0) {
```

3. A meow for each cat that goes home. In `src/audio/parlor-audio.ts` add this method above `playGlassShatter`:

```ts
  playMeow(): void {
    if (!this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime + 0.05, long = 0.5, base = 480 + Math.random() * 160;
    const osc = this.ctx.createOscillator(), mouth = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
    osc.type = 'sawtooth';
    mouth.type = 'bandpass';
    // "mee" goes up, "ow" goes down, while the mouth opens and closes.
    for (const [when, pitch, open] of [[0, 0.8, 900], [0.35, 1.25, 2300], [1, 0.65, 800]] as const) {
      osc.frequency.linearRampToValueAtTime(base * pitch, t + long * when);
      mouth.frequency.linearRampToValueAtTime(open, t + long * when);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.3, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + long);
    osc.connect(mouth).connect(g).connect(this.masterGain);
    osc.start(t);
    osc.stop(t + long + 0.05);
  }
```

   In `src/main.ts`, in `handleSimEvents`, put `if (ev.kind !== 'shard') this.audio.playMeow();` right after the line `this.vfx.spawnPocketBurst(ev.x, ev.z, ev.isGoldenPocket);`.

4. Change the words:
   - Config, `balls`: `label` of `iron`, `gold`, `glass` and `obsidian` to `'IRON CAT'`, `'GOLDEN CAT'`, `'CRYSTAL CAT'` and `'PURIFIED CAT!'`, and `curseLabel` to `'CURSED CAT'`. Magnets and plain balls have no label.
   - Config, `description` and `shortRule` of `relics`: `Magnet Balls` to `Magnet Cats`, `Glass Balls` to `Glass Cats`, `balls` and `ball` to `cats` and `cat`. The cue ball (also `cue-ball`) and the mercury twin ball stay, so go one by one.
   - `index.html` and `src/main.ts`, every time they appear: `Click a ball` to `Click a cat`, `Tap a ball` to `Tap a cat`; `Balls rolling` to `Cats hopping`, `BALLS POTTED` to `CATS POTTED`, `BANK OBSIDIAN` to `BANK THE CURSED CAT`. Leave ids such as `spin-ball-pad` and the words `cue ball`.
   - A new name for the game in `<title>` and the two `h1` in `index.html`, and the line under it (`title-tagline`). The small icon is the `link rel="icon"` there.
   - `openwebarcade.json` and `cover.jpg` describe the original for the arcade. Do not submit a remix with them: write your own title, text and cover.

## Change the look, the sound and the levels

- **Cloth**: `look.clothTint` shades a green picture inside `public/models/parlor.glb`. For another color, add `mat.map = null;` right after the line with `REMIX.look.clothTint` in `src/render/lightmap-material.ts`; then `[0.5, 0.03, 0.12]` is a red cloth. The light on it is baked in `public/textures/lm_table.webp`. The glow it throws on the balls is `feltColor` in `src/render/parlor-bounce-scene.ts` (0 to 1 each); `tests/parlor-bounce.test.ts` expects it to be green, so change the test with it.
- **Room**: lights in `setupLiveTableLighting` in `src/main.ts`, reflections in `public/hdr/env_parlor.hdr` (any 2:1 `.hdr` of that name works). The rainy window is the shader in `src/render/window-shader.ts`, the film look the one in `src/render/post-pipeline.ts`. Rings and glows are shaders in `src/render/vfx.ts`.
- **Size of the table**: `TABLE_HALF_W`, `TABLE_HALF_D`, `FELT_Y`, `RAIL_TOP_Y`, `BALL_RADIUS` and `POCKETS` in `src/sim/constants.ts` match the baked model. Leave them, or bake a new table with `blender/build_and_bake.py`.
- **Racks**: the shapes are in `generateFormationSpots` in `src/sim/billiards-sim.ts`. For a new shape add its name to `RackFormation` in `src/sim/relics.ts`, a branch there, and use it in `levels`. Keep balls 0.058 apart and at least 5 in a rack. If you change how many racks there are, change `words.winEyebrow` and the `eight` and `8 Antes` in `index.html` too.
- **Sounds, menus, cameras**: each sound is a short method in `src/audio/parlor-audio.ts`, there are no sound files. Menus are `index.html`, `src/style.css` (colors at the top) and `updateHud` and `updateCoach` in `src/main.ts`. Each view is a block in `src/render/camera-rig.ts`.

## How the code is laid out

`src/main.ts` loads everything, reads the input, draws the interface and turns what happens on the table into sound and effects. `src/sim/` is the game itself, without Three.js because the tests run it in Node: `src/sim/billiards-sim.ts` (physics, points, racks), `src/sim/relics.ts`, `src/sim/constants.ts` and `src/sim/prng.ts` (the same seed gives the same rack). `src/render/` draws, `src/three-kit/bounce-light/` works out light that bounces off things, `src/ui/label.ts` fades short texts.

## Keep it working

- **Paths stay relative** (`./models/...`, never `/models/...`): the game runs from a subfolder. No requests to other servers, so no fonts, scripts or pictures from a CDN.
- **No camera and no multiplayer server** in a remix. This game needs neither.
- **Saves work** on the arcade: it keeps `localStorage` for each game and player. Use `readStored` and `writeStored` in `src/main.ts`, which fail quietly where it is missing.
- **Phones**: tap to aim, pull down to shoot. Look at your remix at 390 x 844 and 844 x 390 too.
- **Phones load their own files**: `public/phone/` holds smaller copies of the room, its light, its reflections and the street. Change one of those pictures or models and phones keep the old one until you run `node scripts/build-phone-files.mjs` ([how](docs/phone-files.md)); `tests/phone-files.test.ts` tells you when you forgot.
- **Looks unused, is needed**: `public/draco/` (unpacks the model), `public/parlor_manifest.json` (which light belongs to which part), `src/three-kit/bounce-light/worker.ts`, `window.OWA` (the arcade's score) and `window.__FELT__` (test hooks), both in `src/main.ts`.

## Check your remix

1. `npm test` and `npm run build` pass. The tests check rules such as 280 points for broken glass and 2 for each bank with Ricochet Chalk; if you change those on purpose, change the test too.
2. `npm run preview`, open http://localhost:5201 with the sound off and press "PLAY PARLOR RUN". Click a ball, pull down, let go: the balls scatter, points appear over the pockets, and at the target you choose a relic. Missing it with the last shot shows the final screen. The browser console stays free of errors.
3. For a script: `__FELT__.startRun()`, `__FELT__.fireShot(angle, power)`, `__FELT__.getState()`, `__FELT__.setOverhead(true)`, `__FELT__.openRelicDraftDemo()` and `__FELT__.openSummaryDemo(true)` for the win screen (`false` for the loss). For a close look, `__FELT__.setCleanCoverMode(true)` puts up a show rack with every special ball in place of the current run, then `__FELT__.setCamera([0.2, 1.05, 0.42], [0.58, 0.85, 0], 40)`. Wait for `__FELT__.ready`. Without a graphics card one shot can take two minutes, so use a small window and wait for `getState().phase`, not for seconds. `scripts/qa_capture.mjs` only runs on its author's computer.
4. `curl -o ../openwebarcade.mjs https://openwebarcade.com/cli/openwebarcade.mjs`, then `node ../openwebarcade.mjs check dist`.

## Credit

`LICENSE` (MIT) and every copyright line stay as they are. `ASSETS.md`, the list of credits, stays in the repository. Add your own name next to them, not in their place. The title screen says "Built by Mergestorm" in the link `#maker` in `index.html`: please keep it and add your own name beside it.
