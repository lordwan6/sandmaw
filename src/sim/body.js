// Tek bir yaratığın fiziği: ağır baş (ileri + dikey dinamik + dalış) ve onu izleyen gövde zinciri.
//
// Baş, geçtiği yolu (x, z ve kumdaki gömülme) sabit aralıkla kaydeder; gövde bu yolun ÜZERİNDE kayar.
// Kum altındaki düğümü çevresindeki kum tünelde sıkıca tutar: bu yüzden gövde, başın çıktığı
// delikten sırayla çıkar ve daldığı delikten sırayla batar. Yüzeydeki düğümün kendi dikey hızı
// vardır: yerçekimi, kum teması ve komşu düğümlerle bağ.
import { BOOST, CREATURE, DIVE } from '../config.js';
import { STEP, PHYS, PLUNGE, SURGE, GROWTH, RULES } from './tuning.js';
import { clamp, lerp, ease } from './util.js';

const N = CREATURE.maxNodes;
const PATH = PHYS.pathSize;
const MASK = PATH - 1;
const DS = PHYS.pathStep;
const R_MIN = CREATURE.radius(CREATURE.startMass);
const R_MAX = CREATURE.radius(1e9);
const TAIL_EPS = 0.03; // yeni düğüm, kuyruk bu oranda uzayınca doğar (sıfır uzunlukta parça olmaz)

const SURFACE_SNOUT = 0.5; // yüzeydeki başın burun ucu en çok bu kadar gömülü sayılır

export class Body {
  constructor(index, heightAt) {
    this.index = index;
    this.heightAt = heightAt;
    // Dışarı açılan nesne (sözleşmedeki Creature)
    this.c = {
      id: -1, name: '', skin: 0, isPlayer: false, alive: false,
      mass: 0, score: 0, kills: 0,
      radius: 0, length: 0, spacing: 0,
      x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0, // pitch > 0 burun yukarı, roll > 0 sağa yatık
      speed: 0, verticalSpeed: 0, airborne: false,
      turn: 0, jaw: 0,
      strain: 0, buck: 0, // hayvanın direnci 0..1, çektiği yan -1..1
      diving: false, depth: 0, breath: 1,
      stamina: 1, boosting: false,
      spine: new Float32Array(N * 3),
      bury: new Float32Array(N), // (zemin - merkezY) / yarıçap
      nodeCount: 0,
      outsideTime: 0,
    };
    this.ny = new Float64Array(N); // düğüm yüksekliği
    this.nv = new Float64Array(N); // düğüm dikey hızı
    this.nt = new Float64Array(N); // düğümün son hedef yüksekliği
    this.ng = new Float64Array(N); // düğümün altındaki zemin
    this.ns = new Float64Array(N); // düğümün başa yol üzerindeki uzaklığı
    this.was = new Float64Array(N);
    this.late = new Float64Array(N); // ns'nin zincir boyuna göre gecikmesi
    this.nh = new Float64Array(N); // kumun tutuşu 0..1
    this.tunnel = new Uint8Array(N); // düğüm dalış tünelinde mi (kuyruğun duruş gereği batması sayılmaz)
    this.px = new Float64Array(PATH);
    this.pz = new Float64Array(PATH);
    this.pb = new Float64Array(PATH); // başın o noktadaki gömülmesi (m, + aşağı)
    this.clear();
  }

  clear() {
    this.dist = 0; // başın yatayda aldığı toplam yol
    this.last = 0; // son yol örneğinin sıra numarası (konumu last * DS)
    this.pending = 0; // yenmiş ama henüz bedene işlenmemiş kütle
    this.pull = 0; // zincir gerginliği
    this.yawRate = 0;
    this.yawAcc = 0;
    this.fight = 0; // hayvanın kendi çekişi (temper.js), zincir gerginliği cinsinden
    this.surge = 0; // hızlanmanın gövdeye işlemiş payı 0..1
    this.wave = 0; // çırpınışın evresi
    this.slope = 0; // başın altındaki eğim: ileri ve sağa
    this.side = 0;
    this.crush = 0; // çakılmayla ezilen kum (m)
    this.crushRate = 0;
    this.jolt = 0; // çakılmanın henüz işlenmemiş hız kaybı (m/s)
    this.apex = 0;
    this.course = 0; // hız yönü; başın yönünü geriden izler
    this.vh = 0;
    this.vy = 0;
    this.pitchRate = 0;
    this.rollRate = 0;
    this.traction = 1;
    this.airTime = 0;
    this.slamWait = 0;
    this.slam = 0; // bu adımdaki çakılma şiddeti
    this.sand = false; // baş tünel kipinde mi
    this.sink = 0; // gömülme hızı (m/s, + aşağı)
    this.buried = 0; // başın gömülmesi (m)
    this.under = false; // baş yüzeyin altında mı (olay eşiği)
    this.crossed = 0; // bu adımda: 1 daldı, -1 çıktı
    this.crossSpeed = 0;
    this.lastSeg = 0;
    this.respawnIn = 0;
    this.age = 0;
    this.gainRate = 0;
    this.meal = 0; // olay için biriken lokma
    this.mealWait = 0;
    this.moved = 0; // bu adımda alınan yol
    this.tx = this.tz = this.tb = 0;
    this.sx = this.sz = this.qx = this.qz = this.sy = this.sb = 0;
  }

