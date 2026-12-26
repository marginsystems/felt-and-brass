"""Download one Poly Haven 4K Radiance panorama into a new asset directory."""

import argparse
import hashlib
import json
import re
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

AGENT = "ThreeJS-Game-Rendering/1.0 (https://github.com/marginsystems/threejs-game-rendering; sky preparation)"


def request(url):
    return urlopen(Request(url, headers={"User-Agent": AGENT}), timeout=90)


def dimensions(header):
    match = re.search(rb"(?m)^-Y\s+(\d+)\s+\+X\s+(\d+)\s*$", header)
    if not header.startswith((b"#?RADIANCE", b"#?RGBE")) or not match:
        raise ValueError("Expected standard Radiance -Y +X orientation")
    height, width = map(int, match.groups())
    if (width, height) != (4096, 2048):
        raise ValueError(f"Expected 4096 x 2048, received {width} x {height}")
    return width, height


def fetch(asset, output):
    if not re.fullmatch(r"[a-z0-9_-]+", asset):
        raise ValueError("Use a Poly Haven asset ID, e.g. urban_street_04")
    if output.exists():
        raise FileExistsError(output)
    with request("https://api.polyhaven.com/files/" + asset) as response:
        files = json.load(response)
    info = files.get("hdri", {}).get("4k", {}).get("hdr")
    if not info:
        raise ValueError("No 4K HDR variant. Choose another Poly Haven sky.")
    url = info["url"]
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname not in {
        "dl.polyhaven.org",
        "dl.polyhaven.com",
    }:
        raise ValueError("Unexpected download host")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        staging = Path(tmp) / asset
        staging.mkdir()
        path = staging / (asset + "_4k.hdr")
        md5 = hashlib.md5(usedforsecurity=False)
        sha = hashlib.sha256()
        with request(url) as response, path.open("wb") as dest:
            while chunk := response.read(1024 * 1024):
                dest.write(chunk)
                md5.update(chunk)
                sha.update(chunk)
        if path.stat().st_size != info["size"] or md5.hexdigest() != info["md5"]:
            raise ValueError("Incomplete or changed Poly Haven download")
        with path.open("rb") as source:
            width, height = dimensions(source.read(4096))
        record = {
            "asset": asset,
            "provider": "Poly Haven",
            "license": "CC0",
            "source": "https://polyhaven.com/a/" + asset,
            "url": url,
            "file": path.name,
            "width": width,
            "height": height,
            "sha256": sha.hexdigest(),
        }
        (staging / "sky.json").write_text(json.dumps(record, indent=2) + "\n")
        staging.rename(output)
    return record


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("asset")
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    print(json.dumps(fetch(args.asset, args.output), indent=2))
