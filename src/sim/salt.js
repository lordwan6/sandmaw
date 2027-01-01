// Kızıltuz: kuma serili mineral damarları. Yoğunluk ızgarasıdır (satır = z, sütun = x).
// 'amount' asıl değerdir (0..1, kesirli); 'data' çizim ve dış okuma için 8 bitlik kopyasıdır.
import { SALT, WORLD } from '../config.js';
import { VEIN, RULES } from './tuning.js';
import { clamp, ease, lerp } from './util.js';

const RES = SALT.resolution;
const CELL = SALT.size / RES;
const HALF = SALT.size / 2;
const K = VEIN.massPerCell;
const SHIFT = 3; // botların gördüğü kaba harita: 8x8 hücre = 32 m
export const COARSE = RES >> SHIFT;
export const COARSE_CELL = CELL * (1 << SHIFT);
const TAU = Math.PI * 2;
const SLOTS = 10;
const SLOT_CELLS = 5000;

const cellOf = (v) => Math.floor((v + HALF) / CELL);

export class SaltField {
  constructor({ rng, arenaRadius }) {
    this.rng = rng;
    this.arenaRadius = Math.min(arenaRadius, HALF - 24);
    this.pub = { size: SALT.size, resolution: RES, data: new Uint8Array(RES * RES), version: 0, dirty: null };
    this.rect = { x0: 0, z0: 0, x1: 0, z1: 0 };
    this.changed = false;
    this.amount = new Float32Array(RES * RES);
    this.coarse = new Float32Array(COARSE * COARSE);
    this.scratch = new Float32Array(RES * RES);
    this.touched = new Int32Array(RES * RES);
    this.touchedCount = 0;
    this.total = 0; // haritadaki toplam (kütle)
    this.coming = 0; // açılmakta olan damarların henüz yayılmamış kısmı
    this.blooms = Array.from({ length: SLOTS }, () => ({
      n: 0, left: 0, idx: new Int32Array(SLOT_CELLS), val: new Float32Array(SLOT_CELLS),
    }));
    this.tickIn = 0;
    this.growing = true; // testler kapatabilir
    this.patchX = rng() * 1000;
    this.patchZ = rng() * 1000;

    this.fill();
  }

  fill() {
    for (let i = 0; i < SALT.veins; i++) {
      this.traceVein(null);
      for (let k = 0; k < this.touchedCount; k++) this.add(this.touched[k], this.scratch[this.touched[k]]);
      this.release();
    }
    this.target = this.total;
    this.full = undefined;
    this.flush();
  }

  // Kumu baştan serer (yeni oyun)
  refill(arenaRadius) {
    this.arenaRadius = Math.min(arenaRadius, HALF - 24);
    for (const b of this.blooms) b.n = 0;
    this.coming = 0;
    for (let i = 0; i < this.amount.length; i++) this.set(i, 0);
    this.total = 0;
    this.coarse.fill(0);
    this.fill();
  }

  // Arena daralınca: yeni damarlar içeride açılır, fırtınada kalan tuz savrulup gider.
  // 'share' haritada tutulacak miktarın başlangıca oranı
  shrink(arenaRadius, share) {
    this.arenaRadius = Math.min(arenaRadius, HALF - 24);
    if (this.full === undefined) this.full = this.target;
    this.target = this.full * share;
    const lim = (arenaRadius + 30) ** 2;
    for (let r = 0; r < RES; r++) {
      const z2 = ((r + 0.5) * CELL - HALF) ** 2;
      for (let c = 0; c < RES; c++) {
        const i = r * RES + c;
        if (this.amount[i] !== 0 && z2 + ((c + 0.5) * CELL - HALF) ** 2 > lim) this.set(i, 0);
      }
    }
  }

  // Püskürme: yuvarlak bir göze kızıltuz yayar. share: bu adımda eklenen pay
  spring(x, z, radius, share) {
    this.stamp(x, z, radius, 1, false);
    for (let k = 0; k < this.touchedCount; k++) this.add(this.touched[k], this.scratch[this.touched[k]] * share);
    this.release();
  }

  // --- Hücre işlemleri
  set(i, v) {
    const old = this.amount[i];
    if (v === old) return;
    this.amount[i] = v;
    const d = this.amount[i] - old; // float32 yuvarlaması sonrası gerçek fark
    this.total += d * K;
    const col = i & (RES - 1);
    const row = (i / RES) | 0;
    this.coarse[(row >> SHIFT) * COARSE + (col >> SHIFT)] += d;
    const q = Math.round(this.amount[i] * 255);
    if (q === this.pub.data[i]) return;
    this.pub.data[i] = q;
    this.changed = true;
    const o = this.rect;
    if (this.pub.dirty === null) {
      o.x0 = o.x1 = col;
      o.z0 = o.z1 = row;
      this.pub.dirty = o;
      return;
    }
    if (col < o.x0) o.x0 = col;
    if (col > o.x1) o.x1 = col;
    if (row < o.z0) o.z0 = row;
    if (row > o.z1) o.z1 = row;
  }

