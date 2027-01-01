// Ölçek işaretleri: eski yollar boyunca bez bayraklı direkler, yarı gömülü dev kaburgalar, kırık
// kerpiç kuleler ve kuş sürüleri. Yalnız görseldir. Yaratık değince direk devrilir, kemik ve kule
// ufalanır; hareket köşe gölgelendiricisinde "çarpma anı"ndan hesaplanır, CPU yalnız değmeyi yoklar.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { arenaUniform, atmosphereGLSL, glf, SUN_COLOR, SUN_INTENSITY } from './atmosphere.js';
import { heightGLSL } from './bake.js';
import { shockGLSL } from './shock.js';
import { WIDTH, taper } from './trails.js';
import { len2 } from './num.js';

const WHOLE = 1e9; // henüz yıkılmamış
const POLE = 0;
const RIB = 1;
const TOWER = 2;

function rng(seed) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// --- Parçalı yıkıntı ağları: her köşe kendi parçasının merkezini bilir ---
function chunkMesh() {
  const pos = [];
  const chunk = []; // merkez xyz, tohum
  const cut = []; // kırık üst kısım için sıra 0..1, renk
  const idx = [];
  return {
    // Halkalardan (eşit köşeli) kapalı bir parça
    loft(rings, seed, order, tone) {
      const c = [0, 0, 0];
      let n = 0;
      for (const ring of rings) for (const p of ring) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; n++; }
      const base = pos.length / 3;
      const m = rings[0].length;
      for (const ring of rings) for (const p of ring) {
        pos.push(p[0], p[1], p[2]);
        chunk.push(c[0] / n, c[1] / n, c[2] / n, seed);
        cut.push(order, tone);
      }
      for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < m; i++) {
        const a = base + j * m + i;
        const b = base + j * m + ((i + 1) % m);
        idx.push(a, a + m, b, b, a + m, b + m);
      }
      const top = base + (rings.length - 1) * m;
      for (let i = 1; i < m - 1; i++) idx.push(base, base + i, base + i + 1, top, top + i + 1, top + i);
    },
    geometry() {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aChunk', new THREE.Float32BufferAttribute(chunk, 4));
      g.setAttribute('aCut', new THREE.Float32BufferAttribute(cut, 2));
      g.setIndex(idx);
      return g;
    },
  };
}

// Birim boyda tek kaburga: kumdan çıkar, içe kıvrılıp sivrilir
function ribGeometry() {
  const r = rng(31);
  const mesh = chunkMesh();
  const pieces = 24;
  const sub = 1;
  const at = (u) => {
    const a = -0.22 + u * 1.72; // uçlar birleşmez: açık bir göğüs kafesi
    return [Math.cos(a) * (0.46 + 0.10 * u) + 0.06 * u * u, Math.sin(a) * (1 - 0.03 * u), 0.05 * Math.sin(u * 3)];
  };
  const ring = (u) => {
    const p = at(u);
    const q = at(Math.min(1.02, u + 0.01));
    const l = len2(q[0] - p[0], q[1] - p[1]);
    const nx = -(q[1] - p[1]) / l;
    const ny = (q[0] - p[0]) / l;
    const w = 0.052 * (1 - 0.86 * u * u) * (1 + 0.10 * Math.sin(u * 23)) + 0.003;
    return Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2;
      const c = Math.cos(a) * w;
      return [p[0] + nx * c, p[1] + ny * c, p[2] + Math.sin(a) * w * 1.6];
    });
  };
  for (let k = 0; k < pieces; k++) {
    const rings = [];
    for (let j = 0; j <= sub; j++) rings.push(ring((k + j / sub) / pieces));
    mesh.loft(rings, r(), (k + 0.5) / pieces, 0.98 + 0.04 * r());
  }
  return mesh.geometry();
}