  resize() {
    const c = this.c;
    const r = CREATURE.radius(c.mass);
    c.radius = r;
    c.length = CREATURE.length(c.mass);
    c.spacing = CREATURE.spacing(r);
    c.score = Math.max(0, Math.floor(c.mass - CREATURE.startMass + 1e-6));
    this.rest = r * CREATURE.rideHeight;
    const k = clamp((r - R_MIN) / (R_MAX - R_MIN), 0, 1);
    this.size = k;
    this.yawMax = lerp(PHYS.yawMax[0], PHYS.yawMax[1], k);
    this.pullTau = lerp(PHYS.pullRise[0], PHYS.pullRise[1], k) / 2.303;
    this.yawFreq = lerp(PHYS.yawFreq[0], PHYS.yawFreq[1], k);
    this.yawLag = this.pullTau + (2 * PHYS.yawDamp) / this.yawFreq; // komutun toplam gecikmesi
    this.grip = lerp(PHYS.grip[0], PHYS.grip[1], k);

    const old = c.nodeCount;
    const n = clamp(Math.ceil(c.length / c.spacing - TAIL_EPS) + 1, 3, N);
    this.lastSeg = c.length - (n - 2) * c.spacing;
    if (old > 0) {
      for (let i = old; i < n; i++) {
        this.ny[i] = this.ny[old - 1];
        this.nv[i] = this.nv[old - 1];
        this.nt[i] = this.nt[old - 1];
        this.tunnel[i] = this.tunnel[old - 1];
        this.ns[i] = this.ns[old - 1];
      }
    }
    c.nodeCount = n;
  }

  // s: baştan yay uzaklığı. Yüzeydeki duruşta düğümün gömülmesi (m)
  posture(s) {
    const c = this.c;
    const t = clamp((s / c.length - PHYS.sinkFrom) / (1 - PHYS.sinkFrom), 0, 1);
    return lerp(-this.rest, PHYS.sinkDepth * c.radius, t * t * (3 - 2 * t));
  }

  // Tünel ile duruşun derinine uyar; ikisinin kesiştiği yer kırık değil, yumuşak bir geçiştir
  blend(path, post) {
    const k = Math.min(0.7 * this.c.radius, path + this.rest, post + this.rest);
    const h = k - Math.abs(path - post);
    return Math.max(path, post) + (k > 0 && h > 0 ? (h * h) / (4 * k) : 0);
  }

