// Çapacı'nın hareketi: bütün gövde yaylıdır. Hedef duruş (denge, asılma, hızlanma, dalış, çakılma) sürekli değişir,
// hayvanın ivmesi yaylara doğrudan vurur; ayaklar kabuğa kilitli kalır ve ancak adım atarak yer değiştirir.
import { B, BONES, REST, L1, L2, HAND, PALM, T1, T2, ANKLE, PRO, euler } from './rider-rig.js';

export const FOOT = [[0.20, -0.19], [-0.17, 0.20]]; // botların çatlaktaki yeri: ileri, yan
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// Yay kanalları: [açısal hız, sönüm]
const SPRING = [
  [9, 0.62], [10, 0.50], [7.5, 0.62], // 0 leğen: ileri, yukarı, yan
  [7, 0.55], [7, 0.6], [6, 0.7], // 3 leğen: yatış, eğim, dönüş
  [6.5, 0.45], [6.5, 0.48], [6, 0.6], // 6 göğüs: yatış, eğim, dönüş
  [8, 0.85], [8, 0.8], [6, 0.7], // 9 baş: dönüş, eğim, yatış
  [12, 0.7], [12, 0.7], [12, 0.7], [12, 0.7], [12, 0.7], [12, 0.7], // 12 sol el, 15 sağ el
  [8, 0.6], [8, 0.6], // 18 omuz kalkışı
  [7, 0.30], [7, 0.30], [6.5, 0.26], [6.5, 0.26], // 20 ceket arka (sol, sağ), arka alt
  [7, 0.32], [7, 0.32], [6.5, 0.28], [6.5, 0.28], // 24 ceket yan, yan alt
];
const NCH = SPRING.length, FREQ = Float32Array.from(SPRING, (s) => s[0]), DAMP = Float32Array.from(SPRING, (s) => s[1]);
const X0 = [-0.12, 0.80, 0, 0, -0.08, 0, 0, -0.1, 0, 0, 0, 0, 0.4, 1.02, -0.2, 0.4, 1.02, 0.2, 0, 0, 0.4, 0.4, 0.5, 0.5, 0.15, 0.15, 0.2, 0.2];

let serial = 0;
export function makeMotion() {
  const id = serial++;
  const st = {
    seed: ((id * 0.6180339887) % 1) * 97 + 1.37, rnd: (id * 7919 + 12345) >>> 0,
    x: Float32Array.from(X0), v: new Float32Array(NCH), t: Float32Array.from(X0),
    clock: 0, breath: 0, effort: 0, heave: 0, lean: 0, strain: 0, buck: 0, press: 0, dive: 0, boost: 0, cruise: 0, air: 0,
    lastX: 0, lastY: NaN, lastZ: 0, vx: 0, vy: 0, vz: 0, af: 0, au: 0, ar: 0, knee: 0, kneeV: 0,
    foot: new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), // ayak başına: x, z, hedeften önceki x, z, adım ilerlemesi
    goal: new Float32Array(4), stepT: 1.5, stepFoot: 0, planted: 0,
    look: 0, lookP: 0, lookT: 1, lookOn: 0,
    g: -1, gt: 0, gd: 1, gh: 0, gNext: 4, head: new Float32Array([0, 1.5, 0]), pass: new Float32Array(2),
  };
  st.gNext = 3 + rand(st) * 6; st.stepT = 1 + rand(st) * 3; st.breath = rand(st) * 6;
  st.hue = rand(st) * 2 - 1; st.val = rand(st) * 0.30 - 0.15; st.height = 0.97 + rand(st) * 0.06;
  return st;
}
function rand(st) { st.rnd = (Math.imul(st.rnd, 1664525) + 1013904223) >>> 0; return st.rnd / 4294967296; }
function noise(st, rate, k) { // yumuşak, tekrarsız salınım -1..1
  const p = st.clock * rate + st.seed + k * 31.7, i = Math.floor(p), f = p - i, u = f * f * (3 - 2 * f);
  const a = Math.sin(i * 127.1 + k * 311.7) * 43758.5453, b = Math.sin((i + 1) * 127.1 + k * 311.7) * 43758.5453;
  return mix(a - Math.floor(a), b - Math.floor(b), u) * 2 - 1;
}

