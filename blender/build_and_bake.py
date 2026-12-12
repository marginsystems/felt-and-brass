#!/usr/bin/env python3
"""
FELT & BRASS — Blender 4.4 Cycles Metal GPU Parlor & Hero Billiards Table Builder + HDR Lightmap Baker.

Constructs a smoky Victorian velvet parlor (7.8m x 6.2m x 3.45m) using CC0 Poly Haven assets
plus a bespoke museum-grade tournament billiards table (2.54m x 1.27m felt at Z=0.820m) and
hero 3-shade emerald-glass & brushed-brass billiard pendant lamp.

Outputs:
  - public/models/parlor.glb       (Draco-compressed glTF with UV0 PBR + UV1 disjoint lightmap UVs)
  - public/textures/lm_table.webp  (2048x2048 HDR Cycles GI lightmap for hero table + lamp)
  - public/textures/lm_arch.webp   (2048x2048 HDR Cycles GI lightmap for floor, rug, walls, ceiling)
  - public/textures/lm_props.webp  (1536x1536 HDR Cycles GI lightmap for parlor furniture & props)
  - public/hdr/env_parlor.hdr      (1024x512 360-deg Cycles reflection probe over table center)
  - public/parlor_manifest.json    (exact table bounds, pocket coords, lamp positions, atlas map)
"""
import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "assets_raw"
PUBLIC = ROOT / "public"
GEN_TEX = ROOT / "blender" / "gen_textures"
PREVIEW_DIR = ROOT / "blender" / "previews"

# Parlor room interior dimensions (Blender Z-up meters)
ROOM_W = 7.8   # X: -3.90 .. +3.90
ROOM_D = 6.2   # Y: -3.10 .. +3.10
ROOM_H = 3.45  # Z:  0.00 .. +3.45
WALL_T = 0.28

# Tournament Billiards Table exact dimensions (MUST match src/sim/constants.ts 1:1!)
TABLE_HALF_W = 1.270   # 2.54m playing bed length (X)
TABLE_HALF_D = 0.635   # 1.27m playing bed width (Y)
FELT_Z = 0.820         # Playing surface height
CUSHION_H = 0.039      # Rubber cushion nose height above felt
RAIL_TOP_Z = 0.864     # Mahogany rail top height
RAIL_OUTER_W = 1.435   # Half outer width including mahogany rail
RAIL_OUTER_D = 0.800   # Half outer depth including mahogany rail

# Exact pocket centers (Blender X, Y) & drop radii
POCKETS = [
    ("corner_bl", -1.262, -0.627, 0.068),
    ("corner_br",  1.262, -0.627, 0.068),
    ("corner_tl", -1.262,  0.627, 0.068),
    ("corner_tr",  1.262,  0.627, 0.068),
    ("side_b",     0.000, -0.658, 0.070),
    ("side_t",     0.000,  0.658, 0.070),
]

LAMP_XS = (-0.68, 0.0, 0.68)
LAMP_BULB_Z = 1.92
LIGHTMAP_SCALE = 3.8  # Max linear diffuse irradiance encoded into [0..1] sRGB WebP


def b2t_vec(v):
    """Convert Blender Z-up (x, y, z) to Three.js Y-up (x, z, -y)."""
    return [round(float(v[0]), 4), round(float(v[2]), 4), round(float(-v[1]), 4)]


def setup_cycles_metal(samples=112, denoise=True):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    has_metal = False
    for d in prefs.devices:
        use = (d.type == 'METAL')
        d.use = use
        if use:
            has_metal = True
    scene.cycles.device = 'GPU' if has_metal else 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.018
    scene.cycles.use_denoising = denoise
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 8
    scene.cycles.sample_clamp_indirect = 7.0
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.15
    print(f"[Cycles] device={scene.cycles.device} samples={samples} denoise={denoise}")


def save_numpy_image(arr_rgb_01: np.ndarray, out_path: Path, is_srgb: bool = True, quality: int = 88):
    """Save a (H, W, 3) float32 [0..1] array via Blender as clean JPEG without AgX distortion."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    h, w, _ = arr_rgb_01.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(arr_rgb_01, 0.0, 1.0)

    img = bpy.data.images.new("TmpNumpySave", width=w, height=h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'sRGB' if is_srgb else 'Non-Color'
    # Convert sRGB values to linear if writing via save_render with Standard sRGB transform,
    # OR write directly with filepath_raw + save() which writes buffer as-is!
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = str(out_path)
    img.file_format = 'JPEG'
    bpy.context.scene.render.image_settings.quality = quality
    img.save()
    bpy.data.images.remove(img)
    return out_path


def generate_baize_textures():
    """Generate crisp 2048x1024 tournament emerald wool baize diffuse, normal, and roughness maps."""
    GEN_TEX.mkdir(parents=True, exist_ok=True)
    diff_p = GEN_TEX / "baize_diffuse.jpg"
    norm_p = GEN_TEX / "baize_normal.jpg"
    arm_p = GEN_TEX / "baize_arm.jpg"

    w, h = 2048, 1024
    rng = np.random.default_rng(1898)

    # Coordinate grids covering playing bed: u in [-1.27, 1.27], v in [-0.635, 0.635]
    u = np.linspace(-TABLE_HALF_W, TABLE_HALF_W, w, dtype=np.float32)
    v = np.linspace(-TABLE_HALF_D, TABLE_HALF_D, h, dtype=np.float32)
    uu, vv = np.meshgrid(u, v)

    # Fine diagonal worsted wool twill weave + subtle fiber nap
    px = np.arange(w, dtype=np.float32)[None, :]
    py = np.arange(h, dtype=np.float32)[:, None]
    twill = (
        0.5 * np.sin((px * 0.85 + py * 0.85) * 1.15)
        + 0.3 * np.sin((px * 1.7 - py * 0.45) * 0.9)
        + 0.2 * np.sin(py * 2.1)
    ).astype(np.float32)

    # Low-frequency brushed wool directionality & gentle play wear
    grain = rng.normal(0.0, 0.022, (h, w)).astype(np.float32)
    # Smooth directional brush streaks along table length
    brush = rng.normal(0.0, 1.0, (h // 4, w // 32)).astype(np.float32)
    brush_up = np.repeat(np.repeat(brush, 4, axis=0), 32, axis=1)[:h, :w]

    # Rich tournament emerald green (deep velvety worsted wool under warm 2700K golden billiard lamps!)
    r = np.full((h, w), 0.022, dtype=np.float32)
    g = np.full((h, w), 0.445, dtype=np.float32)
    b = np.full((h, w), 0.215, dtype=np.float32)

    # Subtle radial lushness & slight rail-edge deepening
    edge_x = np.clip((np.abs(uu) - 1.08) / 0.20, 0.0, 1.0)
    edge_y = np.clip((np.abs(vv) - 0.47) / 0.17, 0.0, 1.0)
    edge_dark = 1.0 - 0.18 * np.maximum(edge_x, edge_y) ** 1.6

    weave_mod = 1.0 + 0.045 * twill + 0.025 * brush_up + grain
    r = r * weave_mod * edge_dark
    g = g * weave_mod * edge_dark
    b = b * weave_mod * edge_dark

    # Subtle authentic chalk wear & break scuff around break area (X = -0.635, Y = 0) and rack foot spot (X = +0.635)
    d_break = np.sqrt((uu + 0.635) ** 2 + (vv * 1.15) ** 2)
    chalk_break = np.exp(-(d_break ** 2) / (0.16 ** 2)) * 0.055
    d_rack = np.sqrt((uu - 0.635) ** 2 + (vv * 1.0) ** 2)
    chalk_rack = np.exp(-(d_rack ** 2) / (0.24 ** 2)) * 0.040
    # Tiny cyan-blue Master chalk smudges
    chalk = chalk_break + chalk_rack
    r += chalk * 0.48
    g += chalk * 0.72
    b += chalk * 0.85

    # Crisp subtle chalk-white tournament markings:
    # 1. Headstring (baulk line) at X = -0.635
    baulk_line = np.exp(-((uu + 0.635) / 0.0026) ** 2) * (np.abs(vv) < 0.615) * 0.26
    # 2. Classic D semicircle centered at (-0.635, 0) radius 0.24m curving toward -X
    r_d = np.sqrt((uu + 0.635) ** 2 + vv ** 2)
    d_arc = np.exp(-((r_d - 0.24) / 0.0028) ** 2) * (uu <= -0.635) * 0.22
    # 3. Foot spot (+0.635, 0), Center spot (0, 0), Head spot (-0.635, 0)
    spots = (
        (np.sqrt((uu - 0.635) ** 2 + vv ** 2) < 0.011).astype(np.float32) * 0.65
        + (np.sqrt((uu + 0.635) ** 2 + vv ** 2) < 0.009).astype(np.float32) * 0.50
        + (np.sqrt(uu ** 2 + vv ** 2) < 0.007).astype(np.float32) * 0.35
    )
    markings = np.clip(baulk_line + d_arc + spots, 0.0, 0.75)
    r = r * (1.0 - markings) + 0.82 * markings
    g = g * (1.0 - markings) + 0.86 * markings
    b = b * (1.0 - markings) + 0.80 * markings

    diff = np.stack([r, g, b], axis=-1)
    save_numpy_image(diff, diff_p, is_srgb=True, quality=92)

    # Normal map from wool weave + micro grain
    hfield = 0.032 * twill + 0.015 * grain
    gx = np.roll(hfield, -1, axis=1) - np.roll(hfield, 1, axis=1)
    gy = np.roll(hfield, -1, axis=0) - np.roll(hfield, 1, axis=0)
    nx = -gx * 3.8
    ny = -gy * 3.8
    nz = np.ones_like(nx)
    nlen = np.sqrt(nx * nx + ny * ny + nz * nz)
    norm = np.stack([(nx / nlen) * 0.5 + 0.5, (ny / nlen) * 0.5 + 0.5, (nz / nlen) * 0.5 + 0.5], axis=-1)
    save_numpy_image(norm, norm_p, is_srgb=False, quality=86)

    # ARM map: R=AO (1.0), G=Roughness (~0.84-0.93 matte wool), B=Metallic (0.0)
    rough = np.clip(0.87 + 0.04 * twill + 0.02 * grain - 0.05 * chalk, 0.72, 0.96)
    arm = np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], axis=-1)
    save_numpy_image(arm, arm_p, is_srgb=False, quality=84)
    print(f"  Generated tournament emerald baize textures ({w}x{h})")
    return diff_p, norm_p, arm_p


def make_adjusted_image(src_path: Path, out_path: Path, mode: str, param, max_dim: int = 1024):
    """Create a glTF-native adjusted/resized copy of a Poly Haven texture."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if out_path.exists():
        return out_path
    img = bpy.data.images.load(str(src_path), check_existing=False)
    w, h = img.size
    if max(w, h) > max_dim:
        scale = max_dim / max(w, h)
        img.scale(max(64, int(w * scale)), max(64, int(h * scale)))
        w, h = img.size
    arr = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    arr = arr.reshape((h, w, 4))

    if mode == 'tint':
        tr, tg, tb = param
        arr[:, :, 0] = np.clip(arr[:, :, 0] * tr, 0.0, 1.0)
        arr[:, :, 1] = np.clip(arr[:, :, 1] * tg, 0.0, 1.0)
        arr[:, :, 2] = np.clip(arr[:, :, 2] * tb, 0.0, 1.0)
    elif mode == 'rug_burgundy':
        rgb = arr[:, :, :3]
        lum = 0.2126 * rgb[:, :, 0:1] + 0.7152 * rgb[:, :, 1:2] + 0.0722 * rgb[:, :, 2:3]
        mixed = lum * 0.45 + rgb * 0.55
        mixed[:, :, 0] *= 0.62
        mixed[:, :, 1] *= 0.24
        mixed[:, :, 2] *= 0.21
        arr[:, :, :3] = np.clip(mixed, 0.0, 1.0)
    elif mode == 'scale_rough':
        arr[:, :, 1] = np.clip(arr[:, :, 1] * float(param), 0.08, 1.0)

    out_img = bpy.data.images.new("TmpAdj", width=w, height=h, alpha=False, float_buffer=False)
    out_img.colorspace_settings.name = 'Non-Color' if mode == 'scale_rough' else 'sRGB'
    out_img.pixels.foreach_set(arr.ravel())
    out_img.filepath_raw = str(out_path)
    out_img.file_format = 'JPEG'
    out_img.save()
    bpy.data.images.remove(out_img)
    bpy.data.images.remove(img)
    return out_path