  // dived: gövdenin tamamı kum altında başlar ve hemen yüzeye yönelir
  spawn({ id, name, skin, isPlayer, x, z, heading, mass, dived = false }) {
    const c = this.c;
    this.clear();
    c.id = id;
    c.name = name;
    c.skin = skin;
    c.isPlayer = isPlayer;
    c.alive = true;
    c.mass = mass;
    c.kills = 0;
    c.nodeCount = 0;
    this.resize();
    c.heading = heading;
    this.course = heading;
    c.x = x;
    c.z = z;
    c.turn = c.jaw = c.roll = c.strain = c.buck = 0;
    c.airborne = false;
    c.diving = false;
    c.breath = 1;
    c.stamina = 1;
    c.boosting = false;
    c.outsideTime = 0;
    const deep = dived ? DIVE.depth * c.radius : -this.rest;
    this.sand = this.under = dived;
    c.depth = dived ? 1 : 0;

    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    this.last = PATH - 1;
    this.dist = this.last * DS;
    for (let k = 0; k < PATH; k++) {
      const back = this.dist - k * DS;
      this.px[k] = x - cos * back;
      this.pz[k] = z - sin * back;
      this.pb[k] = deep;
    }

    const e = this.footprint();
    const slope = (this.heightAt(x + cos * e, z + sin * e) - this.heightAt(x - cos * e, z - sin * e)) / (2 * e);
    this.vh = CREATURE.baseSpeed / Math.sqrt(1 + slope * slope);
    this.vy = this.vh * slope;
    c.speed = CREATURE.baseSpeed;
    c.verticalSpeed = this.vy;
    c.pitch = Math.atan(slope);

    // Gövdeyi yerine yatır. Aralık yüksekliğe, yükseklik aralığa bağlı: her düğüm, yerleşmiş
    // komşusuna göre birkaç turda oturur; böylece ilk adımda hiçbiri yerinden sıçramaz.
    const n = c.nodeCount;
    let s = 0;
    let yPrev = 0;
    for (let i = 0; i < n; i++) {
      const seg = i === 0 ? 0 : i === n - 1 ? this.lastSeg : c.spacing;
      const lim = PHYS.maxSlope * seg;
      let y = yPrev;
      let at = s;
      let g = 0;
      for (let turn = 0; turn < 10; turn++) {
        const dy = y - yPrev;
        at = s + Math.sqrt(seg * seg - (i === 0 ? 0 : dy * dy));
        g = this.heightAt(x - cos * at, z - sin * at);
        this.nt[i] = g - Math.max(deep, this.posture(at));
        const goal = i === 0 ? this.nt[i] : clamp(this.nt[i], yPrev - lim, yPrev + lim);
        // Son turda yükseklik değişmez; konum tam bu biçime göre yazılmış olur
        if (turn < 9) y = turn < 3 ? goal : (y + goal) * 0.5;
      }
      s = at;
      yPrev = y;
      this.ny[i] = y;
      this.nv[i] = 0;
      this.ns[i] = at;
      this.tunnel[i] = dived ? 1 : 0;
      c.spine[i * 3] = x - cos * at;
      c.spine[i * 3 + 1] = y;
      c.spine[i * 3 + 2] = z - sin * at;
      c.bury[i] = (g - y) / c.radius;
    }
    c.y = this.ny[0];
    // Yüzeyde başlayan gövde ağırlığıyla kumulların üstüne yayılır (tünelde kum zaten tutar)
    if (!dived) for (let i = 0; i < 90; i++) this.stepNodes(STEP.max);
    this.buried = c.bury[0] * c.radius;
    this.moveSnout();
    this.moveSnout(); // önceki uç = şimdiki uç
  }

  // Tek seferlik komut: 1 dal, -1 çık. Nefes yetmiyorsa dalış yok sayılır.
  order(d) {
    const c = this.c;
    if (d > 0 && !c.diving && c.breath >= DIVE.minBreath) c.diving = true;
    else if (d < 0) c.diving = false;
  }

  // Burun ucu: (qx, qz) önceki alt adımdaki, (sx, sz) şimdiki yeri. Çarpışma aradaki çizgiyi tarar.
  // sy yüksekliği, sb gömülmesi (yarıçap cinsinden)
  moveSnout() {
    const c = this.c;
    const d = c.radius * (c.isPlayer ? RULES.playerSnout : RULES.snout);
    this.qx = this.sx;
    this.qz = this.sz;
    this.sx = c.x + Math.cos(c.heading) * d;
    this.sz = c.z + Math.sin(c.heading) * d;
    this.sy = c.y + Math.sin(c.pitch) * d;
    this.sb = (this.heightAt(this.sx, this.sz) - this.sy) / c.radius;
    // Yüzeydeki baş burnunu eğince (tepe, iniş) uç kuma girer ama dalmış sayılmaz:
    // yoksa altından geçen gömülü gövdeye çarpıp ölürdü
    if (!this.sand && this.sb > SURFACE_SNOUT) {
      this.sy += (this.sb - SURFACE_SNOUT) * c.radius;
      this.sb = SURFACE_SNOUT;
    }
  }

  footprint() {
    return Math.min(this.c.radius * 0.7, PHYS.footprint); // dev de kumul sırtlarını duyar
  }

  step(dt, input, boost = false) {
    const c = this.c;
    this.age += dt;
    this.slam = 0;
    this.crossed = 0;
    if (this.slamWait > 0) this.slamWait -= dt;

    if (this.pending > 0) {
      // length ~ mass^0.39 -> uzama hızı sınırı kütle hızına çevrilir
      const cap = (GROWTH.maxLengthRate * dt * c.mass) / (0.39 * c.length);
      const g = Math.min(cap, this.pending < 0.02 ? this.pending : this.pending * ease(GROWTH.rate * dt));
      this.pending -= g;
      c.mass += g;
      this.resize();
    }

    this.stepBoost(dt, boost);
    this.stepHead(dt, input);
    this.moveSnout();
    this.stepNodes(dt);
    this.stepBreath(dt);
  }

