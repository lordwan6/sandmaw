// Kabuğa geçirilen dövme demir kanca ve halatın kancaya bağlandığı düğüm (kodla üretilir).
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

// Kanca. Başlangıç noktası plakanın başa bakan dudağının kalınlık ortası: +x öne (plakadan dışarı), +y plakanın dışına.
// Sap plakanın üstünden sürücüye uzanır; kavis dudağın önünden dolanıp alta geçer,
// sivri uç plakayı delip sapın yanından üste çıkar.
export const HOOK_EYE = [-0.335, 0.150];
export function hookGeometry() {
  const way = new THREE.CatmullRomCurve3([V(-0.290, 0.146, 0), V(-0.150, 0.136, 0), V(-0.020, 0.140, 0), V(0.095, 0.118, 0), V(0.160, 0.040, 0),
    V(0.158, -0.055, 0.010), V(0.092, -0.128, 0.035), V(0.000, -0.140, 0.070), V(-0.075, -0.095, 0.100), V(-0.105, -0.010, 0.118), V(-0.098, 0.085, 0.130), V(-0.068, 0.165, 0.138)]);
  const rows = 40, pts = way.getPoints(rows - 1);
  const sizes = pts.map((_, i) => {
    const t = i / (rows - 1), w = t < 0.6 ? 0.027 + 0.018 * Math.min(1, t / 0.4) : 0.045 * Math.pow(Math.max(0, 1 - (t - 0.6) / 0.4), 0.60) + 0.002;
    return [w, w];
  });
  const parts = [bar(pts, sizes, { sides: 10, chamfer: 0.9 })];
  // Sapın plakaya bastığı taban ve halkanın bileziği
  parts.push(bar([V(-0.110, 0.130, 0), V(-0.115, 0.088, 0), V(-0.118, 0.058, 0)], [[0.030, 0.034], [0.032, 0.034], [0.062, 0.056]], { sides: 8, chamfer: 0.6 }));
  parts.push(bar([V(-0.236, 0.142, 0), V(-0.268, 0.144, 0)], [[0.042, 0.042], [0.042, 0.042]], { sides: 10, chamfer: 0.9 }));
  const ring = [];
  for (let i = 0; i < 18; i++) {
    const t = (i / 18) * Math.PI * 2;
    ring.push(V(HOOK_EYE[0] + 0.012 + 0.052 * Math.cos(t), HOOK_EYE[1] + 0.052 * Math.sin(t), 0));
  }
  parts.push(bar(ring, [[0.021, 0.021]], { sides: 8, chamfer: 0.9, closed: true }));
  return finish(parts, 0.75);
}

// Düğüm, halat yarıçapı biriminde. Başlangıç noktası kancanın halkası, +x halatın geliş yönü:
// halkadan geçen ilmek ve halatın üstüne sıkı sarılmış beş tur.
export function knotGeometry() {
  const loop = new THREE.CatmullRomCurve3([V(-3.4, 0.9, 0), V(-1.6, 1.7, 0.2), V(0.4, 1.5, 0.3), V(1.3, 0, 0), V(0.4, -1.5, -0.3), V(-1.6, -1.7, -0.2), V(-3.4, -0.9, 0)]);
  const turns = 5;
  class Coil extends THREE.Curve {
    getPoint(t, out = V()) { const a = t * turns * Math.PI * 2; return out.set(-3.0 - t * turns * 1.45, 1.75 * Math.cos(a), 1.75 * Math.sin(a)); }
  }
  const tube = (curve, n) => {
    const g = new THREE.TubeGeometry(curve, n, 0.86, 7);
    const u = g.attributes.uv, l = curve.getLength();
    for (let i = 0; i < u.count; i++) u.setX(i, u.getX(i) * l);
    return g;
  };
  return mergeGeometries([tube(loop, 22), tube(new Coil(), 80)]);
}