def make_pbr_material(name, tex_dir, uv_scale=(1.0, 1.0), rough_mult=1.0, normal_str=0.8, tint=(1.0, 1.0, 1.0), mode=None, max_dim=1024):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (uv_scale[0], uv_scale[1], 1.0)
    nt.links.new(tc.outputs['UV'], mp.inputs['Vector'])

    def find_tex(prefix):
        for ext in ('jpg', 'png', 'webp'):
            p = tex_dir / f"{prefix}.{ext}"
            if p.exists():
                return p
        return None

    diff_p = find_tex('Diffuse')
    if diff_p:
        tag = f"{name}_diff_{max_dim}"
        if mode == 'rug_burgundy':
            diff_p = make_adjusted_image(diff_p, GEN_TEX / f"{tag}.jpg", 'rug_burgundy', 1.0, max_dim)
        elif tint != (1.0, 1.0, 1.0) or max_dim < 2048:
            diff_p = make_adjusted_image(diff_p, GEN_TEX / f"{tag}.jpg", 'tint', tint, max_dim)
        tex = nt.nodes.new('ShaderNodeTexImage')
        img = bpy.data.images.load(str(diff_p), check_existing=True)
        img.colorspace_settings.name = 'sRGB'
        tex.image = img
        nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
        nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])

    arm_p = find_tex('arm')
    if arm_p:
        arm_out = make_adjusted_image(arm_p, GEN_TEX / f"{name}_arm_{int(rough_mult*100)}_{max_dim}.jpg", 'scale_rough', rough_mult, max_dim)
        tex = nt.nodes.new('ShaderNodeTexImage')
        img = bpy.data.images.load(str(arm_out), check_existing=True)
        img.colorspace_settings.name = 'Non-Color'
        tex.image = img
        nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(tex.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])
        nt.links.new(sep.outputs['Blue'], bsdf.inputs['Metallic'])

    nor_p = find_tex('nor_gl')
    if nor_p:
        nor_out = make_adjusted_image(nor_p, GEN_TEX / f"{name}_nor_{max_dim}.jpg", 'tint', (1.0, 1.0, 1.0), max_dim)
        tex = nt.nodes.new('ShaderNodeTexImage')
        img = bpy.data.images.load(str(nor_out), check_existing=True)
        img.colorspace_settings.name = 'Non-Color'
        tex.image = img
        nt.links.new(mp.outputs['Vector'], tex.inputs['Vector'])
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = normal_str
        nt.links.new(tex.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])

    return mat


def make_solid_pbr(name, color, metallic=0.0, roughness=0.4, emission=None, emission_str=0.0, coat=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    if coat > 0.0 and 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = 0.08
    if emission is not None and emission_str > 0.0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_str
    return mat


def make_box(name, size, loc, mat, bevel_width=0.004, uv_density=1.0, collection=None, rot_euler=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    (collection or bpy.context.scene.collection).objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel_width > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=2,
            affect='EDGES',
            clamp_overlap=True,
        )

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * uv_density, co.y * uv_density
            elif ax >= ay:
                u, v = co.y * uv_density, co.z * uv_density
            else:
                u, v = co.x * uv_density, co.z * uv_density
            loop[uv_layer].uv = (u, v)

    bm.to_mesh(mesh)
    bm.free()
    obj.location = Vector(loc)
    obj.rotation_euler = Euler(rot_euler, 'XYZ')
    obj.data.materials.append(mat)

    # Apply transforms to world space for clean UV1 area weighting
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj


def make_lathe(name, profile_rz, segments, loc, mat, collection, uv_scale=2.0):
    """Create a smooth turned object of revolution from [(r, z), ...] profile."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)

    bm = bmesh.new()
    rings = []
    for r, z in profile_rz:
        ring = []
        for s in range(segments):
            ang = (2.0 * math.pi * s) / segments
            ring.append(bm.verts.new((r * math.cos(ang), r * math.sin(ang), z)))
        rings.append(ring)

    uv_layer = bm.loops.layers.uv.new("UVMap")
    z_min = min(z for _, z in profile_rz)
    z_span = max(1e-4, max(z for _, z in profile_rz) - z_min)

    for i in range(len(rings) - 1):
        z0 = (profile_rz[i][1] - z_min) / z_span * uv_scale
        z1 = (profile_rz[i + 1][1] - z_min) / z_span * uv_scale
        for s in range(segments):
            sn = (s + 1) % segments
            f = bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
            f.smooth = True
            u0 = (s / segments) * uv_scale
            u1 = ((s + 1) / segments) * uv_scale
            for loop, uv in zip(f.loops, [(u0, z0), (u1, z0), (u1, z1), (u0, z1)]):
                loop[uv_layer].uv = uv

    # Cap ends if open
    if profile_rz[0][0] > 0.002:
        f = bm.faces.new(list(reversed(rings[0])))
        for loop in f.loops:
            loop[uv_layer].uv = (0.5, 0.5)
    if profile_rz[-1][0] > 0.002:
        f = bm.faces.new(rings[-1])
        for loop in f.loops:
            loop[uv_layer].uv = (0.5, 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.location = Vector(loc)
    obj.data.materials.append(mat)

    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj


def make_cushion_prism(name, p0, p1, inward_normal, nose_h, back_depth, jaw_angle0, jaw_angle1, mat, col):
    """Build an authentic K66-profile rubber cushion strip with tapered pocket jaws."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)

    p0 = Vector((p0[0], p0[1], 0.0))
    p1 = Vector((p1[0], p1[1], 0.0))
    n = Vector((inward_normal[0], inward_normal[1], 0.0)).normalized()
    t = (p1 - p0).normalized()

    # Cross-section in (outward = -n, z):
    # Back top, back bottom, nose bottom lip (touching felt), nose apex (contact point at +0.036m), top bevel
    # At both ends, taper along tangent t by jaw_angle to flare cleanly into the pocket!
    def build_end_ring(base_pt, end_sign, flare):
        # end_sign = -1 at p0, +1 at p1
        pts_2d = [
            (-back_depth, FELT_Z + 0.000),      # 0: back bottom
            (-back_depth, FELT_Z + nose_h + 0.004),  # 1: back top
            (-0.012,      FELT_Z + nose_h + 0.004),  # 2: top shoulder
            ( 0.000,      FELT_Z + nose_h - 0.004),  # 3: rubber contact nose apex
            (-0.014,      FELT_Z + 0.005),      # 4: underside undercut
        ]
        res = []
        for out_off, z in pts_2d:
            # Back points extend slightly further along rail toward pocket opening
            t_shift = end_sign * (-out_off) * flare
            pt = base_pt + n * out_off + t * t_shift + Vector((0.0, 0.0, z))
            res.append(pt)
        return res

    bm = bmesh.new()
    r0_pts = build_end_ring(p0, -1.0, jaw_angle0)
    r1_pts = build_end_ring(p1,  1.0, jaw_angle1)
    r0 = [bm.verts.new(p) for p in r0_pts]
    r1 = [bm.verts.new(p) for p in r1_pts]

    uv_layer = bm.loops.layers.uv.new("UVMap")
    n_ring = len(r0)
    for i in range(n_ring):
        inext = (i + 1) % n_ring
        f = bm.faces.new((r0[i], r1[i], r1[inext], r0[inext]))
        f.smooth = (i in (2, 3))
        for loop in f.loops:
            co = loop.vert.co
            u = (co.x + TABLE_HALF_W) / (TABLE_HALF_W * 2.0)
            v = (co.y + TABLE_HALF_D) / (TABLE_HALF_D * 2.0)
            loop[uv_layer].uv = (u, v)

    # End jaw caps
    f0 = bm.faces.new(list(reversed(r0)))
    f1 = bm.faces.new(r1)
    for f in (f0, f1):
        for loop in f.loops:
            co = loop.vert.co
            loop[uv_layer].uv = ((co.x + TABLE_HALF_W) / (TABLE_HALF_W * 2.0), (co.y + TABLE_HALF_D) / (TABLE_HALF_D * 2.0))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat)
    return obj


def build_baize_slate_bed(mat_felt, mat_pocket_liner, col_table):
    """
    Build the exact 2.54m x 1.27m emerald wool baize playing surface at Z = FELT_Z
    with 6 real recessed pocket cutouts so balls visibly fall into dark stitched leather wells!
    """
    mesh = bpy.data.meshes.new("Hero_TableFelt")
    obj = bpy.data.objects.new("Hero_TableFelt", mesh)
    col_table.objects.link(obj)

    bm = bmesh.new()
    # High-res grid across the full slate bed (+small tuck under cushions) then remove pocket hole faces!
    nx, ny = 96, 48
    x0, x1 = -TABLE_HALF_W - 0.045, TABLE_HALF_W + 0.045
    y0, y1 = -TABLE_HALF_D - 0.045, TABLE_HALF_D + 0.045

    xs = np.linspace(x0, x1, nx + 1)
    ys = np.linspace(y0, y1, ny + 1)

    verts = [[bm.verts.new((float(xs[ix]), float(ys[iy]), FELT_Z)) for ix in range(nx + 1)] for iy in range(ny + 1)]

    def inside_pocket(cx, cy):
        for _, px, py, pr in POCKETS:
            if (cx - px) ** 2 + (cy - py) ** 2 < (pr * 0.96) ** 2:
                return True
        return False

    uv_layer = bm.loops.layers.uv.new("UVMap")
    for iy in range(ny):
        for ix in range(nx):
            cx = 0.5 * (xs[ix] + xs[ix + 1])
            cy = 0.5 * (ys[iy] + ys[iy + 1])
            if inside_pocket(cx, cy):
                continue
            f = bm.faces.new((
                verts[iy][ix],
                verts[iy][ix + 1],
                verts[iy + 1][ix + 1],
                verts[iy + 1][ix],
            ))
            f.smooth = False
            for loop in f.loops:
                co = loop.vert.co
                u = (co.x + TABLE_HALF_W) / (TABLE_HALF_W * 2.0)
                v = (co.y + TABLE_HALF_D) / (TABLE_HALF_D * 2.0)
                loop[uv_layer].uv = (u, v)

    # Remove unused vertices inside holes
    for v in list(bm.verts):
        if len(v.link_faces) == 0:
            bm.verts.remove(v)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat_felt)

    # Build 6 crisp circular dark-leather recessed pocket wells & drop baskets beneath each pocket!
    pocket_objs = [obj]
    for pname, px, py, pr in POCKETS:
        # Dark recessed leather drop tube descending from felt down into basket
        well_prof = [
            (pr * 0.62, FELT_Z - 0.22),
            (pr * 0.88, FELT_Z - 0.14),
            (pr * 0.97, FELT_Z - 0.015),
            (pr * 1.03, FELT_Z + 0.002),
            (pr * 1.15, FELT_Z + 0.002),
            (pr * 1.15, FELT_Z - 0.018),
            (pr * 1.02, FELT_Z - 0.15),
            (pr * 0.72, FELT_Z - 0.23),
        ]
        w_obj = make_lathe(f"Hero_PocketWell_{pname}", well_prof, 24, (px, py, 0.0), mat_pocket_liner, col_table, uv_scale=1.5)
        pocket_objs.append(w_obj)

        # Dark solid bottom disc inside pocket well so zero floor light leaks up!
        disc_prof = [(0.002, FELT_Z - 0.205), (pr * 0.72, FELT_Z - 0.205), (pr * 0.72, FELT_Z - 0.225), (0.002, FELT_Z - 0.225)]
        d_obj = make_lathe(f"Hero_PocketBase_{pname}", disc_prof, 16, (px, py, 0.0), mat_pocket_liner, col_table)
        pocket_objs.append(d_obj)

    return pocket_objs


