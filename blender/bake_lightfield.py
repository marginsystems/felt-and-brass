"""Capture the shipped GLB with the parlor's original Blender Cycles lighting.

See docs/lightfield.md. Layout adapted from Margin Systems' threejs-game-rendering
6b16ab34074e8734af07e922902036e57d7391d7 blender/probes.py (MIT).
"""
import hashlib
import json
import math
import sys
import tempfile
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parent))
import build_and_bake as parlor

PUBLIC = parlor.PUBLIC
MODEL = PUBLIC / 'models/parlor.glb'
SKY = PUBLIC / 'skies/parlor/cobblestone_street_night_4k.hdr'
OUT = PUBLIC / 'lightfield'
ENV = PUBLIC / 'hdr/env_parlor.hdr'
GRID = {
    'origin': [-1.26, 0.824, -0.63],
    'spacing': [0.063, 0.03, 0.063],
    'counts': [41, 7, 21],
}
REFLECTIONS = {
    'origin': [-1.2, 0.848575, -0.56],
    'spacing': [0.60, 0.56],
    'counts': [5, 3],
    'camera': [1024, 512],
    'tile': 512,
    'columns': 4,
}
DIFFUSE_SAMPLES = 144
REFLECTION_SAMPLES = 64
TINT = (0.1, 0.18, 0.39)
LUMA = np.array([0.2126, 0.7152, 0.0722])
AXES = [(1, 0, 0), (-1, 0, 0), (0, 0, 1), (0, 0, -1), (0, -1, 0), (0, 1, 0)]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_room():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 4
    scene.cycles.sample_clamp_indirect = 7
    scene.render.resolution_percentage = 100
    scene.cycles.use_denoising = False  # Adjacent UV tiles are unrelated receivers.
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.seed = 540
    bpy.ops.import_scene.gltf(filepath=str(MODEL))
    names = {o.name for o in scene.objects if o.type == 'MESH' and len(o.data.polygons)}
    for name in ('Hero_TableFelt', 'Hero_LampBulb_0', 'WindowGlass_North'):
        if name not in names:
            raise ValueError(f'No mesh for {name}. Ensure Blender has glTF Draco support.')
    print('Loaded', len(names), 'meshes')
    scene.objects['WindowGlass_North'].visible_shadow = False
    # Match the cloth grade in REMIX.look. Directly importing the neutral
    # stock base makes the underside of a rolling ball reflect white wool.
    nodes = bpy.data.materials['Hero_EmeraldBaize'].node_tree
    felt = next(n for n in nodes.nodes if n.type == 'BSDF_PRINCIPLED')
    grade = nodes.nodes.new('ShaderNodeMixRGB')
    grade.blend_type = 'MULTIPLY'
    grade.inputs[0].default_value = 1
    grade.inputs[2].default_value = (0.15, 0.56, 0.28, 1)
    nodes.links.new(felt.inputs['Base Color'].links[0].from_socket, grade.inputs[1])
    nodes.links.new(grade.outputs[0], felt.inputs['Base Color'])
    for key in ('Sheen Weight', 'Coat Weight'):
        for link in list(felt.inputs[key].links):
            nodes.links.remove(link)
        felt.inputs[key].default_value = 0
    sconces = [(name, sign * (parlor.ROOM_W / 2 - 0.09), z, 2.10)
               for name, sign, z in [('WL', -1, -1.6), ('WR', -1, 1.6),
                                     ('EL', 1, -1.6), ('ER', 1, 1.6)]]
    pendants, _, _, _ = parlor.setup_parlor_lighting(sconces, {})
    return scene, pendants


