// Sandmaw görünümü: omurga düğümlerinden zırhlı gövdeyi, başı, kürekleri ve sürücüyü çizer.
import * as THREE from 'three';
import { CREATURE, ROAR, SKINS } from '../config.js';
import { Batch } from './batch.js';
import { loadCreatureModels, VARIANTS } from './models.js';
import { shellMaterial, shared } from './materials.js';
import { createRiders } from './rider.js';
import { Hull } from './chain.js';
import { createSpill } from './spill.js';
import { createRelics } from './relics.js';
import { HINGE, GRIP, hinge, flare } from './plates.js';

const MAXN = CREATURE.maxNodes;
const NEAR_RINGS = 200; // çeşit başına yakın (ayrıntılı) halka üst sınırı
const FIRST = 1; // ilk gövde halkası başın taç plakasının altını doldurur, boyunda boşluk kalmaz
// Yüzeyde baş kalkık gezer (yarıçap): yuvarlak ağzın tamamı kum çizgisinin üstünde kalır. Etki SINK_END düğümünde biter
const HEAD_RISE = 0.10; // az: baş gövdeyle aynı hizada akar, boyunda kambur olmaz
const SINK_END = 5;
const DEATH_TIME = 3.8;
const BIRTH_TIME = 1.3;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (t) => t * t * (3 - 2 * t);
const smooth = (a, b, x) => ease(clamp((x - a) / (b - a), 0, 1));
const hash = (n) => { const x = Math.sin(n * 12.9898 + 4.1) * 43758.5453; return (x - Math.floor(x)) * 0.98; };
// iMisc.z: tam kısım 0..63 yeni çıkmış kum örtüsü, kesir kısmı sabit kum payı
const pack = (base, coat) => Math.floor(coat * 63) + base * 0.99;
// Çapacı gerçek insan boyundadır; yaratık büyüyünce büyümez. Bu halkanın sırt plakasının başa bakan dudağında durur
const HUMAN = 1.1;
const SEAT_RING = 6;
const HOOK_RING = 5; // çapaların kaldırdığı yan plakaların halkası
const REST = 0.05, PULLED = 0.95; // rad, plakanın durağan ve tam çekilmiş açısı
// Boğum dalgası: halkalar omurga boyunca sırayla sıkışıp uzar. Halka başına faz ve genlik (düğüm aralığı)
const PULSE = 0.70, PULSE_AMP = 0.17;
const COAT_LIFE = 2.4; // s, gövdeden kumun akıp gitme süresi

function batch(scene, capacity, geometry, material, plates = false, cast = true) {
  const b = new Batch(scene, capacity, plates);
  b.add(geometry, material, { cast });
  return b;
}

