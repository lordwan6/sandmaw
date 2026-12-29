import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';

const DT = 1 / 60;

test('botlar makul süre yaşar ama ölümsüz değildir', (t) => {
  const hf = createHeightfield({ resolution: 512 });
  // Süre bitince hâlâ yaşayanlar kesik veridir: ortanca Kaplan-Meier ile hesaplanır
  const lives = [];
  const reasons = {};
  let mass = 0;
  let seen = 0;
  let dives = 0;
  let crossings = 0; // dalmış baş, yüzeydeki bir gövdenin altından geçti
  let botSeconds = 0;
  for (const seed of [1, 2, 3]) {
    const sim = createSim({ seed, heightAt: hf.heightAt });
    const born = new Map();
    const beneath = sim.debug.bodies.map(() => false);
    for (let i = 0; i < 60 * 60 * 6; i++) {
      sim.step(DT, {});
      if (i % 6 === 0) {
        sim.debug.bodies.forEach((b, k) => {
          if (!b.c.alive) return;
          botSeconds += 0.1;
          const now = b.under && b.c.bury[0] > 0.8 && sim.debug.grid.hit(b.c.x, b.c.z, k, 0, 0.3, false) >= 0;
          if (beneath[k] && !now) crossings++;
          beneath[k] = now;
        });
      }
      for (const e of sim.drainEvents()) {
        if (e.type === 'spawn') born.set(e.id, sim.state.time);
        else if (e.type === 'dive') dives++;
        else if (e.type === 'death') {
          lives.push({ t: sim.state.time - born.get(e.id), dead: true });
          reasons[e.reason] = (reasons[e.reason] || 0) + 1;
        }
      }
    }
    for (const c of sim.state.creatures) {
      if (!c.alive) continue;
      lives.push({ t: sim.state.time - born.get(c.id), dead: false });
      mass += c.mass;
      seen++;
    }
  }
  lives.sort((a, b) => a.t - b.t);
  let s = 1;
  let median = Infinity;
  lives.forEach((l, i) => {
    if (l.dead) s *= 1 - 1 / (lives.length - i);
    if (s <= 0.5 && median === Infinity) median = l.t;
  });
  const deaths = lives.filter((l) => l.dead).length;
  t.diagnostic(`ortanca yaşam ${median === Infinity ? '> 360' : median.toFixed(0)} s, ölüm ${deaths} (3 x 6 dk), nedenler ${JSON.stringify(reasons)}, bot başına dakikada ${(dives / (botSeconds / 60)).toFixed(1)} dalış, alttan geçiş ${crossings}, ortalama kütle ${(mass / seen).toFixed(0)}`);
  // Hedef 150-220 s; üç tohumluk örneklemin payı eklenmiştir
  assert.ok(median > 120 && median < 270, `ortanca yaşam ${median} s`);
  assert.ok(crossings >= 5, `alttan geçiş ${crossings}`);
  assert.ok(dives / (botSeconds / 60) < 3, 'botlar durmadan dalıyor');
  assert.ok(deaths >= 12, `yalnız ${deaths} ölüm: botlar yenilemez`);
  assert.ok((reasons.storm || 0) <= deaths * 0.15, 'botlar fırtınaya giriyor');
  assert.ok(mass / seen > 350, 'botlar beslenemiyor');
});
