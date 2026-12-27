# Assets & Attribution

The external 3D models, surface textures and outdoor panorama in **FELT & BRASS** are from [Poly Haven](https://polyhaven.com/) under [CC0 1.0 Universal](https://polyhaven.com/license).

## Exterior panorama

[Cobblestone Street Night](https://polyhaven.com/a/cobblestone_street_night) by Greg Zaal, CC0. The original 4096 × 2048 Radiance file is bundled in `public/skies/parlor/` alongside its source URL and SHA-256 in `sky.json`. The north window uses zero yaw with a cool filter and animated rain on the glass.

## CC0 3D Models (Poly Haven)
- `sofa_02` — Poly Haven (CC0)
- `mid_century_lounge_chair` — Poly Haven (CC0)
- `wooden_display_shelves_01` — Poly Haven (CC0)
- `book_encyclopedia_set_01` — Poly Haven (CC0)
- `marble_bust_01` — Poly Haven (CC0)
- `ClassicConsole_01` — Poly Haven (CC0)
- `ornate_mirror_01` — Poly Haven (CC0)
- `brass_candleholders` — Poly Haven (CC0)
- `ceramic_vase_01` — Poly Haven (CC0)
- `WoodenTable_01` — Poly Haven (CC0)
- `WoodenChair_01` — Poly Haven (CC0)
- `tea_set_01` — Poly Haven (CC0)
- `fancy_picture_frame_01` — Poly Haven (CC0)
- `hanging_picture_frame_02` — Poly Haven (CC0)
- `potted_plant_01` — Poly Haven (CC0)
- `potted_plant_02` — Poly Haven (CC0)

## CC0 PBR Textures (Poly Haven)
- `herringbone_parquet` — Poly Haven (CC0)
- [Fine Grained Wood](https://polyhaven.com/a/fine_grained_wood) by Rob Tuytel (CC0). The 0.6 m tile supplies the stained mahogany in `public/models/parlor.glb`. The player’s cue reuses the grain along the shaft and adjusts the tint for maple and ebony.
- `beige_wall_001` — Poly Haven (CC0)
- `white_plaster_02` — Poly Haven (CC0)
- `quatrefoil_jacquard_fabric` — Poly Haven (CC0)

## Original Project Assets (MIT)
- Bespoke tournament billiards table (`2.54m × 1.27m` slate bed, K66 cushion jaws, mahogany rails, inlaid diamond sights, brushed-brass pocket castings, turned legs, wall cue rack, and 3-shade emerald-glass billiard pendant lamp) authored procedurally in `blender/build_and_bake.py`.
- The 2048 × 1024 wool baize uses the original color map from `blender/build_and_bake.py` with a full-resolution weave normal and roughness map. `blender/finish_surfaces.py` generates these and the 1024 × 1024 brushed brass, leather and polished glass finishes.
- Cycles multi-bounce lightmaps (`lm_table.webp`, `lm_arch.webp`, `lm_props.webp`), 6,027 directional probes and 15 local HDR captures. Cycles 4.4.3 on CPU rendered the diffuse probes at 144 samples per pass, the reflections at 64 samples and the room environment (`env_parlor.hdr`) at 96 samples. See [lighting and reflection captures](docs/lightfield.md).
- `src/render/ball-textures.ts` draws the cue dots, special ball markings and shared number sheet on 1024 × 1024 canvases. The numbered balls sample their paint directly from the sheet. Their color and stripe are applied in the shader. The ball and cue materials reuse the embedded normal and roughness maps.
- 100% procedural WebAudio parlor soundscape synthesized at runtime (`src/audio/parlor-audio.ts`).

## Rebuilding the surfaces

After exporting the room, run `uv run blender/finish_surfaces.py` before baking the reflection and lighting probes. It updates the embedded images and material bindings in place, preserving the geometry, UV sets and baked diffuse atlases.

The first UV set carries sRGB base color, linear tangent-space normals and linear roughness in green. The second UV set addresses the Cycles lightmaps. Where the original mesh collapses a face to a single texture coordinate, the loader restores surface detail from a scaled copy of its lightmap chart. The original lightmap coordinates stay intact.

All nine `Hero_` materials have at least 1024 pixels on each axis for all three inputs. The distant furniture keeps its original 512 px maps.

## Studio credit

The studio link uses the official Mergestorm mark from the project's `frontend/public/images/mergestorm-mark.svg` at `3c28440aa`. It appears in white against the dark title screen.

## Decoder

The local Draco glTF decoder in `public/draco/` is bundled from Three.js (Apache-2.0 / MIT compatible).