def build_hero_billiards_table(col_table, col_lamp):
    """Construct the centerpiece museum-grade mahogany, emerald baize & brushed-brass billiards table + 3-shade pendant lamp."""
    table_objs = []

    # 1. Materials
    baize_diff, baize_norm, baize_arm = generate_baize_textures()
    mat_felt = bpy.data.materials.new("Hero_EmeraldBaize")
    mat_felt.use_nodes = True
    nt = mat_felt.node_tree
    bsdf = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexCoord')

    t_diff = nt.nodes.new('ShaderNodeTexImage')
    t_diff.image = bpy.data.images.load(str(baize_diff), check_existing=True)
    t_diff.image.colorspace_settings.name = 'sRGB'
    nt.links.new(tc.outputs['UV'], t_diff.inputs['Vector'])
    nt.links.new(t_diff.outputs['Color'], bsdf.inputs['Base Color'])

    t_arm = nt.nodes.new('ShaderNodeTexImage')
    t_arm.image = bpy.data.images.load(str(baize_arm), check_existing=True)
    t_arm.image.colorspace_settings.name = 'Non-Color'
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(tc.outputs['UV'], t_arm.inputs['Vector'])
    nt.links.new(t_arm.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], bsdf.inputs['Roughness'])

    t_nor = nt.nodes.new('ShaderNodeTexImage')
    t_nor.image = bpy.data.images.load(str(baize_norm), check_existing=True)
    t_nor.image.colorspace_settings.name = 'Non-Color'
    nmap = nt.nodes.new('ShaderNodeNormalMap')
    nmap.inputs['Strength'].default_value = 0.55
    nt.links.new(tc.outputs['UV'], t_nor.inputs['Vector'])
    nt.links.new(t_nor.outputs['Color'], nmap.inputs['Color'])
    nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    if 'Sheen Weight' in bsdf.inputs:
        bsdf.inputs['Sheen Weight'].default_value = 0.25
        bsdf.inputs['Sheen Roughness'].default_value = 0.65

    # Rich Lacquered Dark Mahogany (hero rails, apron, turned legs)
    mat_mahogany = make_pbr_material(
        "Hero_Mahogany",
        RAW / "textures" / "fine_grained_wood",
        uv_scale=(0.85, 0.85),
        rough_mult=0.40,  # glossy hand-rubbed lacquer finish!
        normal_str=0.48,
        tint=(0.44, 0.19, 0.11),
        max_dim=1024,
    )
    mh_bsdf = next(n for n in mat_mahogany.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    if 'Coat Weight' in mh_bsdf.inputs:
        mh_bsdf.inputs['Coat Weight'].default_value = 0.55
        mh_bsdf.inputs['Coat Roughness'].default_value = 0.12

    # Antique Brushed Brass (corner castings, sights, leg ferrules, lamp bar & trim)
    mat_brass = make_solid_pbr("Hero_BrushedBrass", (0.83, 0.64, 0.26), metallic=0.95, roughness=0.22)
    mat_brass_dark = make_solid_pbr("Hero_AgedBrass", (0.62, 0.45, 0.18), metallic=0.92, roughness=0.34)
    mat_leather = make_solid_pbr("Hero_PocketLeather", (0.045, 0.025, 0.018), metallic=0.0, roughness=0.58)
    mat_pearl = make_solid_pbr("Hero_DiamondSight", (0.92, 0.84, 0.58), metallic=0.68, roughness=0.16)

    # 2. Emerald Slate Bed & Recessed Leather Pocket Wells
    table_objs.extend(build_baize_slate_bed(mat_felt, mat_leather, col_table))

    # 3. 6 K66 Cushion Strips Framing the Playing Bed & Pocket Jaws
    c_gap_corner = 0.086  # Half jaw span at corners
    c_gap_side = 0.072    # Half jaw span at side pockets
    cushions = [
        # Short cushions (left & right)
        ("Hero_CushionL", (-TABLE_HALF_W, -TABLE_HALF_D + c_gap_corner), (-TABLE_HALF_W,  TABLE_HALF_D - c_gap_corner), ( 1,  0), 0.72, 0.72),
        ("Hero_CushionR", ( TABLE_HALF_W,  TABLE_HALF_D - c_gap_corner), ( TABLE_HALF_W, -TABLE_HALF_D + c_gap_corner), (-1,  0), 0.72, 0.72),
        # Long cushions bottom (-Y)
        ("Hero_CushionBL", (-TABLE_HALF_W + c_gap_corner, -TABLE_HALF_D), (-c_gap_side, -TABLE_HALF_D), (0,  1), 0.72, 0.48),
        ("Hero_CushionBR", ( c_gap_side, -TABLE_HALF_D), ( TABLE_HALF_W - c_gap_corner, -TABLE_HALF_D), (0,  1), 0.48, 0.72),
        # Long cushions top (+Y)
        ("Hero_CushionTL", ( -c_gap_side, TABLE_HALF_D), (-TABLE_HALF_W + c_gap_corner, TABLE_HALF_D), (0, -1), 0.48, 0.72),
        ("Hero_CushionTR", ( TABLE_HALF_W - c_gap_corner, TABLE_HALF_D), ( c_gap_side, TABLE_HALF_D), (0, -1), 0.72, 0.48),
    ]
    for cname, p0, p1, norm, f0, f1 in cushions:
        table_objs.append(make_cushion_prism(cname, p0, p1, norm, CUSHION_H, 0.048, f0, f1, mat_felt, col_table))

    # 4. Carved Mahogany Top Rails (spanning cleanly between pocket castings!)
    rail_h = 0.056
    rail_z = RAIL_TOP_Z - rail_h * 0.5
    rail_w = RAIL_OUTER_W - TABLE_HALF_W - 0.036  # ~0.129m wide timber rail
    rail_xc = TABLE_HALF_W + 0.036 + rail_w * 0.5
    rail_yc = TABLE_HALF_D + 0.036 + rail_w * 0.5

    # Short rails (West / East)
    short_len = (TABLE_HALF_D - 0.072) * 2.0
    table_objs.append(make_box("Hero_RailW", (rail_w, short_len, rail_h), (-rail_xc, 0.0, rail_z), mat_mahogany, 0.010, 1.0, col_table))
    table_objs.append(make_box("Hero_RailE", (rail_w, short_len, rail_h), ( rail_xc, 0.0, rail_z), mat_mahogany, 0.010, 1.0, col_table))

    # 4 Long rail halves (split around side pockets)
    long_half_len = (TABLE_HALF_W - 0.072) - 0.075
    long_cx = 0.075 + long_half_len * 0.5
    for sx_name, sx in (("L", -1.0), ("R", 1.0)):
        for sy_name, sy in (("S", -1.0), ("N", 1.0)):
            table_objs.append(make_box(
                f"Hero_Rail_{sy_name}{sx_name}",
                (long_half_len, rail_w, rail_h),
                (sx * long_cx, sy * rail_yc, rail_z),
                mat_mahogany, 0.010, 1.0, col_table,
            ))

    # 5. 18 Regulation Inlaid Brass/Pearl Diamond Sights on Top Mahogany Rails
    sight_z = RAIL_TOP_Z + 0.0012
    # Long rail sights at X = ±0.3175, ±0.635, ±0.9525 (exact 1/8ths of 2.54m!)
    for sx in (-0.9525, -0.635, -0.3175, 0.3175, 0.635, 0.9525):
        for sy in (-rail_yc, rail_yc):
            table_objs.append(make_box(
                f"Hero_SightL_{int(sx*100)}_{int(sy*100)}",
                (0.015, 0.015, 0.003),
                (sx, sy, sight_z),
                mat_pearl, 0.0006, 1.0, col_table,
                rot_euler=(0.0, 0.0, math.radians(45.0)),
            ))
    # Short rail sights at Y = -0.3175, 0.0, +0.3175
    for sy in (-0.3175, 0.0, 0.3175):
        for sx in (-rail_xc, rail_xc):
            table_objs.append(make_box(
                f"Hero_SightS_{int(sx*100)}_{int(sy*100)}",
                (0.015, 0.015, 0.003),
                (sx, sy, sight_z),
                mat_pearl, 0.0006, 1.0, col_table,
                rot_euler=(0.0, 0.0, math.radians(45.0)),
            ))

    # 6. Sculpted Curved Brushed-Brass Corner & Side Pocket Castings (strictly outside pocket throat r >= 0.070!)
    # Corner castings: sculpted brass hood following the exact pocket arc & wrapping flush to outer mahogany rails
    for cname, sx, sy in (("BL", -1, -1), ("BR", 1, -1), ("TL", -1, 1), ("TR", 1, 1)):
        px, py = sx * 1.262, sy * 0.627
        rim_prof = [
            (0.070, RAIL_TOP_Z - 0.048),
            (0.070, RAIL_TOP_Z + 0.002),
            (0.118, RAIL_TOP_Z + 0.0025),
            (0.158, RAIL_TOP_Z + 0.0005),
            (0.166, RAIL_TOP_Z - 0.012),
            (0.164, RAIL_TOP_Z - 0.056),
            (0.110, RAIL_TOP_Z - 0.058),
            (0.078, RAIL_TOP_Z - 0.050),
        ]
        mesh = bpy.data.meshes.new(f"Hero_BrassCorner_{cname}")
        robj = bpy.data.objects.new(f"Hero_BrassCorner_{cname}", mesh)
        col_table.objects.link(robj)
        bm = bmesh.new()
        out_ang = math.atan2(sy, sx)
        segs = 18
        rings = []
        for k in range(segs + 1):
            t = k / segs
            ang = out_ang - math.radians(108) + t * math.radians(216)
            ring = []
            for r, z in rim_prof:
                # Clamp outer silhouette cleanly within outer table rail bounds so it aligns flush with mahogany rails!
                vx = px + r * math.cos(ang)
                vy = py + r * math.sin(ang)
                if r > 0.09:
                    vx = max(-RAIL_OUTER_W - 0.008, min(RAIL_OUTER_W + 0.008, vx))
                    vy = max(-RAIL_OUTER_D - 0.008, min(RAIL_OUTER_D + 0.008, vy))
                ring.append(bm.verts.new((vx, vy, z)))
            rings.append(ring)
        uv_layer = bm.loops.layers.uv.new("UVMap")
        for k in range(segs):
            for i in range(len(rim_prof)):
                inext = (i + 1) % len(rim_prof)
                f = bm.faces.new((rings[k][i], rings[k + 1][i], rings[k + 1][inext], rings[k][inext]))
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = (k / segs, i / len(rim_prof))
        # Cap ends where brass meets mahogany rails
        f0 = bm.faces.new(list(reversed(rings[0])))
        f1 = bm.faces.new(rings[-1])
        for f in (f0, f1):
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.5)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        robj.data.materials.append(mat_brass)
        table_objs.append(robj)

    # Side pocket brass castings (North & South midpoints, strictly outside r >= 0.072!)
    for sname, sy in (("S", -1), ("N", 1)):
        px, py = 0.0, sy * 0.658
        mesh = bpy.data.meshes.new(f"Hero_BrassSide_{sname}")
        robj = bpy.data.objects.new(f"Hero_BrassSide_{sname}", mesh)
        col_table.objects.link(robj)
        bm = bmesh.new()
        rim_prof = [
            (0.072, RAIL_TOP_Z - 0.048),
            (0.072, RAIL_TOP_Z + 0.002),
            (0.112, RAIL_TOP_Z + 0.0025),
            (0.146, RAIL_TOP_Z + 0.0005),
            (0.150, RAIL_TOP_Z - 0.012),
            (0.148, RAIL_TOP_Z - 0.056),
            (0.105, RAIL_TOP_Z - 0.058),
            (0.078, RAIL_TOP_Z - 0.050),
        ]
        out_ang = math.pi * 0.5 if sy > 0 else -math.pi * 0.5
        segs = 14
        rings = []
        for k in range(segs + 1):
            t = k / segs
            ang = out_ang - math.radians(92) + t * math.radians(184)
            ring = []
            for r, z in rim_prof:
                vx = px + r * math.cos(ang)
                vy = py + r * math.sin(ang)
                if r > 0.09:
                    vy = max(-RAIL_OUTER_D - 0.008, min(RAIL_OUTER_D + 0.008, vy))
                ring.append(bm.verts.new((vx, vy, z)))
            rings.append(ring)
        uv_layer = bm.loops.layers.uv.new("UVMap")
        for k in range(segs):
            for i in range(len(rim_prof)):
                inext = (i + 1) % len(rim_prof)
                f = bm.faces.new((rings[k][i], rings[k + 1][i], rings[k + 1][inext], rings[k][inext]))
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = (k / segs, i / len(rim_prof))
        f0 = bm.faces.new(list(reversed(rings[0])))
        f1 = bm.faces.new(rings[-1])
        for f in (f0, f1):
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.5)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        robj.data.materials.append(mat_brass)
        table_objs.append(robj)

    # 7. Hollow Carved Mahogany Cabinet Apron (100% clear of all 6 deep leather pocket wells!), Brass Pinstripe & Relic Rail
    apron_w = RAIL_OUTER_W * 2.0 - 0.04   # 2.83m outer X (+/- 1.415m)
    apron_d = RAIL_OUTER_D * 2.0 - 0.04   # 1.56m outer Y (+/- 0.780m)
    wall_thick = 0.050
    # 4 perimeter apron walls (inner faces at |X|=1.365 > 1.330, |Y|=0.730 > 0.728 -> ZERO pocket blockage!)
    table_objs.append(make_box("Hero_ApronWallS", (apron_w, wall_thick, 0.195), (0.0, -(apron_d * 0.5 - wall_thick * 0.5), 0.710), mat_mahogany, 0.006, 1.0, col_table))
    table_objs.append(make_box("Hero_ApronWallN", (apron_w, wall_thick, 0.195), (0.0,  (apron_d * 0.5 - wall_thick * 0.5), 0.710), mat_mahogany, 0.006, 1.0, col_table))
    table_objs.append(make_box("Hero_ApronWallW", (wall_thick, apron_d - wall_thick * 2, 0.195), (-(apron_w * 0.5 - wall_thick * 0.5), 0.0, 0.710), mat_mahogany, 0.006, 1.0, col_table))
    table_objs.append(make_box("Hero_ApronWallE", (wall_thick, apron_d - wall_thick * 2, 0.195), ( (apron_w * 0.5 - wall_thick * 0.5), 0.0, 0.710), mat_mahogany, 0.006, 1.0, col_table))
    # Solid lower cabinet bottom belly pan at Z=0.600..0.640 (well below pocket drop mouths!)
    table_objs.append(make_box("Hero_ApronSkirt", (apron_w + 0.025, apron_d + 0.025, 0.042), (0.0, 0.0, 0.618), mat_mahogany, 0.008, 1.0, col_table))
    # Gleaming brushed-brass pinstripe trim encircling the outside of the cabinet apron (4 thin outer strips)
    table_objs.append(make_box("Hero_ApronBrassS", (apron_w + 0.014, 0.012, 0.014), (0.0, -(apron_d * 0.5 + 0.003), 0.705), mat_brass, 0.002, 1.0, col_table))
    table_objs.append(make_box("Hero_ApronBrassN", (apron_w + 0.014, 0.012, 0.014), (0.0,  (apron_d * 0.5 + 0.003), 0.705), mat_brass, 0.002, 1.0, col_table))
    table_objs.append(make_box("Hero_ApronBrassW", (0.012, apron_d + 0.014, 0.014), (-(apron_w * 0.5 + 0.003), 0.0, 0.705), mat_brass, 0.002, 1.0, col_table))
    table_objs.append(make_box("Hero_ApronBrassE", (0.012, apron_d + 0.014, 0.014), ( (apron_w * 0.5 + 0.003), 0.0, 0.705), mat_brass, 0.002, 1.0, col_table))
    # Recessed decorative panels & engraved brass maker's plaques on both long sides
    for sname, sy in (("S", -1), ("N", 1)):
        for sx in (-0.68, 0.68):
            table_objs.append(make_box(f"Hero_ApronPanel_{sname}_{int(sx*10)}", (0.94, 0.022, 0.115), (sx, sy * (apron_d * 0.5 + 0.004), 0.708), mat_mahogany, 0.006, 1.0, col_table))
        table_objs.append(make_box(f"Hero_MakerPlaque_{sname}", (0.22, 0.012, 0.064), (0.0, sy * (apron_d * 0.5 + 0.008), 0.708), mat_brass, 0.003, 1.0, col_table))

    # Subtle recessed wooden Brass Relic Display Shelf mounted cleanly along the South outer rail edge
    # (relic tokens rest visibly here during gameplay!)
    table_objs.append(make_box("Hero_RelicTray", (0.98, 0.085, 0.024), (0.0, -(RAIL_OUTER_D + 0.032), 0.798), mat_mahogany, 0.005, 1.0, col_table))
    table_objs.append(make_box("Hero_RelicTrayTrim", (0.99, 0.090, 0.008), (0.0, -(RAIL_OUTER_D + 0.032), 0.812), mat_brass_dark, 0.002, 1.0, col_table))

    # 8. Four Sculpted Turned Pedestal Legs with Brushed-Brass Ferrules (resting on rug at Z=0.012!)
    leg_prof_wood = [
        (0.056, 0.075),
        (0.064, 0.115),
        (0.048, 0.175),
        (0.082, 0.280),
        (0.096, 0.365),
        (0.084, 0.445),
        (0.062, 0.515),
        (0.086, 0.555),
        (0.092, 0.618),
    ]
    leg_prof_brass = [
        (0.062, 0.012),
        (0.066, 0.024),
        (0.056, 0.076),
    ]
    for lx_name, lx in (("L", -1.04), ("R", 1.04)):
        for ly_name, ly in (("S", -0.56), ("N", 0.56)):
            table_objs.append(make_lathe(f"Hero_LegWood_{lx_name}{ly_name}", leg_prof_wood, 24, (lx, ly, 0.0), mat_mahogany, col_table, uv_scale=2.0))
            table_objs.append(make_lathe(f"Hero_LegFoot_{lx_name}{ly_name}", leg_prof_brass, 20, (lx, ly, 0.0), mat_brass, col_table, uv_scale=1.0))
            # Square capital block where leg joins cabinet apron
            table_objs.append(make_box(f"Hero_LegCap_{lx_name}{ly_name}", (0.20, 0.20, 0.065), (lx, ly, 0.592), mat_mahogany, 0.006, 1.0, col_table))

    # ================================================================
    # 9. HERO OVERHEAD 3-SHADE EMERALD GLASS & BRUSHED-BRASS PENDANT LAMP
    # ================================================================
    # Keep all lamp meshes in col_lamp with distinct "Hero_BilliardLamp" prefix so
    # Three.js can gracefully hide it ONLY in Overhead Tactical View!
    lamp_objs = []
    mat_shade_green = make_solid_pbr(
        "Hero_EmeraldLampGlass",
        (0.04, 0.42, 0.18),
        metallic=0.05,
        roughness=0.14,
        emission=(0.06, 0.55, 0.22),
        emission_str=1.35,
        coat=0.85,
    )
    mat_shade_inner = make_solid_pbr(
        "Hero_LampInnerGlow",
        (1.0, 0.92, 0.72),
        metallic=0.0,
        roughness=0.25,
        emission=(1.0, 0.80, 0.46),
        emission_str=6.5,
    )
    mat_bulb = make_solid_pbr(
        "Hero_LampBulbEmissive",
        (1.0, 0.95, 0.82),
        metallic=0.0,
        roughness=0.1,
        emission=(1.0, 0.82, 0.48),
        emission_str=22.0,
    )

    bar_z = 2.14
    # Horizontal brass crossbar + finials
    lamp_objs.append(make_box("Hero_BilliardLamp_Crossbar", (1.66, 0.032, 0.032), (0.0, 0.0, bar_z), mat_brass, 0.012, 1.0, col_lamp))
    # Two vertical suspension rods from crossbar up to ceiling canopy
    for idx, rx in enumerate((-0.44, 0.44)):
        rod_prof = [(0.011, bar_z), (0.011, ROOM_H - 0.05)]
        lamp_objs.append(make_lathe(f"Hero_BilliardLamp_Rod_{idx}", rod_prof, 14, (rx, 0.0, 0.0), mat_brass, col_lamp))
        # Decorative turned brass collar orb mid-rod
        orb_prof = [(0.011, 2.62), (0.026, 2.65), (0.026, 2.68), (0.011, 2.71)]
        lamp_objs.append(make_lathe(f"Hero_BilliardLamp_Orb_{idx}", orb_prof, 14, (rx, 0.0, 0.0), mat_brass, col_lamp))
        # Ceiling canopy rosette
        can_prof = [(0.075, ROOM_H - 0.01), (0.070, ROOM_H - 0.045), (0.022, ROOM_H - 0.07)]
        lamp_objs.append(make_lathe(f"Hero_BilliardLamp_Canopy_{idx}", can_prof, 18, (rx, 0.0, 0.0), mat_brass, col_lamp))

    # 3 Iconic Flared Emerald Banker/Billiard Shades + Inner Milk-Glass Cone + Glowing Bulbs!
    outer_shade_prof = [
        (0.205, 1.86),
        (0.195, 1.89),
        (0.165, 1.96),
        (0.112, 2.03),
        (0.058, 2.08),
    ]
    inner_shade_prof = [
        (0.052, 2.07),
        (0.106, 2.02),
        (0.158, 1.955),
        (0.192, 1.865),
    ]
    brass_gallery_prof = [
        (0.062, 2.07),
        (0.052, 2.11),
        (0.026, 2.15),
    ]
    brass_lip_prof = [
        (0.209, 1.856),
        (0.209, 1.868),
        (0.194, 1.868),
        (0.194, 1.856),
    ]
    bulb_prof = [
        (0.002, LAMP_BULB_Z - 0.032),
        (0.024, LAMP_BULB_Z - 0.018),
        (0.028, LAMP_BULB_Z + 0.006),
        (0.015, LAMP_BULB_Z + 0.034),
        (0.002, LAMP_BULB_Z + 0.040),
    ]
    for si, lx in enumerate(LAMP_XS):
        lamp_objs.append(make_lathe(f"Hero_BilliardLamp_ShadeOut_{si}", outer_shade_prof, 28, (lx, 0.0, 0.0), mat_shade_green, col_lamp))
        lamp_objs.append(make_lathe(f"Hero_BilliardLamp_ShadeIn_{si}", inner_shade_prof, 24, (lx, 0.0, 0.0), mat_shade_inner, col_lamp))
        lamp_objs.append(make_lathe(f"Hero_BilliardLamp_Gallery_{si}", brass_gallery_prof, 20, (lx, 0.0, 0.0), mat_brass, col_lamp))
        lamp_objs.append(make_lathe(f"Hero_BilliardLamp_Rim_{si}", brass_lip_prof, 28, (lx, 0.0, 0.0), mat_brass, col_lamp))
        lamp_objs.append(make_lathe(f"Hero_LampBulb_{si}", bulb_prof, 14, (lx, 0.0, 0.0), mat_bulb, col_lamp))

    # Join static table parts into 2 clean sub-groups? Actually keeping individual named meshes lets us
    # hide Hero_BilliardLamp_* trivially while baking all table_objs onto one crisp 2048px UV1 atlas!
    return table_objs, lamp_objs


