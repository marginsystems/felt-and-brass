import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import type { BallState } from '../sim/billiards-sim.ts';
import { FELT_Y } from '../sim/constants.ts';

// The Cycles cameras capture the room without moving balls. Ray-test the
// nearest moving neighbour per fragment before applying the clear-coat BRDF.
const capacity = 20;
const paint = { cue: REMIX.balls.ivory, iron8: '#292527', gold: '#e2ad33', magnet: '#315785',
  glass: '#9ccedb', phantom: '#b2cdff', obsidian: '#352523', shard: '#8eeeef' };

export class BallReflections {
  private attached = new WeakSet<THREE.Material>();
  // Pack once per frame. Three can submit these contiguous uniforms
  // directly instead of flattening 60 vectors for each reflective draw.
  private positions = new Float32Array(capacity * 4);
  private pigments = new Float32Array(capacity * 3);
  private stripes = new Float32Array(capacity * 3);
  private axis = new THREE.Vector3();
  private count = { value: 0 };
  private rgb = new THREE.Color();
  private paintKeys: string[] = [];

  begin(): void { this.count.value = 0; }

  add(ball: BallState, mesh: THREE.Mesh): void {
    if (ball.kind === 'shard' || mesh.position.y + ball.radius <= FELT_Y || this.count.value === capacity) return;
    const i = this.count.value++;
    const kind = ball.kind;
    this.positions[i * 4] = ball.x;
    this.positions[i * 4 + 1] = mesh.position.y;
    this.positions[i * 4 + 2] = ball.z;
    this.positions[i * 4 + 3] = ball.radius;
    const color = kind === 'solid' || kind === 'stripe' ? REMIX.balls.colors[(ball.number - 1) % 8] : paint[kind];
    // A pot can shift all following slots. Cache the actual paint, not the id.
    if (this.paintKeys[i] !== color) {
      this.paintKeys[i] = color;
      this.rgb.set(color);
      this.rgb.toArray(this.pigments, i * 3);
    }
    if (kind === 'stripe') this.axis.set(0, 1, 0).applyQuaternion(mesh.quaternion).toArray(this.stripes, i * 3);
    else this.stripes.fill(0, i * 3, i * 3 + 3);
  }

  attach(material: THREE.Material): void {
    if (this.attached.has(material)) return;
    this.attached.add(material);
    const patch = material.onBeforeCompile.bind(material);
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + '|local-spheres';
    material.onBeforeCompile = (shader, renderer) => {
      patch(shader, renderer);
      Object.assign(shader.uniforms, {
        uSphereCount: this.count, uSpheres: { value: this.positions },
        uPaint: { value: this.pigments }, uStripe: { value: this.stripes },
      });
      shader.fragmentShader = `
        uniform int uSphereCount;
        uniform vec4 uSpheres[${capacity}];
        uniform vec3 uPaint[${capacity}], uStripe[${capacity}];
      ` + shader.fragmentShader.replace('#include <lights_fragment_end>', `
        #if defined(USE_CLEARCOAT) && defined(USE_ENVMAP)
          vec3 viewRay = normalize(geometryViewDir * mat3(viewMatrix));
          vec3 ray = reflect(-viewRay, normalize(geometryClearcoatNormal * mat3(viewMatrix)));
          float nearestHit = 1.2;
          int sphere = -1;
          float coverage = 0.0;
          float spread = max(length(dFdx(ray)), length(dFdy(ray)));
          for (int i = 0; i < ${capacity}; i++) {
            if (i >= uSphereCount) break;
            vec3 toCenter = uSpheres[i].xyz - vBounceWorld;
            float t = dot(toCenter, ray);
            float r = uSpheres[i].w;
            float d2 = dot(toCenter, toCenter);
            if (d2 < r*r*1.01 || t < 0.0 || t > nearestHit + r) continue;
            float disk = r*r - (d2 - t*t);
            if (disk <= 0.) continue;
            float hit = t - sqrt(disk);
            if (hit > 0.0001 && hit < nearestHit) {
              nearestHit = hit;
              sphere = i;
              coverage = smoothstep(0., max(1e-6, t*r*(spread + 0.018)), disk);
            }
          }
          if (sphere >= 0) {
            vec3 p = vBounceWorld + nearestHit * ray;
            vec3 n = normalize(p - uSpheres[sphere].xyz);
            vec3 cell = (p - uFieldOrigin) / uFieldSpacing;
            vec3 incident = mix(iblIrradiance, tableDiffuse(cell, n), uFieldWeights.x);
            vec3 base = mix(uPaint[sphere], vec3(.91,.85,.71),
              smoothstep(.58,.69,abs(dot(n, uStripe[sphere]))));
            vec3 reflected = base * RECIPROCAL_PI * (incident + max(n.y,0.) * vec3(1.,.83,.64));
            float gloss = 1. - smoothstep(.12,.38,material.clearcoatRoughness);
            clearcoatRadiance = mix(clearcoatRadiance, reflected, coverage * gloss);
          }
        #endif
        #include <lights_fragment_end>
      `).replace('#include <opaque_fragment>', `
        // The center of the lowest probe is above the contact. Fade the
        // remaining indirect response inside the small occluded felt gap.
        float clearance = max(0., vBounceWorld.y - ${FELT_Y});
        outgoingLight *= mix(0.18, 1.0, smoothstep(0., 0.017, clearance));
        #include <opaque_fragment>
      `);
    };
  }
}
