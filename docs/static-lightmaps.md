# Static lighting for Felt & Brass

Rebuild the three lightmaps together with the [table lightfield](lightfield.md) whenever the model, its materials or the parlor lighting changes. Start from the finished `public/models/parlor.glb` and `public/parlor_manifest.json`. Run on Linux with Blender 4.4.3 including glTF Draco support, the shared `libwebp` library and [Open Image Denoise 2.5.1](https://www.openimagedenoise.org/downloads.html). Add its `bin` directory to `PATH` for `oidnDenoise`. The official [Blender build](https://github.com/blender/blender/blob/v4.4.3/build_files/build_environment/cmake/openimagedenoise.cmake) omits the dedicated lightmap filter.

```sh
blender -b --python-exit-code 1 -P blender/bake_static.py
node --test tests/static-lightmaps.test.ts
```

The script loads the same shaded room and lights as the directional probes. It joins temporary copies within each group. UV0 remains the material input. The target uses the original glTF `TEXCOORD_1` islands with 12 pixels of extended edge padding. No geometry or UVs are exported.

| Receiver | Map dimensions | Direct light from pendants | Indirect light from pendants |
| --- | ---: | ---: | ---: |
| Table and lamp | 2048 × 2048 | 56% | 100% |
| Room | 2048 × 2048 | 90% | 100% |
| Furniture | 1536 × 1536 | 90% | 100% |

The remaining direct key is reserved for live lighting and moving shadows. Other sources contribute both passes at full strength. Cycles traces up to eight bounces including four diffuse, using 144 samples for indirect light and 96 for direct, with a minimum of 24 and a 0.012 adaptive threshold. Both passes omit receiver albedo. The script combines them in linear float RGB before applying the [Open Image Denoise RTLightmap filter](https://www.openimagedenoise.org/documentation.html#rtlightmap).

If only Blender's bundled OIDN is available, `PARLOR_FILTER=RT` selects its HDR RT filter. See the filter name in the bake record to confirm which was used.

The script keeps linear masters in `blender/previews/static/` for inspection. To publish, use the three `public/textures/lm_*.webp` files and [bake record](static-lightmaps.json). The encoder divides by the manifest scale, clamps to the representable range, applies the sRGB transfer, reverses row order and verifies the lossless 8-bit WebP round trip. The record reports the fraction of RGB channel samples above that range per atlas.

Three.js loads these textures with `SRGBColorSpace`, `flipY = false` and `channel = 1`. The shader restores the scale and compensates for the Lambertian 1/π term. Static surfaces skip diffuse environment lighting to avoid adding the room bounce twice.
