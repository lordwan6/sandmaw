// Çapacı'nın iskeleti: dinlenme duruşu ve deri matrisleri. Kemik sırası ve ölçüler blender/kk/rider.py ile aynıdır.
// Sürücü çerçevesi: x ileri, y yukarı, z sağ; ölçeksiz metre (1.8 m boy).
export const BONES = ['pelvis', 'spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'uarmL', 'uarmR', 'farmL', 'farmR', 'handL', 'handR',
  'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
  'backL', 'backR', 'backL2', 'backR2', 'sideL', 'sideR', 'sideL2', 'sideR2'];
export const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
export const L1 = 0.285, L2 = 0.265, HAND = 0.085, PALM = 0.024; // üst kol, ön kol, bilekten avuca, avuç içi payı
export const T1 = 0.44, T2 = 0.42, ANKLE = 0.085;
export const PRO = 0.85; // dinlenmede elin içe dönüklüğü
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nor = (a) => a.map((v) => v / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const rest = {
  pelvis: [0, 0.97, 0], spine: [0, 1.07, 0], chest: [0, 1.22, 0], neck: [0, 1.49, 0], head: [0, 1.565, 0],
};
const frames = {};
for (const s of [-1, 1]) {
  const n = s < 0 ? 'L' : 'R';
  const D = nor([0.30, -0.72, 0.62 * s]), sh = [0, 1.445, 0.18 * s];
  let P = [-0.70, -0.45, 0.20 * s];
  const d = P[0] * D[0] + P[1] * D[1] + P[2] * D[2];
  P = nor(P.map((v, i) => v - D[i] * d));
  const along = (k) => sh.map((v, i) => v + D[i] * k);
  rest['clav' + n] = [0, 1.44, 0.03 * s];
  rest['uarm' + n] = sh; rest['farm' + n] = along(L1); rest['hand' + n] = along(L1 + L2);
  const X = cross(D, P), Y = D.map((v) => -v);
  for (const b of ['uarm', 'farm', 'hand']) frames[b + n] = [...X, ...Y, ...cross(X, Y)];
  rest['thigh' + n] = [0, 0.945, 0.10 * s]; rest['shin' + n] = [0, 0.505, 0.10 * s]; rest['foot' + n] = [0, ANKLE, 0.10 * s];
  for (const b of ['thigh', 'shin']) frames[b + n] = [0, 0, 1, 0, 1, 0, -1, 0, 0];
  rest['back' + n] = [-0.14, 1.0, 0.07 * s]; rest[`back${n}2`] = [-0.17, 0.76, 0.09 * s];
  rest['side' + n] = [-0.01, 1.0, 0.17 * s]; rest[`side${n}2`] = [-0.02, 0.76, 0.21 * s];
}
export const REST = BONES.map((n) => Float32Array.from(rest[n]));
const FRAME = BONES.map((n) => Float32Array.from(frames[n] ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]));

// Duruş (yerler p, eksenler m: x, y, z) -> derinin 3x4 matrisleri, sürücü çerçevesinde
export function skinLocal(out, p, m) {
  for (let b = 0; b < BONES.length; b++) {
    const F = FRAME[b], o0 = REST[b], k = b * 9, o = b * 12;
    for (let r = 0; r < 3; r++) {
      const x = m[k + r], y = m[k + 3 + r], z = m[k + 6 + r];
      const a = x * F[0] + y * F[3] + z * F[6], u = x * F[1] + y * F[4] + z * F[7], d = x * F[2] + y * F[5] + z * F[8];
      out[o + r * 4] = a; out[o + r * 4 + 1] = u; out[o + r * 4 + 2] = d;
      out[o + r * 4 + 3] = p[b * 3 + r] - (a * o0[0] + u * o0[1] + d * o0[2]);
    }
  }
}
// Taban dönüşümüyle (eksenler A, ölçek S, yer) çarpılıp doku satırına yazılır
export function skinWorld(data, row, L, A, S, ox, oy, oz) {
  for (let o = 0; o < BONES.length * 12; o += 12) {
    for (let r = 0; r < 3; r++) {
      const a = A[r] * S, u = A[3 + r] * S, d = A[6 + r] * S, k = row + o + r * 4;
      data[k] = a * L[o] + u * L[o + 4] + d * L[o + 8];
      data[k + 1] = a * L[o + 1] + u * L[o + 5] + d * L[o + 9];
      data[k + 2] = a * L[o + 2] + u * L[o + 6] + d * L[o + 10];
      data[k + 3] = a * L[o + 3] + u * L[o + 7] + d * L[o + 11] + (r === 0 ? ox : r === 1 ? oy : oz);
    }
  }
}

// yatış (sağa +), eğim (geriye +), dönüş (sağa +) -> eksenler
export function euler(E, roll, pitch, yaw) {
  const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  // önce dönüş, sonra eğim, sonra yatış: hepsi gövde çerçevesinde
  E[0] = cp * cy; E[1] = sp * cy * cr - sy * sr; E[2] = sp * cy * sr + sy * cr;
  E[3] = -sp; E[4] = cp * cr; E[5] = cp * sr;
  E[6] = E[1] * E[5] - E[2] * E[4]; E[7] = E[2] * E[3] - E[0] * E[5]; E[8] = E[0] * E[4] - E[1] * E[3];
}
