// Küçük kabuk plakaları: her birinin menteşesi, çapaların kaldırdığı öbek, altındaki katlanmış deri ve kenar.
import * as THREE from 'three';

// Gövde kesiti ve plaka dizilimi blender/kk/segment.py ile aynıdır (yarıçap birimi; y yukarı, z sağ)
const section = (phi) => {
  const s = Math.sin(phi), c = Math.cos(phi);
  return [0.80 * Math.abs(c) ** 0.92 * Math.sign(c), 1.25 * Math.abs(s) ** 0.88 * Math.sign(s)];
};
const ROWS = 4, COLS = 8, WIDTH = 0.235, OVER = 1.10;
const ROW_X = [-0.400, -0.200, 0.000, 0.200];
const LIP = 0.48; // öndeki sıranın dudağı
const ARC = [0];
const DPHI = 2.2 / 800;
for (let i = 1, a = section(0); i <= 800; i++) { const b = section(i * DPHI); ARC.push(ARC[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); a = b; }
function phiAt(arc) {
  const a = Math.abs(arc);
  let i = 0; while (i < 799 && ARC[i + 1] < a) i++;
  return Math.sign(arc) * (i + (a - ARC[i]) / (ARC[i + 1] - ARC[i])) * DPHI;
}
const linear = (xs, ys, x) => { let i = 0; while (i < xs.length - 2 && x > xs[i + 1]) i++; const t = Math.min(1, Math.max(0, (x - xs[i]) / (xs[i + 1] - xs[i]))); return ys[i] + (ys[i + 1] - ys[i]) * t; };
const swell = (x, arc) => linear([-.44, -.26, -.05, .15, .32, .50], [-.150, -.055, .040, .066, .050, .022], x) * (1 - 0.35 * Math.exp(-((arc / 0.55) ** 2)));
// Yüzeyde nokta ve dış normal: [y, z, ny, nz]
function skinAt(arc, h) {
  const phi = phiAt(arc), [y, z] = section(phi), a = section(phi - 0.004), b = section(phi + 0.004);
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]), ny = (b[1] - a[1]) / l, nz = -(b[0] - a[0]) / l;
  return [y + ny * h, z + nz * h, ny, nz];
}
const hingeOf = (row, arc) => { const x = ROW_X[row] + 0.03; return [x, ...skinAt(arc, swell(x, arc) - 0.05)]; };

// Çapanın tuttuğu plaka: öndeki sırada, sırttan yana üçüncü. İki komşusu onunla birlikte biraz oynar
const MAIN = 3, NEIGHBOUR = 0.45;
const MAIN_ARC = MAIN * WIDTH;
const H0 = hingeOf(ROWS - 1, MAIN_ARC);
// Sağ plaka için: menteşe noktası, dış normal ve teğet. Sol plakada z aynalanır. Serbest dudak BAŞA bakar (+x)
export const HINGE = { x: H0[0], y: H0[1], z: H0[2], ny: H0[3], nz: H0[4], ty: -H0[4], tz: H0[3] };
// Öbeğin açısal sınırları (ShellMap'in açısı: atan2(z / 1.25, y / 0.8))
const angleOf = (arc) => { const [y, z] = section(phiAt(arc)); return Math.atan2(z / 1.25, y / 0.8); };
const T_IN = angleOf(MAIN_ARC - WIDTH * 0.52), T_OUT = angleOf(MAIN_ARC + WIDTH * 0.52);
const T_IN2 = angleOf(MAIN_ARC - WIDTH * 1.52), T_OUT2 = angleOf(MAIN_ARC + WIDTH * 1.52);
export const onMain = (t) => { const a = Math.abs(t); return a > T_IN && a < T_OUT; };
// Komşu plakaların payı, yüzeyden yükselme olarak (yarıçap)
export const besideMain = (x, t, open) => { const a = Math.abs(t); return x > HINGE.x && a > T_IN2 && a < T_OUT2 ? NEIGHBOUR * open * (x - HINGE.x) : 0; };
// Dönüşte dış yandaki bütün plakalar aralanır (gölgelendiricideki kkFlare ile aynı)
export const flare = (ky, side) => Math.min(0.13, 0.45 * Math.max(0, -ky * side));