def build_parlor_architecture(col_arch, col_glass):
    """Build the smoky vintage velvet parlor room: waxed herringbone parquet, mahogany wainscoting, coffered ceiling & dusk bay window."""
    hw = ROOM_W * 0.5
    hd = ROOM_D * 0.5

    mat_floor = make_pbr_material(
        "Arch_Parquet",
        RAW / "textures" / "herringbone_parquet",
        uv_scale=(0.65, 0.65),
        rough_mult=0.56,
        normal_str=0.80,
        tint=(0.72, 0.56, 0.40),
        max_dim=1024,
    )
    mat_rug = make_pbr_material(
        "Arch_ParlorRug",
        RAW / "textures" / "quatrefoil_jacquard_fabric",
        uv_scale=(1.6, 1.6),
        rough_mult=1.0,
        normal_str=0.85,
        mode='rug_burgundy',
        max_dim=1024,
    )
    mat_wainscot = make_pbr_material(
        "Arch_Wainscoting",
        RAW / "textures" / "fine_grained_wood",
        uv_scale=(0.70, 0.70),
        rough_mult=0.54,
        normal_str=0.55,
        tint=(0.44, 0.24, 0.14),
        max_dim=1024,
    )
    mat_wall = make_pbr_material(
        "Arch_ParlorWall",
        RAW / "textures" / "beige_wall_001",
        uv_scale=(0.50, 0.50),
        rough_mult=0.92,
        normal_str=0.65,
        tint=(0.36, 0.46, 0.39),  # Rich Victorian library emerald-sage plaster!
        max_dim=1024,
    )
    mat_ceiling = make_pbr_material(
        "Arch_Ceiling",
        RAW / "textures" / "white_plaster_02",
        uv_scale=(0.50, 0.50),
        rough_mult=0.96,
        normal_str=0.35,
        tint=(0.44, 0.38, 0.32),  # Warm smoked-plaster coffered ceiling
        max_dim=512,
    )
    mat_curtain = make_pbr_material(
        "Arch_VelvetCurtain",
        RAW / "textures" / "quatrefoil_jacquard_fabric",
        uv_scale=(1.4, 1.4),
        rough_mult=0.96,
        normal_str=0.55,
        mode='rug_burgundy',
        max_dim=512,
    )
    mat_brass = make_solid_pbr("Arch_ParlorBrass", (0.78, 0.58, 0.24), metallic=0.92, roughness=0.28)
    mat_dusk_glass = make_solid_pbr("Arch_DuskGlass", (0.14, 0.24, 0.42), metallic=0.0, roughness=0.05, emission=(0.14, 0.25, 0.48), emission_str=0.75)

    arch_objs = []

    # 1. Floor, Vintage Parlor Rug under table, & Ceiling
    arch_objs.append(make_box("Arch_Floor", (ROOM_W + WALL_T * 2, ROOM_D + WALL_T * 2, 0.12), (0, 0, -0.06), mat_floor, 0.0, 1.0, col_arch))
    arch_objs.append(make_box("Arch_ParlorRug", (4.55, 3.25, 0.012), (0.0, 0.0, 0.006), mat_rug, 0.005, 1.0, col_arch))
    arch_objs.append(make_box("Arch_Ceiling", (ROOM_W + WALL_T * 2, ROOM_D + WALL_T * 2, 0.14), (0, 0, ROOM_H + 0.07), mat_ceiling, 0.0, 1.0, col_arch))

    # 2. Perimeter Solid Walls (South, West, East) + North Wall with Recessed Dusk Bay Window
    arch_objs.append(make_box("Arch_WallSouth", (ROOM_W + WALL_T * 2, WALL_T, ROOM_H + 0.2), (0, -hd - WALL_T * 0.5, ROOM_H * 0.5), mat_wall, 0.004, 1.0, col_arch))
    arch_objs.append(make_box("Arch_WallWest", (WALL_T, ROOM_D + WALL_T * 2, ROOM_H + 0.2), (-hw - WALL_T * 0.5, 0, ROOM_H * 0.5), mat_wall, 0.004, 1.0, col_arch))
    arch_objs.append(make_box("Arch_WallEast", (WALL_T, ROOM_D + WALL_T * 2, ROOM_H + 0.2), ( hw + WALL_T * 0.5, 0, ROOM_H * 0.5), mat_wall, 0.004, 1.0, col_arch))

    # North wall split around tall recessed parlor bay window (X in [-1.45, +1.45], Z in [0.95, 2.95])
    ny = hd + WALL_T * 0.5
    arch_objs.append(make_box("Arch_NorthBelow", (ROOM_W + WALL_T * 2, WALL_T, 0.95), (0, ny, 0.475), mat_wall, 0.004, 1.0, col_arch))
    arch_objs.append(make_box("Arch_NorthAbove", (ROOM_W + WALL_T * 2, WALL_T, ROOM_H - 2.95), (0, ny, 2.95 + (ROOM_H - 2.95) * 0.5), mat_wall, 0.004, 1.0, col_arch))
    arch_objs.append(make_box("Arch_NorthPierL", (hw - 1.45 + WALL_T, WALL_T, 2.00), (-(1.45 + hw + WALL_T) * 0.5, ny, 1.95), mat_wall, 0.004, 1.0, col_arch))
    arch_objs.append(make_box("Arch_NorthPierR", (hw - 1.45 + WALL_T, WALL_T, 2.00), ( (1.45 + hw + WALL_T) * 0.5, ny, 1.95), mat_wall, 0.004, 1.0, col_arch))

    # Bay window wood casing, sill, vertical/horizontal mullions & glowing dusk twilight glass
    arch_objs.append(make_box("Arch_WinSill", (3.08, 0.34, 0.055), (0.0, hd + 0.09, 0.96), mat_wainscot, 0.006, 1.0, col_arch))
    arch_objs.append(make_box("Arch_WinTop", (3.08, 0.14, 0.08), (0.0, hd + 0.08, 2.93), mat_wainscot, 0.006, 1.0, col_arch))
    for wx in (-1.45, -0.48, 0.48, 1.45):
        arch_objs.append(make_box(f"Arch_WinMulV_{int(wx*100)}", (0.065, 0.09, 2.00), (wx, hd + 0.08, 1.95), mat_wainscot, 0.004, 1.0, col_arch))
    for wz in (1.62, 2.28):
        arch_objs.append(make_box(f"Arch_WinMulH_{int(wz*100)}", (2.92, 0.065, 0.048), (0.0, hd + 0.08, wz), mat_wainscot, 0.004, 1.0, col_arch))
    # Subtle midnight twilight glass pane (separate collection, non-shadow-casting)
    g_obj = make_box("WindowGlass_North", (2.88, 0.02, 1.96), (0.0, hd + 0.20, 1.95), mat_dusk_glass, 0.0, 1.0, col_glass)
    g_obj.visible_shadow = False

    # Pleated deep velvet drapery flanking bay window
    arch_objs.append(make_box("Arch_CurtainRod", (3.85, 0.03, 0.03), (0.0, hd - 0.09, 3.08), mat_brass, 0.008, 1.0, col_arch))
    for side, cx in (("L", -1.66), ("R", 1.66)):
        arch_objs.append(make_box(f"Arch_Drape_{side}", (0.52, 0.11, 3.04), (cx, hd - 0.08, 1.54), mat_curtain, 0.025, 1.2, col_arch))

    # 3. Dark Mahogany Wainscoting Panels, Chair Rail & Baseboards on ALL 4 Walls (Z = 0 .. 1.15m)
    w_h = 1.12
    w_t = 0.026
    # Base strips
    arch_objs.append(make_box("Arch_WainscotS", (ROOM_W, w_t, w_h), (0, -hd + w_t * 0.5, w_h * 0.5), mat_wainscot, 0.004, 0.9, col_arch))
    arch_objs.append(make_box("Arch_WainscotN", (ROOM_W, w_t, 0.94), (0,  hd - w_t * 0.5, 0.47), mat_wainscot, 0.004, 0.9, col_arch))
    arch_objs.append(make_box("Arch_WainscotW", (w_t, ROOM_D, w_h), (-hw + w_t * 0.5, 0, w_h * 0.5), mat_wainscot, 0.004, 0.9, col_arch))
    arch_objs.append(make_box("Arch_WainscotE", (w_t, ROOM_D, w_h), ( hw - w_t * 0.5, 0, w_h * 0.5), mat_wainscot, 0.004, 0.9, col_arch))
    # Chair rail ledges
    arch_objs.append(make_box("Arch_ChairRailS", (ROOM_W, 0.055, 0.055), (0, -hd + 0.028, w_h + 0.02), mat_wainscot, 0.008, 1.0, col_arch))
    arch_objs.append(make_box("Arch_ChairRailW", (0.055, ROOM_D, 0.055), (-hw + 0.028, 0, w_h + 0.02), mat_wainscot, 0.008, 1.0, col_arch))
    arch_objs.append(make_box("Arch_ChairRailE", (0.055, ROOM_D, 0.055), ( hw - 0.028, 0, w_h + 0.02), mat_wainscot, 0.008, 1.0, col_arch))
    # Baseboards
    arch_objs.append(make_box("Arch_BaseboardS", (ROOM_W, 0.044, 0.14), (0, -hd + 0.022, 0.07), mat_wainscot, 0.006, 1.0, col_arch))
    arch_objs.append(make_box("Arch_BaseboardN", (ROOM_W, 0.044, 0.14), (0,  hd - 0.022, 0.07), mat_wainscot, 0.006, 1.0, col_arch))
    arch_objs.append(make_box("Arch_BaseboardW", (0.044, ROOM_D, 0.14), (-hw + 0.022, 0, 0.07), mat_wainscot, 0.006, 1.0, col_arch))
    arch_objs.append(make_box("Arch_BaseboardE", (0.044, ROOM_D, 0.14), ( hw - 0.022, 0, 0.07), mat_wainscot, 0.006, 1.0, col_arch))

    # Raised wainscoting stile pilasters along South, West, East walls for tactile Victorian relief!
    for px in (-3.0, -1.8, -0.6, 0.6, 1.8, 3.0):
        arch_objs.append(make_box(f"Arch_WainPanelS_{int(px*10)}", (0.92, 0.018, 0.72), (px, -hd + 0.032, 0.60), mat_wainscot, 0.006, 1.0, col_arch))
    for py in (-2.0, -0.7, 0.7, 2.0):
        arch_objs.append(make_box(f"Arch_WainPanelW_{int(py*10)}", (0.018, 1.02, 0.72), (-hw + 0.032, py, 0.60), mat_wainscot, 0.006, 1.0, col_arch))
        arch_objs.append(make_box(f"Arch_WainPanelE_{int(py*10)}", (0.018, 1.02, 0.72), ( hw - 0.032, py, 0.60), mat_wainscot, 0.006, 1.0, col_arch))

    # 4. Coffered Dark Wood Ceiling Beams & Crown Moldings
    beam_h = 0.16
    for bx in (-2.4, 0.0, 2.4):
        arch_objs.append(make_box(f"Arch_BeamX_{int(bx*10)}", (0.18, ROOM_D, beam_h), (bx, 0.0, ROOM_H - beam_h * 0.5), mat_wainscot, 0.008, 0.8, col_arch))
    for by in (-1.55, 1.55):
        arch_objs.append(make_box(f"Arch_BeamY_{int(by*10)}", (ROOM_W, 0.18, beam_h), (0.0, by, ROOM_H - beam_h * 0.5), mat_wainscot, 0.008, 0.8, col_arch))
    # Perimeter crown molding
    arch_objs.append(make_box("Arch_CrownS", (ROOM_W, 0.10, 0.11), (0, -hd + 0.05, ROOM_H - 0.055), mat_wainscot, 0.012, 1.0, col_arch))
    arch_objs.append(make_box("Arch_CrownN", (ROOM_W, 0.10, 0.11), (0,  hd - 0.05, ROOM_H - 0.055), mat_wainscot, 0.012, 1.0, col_arch))
    arch_objs.append(make_box("Arch_CrownW", (0.10, ROOM_D, 0.11), (-hw + 0.05, 0, ROOM_H - 0.055), mat_wainscot, 0.012, 1.0, col_arch))
    arch_objs.append(make_box("Arch_CrownE", (0.10, ROOM_D, 0.11), ( hw - 0.05, 0, ROOM_H - 0.055), mat_wainscot, 0.012, 1.0, col_arch))

    # 5. Bespoke Wall-Mounted Cue Rack + 4 Handcrafted Parlor Cues on South Wall!
    rack_x, rack_y = 1.65, -hd + 0.06
    arch_objs.append(make_box("Arch_CueRackBack", (0.72, 0.028, 1.48), (rack_x, rack_y, 1.42), mat_wainscot, 0.006, 1.0, col_arch))
    arch_objs.append(make_box("Arch_CueRackTop", (0.76, 0.095, 0.036), (rack_x, rack_y + 0.04, 2.08), mat_wainscot, 0.005, 1.0, col_arch))
    arch_objs.append(make_box("Arch_CueRackBot", (0.76, 0.095, 0.036), (rack_x, rack_y + 0.04, 0.72), mat_wainscot, 0.005, 1.0, col_arch))
    mat_maple = make_solid_pbr("Arch_CueMaple", (0.76, 0.60, 0.39), metallic=0.0, roughness=0.28)
    for ci, cx_off in enumerate((-0.24, -0.08, 0.08, 0.24)):
        cue_prof = [(0.016, 0.74), (0.013, 1.45), (0.0065, 2.18)]
        arch_objs.append(make_lathe(f"Arch_RackCue_{ci}", cue_prof, 10, (rack_x + cx_off, rack_y + 0.05, 0.0), mat_maple, col_arch))
        arch_objs.append(make_box(f"Arch_RackClip_{ci}", (0.024, 0.028, 0.018), (rack_x + cx_off, rack_y + 0.055, 2.08), mat_brass, 0.003, 1.0, col_arch))

    # 6. Warm Brass Wall Sconces flanking the West & East walls (provide moody perimeter accents!)
    mat_sconce_glow = make_solid_pbr("Arch_SconceGlow", (1.0, 0.88, 0.62), roughness=0.25, emission=(1.0, 0.72, 0.35), emission_str=7.5)
    sconce_locs = [
        ("WL", -hw + 0.09, -1.60, 2.10),
        ("WR", -hw + 0.09,  1.60, 2.10),
        ("EL",  hw - 0.09, -1.60, 2.10),
        ("ER",  hw - 0.09,  1.60, 2.10),
    ]
    for sname, sx, sy, sz in sconce_locs:
        arch_objs.append(make_box(f"Arch_SconceBack_{sname}", (0.03, 0.09, 0.22), (sx, sy, sz), mat_brass, 0.008, 1.0, col_arch))
        gx = sx + (0.08 if sx < 0 else -0.08)
        g_prof = [(0.028, sz + 0.02), (0.056, sz + 0.09), (0.048, sz + 0.17)]
        arch_objs.append(make_lathe(f"Arch_SconceShade_{sname}", g_prof, 14, (gx, sy, 0.0), mat_sconce_glow, col_arch))

    return arch_objs, sconce_locs