// ------------------------------------------------------------------ duruş çıktısı
const N = BONES.length;
export const pose = { p: new Float32Array(N * 3), m: new Float32Array(N * 9), hand: new Float32Array(6), chain: new Float32Array(6), neck: new Float32Array(3), knot: new Float32Array(3), gap: 0 };
const EP = new Float32Array(9), ES = new Float32Array(9), EC = new Float32Array(9), EN = new Float32Array(9), EH = new Float32Array(9), E = new Float32Array(9);
const mid = new Float32Array(3), end = new Float32Array(3), axis = new Float32Array(3);
const at = (o, M, x, y, z, k) => o[k] + M[k] * x + M[3 + k] * y + M[6 + k] * z;
const a3 = new Float32Array(3), b3 = new Float32Array(3), c3 = new Float32Array(3), d3 = new Float32Array(3), h3 = new Float32Array(3);
function put(b, p, m) { pose.p.set(p, b * 3); pose.m.set(m, b * 9); }

// İki kemik; axis: eklem menteşesi (yön x dirsek yönü)
function ik(a, tx, ty, tz, l1, l2, hx, hy, hz) {
  let dx = tx - a[0], dy = ty - a[1], dz = tz - a[2];
  const raw = Math.hypot(dx, dy, dz) || 1e-4;
  dx /= raw; dy /= raw; dz /= raw;
  const d = clamp(raw, Math.abs(l1 - l2) + 0.05, l1 + l2 - 0.004);
  const c = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), s = Math.sqrt(1 - c * c);
  const q = hx * dx + hy * dy + hz * dz;
  let px = hx - dx * q, py = hy - dy * q, pz = hz - dz * q;
  const l = 1 / (Math.hypot(px, py, pz) || 1); px *= l; py *= l; pz *= l;
  mid[0] = a[0] + (dx * c + px * s) * l1; mid[1] = a[1] + (dy * c + py * s) * l1; mid[2] = a[2] + (dz * c + pz * s) * l1;
  end[0] = a[0] + dx * d; end[1] = a[1] + dy * d; end[2] = a[2] + dz * d;
  axis[0] = dy * pz - dz * py; axis[1] = dz * px - dx * pz; axis[2] = dx * py - dy * px;
}
// x = menteşe, y = kemiğin tersi, z = x × y
function segment(M, a, b) {
  let x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
  const l = 1 / (Math.hypot(x, y, z) || 1); x *= l; y *= l; z *= l;
  M[0] = axis[0]; M[1] = axis[1]; M[2] = axis[2]; M[3] = x; M[4] = y; M[5] = z;
  M[6] = M[1] * z - M[2] * y; M[7] = M[2] * x - M[0] * z; M[8] = M[0] * y - M[1] * x;
}

// Hayvanın ivmesi, sürücünün çerçevesinde
function feel(st, dt, x, y, z, A) {
  if (Number.isNaN(st.lastY) || Math.abs(x - st.lastX) + Math.abs(z - st.lastZ) > 12) {
    if (!Number.isNaN(st.lastY) || st.vx === 0) st.vx = st.vy = st.vz = 0;
    st.lastX = x; st.lastY = y; st.lastZ = z; st.af = st.au = st.ar = 0; st.fresh = 0.35;
    return;
  }
  const k = 1 - Math.exp(-14 * dt), dx = ((x - st.lastX) / dt - st.vx) * k, dy = ((y - st.lastY) / dt - st.vy) * k, dz = ((z - st.lastZ) / dt - st.vz) * k;
  st.vx += dx; st.vy += dy; st.vz += dz; st.lastX = x; st.lastY = y; st.lastZ = z;
  if ((st.fresh -= dt) > 0) return; // yeni doğdu ya da kumdan çıktı: hız ölçümü otursun
  const ax = clamp(dx / dt, -45, 45), ay = clamp(dy / dt, -45, 45), az = clamp(dz / dt, -45, 45), s = 1 - Math.exp(-16 * dt);
  st.af += (ax * A[0] + ay * A[1] + az * A[2] - st.af) * s;
  st.au += (ax * A[3] + ay * A[4] + az * A[5] - st.au) * s;
  st.ar += (ax * A[6] + ay * A[7] + az * A[8] - st.ar) * s;
}

