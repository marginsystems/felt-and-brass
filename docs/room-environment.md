# Room reflections

The 1024 × 512 Cycles room panorama in `public/hdr/env_parlor.hdr` is the source for the global environment. It complements the [table probes](lightfield.md) on static surfaces, rough materials and the far end of the cue. The visible street still uses the original 4K Poly Haven HDR.

Three.js r186 packs 256-pixel cube faces and their roughness levels into a 768 × 1024 CubeUV atlas. The 6 MiB `public/hdr/room-pmrem.bin` contains that full texture in linear sRGB, bottom row first, four little-endian binary16 channels per texel. The loader uses bilinear filtering without additional mipmaps. This preserves the HDR highlights while avoiding a runtime convolution and the need for renderable half floats.

Regenerate after a new room capture or a Three.js PMREM layout change. Use Node 24 and the locked project dependencies on a Mergestorm Linux machine.

```sh
npm ci
npm install --no-save playwright@1.58.2
./node_modules/.bin/playwright install chromium --only-shell
node scripts/bake-room-pmrem.mjs
node --test tests/room-environment.test.ts
```

The muted browser harness loads the Cycles HDR through `HDRLoader` and convolves it with `PMREMGenerator.fromEquirectangular`. It compares the live result with the runtime loader on six sphere finishes at three camera angles, including a second WebGL2 context that hides the float color-buffer extensions. Every display pixel must match before it writes either output. The adjacent `room-pmrem.json` records dimensions, Three.js revision, native half-float readback availability and SHA-256 digests of both assets. Publish the binary and metadata together.
