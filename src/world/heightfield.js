// Kumul yükseklik alanı. CPU'da bir kez üretilir; fizik ve GPU AYNI veriyi çift doğrusal
// (bilinear) örnekler, böylece yaratık ile görünen kum hiçbir zaman ayrışmaz.
// three.js'e bağımlı değildir (node testlerinde de çalışır).
import { WORLD } from '../config.js';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise(seed) {
  const rng = makeRng(seed);
  const perm = new Uint8Array(512);
  const gx = new Float32Array(256);
  const gz = new Float32Array(256);
  const base = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255];
  for (let i = 0; i < 256; i++) {
    const a = rng() * Math.PI * 2;
    gx[i] = Math.cos(a);
    gz[i] = Math.sin(a);
  }
  // Perlin gradyan gürültüsü, yaklaşık [-1, 1]
  return (x, z) => {
    const xf = Math.floor(x);
    const zf = Math.floor(z);
    const X = xf & 255;
    const Z = zf & 255;
    const u = x - xf;
    const v = z - zf;
    const su = u * u * u * (u * (u * 6 - 15) + 10);
    const sv = v * v * v * (v * (v * 6 - 15) + 10);
    const a = perm[perm[X] + Z];
    const b = perm[perm[X + 1] + Z];
    const c = perm[perm[X] + Z + 1];
    const d = perm[perm[X + 1] + Z + 1];
    const n00 = gx[a] * u + gz[a] * v;
    const n10 = gx[b] * (u - 1) + gz[b] * v;
    const n01 = gx[c] * u + gz[c] * (v - 1);
    const n11 = gx[d] * (u - 1) + gz[d] * (v - 1);
    const top = n00 + (n10 - n00) * su;
    return (top + (n01 + (n11 - n01) * su - top) * sv) * 1.45;
  };
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Asimetrik kumul kesiti: rüzgâr alan yüz yayvan, arka (kayma) yüzü dik, tepe keskin.
function duneProfile(phase, crest) {
  const t = phase - Math.floor(phase);
  if (t < crest) {
    const k = t / crest;
    return k * k * (1.9 - 0.9 * k);
  }
  const k = (1 - t) / (1 - crest);
  return k * (0.55 + 0.45 * k);
}

export function createHeightfield({
  seed = WORLD.seed,
  size = WORLD.size,
  resolution = WORLD.resolution,
  arenaRadius = WORLD.arenaRadius,
  windAngle = WORLD.windAngle,
} = {}) {
  const noise = makeNoise(seed);
  const n = resolution;
  const cell = size / (n - 1);
  const half = size / 2;
  const data = new Float32Array(n * n);
  const wx = Math.cos(windAngle);
  const wz = Math.sin(windAngle);

  let min = Infinity;
  let max = -Infinity;
  for (let j = 0; j < n; j++) {
    const z = j * cell - half;
    for (let i = 0; i < n; i++) {
      const x = i * cell - half;
      const along = x * wx + z * wz;
      const across = -x * wz + z * wx;

      const broad = noise(x * 0.0016 + 11.3, z * 0.0016 - 4.7);
      const warpA = noise(x * 0.0042, z * 0.0042);
      const warpB = noise(x * 0.011 + 31.7, z * 0.011 + 8.1);
      const patch = noise(x * 0.0031 - 17.2, z * 0.0031 + 23.9);

      // Ana kumullar
      const p1 = along / 150 + warpA * 0.85 + warpB * 0.13;
      const a1 = 3.5 + 15 * smooth(-0.55, 0.65, patch);
      let h = a1 * duneProfile(p1, 0.7);

      // İkincil, küçük kumullar: ana kumulların arasındaki düzlükte belirgin
      const p2 = along / 47 + across / 610 + warpB * 0.55 + warpA * 1.3;
      const a2 = 0.5 + 1.9 * smooth(0.35, -0.5, patch);
      h += a2 * duneProfile(p2, 0.68);

      // Geniş dalgalanma
      h += broad * 13;

      // Arena dışına doğru yükselen doğal sırt
      const r = Math.sqrt(x * x + z * z);
      h += smooth(arenaRadius + 10, arenaRadius + 260, r) * (34 + 16 * warpA);

      data[j * n + i] = h;
    }
  }

  // Tek geçiş 1-2-1 yumuşatma: keskin tepelerdeki ızgara basamaklarını giderir
  const line = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const o = j * n;
    for (let i = 0; i < n; i++) line[i] = data[o + i];
    for (let i = 1; i < n - 1; i++) data[o + i] = (line[i - 1] + 2 * line[i] + line[i + 1]) * 0.25;
  }
  const prev = data.slice(0, n);
  for (let j = 1; j < n - 1; j++) {
    const o = j * n;
    for (let i = 0; i < n; i++) {
      const here = data[o + i];
      data[o + i] = (prev[i] + 2 * here + data[o + n + i]) * 0.25;
      prev[i] = here;
    }
  }
  for (let k = 0; k < data.length; k++) {
    if (data[k] < min) min = data[k];
    if (data[k] > max) max = data[k];
  }

  const inv = 1 / cell;
  function heightAt(x, z) {
    let u = (x + half) * inv;
    let v = (z + half) * inv;
    u = u < 0 ? 0 : u > n - 1.001 ? n - 1.001 : u;
    v = v < 0 ? 0 : v > n - 1.001 ? n - 1.001 : v;
    const i = u | 0;
    const j = v | 0;
    const fu = u - i;
    const fv = v - j;
    const k = j * n + i;
    const a = data[k] + (data[k + 1] - data[k]) * fu;
    const b = data[k + n] + (data[k + n + 1] - data[k + n]) * fu;
    return a + (b - a) * fv;
  }

  // out: {x,y,z} (THREE.Vector3 olabilir). e: örnekleme yarıçapı; büyük e = yumuşak normal
  function normalAt(x, z, out = { x: 0, y: 1, z: 0 }, e = cell) {
    const dx = heightAt(x - e, z) - heightAt(x + e, z);
    const dz = heightAt(x, z - e) - heightAt(x, z + e);
    const l = 1 / Math.hypot(dx, 2 * e, dz);
    out.x = dx * l;
    out.y = 2 * e * l;
    out.z = dz * l;
    return out;
  }

  return { data, resolution: n, size, half, cell, min, max, heightAt, normalAt };
}
