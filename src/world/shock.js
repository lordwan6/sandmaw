// Şok dalgası: çakılan devin kumda halka halka yürüttüğü kabartı.
// Yükseklik, eğim ve "etkinlik" aynı GLSL ile hem köşede hem pikselde hesaplanır; CPU yalnız
// altı yuvalık sabit havuzu ilerletir. Öndeki ince toz eteği burada, taneler dust.js'te çizilir.
import * as THREE from 'three';
import { arenaUniform, atmosphereGLSL, SUN_COLOR, SUN_INTENSITY } from './atmosphere.js';
import { heightGLSL } from './bake.js';
import { len2 } from './num.js';

export const SHOCK_MAX = 6;
export const SHOCK_SPEED = 150; // m/s — main.js'teki kamera sarsıntısıyla aynı
const SETTLE = 3.2; // s, halka geçtikten sonra kayma yüzlerinin akmayı sürdürdüğü süre

export function createShock() {
  const A = Array.from({ length: SHOCK_MAX }, () => new THREE.Vector4(0, 0, 0, 0)); // x, z, ön (m), ilk yükseklik (m)
  const B = Array.from({ length: SHOCK_MAX }, () => new THREE.Vector4(1, 1, 1, 0)); // halka genişliği, menzil, yarıçap, kuvvet
  const uniforms = { uShocks: { value: 0 }, uShockA: { value: A }, uShockB: { value: B } };
  let count = 0;
  let viewX = 0;
  let viewZ = 0;

  function add(x, y, z, strength = 0.5, radius = 9) {
    const s = Math.max(0, Math.min(1, strength));
    if (!(s > 0.02) || !Number.isFinite(x + z)) return;
    const r = Math.max(2, Math.min(30, radius || 9));
    const reach = r * (15 + 21 * s);
    const mine = worth(x, z, 0, reach);
    if (mine <= 0) return; // bakılan yere hiç ulaşmayacak
    let k = count;
    if (count < SHOCK_MAX) count++;
    else {
      // Havuz dolu: bakana en az şey gösteren dalga yerini verir
      k = 0;
      for (let i = 1; i < SHOCK_MAX; i++) {
        if (worth(A[i].x, A[i].y, A[i].z, B[i].y) < worth(A[k].x, A[k].y, A[k].z, B[k].y)) k = i;
      }
      if (worth(A[k].x, A[k].y, A[k].z, B[k].y) > mine) return;
    }
    A[k].set(x, z, r * 0.5, r * (0.10 + 0.23 * s));
    B[k].set(r * 0.62 + 1.5, reach, r, s);
    uniforms.uShocks.value = count;
  }

  // Kalan yol ve bakana yakınlık: 0 = görünmez
  function worth(x, z, front, reach) {
    const d = len2(x - viewX, z - viewZ);
    return Math.max(0, 1 - d / (reach + 700)) * Math.max(0.02, 1 - front / (reach + 150));
  }

  function update(dt, camera) {
    if (camera) {
      viewX = camera.position.x;
      viewZ = camera.position.z;
    }
    for (let i = count - 1; i >= 0; i--) {
      A[i].z += dt * SHOCK_SPEED;
      if (A[i].z < B[i].y + SETTLE * SHOCK_SPEED) continue;
      count--;
      if (i !== count) {
        A[i].copy(A[count]);
        B[i].copy(B[count]);
      }
    }
    uniforms.uShocks.value = count;
  }

  return { add, update, uniforms, A, B, get count() { return count; } };
}

// Merkezden d uzaktaki tepe yüksekliği (CPU tarafı; GLSL'deki kkShockPeak ile aynı)
export function shockPeak(a, b, d) {
  const t = Math.min(1, Math.max(0, (d / b.y - 0.3) / 0.7));
  const near = Math.min(1, d / (b.z * 1.3));
  return a.w * Math.sqrt((b.z * 5) / (b.z * 5 + d)) * (1 - t * t * (3 - 2 * t)) * near;
}

export const shockGLSL = /* glsl */ `
#ifndef KK_SHOCK
#define KK_SHOCK
uniform int uShocks;
uniform vec4 uShockA[${SHOCK_MAX}];
uniform vec4 uShockB[${SHOCK_MAX}];
float kkShockPeak(int i, float d) {
  vec4 b = uShockB[i];
  return uShockA[i].w * sqrt(b.z * 5.0 / (b.z * 5.0 + d)) * (1.0 - smoothstep(0.3, 1.0, d / b.y)) * min(d / (b.z * 1.3), 1.0);
}
// x: yükseklik, yz: eğim, w: halkanın içindeki tane zıplaması 0..1.  wake: geçtikten sonra akan kum 0..1
vec4 kkShock(vec2 p, out float wake) {
  vec4 o = vec4(0.0);
  wake = 0.0;
  for (int i = 0; i < uShocks; i++) {
    vec2 v = p - uShockA[i].xy;
    float d = length(v);
    float peak = kkShockPeak(i, d);
    if (peak < 0.01) continue;
    float w = uShockB[i].x * (1.0 + 0.9 * d / uShockB[i].y);
    float s = d - uShockA[i].z;
    if (s > w * 2.5) continue;
    // Dik ön yüz, ardında çukur ve daha küçük ikinci halka
    float a = s / w * (s > 0.0 ? 1.45 : 1.0), b = s / w + 1.9, c = s / w + 3.9;
    float ea = exp(-a * a), eb = 0.42 * exp(-b * b), ec = 0.34 * exp(-c * c * 0.8);
    float slope = -2.0 * a * (s > 0.0 ? 1.45 : 1.0) * ea + 2.0 * b * eb - 1.6 * c * ec;
    float h = ea - eb + ec;
    o.x += h * peak;
    o.yz += v / max(d, 0.5) * slope * peak / w;
    float hit = smoothstep(0.03, 0.8, peak);
    o.w = max(o.w, hit * (ea + ec));
    float since = -s / ${SHOCK_SPEED.toFixed(1)};
    wake = max(wake, hit * smoothstep(0.0, 0.22, since) * exp(-max(since, 0.0) / 1.5));
  }
  return o;
}
#endif
`;

