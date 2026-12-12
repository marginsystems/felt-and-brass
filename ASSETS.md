# Assets & Attribution

All external 3D models and PBR textures used to dress the Cycles-baked vintage parlor in **FELT & BRASS** are licensed under **CC0 1.0 Universal (Public Domain)** from [Poly Haven](https://polyhaven.com/).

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
- `fine_grained_wood` — Poly Haven (CC0)
- `beige_wall_001` — Poly Haven (CC0)
- `white_plaster_02` — Poly Haven (CC0)
- `quatrefoil_jacquard_fabric` — Poly Haven (CC0)

## Original Project Assets (MIT)
- Bespoke tournament billiards table (`2.54m × 1.27m` slate bed, K66 cushion jaws, mahogany rails, inlaid diamond sights, brushed-brass pocket castings, turned legs, wall cue rack, and 3-shade emerald-glass billiard pendant lamp) authored procedurally in `blender/build_and_bake.py`.
- Procedural tournament emerald wool baize textures (`diffuse`, `normal`, `roughness`) generated in `blender/build_and_bake.py`.
- Cycles Metal GPU multi-bounce HDR GI lightmaps (`lm_table.webp`, `lm_arch.webp`, `lm_props.webp`) and 360° indoor reflection probe (`env_parlor.hdr`).
- Procedural 512×256 equirectangular billiard ball textures (cue, solids, stripes, Cast-Iron 8-Ball, Gold Bullion, Glass, Magnet, Obsidian Hazard, Phantom Twin) generated at runtime via HTML5 Canvas (`src/render/ball-textures.ts`).
- 100% procedural WebAudio parlor soundscape synthesized at runtime (`src/audio/parlor-audio.ts`).
- Local Draco glTF decoder WASM bundled from `three` (`public/draco/`, Apache-2.0 / MIT compatible).
