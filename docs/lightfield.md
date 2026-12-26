# Table lighting

The bed is 2.54 m × 1.27 m. The felt is at world Y = 0.820 m. Three.js XYZ maps to Blender X, −Z, Y. The bake imports the finished Draco model directly, with no moving objects. It uses the same lights as `build_and_bake.py`. The runtime uses [static Cycles lightmaps](static-lightmaps.md) for the table, architecture and furniture.

## Rebuild

After a parlor export, finish the hero materials and install the credited 4K street HDR before running this step. From the project root on the build machine, use Blender 4.4.3 with Cycles and the glTF Draco decoder.

```sh
blender -b --python-exit-code 1 -P blender/bake_lightfield.py
npm test
```

Publish `public/lightfield/` together with `public/hdr/env_parlor.hdr` and its precomputed [room reflection atlas](room-environment.md). The manifest records the source and output SHA-256 values. Rebuild after changes to static lighting, furnishings, the cloth tint, the sky grade, or the lamp diffusers. A change to the diffuse rig or its occluders also requires fresh static atlases. In-game lights for temporary effects stay out of the capture.

## Diffuse transport

A 41 × 7 × 21 lattice spans (−1.26, 0.824, −0.63) to (1.26, 1.004, 0.63) in 63, 30 and 63 mm steps. That is 6,027 probe centers and 36,162 white receivers. Each 2 mm face is offset 1 mm from its center and baked into four pixels, invisible to secondary rays. The first pass includes indirect light from all fixtures. The second includes direct light except the pendant spots, whose direct term uses live lights and shadows. Each pass uses 144 samples and up to eight bounces, four diffuse. Denoising is disabled to keep unrelated tiles separate.

`diffuse.bin` contains eight concatenated RGBA16F volumes in little-endian order, X fastest, then Y, then Z. The first two store dominant direction and strength, then signed directional color and ambient luminance. The remaining six preserve RGB irradiance for +X, −X, +Y, −Y, +Z and −Z. This preserves the distinction between warm lights above and green cloth below even where opposite directions average out.

The shader reads these volumes at the shaded world point and uses the normal after normal mapping. It mixes a six-lobe reconstruction with the dominant direction. This replaces the global diffuse environment on moving objects over the bed. A soft boundary transitions to the room environment and existing coarse worker volume for the far end of the cue. Direct lights, live shadows and temporary bounce lights remain independent.

## Specular transport

Fifteen 1024 × 512 overhead-facing Cycles panoramas sample a five-by-three lattice at ball center height, Y = 0.848575 m. Captures are 0.60 m apart along X and 0.56 m along Z. The lightfield uses 64 samples maximum, adaptive threshold 0.012, OpenImageDenoise and a 1 mm camera near plane. Camera rays see the same 4K Poly Haven street as the window and the same milk-glass panels under the brass. The original dusk pane and portal still drive diffuse transport. A separate room probe at Y = 1.06 m uses 96 samples for static surfaces, very rough lobes, and the region outside the grid.

The probe camera rotates 180° about Blender X. In Three.js coordinates the center ray therefore points along +Y, with +X to the right and +Z toward the top of the image. For a unit direction in this frame the panorama longitude is `atan2(x, y)` and latitude is `asin(z)`. For a lamp on the centerline the Z displacement is `−probe.z` in Three.js, equal to the camera’s Blender Y coordinate. Both the lamp check and the GGX filter use this same frame.

`reflections.bin` is a 2048² linear RGB9_E5 atlas. Each tile has an upward-facing octahedral projection, stored in row-major capture order across four columns. Slot 15 is unused. Eight mip levels run from 512² through 4² per tile. Offline GGX convolution varies with the material roughness. The shader samples adjacent tiles after projecting the world-space reflected ray onto the walls or lamp plane. This keeps each pendant in the same place across a cell boundary. It broadens the filter footprint for small moving highlights. Three.js applies the material's specular and clearcoat responses once.

The captures represent the static room at ball height. The lamp plane and walls approximate parallax, especially at the ceiling and around furniture. The clearcoat shader ray-tests nearby moving balls separately and evaluates the diffuse probes again at the reflected contact. The moving cue casts live shadows and remains outside these reflections.

## Verification

`tests/lightfield.test.ts` checks the inputs and outputs, every probe reduction, the directions to all three diffusers in each map, WebGL2 texture layouts and failure recovery. `tests/parlor-bounce.test.ts` counts samplers including the normal and roughness inputs. For a visual comparison use `setLightfieldEnabled(diffuse, reflections)` with the same camera, exposure and shot. Compare a ball below a lamp, by the north rail and at a corner pocket. Inspect reflections on the clearcoat and the base metal separately.

Receiver layout and shader integration draw on the [Three.js rendering kit](https://github.com/marginsystems/threejs-game-rendering/tree/6b16ab34074e8734af07e922902036e57d7391d7), MIT, © 2026 Margin Systems. The repository's MIT license applies. The source material credits in `ASSETS.md` also apply to the baked captures.
