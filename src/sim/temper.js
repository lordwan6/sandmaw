// Hayvanın huyu: arada bir sürücüye direnir ve bir yana çeker. Önce işaret verir (strain yükselir),
// sonra kısa süre çeker; karşı çekilirse çabuk vazgeçer. Önünde bir gövde varken hiç yapmaz.
//
// Çıktılar: body.fight (sürücünün dönüş yetkisi cinsinden çekiş), c.strain (0..1), c.buck (-1..1)
import { RULES, TEMPER } from './tuning.js';
import { clamp, ease, lerp } from './util.js';

const CALM = 0;
const WARN = 1;
const FIGHT = 2;
const LOOK = 0.1; // s, önüne bakma aralığı
const DT = 0.25; // s, ileri bakış örnek aralığı

export class Temper {
  constructor(rng) {
    this.rng = rng;
    this.reset();
  }

  reset() {
    this.phase = CALM;
    this.wait = TEMPER.grace + this.rng() * 6; // sonraki inada kalan süre
    this.since = TEMPER.every[0]; // son inadın başından beri geçen süre
    this.left = 0; // evrenin kalan süresi
    this.side = 0;
    this.hard = 0; // sert dönüşte geçen süre
    this.look = 0;
    this.open = false;
    this.soft = 0; // strain'in ilk yumuşatma katı
  }

  // share: 1 oyuncu, botlarda daha az
  update(dt, body, world, share) {
    const c = body.c;
    const steep = Math.hypot(body.slope, body.side);
    this.since += dt;
    this.wait -= dt * (1 + 0.5 * clamp((c.speed - 42) / 12, 0, 1) + 0.5 * clamp(steep / 0.45, 0, 1)) + body.slam * 5;
    const free = body.age >= TEMPER.grace && !c.diving && !body.sand && !c.airborne;

    if (this.phase === CALM) {
      if (this.wait <= 0 && this.since >= TEMPER.every[0] && free
        && this.clear(dt, body, world, TEMPER.sight + TEMPER.warn, true)) {
        this.phase = WARN;
        this.left = TEMPER.warn;
        this.side = this.pickSide(body, world);
      }
    } else if (!free || !this.clear(dt, body, world, TEMPER.sight, false)) {
      // Tehlike belirdi: hemen bırakır, birazdan yeniden dener
      this.phase = CALM;
      this.wait = Math.max(this.wait, 2 + this.rng() * 2);
    } else if (this.phase === WARN) {
      this.left -= dt;
      if (this.left <= 0) {
        this.phase = FIGHT;
        this.left = lerp(TEMPER.last[0], TEMPER.last[1], this.rng());
        this.wait = lerp(TEMPER.every[0] + 1, TEMPER.every[1], this.rng());
        this.since = 0;
      }
    } else {
      const counter = clamp(-this.side * body.pull, 0, 1);
      this.left -= dt * (1 + TEMPER.counter * counter);
      if (this.left <= 0) this.phase = CALM;
    }

    const top = TEMPER.torque * share;
    const goal = this.phase === FIGHT ? this.side * top : 0;
    const rate = (top / (goal === 0 ? TEMPER.fall : TEMPER.rise)) * dt;
    body.fight += clamp(goal - body.fight, -rate, rate);
    c.buck = clamp(body.fight / TEMPER.torque, -1, 1);

    // Direnç: uzun sert dönüş ve dik tırmanış da zorlar, ama inat işaretinin altında kalır
    this.hard = clamp(this.hard + (Math.abs(c.turn) > 0.7 ? dt : -1.5 * dt), 0, 4);
    const effort = Math.min(TEMPER.effort,
      0.4 * clamp((this.hard - 0.8) / 2.4, 0, 1) + 0.4 * clamp((body.slope - 0.12) / 0.3, 0, 1));
    const sign = this.phase === CALM ? 0 : (this.phase === WARN ? 0.85 : 1) * (0.5 + 0.5 * share);
    const want = Math.max(effort, sign);
    const k = ease(dt * (want > c.strain ? 10 : 2.2));
    this.soft += (want - this.soft) * k;
    c.strain = clamp(c.strain + (this.soft - c.strain) * k, 0, 1);
  }

  // Çoğunlukla sürücünün tersine çeker; arena kenarında içeri
  pickSide(body, world) {
    const c = body.c;
    if (Math.hypot(c.x, c.z) > world.arenaRadius * 0.75) {
      const inward = Math.sin(c.heading) * c.x - Math.cos(c.heading) * c.z; // > 0: merkez sağda
      return inward >= 0 ? 1 : -1;
    }
    if (Math.abs(body.pull) > 0.3 && this.rng() < 0.7) return -Math.sign(body.pull);
    return this.rng() < 0.5 ? -1 : 1;
  }

  // Şimdiki gidişin ve iki yana çekilmenin yolu, horizon saniye boyunca boş mu? 10 Hz'de yenilenir.
  clear(dt, body, world, horizon, start) {
    this.look -= dt;
    if (this.look > 0) return this.open;
    this.look = LOOK;
    const p = body.pull;
    this.open = this.arc(body, world, p, horizon, start)
      && this.arc(body, world, clamp(p + TEMPER.torque, -1, 1), horizon, start)
      && this.arc(body, world, clamp(p - TEMPER.torque, -1, 1), horizon, start);
    return this.open;
  }

  arc(body, world, u, horizon, start) {
    const c = body.c;
    const ahead = c.radius * RULES.snout;
    const extra = c.radius * (RULES.noseWidth + 0.5);
    const limit = world.arenaRadius - (start ? 25 : 0);
    let { x, z, heading: h } = c;
    let w = body.yawRate;
    const k = ease(DT / body.yawLag);
    for (let t = DT; t <= horizon + 1e-6; t += DT) {
      w += (u * body.yawMax - w) * k;
      h += w * DT;
      x += Math.cos(h) * c.speed * DT;
      z += Math.sin(h) * c.speed * DT;
      const nx = x + Math.cos(h) * ahead;
      const nz = z + Math.sin(h) * ahead;
      if (nx * nx + nz * nz > limit * limit) return false;
      if (world.grid.hit(nx, nz, body.index, extra, 0, false) >= 0) return false;
      // Yaklaşan başların önümüzdeki çizgisi de gövde sayılır
      for (let i = 0; i < world.bodies.length; i++) {
        const o = world.bodies[i].c;
        if (i === body.index || !o.alive) continue;
        const ox = Math.cos(o.heading);
        const oz = Math.sin(o.heading);
        const f = clamp((nx - o.x) * ox + (nz - o.z) * oz, 0, o.speed * t + o.radius * RULES.snout);
        const m = o.radius * RULES.bodyHalfWidth + extra;
        if ((nx - o.x - ox * f) ** 2 + (nz - o.z - oz * f) ** 2 < m * m) return false;
      }
    }
    return true;
  }
}