def import_polyhaven_model(
    asset_id,
    instance_name,
    location,
    rot_z_deg=0.0,
    scale=1.0,
    keep_subnames=None,
    decimate_ratio=1.0,
    ground_mode='bottom',
    col=None,
):
    """Import a Poly Haven glTF, optionally filter sub-meshes, join cleanly, ground, and place."""
    model_dir = RAW / "models" / asset_id
    gltfs = list(model_dir.glob("*.gltf"))
    if not gltfs:
        raise FileNotFoundError(f"No glTF found for {asset_id} in {model_dir}")

    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=str(gltfs[0]))
    added = [o for o in bpy.context.scene.objects if o not in before]

    meshes = [o for o in added if o.type == 'MESH']
    if keep_subnames is not None:
        kept = []
        for o in meshes:
            if any(k in o.name for k in keep_subnames):
                kept.append(o)
            else:
                bpy.data.objects.remove(o, do_unlink=True)
        meshes = kept

    for o in meshes:
        wm = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = wm

    for o in list(added):
        if o in bpy.data.objects.values() and o.type != 'MESH':
            bpy.data.objects.remove(o, do_unlink=True)

    if not meshes:
        raise RuntimeError(f"No meshes kept for {asset_id} ({instance_name})")

    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = instance_name

    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    if decimate_ratio < 0.99:
        mod = obj.modifiers.new(name="Decimate", type='DECIMATE')
        mod.ratio = decimate_ratio
        bpy.ops.object.modifier_apply(modifier=mod.name)

    verts = [v.co for v in obj.data.vertices]
    min_x = min(v.x for v in verts); max_x = max(v.x for v in verts)
    min_y = min(v.y for v in verts); max_y = max(v.y for v in verts)
    min_z = min(v.z for v in verts); max_z = max(v.z for v in verts)

    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5
    if ground_mode == 'bottom':
        cz = min_z
    elif ground_mode == 'top':
        cz = max_z
    else:
        cz = (min_z + max_z) * 0.5

    shift = Vector((-cx, -cy, -cz))
    for v in obj.data.vertices:
        v.co = (v.co + shift) * scale
    obj.data.update()

    obj.rotation_mode = 'XYZ'
    obj.location = Vector(location)
    obj.rotation_euler = Euler((0.0, 0.0, math.radians(rot_z_deg)), 'XYZ')
    bpy.context.view_layer.update()

    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    if col is not None:
        for c in list(obj.users_collection):
            c.objects.unlink(obj)
        col.objects.link(obj)

    wverts = [v.co for v in obj.data.vertices]
    bounds = {
        "min": Vector((min(v.x for v in wverts), min(v.y for v in wverts), min(v.z for v in wverts))),
        "max": Vector((max(v.x for v in wverts), max(v.y for v in wverts), max(v.z for v in wverts))),
    }
    return obj, bounds


