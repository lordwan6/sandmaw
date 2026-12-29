// Dövme demir parçalar: kabuğun kenarını kavrayan çapa ve göbekli zincir baklası (kodla üretilir).
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Yol boyunca pahlı dikdörtgen kesit. sizes: nokta başına [z yarı genişliği, dik yarı kalınlık]
function bar(points, sizes, { up = V(0, 0, 1), sides = 8, chamfer = 0.42, closed = false } = {}) {
  const n = points.length;
  const pos = [], idx = [];
  const T = V(), A = V(), B = V();
  for (let i = 0; i < n; i++) {
    const a = points[closed ? (i + n - 1) % n : Math.max(0, i - 1)], b = points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    T.subVectors(b, a).normalize();
    A.copy(up).addScaledVector(T, -up.dot(T)).normalize();
    B.crossVectors(T, A);
    const [w, h] = sizes[i] ?? sizes[sizes.length - 1];
    for (let k = 0; k < sides; k++) {
      const t = ((k + 0.5) / sides) * Math.PI * 2;
      let c = Math.cos(t), s = Math.sin(t);
      const m = Math.max(Math.abs(c), Math.abs(s));
      c = c * chamfer + (c / m) * (1 - chamfer); s = s * chamfer + (s / m) * (1 - chamfer);
      pos.push(points[i].x + A.x * c * w + B.x * s * h, points[i].y + A.y * c * w + B.y * s * h, points[i].z + A.z * c * w + B.z * s * h);
    }
  }
  const rows = closed ? n : n - 1;
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < sides; k++) {
      const a = i * sides + k, b = i * sides + ((k + 1) % sides), c = ((i + 1) % n) * sides + k, d = ((i + 1) % n) * sides + ((k + 1) % sides);
      idx.push(a, b, c, b, d, c);
    }
  }
  if (!closed) {
    for (const [row, flip] of [[0, false], [n - 1, true]]) {
      for (let k = 1; k < sides - 1; k++) {
        const o = row * sides;
        idx.push(o, ...(flip ? [o + k, o + k + 1] : [o + k + 1, o + k]));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}
const finish = (parts, crease = 0.7) => {
  const g = toCreasedNormals(mergeGeometries(parts), crease);
  g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  return g;
};

// Bakla: x boyunca uzanır; iç boyu 1.09 (adım). Ortadaki göbek ağır çapa zinciri okunuşu verir
export const LINK_PITCH = 1.09;
export function linkGeometry(rings = 18, sides = 7) {
  const pts = [], R = 0.36, S = 0.34, w = 0.155;
  for (let i = 0; i < rings; i++) {
    const t = (i / rings) * Math.PI * 2 + 0.01;
    pts.push(V(R * Math.cos(t) + S * Math.sign(Math.cos(t)) * Math.min(1, Math.abs(Math.cos(t)) * 3), 0, R * Math.sin(t)));
  }
  const parts = [bar(pts, [[w, w]], { up: V(0, 1, 0), sides, chamfer: 1, closed: true })];
  if (rings > 12) parts.push(bar([V(0, 0, -0.30), V(0, 0, -0.10), V(0, 0, 0.10), V(0, 0, 0.30)], [[0.13, 0.15], [0.085, 0.10], [0.085, 0.10], [0.13, 0.15]], { up: V(1, 0, 0), sides: 6, chamfer: 0.8 }));
  return finish(parts, 1.1);
}

// Çapa. Başlangıç noktası plakanın başa bakan dudağının kalınlık ortası: +x öne (plakadan dışarı), +y plakanın dışına.
// Alttaki iki tırnak dudağın ALTINDAN geçip iç yüzü kavrar; sap üstten geriye, sürücüye doğru uzanır.
export const HOOK_EYE = [-0.335, 0.150];
export function hookGeometry() {
  const parts = [];
  // Boyunduruk
  parts.push(bar([V(0.062, -0.004, -0.150), V(0.066, 0, -0.105), V(0.072, 0.004, 0), V(0.066, 0, 0.105), V(0.062, -0.004, 0.150)],
    [[0.026, 0.026], [0.036, 0.036], [0.044, 0.042], [0.036, 0.036], [0.026, 0.026]], { up: V(0, 1, 0), sides: 8, chamfer: 0.5 }));
  // Alt tırnaklar
  for (const s of [-1, 1]) {
    const z = 0.105 * s;
    parts.push(bar([V(0.066, 0.014, z), V(0.060, -0.045, z), V(0.020, -0.094, z), V(-0.050, -0.112, z * 1.02), V(-0.125, -0.100, z * 1.06), V(-0.180, -0.074, z * 1.10), V(-0.212, -0.043, z * 1.12)],
      [[0.030, 0.030], [0.031, 0.031], [0.031, 0.030], [0.030, 0.026], [0.027, 0.021], [0.020, 0.014], [0.005, 0.004]], { sides: 8, chamfer: 0.5 }));
  }
  // Sap: boyunduruktan yükselir, plakanın üstünden geriye uzanır; ortasındaki geniş taban plakaya basar
  parts.push(bar([V(0.074, 0.006, 0), V(0.070, 0.066, 0), V(0.030, 0.112, 0), V(-0.050, 0.128, 0), V(-0.150, 0.134, 0), V(-0.285, 0.146, 0)],
    [[0.040, 0.034], [0.040, 0.034], [0.036, 0.034], [0.030, 0.031], [0.027, 0.029], [0.028, 0.030]], { sides: 8, chamfer: 0.45 }));
  parts.push(bar([V(-0.070, 0.128, 0), V(-0.085, 0.085, 0), V(-0.090, 0.058, 0)], [[0.030, 0.034], [0.034, 0.036], [0.070, 0.062]], { up: V(0, 0, 1), sides: 8, chamfer: 0.4 }));
  parts.push(bar([V(-0.150, 0.134, 0), V(-0.186, 0.137, 0)], [[0.044, 0.046], [0.044, 0.046]], { sides: 8, chamfer: 0.5 }));
  const ring = [];
  for (let i = 0; i < 14; i++) {
    const t = (i / 14) * Math.PI * 2;
    ring.push(V(HOOK_EYE[0] + 0.018 + 0.050 * Math.cos(t), HOOK_EYE[1] + 0.050 * Math.sin(t), 0));
  }
  parts.push(bar(ring, [[0.023, 0.021]], { sides: 7, chamfer: 0.8, closed: true }));
  return finish(parts, 0.75);
}