export const HINGE_GLSL = /* glsl */ `
attribute float aPlate; // çapanın kaldırdığı öbek: işaret yan (-1 sol, +1 sağ), büyüklük menteşeye uyma payı
attribute vec4 aHinge;  // plakanın menteşesi (x, y, z) ve dış normalinin açısı; y = z = 0: menteşe yok
attribute vec3 iOpen;   // sol ve sağ öbeğin açısı (radyan), bütün plakaların zangırdama genliği
uniform float uTime;
vec3 kkSwing(vec3 v, float a) {
  float c = cos(a), k = sin(a);
  vec3 N = vec3(0.0, cos(aHinge.w), sin(aHinge.w)), T = vec3(0.0, -N.z, N.y);
  float n = dot(v, N);
  return vec3(v.x * c - n * k, 0.0, 0.0) + N * (n * c + v.x * k) + T * dot(v, T);
}
float kkAngle() {
  float a = (aPlate < 0.0 ? iOpen.x : iOpen.y) * abs(aPlate);
#ifndef KK_FLAP
  a += min(0.13, 0.45 * max(0.0, -iBend.x * sign(aHinge.z))) * smoothstep(0.05, 0.5, abs(aHinge.z));
  a += iOpen.z * (1.0 - abs(aPlate)) * (0.5 + 0.5 * sin(uTime * 27.0 + aHinge.x * 19.0 + aHinge.z * 41.0));
#endif
  return a;
}
bool kkHinged() { return aHinge.y != 0.0 || aHinge.z != 0.0; }
vec3 kkHinge(vec3 p) { return kkHinged() ? kkSwing(p - aHinge.xyz, kkAngle()) + aHinge.xyz : p; }
`;

// Aynı dönüşümün CPU karşılığı, çapanın plakası için. dir: yalnız yön döner
export function hinge(out, x, y, z, side, angle, dir = false) {
  const c = Math.cos(angle), k = Math.sin(angle);
  const Ny = HINGE.ny, Nz = side * HINGE.nz, Ty = HINGE.ty, Tz = side * HINGE.tz;
  const px = dir ? x : x - HINGE.x, py = dir ? y : y - HINGE.y, pz = dir ? z : z - side * HINGE.z;
  const n = py * Ny + pz * Nz, t = py * Ty + pz * Tz, m = n * c + px * k;
  out[0] = px * c - n * k; out[1] = Ny * m + Ty * t; out[2] = Nz * m + Tz * t;
  if (!dir) { out[0] += HINGE.x; out[1] += HINGE.y; out[2] += side * HINGE.z; }
  return out;
}
// hinge'in tersi (nokta için)
export const unhinge = (out, x, y, z, side, angle) => hinge(out, x, y, z, side, -angle);

export const GRIP = 0.020; // çapanın tuttuğu yerde kenar kalınlığı (yarıçap)
const THICK = 0.040;

// Atlas hücresinden plakanın sırası, sütunu ve plaka içi (U, V). glTF'de v ters. Döner: deri ise null
function tileOf(u, v) {
  if (v > 0.895) return null;
  const a = ((u - (u < 0.5 ? 0.004 : 0.504)) / 0.492) * ROWS, b = ((1 - v - 0.110) / 0.885) * COLS;
  const row = Math.min(ROWS - 1, Math.max(0, Math.floor(a))), col = Math.min(COLS - 1, Math.max(0, Math.floor(b)));
  return { row, col, U: (a - row - 0.012) / 0.976, V: (b - col - 0.012) / 0.976 };
}