  // Dayanıklılık bitince ya da bırakılınca hızlanma durur; yeniden başlamak minStamina ister
  stepBoost(dt, want) {
    const c = this.c;
    c.boosting = !!want && (c.boosting ? c.stamina > 0 : c.stamina >= BOOST.minStamina);
    c.stamina = clamp(c.stamina + (c.boosting ? -dt / BOOST.stamina : dt / BOOST.recharge), 0, 1);
    if (c.stamina === 0) c.boosting = false;
    const grip = c.airborne ? SURGE.air : 1;
    const m0 = this.gain;
    this.surge = clamp(this.surge + (c.boosting ? dt / SURGE.rise : -dt / SURGE.fall) * grip, 0, 1);
    this.gainRate = (this.gain / m0 - 1) / dt;
    this.wave += (c.speed / (SURGE.waveLength * c.radius)) * dt;
    if (this.surge === 0) this.wave = 0;
  }

  // Hız çarpanı: 1 .. BOOST.speed
  get gain() {
    const k = this.surge;
    return 1 + (BOOST.speed - 1) * k * k * (3 - 2 * k);
  }

  get topSpeed() {
    return CREATURE.maxSpeed + CREATURE.baseSpeed * (this.gain - 1);
  }

  stepBreath(dt) {
    const c = this.c;
    if (this.under) {
      c.breath = Math.max(0, c.breath - dt / DIVE.breath);
      if (c.breath === 0) c.diving = false;
    } else {
      c.breath = Math.min(1, c.breath + dt / DIVE.recharge);
    }
  }

