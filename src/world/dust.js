// Toz ve kum sıçraması. Parçacıklar durumsuzdur: CPU yalnız doğum verisini halka tampona
// yazar, hareket (yerçekimi + doğrusal sürükleme + rüzgâr) köşe gölgelendiricisinde çözülür.
// Işık ve sis köşede hesaplanır; piksel başına tek doku okuması kalır (dolgu maliyeti düşük).
// Hız ve süreler yarıçapla ölçeklenir: V = √(g·r), T = √(r/g). Dev gövdenin kumu ağır düşer.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { arenaUniform, atmosphereGLSL, glf, SUN_COLOR, SUN_INTENSITY } from './atmosphere.js';
import { heightGLSL } from './bake.js';
import { LINE } from './burrow.js';
import { WIDTH, taper } from './trails.js';
import { SHOCK_SPEED, shockPeak } from './shock.js';
import { len2, len3 } from './num.js';

const STRIDE = 12; // konum3 doğum | hız3 ömür | boyut büyüme tür+tohum alfa
const PUFF = 0; // yumuşak toz
const SHEET = 1; // balistik kum perdesi
const STREAM = 2; // tepe akıntısı
const PLUME = 3; // büyük kabaran bulut
const G = 9.4;

const step01 = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function createDust({ scene, heightfield, land, tex, burrow, shock, arenaRadius, high }) {
  const CAP = high ? 8200 : 2800;
  const density = high ? 1 : 0.45;
  // Uzun ömürlü bulutlar ve kısa ömürlü kum perdeleri ayrı halkalarda döner: tek halkada perdeler
  // (doğumların ~%85'i) dev bulutların üstüne yazıyor, bulutlar yarı yolda bir anda kayboluyordu.
  const LONG = high ? 2700 : 1100;
  const ringStart = [0, LONG];
  const ringSize = [LONG, CAP - LONG];
  const head = [0, 0]; // halka içindeki yazma yeri
  const dirtyFrom = [0, 0];
  const dirtyCount = [0, 0];
  // Doğum, halkanın taşıyabileceğini aşarsa havadakileri silmek yerine yeniler eşit seyrelir
  const HOLD = [7.2, 2.7]; // s, bir parçacığın üstüne yazılmadan önce kalması gereken süre
  const births = new Float64Array([0, 0]); // bu karede istenen
  const rate = new Float64Array([0, 0]); // yumuşatılmış, 1/s
  const keep = new Float64Array([1, 1]);
  let oneOff = false; // çakılma ve yıkılma tozu seyreltilmez: en ağır anlar tam görünür
  const data = new Float32Array(CAP * STRIDE);
  for (let i = 0; i < CAP; i++) {
    data[i * STRIDE + 3] = -1e4;
    data[i * STRIDE + 7] = 0.01;
  }
  const buffer = new THREE.InstancedInterleavedBuffer(data, STRIDE);
  buffer.setUsage(THREE.DynamicDrawUsage);
  // Aralık ancak gerçekten GPU'ya yüklenince sıfırlanır (çizilmeyen kareler veri kaybettirmesin)
  buffer.onUpload(() => {
    for (let q = 0; q < 2; q++) {
      dirtyFrom[q] = head[q];
      dirtyCount[q] = 0;
    }
  });
  // Köşeleri kesik kare: dokunun boş köşeleri boyanmaz
  const k = 0.42;
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(
      new Float32Array([-k, -1, 0, k, -1, 0, 1, -k, 0, 1, k, 0, k, 1, 0, -k, 1, 0, -1, k, 0, -1, -k, 0]),
      3,
    ),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7]);
  geometry.setAttribute('aPos', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('aVel', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
  geometry.setAttribute('aProp', new THREE.InterleavedBufferAttribute(buffer, 4, 8));
  geometry.instanceCount = CAP;

  const wx = Math.cos(WORLD.windAngle);
  const wz = Math.sin(WORLD.windAngle);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uHeight: { value: land.height },
      uTerrain: { value: land.terrain },
      uAtlas: { value: tex.dust },
      uNoise: { value: tex.noise },
      uTime: { value: 0 },
      uKkArena: arenaUniform,
      uClear: { value: new THREE.Vector4(60, 120, 0.1, 0.5) },
      uSun: { value: new THREE.Color().copy(SUN_COLOR).multiplyScalar(SUN_INTENSITY) },
    },
    vertexShader: /* glsl */ `
#include <common>
${heightGLSL(heightfield)}
${atmosphereGLSL()}
attribute vec4 aPos;
attribute vec4 aVel;
attribute vec4 aProp; // boyut, büyüme, tür + tohum, alfa
uniform sampler2D uTerrain;
uniform float uTime;
uniform vec4 uClear; // bu uzaklıklar arasında açılır, ekran ortasındaki açık alanın iç ve dış yarıçapı
uniform vec3 uSun;
varying vec2 vUv;
varying vec3 vInfo;      // alfa, aşınma, zemine yükseklik
varying vec4 vFog;
flat varying vec3 vL;    // parçacık çerçevesinde güneş yönü
flat varying vec4 vLit;  // güneş ışığı, öne saçılma
flat varying float vTone;
varying vec3 vFine;      // ince yapı: dünya ölçeğinde doku konumu, kuvvet
const vec3 WIND3 = vec3(${glf(wx)}, 0.0, ${glf(wz)});
void main() {
  float age = uTime - aPos.w;
  float t = age / aVel.w;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vUv = vec2(0.0); vInfo = vec3(0.0); vFog = vec4(0.0); vL = vec3(0.0); vLit = vec4(0.0); vTone = 1.0; vFine = vec3(0.0);
  if (t < 0.0 || t >= 1.0) return;
  float kind = floor(aProp.z);
  float seed = fract(aProp.z);

  // tür başına: sürükleme, etkin yerçekimi, rüzgâr hızı
  vec3 ph = kind < 0.5 ? vec3(1.5, 0.9, 4.5) : kind < 1.5 ? vec3(0.45, ${glf(G)}, 3.0)
          : kind < 2.5 ? vec3(0.9, 1.5, 11.0) : vec3(0.95, 1.6, 5.0);
  vec3 vt = WIND3 * ph.z - vec3(0.0, ph.y / ph.x, 0.0);
  float ek = exp(-ph.x * age);
  vec3 pos = aPos.xyz + vt * age + (aVel.xyz - vt) * (1.0 - ek) / ph.x;
  vec3 vel = vt + (aVel.xyz - vt) * ek;

  float size = aProp.x + aProp.y * (1.0 - exp(-2.2 * age));
  float ground = kkHeight(pos.xz);
  float lift = kind < 0.5 || kind > 2.5 ? 0.30 : 0.05;
  float under = ground + size * lift - pos.y;
  float landed = 0.0;
  if (under > 0.0) { pos.y += under; if (kind > 0.5 && kind < 1.5) landed = smoothstep(0.0, 1.0 + size, under); }

  vec3 toCam = cameraPosition - pos;
  float dist = length(toCam);
  vec3 F = toCam / dist;

  float a = aProp.w;
  float fadeIn = kind > 1.5 && kind < 2.5 ? 0.25 : 0.07;
  a *= smoothstep(0.0, fadeIn, t) * (1.0 - smoothstep(0.35, 1.0, t)) * (1.0 - landed);
  // Kamera yakınında asla perde olmaz
  float apparent = size / dist;
  a *= smoothstep(3.0, 16.0, dist - size) * (1.0 - smoothstep(0.14, 0.36, apparent));
  vec4 clip = projectionMatrix * viewMatrix * vec4(pos, 1.0);
  vec2 ndc = clip.xy / max(clip.w, 0.1);
  // Ekranın ortası (binici ve ilerisi) açık kalır
  float centre = 1.0 - smoothstep(uClear.z, uClear.w, length((ndc - vec2(0.0, 0.14)) * vec2(1.0, 1.15)));
  a *= 1.0 - 0.80 * centre * (1.0 - smoothstep(uClear.x, uClear.y, dist));
  if (a < 0.012) return;

  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), F));
  vec3 up = cross(F, right);
  vec2 q = position.xy;
  vec2 sz = vec2(size);
  float ang;
  if (kind < 0.5 || kind > 2.5) ang = seed * 6.2831 + (seed - 0.5) * 0.9 * age;
  else {
    vec2 sv = vec2(dot(vel, right), dot(vel, up));
    ang = atan(sv.y, sv.x + 1e-4);
    float sp = length(sv);
    sz = kind < 1.5 ? vec2(size * (1.05 + min(0.026 * sp, 1.1)), size) : vec2(size * 3.4, size * 0.9);
  }
  float c = cos(ang), s = sin(ang);
  vec2 off = mat2(c, s, -s, c) * (q * sz);
  vec3 wp = pos + right * off.x + up * off.y;
  vec3 rel = wp - cameraPosition;

  float sd = textureLod(uTerrain, kkTerrainUv(pos.xz), 0.0).z - (pos.y - ground);
  float lit = 1.0 - smoothstep(-0.1, 0.9, sd);
  float flip = seed > 0.5 && kind < 0.5 ? -1.0 : 1.0;
  vL = vec3((dot(KK_SUN, right) * c + dot(KK_SUN, up) * s) * flip, dot(KK_SUN, up) * c - dot(KK_SUN, right) * s, dot(KK_SUN, F));
  if (kind > 0.5 && kind < 2.5) vL.xy *= 0.6;
  float forward = pow(max(-dot(F, KK_SUN), 0.0), 6.0);
  vLit = vec4(uSun * lit * RECIPROCAL_PI, forward * 1.5);
  vTone = kind > 0.5 && kind < 1.5 ? 0.84 : 1.0;
  vInfo = vec3(a, smoothstep(0.1, 1.0, t) * 0.55, (wp.y - ground) / (0.35 + size * 0.45));
  vFog = kkFog(cameraPosition, rel);
  vec2 cell = vec2(mod(kind, 2.0), floor(kind * 0.5));
  vUv = (vec2(q.x * flip, q.y) * 0.485 + 0.5 + cell) * 0.5;
  // Büyük hacim yumuşak kalır ama içinde metre ölçeğinde tel tel yapı seçilir
  vFine = vec3(q * size / 17.0 + seed * 7.3 + vec2(0.0, age * 0.035), smoothstep(1.2, 5.0, size));
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D uAtlas;
uniform sampler2D uNoise;
varying vec3 vFine;
varying vec2 vUv;
varying vec3 vInfo;
varying vec4 vFog;
flat varying vec3 vL;
flat varying vec4 vLit;
flat varying float vTone;
void main() {
  vec4 t = texture2D(uAtlas, vUv);
  ${high ? `
  vec4 fine = texture2D(uNoise, vFine.xy);
  t.a = clamp(t.a * (1.0 + (fine.r * 0.7 + fine.b * 0.6 - 0.65) * 1.7 * vFine.z), 0.0, 1.0);` : ''}
  float d = smoothstep(vInfo.y * 0.8, vInfo.y + 0.62, t.a) * vInfo.x * smoothstep(-0.05, 1.0, vInfo.z);
  if (d < 0.004) discard;
  vec3 N = normalize(vec3(t.rg * 2.0 - 1.0, 0.55));
  float nl = dot(N, vL) * 0.5 + 0.5;
  vec3 alb = mix(vec3(0.72, 0.45, 0.225), vec3(0.86, 0.60, 0.35), t.b) * vTone;
  vec3 col = alb * (vLit.rgb * (nl * nl * 0.95 + vLit.a * (1.0 - 0.6 * t.a)) + vec3(0.357, 0.286, 0.245));
  gl_FragColor = vec4(mix(col, vFog.rgb, vFog.a), d);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  mesh.name = 'toz';
  scene.add(mesh);

  // --- Doğum ---
  const seed = new Uint32Array([1234567]); // tipli dizi: her çağrıda sayı nesnesi ayrılmaz
  const rnd = () => {
    seed[0] = Math.imul(seed[0], 1664525) + 1013904223;
    return seed[0] / 4294967296;
  };
  const sym = () => rnd() * 2 - 1;
  const flip = () => (rnd() < 0.5 ? -1 : 1);
  const some = (x) => Math.floor(x + rnd()); // beklenen değeri x olan tam sayı

  // Parametreler tipli diziden geçer: 12 ondalıklı parametreli çağrı her sayı için nesne ayırıyordu
  // P: konum3 | hız3 | ömür | boyut | büyüme | alfa | kare içinde geriye kayma
  const P = new Float64Array(11);
  function emit(kind) {
    const q = kind === SHEET ? 1 : 0;
    if (!oneOff) {
      births[q]++;
      if (keep[q] < 1 && rnd() > keep[q]) return;
    }
    const o = (ringStart[q] + head[q]) * STRIDE;
    data[o] = P[0];
    data[o + 1] = P[1];
    data[o + 2] = P[2];
    data[o + 3] = E[NOW] - P[10];
    data[o + 4] = P[3];
    data[o + 5] = P[4];
    data[o + 6] = P[5];
    data[o + 7] = P[6];
    data[o + 8] = P[7];
    data[o + 9] = P[8];
    data[o + 10] = kind + rnd() * 0.998;
    data[o + 11] = P[9];
    head[q] = head[q] + 1 === ringSize[q] ? 0 : head[q] + 1;
    if (dirtyCount[q] < ringSize[q]) dirtyCount[q]++;
  }

  const heightAt = heightfield.heightAt;

  // Kameradan uzaklaştıkça az ama iri parçacık
  // Kare durumu tipli dizide: kapanış değişkenine yazılan her ondalık sayı bellekte yeni nesne olurdu
  const E = new Float64Array(5);
  const CX = 0;
  const CY = 1;
  const CZ = 2;
  const COARSE = 3; // uzaklıkla irileşme
  const NOW = 4;
  function detail(x, y, z) {
    const d = len3(x - E[CX], y - E[CY], z - E[CZ]);
    E[COARSE] = 1 + 1.1 * step01(140, 620, d);
    return d < 1250 ? density * (1 - 0.50 * step01(110, 520, d)) * (1 - step01(1000, 1250, d)) : 0;
  }

  // Baş yüzeydeyken: iki yana kıvrılan kum perdesi ve ardında ince toz
  function bow(c, dt, own, amount) {
    const r = c.radius;
    const V = Math.sqrt(G * r);
    const T = Math.sqrt(r / G);
    const fast = Math.min(1.4, c.speed / 34);
    const fx = Math.cos(c.heading);
    const fz = Math.sin(c.heading);
    const w = r * WIDTH;
    for (let n = some((dt / T) * 260 * fast * fast * amount); n > 0; n--) {
      const side = rnd() < 0.5 - (c.turn || 0) * 0.2 ? -1 : 1;
      const back = rnd() * dt;
      const along = 1.3 - rnd() * 2.9;
      const off = side * w * (0.92 + rnd() * 0.22) * (1 - 0.45 * Math.max(0, along - 0.1));
      const px = c.x + fx * (along * r - c.speed * back) - fz * off;
      const pz = c.z + fz * (along * r - c.speed * back) + fx * off;
      const out = side * V * (0.30 + rnd() * 0.75) * fast;
      const fwd = c.speed * (0.34 + rnd() * 0.3);
      P[0] = px;
      P[1] = heightAt(px, pz) + r * 0.14;
      P[2] = pz;
      P[3] = fx * fwd - fz * out;
      P[4] = V * (0.35 + rnd() * rnd() * 1.15) * fast;
      P[5] = fz * fwd + fx * out;
      P[6] = T * (1.1 + rnd() * 1.0);
      P[7] = r * (0.08 + rnd() * rnd() * 0.20) * E[COARSE];
      P[8] = r * (0.26 + rnd() * 0.40) * E[COARSE];
      P[9] = 0.40 + rnd() * 0.40;
      P[10] = back;
      emit(SHEET);
    }
    const slow = 0.7 + r / 24; // dev gövdenin tozu ağır yükselir, uzun asılı kalır
    for (let n = some((dt / T) * 22 * fast * amount); n > 0; n--) {
      const side = flip();
      const along = 0.4 - rnd() * 3;
      const off = side * w * (1.1 + rnd() * 0.4);
      const px = c.x + fx * along * r - fz * off;
      const pz = c.z + fz * along * r + fx * off;
      const out = side * V * (0.25 + rnd() * 0.4);
      P[0] = px;
      P[1] = heightAt(px, pz) + r * 0.15;
      P[2] = pz;
      P[3] = fx * c.speed * 0.26 - fz * out;
      P[4] = V * (0.10 + rnd() * 0.32);
      P[5] = fz * c.speed * 0.26 + fx * out;
      P[6] = (2.4 + rnd() * 3.0) * slow;
      P[7] = r * (0.20 + rnd() * 0.24) * E[COARSE];
      P[8] = r * (0.7 + rnd() * 0.95) * E[COARSE];
      P[9] = (own ? 0.13 : 0.24) + rnd() * 0.10;
      P[10] = 0;
      emit(PUFF);
    }
  }

  // Sırtta taşınan kumun yanlardan perde perde dökülmesi. Perdelerin yeri gövdeye bağlıdır ve
  // birkaç saniyede bir değişir: her yerden değil, belli çatlaklardan akar.
  function curtains(c, bury, dt, amount) {
    const r = c.radius;
    const V = Math.sqrt(G * r);
    const T = Math.sqrt(r / G);
    const last = c.nodeCount - 1;
    const sp = c.spine;
    const era = Math.floor(E[NOW] / 3.5);
    for (let n = some((dt / T) * (26 + last * 2.4) * amount); n > 0; n--) {
      // Çoğu, bakanın bulunduğu ön yarıda
      const u = rnd();
      const i = 1 + ((u * u * (last - 1)) | 0);
      const b = bury[i];
      if (b > 0.45) continue;
      const side = flip();
      let h = Math.imul(i * 2 + (side > 0 ? 1 : 0) + era * 7919 + c.id * 131, 0x9e3779b1);
      h ^= h >>> 15;
      if ((h & 7) > 2) continue;
      const o = i * 3;
      let dx = sp[o - 3] - sp[o];
      let dz = sp[o - 1] - sp[o + 2];
      const l = len2(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const w = r * taper(i / last);
      const lat = 0.80 + rnd() * 0.17;
      const f = (((h >>> 8) & 255) / 255 - 0.5) * 0.5 + (rnd() - 0.5) * 0.35; // düğüm aralığında sabit çatlak
      const off = side * w * WIDTH * lat;
      P[0] = sp[o] + dx * f * c.spacing - dz * off;
      P[1] = sp[o + 1] + w * 0.8 * Math.sqrt(1 - lat * lat) + 0.1;
      P[2] = sp[o + 2] + dz * f * c.spacing + dx * off;
      const out = side * V * (0.10 + rnd() * 0.14);
      const fwd = c.speed * (0.80 + rnd() * 0.12);
      P[3] = dx * fwd - dz * out;
      P[4] = -0.4 - rnd() * 1.2;
      P[5] = dz * fwd + dx * out;
      P[6] = T * (1.0 + rnd() * 0.7);
      P[7] = r * (0.05 + rnd() * 0.08) * E[COARSE];
      P[8] = r * (0.12 + rnd() * 0.20) * E[COARSE];
      P[9] = 0.36 + rnd() * 0.34;
      P[10] = rnd() * dt;
      emit(SHEET);
    }
  }

  // Yüzeye yakın gövde yanlarından savrulan kum; gömülü düğümler atlanır
  function flanks(c, bury, dt, own) {
    const last = c.nodeCount - 1;
    if (last < 4) return;
    const r = c.radius;
    const V = Math.sqrt(G * r);
    const T = Math.sqrt(r / G);
    const fast = Math.min(1.4, c.speed / 34);
    const sp = c.spine;
    for (let n = some((dt / T) * (20 + last * 2.0) * fast); n > 0; n--) {
      const i = 1 + ((rnd() * last) | 0);
      const b = bury[i];
      if (b > 0.72 || b < -0.75) continue;
      const o = i * 3;
      const ax = sp[o];
      const az = sp[o + 2];
      if (rnd() > detail(ax, sp[o + 1], az)) continue;
      let dx = sp[o - 3] - ax;
      let dz = sp[o - 1] - az;
      const l = len2(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const t = i / last;
      const side = flip();
      const off = side * r * WIDTH * taper(t) * (0.98 + rnd() * 0.25);
      const px = ax - dz * off;
      const pz = az + dx * off;
      const fade = 1 - 0.45 * t;
      if (rnd() < 0.6) {
        const out = side * V * (0.12 + rnd() * 0.38) * fade;
        P[0] = px;
        P[1] = heightAt(px, pz) + r * 0.10;
        P[2] = pz;
        P[3] = dx * c.speed * 0.25 - dz * out;
        P[4] = V * (0.15 + rnd() * 0.42) * fade;
        P[5] = dz * c.speed * 0.25 + dx * out;
        P[6] = T * (0.6 + rnd() * 0.5);
        P[7] = r * (0.05 + rnd() * 0.08) * E[COARSE];
        P[8] = r * (0.14 + rnd() * 0.16) * E[COARSE];
        P[9] = (0.34 + rnd() * 0.30) * fade;
        P[10] = 0;
        emit(SHEET);
      } else {
        const out = side * V * 0.2;
        P[0] = px;
        P[1] = heightAt(px, pz) + r * 0.10;
        P[2] = pz;
        P[3] = dx * c.speed * 0.12 - dz * out;
        P[4] = V * (0.05 + rnd() * 0.16);
        P[5] = dz * c.speed * 0.12 + dx * out;
        P[6] = (2.8 + rnd() * 3.4) * (0.7 + r / 24);
        P[7] = r * (0.16 + rnd() * 0.16) * E[COARSE];
        P[8] = r * (0.55 + rnd() * 0.65) * E[COARSE];
        P[9] = (own ? 0.12 : 0.17) + rnd() * 0.10;
        P[10] = 0;
        emit(PUFF);
      }
    }
  }

  // Dalmış başın üstünde ilerleyen kabartı: çatlaklardan sızan toz, yanlardan yuvarlanan kum
  function bulge(c, bury, dt, amount) {
    const r = c.radius;
    const V = Math.sqrt(G * r);
    const T = Math.sqrt(r / G);
    const fast = Math.min(1.4, c.speed / 34);
    const last = c.nodeCount - 1;
    const sp = c.spine;
    for (let n = some((dt / T) * 130 * fast * amount); n > 0; n--) {
      const i = Math.min(last - 1, (-Math.log(1 - rnd() * 0.999) * 2.6 * (r / c.spacing)) | 0);
      const b = bury[i];
      if (b < LINE || b > 2.3) continue;
      const deep = Math.max(0, 1 - (b - 0.75) / 1.85);
      if (rnd() > 0.45 + 0.75 * deep) continue;
      const o = i * 3;
      let dx = sp[o] - sp[o + 3];
      let dz = sp[o + 2] - sp[o + 5];
      const l = len2(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const lat = sym();
      const along = (i === 0 ? 0.9 : 0) - rnd() * 0.8;
      const px = sp[o] + dx * along * r - dz * lat * r * 1.7;
      const pz = sp[o + 2] + dz * along * r + dx * lat * r * 1.7;
      const front = Math.exp((-i * c.spacing) / (r * 4.5));
      const dome = 1 - lat * lat;
      const y = heightAt(px, pz) + r * 0.42 * Math.pow(deep, 0.35) * (0.42 + 0.85 * front) * dome * dome;
      if (rnd() < 0.66) {
        const out = lat * V * (0.10 + rnd() * 0.25);
        P[0] = px;
        P[1] = y + r * 0.04;
        P[2] = pz;
        P[3] = dx * c.speed * 0.22 - dz * out;
        P[4] = V * (0.06 + rnd() * 0.22);
        P[5] = dz * c.speed * 0.22 + dx * out;
        P[6] = 1.3 + rnd() * 2.0;
        P[7] = r * (0.12 + rnd() * 0.18) * E[COARSE];
        P[8] = r * (0.40 + rnd() * 0.6) * E[COARSE];
        P[9] = 0.20 + rnd() * 0.16;
        P[10] = 0;
        emit(PUFF);
      } else {
        const out = lat * V * (0.3 + rnd() * 0.5);
        P[0] = px;
        P[1] = y + r * 0.03;
        P[2] = pz;
        P[3] = dx * c.speed * 0.42 - dz * out;
        P[4] = V * (0.05 + rnd() * 0.24);
        P[5] = dz * c.speed * 0.42 + dx * out;
        P[6] = T * (0.5 + rnd() * 0.5);
        P[7] = r * (0.04 + rnd() * 0.06) * E[COARSE];
        P[8] = r * (0.10 + rnd() * 0.16) * E[COARSE];
        P[9] = 0.40 + rnd() * 0.36;
        P[10] = 0;
        emit(SHEET);
      }
    }
  }

  // Gövdenin yüzeyi kestiği delik: gövde geçtiği sürece fışkıran kum
  function mouth(k, dt) {
    const amount = detail(k.x, k.y, k.z);
    if (amount <= 0) return;
    const r = k.r;
    const V = Math.sqrt(G * r);
    const T = Math.sqrt(r / G);
    const power = (0.16 + 0.84 * k.steady) * Math.min(1.4, k.speed / 34);
    const w = r * WIDTH;
    for (let n = some((dt / T) * 210 * power * amount); n > 0; n--) {
      const side = flip();
      const along = sym() * 1.25 * r;
      const off = side * w * (0.85 + rnd() * 0.35);
      const px = k.x + k.tx * along - k.tz * off;
      const pz = k.z + k.tz * along + k.tx * off;
      const out = side * V * (0.15 + rnd() * 0.65);
      const fwd = k.speed * (0.10 + rnd() * 0.35);
      const up = V * (0.35 + rnd() * 1.05) * (0.55 + 0.45 * k.steady);
      P[0] = px;
      P[1] = heightAt(px, pz) + r * 0.12;
      P[2] = pz;
      P[3] = k.tx * fwd - k.tz * out;
      P[4] = up;
      P[5] = k.tz * fwd + k.tx * out;
      P[6] = T * (1.1 + rnd() * 1.0);
      P[7] = r * (0.06 + rnd() * 0.14) * E[COARSE];
      P[8] = r * (0.22 + rnd() * 0.32) * E[COARSE];
      P[9] = 0.44 + rnd() * 0.40;
      P[10] = rnd() * dt;
      emit(SHEET);
    }
    for (let n = some((dt / T) * 26 * power * amount); n > 0; n--) {
      const a = rnd() * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const px = k.x + ca * w * 1.15;
      const pz = k.z + sa * w * 1.15;
      const v = V * (0.2 + rnd() * 0.35);
      P[0] = px;
      P[1] = heightAt(px, pz) + r * 0.15;
      P[2] = pz;
      P[3] = ca * v + k.tx * k.speed * 0.12;
      P[4] = V * (0.15 + rnd() * 0.55);
      P[5] = sa * v + k.tz * k.speed * 0.12;
      P[6] = (2.6 + rnd() * 3.2) * (0.7 + r / 24);
      P[7] = r * (0.18 + rnd() * 0.22) * E[COARSE];
      P[8] = r * (0.6 + rnd() * 0.9) * E[COARSE];
      P[9] = (k.own ? 0.20 : 0.25) + rnd() * 0.14;
      P[10] = 0;
      emit(PLUME);
    }
  }

  // Yeni çıkmış gövdenin sırtından iki yana dökülen kum
  function shed(k, c, dt) {
    const amount = k.steady * detail(k.x, k.y, k.z);
    if (amount <= 0.05) return;
    const r = k.r;
    const V = Math.sqrt(G * r);
    const T = Math.sqrt(r / G);
    const sp = c.spine;
    for (let n = some((dt / T) * 230 * amount); n > 0; n--) {
      const u = rnd();
      const ahead = u * u * 7;
      const i = k.node - 1 - (ahead | 0);
      if (i < 0) continue;
      const o = i * 3;
      const f = rnd();
      const lat = flip() * (0.35 + 0.62 * Math.sqrt(rnd()));
      const x = sp[o] + (sp[o + 3] - sp[o]) * f - k.tz * lat * r * WIDTH;
      const z = sp[o + 2] + (sp[o + 5] - sp[o + 2]) * f + k.tx * lat * r * WIDTH;
      const y = sp[o + 1] + (sp[o + 4] - sp[o + 1]) * f + r * 0.8 * Math.sqrt(1 - lat * lat) + r * 0.04;
      const fwd = k.speed * (0.72 + rnd() * 0.2);
      const out = lat * V * (0.18 + rnd() * 0.28);
      P[0] = x;
      P[1] = y;
      P[2] = z;
      P[3] = k.tx * fwd - k.tz * out;
      P[4] = V * rnd() * 0.10;
      P[5] = k.tz * fwd + k.tx * out;
      P[6] = T * (0.7 + rnd() * 0.7);
      P[7] = r * (0.04 + rnd() * 0.08) * E[COARSE];
      P[8] = r * (0.12 + rnd() * 0.2) * E[COARSE];
      P[9] = (0.46 + rnd() * 0.38) * (1 - ahead / 8);
      P[10] = 0;
      emit(SHEET);
    }
  }

  // Rüzgârda tepelerden savrulan kum
  let streamDebt = 0;
  function crestStreams(dt, camera, focus) {
    streamDebt = Math.min(60, streamDebt + dt * (high ? 1500 : 500));
    const e = camera.matrixWorld.elements;
    let dx = -e[8];
    let dz = -e[10];
    const l = len2(dx, dz) || 1;
    dx /= l;
    dz /= l;
    for (; streamDebt >= 1; streamDebt--) {
      // Kamera önündeki yelpazede rastgele nokta; tepe sırtı değilse atla
      const far = 12 + 190 * Math.sqrt(rnd());
      const sideways = sym() * (14 + far * 0.8);
      const x = focus.x + dx * (far - 25) - dz * sideways;
      const z = focus.z + dz * (far - 25) + dx * sideways;
      const h = heightAt(x, z);
      const up = h - heightAt(x - wx * 5, z - wz * 5);
      const down = h - heightAt(x + wx * 5, z + wz * 5);
      if (down < 1.0 || down + up < 1.3 || up < -0.4) continue;
      const a = Math.min(1, (down + up - 1.0) / 2.6);
      P[0] = x - wx * 2.5;
      P[1] = heightAt(x - wx * 2.5, z - wz * 2.5) + 0.16 + rnd() * 0.28;
      P[2] = z - wz * 2.5;
      P[3] = wx * (6 + rnd() * 4);
      P[4] = 0.75 + rnd() * 1.1;
      P[5] = wz * (6 + rnd() * 4);
      P[6] = 0.9 + rnd() * 1.1;
      P[7] = 0.42 + rnd() * 0.5;
      P[8] = 0.7 + rnd() * 0.9;
      P[9] = (0.08 + rnd() * 0.13) * a;
      P[10] = 0;
      emit(STREAM);
    }
  }

  // Şok halkası: kameraya yakın yayda zıplayan taneler, alçak toz ve kayma yüzlerinden kopan çığlar
  function rings(dt) {
    for (let i = 0; i < shock.count; i++) {
      const A = shock.A[i];
      const B = shock.B[i];
      const F = A.z;
      const dc = len2(E[CX] - A.x, E[CZ] - A.y);
      const toCam = Math.atan2(E[CZ] - A.y, E[CX] - A.x);
      const peak = shockPeak(A, B, F);
      if (peak > 0.05 && Math.abs(F - dc) < 280) {
        const hit = step01(0.03, 0.8, peak);
        const spread = Math.min(Math.PI, 110 / Math.max(F, 24));
        for (let n = some(dt * 1500 * hit * density); n > 0; n--) {
          const back = rnd() * dt;
          const a = toCam + sym() * spread;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          const d = F - back * SHOCK_SPEED + sym() * B.x * 0.7;
          const x = A.x + ca * d;
          const z = A.y + sa * d;
          const away = len2(x - E[CX], z - E[CZ]);
          const low = rnd() < 0.16;
          if (!low && away > 130) continue; // uzakta tek tek tane seçilmez
          const big = 1 + away / 110;
          const v = (3 + rnd() * 6) * (0.5 + 0.5 * hit);
          P[0] = x;
          P[1] = heightAt(x, z) + peak * 0.8 + 0.1;
          P[2] = z;
          P[3] = ca * (low ? 20 + rnd() * 22 : 4 + rnd() * 9);
          P[4] = low ? 0.8 + rnd() * 1.6 : v;
          P[5] = sa * (low ? 20 + rnd() * 22 : 4 + rnd() * 9);
          P[6] = low ? 1.8 + rnd() * 2.6 : (2.1 * v) / G;
          P[7] = low ? 1.1 + peak * (0.6 + rnd()) : (0.05 + rnd() * rnd() * 0.20) * big;
          P[8] = low ? 2.2 + peak * (1.5 + rnd() * 2) : 0.05 * big;
          P[9] = low ? 0.10 + rnd() * 0.12 : 0.22 + rnd() * 0.26;
          P[10] = back;
          emit(low ? PUFF : SHEET);
        }
      }
      // Halka geçtikten sonra dik yüzlerden dökülen kum
      if (F < B.y * 0.9 + SHOCK_SPEED * 2.6) {
        for (let n = high ? 26 : 9; n > 0; n--) {
          const far = 14 + 230 * Math.sqrt(rnd());
          const a = rnd() * Math.PI * 2;
          const x = E[CX] + Math.cos(a) * far;
          const z = E[CZ] + Math.sin(a) * far;
          const d = len2(x - A.x, z - A.y);
          const since = (F - d) / SHOCK_SPEED;
          if (since < 0.05 || since > 2.6 || shockPeak(A, B, d) < 0.12) continue;
          const gx = (heightAt(x + 2.5, z) - heightAt(x - 2.5, z)) / 5;
          const gz = (heightAt(x, z + 2.5) - heightAt(x, z - 2.5)) / 5;
          const steep = len2(gx, gz);
          if (steep < 0.33 || rnd() * 2.6 < since) continue;
          const puff = rnd() < 0.35;
          const v = 3 + rnd() * 5;
          P[0] = x;
          P[1] = heightAt(x, z) + 0.3;
          P[2] = z;
          P[3] = (-gx / steep) * v;
          P[4] = puff ? 0.5 + rnd() : 0.8 - v * steep * 0.6;
          P[5] = (-gz / steep) * v;
          P[6] = puff ? 2 + rnd() * 2.5 : 0.8 + rnd() * 0.7;
          P[7] = puff ? 1 + rnd() * 1.4 : 0.35 + rnd() * 0.6;
          P[8] = puff ? 2 + rnd() * 3 : 0.8 + rnd();
          P[9] = puff ? 0.12 + rnd() * 0.12 : 0.35 + rnd() * 0.3;
          P[10] = 0;
          emit(puff ? PUFF : SHEET);
        }
      }
    }
  }

  let known = [];
  function burst(x, y, z, strength, dirX = 0, dirZ = 0, size = 0) {
    const s = Math.max(0.05, Math.min(1.5, strength));
    // Patlamanın boyu, en yakın yaratığın boyuna uyar
    let r = size || 8;
    let best = size ? 0 : 60;
    for (let i = 0; i < known.length; i++) {
      const d = len2(known[i].x - x, known[i].z - z);
      if (d < best) {
        best = d;
        r = known[i].radius;
      }
    }
    const V = Math.sqrt(G * r);
    const T = Math.sqrt(r / G);
    const amount = detail(x, y, z);
    if (amount <= 0) return;
    oneOff = true;
    const g = Math.max(y - r * 0.4, heightAt(x, z));
    for (let n = some((20 + 44 * s) * amount); n > 0; n--) {
      const a = rnd() * Math.PI * 2;
      const ring = 0.35 + 0.65 * rnd();
      const v = V * (0.45 + 0.85 * s) * ring;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const d = r * (0.5 + 0.8 * rnd());
      P[0] = x + ca * d;
      P[1] = g + r * 0.1;
      P[2] = z + sa * d;
      P[3] = ca * v + dirX * v * 0.8;
      P[4] = V * (0.25 + rnd() * 2.0 * s) * (1.25 - ring * 0.7);
      P[5] = sa * v + dirZ * v * 0.8;
      P[6] = (3.2 + rnd() * 4.2 * (0.6 + s)) * (0.7 + r / 24);
      P[7] = r * (0.18 + 0.24 * s * rnd()) * E[COARSE];
      P[8] = r * (0.5 + 0.9 * s * (0.4 + rnd())) * E[COARSE];
      P[9] = 0.15 + 0.16 * rnd();
      P[10] = 0;
      emit(PLUME);
    }
    for (let n = some((80 + 260 * s) * amount); n > 0; n--) {
      const a = rnd() * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const v = V * (0.25 + 1.0 * s) * (0.35 + 0.65 * rnd());
      const d = r * (0.4 + 0.9 * rnd());
      P[0] = x + ca * d;
      P[1] = g + r * 0.08;
      P[2] = z + sa * d;
      P[3] = ca * v + dirX * v;
      P[4] = V * (0.5 + 1.8 * s) * (0.2 + 0.8 * rnd());
      P[5] = sa * v + dirZ * v;
      P[6] = T * (1.3 + rnd() * 1.6 * (0.5 + s));
      P[7] = r * (0.06 + 0.16 * s * rnd() * rnd()) * E[COARSE];
      P[8] = r * (0.2 + 0.4 * s * rnd()) * E[COARSE];
      P[9] = 0.32 + 0.36 * rnd();
      P[10] = 0;
      emit(SHEET);
    }
    oneOff = false;
  }

  // Uzaktaki büyük kumulların sırtından kopan kat kat toz perdeleri
  let sheetDebt = 0;
  function crestSheets(dt, camera, focus) {
    sheetDebt = Math.min(40, sheetDebt + dt * (high ? 420 : 120));
    const e = camera.matrixWorld.elements;
    const l = len2(e[8], e[10]) || 1;
    const dx = -e[8] / l;
    const dz = -e[10] / l;
    for (; sheetDebt >= 1; sheetDebt--) {
      const far = 90 + 520 * rnd();
      const sideways = sym() * (30 + far * 0.75);
      const x = E[CX] + dx * far - dz * sideways;
      const z = E[CZ] + dz * far + dx * sideways;
      if (len2(x, z) > arenaRadius) continue;
      const h = heightAt(x, z);
      const down = h - heightAt(x + wx * 14, z + wz * 14);
      if (down < 3.4 || h - heightAt(x + wx * 4, z + wz * 4) < 0.35 || h < heightAt(x - wx * 5, z - wz * 5)) continue;
      const big = 0.8 + far / 420;
      P[0] = x - wx * 3;
      P[1] = h + 0.5 + rnd() * 1.6;
      P[2] = z - wz * 3;
      P[3] = wx * (9 + rnd() * 5);
      P[4] = 1.6 + rnd() * 2.6;
      P[5] = wz * (9 + rnd() * 5);
      P[6] = 3.0 + rnd() * 3.2;
      P[7] = (1.6 + rnd() * 1.8) * big;
      P[8] = (3.2 + rnd() * 4.5) * big;
      P[9] = 0.10 + rnd() * 0.12;
      P[10] = 0;
      emit(STREAM);
    }
  }

  // Ufalanan kemik ya da kule: boyu h, taban yarıçapı w olan sütundan çöken toz
  function crumble(x, y, z, h, w, dirX, dirZ) {
    const amount = detail(x, y, z);
    if (amount <= 0) return;
    oneOff = true;
    for (let n = some((40 + h * 2.6) * amount); n > 0; n--) {
      const up = rnd();
      const a = rnd() * Math.PI * 2;
      const puff = rnd() < 0.42;
      const v = 2 + rnd() * 7;
      P[0] = x + Math.cos(a) * w * rnd() * 1.4;
      P[1] = y + up * h;
      P[2] = z + Math.sin(a) * w * rnd() * 1.4;
      P[3] = dirX * (4 + rnd() * 12) + Math.cos(a) * v;
      P[4] = puff ? rnd() * 2.5 - 0.5 : -rnd() * 2;
      P[5] = dirZ * (4 + rnd() * 12) + Math.sin(a) * v;
      P[6] = puff ? 3 + rnd() * 4 : 1.2 + rnd() * 1.4;
      P[7] = (puff ? 1.2 + rnd() * 2 : 0.5 + rnd() * 0.9) * (0.7 + h / 45) * E[COARSE];
      P[8] = (puff ? 3 + rnd() * 5 : 1 + rnd() * 1.6) * (0.7 + h / 45) * E[COARSE];
      P[9] = puff ? 0.16 + rnd() * 0.16 : 0.40 + rnd() * 0.3;
      P[10] = 0;
      emit(puff ? PLUME : SHEET);
    }
    oneOff = false;
  }

  const ranges = Array.from({ length: 4 }, () => ({ start: 0, count: 0 }));
  function update(dt, { camera, focus, creatures }) {
    E[NOW] += dt;
    known = creatures;
    E[CX] = camera.position.x;
    E[CY] = camera.position.y;
    E[CZ] = camera.position.z;
    const away = len2(E[CX] - focus.x, E[CZ] - focus.z);
    material.uniforms.uTime.value = E[NOW];
    // Yakın açıda önümüzdeki ~260 m'nin görüş konisi açık kalır; uzak açıda yalnız odağın önü açılır
    const wide = step01(115, 210, away);
    material.uniforms.uClear.value.set(
      150 + (away * 0.55 - 150) * wide, 330 + (away * 1.1 - 330) * wide, 0.22 - 0.12 * wide, 0.78 - 0.30 * wide,
    );
    const step = Math.min(dt, 0.05);
    if (step > 0) {
      for (let q = 0; q < 2; q++) {
        rate[q] += (births[q] / step - rate[q]) * Math.min(1, step * 1.5);
        births[q] = 0;
        keep[q] = Math.min(1, ringSize[q] / (HOLD[q] * Math.max(1, rate[q])));
      }
      for (let i = 0; i < creatures.length && i < burrow.slots.length; i++) {
        const c = creatures[i];
        if (!c.alive || c.nodeCount < 3) continue;
        const bury = burrow.slots[i].bury;
        const amount = detail(c.x, c.y, c.z);
        if (amount > 0) {
          const b = bury[0];
          const on = (1 - step01(0.45, 0.95, b)) * (1 - step01(0.45, 0.95, -b));
          if (on > 0.02) bow(c, step, c.isPlayer, amount * on);
          bulge(c, bury, step, amount);
          curtains(c, bury, step, amount);
        }
        flanks(c, bury, step, c.isPlayer);
      }
      rings(step);
      const list = burrow.list;
      for (let i = 0; i < list.length; i++) {
        const k = list[i];
        mouth(k, step);
        if (k.emerge) shed(k, creatures[k.slot], step);
      }
      if (away < 260) crestStreams(step, camera, focus);
      crestSheets(step, camera, focus);
    }
    if (dirtyCount[0] + dirtyCount[1] > 0) {
      const list = buffer.updateRanges;
      list.length = 0;
      for (let q = 0; q < 2; q++) {
        const n = dirtyCount[q];
        if (!n) continue;
        const tail = Math.min(n, ringSize[q] - dirtyFrom[q]);
        const a = ranges[q * 2];
        a.start = (ringStart[q] + dirtyFrom[q]) * STRIDE;
        a.count = tail * STRIDE;
        list.push(a);
        if (n > tail) {
          const b = ranges[q * 2 + 1];
          b.start = ringStart[q] * STRIDE;
          b.count = (n - tail) * STRIDE;
          list.push(b);
        }
      }
      buffer.needsUpdate = true;
    }
  }

  return {
    update,
    burst,
    crumble,
    mesh,
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}