def populate_parlor_props(col_props):
    """Dress the perimeter of the vintage parlor with curated CC0 Poly Haven club furniture (generous camera clearance around table!)."""
    props = []
    hw = ROOM_W * 0.5
    hd = ROOM_D * 0.5

    def add(asset_id, name, loc, rot_z=0.0, scale=1.0, keep=None, dec=1.0, gmode='bottom'):
        obj, b = import_polyhaven_model(asset_id, name, loc, rot_z, scale, keep, dec, gmode, col_props)
        props.append(obj)
        return obj, b

    # 1. West Wall Library Bookcase stocked with antique encyclopedias + marble bust
    shelf, shelf_b = add("wooden_display_shelves_01", "Prop_Bookcase", (-hw + 0.30, 0.0, 0.0), rot_z=0.0, scale=1.06)
    up_zs = sorted(
        round(p.center.z, 3)
        for p in shelf.data.polygons
        if p.normal.z > 0.96 and 0.35 < p.center.z < shelf_b["max"].z - 0.05
    )
    tier_zs = []
    for z in up_zs:
        if not tier_zs or abs(z - tier_zs[-1]) > 0.14:
            tier_zs.append(z)
    if len(tier_zs) >= 2:
        add("book_encyclopedia_set_01", "Prop_BooksA", (-hw + 0.30,  0.34, tier_zs[1]), rot_z=90.0, scale=0.58, dec=0.22)
        add("book_encyclopedia_set_01", "Prop_BooksB", (-hw + 0.30, -0.34, tier_zs[0]), rot_z=90.0, scale=0.58, dec=0.22)
    add("marble_bust_01", "Prop_MarbleBust", (-hw + 0.30, 0.0, shelf_b["max"].z), rot_z=90.0, scale=0.90, dec=0.45)

    # 2. East Wall Classic Console Sideboard + Ornate Mirror + Brass Candleholders + Ceramic Vase
    console, con_b = add("ClassicConsole_01", "Prop_Console", (hw - 0.36, 0.0, 0.0), rot_z=-90.0, scale=1.02)
    con_top = con_b["max"].z
    mirror, _ = add("ornate_mirror_01", "Prop_OrnateMirror", (hw - 0.06, 0.0, 1.82), rot_z=-90.0, scale=1.18, gmode='center')
    for mat in mirror.data.materials:
        if mat and ("glass" in mat.name.lower() or "mirror" in mat.name.lower()):
            bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if bsdf:
                bsdf.inputs['Metallic'].default_value = 0.96
                bsdf.inputs['Roughness'].default_value = 0.04
    add("brass_candleholders", "Prop_ConsoleCandleL", (hw - 0.36, -0.44, con_top), rot_z=90.0, scale=0.88, keep=["brass_candleholder_01"], dec=0.50)
    add("brass_candleholders", "Prop_ConsoleCandleR", (hw - 0.36,  0.44, con_top), rot_z=-90.0, scale=0.88, keep=["brass_candleholder_02"], dec=0.50)
    add("ceramic_vase_01", "Prop_ConsoleVase", (hw - 0.36, 0.0, con_top), rot_z=25.0, scale=0.92, dec=0.55)

    # 3. Parlor Lounge Club Seating (Generous 2.2m+ corridor around table!)
    add("sofa_02", "Prop_LoungeSofa", (-0.65, -hd + 0.62, 0.0), rot_z=180.0, scale=1.04, dec=0.60)
    add("mid_century_lounge_chair", "Prop_ClubChairNW", (-2.68,  2.15, 0.0), rot_z=-42.0, scale=0.96, dec=0.55)
    add("mid_century_lounge_chair", "Prop_ClubChairSW", (-2.85, -2.05, 0.0), rot_z=-132.0, scale=0.96, dec=0.55)

    # 4. North-East Parlor Bistro Drink Table + Chair + Candleholder
    btable, bt_b = add("WoodenTable_01", "Prop_SideTable", (2.78, 2.08, 0.0), rot_z=22.0, scale=0.88, dec=0.60)
    add("WoodenChair_01", "Prop_SideChair", (2.18, 2.38, 0.0), rot_z=-48.0, scale=0.92, dec=0.60)
    add("tea_set_01", "Prop_ParlorDecanter", (2.78, 2.08, bt_b["max"].z), rot_z=30.0, scale=0.95, keep=["teapot_01"], dec=0.55)

    # 5. Framed Vintage Parlor Gallery Paintings on Walls
    add("fancy_picture_frame_01", "Prop_FrameSouth", (-0.65, -hd + 0.06, 1.98), rot_z=180.0, scale=1.28, gmode='center', dec=0.65)
    add("hanging_picture_frame_02", "Prop_FrameWestN", (-hw + 0.06,  1.65, 1.98), rot_z=90.0, scale=1.10, gmode='center', dec=0.65)
    add("hanging_picture_frame_02", "Prop_FrameWestS", (-hw + 0.06, -1.65, 1.98), rot_z=90.0, scale=1.10, gmode='center', dec=0.65)

    # 6. Lush Corner Parlor Palm (cleanly decimated for crisp shadow & compact GLB!)
    add("potted_plant_01", "Prop_CornerPalmSE", (3.18, -2.42, 0.0), rot_z=35.0, scale=1.08, dec=0.12)
    add("potted_plant_02", "Prop_CornerPlantNW", (-3.32, 2.52, 0.0), rot_z=-20.0, scale=1.05, dec=0.22)

    return props


