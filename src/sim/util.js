export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (k) => 1 - Math.exp(-k); // k = hız * dt

export function wrapAngle(a) {
  const t = Math.PI * 2;
  a %= t;
  if (a > Math.PI) a -= t;
  else if (a < -Math.PI) a += t;
  return a;
}

// Noktanın doğru parçasına uzaklığının karesi (yatay düzlem)
export function pointSeg2(px, pz, ax, az, bx, bz) {
  const ux = bx - ax;
  const uz = bz - az;
  const f = clamp(((px - ax) * ux + (pz - az) * uz) / (ux * ux + uz * uz + 1e-12), 0, 1);
  const dx = px - ax - ux * f;
  const dz = pz - az - uz * f;
  return dx * dx + dz * dz;
}

// İki doğru parçası arasındaki uzaklığın karesi; kesişiyorlarsa 0
export function segSeg2(ax, az, bx, bz, cx, cz, dx, dz) {
  const side = (px, pz, qx, qz, rx, rz) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  if (side(ax, az, bx, bz, cx, cz) * side(ax, az, bx, bz, dx, dz) < 0
    && side(cx, cz, dx, dz, ax, az) * side(cx, cz, dx, dz, bx, bz) < 0) return 0;
  return Math.min(
    pointSeg2(ax, az, cx, cz, dx, dz), pointSeg2(bx, bz, cx, cz, dx, dz),
    pointSeg2(cx, cz, ax, az, bx, bz), pointSeg2(dx, dz, ax, az, bx, bz),
  );
}

export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let t = s ^ (s >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t ^= t >>> 15;
    t = Math.imul(t, 0x735a2d97);
    return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
  };
}