// Çevreye bakış: en yakın dev ya da ufukta rastgele bir yer
function glance(st, h, x, z, A, giants) {
  if ((st.lookT -= h) > 0) return;
  if (st.lookOn) { st.lookOn = 0; st.lookT = 1.6 + rand(st) * 4.2; return; }
  st.lookOn = 1; st.lookT = 0.9 + rand(st) * 1.5;
  let best = 280 * 280, yaw = NaN;
  for (let i = 0; i < giants.n; i++) {
    const dx = giants.p[i * 2] - x, dz = giants.p[i * 2 + 1] - z, d = dx * dx + dz * dz;
    if (d < 25 || d > best) continue;
    const a = Math.atan2(dx * A[6] + dz * A[8], dx * A[0] + dz * A[2]);
    if (Math.abs(a) > 2.2) continue;
    best = d; yaw = a;
  }
  if (!Number.isNaN(yaw) && rand(st) < 0.75) { st.look = clamp(yaw, -1.2, 1.2); st.lookP = 0.10; st.lookT += 0.8; }
  else { st.look = (rand(st) * 2 - 1) * 0.95; st.lookP = rand(st) < 0.3 ? -0.42 : 0.04; } // ara sıra botlarına, zincirine bakar
}

// Tek elle kısa işler: 0 gözlüğü siler, 1 yüzünü siperler, 2 kolundan kumu silkeler, 3 zinciri ileriden kavrar, 4 omuz gevşetir
function gesture(st, h, calm, wind) {
  if (st.g < 0) {
    if ((st.gNext -= h * (calm ? 1 : 0.15)) > 0 || !calm) return;
    const r = rand(st);
    st.g = r < 0.26 ? 0 : r < 0.46 + 0.1 * wind ? 1 : r < 0.64 ? 2 : r < 0.90 ? 3 : 4;
    st.gd = [2.1, 2.9, 2.3, 1.25, 1.9][st.g] * (0.9 + 0.25 * rand(st)); st.gt = 0; st.gh = rand(st) < 0.5 ? 0 : 1;
  } else {
    st.gt += h;
    if (!calm && st.g < 3 && st.gt < st.gd - 0.55) st.gt = st.gd - 0.55; // iş yarım kalır, el zincire döner
    if (st.gt >= st.gd) { st.g = -1; st.gNext = 3.5 + rand(st) * 6.5; }
  }
}

function feet(st, h, L, W, hard) {
  const f = st.foot, G = st.goal;
  for (let i = 0; i < 2; i++) {
    const o = i * 5;
    if (f[o + 4] >= 1) continue;
    f[o + 4] = Math.min(1, f[o + 4] + h / 0.36);
    const e = ease(0.12, 0.88, f[o + 4]);
    f[o] = mix(f[o + 2], G[i * 2], e); f[o + 1] = mix(f[o + 3], G[i * 2 + 1], e);
    if (f[o + 4] >= 1) { st.v[1] -= 0.35 + 0.5 * W; st.planted++; } // ağırlık yeni yere biner
  }
  if ((st.stepT -= h * (1 + 2.6 * W + 0.8 * Math.abs(L))) > 0 || hard || f[4] < 1 || f[9] < 1) return;
  const i = (st.stepFoot ^= 1), o = i * 5;
  f[o + 2] = f[o]; f[o + 3] = f[o + 1]; f[o + 4] = 0;
  // Asılırken ön ayak ileri, arka ayak geri dayanır
  G[i * 2] = (rand(st) - 0.5) * 0.10 + (i ? -0.07 : 0.06) * Math.abs(L);
  G[i * 2 + 1] = (rand(st) - 0.5) * 0.07 + (i ? 0.035 : -0.035) * Math.abs(L);
  st.stepT = 2.6 + rand(st) * 4.2;
  if (W > 0.35) { // sendeleme: ayak yerinden kopar, gövde boşalır
    const k = (W - 0.2) * (st.buck >= 0 ? 1 : -1);
    st.v[1] -= 1.1 * W; st.v[6] += 1.7 * k; st.v[2] += 0.55 * k; st.v[7] -= 0.8 * W;
  }
}

