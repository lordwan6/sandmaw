// Bot sürücüler. Oyuncuyla aynı fiziğe uyarlar; tek çıktıları -1..1 arası dönüş ve dalış komutudur.
// Karar ~10 Hz'de verilir, tepki gecikmesi kuyruğundan geçer, sonra el titremesiyle yumuşatılır.
import { DIVE } from '../config.js';
import { RULES, SKILL } from './tuning.js';
import { COARSE, COARSE_CELL } from './salt.js';
import { clamp, ease, lerp, wrapAngle } from './util.js';

export const BOT_NAMES = [
  'Tozduman', 'Kavruk Kaya', 'Serap Teyze', 'Yalınayak', 'Tuzcu Emmi', 'Samyeli', 'Güneşçarpan',
  'Susuz Rıza', 'Çölgülü', 'Kumpir', 'Devedikeni', 'Kızgın Tava', 'Akrep Nuri', 'Bozkır Naz',
  'Keçiboynuzu', 'Kuru Pınar', 'Mirza Toz', 'Çatlak Testi', 'Vahasız', 'Kumulbey', 'Poyraz Dede',
  'Hurma Hanım', 'Sıcak Taş', 'Gölgesiz', 'Kervan Kaçağı', 'Ters Rüzgâr',
];

// margin: gövdelere bırakılan pay (yarıçap katı), hunt: av isteği, sight: damar görüşü (m),
// horizon: ileriyi görme çarpanı, delay: tepki süresi, sway: el oynaması, lapse: dalgınlık sıklığı (s),
// wander: amaçsız gezme payı, dive: önü kesilince altından geçme isteği
const PERSONAS = [
  { kind: 'toplayici', margin: 0.7, hunt: 0, sight: 470, horizon: 0.95, delay: 0.19, sway: 0.09, lapse: 22, wander: 0.08, dive: 0.65 },
  { kind: 'avci', margin: 0.55, hunt: 0.5, sight: 400, horizon: 0.9, delay: 0.14, sway: 0.06, lapse: 25, wander: 0.1, dive: 0.9 },
  { kind: 'temkinli', margin: 1.0, hunt: 0, sight: 430, horizon: 1.15, delay: 0.21, sway: 0.07, lapse: 26, wander: 0.12, dive: 0.7 },
  { kind: 'gezgin', margin: 0.65, hunt: 0.05, sight: 320, horizon: 0.95, delay: 0.24, sway: 0.14, lapse: 20, wander: 0.5, dive: 0.65 },
];
const ORDER = [0, 1, 2, 0, 3, 1, 0, 2, 0, 3, 1, 2, 0];

const CANDIDATES = [0, 0.35, -0.35, 0.7, -0.7, 1, -1];
const QUEUE = 8;
const NEAR = 540; // m, izlenen başların uzaklığı
const EDGE = 30; // m, arena kenarına bırakılan pay (üstüne dönüş yarıçapının yarısı)
const RISE = 0.45; // s, çık komutundan burnun yüzeydekilere değer duruma gelmesine dek
const SWITCH = 0.25; // karar değiştirmenin bedeli: ağır hayvan bir o yana bir bu yana çekilmez
const UNDER = 3.2; // s, dalmadan önce kum altında açık olması gereken yol
const SINK = [0.6, 0.7]; // s, dal komutundan burnun gömülmesine dek (küçük -> dev)

export class Bot {
  constructor(slot, rng) {
    this.rng = rng;
    this.persona = PERSONAS[ORDER[slot % ORDER.length]];
    this.qt = new Float64Array(QUEUE);
    this.qv = new Float64Array(QUEUE);
    this.near = new Int32Array(16);
    this.nearCount = 0;
    this.reset();
  }

