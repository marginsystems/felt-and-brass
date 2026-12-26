"""Bake the *shipped* parlor, preserving all glTF TEXCOORD_1 charts.

Run from the repository root in Blender 4.4.3 on Linux with oidnDenoise
and system libwebp. See docs/static-lightmaps.md for the decoding contract.
"""
import ctypes as C
from ctypes.util import find_library
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

import bpy
import numpy as np

HERE = Path(__file__).resolve()
sys.path.insert(0, str(HERE.parent))
import bake_lightfield as field
from bake_lightfield import parlor

CACHE = parlor.PREVIEW_DIR / 'static'
MANIFEST = field.PUBLIC / 'parlor_manifest.json'
REPORT = parlor.ROOT / 'docs' / 'static-lightmaps.json'
SIZE = {'arch': 2048, 'table': 2048, 'props': 1536}
SAMPLES = {'INDIRECT': 144, 'DIRECT': 96}
# Reserve part of the overhead key for the live lights and moving shadows.
PENDANT_DIRECT = {'table': 0.56, 'arch': 0.90, 'props': 0.90}
PADDING = 12


def denoise(image):
    """Use OIDN's HDR lightmap network on linear RGB before scaling or encoding."""
    h, w, _ = image.shape
    with tempfile.TemporaryDirectory() as work:
        src, dst = Path(work) / 'capture.pfm', Path(work) / 'clean.pfm'
        # PFM and Blender float buffers both start at the bottom left.
        with src.open('wb') as file:
            file.write(f'PF\n{w} {h}\n-1.0\n'.encode())
            image.astype('<f4', copy=False).tofile(file)
        subprocess.run(['oidnDenoise', '-d', 'cpu', '-f', 'RTLightmap', '-q', 'high',
                        '--hdr', str(src), '-o', str(dst)], check=True, stdout=subprocess.DEVNULL)
        with dst.open('rb') as file:
            if (file.readline().strip() != b'PF' or list(map(int, file.readline().split())) != [w, h]
                    or float(file.readline()) != -1):
                raise ValueError('Unexpected PFM image layout')
            return np.fromfile(file, '<f4').reshape(image.shape).clip(min=0)


def denoise_rt(image):
    """Use Blender's bundled OIDN HDR filter when explicitly selected."""
    libraries = Path(bpy.app.binary_path).resolve().parent / 'lib'
    paths = sorted(libraries.glob('libOpenImageDenoise.so*'))
    oidn = C.CDLL(str(paths[0]) if paths else 'libOpenImageDenoise.so.2')
    ptr, string, size = C.c_void_p, C.c_char_p, C.c_size_t

    def bind(name, result, *args):
        fn = getattr(oidn, 'oidn' + name)
        fn.argtypes, fn.restype = args, result
        return fn

    new_device = bind('NewDevice', ptr, C.c_int)
    commit_device = bind('CommitDevice', None, ptr)
    error = bind('GetDeviceError', C.c_int, ptr, C.POINTER(string))
    new_filter = bind('NewFilter', ptr, ptr, string)
    set_bool = bind('SetFilterBool', None, ptr, string, C.c_bool)
    set_image = bind('SetSharedFilterImage', None, ptr, string, ptr, C.c_int, size, size, size, size, size)
    commit = bind('CommitFilter', None, ptr)
    execute = bind('ExecuteFilter', None, ptr)
    release = bind('ReleaseFilter', None, ptr)
    free = bind('ReleaseDevice', None, ptr)
    dev = new_device(1)  # OIDN_DEVICE_TYPE_CPU can share NumPy host memory.
    filt = None

    def check():
        message = string()
        if error(dev, C.byref(message)):
            raise RuntimeError(f'Open Image Denoise failed: {message.value!r}')

    try:
        check()
        commit_device(dev)
        check()
        filt = new_filter(dev, b'RT')
        check()
        set_bool(filt, b'hdr', True)
        pixels = np.ascontiguousarray(image, dtype='f')
        output = np.empty_like(pixels)
        h, w, _ = pixels.shape
        for name, buffer in [(b'color', pixels), (b'output', output)]:
            set_image(filt, name, buffer.ctypes.data, 3, w, h, 0, 0, 0)  # FLOAT3
        commit(filt)
        check()
        execute(filt)
        check()
        return output.clip(min=0)
    finally:
        if filt:
            release(filt)
        if dev:
            free(dev)


