// Sandmaw simülasyonu. three.js'e ve tarayıcıya bağımlı değildir; Node'da da çalışır.
// Sözleşme: docs/TASARIM.md. Kullanım: createSim({...}) -> spawnPlayer / step / drainEvents / state
import { CREATURE, FREE_SKINS, MODES, ROAR, SKINS, WORLD } from '../config.js';
import { STEP, RULES, PLUNGE, VEIN, TEMPER, SKIM, SPOILS, GEYSER } from './tuning.js';
import { clamp, ease, lerp, makeRng, segSeg2 } from './util.js';
import { Body } from './body.js';
import { BodyGrid, touches } from './bodygrid.js';
import { SaltField } from './salt.js';
import { Bot, BOT_NAMES } from './bots.js';
import { Temper } from './temper.js';

const NO_EVENTS = Object.freeze([]);
const TAU = Math.PI * 2;

export function createSim({ seed = 1, heightAt, arenaRadius: fullRadius = WORLD.arenaRadius, botCount = 7, names = BOT_NAMES, lively = false } = {}) {
  if (typeof heightAt !== 'function') throw new TypeError('createSim: heightAt(x, z) gerekli');
  const rng = makeRng(seed);
  let arenaRadius = fullRadius; // kapanan fırtınada daralır
  const bots = Math.min(botCount, CREATURE.maxCreatures - 1);

  const bodies = []; // 0..bots-1 bot, sonda (varsa) oyuncu
  const drivers = [];
  const mood = makeRng(seed ^ 0x5bd1e995); // huyun kendi rastgelesi: botların kararlarını kaydırmaz
  const tempers = Array.from({ length: CREATURE.maxCreatures }, () => new Temper(mood));
  const forced = []; // yalnız testler: yuvaya sabit girdi
  const pushed = []; // yalnız testler: yuvanın hızlanma girdisi
  const orders = new Int8Array(CREATURE.maxCreatures); // yalnız testler: tek seferlik dalış komutu
  const dead = new Uint8Array(CREATURE.maxCreatures); // bu adımda ölenler: 1 gövde, 2 baş, 3 fırtına
  const killer = new Int32Array(CREATURE.maxCreatures);
  const salt = new SaltField({ rng, arenaRadius });
  const grid = new BodyGrid(bodies, CREATURE.maxCreatures);
  const world = { bodies, salt, grid, arenaRadius };
  const state = { time: 0, playerId: -1, creatures: [], salt: salt.pub, arenaRadius, mode: 'serbest', clock: 0, left: 0, rivals: 0, crown: -1, geyser: null };

  let events = [];
  let nextId = 1;
  let player = null;

  // Tür, püskürme ve ganimet
  const luck = makeRng(seed ^ 0x2f6e2b1); // püskürmelerin kendi rastgelesi
  const between = ([a, b]) => lerp(a, b, luck());
  let mode = MODES.serbest;
  let over = false; // sürüş kuralla bitti (süre doldu ya da son kalan oldu)
  let sweepIn = 0;
  let crownIn = 0;
  let geyserIn = between(GEYSER.first);
  let skimTime = 0;
  let skimBody = -1;
  let skimWait = 0; // aynı gövdeyi yeniden saymaya kalan
  let skimLast = -1;
  let chain = 0;
  let chainLeft = 0;
  let streak = 0;
  let streakLeft = 0;

  const spot = { x: 0, z: 0, heading: 0 };

  // Boş, düz ve önü açık bir yer arar: hem yatacağı çizgi hem önündeki yol başkalarından uzak olmalı
  function findSpot(mass, self, spread) {
    const length = CREATURE.length(mass);
    const from = -length;
    const to = 300;
    let bestScore = -Infinity;
    for (let tries = 0; tries < 80; tries++) {
      const r = arenaRadius * spread * Math.sqrt(rng());
      const a = rng() * TAU;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = rng() * TAU;
      const cos = Math.cos(h);
      const sin = Math.sin(h);
      const ex = x + cos * to;
      const ez = z + sin * to;
      if (Math.hypot(ex, ez) > arenaRadius - 60) continue;
      if (Math.hypot(x + cos * from, z + sin * from) > arenaRadius + 60) continue;
      let near = 600;
      for (let b = 0; b < bodies.length; b++) {
        const c = bodies[b].c;
        if (b === self || !c.alive) continue;
        // Rakip düğümü ile doğru parçamız arasındaki uzaklık; başların önü ayrıca tehlikeli
        for (let i = 0; i < c.nodeCount; i += 3) {
          near = Math.min(near, segDist(x, z, cos, sin, from, to, c.spine[i * 3], c.spine[i * 3 + 2]) - c.radius);
        }
        for (let q = 55; q <= 330; q += 55) {
          const hx = c.x + Math.cos(c.heading) * q;
          const hz = c.z + Math.sin(c.heading) * q;
          near = Math.min(near, segDist(x, z, cos, sin, from, to, hx, hz) - c.radius);
        }
      }
      const slope = Math.abs(heightAt(x + cos * 9, z + sin * 9) - heightAt(x - cos * 9, z - sin * 9)) / 18;
      const score = Math.min(near, 330) - slope * 60;
      if (score > bestScore) {
        bestScore = score;
        spot.x = x;
        spot.z = z;
        spot.heading = h;
      }
    }
    if (bestScore === -Infinity) {
      spot.x = 0;
      spot.z = 0;
      spot.heading = rng() * TAU;
    }
    return spot;
  }

  function segDist(x, z, cos, sin, from, to, px, pz) {
    const dx = px - x;
    const dz = pz - z;
    const f = clamp(dx * cos + dz * sin, from, to);
    return Math.hypot(dx - cos * f, dz - sin * f);
  }

  function place(body, info, at) {
    // Kum altında doğar ve hemen yüzeye yönelir: koca gövde bir anda belirmez
    tempers[body.index].reset();
    body.spawn({ ...info, id: nextId++, x: at.x, z: at.z, heading: at.heading, dived: true });
    const c = body.c;
    events.push({ type: 'spawn', id: c.id, x: c.x, y: c.y, z: c.z });
  }

  function freeName() {
    const start = Math.floor(rng() * names.length);
    for (let i = 0; i < names.length; i++) {
      const name = names[(start + i) % names.length];
      let used = false;
      for (const b of bodies) if (b.c.alive && b.c.name === name) used = true;
      if (!used) return name;
    }
    return names[start];
  }

  function spawnBot(slot, range) {
    const mass = Math.round(lerp(range[0], range[1], Math.pow(rng(), 1.9)));
    const info = { name: freeName(), skin: Math.floor(rng() * FREE_SKINS), isPlayer: false, mass };
    place(bodies[slot], info, findSpot(mass, slot, 0.88));
    drivers[slot].reset();
  }

  function spawnPlayer({ name = 'Çapacı', skin = 0 } = {}) {
    if (!player) {
      player = new Body(bodies.length, heightAt);
      bodies.push(player);
      state.creatures.push(player.c);
    }
    player.c.alive = false;
    const info = {
      name: String(name),
      skin: clamp(Math.floor(Number(skin)) || 0, 0, SKINS.length - 1),
      isPlayer: true,
      mass: CREATURE.startMass,
    };
    place(player, info, findSpot(info.mass, player.index, 0.7));
    state.playerId = player.c.id;
    over = false;
    state.clock = 0;
    skimTime = skimWait = chain = chainLeft = streak = streakLeft = 0;
    skimBody = skimLast = -1;
    grid.rebuild();
    return player.c;
  }

  function setArena(radius) {
    arenaRadius = world.arenaRadius = state.arenaRadius = radius;
  }

  // Yeni oyun türü. Serbestten serbeste geçerken dünya sürer; yoksa herkes baştan başlar.
  function start(id = 'serbest') {
    const next = MODES[id] ?? MODES.serbest;
    const fresh = mode !== MODES.serbest || next !== MODES.serbest;
    mode = next;
    over = false;
    state.mode = next.id;
    state.clock = 0;
    state.left = next.seconds ?? 0;
    state.rivals = bots;
    if (!fresh) return;
    setArena(fullRadius);
    salt.refill(fullRadius);
    state.geyser = null;
    state.crown = -1;
    geyserIn = between(GEYSER.first);
    for (const b of bodies) b.c.alive = false;
    for (let i = 0; i < bots; i++) spawnBot(i, i < bots - RULES.smallBots ? RULES.botMass : RULES.smallMass);
    grid.rebuild();
  }

  // Süre, daralan arena ve son kalan
  function runMode(dt) {
    let rivals = 0;
    for (let i = 0; i < bots; i++) if (bodies[i].c.alive) rivals++;
    state.rivals = rivals;
    if (over || mode === MODES.serbest || !player?.c.alive) return;
    state.clock += dt;
    if (mode.seconds) {
      state.left = Math.max(0, mode.seconds - state.clock);
      if (state.left === 0) {
        over = true;
        events.push({ type: 'finish', id: player.c.id, reason: 'time' });
      }
      return;
    }
    const { calm, over: span, radius, end, endOver } = mode.closing;
    const late = clamp((state.clock - calm - span) / endOver, 0, 1);
    setArena(late > 0 ? lerp(radius, end, late) : lerp(fullRadius, radius, clamp((state.clock - calm) / span, 0, 1)));
    sweepIn -= dt;
    if (sweepIn <= 0 && state.clock > calm) {
      sweepIn = 1;
      salt.shrink(arenaRadius, Math.max(0.2, (arenaRadius / fullRadius) ** 2));
    }
    if (rivals === 0) {
      over = true;
      events.push({ type: 'finish', id: player.c.id, reason: 'last' });
    }
  }

  // Taç en iri solucanındır
  function crownBiggest(dt) {
    crownIn -= dt;
    if (crownIn > 0) return;
    crownIn = 0.5;
    let best = null;
    for (const b of bodies) if (b.c.alive && b.c.mass >= SPOILS.crownFrom && (!best || b.c.mass > best.mass)) best = b.c;
    const id = best ? best.id : -1;
    if (id === state.crown) return;
    state.crown = id;
    if (best) events.push({ type: 'crown', id, x: best.x, y: best.y, z: best.z, name: best.name });
  }

  // Kızıltuz püskürmesi: kabarır, fışkırır, söner
  function runGeyser(dt) {
    const g = state.geyser;
    if (!g) {
      geyserIn -= dt;
      if (geyserIn > 0) return;
      const at = { x: 0, z: 0 };
      let best = -Infinity;
      for (let t = 0; t < 12; t++) {
        const r = arenaRadius * 0.74 * Math.sqrt(luck());
        const a = luck() * TAU;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        let near = 420;
        for (const b of bodies) if (b.c.alive) near = Math.min(near, Math.hypot(b.c.x - x, b.c.z - z));
        // Oyuncu yetişebilsin
        const away = player?.c.alive ? Math.max(0, Math.hypot(player.c.x - x, player.c.z - z) - 480) : 0;
        const score = near - away * 0.8;
        if (score > best) {
          best = score;
          at.x = x;
          at.z = z;
        }
      }
      state.geyser = { ...at, y: heightAt(at.x, at.z), phase: 'warn', left: GEYSER.warn, taken: false };
      events.push({ type: 'geyser-warn', id: -1, x: at.x, y: state.geyser.y, z: at.z });
      return;
    }
    g.left -= dt;
    if (g.phase === 'pour') salt.spring(g.x, g.z, GEYSER.radius, dt / GEYSER.pour);
    if (g.phase !== 'warn' && !g.taken && player?.c.alive && !player.under && (player.c.x - g.x) ** 2 + (player.c.z - g.z) ** 2 < GEYSER.reach ** 2) {
      g.taken = true;
      events.push({ type: 'geyser-reach', id: player.c.id, x: g.x, y: g.y, z: g.z });
    }
    if (g.left > 0) return;
    if (g.phase === 'warn') {
      g.phase = 'pour';
      g.left = GEYSER.pour;
      events.push({ type: 'geyser', id: -1, x: g.x, y: g.y, z: g.z, strength: 1 });
    } else if (g.phase === 'pour') {
      g.phase = 'rest';
      g.left = GEYSER.stay;
    } else {
      state.geyser = null;
      geyserIn = between(GEYSER.every);
    }
  }

  // Kıl payı geçiş yalnız oyuncu için sayılır
  function skim(dt) {
    skimWait -= dt;
    if (chain > 0 && (chainLeft -= dt) <= 0) chain = 0;
    if (streak > 0 && (streakLeft -= dt) <= 0) streak = 0;
    if (!player?.c.alive) return;
    const c = player.c;
    const near = player.under || c.airborne || player.age < 3 ? -1
      : grid.sweep(player.qx, player.qz, player.sx, player.sz, player.index, nose(c) + c.radius * SKIM.gap, player.sy, c.radius, player.sb, true);
    const lasted = near >= 0 && near === skimBody ? skimTime + dt : skimTime;
    const done = near !== skimBody || lasted >= SKIM.most;
    if (done && skimBody >= 0 && lasted >= SKIM.hold && !(skimBody === skimLast && skimWait > 0) && bodies[skimBody].c.alive) {
      chain = Math.min(5, chain + 1);
      chainLeft = SKIM.chain;
      skimLast = skimBody;
      skimWait = SKIM.again;
      c.stamina = Math.min(1, c.stamina + SKIM.stamina);
      player.pending += SKIM.mass * chain;
      events.push({ type: 'skim', id: c.id, x: c.x, y: c.y, z: c.z, chain, bonus: SKIM.mass * chain, name: bodies[skimBody].c.name });
    }
    skimTime = near === skimBody && !done ? lasted : 0;
    skimBody = near;
  }

  // Oyuncunun böğürmesi: yakındaki, çok iri olmayan herkes ürker
  function roar() {
    const c = player?.c;
    if (!c?.alive) return;
    let count = 0;
    let bold = 0;
    for (let i = 0; i < bots; i++) {
      const o = bodies[i].c;
      if (!o.alive || Math.hypot(o.x - c.x, o.z - c.z) > ROAR.range) continue;
      if (o.mass > c.mass * ROAR.brave) {
        bold++;
        continue;
      }
      count++;
      drivers[i].scare(c.x, c.z, ROAR.fear);
      if (o.diving) bodies[i].order(-1);
    }
    events.push({ type: 'scare', id: c.id, x: c.x, y: c.y, z: c.z, count, bold });
  }

  // Kıranın ganimeti: nefes ve güç tazelenir, art arda kırış ve kral kütle verir
  function spoils(body, crowned) {
    const c = body.c;
    c.stamina = c.breath = 1;
    streak = streakLeft > 0 ? streak + 1 : 1;
    streakLeft = SPOILS.streak;
    let bonus = crowned ? SPOILS.crownMass : 0;
    if (streak > 1) bonus += SPOILS.streakMass * streak;
    body.pending += bonus;
    return bonus;
  }

  function finish(slot) {
    const body = bodies[slot];
    const c = body.c;
    const by = killer[slot] >= 0 ? bodies[killer[slot]].c : null;
    c.alive = false;
    c.mass += body.pending; // yolda kalan lokma da yığına düşer
    body.pending = 0;
    if (by) by.kills++;
    const crown = c.id === state.crown;
    if (crown) crownIn = 0;
    const bonus = by && by.isPlayer && by.alive && !dead[killer[slot]] ? spoils(bodies[killer[slot]], crown) : 0;
    events.push({
      type: 'death', id: c.id, killerId: by ? by.id : -1,
      reason: dead[slot] === 1 ? 'body' : dead[slot] === 2 ? 'head' : 'storm',
      x: c.x, y: c.y, z: c.z, name: c.name, killerName: by ? by.name : '',
      crown, bonus, streak: by?.isPlayer ? streak : 0,
    });
    salt.seam(c);
    body.respawnIn = lerp(RULES.respawn[0], RULES.respawn[1], rng());
  }

  const nose = (c) => c.radius * (c.isPlayer ? RULES.playerNose : RULES.noseWidth);

  // a'nın burun ucu (alt adım boyunca taranarak) b'nin baş kapsülüne değdi mi?
  function snoutHitsHead(a, b) {
    // Oyuncu kum altında göremediği bir başa çarpıp ölmez
    if ((a.c.isPlayer || b.c.isPlayer) && Math.max(a.sb, b.sb) > RULES.buried) return false;
    if (!touches(a.sy, a.c.radius, a.sb, (b.c.y + b.sy) * 0.5, b.c.radius, (b.c.bury[0] + b.sb) * 0.5)) return false;
    const w = nose(a.c) + b.c.radius * (b.c.isPlayer ? RULES.playerHead : RULES.headHalfWidth);
    return segSeg2(a.qx, a.qz, a.sx, a.sz, b.c.x, b.c.z, b.sx, b.sz) < w * w;
  }

  function collide() {
    const n = bodies.length;
    dead.fill(0);
    killer.fill(-1);
    // Fırtına
    for (let i = 0; i < n; i++) {
      if (bodies[i].c.alive && bodies[i].c.outsideTime >= RULES.stormTime) dead[i] = 3;
    }
    // Baş başa
    for (let i = 0; i < n; i++) {
      const a = bodies[i].c;
      if (!a.alive) continue;
      for (let j = i + 1; j < n; j++) {
        const b = bodies[j].c;
        if (!b.alive) continue;
        const reach = (a.radius + b.radius) * 4 + 2;
        if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > reach * reach) continue;
        if (!snoutHitsHead(bodies[i], bodies[j]) && !snoutHitsHead(bodies[j], bodies[i])) continue;
        const ratio = a.mass / b.mass;
        if (ratio < RULES.headTie && !dead[i]) {
          dead[i] = 2;
          killer[i] = j;
        }
        if (ratio > 1 / RULES.headTie && !dead[j]) {
          dead[j] = 2;
          killer[j] = i;
        }
      }
    }
    // Baş -> gövde
    for (let i = 0; i < n; i++) {
      const c = bodies[i].c;
      if (!c.alive || dead[i]) continue;
      const { qx, qz, sx, sz, sy, sb } = bodies[i];
      const k = grid.sweep(qx, qz, sx, sz, i, nose(c), sy, c.radius, sb, c.isPlayer);
      if (k >= 0 && dead[k] !== 2) {
        dead[i] = 1;
        killer[i] = k;
      }
    }
    for (let i = 0; i < n; i++) if (dead[i]) finish(i);
  }

  // Yüzeydeki baş tuzu süpürür; olaylar biriktirilip seyrek yayılır
  function graze(dt, body) {
    const c = body.c;
    if (!body.under && !c.airborne) {
      const got = salt.eat(dt, c);
      body.pending += got;
      body.meal += got;
    }
    body.mealWait -= dt;
    if (body.meal > 0.05 && body.mealWait <= 0) {
      const d = c.radius * RULES.mouthAhead;
      const x = c.x + Math.cos(c.heading) * d;
      const z = c.z + Math.sin(c.heading) * d;
      events.push({ type: 'eat', id: c.id, x, y: heightAt(x, z), z, value: body.meal });
      body.meal = 0;
      body.mealWait = 1 / VEIN.eatEvents + 1e-3;
    }
  }

  // Çene: tuz ya da av yaklaşınca açılır
  function openJaw(dt, body) {
    const c = body.c;
    const cos = Math.cos(c.heading);
    const sin = Math.sin(c.heading);
    let want = 0;
    if (!body.under) {
      const a = c.radius * RULES.mouthAhead;
      const b = c.radius * 3.4;
      want = Math.min(0.8, 2.2 * Math.max(salt.at(c.x + cos * a, c.z + sin * a), salt.at(c.x + cos * b, c.z + sin * b)));
    }
    for (let j = 0; j < bodies.length; j++) {
      const o = bodies[j].c;
      if (bodies[j] === body || !o.alive || bodies[j].under !== body.under) continue;
      const dx = o.x - c.x;
      const dz = o.z - c.z;
      const d = Math.hypot(dx, dz) - o.radius;
      const range = 60 + c.radius * 3;
      if (d < range && dx * cos + dz * sin > d * 0.35) want = Math.max(want, clamp((range - d) / 45, 0, 1));
    }
    c.jaw += (want - c.jaw) * ease(dt * (want > c.jaw ? 9 : 4));
  }

  const nearHead = (x, z) => {
    for (let i = 0; i < bodies.length; i++) {
      const c = bodies[i].c;
      if (c.alive && (c.x - x) ** 2 + (c.z - z) ** 2 < 230 * 230) return true;
    }
    return false;
  };

  function substep(dt, input, dive, boost) {
    state.time += dt;
    const n = bodies.length;
    for (let i = 0; i < n; i++) {
      const body = bodies[i];
      const c = body.c;
      if (!c.alive) {
        if (body !== player) {
          if (!mode.closing) body.respawnIn -= dt;
          if (!mode.closing && body.respawnIn <= 0) spawnBot(i, RULES.botRespawnMass);
        }
        continue;
      }
      let turn = 0;
      let push = pushed[i] === true;
      if (forced[i] !== undefined) turn = forced[i];
      else if (body === player) {
        turn = input;
        push = push || boost;
        if (dive !== 0) body.order(dive);
      } else {
        turn = drivers[i].update(dt, state.time, body, world);
        push = push || drivers[i].boost;
        if (drivers[i].dive !== 0) body.order(drivers[i].dive);
      }
      if (orders[i] !== 0) {
        body.order(orders[i]);
        orders[i] = 0;
      }
      tempers[i].update(dt, body, world, body === player ? 1 : TEMPER.botShare);
      body.step(dt, turn, push);
      if (body.crossed !== 0) {
        const y = heightAt(c.x, c.z);
        if (body.crossed > 0) events.push({ type: 'dive', id: c.id, x: c.x, y, z: c.z });
        else {
          const strength = clamp(body.crossSpeed / (PLUNGE.exit * Math.sqrt(c.radius) * 1.6), 0.1, 1);
          events.push({ type: 'breach', id: c.id, x: c.x, y, z: c.z, strength });
        }
      }
      if (body.slam > 0) {
        events.push({ type: 'slam', id: c.id, x: c.x, y: c.y, z: c.z, strength: body.slam });
      }
      if (c.x * c.x + c.z * c.z > arenaRadius * arenaRadius) c.outsideTime += dt;
      else c.outsideTime = 0;
    }

    grid.rebuild();
    collide();

    for (let i = 0; i < n; i++) {
      const body = bodies[i];
      if (!body.c.alive) continue;
      graze(dt, body);
      openJaw(dt, body);
    }
    skim(dt);
    crownBiggest(dt);
    if (lively) runGeyser(dt);
    runMode(dt);
    salt.update(dt, nearHead);
    salt.flush();
  }

  function step(dt, control) {
    if (!(dt > 0)) return;
    const total = Math.min(dt, STEP.maxFrame);
    const n = Math.max(1, Math.ceil(total / STEP.max - 1e-6));
    const h = total / n;
    const raw = control ? control.turn : 0;
    const input = raw >= -1 && raw <= 1 ? raw : raw > 1 ? 1 : raw < -1 ? -1 : 0; // NaN -> 0
    const d = control ? control.dive : 0;
    const boost = control ? control.boost === true : false;
    if (control?.roar === true) roar();
    // Dalış komutu tek seferliktir: yalnız ilk alt adımda verilir
    for (let i = 0; i < n; i++) substep(h, input, i > 0 ? 0 : d > 0 ? 1 : d < 0 ? -1 : 0, boost);
  }

  function drainEvents() {
    if (events.length === 0) return NO_EVENTS;
    const out = events;
    events = [];
    return out;
  }

  // --- Kurulum
  for (let i = 0; i < bots; i++) {
    bodies.push(new Body(i, heightAt));
    drivers.push(new Bot(i, rng));
    state.creatures.push(bodies[i].c);
  }
  for (let i = 0; i < bots; i++) spawnBot(i, i < bots - RULES.smallBots ? RULES.botMass : RULES.smallMass);
  grid.rebuild();

  return {
    state,
    start,
    spawnPlayer,
    // Sürüş yarıda bırakıldı: oyuncu sahneden çekilir
    leave() {
      if (player) player.c.alive = false;
    },
    step,
    drainEvents,
    // Yalnız testler ve geliştirme araçları için: yaratığı istenen yere koy, girdisini sabitle
    debug: {
      bodies,
      salt,
      grid,
      drivers,
      tempers,
      control: (slot, turn) => { forced[slot] = turn; },
      boost: (slot, on) => { pushed[slot] = on; },
      dive: (slot, d) => { orders[slot] = d; },
      place: (slot, { x, z, heading = 0, mass = 100, dived = false }) => {
        const c = bodies[slot].c;
        tempers[slot].reset();
        bodies[slot].spawn({ id: c.id, name: c.name, skin: c.skin, isPlayer: c.isPlayer, x, z, heading, mass, dived });
        grid.rebuild();
        return c;
      },
    },
  };
}