export function solve(st, dt, A, Q, x, y, z, o, giants) {
  const X = st.x, V = st.v, T = st.t;
  if (dt > 0) {
    const h0 = Math.min(dt, 0.05);
    feel(st, dt, x, y, z, A);
    const buck0 = st.buck, W0 = clamp(o.strain, 0, 1);
    st.lean += (o.turn - st.lean) * (1 - Math.exp(-4.2 * h0));
    st.strain += (W0 - st.strain) * (1 - Math.exp(-5 * h0));
    st.buck += (o.buck - st.buck) * (1 - Math.exp(-7 * h0));
    st.press += (o.slam - st.press) * (1 - Math.exp(-(o.slam > st.press ? 14 : 1.7) * h0));
    st.dive += (o.crouch - st.dive) * (1 - Math.exp(-7 * h0));
    st.air += ((o.airborne ? 1 : 0) - st.air) * (1 - Math.exp(-6 * h0));
    // Hızlanma, hızın alışılmış seyrine oranından anlaşılır; yokuş etkisi eşiğin altında kalır
    if (!st.cruise) st.cruise = clamp(o.speed, 26, 44);
    const ratio = o.speed / st.cruise;
    st.cruise = clamp(st.cruise + (o.speed - st.cruise) * h0 * (ratio > 1.18 ? 0.02 : 0.5), 24, 50);
    st.boost += (ease(1.20, 1.42, ratio) - st.boost) * (1 - Math.exp(-3.5 * h0));

    const L = st.lean, aL = Math.abs(L), W = st.strain, H = st.press, K = st.dive, Bo = st.boost * (1 - K), air = st.air;
    const tuck = Math.max(K, 0.95 * H), free = 1 - tuck, bk = st.buck * (0.4 + 0.6 * W), wind = clamp(o.speed / 40, 0.5, 1.7);
    st.effort += (clamp(aL * 0.7 + W * 0.6 + Bo * 0.5 + H, 0, 1) - st.effort) * (1 - Math.exp(-0.5 * h0));
    st.clock += h0; st.breath += h0 * TAU * (0.26 + 0.42 * st.effort);
    st.heave += h0 * (0.62 + 0.35 * W) * (aL > 0.12 ? 1 : 0.4);
    const calm = aL < 0.18 && W < 0.35 && Bo < 0.3 && tuck < 0.12 && !o.airborne;
    glance(st, h0, x, z, A, giants);
    gesture(st, h0, calm, wind);
    feet(st, h0, L, W, tuck > 0.45 || o.airborne);

    // Asılma çevrimi: sert çekiş, yavaş veriş
    const ph = st.heave - Math.floor(st.heave), tug = ph < 0.30 ? ease(0, 0.30, ph) : 1 - ease(0.42, 1, ph);
    const pull = aL * (0.74 + 0.40 * tug) * free, dir = L >= 0 ? 1 : -1;
    const br = Math.sin(st.breath), n1 = noise(st, 0.33, 1), n2 = noise(st, 0.41, 2), n3 = noise(st, 0.27, 3), n4 = noise(st, 0.9, 4), n5 = noise(st, 0.8, 5);
    const idle = free * (1 - 0.55 * pull) * (1 - 0.4 * Bo), stag = W * free;
    const step = st.foot[4] < 1 ? 1 : st.foot[9] < 1 ? -1 : 0; // ağırlık basılı ayağa geçer
    const relax = st.g === 4 ? Math.sin(Math.PI * clamp(st.gt / st.gd, 0, 1)) : 0;

    // Leğen
    T[0] = -0.10 - 0.15 * pull - 0.05 * Bo + 0.025 * n2 * idle - 0.04 * stag + 0.05 * stag * n5 + 0.02 * tuck;
    T[1] = 0.800 - 0.075 * pull - 0.120 * Bo - 0.05 * stag - 0.35 * K - 0.37 * H * (1 - K) + 0.018 * n3 * idle + 0.008 * br - 0.05 * air + 0.035 * relax - 0.02 * Math.abs(step);
    T[2] = (0.075 * L + 0.050 * n1 * idle + 0.045 * stag * n4 - 0.10 * bk + 0.035 * step) * (1 - 0.6 * tuck);
    T[3] = (0.10 * L + 0.07 * n1 - 0.10 * bk - 0.05 * step) * (1 - 0.5 * tuck);
    T[4] = -0.10 + 0.10 * pull - 0.22 * Bo - 0.36 * tuck + 0.03 * n2 * idle;
    T[5] = -0.17 * dir * pull + 0.08 * n3 * idle + 0.12 * bk;
    // Göğüs: ters yandaki zincire bütün sırtıyla asılır, gövde dönüşün içine yatar
    T[6] = (0.24 * L + 0.055 * n2 * idle - 0.20 * bk + 0.12 * stag * n4) * (1 - 0.6 * tuck);
    T[7] = -0.17 + (0.34 + 0.10 * tug) * pull - 0.42 * Bo - 0.92 * K - 0.85 * H * (1 - K) + 0.024 * br * (1 + st.effort) + 0.045 * n1 * idle + 0.08 * stag * n5 + 0.10 * relax;
    T[8] = -0.46 * dir * pull + 0.11 * n1 * idle + 0.20 * bk + 0.05 * stag * n5;
    // Baş: dönüşün içine bakar, sarsıntıyı dengeler
    const see = st.lookOn * free * (1 - 0.6 * pull) * (1 - 0.7 * Bo) * (1 - 0.5 * W);
    T[9] = 0.50 * L * free + st.look * see + 0.12 * n3 * idle + 0.18 * bk + (st.g === 2 && st.gt < st.gd - 0.5 ? (st.gh ? -0.45 : 0.45) : 0);
    T[10] = -0.05 + st.lookP * see - 0.14 * Bo - 0.50 * K - 0.20 * H + 0.03 * br * st.effort + 0.05 * n2 * idle - (st.g === 0 || st.g === 1 ? 0.16 : 0);
    T[11] = 0.13 * L - 0.08 * bk + 0.05 * n1 * idle;

    // Eller
    const g = st.g, gu = g >= 0 ? st.gt / st.gd : 0;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, k = 12 + i * 3;
      const mine = clamp(-L * s, 0, 1) * (0.74 + 0.40 * tug) * free, give = clamp(L * s, 0, 1) * free;
      T[k] = 0.36 - 0.34 * mine + 0.17 * give + 0.05 * Bo - 0.03 * tuck + 0.018 * (i ? n4 : n5) + 0.015 * br;
      T[k + 1] = 1.03 - 0.05 * mine + 0.06 * give - 0.13 * Bo - 0.55 * K - 0.42 * H * (1 - K) + 0.022 * (i ? n5 : n1) + 0.05 * stag * (i ? n4 : n2);
      T[k + 2] = (0.21 + 0.09 * mine - 0.03 * give - 0.05 * Bo - 0.05 * tuck) * s + 0.05 * L + 0.24 * bk + 0.03 * stag * n4;
      T[18 + i] = 0.006 * br * (1 + st.effort) + 0.028 * mine + 0.030 * tuck + 0.02 * W + 0.045 * relax;
      let pass = 0;
      if (g >= 0 && g < 3 && i === st.gh) { // zinciri öteki ele verir, işini görür, geri alır
        const p = 12 + (1 - i) * 3, go = ease(0, 0.12, gu), away = ease(0.20, 0.36, gu) * (1 - ease(0.72, 0.86, gu)), back = 1 - ease(0.90, 1, gu);
        pass = gu > 0.16 && gu < 0.89 ? 1 : 0;
        const w = go * back, hx = st.head[0], hy = st.head[1], hz = st.head[2], sw = Math.sin((st.gt - 0.36 * st.gd) * 8.2);
        let ex, ey, ez;
        if (g === 0) { ex = hx + 0.17; ey = hy + 0.075 + 0.012 * sw; ez = hz + 0.055 * sw + 0.02 * s; }
        else if (g === 1) { ex = hx + 0.18; ey = hy + 0.185 + 0.008 * n4; ez = hz + 0.03 * s; }
        else { ex = hx + 0.08 + 0.05 * sw; ey = hy - 0.26 - 0.09 * sw; ez = hz - 0.23 * s; }
        for (let c = 0; c < 3; c++) {
          const other = T[p + c] + (c === 1 ? 0.055 : 0), to = c === 0 ? ex : c === 1 ? ey : ez;
          T[k + c] = mix(T[k + c], mix(other, to, away), w);
        }
      } else if (g === 3 && i === st.gh) { // ileriden kavrar, kendine çeker
        const r = Math.sin(Math.PI * ease(0, 0.55, gu)) * (gu < 0.55 ? 1 : 0), q = ease(0.45, 0.62, gu) * (1 - ease(0.7, 1, gu));
        T[k] += 0.17 * r - 0.10 * q; T[k + 1] += 0.05 * r; T[8] += (r - q) * 0.14 * -s; T[7] -= 0.10 * r - 0.07 * q;
      }
      st.pass[i] += (pass - st.pass[i]) * (1 - Math.exp(-22 * h0));
      if (i === (st.buck > 0 ? 1 : 0) && H > 0.05) { // çakılmada bir el kabuğa dayanır
        const w = ease(0.10, 0.40, H);
        for (let c = 0; c < 3; c++) T[k + c] = mix(T[k + c], Q[c] * 0.36 + Q[3 + c] * 0.075 + Q[6 + c] * 0.27 * s, w);
      }
    }

    // Ceket: rüzgârla açılır, çömelince kabuğun üstüne yayılır
    const hem = Math.acos(clamp((X[1] - 0.05) / 0.50, 0.05, 1)), ck = st.clock, blow = clamp(0.20 + 0.34 * wind + 0.55 * Bo, 0, 1.25) * (1 - 0.35 * K);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, f1 = Math.sin(ck * (7.2 + 3.5 * Bo) + i * 2.3 + st.seed) + 0.6 * noise(st, 3.1, 8 + i), f2 = Math.sin(ck * (7.2 + 3.5 * Bo) - 1.3 + i * 2.3 + st.seed) + 0.6 * noise(st, 3.7, 10 + i);
      const amp = 0.07 + 0.09 * wind * wind * (1 + 0.5 * Bo);
      T[20 + i] = Math.max(blow * 0.85 + amp * f1, hem * 0.95);
      T[22 + i] = Math.max(blow * 1.15 + amp * 1.7 * f2, hem * 1.05);
      T[24 + i] = 0.10 + 0.05 * wind + 0.07 * L * s + 0.05 * f2 + 0.25 * tuck;
      T[26 + i] = 0.12 + 0.10 * wind + 0.10 * f1 + 0.25 * tuck;
    }

    // Hayvanın sarsıntısı: ayak altındaki ivme gövdeye gecikerek gelir
    const jerk = (st.buck - buck0) * (0.4 + 0.6 * W);
    V[2] += jerk * 1.5; V[6] += jerk * 2.2; V[14] += jerk * 3.0; V[17] += jerk * 3.0; V[8] += jerk * 1.2;
    const steps = Math.max(1, Math.ceil(h0 * 60 - 0.2)), h = h0 / steps;
    const af = st.af, au = st.au, ar = st.ar;
    for (let n = 0; n < steps; n++) {
      V[0] -= af * 0.10 * h; V[1] -= au * 0.13 * h; V[2] -= ar * 0.10 * h;
      V[6] -= ar * 0.20 * h; V[7] += (af * 0.22 - au * 0.10) * h; V[10] -= au * 0.10 * h; V[11] -= ar * 0.10 * h;
      V[13] -= au * 0.09 * h; V[16] -= au * 0.09 * h; V[14] -= ar * 0.06 * h; V[17] -= ar * 0.06 * h;
      for (let i = 20; i < 24; i++) V[i] += (af * 0.4 - au * 0.35) * h;
      V[24] += ar * 0.35 * h; V[25] -= ar * 0.35 * h; V[26] += ar * 0.45 * h; V[27] -= ar * 0.45 * h;
      for (let i = 0; i < NCH; i++) {
        const w = FREQ[i], c = DAMP[i];
        V[i] += (w * w * (T[i] - X[i]) - 2 * c * w * V[i]) * h;
        X[i] += V[i] * h;
      }
    }
    X[0] = clamp(X[0], -0.42, 0.15); X[1] = clamp(X[1], 0.40, 0.90); X[2] = clamp(X[2], -0.24, 0.24);
    X[6] = clamp(X[6], -0.7, 0.7); X[7] = clamp(X[7], -1.35, 0.42); X[8] = clamp(X[8], -0.8, 0.8); X[9] = clamp(X[9], -1.3, 1.3);
  }

  // ---------------------------------------------------------------- duruş
  const L = st.lean, tuck = Math.max(st.dive, st.press);
  euler(EP, X[3], X[4], X[5]);
  const P = a3; P[0] = X[0]; P[1] = X[1]; P[2] = X[2];
  // Botlar kilitli: bacak yetmezse leğen onlara doğru gelir
  const F = st.foot;
  for (let it = 0; it < 3; it++) {
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, u = F[i * 5 + 4], up = ANKLE + (u < 1 ? 0.085 * Math.sin(Math.PI * u) : 0);
      const fx = FOOT[i][0] + F[i * 5], fz = FOOT[i][1] + F[i * 5 + 1];
      let dx = Q[0] * fx + Q[3] * up + Q[6] * fz - at(P, EP, 0, -0.025, 0.10 * s, 0), dy = Q[1] * fx + Q[4] * up + Q[7] * fz - at(P, EP, 0, -0.025, 0.10 * s, 1), dz = Q[2] * fx + Q[5] * up + Q[8] * fz - at(P, EP, 0, -0.025, 0.10 * s, 2);
      const d = Math.hypot(dx, dy, dz), over = d - (T1 + T2 - 0.012);
      if (over > 0) { const q = over / d; P[0] += dx * q; P[1] += dy * q; P[2] += dz * q; }
    }
  }
  put(B.pelvis, P, EP);
  pose.gap = 0;
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, u = F[i * 5 + 4], lift = u < 1 ? Math.sin(Math.PI * u) : 0, fx = FOOT[i][0] + F[i * 5], fz = FOOT[i][1] + F[i * 5 + 1], up = ANKLE + 0.085 * lift;
    for (let c = 0; c < 3; c++) { b3[c] = at(P, EP, 0, -0.025, 0.10 * s, c); d3[c] = Q[c] * fx + Q[3 + c] * up + Q[6 + c] * fz; }
    ik(b3, d3[0], d3[1], d3[2], T1, T2, 1, 0.1, (0.42 + 0.25 * tuck) * s);
    segment(E, b3, mid); put(i ? B.thighR : B.thighL, b3, E);
    segment(E, mid, end); put(i ? B.shinR : B.shinL, mid, E);
    pose.gap = Math.max(pose.gap, Math.hypot(end[0] - d3[0], end[1] - d3[1], end[2] - d3[2]));
    // Ayak ucu dışa bakar; havadayken burun sarkar
    const w = (0.30 + 0.1 * tuck) * s, cw = Math.cos(w), sw = Math.sin(w), ct = Math.cos(0.45 * lift), stt = Math.sin(0.45 * lift);
    for (let c = 0; c < 3; c++) {
      const f = Q[c] * cw + Q[6 + c] * sw;
      E[c] = f * ct - Q[3 + c] * stt; E[3 + c] = Q[3 + c] * ct + f * stt; E[6 + c] = Q[6 + c] * cw - Q[c] * sw;
    }
    put(i ? B.footR : B.footL, end, E);
  }

  euler(ES, mix(X[3], X[6], 0.5), mix(X[4], X[7], 0.5), mix(X[5], X[8], 0.5));
  for (let c = 0; c < 3; c++) b3[c] = at(P, EP, 0, 0.10, 0, c);
  put(B.spine, b3, ES);
  for (let c = 0; c < 3; c++) c3[c] = at(b3, ES, 0, 0.15, 0, c);
  euler(EC, X[6], X[7], X[8]);
  put(B.chest, c3, EC);
  const hp = X[10] + clamp(X[7], -0.75, 0.3) * 0.38, neckP = mix(X[7], hp, 0.5);
  euler(EN, mix(X[6], X[11], 0.5), neckP, mix(X[8], X[9], 0.45));
  for (let c = 0; c < 3; c++) d3[c] = at(c3, EC, 0, 0.27, 0, c);
  put(B.neck, d3, EN);
  euler(EH, X[11], hp, X[9]);
  for (let c = 0; c < 3; c++) h3[c] = at(d3, EN, 0, 0.075, 0, c);
  put(B.head, h3, EH);
  st.head.set(h3);
  for (let c = 0; c < 3; c++) { pose.neck[c] = at(d3, EN, -0.125, 0.045, 0, c); pose.knot[c] = at(h3, EH, -0.115, 0.108, 0, c); }

  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, k = 12 + i * 3, mine = clamp(-L * s, 0, 1) * (1 - tuck);
    // Omuz: uzanan kolla öne gelir, asılan kolla geriye çekilir
    const reach = clamp((X[k] - 0.25) * 0.16, -0.05, 0.05), sh = X[18 + i];
    for (let c = 0; c < 3; c++) b3[c] = c3[c] + EC[c] * reach * 0.6 + EC[3 + c] * (0.22 + sh * 0.7);
    for (let c = 0; c < 3; c++) d3[c] = b3[c] + EC[6 + c] * 0.03 * s;
    put(i ? B.clavR : B.clavL, d3, EC);
    for (let c = 0; c < 3; c++) d3[c] = c3[c] + EC[c] * reach + EC[3 + c] * (0.225 + sh) + EC[6 + c] * (0.18 - 0.3 * Math.abs(reach)) * s;
    const flare = st.g >= 0 && st.g < 3 && st.gh === i ? 0.5 : 0;
    ik(d3, X[k], X[k + 1], X[k + 2], L1, L2 + HAND, -0.45 - 0.5 * mine, -1 + 0.45 * mine, (0.62 + 0.15 * mine + flare) * s);
    segment(E, d3, mid); put(i ? B.uarmR : B.uarmL, d3, E);
    segment(E, mid, end); put(i ? B.farmR : B.farmL, mid, E);
    // Bilek: çekerken içe kırılır, avuç aşağı döner
    const tw = (-0.25 + 0.35 * mine) * -s, fl = 0.10 + 0.22 * mine - 0.25 * flare, ct = Math.cos(tw), sn = Math.sin(tw), cf = Math.cos(fl), sf = Math.sin(fl);
    for (let c = 0; c < 3; c++) {
      b3[c] = mid[c] - E[3 + c] * L2;
      const hx = E[c] * ct + E[6 + c] * sn, hz = E[6 + c] * ct - E[c] * sn, hy = E[3 + c];
      E[c] = hx; E[3 + c] = hy * cf + hz * sf; E[6 + c] = hz * cf - hy * sf;
    }
    put(i ? B.handR : B.handL, b3, E);
    for (let c = 0; c < 3; c++) pose.hand[i * 3 + c] = b3[c] - E[3 + c] * HAND + (E[c] * Math.cos(PRO) * s - E[6 + c] * Math.sin(PRO)) * PALM;
  }
  for (let i = 0; i < 2; i++) for (let c = 0; c < 3; c++) {
    const own = pose.hand[i * 3 + c], other = pose.hand[(1 - i) * 3 + c];
    pose.chain[i * 3 + c] = mix(own, other, st.pass[i]);
  }

  // Ceket etekleri: leğene asılı iki parçalı salıncak
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1;
    for (let q = 0; q < 2; q++) { // 0 arka, 1 yan
      const up = q ? (i ? B.sideR : B.sideL) : i ? B.backR : B.backL, lo = q ? (i ? B.sideR2 : B.sideL2) : i ? B.backR2 : B.backL2;
      const r = REST[up], r2 = REST[lo], pr = REST[0];
      for (let c = 0; c < 3; c++) b3[c] = at(P, EP, r[0] - pr[0], r[1] - pr[1], r[2] - pr[2], c);
      const ka = X[(q ? 24 : 20) + i], kb = X[(q ? 26 : 22) + i], back = q ? 0.55 * X[20 + i] : ka, back2 = q ? 0.6 * X[22 + i] : kb;
      euler(E, q ? -ka * s + 0.4 * X[3] : 0.4 * X[3], -back, X[5]);
      put(up, b3, E);
      for (let c = 0; c < 3; c++) d3[c] = at(b3, E, r2[0] - r[0], r2[1] - r[1], r2[2] - r[2], c);
      euler(E, q ? -kb * s : 0, -back2, X[5]);
      put(lo, d3, E);
    }
  }
}
const TAU = Math.PI * 2;