def webp():
    library = C.CDLL(os.getenv('LIBWEBP') or find_library('webp') or 'libwebp.so.7')
    library.WebPEncodeLosslessRGB.restype = C.c_size_t
    library.WebPEncodeLosslessRGB.argtypes = [
        C.c_void_p, C.c_int, C.c_int, C.c_int, C.POINTER(C.c_void_p)]
    library.WebPDecodeRGB.restype = C.c_void_p
    library.WebPDecodeRGB.argtypes = [
        C.c_char_p, C.c_size_t, C.POINTER(C.c_int), C.POINTER(C.c_int)]
    library.WebPFree.restype = None
    library.WebPFree.argtypes = [C.c_void_p]
    return library


def decode(data):
    lib = webp()
    w, h = C.c_int(), C.c_int()
    raw = lib.WebPDecodeRGB(data, len(data), C.byref(w), C.byref(h))
    if not raw:
        raise ValueError('Bad WebP data')
    try:
        return np.frombuffer(C.string_at(raw, w.value * h.value * 3), 'uint8').reshape(h.value, w.value, 3)
    finally:
        lib.WebPFree(raw)


def encode(linear, scale):
    # Blender stores rows from the bottom. glTF UVs and Three.js flipY=false
    # need the opposite order. Quantize *after* applying the sRGB transfer.
    x = np.clip(linear[::-1] / scale, 0, 1)
    srgb = np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)
    pixels = np.ascontiguousarray(np.rint(srgb * 255), dtype='uint8')
    height, width, _ = pixels.shape
    lib, buf = webp(), C.c_void_p()
    count = lib.WebPEncodeLosslessRGB(pixels.ctypes.data, width, height, width * 3, C.byref(buf))
    if not count:
        raise RuntimeError('WebP encoding failed')
    try:
        data = C.string_at(buf, count)
    finally:
        lib.WebPFree(buf)
    if not np.array_equal(decode(data), pixels):
        raise ValueError('Lossless WebP did not round-trip')
    return data


def select_receivers(scene, manifest, group):
    # Preserve the model's original UV islands including Draco quantization.
    # A single joined receiver avoids rebuilding the Cycles BVH per mesh.
    copies, originals = [], []
    bpy.ops.object.select_all(action='DESELECT')
    for name, atlas in manifest['meshAtlasMap'].items():
        if atlas != group:
            continue
        original = scene.objects[name]
        if original.type != 'MESH' or len(original.data.uv_layers) < 2:
            raise ValueError(f'Missing UV1 for {name}')
        duplicate = original.copy()
        duplicate.data = original.data.copy()
        scene.collection.objects.link(duplicate)
        duplicate.select_set(True)
        copies.append(duplicate)
        originals.append(original)
        original.hide_render = True
    bpy.context.view_layer.objects.active = copies[0]
    if 'FINISHED' not in bpy.ops.object.join():
        raise RuntimeError('Could not assemble receiver')
    receiver = bpy.context.view_layer.objects.active
    layers = receiver.data.uv_layers
    layers.active = layers[1]
    layers[0].active_render = True
    uv = np.empty(len(receiver.data.loops) * 2, dtype='f')
    layers[1].data.foreach_get('uv', uv)
    if not np.isfinite(uv).all() or uv.min() < -0.001 or uv.max() > 1.001:
        raise ValueError(f'Invalid atlas UVs for {group}')
    return receiver, originals


def capture(scene, receiver, lamps, name, size):
    image = bpy.data.images.new('Irradiance', width=size, height=size, alpha=False, float_buffer=True)
    image.colorspace_settings.name = 'Linear Rec.709'
    targets = []
    for mat in set(receiver.data.materials):
        if not mat or not mat.use_nodes:
            raise ValueError('Expected node-based glTF material')
        tree = mat.node_tree
        target = tree.nodes.new('ShaderNodeTexImage')
        target.image = image
        tree.nodes.active = target
        targets.append((tree, target))

    strength = [lamp.data.energy for lamp in lamps]
    data = np.empty(size * size * 4, 'f')
    combined = np.zeros((size, size, 3), 'f')
    try:
        for kind, samples in SAMPLES.items():
            ratio = 1 if kind == 'INDIRECT' else PENDANT_DIRECT[name]
            for lamp, power in zip(lamps, strength):
                lamp.data.energy = power * ratio
            scene.cycles.samples = samples
            start = time.monotonic()
            print(name, kind, size, 'pixels square, samples', samples, 'pendants', ratio, flush=True)
            result = bpy.ops.object.bake(
                type='DIFFUSE', pass_filter={kind}, uv_layer=receiver.data.uv_layers[1].name,
                margin=PADDING, margin_type='EXTEND', use_clear=True)
            if 'FINISHED' not in result:
                raise RuntimeError(f'Failed {kind} bake of {name}')
            image.pixels.foreach_get(data)
            rgb = data.reshape(size, size, 4)[..., :3]
            if not np.isfinite(rgb).all() or rgb.max() <= 0:
                raise ValueError(f'Empty or invalid {kind} bake of {name}')
            print(name, kind, 'seconds', round(time.monotonic() - start, 2),
                  'mean/peak', rgb.mean(), rgb.max(), flush=True)
            combined += rgb
    finally:
        for lamp, power in zip(lamps, strength):
            lamp.data.energy = power
        for tree, node in targets:
            tree.nodes.remove(node)
        bpy.data.images.remove(image)
    return combined.clip(min=0)