  reset() {
    const { rng } = this;
    this.qHead = 0;
    this.qTail = 0;
    this.command = 0;
    this.inward = false; // kenardan içeri dönüyor
    this.last = 0; // son karar (henüz ele ulaşmamış olabilir)
    this.steer = 0;
    this.thinkIn = rng() * 0.1;
    this.goalIn = 0;
    this.gx = 0;
    this.gz = 0;
    this.prey = -1; // avlanan yaratığın id'si
    this.preySlot = -1;
    this.huntLeft = 0;
    this.huntWait = 4 + rng() * 10;
    this.lapseIn = this.persona.lapse * (0.4 + rng());
    this.lapseLeft = 0;
    this.phase = rng() * 100;
    this.skill = Math.pow(rng(), SKILL.curve);
    this.delay = this.persona.delay * (0.8 + 0.5 * rng()) + lerp(SKILL.slow[0], SKILL.slow[1], this.skill);
    this.foresee = lerp(SKILL.foresee[0], SKILL.foresee[1], this.skill);
    this.focus();
    this.fear = 0; // s, böğürmeden ürkmüş: kaçıyor
    this.fromX = 0;
    this.fromZ = 0;
    this.boost = false; // hızlanma tuşu
    this.boostLeft = 0;
    this.boostWait = lerp(SKILL.boostEvery[0], SKILL.boostEvery[1], rng());
    this.dive = 0; // bu adımda verilecek dalış komutu
    this.diveNext = 0;
    this.diveAt = 0;
    this.nerve = rng(); // bu tehlikede dalmayı akıl eder mi (her tehlikede yeniden çekilir)
    this.alarm = false;
    this.divedAt = 0;
    this.edge = 0;
    this.greed = 1;
    this.wall = false; // son arc() arena kenarında mı bitti
    this.loot = 0; // son arc() boyunca görülen tuz
  }

  // Biri böğürdü: avı bırakır, sesten kaçar, can havliyle hızlanır
  scare(x, z, seconds) {
    this.fear = seconds;
    this.fromX = x;
    this.fromZ = z;
    this.prey = -1;
    this.huntWait = Math.max(this.huntWait, seconds + 5);
    this.goalIn = 0;
    this.thinkIn = 0;
    this.boostLeft = seconds * 0.7;
  }

  // Dikkat dalgalanır: aynı bot bir gövdeyi kâh erken kâh geç fark eder
  focus() {
    this.notice = lerp(SKILL.notice[0], SKILL.notice[1], this.skill) * (0.6 + 0.8 * this.rng());
  }

  update(dt, time, body, world) {
    this.fear -= dt;
    this.boostLeft -= dt;
    this.boostWait -= dt;
    this.boost = this.boostLeft > 0;
    this.thinkIn -= dt;
    this.goalIn -= dt;
    this.huntLeft -= dt;
    this.huntWait -= dt;
    this.lapseIn -= dt;
    this.lapseLeft -= dt;
    this.dive = 0;
    if (this.lapseIn <= 0) {
      this.lapseIn = this.persona.lapse * (0.5 + this.rng());
      this.lapseLeft = 0.7 + this.rng() * 1.3;
      this.focus();
    }
    if (this.thinkIn <= 0) {
      this.thinkIn = 0.09 + this.rng() * 0.05;
      const u = this.think(time, body, world);
      // Kuyruk dolarsa en eski karar düşer
      this.qt[this.qTail & (QUEUE - 1)] = time + this.delay;
      this.qv[this.qTail & (QUEUE - 1)] = u;
      this.qTail++;
      if (this.qTail - this.qHead > QUEUE) this.qHead++;
    }
    while (this.qHead < this.qTail && this.qt[this.qHead & (QUEUE - 1)] <= time) {
      this.command = this.qv[this.qHead & (QUEUE - 1)];
      this.qHead++;
    }
    if (this.diveNext !== 0 && time >= this.diveAt) {
      this.dive = this.diveNext;
      if (this.dive > 0) this.divedAt = body.age;
      this.diveNext = 0;
    }
    const p = this.phase + time;
    const sway = this.persona.sway * (Math.sin(p * 1.7) * 0.6 + Math.sin(p * 0.63 + 2) * 0.7);
    this.steer += (clamp(this.command + sway, -1, 1) - this.steer) * ease(dt * 7);
    return this.steer;
  }