  add(i, v) {
    this.set(i, Math.min(1, this.amount[i] + v));
  }

  flush() {
    if (this.changed) this.pub.version++;
    this.changed = false;
  }

  at(x, z) {
    const c = cellOf(x);
    const r = cellOf(z);
    return c < 0 || r < 0 || c >= RES || r >= RES ? 0 : this.amount[r * RES + c];
  }

  // --- Fırça: scratch üzerinde yumuşak kenarlı iz biriktirir
  patch(x, z) {
    // Kaba değer gürültüsü: damar içindeki yamalar
    const u = x / 17 + this.patchX;
    const v = z / 17 + this.patchZ;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const h = (a, b) => {
      const t = Math.imul(a * 374761393 + b * 668265263, 1274126177);
      return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
    };
    const su = fu * fu * (3 - 2 * fu);
    const sv = fv * fv * (3 - 2 * fv);
    return lerp(lerp(h(i, j), h(i + 1, j), su), lerp(h(i, j + 1), h(i + 1, j + 1), su), sv);
  }

  stamp(x, z, radius, density, patchy) {
    const { scratch, touched } = this;
    const c0 = Math.max(0, cellOf(x - radius));
    const c1 = Math.min(RES - 1, cellOf(x + radius));
    const r0 = Math.max(0, cellOf(z - radius));
    const r1 = Math.min(RES - 1, cellOf(z + radius));
    for (let r = r0; r <= r1; r++) {
      const cz = (r + 0.5) * CELL - HALF;
      for (let c = c0; c <= c1; c++) {
        const cx = (c + 0.5) * CELL - HALF;
        const d2 = ((cx - x) ** 2 + (cz - z) ** 2) / (radius * radius);
        if (d2 >= 1) continue;
        const w = (1 - d2 * d2) * density * (patchy ? clamp(this.patch(cx, cz) * 1.7 - 0.2, 0, 1) : 1);
        const i = r * RES + c;
        if (w <= 0.02 || w <= scratch[i]) continue;
        if (scratch[i] === 0) touched[this.touchedCount++] = i;
        scratch[i] = w;
      }
    }
  }

  release() {
    for (let k = 0; k < this.touchedCount; k++) this.scratch[this.touched[k]] = 0;
    this.touchedCount = 0;
  }

  // Rüzgâr boyunca uzanan, kıvrılan, dallanan bir damar çizer (scratch'e). Boş ve uzak yeri seçer.
  traceVein(avoid) {
    const { rng } = this;
    const rich = rng() < VEIN.richShare;
    let bx = 0;
    let bz = 0;
    let best = Infinity;
    for (let t = 0; t < 7; t++) {
      const r = this.arenaRadius * (rich ? 0.6 + 0.32 * rng() : 0.94 * Math.sqrt(rng()));
      const a = rng() * TAU;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const score = this.around(x, z, 3) + (avoid && avoid(x, z) ? 1e4 : 0);
      if (score < best) {
        best = score;
        bx = x;
        bz = z;
      }
    }
    const length = lerp(VEIN.length[0], VEIN.length[1], rng()) * (rich ? 1.15 : 1);
    const half = lerp(VEIN.halfWidth[0], VEIN.halfWidth[1], rng()) * (rich ? 1.5 : 1);
    const density = rich ? VEIN.richDensity : lerp(VEIN.density[0], VEIN.density[1], rng());
    const dir = WORLD.windAngle + (rng() < 0.5 ? Math.PI : 0) + (rng() + rng() - 1) * 0.55;
    this.traceBranch(bx - Math.cos(dir) * length * 0.5, bz - Math.sin(dir) * length * 0.5, dir, length, half, density, 0);
  }