// Metre biriminde kule: örgü sıraları, kırık tepe, dışarı uzanan kirişler
function towerGeometry(high) {
  const r = rng(77);
  const mesh = chunkMesh();
  const courses = high ? 19 : 12;
  const around = high ? 15 : 11;
  const H = 12;
  const rad = (y) => 3.6 - 1.35 * (y / H) + 0.25 * Math.cos((y / H) * 5);
  const phase = 0.6;
  for (let j = 0; j < courses; j++) {
    const y0 = (j / courses) * H - 1.2;
    const y1 = ((j + 1) / courses) * H - 1.2;
    for (let i = 0; i < around; i++) {
      const a0 = ((i + (j % 2) * 0.5) / around) * Math.PI * 2;
      const a1 = a0 + (Math.PI * 2) / around;
      const mid = (a0 + a1) / 2;
      const broken = 0.62 + 0.30 * Math.cos(mid - phase) + 0.10 * Math.sin(mid * 3); // kırığın eğik kenarı
      if ((j + 0.5) / courses > broken + (r() - 0.5) * 0.07) continue;
      const q = (j + 0.5) / courses;
      const wm = Math.cos(mid - 1.4) > 0.95 || Math.cos(mid - 4.3) > 0.95;
      if (q > 0.36 && q < 0.50 && wm) continue; // boş pencere
      const bulge = 1 + (r() - 0.5) * 0.030;
      const side = (y) => {
        const o = rad(y) * bulge;
        const n = o - 0.85;
        return [
          [Math.cos(a0) * o, y, Math.sin(a0) * o], [Math.cos(mid) * o * 1.02, y, Math.sin(mid) * o * 1.02], [Math.cos(a1) * o, y, Math.sin(a1) * o],
          [Math.cos(a1) * n, y, Math.sin(a1) * n], [Math.cos(a0) * n, y, Math.sin(a0) * n],
        ];
      };
      mesh.loft([side(y0), side(y1 + (r() - 0.5) * 0.10)], r(), 0, 0.97 + 0.06 * r());
    }
  }
  for (let k = 0; k < 7; k++) { // ahşap kirişler
    const a = k * 2.4 + 0.4;
    const y = 2.2 + (k % 3) * 2.1;
    if ((y + 1.2) / H > 0.55 + 0.3 * Math.cos(a - phase)) continue;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const end = (d) => [[-s * 0.13 + c * d, y - 0.13, c * 0.13 + s * d], [s * 0.13 + c * d, y - 0.13, -c * 0.13 + s * d], [c * d, y + 0.15, s * d]];
    mesh.loft([end(1.6), end(rad(y) + 0.7 + r() * 0.9)], r(), 0, 0.34);
  }
  return mesh.geometry();
}

// Direk ve bez: x, y birim; aPart: 0 direk, 1 bayrak, 2 küçük şerit
function poleGeometry(high) {
  const pos = [];
  const part = [];
  const idx = [];
  const base = (x, y, z, p, u, v) => { pos.push(x, y, z); part.push(p, u, v); return pos.length / 3 - 1; };
  const rows = [[-0.12, 1.15, 0], [0.4, 0.92, 0.012], [0.74, 0.78, -0.008], [1, 0.6, 0.006]];
  rows.forEach(([y, w, bend]) => {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      base(Math.cos(a) * w, y, Math.sin(a) * w, 0, bend, 0);
    }
  });
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < 5; i++) {
    const a = j * 5 + i;
    const b = j * 5 + ((i + 1) % 5);
    idx.push(a, a + 5, b, b, a + 5, b + 5);
  }
  const cloth = (p, nx, ny) => {
    const s = pos.length / 3;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) base(0, 0, 0, p, i / nx, j / ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = s + j * (nx + 1) + i;
      idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  };
  cloth(1, high ? 9 : 5, high ? 4 : 2);
  cloth(2, high ? 6 : 4, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 3));
  g.setIndex(idx);
  return g;
}

function birdGeometry() {
  // Gövde boyunca x, kanat z; aWing: kanat ucuna uzaklık
  const p = [
    [0.42, 0, 0, 0], [-0.10, 0.05, 0.07, 0], [-0.10, 0.05, -0.07, 0], [-0.52, 0, 0.09, 0], [-0.52, 0, -0.09, 0],
    [0.16, 0.03, 0.05, 0], [-0.14, 0.03, 0.05, 0], [0.12, 0.03, 0.46, 0.5], [-0.16, 0.03, 0.42, 0.5], [-0.12, 0.03, 0.95, 1],
    [0.16, 0.03, -0.05, 0], [-0.14, 0.03, -0.05, 0], [0.12, 0.03, -0.46, 0.5], [-0.16, 0.03, -0.42, 0.5], [-0.12, 0.03, -0.95, 1],
  ];
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p.flatMap((v) => v.slice(0, 3)), 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(p.map((v) => v[3]), 1));
  g.setIndex([0, 1, 2, 1, 3, 4, 1, 4, 2, 5, 6, 7, 6, 8, 7, 7, 8, 9, 10, 12, 11, 11, 12, 13, 12, 14, 13]);
  return g;
}