  think(time, body, world) {
    const c = body.c;
    this.scan(body, world);
    this.chooseGoal(body, world);

    // Hedefe doğrultma isteği
    const wheel = c.speed / body.yawMax; // dönüş yarıçapı
    this.edge = world.arenaRadius - EDGE - wheel * 0.5;
    // Kenara varınca içeri dönmeye karar verir ve merkeze yönelene dek vazgeçmez
    if (Math.hypot(c.x, c.z) > this.edge) this.inward = true;
    else if (this.inward && Math.cos(Math.atan2(-c.z, -c.x) - c.heading) > 0.3) this.inward = false;
    const out = this.inward;
    const err = wrapAngle((out ? Math.atan2(-c.z, -c.x) : this.fear > 0 ? Math.atan2(c.z - this.fromZ, c.x - this.fromX) : Math.atan2(this.gz - c.z, this.gx - c.x)) - c.heading);
    // Baş geç durur: o sürede dönülecek açı baştan düşülür
    let want = clamp(((err - body.yawRate * body.yawLag) / body.yawMax) * 1.6, -1, 1);
    // Hedef tam arkadaysa başladığı yana dönmeyi sürdürür (yoksa iki yan arasında kararsız kalır)
    if (Math.abs(err) > 2.2 && Math.abs(this.last) > 0.3) want = Math.sign(this.last);

    let horizon = Math.min(8.5, (1.571 / body.yawMax) * 1.05 + 0.6 + body.yawLag) * this.persona.horizon;
    if (this.lapseLeft > 0 && Math.hypot(c.x, c.z) < this.edge - wheel * 1.5) horizon *= 0.3;

    if (this.fear > 0) horizon *= 0.65; // panikte ileriyi iyi görmez

    // Ne kadar daha kum altında kalınacak: sonrası için yüzeydeki engellere bakılır
    const deep = !body.under ? 0 : c.diving ? Math.max(RISE, c.breath * DIVE.breath - 0.6) : RISE;

    // Aday yayların her birini ileri sar: çarpana dek geçen süre ve yol üstündeki tuz
    this.greed = out || this.fear > 0 ? 0 : 1; // kenarda önce içeri döner
    let best = want;
    let bestClear = this.arc(body, world, want, horizon, deep);
    let bestCost = this.cost(want, want, bestClear, horizon);
    let wall = this.wall;
    for (let i = 0; i < CANDIDATES.length; i++) {
      const u = CANDIDATES[i];
      const clear = this.arc(body, world, u, horizon, deep);
      const cost = this.cost(u, want, clear, horizon);
      if (cost < bestCost) {
        bestCost = cost;
        bestClear = clear;
        best = u;
        wall = this.wall;
      }
    }
    this.last = best;
    this.wall = wall;
    if (wall && bestClear < horizon * 0.5) this.inward = true;
    this.chooseDive(time, body, world, want, best, bestClear, horizon);
    this.chooseBoost(body, bestClear >= horizon && !out);
    return best;
  }

  cost(u, want, clear, horizon) {
    const d = 1 - clear / horizon;
    return Math.abs(u - want) * 0.3 + Math.abs(u - this.last) * SWITCH - this.greed * Math.min(1.1, this.loot * 0.16)
      + d * d * 5 + (d > 0 ? 0.25 : 0);
  }

  // Hızlanma: seyrek, yalnız önü açıkken; avının önünü keserken daha istekli
  chooseBoost(body, open) {
    if (!open) this.boostLeft = 0;
    else if (this.boostWait <= 0 && body.c.stamina > 0.7) {
      const { rng } = this;
      this.boostLeft = lerp(SKILL.boostLast[0], SKILL.boostLast[1], rng());
      this.boostWait = lerp(SKILL.boostEvery[0], SKILL.boostEvery[1], rng()) * (this.prey >= 0 ? 0.5 : 1);
    }
  }

  // Dalış: önü kapalıysa ya da hedefi bir gövdenin ardındaysa altından geçer; üstü açılınca çıkar
  chooseDive(time, body, world, want, best, clear, horizon) {
    const c = body.c;
    if (this.diveNext !== 0) return;
    if (c.diving) {
      if (body.age - this.divedAt < 1.4) return;
      const open = this.arc(body, world, best, 2.4, RISE);
      if (open >= 2.4 || c.breath < 0.05) this.sendDive(time, -1);
      return;
    }
    const danger = clear < Math.min(horizon, 2.4) && !this.wall; // kenardan dalarak kaçılmaz
    if (danger && !this.alarm) this.nerve = this.rng();
    this.alarm = danger;
    if (body.sand || c.airborne || c.breath < 0.5 || this.lapseLeft > 0 || this.nerve > this.persona.dive) return;
    const blocked = danger ? clear : this.arc(body, world, want, 2.5, 0);
    if (this.wall) return;
    // Daha yakındaki engelin altına girilemez
    if (blocked < this.delay + lerp(SINK[0], SINK[1], body.size) + 0.1 || blocked >= 2.4) return;
    // Altı da boş olmalı: başka bir dalgıcın tüneli kum altında gövde kadar serttir
    if (this.arc(body, world, danger ? best : want, UNDER, UNDER + 1) >= UNDER) this.sendDive(time, 1);
  }

  sendDive(time, d) {
    this.diveNext = d;
    this.diveAt = time + this.delay;
  }