def capture_diffuse(scene, pendants):
    nx, ny, nz = GRID['counts']
    origin = GRID['origin']
    step = GRID['spacing']
    count = nx * ny * nz
    cols = 256
    rows = math.ceil(count * 6 / cols)
    vertices, faces, uv = [], [], []
    corners = ((0, 0), (1, 0), (1, 1), (0, 1))
    offsets = []
    for axis in AXES:
        normal = Vector(axis)
        a = normal.orthogonal().normalized()
        b = normal.cross(a)
        offsets.append([(normal + a * (2 * u - 1) + b * (2 * v - 1)) * 0.001
                        for u, v in corners])
    for z in range(nz):
        for y in range(ny):
            for x in range(nx):
                center = Vector((origin[0] + x * step[0], -origin[2] - z * step[2],
                                 origin[1] + y * step[1]))
                for quad in offsets:
                    row, col = divmod(len(faces), cols)
                    first = len(vertices)
                    vertices.extend(center + v for v in quad)
                    faces.append(tuple(range(first, first + 4)))
                    uv.extend(((col + u) / cols, (row + v) / rows) for u, v in corners)
    mesh = bpy.data.meshes.new('Probe receivers')
    mesh.from_pydata(vertices, [], faces)
    layer = mesh.uv_layers.new()
    layer.data.foreach_set('uv', np.asarray(uv, 'f').ravel())
    ob = bpy.data.objects.new('Table probes', mesh)
    scene.collection.objects.link(ob)
    for channel in ('diffuse', 'glossy', 'transmission', 'shadow', 'volume_scatter'):
        setattr(ob, 'visible_' + channel, False)
    mat = bpy.data.materials.new('Probe white')
    mat.use_nodes = True
    mesh.materials.append(mat)
    tree = mat.node_tree
    bsdf = tree.nodes.new('ShaderNodeBsdfDiffuse')
    bsdf.inputs['Color'].default_value = (1, 1, 1, 1)
    tree.links.new(bsdf.outputs[0], tree.nodes['Material Output'].inputs['Surface'])
    image = bpy.data.images.new('Probe faces', width=cols * 2, height=rows * 2,
                                float_buffer=True, alpha=True)
    target = tree.nodes.new('ShaderNodeTexImage')
    target.image = image
    tree.nodes.active = target
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    scene.render.bake.margin = 0
    scene.render.bake.use_clear = True
    scene.cycles.samples = DIFFUSE_SAMPLES

    def capture(kind):
        print('Diffuse', kind, count, 'probes at', scene.cycles.samples, 'samples', flush=True)
        if 'FINISHED' not in bpy.ops.object.bake(type='DIFFUSE', pass_filter={kind}, margin=0):
            raise RuntimeError('Probe bake failed')
        rgba = np.empty(cols * rows * 16, 'f')
        image.pixels.foreach_get(rgba)
        values = rgba.reshape(rows, 2, cols, 2, 4).mean(axis=(1, 3)).reshape(-1, 4)
        rgb = values[:len(faces), :3].reshape(-1, 6, 3)
        if not np.isfinite(rgb).all() or rgb.max() <= 0:
            raise ValueError('Empty or nonfinite capture')
        print('Center', kind, rgb[len(rgb) // 2].round(4), flush=True)
        return rgb

    # Live key, highlights and shadows supply the spotlights' direct term.
    # Retain their reflected light, and the whole remaining room rig.
    indirect = capture('INDIRECT')
    for pendant in pendants:
        pendant.hide_render = True
    rgb = np.maximum(indirect + capture('DIRECT'), 0)
    for pendant in pendants:
        pendant.hide_render = False
    bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    bpy.data.materials.remove(mat)
    bpy.data.images.remove(image)
    if (rgb.max(axis=(1, 2)) <= 0).any():
        raise ValueError('Completely black probe, check for occluded receivers')
    return rgb


def pack_diffuse(rgb):
    # Signed linear half floats avoid clipping bright sources or opposing hues.
    # Preserve all six lobes to distinguish emerald and warm opposing hues.
    delta = rgb[:, ::2] - rgb[:, 1::2]
    direction = delta @ LUMA
    strength = np.linalg.norm(direction, axis=1, keepdims=True)
    unit = direction / np.maximum(strength, 1e-7)
    ambient = np.minimum(rgb[:, ::2], rgb[:, 1::2]).mean(axis=1)
    color = (delta * unit[:, :, None]).sum(axis=1)
    packed = np.zeros((8, len(rgb), 4), dtype='<f2')
    packed[0] = np.c_[unit, strength]
    packed[1] = np.c_[color, ambient @ LUMA]
    packed[2:, :, :3] = rgb.transpose(1, 0, 2)
    if not np.isfinite(packed).all():
        raise ValueError('Diffuse half-float overflow')
    print('Probe strength min/median/max', np.percentile(strength, [0, 50, 100]), flush=True)
    return packed


def setup_camera(scene):
    # The closed brass lips obscure the bulbs. Match the translucent diffuser
    # drawn under each rim in the game. Camera visibility only, no GI change.
    for x in parlor.LAMP_XS:
        bpy.ops.mesh.primitive_circle_add(vertices=64, radius=0.192, fill_type='NGON',
                                         location=(x, 0, 1.855))
        disc = bpy.context.object
        for channel in ('diffuse', 'glossy', 'transmission', 'shadow', 'volume_scatter'):
            setattr(disc, 'visible_' + channel, False)
        mat = bpy.data.materials.new('Milk glass')
        mat.use_nodes = True
        mat.cycles.emission_sampling = 'NONE'
        disc.data.materials.append(mat)
        tree = mat.node_tree
        co = tree.nodes.new('ShaderNodeTexCoord')
        distance = tree.nodes.new('ShaderNodeVectorMath')
        distance.operation = 'LENGTH'
        tree.links.new(co.outputs['Object'], distance.inputs[0])
        ramp = tree.nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.interpolation = 'EASE'
        ramp.color_ramp.elements[0].color = (3.4 / 4, 2.5 / 4, 1.35 / 4, 1)
        ramp.color_ramp.elements[1].position = 0.19
        ramp.color_ramp.elements[1].color = (2.05 / 4, 1.58 / 4, 0.92 / 4, 1)
        tree.links.new(distance.outputs['Value'], ramp.inputs['Fac'])
        emit = tree.nodes.new('ShaderNodeEmission')
        emit.inputs['Strength'].default_value = 4.0
        tree.links.new(ramp.outputs['Color'], emit.inputs['Color'])
        tree.links.new(emit.outputs[0], tree.nodes['Material Output'].inputs['Surface'])
    # Preserve the dusk pane and area portal for diffuse transport to match
    # static atlases. Expose the game's sky to the reflected camera. With
    # no world rotation, +Blender Y (north) maps to U=.25.
    scene.objects['WindowGlass_North'].visible_camera = False
    tree = scene.world.node_tree
    bg = next(n for n in tree.nodes if n.type == 'BACKGROUND')
    env = tree.nodes.new('ShaderNodeTexEnvironment')
    env.image = bpy.data.images.load(str(SKY))
    if list(env.image.size) != [4096, 2048]:
        raise ValueError('Expected a 4K panorama')
    grade = tree.nodes.new('ShaderNodeVectorMath')
    grade.operation = 'MULTIPLY'
    grade.inputs[1].default_value = TINT
    tree.links.new(env.outputs['Color'], grade.inputs[0])
    divisor = tree.nodes.new('ShaderNodeVectorMath')
    divisor.operation = 'MULTIPLY_ADD'
    divisor.inputs[1].default_value = (0.55,) * 3
    divisor.inputs[2].default_value = (1,) * 3
    tree.links.new(grade.outputs[0], divisor.inputs[0])
    rolloff = tree.nodes.new('ShaderNodeVectorMath')
    rolloff.operation = 'DIVIDE'
    tree.links.new(grade.outputs[0], rolloff.inputs[0])
    tree.links.new(divisor.outputs[0], rolloff.inputs[1])
    sky_bg = tree.nodes.new('ShaderNodeBackground')
    tree.links.new(rolloff.outputs[0], sky_bg.inputs['Color'])
    mix = tree.nodes.new('ShaderNodeMixShader')
    paths = tree.nodes.new('ShaderNodeLightPath')
    tree.links.new(paths.outputs['Is Camera Ray'], mix.inputs[0])
    tree.links.new(bg.outputs[0], mix.inputs[1])
    tree.links.new(sky_bg.outputs[0], mix.inputs[2])
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_WORLD')
    tree.links.new(mix.outputs[0], output.inputs['Surface'])
    scene.cycles.samples = REFLECTION_SAMPLES
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.012
    scene.render.use_persistent_data = True
    scene.render.resolution_x, scene.render.resolution_y = REFLECTIONS['camera']
    scene.render.image_settings.file_format = 'OPEN_EXR'
    scene.render.image_settings.color_depth = '32'
    data = bpy.data.cameras.new('Reflection lens')
    data.type = 'PANO'
    data.panorama_type = 'EQUIRECTANGULAR'
    data.clip_start = 0.001
    camera = bpy.data.objects.new('Reflection probe', data)
    camera.rotation_euler = (math.pi, 0, 0)  # image center points up at the lamps
    scene.collection.objects.link(camera)
    scene.camera = camera
    return camera


def render_probe(scene, camera, x, z, work):
    w, h = REFLECTIONS['camera']
    ox, y, oz = REFLECTIONS['origin']
    dx, dz = REFLECTIONS['spacing']
    camera.location = (ox + x * dx, -oz - z * dz, y)
    scene.render.filepath = str(work / 'probe.exr')
    if 'FINISHED' not in bpy.ops.render.render(write_still=True):
        raise RuntimeError('Panorama failed')
    image = bpy.data.images.load(scene.render.filepath)
    rgba = np.empty(w * h * 4, 'f')
    image.pixels.foreach_get(rgba)
    bpy.data.images.remove(image)
    rgb = np.maximum(rgba.reshape(h, w, 4)[:, :, :3], 0)
    if not np.isfinite(rgb).all() or rgb.max() <= 0:
        raise ValueError('Empty or nonfinite reflection')
    # Check the reprojection at each known fixture center. A sign error in
    # either panorama axis can look plausible until a ball rolls towards it.
    for lamp in parlor.LAMP_XS:
        ray = np.array([lamp - camera.location.x, 1.855 - y, camera.location.y])
        sample = panorama(rgb, ray / np.linalg.norm(ray))
        if sample[0] < 2.0:
            raise ValueError(f'Lamp at {lamp} missing from ({x}, {z}), sampled {sample}')
    print('Reflection', x, z, 'median/95th/max', np.percentile(rgb, [50, 95, 100]), flush=True)
    return rgb


def room_environment(scene, camera):
    # Align Three's equirect center to +X, north at U=.25. This is the
    # room-wide fallback used outside the bed and for high roughness.
    camera.location = (0, 0, parlor.FELT_Z + 0.24)
    camera.rotation_euler = (math.pi / 2, 0, -math.pi / 2)
    scene.cycles.samples = 96
    scene.render.filepath = str(ENV)
    scene.render.image_settings.file_format = 'HDR'
    if 'FINISHED' not in bpy.ops.render.render(write_still=True):
        raise RuntimeError('Room HDR failed')


def octahedron(size):
    # World Y up. Fold onto the lower hemisphere along the diamond edge.
    uv = (np.arange(size, dtype='f') + 0.5) * (2.0 / size) - 1
    x, z = np.meshgrid(uv, uv)
    y = 1 - np.abs(x) - np.abs(z)
    x, z = (x + np.sign(x) * np.minimum(y, 0),
            z + np.sign(z) * np.minimum(y, 0))
    v = np.stack([x, y, z], axis=-1)
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def panorama(rgb, directions):
    x, y, z = np.moveaxis(directions, -1, 0)
    h, w, _ = rgb.shape
    u = (0.5 + np.arctan2(x, y) / math.tau) * w - 0.5
    v = (0.5 + np.arcsin(z.clip(-1, 1)) / math.pi) * h - 0.5
    v = v.clip(0, h - 1)
    i, j = np.floor(u).astype('i'), np.floor(v).astype('i')
    fx = (u - i)[..., None].astype('f')
    fy = (v - j)[..., None].astype('f')
    k, l = (i + 1) % w, np.minimum(j + 1, h - 1)
    a = rgb[j, i] * (1 - fx) + rgb[j, k] * fx
    b = rgb[l, i] * (1 - fx) + rgb[l, k] * fx
    return a * (1 - fy) + b * fy


def filter_roughness(rgb, size):
    # Importance sample GGX half-vectors with a deterministic spherical spiral.
    # V=N gives azimuthally symmetric reflected radiance at each texel.
    n = octahedron(size)
    if size == REFLECTIONS['tile']:
        return panorama(rgb, n)
    u = np.stack([n[..., 2], np.zeros_like(n[..., 0]), -n[..., 0]], axis=-1)
    u /= np.linalg.norm(u, axis=-1, keepdims=True)
    v = np.cross(n, u)
    alpha = 1.25 / size
    taps = min(1024, 8192 // size)
    weight = 0
    out = np.zeros_like(n)
    for i in range(taps):
        r = (i + 0.5) / taps
        theta = i * 2.399963229728653
        cos_l = 2 * (1 - r) / (1 + (alpha * alpha - 1) * r) - 1
        if cos_l <= 0:
            break
        sin_l = math.sqrt(max(0, 1 - cos_l * cos_l))
        tangent = math.cos(theta) * u + math.sin(theta) * v
        out += cos_l * panorama(rgb, n * cos_l + tangent * sin_l)
        weight += cos_l
    return out / weight


def rgb9e5(rgb):
    # WebGL2 RGB9_E5 packs three unsigned mantissas and one shared exponent.
    if not np.isfinite(rgb).all() or rgb.min() < 0 or rgb.max() > 65408:
        raise ValueError('Invalid radiance for RGB9_E5')
    peak = np.maximum(rgb.max(axis=-1), 2.0 ** -16)
    exponent = np.maximum(np.floor(np.log2(peak)).astype('i') + 16, 0)
    exponent += np.rint(np.ldexp(peak, 24 - exponent)) >= 512
    mant = np.rint(np.ldexp(rgb, 24 - exponent[..., None])).astype('<u4')
    if mant.max() > 511:
        raise ValueError('Reflection mantissa overflow')
    r, g, b = np.moveaxis(mant, -1, 0)
    return r | (g << 9) | (b << 18) | (exponent.astype('<u4') << 27)


def pack_reflections(panos):
    columns = REFLECTIONS['columns']
    with (OUT / 'reflections.bin').open('wb') as f:
        size = REFLECTIONS['tile']
        while size >= 4:
            atlas = np.zeros((size * columns, size * columns), dtype='<u4')
            for index, image in enumerate(panos):
                y, x = divmod(index, columns)
                atlas[y*size:(y+1)*size, x*size:(x+1)*size] = rgb9e5(filter_roughness(image, size))
            atlas.tofile(f)
            size //= 2
    print('Packed RGB9_E5 mips', flush=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    scene, pendants = load_room()
    diffuse = capture_diffuse(scene, pendants)
    pack_diffuse(diffuse).tofile(OUT / 'diffuse.bin')
    camera = setup_camera(scene)
    with tempfile.TemporaryDirectory() as work:
        nx, nz = REFLECTIONS['counts']
        panos = [render_probe(scene, camera, x, z, Path(work))
                 for z in range(nz) for x in range(nx)]
        pack_reflections(panos)
        room_environment(scene, camera)
    inputs = [HERE, Path(parlor.__file__), MODEL, SKY]
    metadata = {
        'blender': bpy.app.version_string,
        'engine': 'Cycles',
        'maxBounces': scene.cycles.max_bounces,
        'diffuseBounces': scene.cycles.diffuse_bounces,
        'diffuse': dict(GRID, samples=DIFFUSE_SAMPLES, format='RGBA16F',
                        faces=['+X', '-X', '+Y', '-Y', '+Z', '-Z']),
        'reflections': dict(REFLECTIONS, samples=REFLECTION_SAMPLES,
                            format='RGB9_E5', skyTint=TINT, skyYaw=0),
        'sha256': {str(p.relative_to(parlor.ROOT)): sha(p) for p in inputs +
                   [OUT / 'diffuse.bin', OUT / 'reflections.bin', ENV]},
    }
    (OUT / 'manifest.json').write_text(json.dumps(metadata, indent=2) + '\n')
    print('Saved lightfield.', flush=True)


if __name__ == '__main__':
    main()