  traceBranch(x, z, dir, length, half, density, level) {
    const { rng } = this;
    const STEP = 4;
    const n = Math.max(4, Math.round(length / STEP));
    const p1 = rng() * TAU;
    const p2 = rng() * TAU;
    const lim = (this.arenaRadius - 25) ** 2;
    const forks = level === 0 ? 1 + Math.floor(rng() * 3) : level === 1 && rng() < 0.3 ? 1 : 0;
    let nextFork = forks > 0 ? n * (0.15 + 0.25 * rng()) : Infinity;
    let left = forks;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const h = dir + Math.sin(t * 7 + p1) * 0.28 + Math.sin(t * 17 + p2) * 0.14;
      x += Math.cos(h) * STEP;
      z += Math.sin(h) * STEP;
      // Uçlarda incelir; dal kökte kalın başlar
      const thin = level === 0 ? Math.sqrt(Math.sin(Math.PI * clamp(t, 0.03, 0.97))) : Math.sqrt(1 - 0.9 * t);
      const swell = 0.8 + 0.3 * Math.sin(t * 11 + p2);
      if (x * x + z * z < lim) this.stamp(x, z, Math.max(4.2, half * thin * swell), density, true);
      if (i >= nextFork && left > 0) {
        left--;
        nextFork = i + n * (0.15 + 0.3 * rng());
        const turn = (rng() < 0.5 ? -1 : 1) * (0.35 + 0.45 * rng());
        this.traceBranch(x, z, h + turn, length * (0.25 + 0.25 * rng()), half * 0.7, density * 0.9, level + 1);
      }
    }
  }

  // Kaba haritada (x, z) çevresindeki doluluk
  around(x, z, span) {
    const c = Math.floor((x + HALF) / COARSE_CELL);
    const r = Math.floor((z + HALF) / COARSE_CELL);
    let sum = 0;
    for (let j = Math.max(0, r - span); j <= Math.min(COARSE - 1, r + span); j++) {
      for (let i = Math.max(0, c - span); i <= Math.min(COARSE - 1, c + span); i++) sum += this.coarse[j * COARSE + i];
    }
    return sum;
  }

  // --- Zamanla: tükenen damarların yerine başka yerde yenileri açılır, toplam sabit kalır
  update(dt, avoid) {
    this.tickIn -= dt;
    if (!this.growing || this.tickIn > 0) return;
    this.tickIn = VEIN.bloomTick;
    let free = null;
    for (const b of this.blooms) {
      if (b.n === 0) {
        free = b;
        continue;
      }
      const f = Math.min(1, VEIN.bloomTick / b.left);
      b.left -= VEIN.bloomTick;
      for (let k = 0; k < b.n; k++) {
        const part = b.val[k] * f;
        b.val[k] -= part;
        this.coming -= part * K;
        this.add(b.idx[k], part);
      }
      if (b.left <= 1e-6) b.n = 0;
    }
    if (!free || this.total + this.coming >= this.target) return;
    this.traceVein(avoid);
    free.n = Math.min(this.touchedCount, SLOT_CELLS);
    free.left = VEIN.bloomTime * (0.8 + 0.4 * this.rng());
    for (let k = 0; k < free.n; k++) {
      free.idx[k] = this.touched[k];
      free.val[k] = this.scratch[this.touched[k]];
      this.coming += free.val[k] * K;
    }
    this.release();
  }

  // Yüzeydeki başın ağzının altını boşaltır; kazanılan kütleyi döndürür
  eat(dt, c) {
    const half = c.radius * RULES.mouthWidth;
    const x = c.x + Math.cos(c.heading) * c.radius * RULES.mouthAhead;
    const z = c.z + Math.sin(c.heading) * c.radius * RULES.mouthAhead;
    const c0 = Math.max(0, cellOf(x - half));
    const c1 = Math.min(RES - 1, cellOf(x + half));
    const r0 = Math.max(0, cellOf(z - half));
    const r1 = Math.min(RES - 1, cellOf(z + half));
    const bite = ease(VEIN.biteRate * dt);
    const before = this.total;
    for (let r = r0; r <= r1; r++) {
      const dz = (r + 0.5) * CELL - HALF - z;
      for (let k = c0; k <= c1; k++) {
        const i = r * RES + k;
        const v = this.amount[i];
        if (v === 0) continue;
        const dx = (k + 0.5) * CELL - HALF - x;
        const cover = clamp((half - Math.sqrt(dx * dx + dz * dz)) / CELL + 0.5, 0, 1); // kenardaki hücre kısmen
        if (cover === 0) continue;
        const rest = v * (1 - bite * cover);
        this.set(i, rest < 0.012 ? 0 : rest);
      }
    }
    return before - this.total;
  }

  // Ölen yaratık: kütlesinin payı, gövdesi boyunca zengin bir damar olur. Yerleşen kütleyi döndürür.
  seam(c) {
    const want = c.mass * RULES.dropShare;
    const lim = this.arenaRadius - 20;
    let placed = 0;
    let half = Math.max(CELL * 1.5, c.radius * 1.15);
    for (let round = 0; round < 8 && placed < want * 0.995; round++) {
      for (let i = 0; i < c.nodeCount - 1; i++) {
        for (let f = 0; f < 1; f += 0.5) {
          let x = lerp(c.spine[i * 3], c.spine[i * 3 + 3], f);
          let z = lerp(c.spine[i * 3 + 2], c.spine[i * 3 + 5], f);
          const d = Math.hypot(x, z);
          if (d > lim) { // fırtınada ölen: rüzgâr tuzu içeri savurur
            x *= lim / d;
            z *= lim / d;
          }
          this.stamp(x, z, half, 1, false);
        }
      }
      // Kalan pay hücrelerin boş yerine dağıtılır; dolan taşarsa sonraki tur daha geniş çizer
      let room = 0;
      for (let k = 0; k < this.touchedCount; k++) {
        const i = this.touched[k];
        room += Math.min(this.scratch[i], 1 - this.amount[i]);
      }
      const share = Math.min(1, (want - placed) / (room * K + 1e-9));
      const before = this.total;
      for (let k = 0; k < this.touchedCount; k++) {
        const i = this.touched[k];
        this.add(i, Math.min(this.scratch[i], 1 - this.amount[i]) * share);
      }
      placed += this.total - before;
      this.release();
      half *= 1.35;
    }
    return placed;
  }
}
