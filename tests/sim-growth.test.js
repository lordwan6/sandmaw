import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { CREATURE } from '../src/config.js';

const DT = 1 / 60;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Damarları gözüyle izleyen sürücü: önündeki yaylardan en çok tuz toplayanı, yoksa en yakın zengin bölgeyi seçer
function steer(p, yawMax, salt) {
  if (Math.hypot(p.x, p.z) > 850) return Math.sign(wrap(Math.atan2(-p.z, -p.x) - p.heading)) || 1;
  let best = 0;
  let turn = 0;
  for (const u of [0, 0.3, -0.3, 0.6, -0.6, 1, -1]) {
    let { x, z, heading: h } = p;
    let gain = -Math.abs(u) * 0.1;
    for (let t = 0; t < 4; t += 0.12) {
      h += u * yawMax * 0.12;
      x += Math.cos(h) * p.speed * 0.12;
      z += Math.sin(h) * p.speed * 0.12;
      const sx = -Math.sin(h) * 5;
      const sz = Math.cos(h) * 5;
      gain += (1 - t / 6) * (salt.at(x, z) + 0.5 * (salt.at(x + sx, z + sz) + salt.at(x - sx, z - sz)));
    }
    if (gain > best) [best, turn] = [gain, u];
  }
  if (best > 0.6) return turn;
  let score = 0;
  let goal = 0;
  for (let j = 0; j < 64; j++) {
    for (let i = 0; i < 64; i++) {
      const dx = (i + 0.5) * 32 - 1024 - p.x;
      const dz = (j + 0.5) * 32 - 1024 - p.z;
      const d = Math.hypot(dx, dz);
      const s = salt.coarse[j * 64 + i] / (d + 80);
      if (d > 40 && s > score) [score, goal] = [s, Math.atan2(dz, dx)];
    }
  }
  return Math.max(-1, Math.min(1, wrap(goal - p.heading) * 2));
}

test('tuz damarlarını izleyen sürücü 100 kütleden 1000\'e 4-5 dakikada büyür', (t) => {
  const hf = createHeightfield({ resolution: 512 });
  const times = [];
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const sim = createSim({ seed, heightAt: hf.heightAt, botCount: 0 });
    const p = sim.spawnPlayer({ name: 'a', skin: 0 });
    assert.equal(p.mass, CREATURE.startMass);
    let turn = 0;
    let i = 0;
    for (; p.mass < 1000 && i < 60 * 420; i++) {
      if (i % 8 === 0) turn = steer(p, sim.debug.bodies[0].yawMax, sim.debug.salt);
      sim.step(DT, { turn });
      assert.ok(p.alive);
    }
    times.push(i * DT);
  }
  times.sort((a, b) => a - b);
  t.diagnostic(`süreler ${times.map((v) => v.toFixed(0)).join(' ')} s`);
  const median = (times[2] + times[3]) / 2;
  assert.ok(median >= 230 && median <= 310, `ortanca ${median} s`);
  assert.ok(times[0] > 180 && times[5] < 390);
});