export async function createCreatureView({ scene, heightAt, normalAt, sunDirection, maxCreatures = CREATURE.maxCreatures }) {
  const models = await loadCreatureModels();
  const slots = maxCreatures * 2; // ölmekte olanlar için yedek
  const T = models.textures;
  shared.uDetail.value = T.detail;
  shared.uHuman.value = T.human;
  shared.uPivot.value = models.pivot;
  shared.uMouth.value = models.mouth;

  // Halka çeşitleri ayrı yığınlarda; palet yalnız gerektiği halkada çizilir
  const segMat = shellMaterial(T.segment, 11, { KK_SEG: '' });
  const plateMat = shellMaterial(T.segment, 11, { KK_PLATE: '', KK_SEG: '' }, THREE.DoubleSide); // aralanan plakanın içi de görünür
  const near = models.segments.map((g) => batch(scene, NEAR_RINGS, g, plateMat, true));
  const flaps = batch(scene, 90, models.flap, shellMaterial(T.segment, 11, { KK_PLATE: '', KK_FLAP: '' }, THREE.DoubleSide), true, false);
  const far = models.segmentLods.map((g) => batch(scene, Math.ceil(maxCreatures * MAXN / VARIANTS), g, segMat));
  const paddles = batch(scene, NEAR_RINGS * VARIANTS / 2, models.paddle, shellMaterial(T.fins, 7, { KK_PADDLE: '' }));
  const rings = [...near, ...far, flaps, paddles];

  const headMat = shellMaterial(T.head, 15, {}, THREE.DoubleSide); // plaka altları ve boğaz görünür
  const parts = {};
  parts.head = batch(scene, slots, models.head, headMat);
  parts.iris = batch(scene, slots, models.iris, shellMaterial(T.head, 15, { KK_IRIS: '' }, THREE.DoubleSide));
  parts.grind = batch(scene, slots, models.grind, shellMaterial(T.head, 15, { KK_GRIND: '' }), false, false);
  parts.tail = batch(scene, slots, models.tail, shellMaterial(T.fins, 7));
  const partList = Object.values(parts);
  const riders = createRiders({ scene, models, max: slots });
  const spill = createSpill({ scene });
  const hull = new Hull(models.maps);
  const relics = createRelics({ scene, maps: models.maps });

  const recs = Array.from({ length: slots }, () => ({
    id: -1, used: false, seen: false, dying: false, death: 0, birth: 0, isPlayer: false, skin: 0,
    n: 0, radius: 1, gap: 1, heading: 0, pitch: 0, crouch: 0, plough: 0, nose: 0, turn: 0, roll: 0, jaw: 0, grind: 0, speed: 0, airborne: false, wave: 0, squeeze: 0, lung: 0, beat: 0, boost: 0, tired: 0,
    spine: new Float32Array(MAXN * 3), bury: new Float32Array(MAXN), coat: new Float32Array(MAXN), rider: riders.makeState(),
    foot: new THREE.Vector3(), quat: new THREE.Quaternion(), posed: false,
    strain: 0, buck: 0, wasAir: false, fall: 0, slam: 0, shock: 0, shockT: 99, open: new Float32Array(2), openV: new Float32Array(2), sand: 0, roar: 99,
  }));

  const P = new Float32Array(MAXN * 3); // dalgalanma eklenmiş düğümler
  const DS = new Float32Array(MAXN + 1), ST = new Float32Array(MAXN + 1); // düğümün boyuna kayması, önündeki kıvrımın gerilmesi (aralık oranı)
  const F = new Float32Array(9);        // geçerli çerçeve: ileri, yukarı, sağ
  const RF = new Float32Array(9);
  const C = new Float32Array(3), D = new Float32Array(3); // along() sonuçları
  const G = { x: 0, y: 0, z: 0, s: 1, ky: 0, kp: 0, taper: 0, f: new Float32Array(9) }; // geçerli halka
  const OP = new Float32Array(3);
  const grips = [0, 1].map(() => ({ e: new Float32Array(3), b: new Float32Array(3), n: new Float32Array(3), thick: 0.3 }));
  const L3 = new Float32Array(3), W3 = new Float32Array(3), DF = new Float32Array(3), DR = new Float32Array(3);
  const riderOpt = { turn: 0, airborne: false, near: true, chains: true, speed: 0, crouch: 0, dust: 0, strain: 0, buck: 0, slam: 0, chainSize: 1, hull };
  const nrm = new THREE.Vector3();
  const m4 = new THREE.Matrix4(), hm = new THREE.Matrix4(), lm = new THREE.Matrix4();
  const v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
  const q0 = new THREE.Quaternion();
  const frustum = new THREE.Frustum();
  const vp = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const ground = new Float32Array(3); // y, eğim x, eğim z
  let clock = 0;
  let closest = null, dressed = false;

  function frame(out, fx, fy, fz, ux, uy, uz, roll) {
    let l = 1 / (Math.hypot(fx, fy, fz) || 1); fx *= l; fy *= l; fz *= l;
    let rx = fy * uz - fz * uy, ry = fz * ux - fx * uz, rz = fx * uy - fy * ux;
    l = 1 / (Math.hypot(rx, ry, rz) || 1); rx *= l; ry *= l; rz *= l;
    ux = ry * fz - rz * fy; uy = rz * fx - rx * fz; uz = rx * fy - ry * fx;
    const c = Math.cos(roll), s = Math.sin(roll);
    out[0] = fx; out[1] = fy; out[2] = fz;
    out[3] = ux * c + rx * s; out[4] = uy * c + ry * s; out[5] = uz * c + rz * s;
    out[6] = rx * c - ux * s; out[7] = ry * c - uy * s; out[8] = rz * c - uz * s;
  }
  const toMatrix = (out, f, x, y, z, s) => out.set(
    f[0] * s, f[3] * s, f[6] * s, x, f[1] * s, f[4] * s, f[7] * s, y, f[2] * s, f[5] * s, f[8] * s, z, 0, 0, 0, 1);

  function sampleGround(x, z, r) {
    normalAt(x, z, nrm, Math.max(1.4, r * 0.7));
    ground[0] = heightAt(x, z);
    ground[1] = -nrm.x / nrm.y;
    ground[2] = -nrm.z / nrm.y;
  }

  function find(id) {
    for (const r of recs) if (r.used && !r.dying && r.id === id) return r;
    return null;
  }
  function claim(c) {
    let r = null;
    for (const k of recs) if (!k.used) { r = k; break; }
    if (!r) { // yer yoksa en eski ölüyü bırak
      for (const k of recs) if (k.dying && (!r || k.death > r.death)) r = k;
      if (!r) return null;
    }
    r.id = c.id; r.used = true; r.dying = false; r.death = 0; r.birth = 0; r.boost = 0; r.tired = 0; r.roar = 99; r.worn = false; r.posed = false;
    r.coat.fill(1); r.crouch = 0; r.plough = 0; r.nose = NaN; // kumdan doğar
    r.rider.ready = false; r.rider.lastY = NaN; r.rider.knee = 0.2; r.rider.kneeV = 0; r.rider.lean = 0; r.rider.press = 0;
    r.slam = 0; r.shock = 0; r.shockT = 99; r.wasAir = false; r.open.fill(REST); r.openV.fill(0);
    return r;
  }

  // phase: perdelerde açıklık, öğütücüde dönme açısı
  function place(batch, matrix, rec, glow, sand, phase = 0) {
    const i = batch.pushMatrix(matrix);
    if (i >= 0) batch.set(i, 0, 0, 0, phase, ground[0], ground[1], ground[2], rec.skin + 0.5, glow, 1, sand, 1);
  }

  // Ölüm: önce ağırlığıyla çöker (0,3 s), sonra baştan kuyruğa doğru kuma batar. Yarıçap cinsinden
  const sinkAt = (t, q) => 0.14 * smooth(0, 0.35, t) + 2.25 * ease(clamp((t - 0.35 - q * 1.5) / 1.8, 0, 1));

  // Gövde baştan kuyruğa aynı kalınlıktadır; yalnız son %6 kapanır (src/sim/bodygrid.js ve trails.js ile aynı)
  const TAPER = 0.94, CLOSE = 0.68 / (1 - TAPER);
  const sizeAt = (q) => (q < TAPER ? 1 : 1 - CLOSE * (q - TAPER));

  // Ağır soluk: gövde boyunca ağır ağır ilerleyen kabarma; çakılmadan sonra sönen ezilme
  const swell = (rec, i) => {
    const t = rec.shockT - i * 0.055;
    const k = Math.min(MAXN - 1, i | 0);
    const breath = (0.013 + 0.022 * rec.tired) * Math.sin(rec.lung - i * 0.30 + rec.id);
    return 1 + breath - 0.20 * (ST[k] + ST[k + 1]) - (t > 0 && t < 4 ? 0.035 * rec.shock * Math.exp(-1.7 * t) * Math.cos(4.2 * t) : 0);
  };

  // Dönüşte içe yatma: komşu iki doğrultunun farkından
  function bankAt(i, n) {
    const o = clamp(i, 1, n - 2) * 3;
    const ax = P[o - 3] - P[o], az = P[o - 1] - P[o + 2], bx = P[o] - P[o + 3], bz = P[o + 2] - P[o + 5];
    const l = Math.hypot(ax, az) * Math.hypot(bx, bz) || 1;
    return clamp(-(ax * bz - az * bx) / l * 0.9, -0.3, 0.3);
  }

  // Omurga üzerinde kesirli düğüm t: merkez -> C, çerçeve -> out. ground[] o noktanın zeminiyle kalır. Döner: kalınlık
  function along(t, rec, out) {
    const n = rec.n, r = rec.radius;
    const i = clamp(Math.floor(t), 0, n - 2);
    const f = t - i;
    const p0 = Math.max(0, i - 1) * 3, p1 = i * 3, p2 = p1 + 3, p3 = Math.min(n - 1, i + 2) * 3;
    const f2 = f * f, f3 = f2 * f;
    const w0 = (2 * f2 - f - f3) / 2, w1 = (3 * f3 - 5 * f2 + 2) / 2, w2 = (f + 4 * f2 - 3 * f3) / 2, w3 = (f3 - f2) / 2;
    const d0 = (4 * f - 1 - 3 * f2) / 2, d1 = (9 * f2 - 10 * f) / 2, d2 = (1 + 8 * f - 9 * f2) / 2, d3 = (3 * f2 - 2 * f) / 2;
    for (let k = 0; k < 3; k++) {
      C[k] = P[p0 + k] * w0 + P[p1 + k] * w1 + P[p2 + k] * w2 + P[p3 + k] * w3;
      D[k] = -(P[p0 + k] * d0 + P[p1 + k] * d1 + P[p2 + k] * d2 + P[p3 + k] * d3);
    }
    const s = sizeAt(t / (n - 1)) * swell(rec, t);
    C[1] -= 0.30 * r * (1 - s);
    sampleGround(C[0], C[2], r);
    const air = clamp((C[1] - ground[0]) / r - 0.6, 0, 1);
    const bank = bankAt(i, n) * (1 - f) + bankAt(i + 1, n) * f + rec.roll * Math.max(0, 1 - t / 6);
    frame(out, D[0], D[1], D[2], nrm.x * (1 - air), nrm.y * (1 - air) + air, nrm.z * (1 - air), bank);
    return s;
  }

  // Böğürme: ağzın açıklığı ve baştan kuyruğa koşan titreme (0..1)
  const bellow = (rec) => smooth(0, 0.30, rec.roar) * (1 - smooth(ROAR.length - 0.8, ROAR.length, rec.roar));
  function quake(rec, i) {
    const t = rec.roar - 0.12 - i / 30;
    return t <= 0 || t > ROAR.length ? 0 : smooth(0, 0.12, t) * (1 - smooth(ROAR.length * 0.35, ROAR.length * 0.8, t));
  }

  const variantOf = (rec, i) => Math.floor(hash(i * 3 + rec.id * 11 + 5) * VARIANTS);

  // i. halkanın yeri, çerçevesi ve bükülmesi -> G. ground[] o noktanın zeminiyle kalır
  function ringAt(i, rec) {
    const o = i * 3, q = i / (rec.n - 1);
    G.s = sizeAt(q) * swell(rec, i);
    G.x = P[o]; G.y = P[o + 1] - 0.30 * rec.radius * (1 - G.s); G.z = P[o + 2];
  }
  function ringFrame(i, rec, step) {
    const n = rec.n, r = rec.radius, o = i * 3, last = i === n - 1;
    const { x, y, z, s } = G;
    const a = o - 3, b = last ? o : o + 3;
    let ax = P[a] - x, ay = P[a + 1] - P[o + 1], az = P[a + 2] - z;
    let bx = x - P[b], by = P[o + 1] - P[b + 1], bz = z - P[b + 2];
    if (last) { bx = ax; by = ay; bz = az; }
    const la = 1 / (Math.hypot(ax, ay, az) || 1), lb = 1 / (Math.hypot(bx, by, bz) || 1);
    ax *= la; ay *= la; az *= la; bx *= lb; by *= lb; bz *= lb;
    const air = clamp((y - ground[0]) / r - 0.6, 0, 1);
    const cross = ax * bz - az * bx;
    const roll = clamp(-cross * 0.9, -0.3, 0.3) + rec.roll * Math.max(0, 1 - i / 6) + (rec.dying ? (rec.death / DEATH_TIME) * 0.5 * Math.sin(i * 0.9 + rec.id) : 0);
    const F = G.f;
    frame(F, ax + bx, ay + by, az + bz, nrm.x * (1 - air), nrm.y * (1 - air) + air, nrm.z * (1 - air), roll);
    const ex = ax - bx, ey = ay - by, ez = az - bz;
    G.ky = clamp((ex * F[6] + ey * F[7] + ez * F[8]) / step, -0.6, 0.6);
    G.kp = clamp((ex * F[3] + ey * F[4] + ez * F[5]) / step, -0.6, 0.6);
    G.taper = i / (n - 1) > TAPER ? CLOSE / (n - 1) / step / Math.max(s, 0.2) : 0;
    return ay;
  }
  // Halkanın yerel noktası (yarıçap birimi) -> dünya; gölgelendiricideki kkPlace ile aynı bükülme
  function toWorld(out, r, x, y, z) {
    const F = G.f, k = 1 + G.taper * x;
    y *= k; z *= k;
    const u = (x - x * (G.ky * z + G.kp * y)) * r, v = (y + 0.5 * G.kp * x * x) * r * G.s, w = (z + 0.5 * G.ky * x * x) * r * G.s;
    out[0] = G.x + F[0] * u + F[3] * v + F[6] * w;
    out[1] = G.y + F[1] * u + F[4] * v + F[7] * w;
    out[2] = G.z + F[2] * u + F[5] * v + F[8] * w;
    return out;
  }

  // Üst yan plakaların açıklığı: ağır ağır sürtünme, kıvrımın dışında aralanma, çakılma sonrası yerine oturma
  function plateAngles(i, rec) {
    const t = rec.shockT - i * 0.055;
    const jolt = t > 0 && t < 5 ? rec.shock * 0.17 * Math.exp(-1.5 * t) * Math.max(0, Math.cos(3.4 * t)) * (0.6 + 0.4 * Math.sin(i * 2.7)) : 0;
    for (let k = 0; k < 2; k++) {
      const grind = 0.014 * (1 + Math.sin(clock * 0.43 + i * 2.3 + k * 1.9 + rec.id));
      OP[k] = grind + jolt;
      if (i === HOOK_RING) OP[k] = Math.max(0, rec.open[k]) + jolt * 0.6;
          }
    OP[2] = quake(rec, i) * (i > HOOK_RING - 2 && i < SEAT_RING + 2 ? 0.05 : 0.20); // sürücünün çevresi az oynar
  }

  // Çekilen plaka: ağır, yaylı menteşe. Dönülen yönün TERSİNDEKİ plaka kalkar (sağa dönüş, turn > 0: sol)
  function pullPlates(rec, dt) {
    for (let k = 0; k < 2; k++) {
      const side = k ? 1 : -1;
      const p = rec.dying ? 0 : clamp(-rec.turn * side + 0.25 * rec.strain * Math.max(0, rec.buck * side), -1, 1);
      const want = p > 0 ? REST + (PULLED - REST) * Math.pow(p, 0.85) : REST * (1 + p) * (rec.dying ? 0 : 1);
      const steps = Math.max(1, Math.ceil(dt / 0.012));
      const h = Math.min(dt, 0.1) / steps;
      for (let q = 0; q < steps; q++) {
        rec.openV[k] += ((want - rec.open[k]) * 30 - rec.openV[k] * 3.9) * h; // ~0,9 s salınım, belirgin sönüm
        rec.open[k] += rec.openV[k] * h;
        if (rec.open[k] < 0) { rec.open[k] = 0; rec.openV[k] *= -0.18; } // kapanınca yerine çarpar
      }
    }
  }
  const tremble = (rec, k) => {
    const a = rec.open[k];
    return a > 0.2 ? (a - 0.2) * (0.016 + 0.05 * rec.strain) * (Math.sin(clock * 23 + k) + 0.6 * Math.sin(clock * 37 + k * 2)) : 0;
  };

  // Örneğin tepesi (yarıçap cinsinden top) kumun altında mı? Pay: eğim + çerçevenin yatıklığı + dalga
  const covered = (y, r, top, tilt) => (ground[0] - y) / r > top + 0.8 * Math.hypot(ground[1], ground[2]) + 0.6 * Math.abs(tilt) + 0.22;

  function draw(rec, dt, camera) {
    const r = rec.radius;
    const n = rec.n;
    if (n < 4) return;
    const S = rec.spine;
    const gap = rec.gap;
    const step = gap / r;
    const dying = rec.dying ? rec.death / DEATH_TIME : 0;
    const rise = rec.birth < 1 ? (1 - ease(rec.birth)) * 1.7 * r : 0;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const wave = rec.wave;
    const amp = PULSE_AMP * (1 + 0.55 * rec.boost) * (1 - 0.30 * rec.tired * rec.boost) * (1 - dying);
    for (let i = 0; i < n; i++) DS[i] = amp * Math.min(1, i / 4) * Math.sin(rec.squeeze - i * PULSE);
    ST[0] = 0; ST[n] = 0;
    for (let i = 1; i < n; i++) ST[i] = DS[i - 1] - DS[i];

    // 1) Dalgalanma + ölürken baştan kuyruğa çökme
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const q = i / (n - 1);
      const a = i ? o - 3 : o, b = i < n - 1 ? o + 3 : o;
      let fx = S[a] - S[b], fz = S[a + 2] - S[b + 2];
      const l = 1 / (Math.hypot(fx, fz) || 1); fx *= l; fz *= l;
      const env = Math.min(1, q * 4) * r * (1 + 0.40 * rec.boost);
      const slip = DS[i] * gap, fy = S[a + 1] - S[b + 1], fl = slip / (Math.hypot(1 / l, fy) || 1);
      const lat = Math.sin(wave - i * 0.52) * 0.060 * env * (1 - dying);
      const ver = Math.sin(wave * 0.83 - i * 0.37 + 1.2) * 0.035 * env * (1 - dying);
      const shake = r * quake(rec, i) * (i > 2 && i < SEAT_RING + 2 ? 0.35 : 1);
      const shy = 0.020 * shake * Math.sin(rec.roar * 36 - i * 1.3), shx = 0.026 * shake * Math.sin(rec.roar * 31 - i * 1.7);
      const sink = rec.dying ? sinkAt(rec.death, q) * r : rise;
      if (rec.dying) rec.coat[i] = Math.max(rec.coat[i], smooth(0.25, 1.1, sink / r)); // batarken kumla örtülür
      P[o] = S[o] - fz * (lat + shx) + (S[a] - S[b]) * fl;
      P[o + 1] = S[o + 1] + ver + shy - sink + fy * fl;
      P[o + 2] = S[o + 2] + fx * (lat + shx) + (S[a + 2] - S[b + 2]) * fl;
    }

    // Yüzeydeyken 1; havalanınca ya da dalınca 0'a iner. Ölürken son değer korunur
    if (!rec.dying) {
      const b = rec.bury[0];
      rec.plough += (smooth(-0.55, -0.22, b) * (1 - smooth(0.25, 0.9, b)) - rec.plough) * (1 - Math.exp(-5 * dt));
    }
    const cry = rec.dying ? 0 : bellow(rec);
    for (let i = 0; i < SINK_END; i++) P[i * 3 + 1] += (HEAD_RISE * rec.plough + 0.08 * cry) * r * (1 - smooth(0.6, SINK_END, i));

    const glow = (0.80 + 0.28 * Math.sin(clock * 2.3 + rec.id * 1.7)) * (1 - ease(Math.min(1, dying * 1.8)));
    const lodDist = r * (rec.isPlayer ? 13 : 9);
    pullPlates(rec, dt);
    const seatRing = Math.min(SEAT_RING, n - 2);
    const footX = (() => { const m = models.maps[variantOf(rec, seatRing)]; return m.front - Math.max(0.085, 0.75 / r); })();
    const seat = seatRing - footX / step; // sürücünün kesirli düğümü

    // 2) Gövde halkaları
    for (let i = FIRST; i < n; i++) {
      if (rec.bury[i] > 2.9) continue; // derinde: zemine bakmaya bile gerek yok
      ringAt(i, rec);
      const { x, y, z, s } = G;
      const F = G.f;
      const dx = x - cx, dy = y - cy, dz = z - cz;
      const d = Math.hypot(dx, dy, dz);
      const last = i === n - 1;
      if (d > 130 + r * 6) {
        sphere.center.set(x, y, z); sphere.radius = r * 2.4;
        if (!frustum.intersectsSphere(sphere)) continue;
      }
      sampleGround(x, z, r);
      if (covered(y, r, s, (P[i * 3 - 2] - P[i * 3 + 1]) / gap)) continue;
      ringFrame(i, rec, step);
      const { ky, kp, taper } = G;
      const coat = rec.coat[i];
      const skin = rec.skin + hash(i * 7 + rec.id * 3);
      const v = variantOf(rec, i);
      const close = d < lodDist && near[v].count < near[v].capacity;
      const ring = (b2) => {
        const j = b2.push(x, y, z, F, r, r * s);
        if (j >= 0 && b2.open) { b2.open[j * 3] = OP[0]; b2.open[j * 3 + 1] = OP[1]; b2.open[j * 3 + 2] = OP[2]; }
        if (j >= 0) b2.set(j, ky, kp, taper, rec.beat - i * 0.8, ground[0], ground[1], ground[2], skin, glow, ST[i], pack(1, coat), 1 + 0.65 * rec.boost * (1 - 0.35 * rec.tired));
      };
      if (close) {
        plateAngles(i, rec);
        if (i === HOOK_RING) {
          const fade = 1 - smooth(lodDist * 0.8, lodDist, d);
          for (let k = 0; k < 2; k++) OP[k] = Math.max(0, OP[k] + tremble(rec, k)) * fade;
          rec.lift = fade;
        }
        // Kıvrımda aralanan plakaların arasında deri ve kas görünür
        if ((OP[0] > 0.05 || OP[1] > 0.05) && d < r * 13) ring(flaps);
      }
      ring(close ? near[v] : far[v]);
      if (close && i % 2 === 0 && i > 3 && !last) ring(paddles);
      if (close && rec.sand > 0) { const f = Math.max(rec.boost > 0.1 ? rec.boost : 0, 1.6 * quake(rec, i)); if (f > 0.05) flingSand(rec, i, dt, r, f); }
      if (last) {
        const t = parts.tail.push(x - F[0] * r * 0.28, y - F[1] * r * 0.28, z - F[2] * r * 0.28, F, r * 0.95, r * 0.95);
        if (t >= 0) parts.tail.set(t, 0, 0.10 * Math.sin(wave * 0.9 - i * 0.37), 0, 0, ground[0], ground[1], ground[2], skin, glow, 1, pack(0.8, coat), 1);
      }
    }

    // 3) Baş: burun, geçilen yolun eğimi ile benzetimin yunuslama açısı arasında durur
    const lift = 0.03 * rec.jaw * r;
    const hx = Math.cos(rec.heading), hz = Math.sin(rec.heading);
    const run = Math.hypot(P[0] - P[6], P[2] - P[8]) || 1;
    const path = clamp((P[1] - P[7]) / run, -1.2, 1.2);
    const free = path + (Math.tan(clamp(rec.pitch, -0.9, 0.9)) - path) * 0.45;
    // Yüzeyde burun öndeki kumun eğimini izler: tepe inişinde bile kumu yarar
    const reach = 1.6 * r;
    const ahead = clamp((heightAt(P[0] + hx * reach, P[2] + hz * reach) - heightAt(P[0], P[2])) / reach, -0.8, 0.8) + 0.04;
    const aim = free + (ahead - free) * 0.8 * rec.plough;
    if (Number.isNaN(rec.nose)) rec.nose = aim;
    rec.nose += (aim - rec.nose) * (1 - Math.exp(-10 * dt));
    const slope = rec.nose + 0.05 * rec.jaw + 0.15 * cry - (rec.dying ? dying * 0.4 : 0);
    sampleGround(P[0], P[2], r);
    sphere.center.set(P[0], P[1], P[2]); sphere.radius = r * 2.4;
    const seen = Math.hypot(P[0] - cx, P[1] - cy, P[2] - cz) < 130 + r * 6 || frustum.intersectsSphere(sphere);
    if (seen && !covered(P[1] + lift, r, 1.15, slope * 2)) {
      frame(F, hx, slope, hz, nrm.x * 0.6, nrm.y * 0.6 + 0.4, nrm.z * 0.6, rec.roll + rec.turn * 0.04);
      toMatrix(hm, F, P[0], P[1] + lift, P[2], r);
      const coat = rec.coat[0];
      place(parts.head, hm, rec, glow, pack(0.8, coat));
      // Burgulu ağız hep hafif aralıktır: soluk aldıkça kor sızar
      const open = clamp(0.05 + 0.95 * Math.max(rec.jaw, cry) + 0.03 * Math.sin(clock * 0.95 + rec.id), 0, 1);
      place(parts.iris, hm, rec, glow * (1 + 0.9 * cry), pack(0.7, coat), open);
      place(parts.grind, hm, rec, glow * (1 + 0.55 * cry * (0.85 + 0.15 * Math.sin(clock * 29))), pack(0.5, coat), rec.grind);
    }

    // 4) Sürücünün çevresindeki halkalar: halatın üzerinden geçeceği yüzey ve kancaların tuttuğu kenarlar
    hull.count = 0;
    for (let i = HOOK_RING - 1; i <= Math.min(seatRing + 1, n - 1); i++) {
      ringAt(i, rec);
      sampleGround(G.x, G.z, r);
      ringFrame(i, rec, step);
      plateAngles(i, rec);
      if (i === HOOK_RING) for (let k = 0; k < 2; k++) OP[k] = Math.max(0, OP[k] + tremble(rec, k)) * (rec.lift ?? 1);
      hull.add(G, r, OP, variantOf(rec, i));
      if (i === HOOK_RING) {
        for (let k = 0; k < 2; k++) {
          const side = k ? 1 : -1, a = OP[k] + flare(G.ky, side);
          const e = models.edges[variantOf(rec, i)][k], g = grips[k];
          const at = (x, y, z, out) => { hinge(L3, x, y, z, side, a); return toWorld(out, r, L3[0], L3[1], L3[2]); };
          at(e[0], e[1], e[2], g.e);
          at(e[0] - 0.05, e[1], e[2], g.b);
          at(e[0], e[1] + 0.05 * HINGE.ny, e[2] + 0.05 * side * HINGE.nz, g.n);
          for (const q of [g.b, g.n]) {
            for (let m = 0; m < 3; m++) q[m] -= g.e[m];
            const l = 1 / (Math.hypot(q[0], q[1], q[2]) || 1);
            for (let m = 0; m < 3; m++) q[m] *= l;
          }
          g.thick = GRIP * r;
          pourSand(rec, k, g, dt, r);
        }
      }
      if (i === seatRing) { // botların bastığı yer: plakanın öndeki dudağı
        const m = models.maps[variantOf(rec, i)], e = 0.35 / r;
        const pick = (dx, dz, out) => { m.point(L3, footX + dx, dz); return toWorld(out, r, L3[0], L3[1], L3[2]); };
        pick(e, 0, DF); pick(-e, 0, W3);
        for (let q = 0; q < 3; q++) DF[q] -= W3[q];
        pick(0, e, DR); pick(0, -e, W3);
        for (let q = 0; q < 3; q++) DR[q] -= W3[q];
        pick(0, 0, C);
        frame(RF, DF[0], DF[1], DF[2], DR[1] * DF[2] - DR[2] * DF[1], DR[2] * DF[0] - DR[0] * DF[2], DR[0] * DF[1] - DR[1] * DF[0], 0);
      }
    }

    // 5) Sürücü. Yeri gövde görünmese de hesaplanır: kamera onu izler
    const sx = C[0], sy = C[1], sz = C[2];
    const clearance = sy - heightAt(sx, sz);
    const lead = clamp(rec.speed * 0.5 / gap, 0.6, seat);
    along(seat - lead, rec, F);
    const nextClear = (C[1] + F[4] * 0.9 * r - ground[0]) / r;

    frame(F, RF[0], RF[1] * 0.45, RF[2], RF[3] * 0.4, RF[4] * 0.4 + 0.6, RF[5] * 0.4, 0);
    m4.makeBasis(v0.set(F[0], F[1], F[2]), v1.set(F[3], F[4], F[5]), v2.set(F[6], F[7], F[8]));
    q0.setFromRotationMatrix(m4);
    if (!rec.posed) { rec.quat.copy(q0); rec.foot.set(sx, sy, sz); rec.posed = true; }
    rec.quat.slerp(q0, 1 - Math.exp(-8 * dt));
    rec.foot.set(sx, rec.foot.y + (sy - rec.foot.y) * (1 - Math.exp(-16 * dt)), sz);

    // Çömelme: önündeki gövde kuma girerken başlar, sırt iyice açığa çıkınca yavaşça doğrulur
    const low = Math.max(1 - smooth(0.08, 0.55, clearance / r), 1 - smooth(0.05, 0.5, nextClear));
    rec.crouch += (low - rec.crouch) * (1 - Math.exp(-(low > rec.crouch ? 6.5 : 2.0) * dt));
    const dist = Math.hypot(sx - cx, sy - cy, sz - cz);
    const hidden = clearance + (2.0 - 0.75 * rec.crouch) * HUMAN + 0.15 * r < 0;
    if (dist > 420 || hidden) { // kum altında ya da çok uzakta: çizilmez, atkı yeniden doğar
      rec.rider.ready = false; rec.rider.lastY = NaN;
      return;
    }
    m4.makeRotationFromQuaternion(rec.quat);
    const e = m4.elements;
    for (let i = 0; i < 9; i++) F[i] = e[i + (i / 3 | 0)];
    const o = riderOpt;
    o.turn = rec.turn; o.airborne = rec.airborne; o.speed = rec.speed; o.crouch = rec.crouch; const dust = rec.coat[Math.round(seat)];
    if (dust < 0.12) rec.worn = true;
    o.dust = rec.worn ? dust : dust * 0.22; // yeni doğan sürücü kuma bulanmış değildir; dalıştan çıkan bulanıktır
    o.near = rec.isPlayer || dist < 30; o.chains = dist < 150 && dying < 0.15;
    o.strain = rec.strain; o.buck = rec.buck; o.slam = rec.slam;
    o.chainSize = HUMAN * Math.pow(r / 14, 0.25); // kanca ve halat yaratıkla çok az büyür
    riders.write(rec.rider, dt, F, RF, sx, sy, sz, HUMAN, o, grips);
    if (rec === closest) {
      relics.draw({
        radius: r, footArc: seatRing * step - footX, skin: rec.skin, id: rec.id, coat: rec.coat, toWorld, variant: (i) => variantOf(rec, i),
        ringTo: (i) => { if (i >= n || rec.bury[i] > 0.9) return false; ringAt(i, rec); sampleGround(G.x, G.z, r); ringFrame(i, rec, step); return true; },
      });
      dressed = true;
    }
  }

  // Hızlanırken ya da böğürürken kıvrımlardan ve küreklerden kum savrulur (geçerli halka G)
  function flingSand(rec, i, dt, r, force) {
    let count = Math.floor(force * (i & 1 ? 16 : 26) * dt + spill.rnd());
    const vx = Math.cos(rec.heading) * rec.speed * 0.5, vz = Math.sin(rec.heading) * rec.speed * 0.5;
    for (; count > 0; count--) {
      const side = spill.rnd() < 0.5 ? -1 : 1, low = !(i & 1) && spill.rnd() < 0.6;
      const t = side * (low ? 1.5 + 0.2 * spill.rnd() : 0.2 + 1.1 * spill.rnd()), k = low ? 1.25 : 1.0;
      toWorld(W3, r, low ? -0.3 : 0.42, 0.8 * Math.cos(t) * k, 1.25 * Math.sin(t) * k);
      const out = (low ? 9 : 3) * side;
      spill.emit(W3[0], W3[1], W3[2], vx + G.f[6] * out, (low ? 7 : 3) + 0.12 * r + 5 * spill.rnd(), vz + G.f[8] * out, 0.4 + 0.045 * r);
    }
  }

  // Kalkan plakanın kenarından ince kum akar
  function pourSand(rec, k, g, dt, r) {
    if (rec.sand <= 0 || dt <= 0 || rec.lift === 0) return;
    const a = rec.open[k], v = Math.max(0, rec.openV[k]);
    const rate = rec.sand * (v * 160 + (a > 0.25 ? 22 + 60 * rec.strain : 0)) * dt;
    let count = Math.floor(rate + spill.rnd());
    const tx = g.b[1] * g.n[2] - g.b[2] * g.n[1], ty = g.b[2] * g.n[0] - g.b[0] * g.n[2], tz = g.b[0] * g.n[1] - g.b[1] * g.n[0];
    const vx = Math.cos(rec.heading) * rec.speed, vz = Math.sin(rec.heading) * rec.speed;
    for (; count > 0; count--) {
      const t = (spill.rnd() - 0.5) * 0.22 * r, b = spill.rnd() * 0.10 * r, u = -0.05 * r;
      spill.emit(g.e[0] + tx * t + g.b[0] * b + g.n[0] * u, g.e[1] + ty * t + g.b[1] * b + g.n[1] * u, g.e[2] + tz * t + g.b[2] * b + g.n[2] * u, vx, 0, vz, 0.26 + 0.022 * r);
    }
  }

  function update(dt, state, camera) {
    clock += dt;
    shared.uTime.value = clock;
    camera.updateMatrixWorld();
    if (sunDirection) shared.uSunView.value.copy(sunDirection).transformDirection(camera.matrixWorldInverse);
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(vp);

    for (const r of recs) r.seen = false;
    for (let i = 0; i < state.creatures.length; i++) {
      const c = state.creatures[i];
      if (!c.alive) continue;
      const r = find(c.id) ?? claim(c);
      if (!r) continue;
      r.seen = true;
      r.isPlayer = c.id === state.playerId;
      r.skin = ((c.skin | 0) % SKINS.length + SKINS.length) % SKINS.length;
      r.n = Math.min(c.nodeCount, MAXN);
      r.radius = c.radius; r.gap = c.spacing || CREATURE.spacing(c.radius); r.heading = c.heading; r.pitch = c.pitch || 0; r.speed = c.speed; r.airborne = c.airborne;
      r.turn = clamp(c.turn || 0, -1, 1);
      r.roll = c.roll || 0;
      r.strain = clamp(c.strain || 0, 0, 1); r.buck = clamp(c.buck || 0, -1, 1);
      // Çakılma: havadan inişteki düşey hızdan
      if (c.airborne) r.fall = Math.min(r.fall, c.verticalSpeed || 0);
      else if (r.wasAir) { const hit = clamp(-r.fall / 20, 0, 1); if (hit > 0.15) { r.slam = r.shock = hit; r.shockT = 0; } r.fall = 0; }
      r.wasAir = !!c.airborne;
      r.shockT += dt; if (r.shockT > 0.35) r.slam *= Math.exp(-3 * dt);
      r.sand = Math.hypot(c.x - camera.position.x, c.z - camera.position.z) < 160 ? 1 : 0;
      r.jaw += (clamp(c.jaw || 0, 0, 1) - r.jaw) * (1 - Math.exp(-4.5 * dt)); // ağır perdeler
      r.roar += dt;
      r.grind += dt * (0.10 + 0.55 * Math.max(r.jaw, bellow(r)));
      // Hızlanma: dalga sıklaşır ve büyür. Dayanıklılık biterken ritim bozulur, soluk ağırlaşır
      const stamina = clamp(c.stamina ?? 1, 0, 1);
      r.boost += ((c.boosting ? 1 : 0) - r.boost) * (1 - Math.exp(-2.4 * dt));
      r.tired += (1 - smooth(0.05, 0.40, stamina) - r.tired) * (1 - Math.exp(-1.8 * dt));
      const hitch = 1 - 0.55 * r.tired * (0.5 + 0.5 * Math.sin(clock * 2.6 + r.id)) ** 2;
      const pace = c.speed * dt / r.radius * hitch;
      r.wave += pace * (1 + 0.55 * r.boost) / 6.5;
      r.squeeze += pace * (1 + 0.80 * r.boost) / 2.6;
      r.lung += dt * (0.95 + 1.6 * r.tired);
      r.beat += pace * (1 + 1.40 * r.boost) / 3.8;
      for (let k = 0, e = r.n * 3; k < e; k++) r.spine[k] = c.spine[k];
      // Kuma değen düğüm kumla kaplanır; açığa çıkınca örtü birkaç saniyede akar
      const gain = 1 - Math.exp(-9 * dt), lose = Math.exp(-dt / COAT_LIFE);
      for (let k = 0; k < r.n; k++) {
        const b = c.bury ? c.bury[k] : 0;
        r.bury[k] = b;
        const w = smooth(0.4, 0.8, b);
        r.coat[k] = w > r.coat[k] ? r.coat[k] + (w - r.coat[k]) * gain : Math.max(w, r.coat[k] * lose);
      }
    }

    for (const b of rings) b.count = 0;
    for (const b of partList) b.count = 0;
    riders.begin(dt);
    // Döküntüler tek yaratıkta çizilir: oyuncu, yoksa kameraya yakın olan
    closest = null; dressed = false;
    let bestD = 45 * 45;
    for (const r of recs) {
      if (!r.used || r.dying || !r.posed) continue;
      const d = r.foot.distanceToSquared(camera.position) * (r.isPlayer ? 0.05 : 1);
      if (d < bestD) { bestD = d; closest = r; }
    }
    for (const r of recs) {
      if (!r.used) continue;
      if (!r.seen && !r.dying) { r.dying = true; r.death = 0; }
      if (r.dying) {
        r.death += dt;
        r.jaw += (0.75 - r.jaw) * (1 - Math.exp(-6 * dt));
        r.turn *= Math.exp(-3 * dt);
        if (r.death >= DEATH_TIME) { r.used = false; r.dying = false; r.id = -1; continue; }
      } else if (r.birth < 1) r.birth = Math.min(1, r.birth + dt / BIRTH_TIME);
      draw(r, dt, camera);
    }
    for (const b of rings) b.commit();
    for (const b of partList) b.commit();
    riders.commit();
    spill.update(dt);
    if (!dressed) relics.hide();
  }

  const view = {
    update,
    roar(id) { const r = find(id); if (r) r.roar = 0; }, // süre: ROAR.length
    getRiderPose(id, outPosition, outQuaternion) {
      const r = find(id);
      if (!r || !r.posed) return false;
      outPosition.copy(r.foot);
      outQuaternion?.copy(r.quat);
      return true;
    },
    dispose() {
      for (const b of rings) b.dispose();
      for (const b of partList) b.dispose();
      riders.dispose(); spill.dispose(); relics.dispose();
    },
    takeWorst: riders.chain.takeWorst, // sınama: halatın kabuğa en küçük uzaklığı
    get stats() { const sum = (l) => l.reduce((n, b) => n + b.count, 0); return { near: sum(near), far: sum(far) }; },
  };
  if (import.meta.env?.DEV) window.__creatureView = view; // sınama
  return view;
}
