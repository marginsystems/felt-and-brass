# Phone files

Phones and tablets load `public/phone/` in place of the desktop room, lightmaps, reflections and street. A computer never requests anything from that folder and draws exactly what it did before. `HANDHELD` in `src/main.ts` decides once at start, by touch: a coarse pointer, or an iPad with a trackpad. It never guesses from the amount of memory.

The textures stay compressed on the graphics card, in ASTC or ETC2 on a phone, through Three.js `KTX2Loader`. The loader and its transcoder are separate chunks that only phones request.

| File | Contents |
| --- | --- |
| `parlor.glb` | The same geometry, materials and UVs. The cloth, the mahogany color and grain, the brass and the mirror keep their full size. The bump map of the mirror is the original picture, because one step of rounding in it shows as a speck in the glass. Walls and floor keep full-size color with surface maps of at most 512 pixels. Leather and ball polish are 512 pixels, and the surface maps of the furniture behind the table 256. |
| `lm_table.ktx2` | The full 2048-pixel table light. |
| `lm_arch.ktx2`, `lm_props.ktx2` | Half-size light for the room and the furniture. |
| `reflections.ktx2` | The [table reflections](lightfield.md) from the 256-pixel level down, shared-exponent HDR. |
| `room-light.ktx2` | The [room reflection atlas](room-environment.md) at full size in shared-exponent HDR. |
| `street.ktx2` | The half of the panorama that faces the window, 45 degrees up and down, at full resolution. The glass tint and highlight curve of `window-shader.ts` are already applied. |

## Rebuild

Run on Linux from the project root after any change to a source file:

```bash
npm install
npm install --no-save sharp@0.34.5
node scripts/build-phone-files.mjs
```

The script needs the `ktx` command from [KTX-Software 4.4.0](https://github.com/KhronosGroup/KTX-Software/releases/tag/v4.4.0). It records the SHA-256 of every source and output in `public/phone/manifest.json`. `tests/phone-files.test.ts` fails when a source changed without a rebuild. If you change the tint in `window-shader.ts`, change it in `packStreet` too.

## Buffers

On a phone the scene, focus and bloom buffers use `R11F_G11F_B10F` where the card can multisample it, and `RGBA16F` elsewhere. Nothing reads their alpha. Phones draw at their own resolution up to three million pixels (430 x 739 at 3x is 2.9 million). Larger screens draw that many, never under 2x. The key light keeps its 2048-pixel depth map with a one-byte color attachment, because Three.js allocates four bytes that nothing samples. Ball paint is 1024 x 512, the same density along both axes, and the number atlas is 512 pixels.