// Dalganın önünde koşan alçak, ince toz eteği
export function createSkirt({ scene, heightfield, land, tex, shock, arenaRadius, high }) {
  const seg = high ? 192 : 96;
  const rows = 3;
  const pos = new Float32Array((seg + 1) * rows * 3);
  const idx = [];
  for (let j = 0, k = 0; j < rows; j++) {
    for (let i = 0; i <= seg; i++, k += 3) {
      pos[k] = i / seg;
      pos[k + 1] = j / (rows - 1);
      if (j < rows - 1 && i < seg) {
        const a = j * (seg + 1) + i;
        idx.push(a, a + 1, a + seg + 1, a + 1, a + seg + 2, a + seg + 1);
      }
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setIndex(idx);
  geometry.setAttribute(
    'aSlot',
    new THREE.InstancedBufferAttribute(Float32Array.from({ length: SHOCK_MAX }, (_, i) => i), 1),
  );
  geometry.instanceCount = 0;
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uHeight: { value: land.height },
      uTerrain: { value: land.terrain },
      uNoise: { value: tex.noise },
      uSun: { value: new THREE.Color().copy(SUN_COLOR).multiplyScalar(SUN_INTENSITY / Math.PI) },
      uTime: { value: 0 },
      uKkArena: arenaUniform,
      ...shock.uniforms,
    },
    vertexShader: /* glsl */ `
#include <common>
${heightGLSL(heightfield)}
${atmosphereGLSL()}
${shockGLSL}
attribute float aSlot;
uniform sampler2D uTerrain;
varying vec3 vUv3; // açı, yükselti, tohum
varying float vA;
varying vec4 vFog;
varying float vLit;
void main() {
  int i = int(aSlot + 0.5);
  float F = uShockA[i].z;
  float peak = kkShockPeak(i, F);
  vUv3 = vec3(position.xy, fract(uShockA[i].x * 0.137 + uShockA[i].y * 0.071));
  vA = smoothstep(0.03, 0.55, peak);
  vFog = vec4(0.0); vLit = 1.0;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (vA < 0.01) return;
  float an = position.x * 6.2831853;
  vec2 dir = vec2(cos(an), sin(an));
  float w = uShockB[i].x * (1.0 + 0.9 * F / uShockB[i].y);
  // Etek geriye yatık durur: hem yandan hem tepeden okunur
  vec2 p = uShockA[i].xy + dir * (F + w * (0.75 - 2.6 * position.y * position.y - 0.6 * position.y));
  float wake;
  float g = kkHeight(p) + kkShock(p, wake).x;
  float tall = 0.9 + peak * 1.5 + uShockB[i].z * 0.07;
  vec3 wp = vec3(p.x, g - 0.25 + position.y * tall, p.y);
  vec3 rel = wp - cameraPosition;
  vA *= smoothstep(4.0, 22.0, length(rel));
  vLit = 1.0 - smoothstep(-0.1, 0.9, textureLod(uTerrain, kkTerrainUv(p), 0.0).z);
  vFog = kkFog(cameraPosition, rel);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`,
    fragmentShader: /* glsl */ `
#include <common>
uniform sampler2D uNoise;
uniform vec3 uSun;
uniform float uTime;
varying vec3 vUv3;
varying float vA;
varying vec4 vFog;
varying float vLit;
void main() {
  float up = vUv3.y;
  vec4 n = texture2D(uNoise, vec2(vUv3.x * 7.0 + vUv3.z, up * 0.10 + uTime * 0.05));
  vec4 m = texture2D(uNoise, vec2(vUv3.x * 31.0 - vUv3.z, up * 0.34 - uTime * 0.21 + n.r * 0.2));
  float top = 0.35 + 0.75 * n.g;
  float a = smoothstep(0.0, 0.22, up) * smoothstep(top + 0.25, top - 0.45, up);
  a *= smoothstep(0.24, 0.72, m.r * 0.55 + m.b * 0.25 + n.b * 0.3) * vA * 0.62;
  if (a < 0.006) discard;
  vec3 alb = mix(vec3(0.70, 0.43, 0.21), vec3(0.86, 0.60, 0.35), m.g);
  vec3 col = alb * (uSun * vLit * (0.30 + 0.45 * m.r) + vec3(0.36, 0.29, 0.245));
  gl_FragColor = vec4(mix(col, vFog.rgb, vFog.a), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sok-etegi';
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;
  mesh.visible = false;
  scene.add(mesh);
  return {
    update(time) {
      geometry.instanceCount = shock.count;
      mesh.visible = shock.count > 0;
      material.uniforms.uTime.value = time % 1000;
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