// Halka ağına aPlate ve aHinge özniteliklerini ekler; iki yandaki çapa plakasının serbest kenar noktasını döndürür
export function markPlates(g) {
  const uv = g.attributes.uv, p = g.attributes.position;
  const a = new Float32Array(p.count), h = new Float32Array(p.count * 4);
  const best = [[9, 9], [9, 9]], pick = [[0, 0], [0, 0]];
  const hinges = new Map();
  for (let i = 0; i < p.count; i++) {
    const t = tileOf(uv.getX(i), uv.getY(i));
    if (!t) continue;
    const mid = t.col === 0 && t.row % 2 === 1, side = mid ? 0 : p.getZ(i) < 0 ? -1 : 1;
    const key = t.row * 100 + t.col * 10 + side + 1;
    if (!hinges.has(key)) {
      const q = hingeOf(t.row, side * (t.col + (t.row % 2 === 0 ? 0.5 : 0)) * WIDTH);
      hinges.set(key, [q[0], q[1], q[2], Math.atan2(q[4], q[3])]);
    }
    h.set(hinges.get(key), i * 4);
    if (t.row !== ROWS - 1 || !side || Math.abs(t.col - MAIN) > 1) continue;
    a[i] = side * (t.col === MAIN ? 1 : NEIGHBOUR);
    if (t.col !== MAIN) continue;
    const s = side < 0 ? 0 : 1;
    for (let k = 0; k < 2; k++) { // üst çizgi (U = 0.92) ve kalınlığın altı (U = 0.96)
      const d = Math.abs(t.U - (k ? 0.96 : 0.92)) * 6 + Math.abs(t.V - 0.5);
      if (d < best[s][k]) { best[s][k] = d; pick[s][k] = i; }
    }
    // Çapaların yüzyıllardır aşındırdığı yer: kenarın kalınlığı orada GRIP'e iner
    if (t.U < 0.94) continue;
    const k = (THICK - GRIP) * Math.exp(-(((t.V - 0.5) / 0.20) ** 2));
    p.setY(i, p.getY(i) + HINGE.ny * k); p.setZ(i, p.getZ(i) + side * HINGE.nz * k);
  }
  p.needsUpdate = true;
  g.setAttribute('aPlate', new THREE.BufferAttribute(a, 1));
  g.setAttribute('aHinge', new THREE.BufferAttribute(h, 4));
  return pick.map((q) => [0, 1, 2].map((k) => (p.getComponent(q[0], k) + p.getComponent(q[1], k)) / 2));
}

// Kalkan plakanın altı: gövdeden menteşeye, oradan plakanın iç yüzüne katlanan tek parça kösele deri
export function flapGeometry() {
  const NS = 18, NP = 13, W = WIDTH * OVER * 0.94;
  const pos = [], uv = [], plate = [], hinges = [], idx = [];
  const fold = (x) => -0.085 - 0.090 * Math.exp(-(((x - 0.42) / 0.20) ** 2)); // segment.py: boğum arası deri
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= NS; i++) {
      const s = i / NS, back = s < 0.5; // 0 gövdede ön uç .. 0.5 kat yeri .. 1 plakanın iç yüzü
      const f = back ? s * 2 : (1 - s) * 2; // 0 ön .. 1 menteşe
      const x = (back ? LIP - 0.01 : LIP - 0.055) + (HINGE.x + 0.01 - (back ? LIP - 0.01 : LIP - 0.055)) * f ** 1.4;
      for (let j = 0; j <= NP; j++) {
        const v = j / NP, arc = MAIN_ARC + (v - 0.5) * W * (back ? 1 : 0.92);
        const rim = Math.min(1, Math.min(v, 1 - v) * 6, f * 5 + 0.1); // kenarlar gövdeye gömülür, dil gibi sarkmaz
        const rib = Math.abs(Math.sin(v * Math.PI * 4.5 + Math.sin(f * 4.0) * 0.5)) ** 0.7; // boyuna kas demetleri
        const ui = Math.min(1, Math.max(0, (x - ROW_X[ROWS - 1]) / (LIP - ROW_X[ROWS - 1])));
        const h = back ? fold(x) + 0.030 + 0.016 * rib * Math.sin(Math.PI * f) - 0.05 * (1 - rim) ** 2
          : swell(x, arc) - 0.040 + 0.085 * ui ** 0.85 - THICK - 0.010 - 0.010 * rib * Math.sin(Math.PI * f);
        const k = Math.min(1, f ** 5), [y, z] = skinAt(arc, h * (1 - k) - 0.055 * k);
        pos.push(x, y, side * z);
        plate.push(side * (back ? 0.5 * f ** 6 : 1 - 0.5 * f ** 6));
        hinges.push(HINGE.x, HINGE.y, side * HINGE.z, Math.atan2(side * HINGE.nz, HINGE.ny));
        uv.push(0.02 + 0.44 * (0.10 + 0.32 * v) + (side > 0 ? 0.5 : 0), 1 - (0.008 + 0.088 * (back ? f : 1 - 0.8 * f)));
      }
    }
    for (let i = 0; i < NS; i++) {
      for (let j = 0; j < NP; j++) {
        const a = base + i * (NP + 1) + j, b = a + 1, c = a + NP + 1, d = c + 1;
        if (side > 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
      }
    }
  }
  // Normaller açık durumda hesaplanır, sonra menteşe payı kadar geri döndürülür
  const A = 0.7, tmp = [0, 0, 0];
  const g = new THREE.BufferGeometry();
  const open = new Float32Array(pos.length);
  for (let i = 0; i < plate.length; i++) {
    const s = Math.sign(hinges[i * 4 + 2]);
    hinge(tmp, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], s, A * Math.abs(plate[i]));
    open.set(tmp, i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(open, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Yön denetimi: gövdedeki parçanın normali dışa bakmalı
  const n = g.attributes.normal;
  const probe = 2 * (NP + 1) + 8;
  const flip = n.getY(probe) < 0;
  if (flip) for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = t; }
  for (let i = 0; i < plate.length; i++) {
    const s = Math.sign(hinges[i * 4 + 2]), q = flip ? -1 : 1;
    hinge(tmp, n.getX(i) * q, n.getY(i) * q, n.getZ(i) * q, s, -A * Math.abs(plate[i]), true);
    n.setXYZ(i, tmp[0], tmp[1], tmp[2]);
  }
  g.setIndex(idx);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aPlate', new THREE.Float32BufferAttribute(plate, 1));
  g.setAttribute('aHinge', new THREE.Float32BufferAttribute(hinges, 4));
  return g;
}