def setup_parlor_lighting(sconce_locs, manifest):
    """Configure rich smoky vintage parlor Cycles lighting: warm golden emerald pool over felt + brass accents + cool dusk bay window."""
    scene = bpy.context.scene

    # World: dark moody evening blue outside the North bay window
    world = bpy.data.worlds.new("ParlorNightWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Color'].default_value = (0.055, 0.095, 0.18, 1.0)
    bg.inputs['Strength'].default_value = 0.65
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])

    # 1. Three Hero Warm 2700K Overhead Billiard Pendant Spotlights (inside the 3 emerald shades!)
    # Cast that unmistakable museum-grade pool of golden light right across the emerald felt & mahogany rails!
    pendant_lights = []
    for i, lx in enumerate(LAMP_XS):
        ld = bpy.data.lights.new(f"BilliardLamp_{i}", type='SPOT')
        ld.energy = 490.0
        ld.color = (1.0, 0.82, 0.52)
        ld.spot_size = math.radians(114.0)
        ld.spot_blend = 0.48
        ld.shadow_soft_size = 0.095
        lo = bpy.data.objects.new(f"BilliardLamp_{i}", ld)
        scene.collection.objects.link(lo)
        lo.location = Vector((lx, 0.0, LAMP_BULB_Z - 0.04))
        lo.rotation_euler = Euler((0.0, 0.0, 0.0), 'XYZ')  # points straight down -Z
        pendant_lights.append(lo)

    # 2. Warm Amber Uplight Fill above shades so coffered ceiling beams, brass rods & upper walls glow warmly!
    uplight_d = bpy.data.lights.new("ParlorCeilingFill", type='AREA')
    uplight_d.shape = 'RECTANGLE'
    uplight_d.size = 2.10
    uplight_d.size_y = 0.85
    uplight_d.energy = 145.0
    uplight_d.color = (1.0, 0.74, 0.38)
    uplight_o = bpy.data.objects.new("ParlorCeilingFill", uplight_d)
    scene.collection.objects.link(uplight_o)
    uplight_o.location = Vector((0.0, 0.0, 2.26))
    uplight_o.rotation_euler = Euler((math.radians(180.0), 0.0, 0.0), 'XYZ')  # points upward to ceiling

    # 3. Four Warm Intimate Brass Wall Sconce Point Lights (2400K amber warmth grazing wainscoting, bookcase & art!)
    sconce_lights = []
    for sname, sx, sy, sz in sconce_locs:
        ld = bpy.data.lights.new(f"SconceLight_{sname}", type='POINT')
        ld.energy = 185.0
        ld.color = (1.0, 0.68, 0.32)
        ld.shadow_soft_size = 0.14
        lo = bpy.data.objects.new(f"SconceLight_{sname}", ld)
        scene.collection.objects.link(lo)
        gx = sx + (0.20 if sx < 0 else -0.20)
        lo.location = Vector((gx, sy, sz + 0.12))
        sconce_lights.append(lo)

    # 3b. Two Intimate Amber Candle & Lounge Accent Lights illuminating the East console, mirror, & South lounge sofa!
    for cname, cloc, cenergy in (
        ("ConsoleCandleWarm", (3.15, 0.0, 1.48), 115.0),
        ("LoungeCornerWarm", (-1.55, -2.15, 1.55), 110.0),
        ("BookcaseWarm", (-3.10, 0.0, 1.55), 110.0),
    ):
        ld = bpy.data.lights.new(cname, type='POINT')
        ld.energy = cenergy
        ld.color = (1.0, 0.70, 0.34)
        ld.shadow_soft_size = 0.18
        lo = bpy.data.objects.new(cname, ld)
        scene.collection.objects.link(lo)
        lo.location = Vector(cloc)
        sconce_lights.append(lo)

    # 4. Cool Slate-Blue Dusk Window Area Portal entering from North Bay Window (warm vs cool cinema contrast!)
    win_d = bpy.data.lights.new("DuskWindowPortal", type='AREA')
    win_d.shape = 'RECTANGLE'
    win_d.size = 2.65
    win_d.size_y = 1.85
    win_d.energy = 155.0
    win_d.color = (0.50, 0.72, 1.0)
    win_o = bpy.data.objects.new("DuskWindowPortal", win_d)
    scene.collection.objects.link(win_o)
    win_o.location = Vector((0.0, ROOM_D * 0.5 - 0.04, 1.95))
    win_o.rotation_euler = Euler((math.radians(-78.0), 0.0, 0.0), 'XYZ')  # points inward -Y, gently downward

    manifest["lamps"] = [
        {"position": b2t_vec((lx, 0.0, LAMP_BULB_Z - 0.04)), "color": [1.0, 0.82, 0.54]}
        for lx in LAMP_XS
    ]
    return pendant_lights, uplight_o, sconce_lights, win_o


def deduplicate_and_downscale_textures():
    """Deduplicate images/materials imported multiple times & cap background prop textures so GLB stays super compact (<15 MB)."""
    # 1. Deduplicate images sharing same resolved filepath
    by_path = {}
    remap = {}
    for img in list(bpy.data.images):
        if img.source != 'FILE' or not img.filepath:
            continue
        key = str(Path(bpy.path.abspath(img.filepath)).resolve())
        if key in by_path:
            remap[img] = by_path[key]
        else:
            by_path[key] = img

    if remap:
        for mat in bpy.data.materials:
            if not mat.use_nodes:
                continue
            for node in mat.node_tree.nodes:
                if node.type == 'TEX_IMAGE' and node.image in remap:
                    node.image = remap[node.image]
        for dup_img in remap:
            bpy.data.images.remove(dup_img)

    # 2. Downscale non-hero prop images cleanly (512px max for background Poly Haven props -> huge size win!)
    hero_keywords = ("baize", "Hero_", "Arch_Parquet", "Arch_ParlorRug", "Arch_Wainscoting", "Arch_ParlorWall")
    resized = 0
    for img in bpy.data.images:
        if img.source != 'FILE' or img.size[0] == 0:
            continue
        name_or_path = f"{img.name} {img.filepath}"
        if "baize_diffuse" in name_or_path:
            cap = 2048
        elif any(k in name_or_path for k in hero_keywords):
            cap = 1024
        else:
            cap = 512
        w, h = img.size
        if max(w, h) > cap:
            try:
                _ = len(img.pixels)
                scale = cap / max(w, h)
                nw = max(64, int(round(w * scale)))
                nh = max(64, int(round(h * scale)))
                img.scale(nw, nh)
                img.pack()
                resized += 1
            except Exception as exc:
                print(f"  [Optimize] Skipped resize for {img.name}: {exc}")
    print(f"[Optimize] Deduplicated {len(remap)} duplicate images, resized {resized} prop textures for compact OWA GLB.")


def render_indoor_probe(out_hdr_path):
    """Render a 360-degree equirectangular Cycles HDR probe right over the billiards table center for razor-sharp ball reflections!"""
    scene = bpy.context.scene
    scene.render.resolution_x = 1024
    scene.render.resolution_y = 512
    scene.render.image_settings.file_format = 'HDR'
    scene.cycles.samples = 96

    cam_d = bpy.data.cameras.new("ProbeCam")
    cam_d.type = 'PANO'
    cam_d.panorama_type = 'EQUIRECTANGULAR'
    cam_o = bpy.data.objects.new("ProbeCam", cam_d)
    scene.collection.objects.link(cam_o)
    # Place probe just above felt center so rolling balls reflect exact 3 emerald pendant lamps + mahogany rails!
    cam_o.location = Vector((0.0, 0.0, FELT_Z + 0.24))
    cam_o.rotation_euler = Euler((math.radians(90.0), 0.0, 0.0), 'XYZ')
    scene.camera = cam_o

    out_hdr_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out_hdr_path)
    bpy.ops.render.render(write_still=True)
    print(f"  Rendered 360 parlor HDR reflection probe: {out_hdr_path} ({out_hdr_path.stat().st_size // 1024} KB)")
    bpy.data.objects.remove(cam_o, do_unlink=True)


def render_beauty_previews():
    """Render 2 fast Cycles beauty sanity shots so we verify geometry & mood straight from Cycles."""
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.cycles.samples = 64

    cam_d = bpy.data.cameras.new("PreviewCam")
    cam_o = bpy.data.objects.new("PreviewCam", cam_d)
    scene.collection.objects.link(cam_o)
    scene.camera = cam_o
    cam_d.clip_start = 0.05
    cam_d.clip_end = 40.0

    shots = [
        ("cycles_hero_angle", (-2.95, -2.05, 1.62), (0.12, 0.05, 1.06), 52.0),
        ("cycles_player_aim", (-2.22, -0.16, 1.24), (0.55, 0.0, 0.86), 46.0),
    ]
    for sname, pos, tgt, fov in shots:
        b_pos = Vector(pos)
        b_tgt = Vector(tgt)
        cam_o.location = b_pos
        cam_o.rotation_euler = (b_tgt - b_pos).normalized().to_track_quat('-Z', 'Y').to_euler()
        cam_d.lens_unit = 'FOV'
        cam_d.angle = math.radians(fov)
        out_p = PREVIEW_DIR / f"{sname}.png"
        scene.render.filepath = str(out_p)
        bpy.ops.render.render(write_still=True)
        print(f"  Rendered Cycles beauty preview: {out_p}")

    bpy.data.objects.remove(cam_o, do_unlink=True)