  stepHead(dt, input) {
    const c = this.c;
    const { heightAt } = this;
    const r = c.radius;

    // --- Dönüş: zincir gerilir -> tork -> açısal hız (az sönümlü yay: geç başlar, biraz savrulur, geç durur)
    this.pull += (input - this.pull) * ease(dt / this.pullTau);
    const authority = this.sand ? PLUNGE.steer : lerp(PHYS.airSteer, 1, this.traction);
    const w0 = this.yawRate;
    const gain = this.gain;
    const yawMax = this.yawMax * Math.pow(gain, SURGE.yaw);
    const wGoal = clamp(this.pull + this.fight, -1, 1) * yawMax * authority;
    const f0 = this.yawFreq;
    this.yawAcc += (f0 * f0 * (wGoal - w0) - 2 * PHYS.yawDamp * f0 * this.yawAcc) * dt;
    this.yawRate += this.yawAcc * dt;
    c.heading += (w0 + this.yawRate) * 0.5 * dt;
    c.turn = clamp(this.yawRate / yawMax, -1, 1);

    // --- Yanal kayma: hız yönü başı kumun tutuşu kadar izler
    const hold = this.grip * (1 - PHYS.gripLoss * c.turn * c.turn);
    const grip = lerp(PHYS.airGrip, hold, this.traction);
    if (!this.sand) this.course -= ((this.side * PHYS.gravity * PHYS.sideSlide) / c.speed) * this.traction * dt;
    this.course += (c.heading - this.course) * ease(grip * dt);
    const slip = clamp(c.heading - this.course, -PHYS.maxSlip, PHYS.maxSlip);
    this.course = c.heading - slip;
    // Hızlanırken gövde yılankavi çırpınır; başın baktığı yön sabit kalır, izi kıvrılır
    const track = this.course + SURGE.weave * this.surge * Math.sin(this.wave);
    const cos = Math.cos(track);
    const sin = Math.sin(track);

    // --- Zemin: ayak izi kadar geniş örneklenir, tek hücrelik pürüzler başı titretmez
    const e = this.footprint();
    const hf = heightAt(c.x + cos * e, c.z + sin * e);
    const hb = heightAt(c.x - cos * e, c.z - sin * e);
    const slope = (hf - hb) / (2 * e);
    const ground = 0.5 * heightAt(c.x, c.z) + 0.25 * (hf + hb);
    const embed = r * PHYS.embed;
    this.slope = slope;
    this.stepCrush(dt);
    const gap = c.y - ground - this.rest + this.crush;

    // Dalış başlar: havadaysa önce kuma değmesi beklenir
    if (!this.sand && c.diving && !c.airborne && gap < embed) {
      this.sand = true;
      this.sink = slope * this.vh - this.vy;
      this.airTime = 0;
    }

    const x0 = c.x;
    const z0 = c.z;
    const y0 = c.y;
    const b0 = this.buried;
    this.side = 0;

    // İtki, sürükleme, kayma bedeli (hareket doğrultusunda ivme)
    this.traction = this.sand ? 1 : clamp(1 - gap / embed, 0, 1);
    const v = Math.max(1, Math.hypot(this.vh, this.vy));
    const q = v / (CREATURE.baseSpeed * gain);
    const load = q > 1 ? 1 + (q * q - 1) * PHYS.overDrag : q * q;
    const drag = PHYS.thrust * load * lerp(PHYS.airDrag, 1, this.traction);
    const skid = PHYS.slipDrag * Math.abs(Math.sin(slip)) * v * this.traction;
    const lost = this.jolt * ease(5 * dt);
    this.jolt -= lost;
    const a = PHYS.thrust * this.traction - drag - skid - lost / dt + v * this.gainRate;

    if (this.sand) this.stepTunnel(dt, a, v, cos, sin);
    else {
      this.vh += (this.vh / v) * a * dt;
      this.vy += (this.vy / v) * a * dt - PHYS.gravity * dt;
      const hr = heightAt(c.x - sin * e, c.z + cos * e);
      const hl = heightAt(c.x + sin * e, c.z - cos * e);
      this.side = (hr - hl) / (2 * e);
      this.stepSurface(dt, slope, ground + this.rest - this.crush, gap, embed, cos, sin);
    }

    // --- Yol geçmişi: konum + gömülme. Yüzeydeyken yalnız çakılma çukuru duruştan derin olabilir.
    const h = heightAt(c.x, c.z);
    this.buried = this.sand ? h - c.y : Math.min(h - c.y, this.crush * PHYS.trench - this.rest);
    const step = Math.hypot(c.x - x0, c.z - z0);
    const d0 = this.dist;
    this.dist = d0 + step;
    this.moved = step;
    while ((this.last + 1) * DS <= this.dist) {
      this.last++;
      const f = (this.last * DS - d0) / step;
      const k = this.last & MASK;
      this.px[k] = x0 + (c.x - x0) * f;
      this.pz[k] = z0 + (c.z - z0) * f;
      this.pb[k] = b0 + (this.buried - b0) * f;
    }

    // --- Yüzey geçişi
    const b = this.sand ? this.buried / r : 0;
    if (!this.under && b > PLUNGE.under) {
      this.under = true;
      this.crossed = 1;
    } else if (this.under && b < PLUNGE.out) {
      this.under = false;
      this.crossed = -1;
      this.crossSpeed = Math.max(0, -this.sink);
    }
    c.depth = this.sand ? clamp((this.buried + this.rest) / (DIVE.depth * r + this.rest), 0, 1) : 0;

    // Gerçek dikey hız: kumun itişi dahil (dururken 0; vy tek başına küçük bir batma hızı taşır)
    c.verticalSpeed = (c.y - y0) / dt;

    // --- Duruş: kritik sönümlü yaylar (titreşimsiz)
    const w = lerp(9, 5, this.size);
    const pitchGoal = Math.atan2(c.verticalSpeed, Math.max(1, this.vh));
    this.pitchRate += (w * w * (pitchGoal - c.pitch) - 2 * w * this.pitchRate) * dt;
    c.pitch += this.pitchRate * dt;
    const wr = lerp(5, 2.6, this.size); // yatış daha da ağırdır
    const rollGoal = 0.34 * c.turn + 0.6 * Math.atan(-this.side) * this.traction;
    this.rollRate += (wr * wr * (rollGoal - c.roll) - 2 * wr * this.rollRate) * dt;
    c.roll += this.rollRate * dt;
  }

  // Ezilen kum: çakılmada hızla çöker, kritik sönümle ağır ağır geri gelir
  stepCrush(dt) {
    if (this.crush === 0 && this.crushRate === 0) return;
    const w = lerp(PHYS.crushFreq[0], PHYS.crushFreq[1], this.size);
    this.crushRate -= (w * w * this.crush + 2 * w * this.crushRate) * dt;
    this.crush += this.crushRate * dt;
    if (this.crush < 0.01 && this.crushRate <= 0) this.crush = this.crushRate = 0;
  }

