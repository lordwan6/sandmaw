// Kolaylık ölçümü: insan gibi oynayan bir sürücü (250 ms tepki, kusurlu nişan) ne sıklıkla öldürür, ne kadar yaşar?
// KILL_SEEDS=1,2,3 ve KILL_MINUTES ile daha uzun ölçülebilir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { makeRng } from '../src/sim/util.js';

const DT = 1 / 60;
const REACT = 0.25;
const hf = createHeightfield({ resolution: 512 });
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Kararlar ~8 Hz'de verilir ve REACT kadar sonra ele ulaşır
export class Human {
  constructor(seed) {
    this.rng = makeRng(seed * 977 + 5);
    this.queue = [];
    this.out = { turn: 0, dive: 0, boost: false };
    this.wait = 0;
    this.aim = 0;
    this.last = 0;
    this.prey = -1;
    this.preyFor = 0;
    this.dived = 0;
    this.goal = { x: 0, z: 0 };
  }

  update(time, sim, p) {
    this.out.dive = 0;
    if (time >= this.wait) {
      this.wait = time + 0.12;
      this.queue.push([time + REACT, this.think(time, sim, p)]);
    }
    while (this.queue.length && this.queue[0][0] <= time) this.out = this.queue.shift()[1];
    return this.out;
  }

  // u dönüşüyle görünen bir gövdeye çarpana dek geçen süre
  clear(sim, p, body, u, horizon, deep) {
    let { x, z, heading: h } = p;
    let w = body.yawRate;
    const air = p.breath * 7 - 0.8; // nefes bitince çıkılacak yerde de gövde olmamalı
    for (let t = 0.2; t <= horizon; t += 0.2) {
      w += (u * body.yawMax - w) * 0.45;
      h += w * 0.2;
      x += Math.cos(h) * p.speed * 0.2;
      z += Math.sin(h) * p.speed * 0.2;
      if (x * x + z * z > 960 * 960 && x * Math.cos(h) + z * Math.sin(h) > 0) return t;
      const nx = x + Math.cos(h) * p.radius * 1.2;
      const nz = z + Math.sin(h) * p.radius * 1.2;
      if (sim.debug.grid.hit(nx, nz, body.index, p.radius * 0.9, t, false) >= 0 && !(deep && t < air)) return t;
      for (const o of sim.state.creatures) {
        if (o === p || !o.alive || o.diving || (deep && t < air)) continue;
        const f = clamp((nx - o.x) * Math.cos(o.heading) + (nz - o.z) * Math.sin(o.heading), 0, o.speed * Math.min(t, 1.2) + o.radius);
        if (Math.hypot(nx - o.x - Math.cos(o.heading) * f, nz - o.z - Math.sin(o.heading) * f) < o.radius * 1.1 + p.radius * 0.9) return t;
      }
    }
    return horizon;
  }

  think(time, sim, p) {
    const { rng } = this;
    const body = sim.debug.bodies[sim.state.creatures.indexOf(p)];
    this.aim += (rng() - 0.5) * 0.12 - this.aim * 0.12; // el ve göz hatası
    let boost = false;
    // Av: yakındaki bir başın önüne geç
    let prey = sim.state.creatures.find((o) => o.id === this.prey && o.alive);
    if (!prey || time > this.preyFor || Math.hypot(prey.x - p.x, prey.z - p.z) > 420) {
      prey = null;
      let best = 340;
      for (const o of sim.state.creatures) {
        if (o === p || !o.alive || o.diving) continue;
        const d = Math.hypot(o.x - p.x, o.z - p.z);
        const fwd = (p.x - o.x) * Math.cos(o.heading) + (p.z - o.z) * Math.sin(o.heading);
        if (fwd > -40 && d < best) [best, prey] = [d, o];
      }
      this.prey = prey ? prey.id : -1;
      this.preyFor = time + 12;
    }
    let goal;
    if (prey) {
      const ox = Math.cos(prey.heading);
      const oz = Math.sin(prey.heading);
      const dx = p.x - prey.x;
      const dz = p.z - prey.z;
      const fwd = dx * ox + dz * oz;
      const lat = dz * ox - dx * oz;
      const w = p.radius + prey.radius;
      const lead = Math.max(fwd > w * 1.5 ? fwd : 0, w * 2.5 + 0.5 * Math.hypot(dx, dz));
      const cross = -Math.sign(lat) * w * (fwd > w * 1.5 ? 5 : 1);
      goal = { x: prey.x + ox * lead - oz * cross, z: prey.z + oz * lead + ox * cross };
      boost = fwd > -30 && Math.hypot(dx, dz) < 220 && (this.out.boost || p.stamina > 0.4);
    } else {
      // Tuz: yakın zengin bölge
      const { salt } = sim.debug;
      let score = 0;
      goal = this.goal;
      for (let j = 4; j < 60; j++) {
        for (let i = 4; i < 60; i++) {
          const x = (i + 0.5) * 32 - 1024;
          const z = (j + 0.5) * 32 - 1024;
          const d = Math.hypot(x - p.x, z - p.z);
          if (d < 60 || Math.hypot(x, z) > 850) continue;
          const s = (salt.coarse[j * 64 + i] * (1.4 + Math.cos(Math.atan2(z - p.z, x - p.x) - p.heading))) / (d + 80);
          if (s > score) [score, goal] = [s, { x, z }];
        }
      }
      this.goal = goal;
    }
    const want = clamp((wrap(Math.atan2(goal.z - p.z, goal.x - p.x) - p.heading) + this.aim - body.yawRate * 0.5) * 2, -1, 1);
    let turn = want;
    let bestCost = Infinity;
    let open = 0;
    for (const u of [want, 0, 0.5, -0.5, 1, -1]) {
      const c = this.clear(sim, p, body, u, 4, p.diving);
      const cost = Math.abs(u - want) * 0.3 + Math.abs(u - this.last) * 0.1 + (4 - c) ** 2;
      if (cost < bestCost) [bestCost, turn, open] = [cost, u, c];
    }
    this.last = turn;
    let dive = 0;
    if (p.diving) {
      if (time - this.dived > 1.5 && this.clear(sim, p, body, turn, 2, false) >= 1.9) dive = -1;
    } else if (open < 2.2 && p.breath > 0.3) {
      dive = 1;
      this.dived = time;
    }
    return { turn: clamp(turn + this.aim * 0.5, -1, 1), dive, boost: boost && open >= 2 };
  }
}