export function createMarkers({ scene, heightfield, land, tex, shock, dust, arenaRadius, high }) {
  const { heightAt } = heightfield;
  const R = rng(4021);
  const time = { value: 0 };
  const items = []; // { type, slot, x, z, y, r, h }
  const poles = []; // x, y, z, yön | boy, bez boyu, bez rengi, eğiklik
  const ribs = [];
  const towers = [];
  const roosts = [];

  const add = (list, type, x, z, r, h, a, b) => {
    const y = heightAt(x, z);
    items.push({ type, slot: list.length, x, z, y, r, h });
    list.push([x, y, z, a, ...b]);
  };
  const free = (x, z, gap) => {
    if (len2(x, z) > arenaRadius - 40) return false;
    for (const s of roosts) if (len2(s.x - x, s.z - z) < gap) return false;
    return true;
  };

  // --- Kaburga alanları: gömülü bir omurganın iki yanında, ortası yüksek kemerler ---
  const beds = high ? 5 : 4;
  for (let b = 0, tries = 0; b < beds && tries < 200; tries++) {
    const a = R() * Math.PI * 2;
    const d = 210 + R() * 600;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (!free(x, z, 380)) continue;
    roosts.push({ x, z });
    const yaw = R() * Math.PI * 2;
    const pairs = 4 + ((R() * 3) | 0);
    const tall = 38 + R() * 32;
    for (let i = 0; i < pairs; i++) {
      const u = pairs > 1 ? i / (pairs - 1) : 0.5;
      const h = Math.max(30, tall * (0.62 + 0.38 * Math.sin(Math.PI * (0.15 + 0.75 * u))));
      const s = (u - 0.5) * pairs * tall * 0.36;
      for (const side of [0, 1]) {
        if (R() < 0.20) continue; // eksik kemikler
        const px = x + Math.cos(yaw) * s;
        const pz = z + Math.sin(yaw) * s;
        // Kemer kendi merkezinden dışarı açılır; dokunma yeri kumdan çıktığı noktadır
        const face = yaw + Math.PI / 2 + side * Math.PI + (R() - 0.5) * 0.16;
        const broken = R() < 0.34 ? 0.35 + R() * 0.4 : 2;
        const y = heightAt(px, pz) - h * 0.10;
        const fx = px + Math.cos(face) * h * 0.5;
        const fz = pz + Math.sin(face) * h * 0.5;
        items.push({ type: RIB, slot: ribs.length, x: fx, z: fz, y, r: h * 0.05, h: h * 0.9 });
        ribs.push([px, y, pz, face, h, h * (0.94 + 0.12 * R()), h, broken]);
      }
    }
    b++;
  }

  // --- Kuleler: ikişer üçer, birbirine yaslanmış yıkıntılar ---
  const camps = high ? 5 : 4;
  for (let b = 0, tries = 0; b < camps && tries < 200; tries++) {
    const a = R() * Math.PI * 2;
    const d = 160 + R() * 700;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (!free(x, z, 260)) continue;
    roosts.push({ x, z });
    const n = 2 + ((R() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const s = 0.72 + 0.55 * (i === 0 ? 1 : R() * 0.7);
      const q = R() * Math.PI * 2;
      const o = i === 0 ? 0 : 11 + R() * 12;
      add(towers, TOWER, x + Math.cos(q) * o, z + Math.sin(q) * o, 3.6 * s, 9.5 * s, R() * Math.PI * 2, [s, s, s, 2]);
    }
    b++;
  }

  // --- Yollar: arenayı kesen kıvrımlı direk dizileri ---
  const routes = high ? 5 : 3;
  for (let k = 0; k < routes; k++) {
    const a = 0.5 + (k / routes) * Math.PI * 2 + R() * 0.7;
    const b = a + Math.PI * (0.72 + 0.4 * R());
    const ax = Math.cos(a) * 860;
    const az = Math.sin(a) * 860;
    const bx = Math.cos(b) * 860;
    const bz = Math.sin(b) * 860;
    const len = len2(bx - ax, bz - az);
    const bow = (R() - 0.5) * 520;
    const count = Math.floor(len / 46);
    for (let i = 0; i <= count; i++) {
      const u = i / count;
      const w = Math.sin(u * Math.PI) * bow + Math.sin(u * 9 + k) * 24;
      // Yolun yer yer silinmiş kısımları
      if (Math.sin(u * 13 + k * 2.1) > 0.45 || R() < 0.12) continue;
      const x = ax + (bx - ax) * u - ((bz - az) / len) * w + (R() - 0.5) * 7;
      const z = az + (bz - az) * u + ((bx - ax) / len) * w + (R() - 0.5) * 7;
      const h = 3 + R() * 3;
      add(poles, POLE, x, z, 0.4, h, R() * Math.PI * 2, [h, 1.3 + R() * 1.9, R(), 0.04 + R() * 0.16]);
    }
  }

  const total = items.length;
  const ix = new Float32Array(total);
  const iz = new Float32Array(total);
  const ir = new Float32Array(total);
  const downAt = new Float64Array(total).fill(WHOLE);
  items.forEach((it, i) => { ix[i] = it.x; iz[i] = it.z; ir[i] = it.r; });

  const attach = (geometry, list) => {
    const place = new Float32Array(list.length * 4);
    const shape = new Float32Array(list.length * 4);
    const fall = new Float32Array(list.length * 4);
    list.forEach((v, i) => {
      place.set(v.slice(0, 4), i * 4);
      shape.set(v.slice(4, 8), i * 4);
      fall[i * 4] = WHOLE;
    });
    geometry.setAttribute('iPlace', new THREE.InstancedBufferAttribute(place, 4));
    geometry.setAttribute('iShape', new THREE.InstancedBufferAttribute(shape, 4));
    const f = new THREE.InstancedBufferAttribute(fall, 4);
    f.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('iFall', f);
    geometry.instanceCount = list.length;
    return f;
  };

  const common = /* glsl */ `
${heightGLSL(heightfield)}
${shockGLSL}
uniform float uTime;
attribute vec4 iPlace; // konum, dönüş
attribute vec4 iShape;
attribute vec4 iFall;  // çarpma anı, yön xz, hız
const vec3 WINDV = vec3(${glf(Math.cos(WORLD.windAngle))}, 0.0, ${glf(Math.sin(WORLD.windAngle))});
vec3 turnY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c); }
vec3 spin(vec3 p, vec3 k, float a) { float c = cos(a); return p * c + cross(k, p) * sin(a) + k * dot(k, p) * (1.0 - c); }
float quakeAt(vec2 p) { float w; return uShocks > 0 ? kkShock(p, w).x : 0.0; }
`;
  const ruinCode = /* glsl */ `
  vec3 cen = aChunk.xyz * iShape.xyz;
  vec3 off = (position - aChunk.xyz) * iShape.xyz;
  vTone = aCut.y;
  // Doku bütün yüzeyde kesintisiz akar: parça sınırları ancak kopunca belli olur
  vec3 mk = position * iShape.xyz;
  vMark = vec2((mk.x + mk.z) * 0.11 + iPlace.x * 0.37, mk.y * 0.16);
  if (aCut.x > iShape.w) off *= 0.0;
  cen = turnY(cen, iPlace.w);
  off = turnY(off, iPlace.w);
  float age = uTime - iFall.x;
  if (age > 0.0) {
    // Dipteki parçalar önce kopar, üsttekiler dayanağı kalmayınca iner
    float sd = aChunk.w;
    vec3 rv = fract(vec3(sd * 17.3, sd * 41.7, sd * 73.1)) - 0.5;
    float t = max(age - cen.y * 0.012 - sd * 0.22, 0.0);
    float vy = 1.5 + iFall.w * 0.10 * (0.4 + sd);
    vec3 v = vec3(iFall.y, 0.0, iFall.z) * iFall.w * (0.18 + 0.50 * sd) + rv * vec3(9.0, 0.0, 9.0);
    float land = (vy + sqrt(vy * vy + 18.8 * max(cen.y, 0.1))) / 9.4;
    float tf = min(t, land);
    cen += v * tf;
    cen.y += vy * tf - 4.7 * tf * tf;
    off = spin(off, normalize(rv + vec3(0.01, 0.2, 0.0)), tf * (0.6 + 2.6 * sd));
    // Yere inen parça kuma gömülür
    vec2 g = iPlace.xz + cen.xz;
    float size = length(off);
    cen.y = max(cen.y, kkHeight(g) - iPlace.y - (t - land) * 0.35 - 0.4 * size);
    // Kopan parça havada dağılır: köşeleri yenir, küçülür, geriye toz ve moloz kalır
    float worn = smoothstep(0.0, 0.9 + 0.7 * sd, t);
    vec3 jag = fract(sin(position * 57.0 + sd * 91.0) * vec3(431.7, 217.3, 713.1));
    off *= mix(vec3(1.0), (0.07 + 0.42 * sd * sd) * (0.45 + 0.9 * jag), worn);
    off *= 1.0 - smoothstep(5.0, 15.0, t - land);
    off *= smoothstep(5.0, 16.0, distance(cameraPosition, iPlace.xyz + cen)); // kameranın dibinden dev blok geçmez
  }
  vec3 transformed = iPlace.xyz + cen + off;
  transformed.y += quakeAt(iPlace.xz) * 0.8;`;
  const poleCode = /* glsl */ `
  float H = iShape.x, age = uTime - iFall.x;
  float far = distance(cameraPosition, iPlace.xyz);
  vec3 p;
  vMark = aPart.yz;
  vTone = aPart.x < 0.5 ? -1.0 : iShape.z;
  float down = age > 0.0 ? min(age * age * 2.4, 1.0) : 0.0;
  float bounce = age > 0.0 ? 0.10 * abs(sin(max(age - 0.65, 0.0) * 7.0)) * exp(-max(age - 0.65, 0.0) * 4.0) : 0.0;
  vec3 crook = vec3(cos(iPlace.w), 0.0, sin(iPlace.w));
  if (aPart.x < 0.5) {
    // Uzakta bir pikselden ince kalmaz
    float w = max(0.075, far * 0.00055);
    p = vec3(position.x * w, position.y * H, position.z * w) + crook * aPart.y * H * 1.6;
  } else {
    float strip = step(1.5, aPart.x), u = aPart.y, v = aPart.z;
    float L = iShape.y * mix(1.0, 0.75, strip), wide = mix(0.95, 0.12, strip);
    float ph = uTime * 6.5 + iPlace.w * 9.0;
    float wave = sin(u * 7.0 - ph + v * 1.2) * 0.16 + sin(u * 13.0 - ph * 1.7) * 0.05;
    vec3 side = vec3(-WINDV.z, 0.0, WINDV.x);
    float sag = u * u * L * (0.22 + 0.10 * sin(uTime * 0.9 + iPlace.w * 5.0));
    p = vec3(0.0, H * mix(0.97, 0.72, strip) - v * wide * (1.0 - 0.25 * u) - sag, 0.0) + crook * 0.006 * H;
    p += WINDV * u * L * 0.96 + side * wave * L * 0.5 * smoothstep(0.0, 0.35, u);
    p = mix(p, vec3(0.0, p.y, 0.0) + side * v * wide * 0.8 + WINDV * u * L, down); // yere serilir
  }
  vec3 lean = normalize(vec3(crook.z, 0.0, -crook.x));
  p = spin(p, lean, iShape.w);
  vec3 dir = vec3(iFall.y, 0.0, iFall.z);
  p = spin(p, normalize(vec3(dir.z, 0.0, -dir.x) + vec3(0.0, 0.0, 1e-5)), (1.50 - bounce) * down);
  vec3 transformed = iPlace.xyz + p;
  if (age > 0.0) transformed.y -= smoothstep(4.0, 13.0, age) * 0.9;
  transformed.y += quakeAt(iPlace.xz);`;

  // Yerleşik malzeme: ışık, gölge ve sis oyunun geri kalanıyla aynı
  const uniforms = { uHeight: { value: land.height }, uTime: time, uMarkNoise: { value: tex.noise }, ...shock.uniforms };
  const materials = [];
  function build(name, geometry, code, attrs, color, colorCode, side) {
    const vary = 'varying float vTone;\nvarying vec2 vMark;\n';
    const inject = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = common + attrs + vary + sh.vertexShader.replace('#include <begin_vertex>', code);
    };
    const mat = new THREE.MeshLambertMaterial({ color, side, flatShading: true });
    mat.onBeforeCompile = (sh) => {
      inject(sh);
      // Aydınlatma yüz eğiminden gelir; bu normal yalnız gölge kaydırması içindir (kendini gölgeleme beneği olmasın)
      sh.vertexShader = sh.vertexShader.replace('#include <beginnormal_vertex>', name === 'direk'
        ? 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);'
        : 'vec3 objectNormal = normalize(turnY((position - aChunk.xyz) * iShape.xyz * vec3(1.0, 0.2, 1.0) + vec3(1e-4), iPlace.w)) * 2.5;');
      sh.fragmentShader = 'uniform sampler2D uMarkNoise;\n' + vary + sh.fragmentShader.replace('#include <color_fragment>', colorCode);
    };
    mat.customProgramCacheKey = () => 'kk-' + name;
    const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
    depth.onBeforeCompile = (sh) => {
      inject(sh);
      sh.fragmentShader = 'uniform sampler2D uMarkNoise;\n' + vary + sh.fragmentShader;
    };
    depth.customProgramCacheKey = () => 'kk-derinlik-' + name;
    materials.push(mat, depth);
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }
  const group = new THREE.Group();
  group.name = 'isaret';
  const ruinAttrs = 'attribute vec4 aChunk;\nattribute vec2 aCut;\n';
  const wear = 'float wn = texture2D(uMarkNoise, vMark).r * 0.7 + texture2D(uMarkNoise, vMark * 5.3).b * 0.5;\n';
  const poleGeo = poleGeometry(high);
  const ribGeo = ribGeometry();
  const towerGeo = towerGeometry(high);
  const falls = [attach(poleGeo, poles), attach(ribGeo, ribs), attach(towerGeo, towers)];
  group.add(
    build('direk', poleGeo, poleCode, 'attribute vec3 aPart;\n', 0xffffff, /* glsl */ `
  if (vTone < 0.0) diffuseColor.rgb = vec3(0.150, 0.095, 0.060);
  else {
    // Yıpranmış bez: serbest kenarı lime lime, rengi solmuş
    vec4 cn = texture2D(uMarkNoise, vMark * vec2(0.35, 0.22) + vTone * 7.1);
    float rag = vMark.x + (cn.b - 0.5) * 0.7 + (texture2D(uMarkNoise, vec2(vTone * 3.0, vMark.y * 0.9)).b - 0.5) * 0.9;
    if (rag > 0.92 || cn.r * 0.6 + cn.b * 0.5 < 0.27 + 0.10 * vMark.x) discard;
    vec3 dye = vTone < 0.34 ? vec3(0.62, 0.52, 0.38) : vTone < 0.67 ? vec3(0.115, 0.165, 0.285) : vec3(0.55, 0.33, 0.10);
    diffuseColor.rgb = mix(dye, vec3(0.62, 0.50, 0.36), 0.18 + 0.35 * cn.g) * (0.75 + 0.4 * cn.r);
  }`, THREE.DoubleSide),
    build('kaburga', ribGeo, ruinCode, ruinAttrs, 0xffffff, wear + /* glsl */ `
  diffuseColor.rgb = mix(vec3(0.56, 0.46, 0.33), vec3(0.30, 0.20, 0.13), smoothstep(0.50, 0.85, wn)) * vTone;`, THREE.FrontSide),
    build('kule', towerGeo, ruinCode, ruinAttrs, 0xffffff, wear + /* glsl */ `
  // Kerpiç sıraları: ince derz ve şaşırtmalı dizilim, rüzgârla yer yer silinmiş
  float line = vMark.y * 15.0, row = fract(line);
  float brick = fract(vMark.x * 11.0 + floor(line) * 0.5);
  row = min(row, 0.18 * step(0.06, brick) + row * step(0.06, brick)) + smoothstep(0.55, 0.75, wn);
  diffuseColor.rgb = mix(vec3(0.46, 0.275, 0.150), vec3(0.33, 0.185, 0.095), smoothstep(0.4, 0.8, wn)) * vTone * (0.80 + 0.20 * smoothstep(0.0, 0.18, row));`, THREE.DoubleSide),
  );
  scene.add(group);

  // --- Kuşlar ---
  const FLOCKS = high ? 3 : 2;
  const PER = high ? 34 : 20;
  const FLY = 30; // s, sonra uzakta yeniden konarlar
  const birdGeo = birdGeometry();
  const seeds = new Float32Array(FLOCKS * PER * 4);
  for (let i = 0; i < FLOCKS * PER; i++) seeds.set([(i / PER) | 0, R(), R(), R()], i * 4);
  birdGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  birdGeo.instanceCount = FLOCKS * PER;
  const flock = Array.from({ length: FLOCKS }, () => new THREE.Vector4(0, 0, WHOLE, 0)); // x, z, kalkış anı, kaçış yönü
  const birdMat = new THREE.ShaderMaterial({
    uniforms: {
      uHeight: { value: land.height },
      uTime: time,
      uKkArena: arenaUniform,
      uFlock: { value: flock },
      uSun: { value: new THREE.Color().copy(SUN_COLOR).multiplyScalar(SUN_INTENSITY / Math.PI) },
    },
    vertexShader: /* glsl */ `
#include <common>
${heightGLSL(heightfield)}
${atmosphereGLSL()}
attribute float aWing;
attribute vec4 aSeed;
uniform vec4 uFlock[${FLOCKS}];
uniform float uTime;
varying vec3 vP;
varying vec4 vFog;
// Kalkış: önce dağınık fırlar, sonra ortak bir dönen halkaya katılıp yükselerek uzaklaşır
vec3 path(vec4 F, vec3 rest, float t) {
  float R = 15.0 + 26.0 * aSeed.z + t * 1.3;
  float a = aSeed.y * 6.2831853 + t * (15.0 / R) * 1.1;
  float gone = max(t - 13.0, 0.0);
  vec2 away = vec2(cos(F.w), sin(F.w));
  vec2 c = F.xy + away * (t * 3.2 + gone * gone * 0.55);
  float up = (24.0 + 30.0 * aSeed.w) * (1.0 - exp(-t * 0.28)) + 6.0 * sin(t * 0.5 + aSeed.y * 6.0) * min(t * 0.1, 1.0) + gone * 2.5;
  vec3 ring = vec3(c.x + cos(a) * R, rest.y + up, c.y + sin(a) * R);
  return mix(rest + vec3(away.x * t * 5.0, t * 5.5, away.y * t * 5.0), ring, smoothstep(0.0, 5.0, t));
}
void main() {
  vec4 F = uFlock[int(aSeed.x + 0.5)];
  float ra = aSeed.y * 6.2831853, rr = 4.0 + 20.0 * sqrt(aSeed.z);
  vec3 rest = vec3(F.x + cos(ra) * rr, 0.0, F.y + sin(ra) * rr);
  rest.y = kkHeight(rest.xz) + 0.35;
  float t = uTime - F.z - aSeed.w * 1.4;
  vec3 pos = rest, dir = vec3(cos(aSeed.w * 40.0), 0.0, sin(aSeed.w * 40.0));
  float flap = 1.25; // konarken kanat kapalı
  float tuck = 0.25;
  if (t > 0.0) {
    pos = path(F, rest, t);
    dir = normalize(path(F, rest, t + 0.08) - pos + vec3(1e-4, 0.0, 0.0));
    float glide = smoothstep(0.55, 0.85, sin(t * 0.7 + aSeed.y * 20.0)) * step(4.0, t);
    flap = mix(sin(t * (9.0 + 3.0 * aSeed.z) + aSeed.y * 30.0) * 0.85, 0.16, glide);
    tuck = 1.0;
  }
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), dir) + vec3(0.0, 0.0, 1e-5));
  vec3 up = cross(dir, rt);
  float k = 1.05 + 0.35 * aSeed.z;
  float z = position.z * tuck;
  vP = pos + (dir * position.x + rt * z * cos(flap * aWing) + up * (position.y + abs(z) * sin(flap) * (0.6 + 0.6 * aWing))) * k;
  float scale = smoothstep(0.0, 1.5, uTime) * (1.0 - smoothstep(${glf(FLY - 4)}, ${glf(FLY)}, t));
  vP = mix(pos, vP, scale);
  vFog = kkFog(cameraPosition, vP - cameraPosition);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
    fragmentShader: /* glsl */ `
${atmosphereGLSL()}
uniform vec3 uSun;
varying vec3 vP;
varying vec4 vFog;
void main() {
  vec3 N = normalize(cross(dFdx(vP), dFdy(vP)));
  vec3 col = vec3(0.060, 0.052, 0.050) * (uSun * abs(dot(N, KK_SUN)) * 0.9 + vec3(0.55));
  gl_FragColor = vec4(mix(col, vFog.rgb, vFog.a), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    side: THREE.DoubleSide,
  });
  const birds = new THREE.Mesh(birdGeo, birdMat);
  birds.name = 'kuslar';
  birds.frustumCulled = false;
  scene.add(birds);

  // --- Yoklama ---
  const fwd = new THREE.Vector3();
  let frame = 0;
  function hit(i, c, node, now) {
    const it = items[i];
    const sp = c.spine;
    const o = node * 3;
    const fx = Math.cos(c.heading);
    const fz = Math.sin(c.heading);
    // İtiş: gövdenin gidişi ile gövde ekseninden dışa doğru yönün karışımı
    let dx = ix[i] - sp[o];
    let dz = iz[i] - sp[o + 2];
    const l = len2(dx, dz) || 1;
    dx = dx / l + fx * 0.9;
    dz = dz / l + fz * 0.9;
    const m = len2(dx, dz) || 1;
    const f = falls[it.type];
    f.array[it.slot * 4] = now;
    f.array[it.slot * 4 + 1] = dx / m;
    f.array[it.slot * 4 + 2] = dz / m;
    f.array[it.slot * 4 + 3] = c.speed;
    f.needsUpdate = true;
    downAt[i] = now;
    if (it.type !== POLE) dust.crumble(it.x, it.y, it.z, it.h, it.type === TOWER ? it.r * 1.2 : it.h * 0.10, dx / m, dz / m);
  }

  function settle(k, camera, creatures, now) {
    // Sürü, bakandan ve yaratıklardan uzak bir yıkıntıya konar
    let best = -1;
    let bs = -1;
    for (let i = 0; i < roosts.length; i++) {
      const s = roosts[i];
      let d = len2(s.x - camera.position.x, s.z - camera.position.z);
      if (d < 330) continue;
      for (let j = 0; j < creatures.length; j++) if (creatures[j].alive) d = Math.min(d, len2(s.x - creatures[j].x, s.z - creatures[j].z) * 1.5);
      for (let j = 0; j < FLOCKS; j++) if (j !== k && len2(flock[j].x - s.x, flock[j].y - s.z) < 60) d = 0;
      d *= 0.6 + R() * 0.8;
      if (d > bs) {
        bs = d;
        best = i;
      }
    }
    if (best < 0) return;
    flock[k].set(roosts[best].x + (R() - 0.5) * 30, roosts[best].z + (R() - 0.5) * 30, WHOLE, 0);
  }

  let settled = false;
  function update(dt, now, camera, creatures) {
    time.value = now;
    frame++;
    if (!settled) {
      settled = true;
      for (let k = 0; k < FLOCKS; k++) settle(k, camera, creatures, now);
    }
    for (let ci = 0; ci < creatures.length; ci++) {
      const c = creatures[ci];
      if (!c.alive) continue;
      const last = c.nodeCount - 1;
      const sp = c.spine;
      // Ön düğümler her karede, gövdenin geri kalanı sırayla
      for (let n = 0; n <= last; n++) {
        if (n > 7 && (n + frame) % 7 !== 0) continue;
        const b = c.bury ? c.bury[n] : 0;
        if (b > 0.8) continue;
        const x = sp[n * 3];
        const z = sp[n * 3 + 2];
        const w = c.radius * WIDTH * (n > 7 ? taper(n / last) : 1);
        for (let i = 0; i < total; i++) {
          const dx = ix[i] - x;
          if (dx > 40 || dx < -40) continue;
          const dz = iz[i] - z;
          const rr = w + ir[i];
          if (dx * dx + dz * dz > rr * rr || downAt[i] !== WHOLE) continue;
          if (sp[n * 3 + 1] - c.radius * 0.8 > items[i].y + items[i].h) continue; // üstünden aştı
          hit(i, c, n, now);
        }
      }
      // Kuşlar yaklaşan devi çok önceden sezer
      for (let k = 0; k < FLOCKS; k++) {
        const F = flock[k];
        if (F.z !== WHOLE) continue;
        const d = len2(c.x - F.x, c.z - F.y);
        if (d < 95 + c.radius * 6) {
          F.z = now;
          F.w = Math.atan2(F.y - c.z, F.x - c.x) + (R() - 0.5) * 1.2;
        }
      }
    }
    // Sarsıntı halkası da ürkütür
    for (let s = 0; s < shock.count; s++) {
      for (let k = 0; k < FLOCKS; k++) {
        const F = flock[k];
        const d = len2(shock.A[s].x - F.x, shock.A[s].y - F.y);
        if (F.z === WHOLE && d < shock.A[s].z && d < shock.B[s].y * 0.6) {
          F.z = now;
          F.w = Math.atan2(F.y - shock.A[s].y, F.x - shock.A[s].x);
        }
      }
    }
    for (let k = 0; k < FLOCKS; k++) if (flock[k].z !== WHOLE && now - flock[k].z > FLY + 2) settle(k, camera, creatures, now);

    // Yıkılanlar uzakta, bakılmayan yerde sessizce geri gelir (karede bir işaret yoklanır)
    const i = frame % total;
    if (downAt[i] !== WHOLE && now - downAt[i] > 45) {
      camera.getWorldDirection(fwd);
      const dx = ix[i] - camera.position.x;
      const dz = iz[i] - camera.position.z;
      const d = len2(dx, dz);
      let clear = d > 900 || (d > 380 && dx * fwd.x + dz * fwd.z < 0);
      for (let ci = 0; clear && ci < creatures.length; ci++) {
        const c = creatures[ci];
        for (let n = 0; c.alive && n < c.nodeCount; n += 3) {
          if (len2(c.spine[n * 3] - ix[i], c.spine[n * 3 + 2] - iz[i]) < 120) { clear = false; break; }
        }
      }
      if (clear) {
        const f = falls[items[i].type];
        f.array[items[i].slot * 4] = WHOLE;
        f.needsUpdate = true;
        downAt[i] = WHOLE;
      }
    }
  }

  return {
    update,
    items,
    flock,
    dispose() {
      scene.remove(group, birds);
      for (const g of [poleGeo, ribGeo, towerGeo, birdGeo]) g.dispose();
      for (const m of materials) m.dispose();
      birdMat.dispose();
    },
  };
}