  land(impact) {
    const drop = Math.max(0, this.apex - this.c.y);
    const hit = ((impact - PHYS.slamMin) / (PHYS.slamFull - PHYS.slamMin)) * lerp(PHYS.slamMass[0], PHYS.slamMass[1], this.size);
    const force = Math.max(0, hit + drop * PHYS.slamDrop);
    this.slam = PHYS.slamBase + (1 - PHYS.slamBase) * (1 - Math.exp(-PHYS.slamCurve * force));
    this.slamWait = PHYS.slamCooldown;
    const w = lerp(PHYS.crushFreq[0], PHYS.crushFreq[1], this.size);
    this.crushRate += this.slam * PHYS.crush * this.c.radius * Math.E * w;
    this.jolt += this.slam * lerp(PHYS.jolt[0], PHYS.jolt[1], this.size);
  }

  // Kum altı: baş, zemine göre gömülmesini ivmesi sınırlı yumuşak bir yayla değiştirir
  stepTunnel(dt, a, v0, cos, sin) {
    const c = this.c;
    const { heightAt } = this;
    const r = c.radius;
    let v = v0 + (a - PHYS.gravity * PLUNGE.gravityShare * (this.vy / v0)) * dt;
    v = clamp(v, CREATURE.minSpeed, this.topSpeed);

    const accel = lerp(PLUNGE.accel[0], PLUNGE.accel[1], this.size);
    const top = lerp(PLUNGE.maxSlope[0], PLUNGE.maxSlope[1], this.size) * v;
    const e = r * PLUNGE.follow;
    const groundAt = (x, z) => 0.5 * heightAt(x, z)
      + 0.25 * (heightAt(x + cos * e, z + sin * e) + heightAt(x - cos * e, z - sin * e));
    const b0 = groundAt(c.x, c.z) - c.y;
    let goal;
    if (c.diving) {
      const err = DIVE.depth * r - b0;
      // Frenleme mesafesine göre hız: hedefe taşmadan oturur
      goal = Math.sign(err) * Math.min(top, Math.sqrt(1.5 * accel * Math.abs(err)), Math.abs(err) * 5);
    } else {
      const exit = PLUNGE.exit * Math.sqrt(r);
      goal = -Math.min(top, Math.sqrt(exit * exit + accel * Math.max(0, b0)));
    }
    this.sink += clamp(goal - this.sink, -accel * dt, accel * dt);

    const vyMax = 0.8 * v;
    this.vh = Math.sqrt(Math.max(v * v - this.vy * this.vy, v * v * 0.36));
    c.x += cos * this.vh * dt;
    c.z += sin * this.vh * dt;
    const want = groundAt(c.x, c.z) - (b0 + this.sink * dt);
    this.vy = clamp((want - c.y) / dt, -vyMax, vyMax);
    c.y += this.vy * dt;
    c.speed = v;
    c.airborne = false;

    // Yüzeye varınca serbest: kalan yukarı hız başı biraz havaya kaldırabilir
    if (!c.diving && heightAt(c.x, c.z) - c.y <= -this.rest) {
      this.sand = false;
      this.vh = Math.sqrt(Math.max(v * v - this.vy * this.vy, v * v * 0.36));
    }
  }

  stepSurface(dt, slope, rest, gap, embed, cos, sin) {
    const c = this.c;
    const r = c.radius;

    // --- Kum teması: yüzeye dik göreli hız söner. Yokuşta yavaşlama buradan kendiliğinden çıkar.
    const rel = this.vy - slope * this.vh;
    const g2 = 1 + slope * slope;
    if (gap <= 0) {
      const impact = -rel / Math.sqrt(g2);
      if (impact > PHYS.slamMin && this.slamWait <= 0 && this.airTime > PHYS.slamAirTime) this.land(impact);
      c.airborne = false;
      this.airTime = 0;
    } else {
      if (gap > embed) c.airborne = true;
      if (gap > PHYS.hop && this.crushRate <= 0) {
        this.apex = this.airTime > 0 ? Math.max(this.apex, c.y) : c.y;
        this.airTime += dt;
      }
    }
    if (this.traction > 0) {
      const f = gap <= 0 ? ease(PHYS.headDamp * dt) : ease(lerp(PHYS.headCling[0], PHYS.headCling[1], this.size) * this.traction * dt);
      const j = (f * rel) / g2;
      this.vy -= j;
      this.vh += j * slope;
    }

    // --- Hız sınırları: yaratık asla durmaz
    this.vy = clamp(this.vy, -CREATURE.maxSpeed * 0.8, CREATURE.maxSpeed * 0.6);
    const top = this.topSpeed;
    let sp = Math.hypot(this.vh, this.vy);
    if (sp > top || sp < CREATURE.minSpeed || this.vh < 0) {
      sp = clamp(sp, CREATURE.minSpeed, top);
      this.vh = Math.sqrt(Math.max(0, sp * sp - this.vy * this.vy));
    }
    c.speed = sp;

    // --- İlerle
    const step = this.vh * dt;
    c.x += cos * step;
    c.z += sin * step;
    c.y += this.vy * dt;
    if (gap < 0) c.y -= gap * ease(PHYS.headPush * dt);
    const floor = Math.max(rest - r * PHYS.headFloor, rest - this.rest + this.crush - r * PHYS.headSunk) + slope * step;
    if (c.y < floor) c.y = floor;
  }