def bake(scene, lamps, manifest, name, filter_image):
    size = SIZE[name]
    receiver, originals = select_receivers(scene, manifest, name)
    print('Receiver', name, len(originals), 'meshes, UV1', receiver.data.uv_layers[1].name, flush=True)
    try:
        raw = capture(scene, receiver, lamps, name, size)
    finally:
        mesh = receiver.data
        bpy.data.objects.remove(receiver, do_unlink=True)
        bpy.data.meshes.remove(mesh, do_unlink=True)
        for obj in originals:
            obj.hide_render = False

    # Retain unclipped linear masters separately from the runtime textures.
    np.save(CACHE / (name + '-raw.npy'), raw)
    linear = filter_image(raw)
    if not np.isfinite(linear).all() or linear.max() <= 0:
        raise ValueError('Invalid denoised lightmap')
    np.savez_compressed(CACHE / (name + '.npz'), linear=linear)
    return linear


def main():
    manifest = json.loads(MANIFEST.read_text())
    scene, lamps = field.load_room()
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.012
    scene.cycles.adaptive_min_samples = 24
    # Use the dedicated HDR lightmap denoiser after combining the two passes.
    scene.cycles.use_denoising = False
    scene.render.bake.use_pass_color = False
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.target = 'IMAGE_TEXTURES'
    CACHE.mkdir(parents=True, exist_ok=True)
    filter_image = denoise_rt if os.getenv('PARLOR_FILTER') == 'RT' else denoise

    inputs = [HERE, field.HERE, Path(parlor.__file__), field.MODEL, field.SKY, MANIFEST]
    report = {
        'engine': 'Cycles', 'blender': bpy.app.version_string,
        'maxBounces': scene.cycles.max_bounces, 'diffuseBounces': scene.cycles.diffuse_bounces,
        'samples': SAMPLES, 'adaptiveThreshold': scene.cycles.adaptive_threshold,
        'adaptiveMinSamples': scene.cycles.adaptive_min_samples,
        'uvSet': 1, 'padding': PADDING, 'denoiser': 'Open Image Denoise ' +
        ('RT' if filter_image is denoise_rt else 'RTLightmap'),
        'format': 'sRGB lossless WebP', 'scale': manifest['lightmapScale'],
        'atlases': {},
        'sha256': {str(path.relative_to(parlor.ROOT)): field.sha(path) for path in inputs},
    }

    # Fail early on missing libraries rather than after a long Cycles job.
    sample = np.full((64, 64, 3), 0.32, dtype='f')
    encode(filter_image(sample), report['scale'])
    print('Denoiser and encoder ready', flush=True)
    for name, size in SIZE.items():
        linear = bake(scene, lamps, manifest, name, filter_image)
        output = field.PUBLIC / manifest['lightmaps'][name]
        output.write_bytes(encode(linear, report['scale']))
        report['sha256'][str(output.relative_to(parlor.ROOT))] = field.sha(output)
        report['atlases'][name] = {
            'size': size,
            'meshes': list(manifest['meshAtlasMap'].values()).count(name),
            'directPendantFraction': PENDANT_DIRECT[name],
            'indirectPendantFraction': 1,
            'aboveEncodingRange': round(float(np.mean(linear > report['scale'])), 6),
        }
        print(name, 'linear 50/95/99/99.9/100', np.percentile(linear, [50, 95, 99, 99.9, 100]),
              'range overflow', report['atlases'][name]['aboveEncodingRange'], flush=True)
        REPORT.write_text(json.dumps(report, indent=2) + '\n')
    print('Saved static atlases', flush=True)


if __name__ == '__main__':
    main()