// Kabuğun gerçek yüzeyi: (x, açı) ızgarasında merkezden uzaklık oranı. Botlar, zincir ve döküntüler buna basar.
const X0 = -0.62, X1 = 0.92, NX = 110, T0 = -1.45, T1 = 1.45, NT = 190;
export class ShellMap {
  constructor(g) {
    this.d = new Float32Array(NX * NT);
    const p = g.attributes.position, ix = g.index;
    const v = [0, 1, 2].map(() => [0, 0, 0]);
    for (let i = 0; i < ix.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        const j = ix.getX(i + k), y = p.getY(j) / 0.8, z = p.getZ(j) / 1.25;
        v[k][0] = ((p.getX(j) - X0) / (X1 - X0)) * (NX - 1);
        v[k][1] = ((Math.atan2(z, y) - T0) / (T1 - T0)) * (NT - 1);
        v[k][2] = Math.hypot(y, z);
      }
      const [a, b, c] = v;
      const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(det) < 1e-9 || Math.max(a[1], b[1], c[1]) - Math.min(a[1], b[1], c[1]) > NT / 2) continue;
      const lo = (k) => Math.max(0, Math.ceil(Math.min(a[k], b[k], c[k]) - 1e-4)), hi = (k, n) => Math.min(n - 1, Math.floor(Math.max(a[k], b[k], c[k]) + 1e-4));
      for (let x = lo(0), xe = hi(0, NX); x <= xe; x++) {
        for (let t = lo(1), te = hi(1, NT); t <= te; t++) {
          const w1 = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (t - a[1])) / det;
          const w2 = ((b[0] - a[0]) * (t - a[1]) - (x - a[0]) * (b[1] - a[1])) / det;
          if (w1 < -1e-3 || w2 < -1e-3 || w1 + w2 > 1.001) continue;
          const r = a[2] + (b[2] - a[2]) * w1 + (c[2] - a[2]) * w2;
          const o = x * NT + t;
          if (r > this.d[o]) this.d[o] = r;
        }
      }
    }
    // Sırt çizgisinde plakanın üst yüzünün bittiği yer: başa bakan dudak
    this.front = 0.2;
    for (let x = 0.2; x < X1 - 0.02; x += 0.01) { if (this.at(x, 0) < this.at(x - 0.03, 0) - 0.03) break; this.front = x; }
  }

  // 0: orada kabuk yok
  at(x, t) {
    const u = ((x - X0) / (X1 - X0)) * (NX - 1), v = ((t - T0) / (T1 - T0)) * (NT - 1);
    if (u < 0 || u >= NX - 1 || v < 0 || v >= NT - 1) return 0;
    const i = u | 0, j = v | 0, f = u - i, g = v - j, o = i * NT + j, d = this.d;
    return (d[o] * (1 - g) + d[o + 1] * g) * (1 - f) + (d[o + NT] * (1 - g) + d[o + NT + 1] * g) * f;
  }

  // Verilen x ve yanal z için yüzey noktası (yerel, yarıçap birimi)
  point(out, x, z) {
    let t = 0, r = 1;
    for (let k = 0; k < 4; k++) { t = Math.asin(Math.max(-0.95, Math.min(0.95, z / (1.25 * r)))); r = this.at(x, t) || r; }
    out[0] = x; out[1] = 0.8 * r * Math.cos(t); out[2] = z;
    return out;
  }
}