  // Yolun, başlangıçtan 'at' metre ilerideki noktası: tx, tz ve gömülme tb
  trace(at) {
    const { px, pz, pb } = this;
    const lastPos = this.last * DS;
    let p = this.last & MASK;
    if (at >= lastPos) {
      const f = Math.min(1, (at - lastPos) / Math.max(1e-9, this.dist - lastPos));
      this.tx = px[p] + (this.c.x - px[p]) * f;
      this.tz = pz[p] + (this.c.z - pz[p]) * f;
      this.tb = pb[p] + (this.buried - pb[p]) * f;
      return;
    }
    const u = at / DS;
    const k = Math.floor(u);
    const f = u - k;
    p = k & MASK;
    const o = (k + 1) & MASK;
    this.tx = px[p] + (px[o] - px[p]) * f;
    this.tz = pz[p] + (pz[o] - pz[p]) * f;
    this.tb = pb[p] + (pb[o] - pb[p]) * f;
  }

  // Düğümlerin başa yol üzerindeki uzaklığı (ns). Zincir uzamaz: dikleşen gövde yatayda kısalır.
  // Gövde doğrulunca biriken pay arkadaki düğümlere bir anda değil, sınırlı hızla yansır; geciken
  // pay komşulara yayılır ki aralık belirgin bozulmasın.
  settleArc(slack) {
    const { ny, ns, late, was } = this;
    const { nodeCount: n, spacing: sp } = this.c;
    let s = 0;
    for (let i = 1; i < n; i++) {
      const seg = i === n - 1 ? this.lastSeg : sp;
      const lim = PHYS.maxSlope * seg;
      const dy = clamp(ny[i] - ny[i - 1], -lim, lim);
      s += Math.sqrt(seg * seg - dy * dy);
      const e = s - ns[i];
      was[i] = ns[i];
      late[i] = Math.sign(e) * Math.max(0, Math.abs(e) - slack);
      ns[i] = s;
    }
    const lean = PHYS.lateShare * sp;
    const end = Math.min(lean, this.lastSeg * 0.3);
    for (let i = 2; i < n; i++) {
      const k = i === n - 1 ? end : lean;
      if (late[i - 1] > 0) late[i] = Math.max(late[i], late[i - 1] - k);
      else if (late[i - 1] < 0) late[i] = Math.min(late[i], late[i - 1] + k);
    }
    for (let i = n - 2; i > 0; i--) {
      const k = i === n - 2 ? end : lean;
      if (late[i + 1] > 0) late[i] = Math.max(late[i], late[i + 1] - k);
      else if (late[i + 1] < 0) late[i] = Math.min(late[i], late[i + 1] + k);
    }
    // Yayılan pay da bir düğümü sıçratmasın
    const top = slack * PHYS.slackTop;
    for (let i = 1; i < n; i++) ns[i] = clamp(ns[i] - late[i], was[i] - top, was[i] + top);
  }