  // Yakındaki başlar: önümüzdeki saniyelerde çizecekleri çizgi de engeldir
  scan(body, world) {
    const c = body.c;
    this.nearCount = 0;
    for (let b = 0; b < world.bodies.length; b++) {
      const o = world.bodies[b].c;
      if (b === body.index || !o.alive) continue;
      const d = (o.x - c.x) ** 2 + (o.z - c.z) ** 2;
      if (d < NEAR * NEAR && this.nearCount < this.near.length) this.near[this.nearCount++] = b;
    }
  }

  // u ile dönülürse ilk çarpma zamanı (yoksa horizon). İlk 'dive' saniye kum altında geçer.
  // this.loot: yol üstünde toplanacak tuz
  arc(body, world, u, horizon, dive) {
    const c = body.c;
    const r = c.radius;
    const DT = 0.17 * Math.sqrt(r / 9); // iri yaratık daha seyrek örnekler
    const ahead = r * RULES.snout; // tarama burun ucundan başlar
    // İçeri dönerken kenar engel sayılmaz: gövdelerden kaçınmak yeter
    const edge2 = this.inward ? Infinity : this.edge * this.edge;
    const kp = ease(DT / body.pullTau);
    const kw = ease(DT / (body.yawLag - body.pullTau));
    let p = body.pull;
    const step = c.speed * DT;
    const wing = r * 0.8;
    let x = c.x;
    let z = c.z;
    let h = c.heading;
    let w = body.yawRate;
    let r2Prev = x * x + z * z;
    let storm = c.outsideTime;
    this.loot = 0;
    this.wall = false;
    for (let t = DT; t <= horizon; t += DT) {
      p += (u - p) * kp;
      w += (p * body.yawMax - w) * kw;
      h += w * DT;
      const cos = Math.cos(h);
      const sin = Math.sin(h);
      x += cos * step;
      z += sin * step;
      const nx = x + cos * ahead;
      const nz = z + sin * ahead;
      const r2 = x * x + z * z;
      if (r2 > edge2 && r2 > r2Prev) {
        this.wall = true;
        return t;
      }
      r2Prev = r2;
      // Dışarıda çok kalan yolun sonu fırtınadır
      storm = r2 > world.arenaRadius ** 2 ? storm + DT : 0;
      if (storm > RULES.stormTime - 0.4) {
        this.wall = true;
        return t;
      }
      const deep = t < dive;
      const extra = Math.min(46, r * (RULES.noseWidth + 0.15 + this.persona.margin * Math.min(1, t)));
      if (world.grid.hit(nx, nz, body.index, extra, t, deep, this.notice) >= 0) return t;
      for (let i = 0; i < this.nearCount; i++) {
        const other = world.bodies[this.near[i]];
        const o = other.c;
        if (deep !== other.under) continue;
        const facing = Math.cos(o.heading - c.heading) < -0.4;
        const reach = o.speed * Math.min(t, facing ? Math.max(this.foresee, SKILL.headOn) : this.foresee) + o.radius * RULES.snout;
        // Dönmekte olan rakibin çizgisi de o yana kayar
        const oh = o.heading + other.yawRate * Math.min(t, 1.2) * 0.5;
        const ox = Math.cos(oh);
        const oz = Math.sin(oh);
        const f = clamp((nx - o.x) * ox + (nz - o.z) * oz, 0, reach);
        const dx = nx - o.x - ox * f;
        const dz = nz - o.z - oz * f;
        const m = o.radius * RULES.bodyHalfWidth + extra;
        if (dx * dx + dz * dz < m * m) return t;
      }
      const near = 1 - (0.6 * t) / horizon;
      const { salt } = world;
      this.loot += near * (salt.at(nx, nz) + 0.5 * (salt.at(nx - sin * wing, nz + cos * wing) + salt.at(nx + sin * wing, nz - cos * wing)));
    }
    return horizon;
  }