export function play(seed, minutes, options = {}) {
  const sim = createSim({ seed, heightAt: hf.heightAt, ...(process.env.BOTS ? { botCount: +process.env.BOTS } : {}), ...options });
  const r = { first: Infinity, kills: 0, lives: [], reasons: {}, slams: 0, strength: 0, bots: 0, best: 0, boosted: 0, played: 0 };
  let p = null;
  let man;
  let born = 0;
  for (let i = 0; i < minutes * 3600; i++) {
    const t = i * DT;
    if (!p || !p.alive) {
      p = sim.spawnPlayer({ name: 'insan', skin: 0 });
      man = new Human(seed * 100 + r.lives.length);
      born = t;
    }
    const control = man.update(t, sim, p);
    sim.step(DT, control);
    r.played += DT;
    if (p.boosting) r.boosted += DT;
    for (const e of sim.drainEvents()) {
      if (e.type === 'slam' && e.id === p.id) {
        r.slams++;
        r.strength += e.strength;
      }
      if (e.type !== 'death') continue;
      if (e.id === p.id) {
        r.lives.push({ t: t - born, dead: true });
        r.reasons[e.reason] = (r.reasons[e.reason] || 0) + 1;
        r.best = Math.max(r.best, p.mass);
      } else {
        r.bots++;
        if (e.killerId === p.id) {
          r.kills++;
          r.first = Math.min(r.first, t);
        }
      }
    }
  }
  if (p.alive) r.lives.push({ t: minutes * 60 - born, dead: false });
  return r;
}

// Kaplan-Meier ortancası: hâlâ yaşayanlar kesik veridir
export function medianLife(lives) {
  const l = [...lives].sort((a, b) => a.t - b.t);
  let s = 1;
  for (let i = 0; i < l.length; i++) {
    if (l[i].dead) s *= 1 - 1 / (l.length - i);
    if (s <= 0.5) return l[i].t;
  }
  return Infinity;
}

const seeds = (process.env.KILL_SEEDS || '1,2,3,4').split(',').map(Number);
const minutes = Number(process.env.KILL_MINUTES || 6);

test('ortalama bir oyuncu öldürebilir ve yaşayabilir', (t) => {
  const all = seeds.map((s) => play(s, minutes));
  const firsts = all.map((r) => r.first).sort((a, b) => a - b);
  const sum = (k) => all.reduce((a, r) => a + r[k], 0);
  const lives = all.flatMap((r) => r.lives);
  const reasons = {};
  for (const r of all) for (const k in r.reasons) reasons[k] = (reasons[k] || 0) + r.reasons[k];
  const data = {
    firsts: firsts.map(Math.round), kills: sum('kills'), minutes: sum('played') / 60, life: Math.round(medianLife(lives)),
    lives: lives.map((l) => [Math.round(l.t), l.dead ? 1 : 0]), reasons, slams: +(sum('slams') / (sum('played') / 60)).toFixed(1),
    strength: +(sum('strength') / sum('slams')).toFixed(2), botDeaths: +(sum('bots') / (sum('played') / 60)).toFixed(1), boost: +(sum('boosted') / sum('played')).toFixed(2),
  };
  t.diagnostic(`ÖLÇÜM ${JSON.stringify(data)}`);
  const first = firsts[Math.floor(firsts.length / 2)];
  assert.ok(first < 240, `ortanca ilk öldürme ${first} s`);
  assert.ok(data.minutes / data.kills < 4.5, `${data.minutes.toFixed(0)} dakikada ${data.kills} öldürme`);
  assert.ok(data.life > 120, `ortanca yaşam ${data.life} s`);
});