def ensure_lightmap_uvs(objs, uv_name="UVMap_LM", margin=0.0045):
    """Create a strictly NON-OVERLAPPING UV1 lightmap atlas across all objects in an atlas group."""
    for o in objs:
        if len(o.data.uv_layers) == 0:
            o.data.uv_layers.new(name="UVMap")
        if uv_name in o.data.uv_layers:
            lm_uv = o.data.uv_layers[uv_name]
        else:
            lm_uv = o.data.uv_layers.new(name=uv_name)
        o.data.uv_layers.active = lm_uv

    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(66.0),
        margin_method='SCALED',
        island_margin=0.002,
        area_weight=1.0,
        correct_aspect=True,
        scale_to_bounds=False,
    )
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(
        udim_source='CLOSEST_UDIM',
        rotate=True,
        rotate_method='ANY',
        scale=True,
        merge_overlap=False,
        margin_method='SCALED',
        margin=margin,
    )
    bpy.ops.object.mode_set(mode='OBJECT')

    for o in objs:
        o.data.uv_layers[0].active_render = True
        o.data.uv_layers.active = o.data.uv_layers[uv_name]


def bake_atlas_pass(objs, img_name, size, bake_direct, bake_indirect, samples, uv_name="UVMap_LM"):
    """Join temporary copies into one mesh for blazing fast Metal GPU baking, preserving UV0/UV1/materials."""
    scene = bpy.context.scene
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.bake.use_pass_direct = bake_direct
    scene.render.bake.use_pass_indirect = bake_indirect
    scene.render.bake.use_pass_color = False
    scene.render.bake.margin = 12
    scene.render.bake.margin_type = 'EXTEND'
    scene.render.bake.use_clear = True

    dups = []
    orig_hide = []
    for o in objs:
        orig_hide.append((o, o.hide_render))
        dup = o.copy()
        dup.data = o.data.copy()
        bpy.context.scene.collection.objects.link(dup)
        dups.append(dup)
        o.hide_render = True

    bpy.ops.object.select_all(action='DESELECT')
    for d in dups:
        d.select_set(True)
    bpy.context.view_layer.objects.active = dups[0]
    if len(dups) > 1:
        bpy.ops.object.join()
    bake_obj = bpy.context.view_layer.objects.active
    bake_obj.name = f"TmpBake_{img_name}"
    bake_obj.data.uv_layers[0].active_render = True
    bake_obj.data.uv_layers.active = bake_obj.data.uv_layers[uv_name]

    img = bpy.data.images.new(img_name, width=size, height=size, alpha=False, float_buffer=True)
    img.colorspace_settings.name = 'Linear Rec.709'

    temp_nodes = []
    seen_mats = set()
    for slot in bake_obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes or mat in seen_mats:
            continue
        seen_mats.add(mat)
        nt = mat.node_tree
        node = nt.nodes.new('ShaderNodeTexImage')
        node.image = img
        for n in nt.nodes:
            n.select = False
        node.select = True
        nt.nodes.active = node
        temp_nodes.append((nt, node))

    bpy.ops.object.select_all(action='DESELECT')
    bake_obj.select_set(True)
    bpy.context.view_layer.objects.active = bake_obj

    bpy.ops.object.bake(type='DIFFUSE')

    arr = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(arr)
    arr = arr.reshape((size, size, 4))[:, :, :3].copy()

    for nt, node in temp_nodes:
        nt.nodes.remove(node)
    bpy.data.images.remove(img)
    mesh_data = bake_obj.data
    bpy.data.objects.remove(bake_obj, do_unlink=True)
    bpy.data.meshes.remove(mesh_data, do_unlink=True)
    for o, h in orig_hide:
        o.hide_render = h

    return arr


def save_lightmap_webp(linear_rgb, out_webp_path):
    """Encode HDR linear irradiance [0..LIGHTMAP_SCALE] to sRGB PNG -> crisp q94 WebP."""
    h, w, _ = linear_rgb.shape
    scaled = np.clip(linear_rgb / LIGHTMAP_SCALE, 0.0, 1.0)
    p50 = float(np.percentile(linear_rgb, 50))
    p95 = float(np.percentile(linear_rgb, 95))
    p99 = float(np.percentile(linear_rgb, 99))
    print(f"    [{out_webp_path.name}] linear irradiance p50={p50:.3f} p95={p95:.3f} p99={p99:.3f} (scale={LIGHTMAP_SCALE})")

    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = scaled

    tmp_img = bpy.data.images.new("TmpLMExport", width=w, height=h, alpha=False, float_buffer=False)
    tmp_img.colorspace_settings.name = 'sRGB'
    tmp_img.pixels.foreach_set(rgba.ravel())

    tmp_png = out_webp_path.with_suffix(".png")
    out_webp_path.parent.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    old_vt = scene.view_settings.view_transform
    old_look = scene.view_settings.look
    old_exp = scene.view_settings.exposure
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    tmp_img.save_render(str(tmp_png), scene=scene)
    scene.view_settings.view_transform = old_vt
    scene.view_settings.look = old_look
    scene.view_settings.exposure = old_exp
    bpy.data.images.remove(tmp_img)

    subprocess.run(["/opt/homebrew/bin/cwebp", "-quiet", "-q", "94", "-m", "5", str(tmp_png), "-o", str(out_webp_path)], check=True)
    tmp_png.unlink(missing_ok=True)
    print(f"    Saved {out_webp_path.name} ({out_webp_path.stat().st_size // 1024} KB)")


def bake_all_lightmaps(groups, pendant_lights, manifest):
    """
    Physically calibrated split bake:
      - Pass 1 (Indirect GI): 100% of ALL parlor lights (multi-bounce emerald-gold felt glow onto rails, walls & ceiling!)
      - Pass 2 (Direct): 100% of sconces/dusk/uplight + 58% of overhead pendant lamps (leaving 42% for live Three.js
        real-time shadow-casting overhead lights so every rolling ball & cue casts crisp contact shadows without overexposure!).
    """
    mesh_atlas_map = {}
    lightmap_urls = {}

    sizes = {
        "table": 2048,
        "arch": 2048,
        "props": 1536,
    }
    orig_energies = [lo.data.energy for lo in pendant_lights]

    for group_name, objs in groups.items():
        g_size = sizes[group_name]
        print(f"\n[Bake] Preparing disjoint UV1 atlas '{group_name}' ({len(objs)} meshes, {g_size}x{g_size})...")
        ensure_lightmap_uvs(objs, uv_name="UVMap_LM", margin=0.004 if group_name != "props" else 0.003)
        for o in objs:
            mesh_atlas_map[o.name] = group_name

        # Pass 1: Indirect GI at 100% pendant energy
        for lo, e in zip(pendant_lights, orig_energies):
            lo.data.energy = e
        print(f"  -> Pass 1/2: Cycles multi-bounce INDIRECT GI ({group_name})...")
        indirect_arr = bake_atlas_pass(objs, f"LM_{group_name}_ind", g_size, bake_direct=False, bake_indirect=True, samples=144)

        # Pass 2: Direct illumination (58% overhead pendant energy on table group so live shadows carve deep contact shade!)
        pendant_ratio = 0.56 if group_name == "table" else 0.90
        for lo, e in zip(pendant_lights, orig_energies):
            lo.data.energy = e * pendant_ratio
        print(f"  -> Pass 2/2: Cycles DIRECT parlor illumination ({group_name}, pendant={int(pendant_ratio*100)}%)...")
        direct_arr = bake_atlas_pass(objs, f"LM_{group_name}_dir", g_size, bake_direct=True, bake_indirect=False, samples=96)

        # Restore
        for lo, e in zip(pendant_lights, orig_energies):
            lo.data.energy = e

        combined = np.maximum(0.0, indirect_arr + direct_arr)
        out_path = PUBLIC / "textures" / f"lm_{group_name}.webp"
        save_lightmap_webp(combined, out_path)
        # Relative path for Vite base: './' & OWA subpath hosting!
        lightmap_urls[group_name] = f"./textures/lm_{group_name}.webp"

    manifest["lightmapScale"] = LIGHTMAP_SCALE
    manifest["lightmaps"] = lightmap_urls
    manifest["meshAtlasMap"] = mesh_atlas_map


def export_parlor_glb(out_glb_path):
    """Export parlor meshes with UV0 PBR + UV1 lightmap coords + Draco mesh compression + crisp JPEG textures."""
    out_glb_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in bpy.context.scene.objects:
        if o.type == 'MESH':
            if len(o.data.uv_layers) >= 1:
                o.data.uv_layers[0].active_render = True
            o.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=str(out_glb_path),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
        export_image_format='JPEG',
        export_image_quality=82,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
    )
    print(f"[Export] Wrote {out_glb_path} ({out_glb_path.stat().st_size / (1024*1024):.2f} MB)")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-previews", action="store_true")
    parser.add_argument("--preview-only", action="store_true")
    args = parser.parse_args(argv)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    setup_cycles_metal(samples=96, denoise=True)

    col_table = bpy.data.collections.new("HeroTable")
    col_lamp = bpy.data.collections.new("HeroLamp")
    col_arch = bpy.data.collections.new("Architecture")
    col_props = bpy.data.collections.new("Props")
    col_glass = bpy.data.collections.new("Glass")
    for c in (col_table, col_lamp, col_arch, col_props, col_glass):
        bpy.context.scene.collection.children.link(c)

    manifest = {
        "table": {
            "halfW": TABLE_HALF_W,
            "halfD": TABLE_HALF_D,
            "feltY": FELT_Z,
            "railTopY": RAIL_TOP_Z,
            "pockets": [
                {"id": pid, "pos": b2t_vec((px, py, FELT_Z)), "radius": pr}
                for pid, px, py, pr in POCKETS
            ],
            "relicTrayCenter": b2t_vec((0.0, -(RAIL_OUTER_D + 0.032), 0.816)),
        },
        "envHdr": "./hdr/env_parlor.hdr",
        "glb": "./models/parlor.glb",
    }

    print("[1/6] Building museum-grade hero billiards table & 3-shade emerald pendant lamp...")
    table_objs, lamp_objs = build_hero_billiards_table(col_table, col_lamp)

    print("[2/6] Building smoky Victorian velvet parlor architecture...")
    arch_objs, sconce_locs = build_parlor_architecture(col_arch, col_glass)

    print("[3/6] Importing & placing curated CC0 Poly Haven parlor furniture...")
    prop_objs = populate_parlor_props(col_props)

    print("[4/6] Configuring warm/cool Cycles parlor lighting rig...")
    pendant_lights, uplight_o, sconce_lights, win_o = setup_parlor_lighting(sconce_locs, manifest)

    if not args.skip_previews:
        print("[Preview] Rendering 2 Cycles beauty previews...")
        render_beauty_previews()
        if args.preview_only:
            return

    print("[5/6] Rendering 360-deg Cycles parlor HDR probe & baking 3 HDR GI lightmaps...")
    render_indoor_probe(PUBLIC / "hdr" / "env_parlor.hdr")

    # Separate lamp emissive bulbs from baked diffuse meshes
    bake_lamp_objs = [o for o in lamp_objs if "LampBulb" not in o.name and "ShadeIn" not in o.name]
    groups = {
        "table": table_objs + bake_lamp_objs,
        "arch": arch_objs,
        "props": prop_objs,
    }
    bake_all_lightmaps(groups, pendant_lights, manifest)

    print("[6/6] Optimizing textures, exporting Draco GLB & parlor_manifest.json...")
    deduplicate_and_downscale_textures()
    export_parlor_glb(PUBLIC / "models" / "parlor.glb")

    manifest_path = PUBLIC / "parlor_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2))
    print(f"[Manifest] Wrote {manifest_path}")
    print("ALL DONE!")


if __name__ == "__main__":
    main()