  chooseGoal(body, world) {
    const c = body.c;
    const { rng, persona } = this;

    // Av: rakibin burnunun önünden geçip gövdeni duvar yap
    if (this.prey >= 0) {
      const o = world.bodies[this.preySlot].c;
      const far = (o.x - c.x) ** 2 + (o.z - c.z) ** 2 > 480 * 480;
      if (o.id !== this.prey || !o.alive || this.huntLeft <= 0 || far) {
        this.prey = -1;
        this.huntWait = 6 + rng() * 12;
        this.goalIn = 0;
      } else {
        const ox = Math.cos(o.heading);
        const oz = Math.sin(o.heading);
        const dx = c.x - o.x;
        const dz = c.z - o.z;
        const fwd = dx * ox + dz * oz;
        const lat = dz * ox - dx * oz;
        const d = Math.hypot(dx, dz);
        const w = c.radius + o.radius;
        if (fwd > w * 2 && d < w * 10) {
          // Öndeyiz: karşı tarafa kes
          const side = lat > 0 ? -1 : 1;
          this.gx = o.x + ox * (fwd + w * 1.5) - oz * side * w * 5;
          this.gz = o.z + oz * (fwd + w * 1.5) + ox * side * w * 5;
        } else {
          const lead = clamp(d * 0.95, 60, 260) + w * 2;
          this.gx = o.x + ox * lead;
          this.gz = o.z + oz * lead;
        }
        return;
      }
    }
    if (this.huntWait <= 0 && persona.hunt > 0) {
      this.huntWait = 3 + rng() * 6;
      if (rng() < persona.hunt) {
        let best = Infinity;
        for (let i = 0; i < this.nearCount; i++) {
          const o = world.bodies[this.near[i]].c;
          if (o.isPlayer && (persona.kind !== 'avci' || world.bodies[this.near[i]].age < SKILL.truce)) continue;
          const d = Math.hypot(o.x - c.x, o.z - c.z);
          // Arkadan kovalamak boşuna: hızlar eşit
          const fwd = (c.x - o.x) * Math.cos(o.heading) + (c.z - o.z) * Math.sin(o.heading);
          if (fwd < -40 || d > best) continue;
          best = d;
          this.prey = o.id;
          this.preySlot = this.near[i];
        }
        if (this.prey >= 0) {
          this.huntLeft = 6 + rng() * 6;
          return;
        }
      }
    }

    // Damar: yakını arc() içindeki tuz ödülü izletir; buradaki hedef bir sonraki zengin bölgedir
    const r = c.radius;
    const reached = (this.gx - c.x) ** 2 + (this.gz - c.z) ** 2 < (r * 5) ** 2;
    if (this.goalIn > 0 && !reached) return;
    this.goalIn = 1.5 + rng() * 2;
    if (rng() >= persona.wander && this.richest(c, world)) return;
    const a = c.heading + (rng() - 0.5) * 2;
    const d = 240 + rng() * 280;
    this.gx = c.x + Math.cos(a) * d;
    this.gz = c.z + Math.sin(a) * d;
    const m = Math.hypot(this.gx, this.gz);
    const lim = world.arenaRadius * 0.82;
    if (m > lim) {
      this.gx *= lim / m;
      this.gz *= lim / m;
    }
    this.goalIn = 4 + rng() * 4;
  }

  // Görüş içindeki en kazançlı kaba hücre; başkalarının başına yakın olan daha az çekici
  richest(c, world) {
    const { salt } = world;
    const { rng, persona } = this;
    const half = (COARSE * COARSE_CELL) / 2;
    const cos = Math.cos(c.heading);
    const sin = Math.sin(c.heading);
    const at = (v) => clamp(Math.floor((v + half) / COARSE_CELL), 0, COARSE - 1);
    const i0 = at(c.x - persona.sight);
    const i1 = at(c.x + persona.sight);
    const j0 = at(c.z - persona.sight);
    const j1 = at(c.z + persona.sight);
    let best = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const v = salt.coarse[j * COARSE + i];
        if (v < 2) continue;
        const x = (i + 0.5) * COARSE_CELL - half;
        const z = (j + 0.5) * COARSE_CELL - half;
        const dx = x - c.x;
        const dz = z - c.z;
        const d = Math.hypot(dx, dz) + 0.01;
        if (d < 40 + c.radius) continue;
        const ahead = (dx * cos + dz * sin) / d;
        let score = (Math.pow(v, 0.7) * (1.5 + ahead) * (1 + 0.4 * rng())) / (d + 70);
        if (score <= best) continue;
        for (let k = 0; k < this.nearCount; k++) {
          const o = world.bodies[this.near[k]].c;
          if ((o.x - x) ** 2 + (o.z - z) ** 2 < 130 * 130) score *= persona.kind === 'temkinli' ? 0.25 : 0.55;
        }
        if (score > best) {
          best = score;
          this.gx = x;
          this.gz = z;
        }
      }
    }
    return best > 0;
  }
}