  stepNodes(dt) {
    const c = this.c;
    const { heightAt, ny, nv, nt, ng, nh, rest } = this;
    const spine = c.spine;
    const n = c.nodeCount;
    const sp = c.spacing;
    const r = c.radius;
    const inv = 1 / dt;
    const damp = ease(PHYS.bodyDamp * dt);
    const push = ease(PHYS.bodyPush * dt);
    const cling = ease(PHYS.bodyCling * dt);
    const holdDamp = ease(PHYS.holdDamp * dt);
    const holdPush = ease(PHYS.holdPush * dt);
    const span = 1 / (PHYS.holdSpan * r);
    const embed = r * PHYS.embed;
    const gdt = PHYS.bodyGravity * dt;
    const slack = PHYS.slack * dt;
    const fall = PHYS.nodeFall * dt;

    spine[0] = c.x;
    spine[1] = c.y;
    spine[2] = c.z;
    ny[0] = c.y;
    nv[0] = this.vy;
    nh[0] = 1;
    ng[0] = heightAt(c.x, c.z);
    this.tunnel[0] = this.buried > RULES.buried * r ? 1 : 0;

    // 1) Yatay yerleşim + tek tek dikey dinamik
    this.settleArc(slack);
    for (let i = 1; i < n; i++) {
      const y0 = ny[i];
      const back = this.ns[i];

      const at = this.dist - back;
      const post = this.posture(back);
      // Hedefin hızı yol boyunca ölçülür. Hedefler arası farktan türetilirse, düğümün kendi yüksekliği
      // aralığını, aralığı hedefini oynatır ve dik tünelde titreşim doğar.
      this.trace(at - this.moved);
      const tPrev = heightAt(this.tx, this.tz) - this.blend(this.tb, post);
      this.trace(at);
      const x = this.tx;
      const z = this.tz;
      spine[i * 3] = x;
      spine[i * 3 + 2] = z;

      // Hedef: başın açtığı tünel ya da duruşun gerektirdiği gömülme, hangisi derinse
      const deep = this.blend(this.tb, post);
      this.tunnel[i] = this.tb > RULES.buried * r ? 1 : 0;
      const hold = clamp((deep + rest) * span, 0, 1);
      const g = heightAt(x, z);
      const t = g - deep;
      const gv = clamp((t - tPrev) * inv, -60, 60);
      ng[i] = g;
      nh[i] = hold;
      nt[i] = t;
      let vy = nv[i] - gdt * (1 - hold);
      let y = y0 + vy * dt;
      const gap = y - t;
      if (gap < 0) {
        vy += (gv - vy) * Math.max(damp, hold * holdDamp);
        y = y0 + vy * dt;
        if (y < t) y += (t - y) * Math.max(push, hold * holdPush);
      } else if (hold > 0 || gap < embed) {
        vy += (gv - vy) * Math.max(gap < embed ? cling * (1 - gap / embed) : 0, hold * holdDamp);
        y = y0 + vy * dt;
        if (y > t) y += (t - y) * hold * holdPush;
      }
      ny[i] = clamp(y, y0 - fall, y0 + fall);
      nv[i] = vy;
    }

    // 2) Komşu bağı: eğilme direnci ve iç sürtünme (iki yönlü süpürme, yön yanlılığı kalmasın).
    // Direnç yarıçapla azalır: uzun gövde kumullar arasında köprü kurmaz, kendi ağırlığıyla yatar.
    // Tüneldeki düğümü kum tutar; komşusu onu yerinden oynatamaz.
    const bend = ease(PHYS.bend * 0.5 * dt);
    const strain = ease(PHYS.strain * dt) * 0.5;
    const stiff = PHYS.bendStiff * (R_MIN / r) * 0.5 * dt;
    for (let i = 1; i < n - 1; i++) {
      const loose = 1 - nh[i];
      if (loose === 0) continue;
      const k = ((ny[i - 1] + ny[i + 1]) * 0.5 - ny[i]) * loose;
      ny[i] += k * bend;
      nv[i] += k * stiff + ((nv[i - 1] + nv[i + 1]) * 0.5 - nv[i]) * strain * loose;
    }
    for (let i = n - 2; i > 0; i--) {
      const loose = 1 - nh[i];
      if (loose === 0) continue;
      const k = ((ny[i - 1] + ny[i + 1]) * 0.5 - ny[i]) * loose;
      ny[i] += k * bend;
      nv[i] += k * stiff + ((nv[i - 1] + nv[i + 1]) * 0.5 - nv[i]) * strain * loose;
    }

    // 3) Kesin sınırlar: zincir dikleşemez, gövde kumun dibine geçemez
    const floor = r * PHYS.bodyFloor;
    c.bury[0] = (ng[0] - c.y) / r;
    for (let i = 1; i < n; i++) {
      const lim = PHYS.maxSlope * (i === n - 1 ? this.lastSeg : sp);
      const d = ny[i] - ny[i - 1];
      if (d > lim) {
        ny[i] = ny[i - 1] + lim;
        if (nv[i] > nv[i - 1]) nv[i] = nv[i - 1];
      } else if (d < -lim) {
        ny[i] = ny[i - 1] - lim;
        if (nv[i] < nv[i - 1]) nv[i] = nv[i - 1];
      }
      if (ny[i] < nt[i] - floor) {
        ny[i] = nt[i] - floor;
        if (nv[i] < 0) nv[i] = 0;
      }
      spine[i * 3 + 1] = ny[i];
      c.bury[i] = (ng[i] - ny[i]) / r;
    }
  }
}
