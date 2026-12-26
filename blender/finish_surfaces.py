# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy>=2.0", "Pillow>=10"]
# ///
"""Finish the parlor GLB after Blender export. No geometry, UV or lightmap changes."""
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

MODEL = Path(__file__).resolve().parents[1] / 'public/models/parlor.glb'
N = 1024
rng = np.random.default_rng(1898)


def noise(width, height, out_width=N):
    """Periodic filtered noise. Border pixels see the next tile during filtering."""
    values = rng.standard_normal((height, width), dtype=np.float32)
    src = Image.fromarray(np.pad(values, 2, mode='wrap'))
    tile = src.resize((out_width, N), Image.Resampling.BICUBIC, (2, 2, width + 2, height + 2))
    return np.asarray(tile)


def normals(height):
    # OpenGL tangent convention. The top scanline is +V before the glTF UV flip.
    x = np.roll(height, 1, 1) - np.roll(height, -1, 1)
    y = np.roll(height, -1, 0) - np.roll(height, 1, 0)
    normal = np.stack((x, y, np.ones_like(x)), axis=-1)
    return 0.5 + 0.5 * normal / np.linalg.norm(normal, axis=-1, keepdims=True)


def packed(roughness, metal=1):
    # A factor on the glTF material controls metalness when fixtures share a map.
    return np.stack((np.ones_like(roughness), roughness, np.full_like(roughness, metal)), axis=-1)


def wool():
    """Full bed, same weave coordinates as generate_baize_textures in build_and_bake."""
    x = np.arange(2 * N, dtype=np.float32)[None, :]
    y = np.arange(N, dtype=np.float32)[::-1, None]
    warp = 0.5 * np.sin((x + y) * 0.9775) + 0.3 * np.sin(x * 1.53 - y * 0.405) + 0.2 * np.sin(y * 2.1)
    nap = noise(96, 480, 2 * N)
    fibres = rng.standard_normal(warp.shape, dtype=np.float32)
    return normals(0.14 * warp + 0.019 * nap + 0.024 * fibres), packed(0.90 + 0.045 * warp + 0.022 * nap, 0)


def surface(kind):
    """Return a neutral sRGB finish, a +Y normal and a linear roughness multiplier."""
    cloud = noise(10, 10) * 0.45 + noise(42, 42) * 0.3 + noise(164, 164) * 0.25
    speck = rng.standard_normal((N, N), dtype=np.float32)
    if kind == 'Brushed':
        # Tarnish and parallel milling lines.
        lines = noise(10, N) * 0.6 + noise(65, N) * 0.4
        patina = np.clip(cloud - 0.20, 0, 1)
        height = 0.12 * lines + 0.05 * speck + 0.035 * cloud
        value = 0.987 - 0.12 * patina + 0.021 * lines + 0.009 * speck
        rough = 0.76 + 0.09 * lines + 0.17 * patina + 0.04 * speck
    elif kind == 'Hide':
        # Creases between the raised grains of the leather.
        creases = np.exp(-6 * noise(132, 132) ** 2)
        height = 0.13 * cloud - 0.23 * creases + 0.045 * speck
        value = 0.98 + 0.044 * cloud - 0.13 * creases + 0.017 * speck
        rough = 0.82 - 0.065 * cloud + 0.13 * creases
    else:
        # A polished resin finish, shared between glass, phenolic and ivory.
        marks = Image.new('L', (N, N))
        draw = ImageDraw.Draw(marks)
        for _ in range(380):
            x, y = rng.integers(104, N - 104, 2)
            angle = rng.integers(0, 360)
            draw.arc((x - 100, y - 100, x + 100, y + 100), angle, angle + rng.integers(3, 20), 255)
        scuffs = np.asarray(marks, dtype=np.float32) / 255
        height = 0.035 * noise(96, 96) + 0.016 * speck - 0.06 * scuffs
        value = 0.99 + 0.009 * cloud + 0.005 * speck - 0.035 * scuffs
        rough = 0.70 + 0.115 * cloud + 0.035 * speck + 0.25 * scuffs
    return np.repeat(value[..., None], 3, axis=2), normals(height), packed(rough)


def jpeg(data):
    stream = io.BytesIO()
    rgb = np.rint(np.clip(data, 0, 1) * 255).astype(np.uint8)
    Image.fromarray(rgb).save(stream, format='JPEG', quality=95, subsampling=0, optimize=True)
    return stream.getvalue()


def chunk(kind, data, pad=b'\x00'):
    data += pad * (-len(data) % 4)
    return struct.pack('<I4s', len(data), kind) + data


def finish():
    data = MODEL.read_bytes()
    size, = struct.unpack_from('<I', data, 12)
    gltf = json.loads(data[20:20 + size])
    binary = data[28 + size:]
    views = gltf['bufferViews']
    parts = [binary[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']] for v in views]
    materials = {m['name']: m for m in gltf['materials']}

    def texture(name, pixels):
        for idx, tex in enumerate(gltf['textures']):
            img = gltf['images'][tex['source']]
            if img['name'] == name:
                parts[img['bufferView']] = jpeg(pixels)
                img['mimeType'] = 'image/jpeg'
                return idx
        idx = len(gltf['textures'])
        gltf['textures'].append({'sampler': 0, 'source': len(gltf['images'])})
        gltf['images'].append({'bufferView': len(views), 'mimeType': 'image/jpeg', 'name': name})
        views.append({'buffer': 0})
        parts.append(jpeg(pixels))
        return idx

    normal, arm = wool()
    felt = materials['Hero_EmeraldBaize']
    felt['normalTexture']['index'] = texture('baize_normal', normal)
    felt['pbrMetallicRoughness']['metallicRoughnessTexture']['index'] = texture('baize_arm', arm)
    for kind, names, strength in [
        ('Brushed', ('BrushedBrass', 'AgedBrass', 'DiamondSight'), 0.45),
        ('Hide', ('PocketLeather',), 0.55),
        ('Polish', ('EmeraldLampGlass', 'LampInnerGlow', 'LampBulbEmissive'), 0.22),
    ]:
        base, normal, arm = [texture(f'{kind}_{key}', pix) for key, pix in zip(('albedo', 'nor', 'arm'), surface(kind))]
        for name in names:
            mat = materials['Hero_' + name]
            pbr = mat['pbrMetallicRoughness']
            pbr['baseColorTexture'] = {'index': base}
            pbr['metallicRoughnessTexture'] = {'index': arm}
            mat['normalTexture'] = {'index': normal, 'scale': strength}

    # Preserve every other byte of mesh and image data, including the Draco streams.
    binary = bytearray()
    for part, view in zip(parts, views, strict=True):
        binary.extend(b'\x00' * (-len(binary) % 4))
        view.update(byteOffset=len(binary), byteLength=len(part))
        binary.extend(part)
    gltf['buffers'][0]['byteLength'] = len(binary)
    doc = json.dumps(gltf, separators=(',', ':')).encode()
    chunks = chunk(b'JSON', doc, b' ') + chunk(b'BIN\x00', bytes(binary))
    MODEL.write_bytes(struct.pack('<4sII', b'glTF', 2, len(chunks) + 12) + chunks)


if __name__ == '__main__':
    finish()
