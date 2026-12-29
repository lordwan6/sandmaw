// Sandmaw simülasyonu. three.js'e ve tarayıcıya bağımlı değildir; Node'da da çalışır.
// Sözleşme: docs/TASARIM.md. Kullanım: createSim({...}) -> spawnPlayer / step / drainEvents / state
import { CREATURE, SKINS, WORLD } from '../config.js';
import { STEP, RULES, PLUNGE, VEIN, TEMPER } from './tuning.js';
import { clamp, ease, lerp, makeRng, segSeg2 } from './util.js';
import { Body } from './body.js';
import { BodyGrid, touches } from './bodygrid.js';
import { SaltField } from './salt.js';
import { Bot, BOT_NAMES } from './bots.js';
import { Temper } from './temper.js';

const NO_EVENTS = Object.freeze([]);
const TAU = Math.PI * 2;

export function createSim({ seed = 1, heightAt, arenaRadius = WORLD.arenaRadius, botCount = 7 } = {}) {
  if (typeof heightAt !== 'function') throw new TypeError('createSim: heightAt(x, z) gerekli');
  const rng = makeRng(seed);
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
  const state = { time: 0, playerId: -1, creatures: [], salt: salt.pub };

  let events = [];
  let nextId = 1;
  let player = null;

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
    const start = Math.floor(rng() * BOT_NAMES.length);
    for (let i = 0; i < BOT_NAMES.length; i++) {
      const name = BOT_NAMES[(start + i) % BOT_NAMES.length];
      let used = false;
      for (const b of bodies) if (b.c.alive && b.c.name === name) used = true;
      if (!used) return name;
    }
    return BOT_NAMES[start];
  }

  function spawnBot(slot, range) {
    const mass = Math.round(lerp(range[0], range[1], Math.pow(rng(), 1.9)));
    const info = { name: freeName(), skin: Math.floor(rng() * SKINS.length), isPlayer: false, mass };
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
    grid.rebuild();
    return player.c;
  }

  function finish(slot) {
    const body = bodies[slot];
    const c = body.c;
    const by = killer[slot] >= 0 ? bodies[killer[slot]].c : null;
    c.alive = false;
    c.mass += body.pending; // yolda kalan lokma da yığına düşer
    body.pending = 0;
    if (by) by.kills++;
    events.push({
      type: 'death', id: c.id, killerId: by ? by.id : -1,
      reason: dead[slot] === 1 ? 'body' : dead[slot] === 2 ? 'head' : 'storm',
      x: c.x, y: c.y, z: c.z, name: c.name, killerName: by ? by.name : '',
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
          body.respawnIn -= dt;
          if (body.respawnIn <= 0) spawnBot(i, RULES.botRespawnMass);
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
    spawnPlayer,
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
