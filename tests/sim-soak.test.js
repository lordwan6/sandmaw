import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { CREATURE, SKINS } from '../src/config.js';

test('5 dakika, gerçek arazi, değişken dt: NaN yok, sözleşme alanları geçerli', (t) => {
  const hf = createHeightfield();
  const sim = createSim({ seed: 77, heightAt: hf.heightAt });
  const p = sim.spawnPlayer({ name: 'deneme', skin: 3 });
  const types = {};
  let i = 0;
  while (sim.state.time < 300) {
    const dt = i % 97 === 0 ? 0.09 : i % 3 === 0 ? 1 / 45 : 1 / 75;
    sim.step(dt, { turn: Math.sin(i / 90) * Math.sin(i / 31), dive: i % 900 === 400 ? 1 : i % 900 === 550 ? -1 : 0 });
    for (const e of sim.drainEvents()) {
      types[e.type] = (types[e.type] || 0) + 1;
      assert.ok(Number.isFinite(e.x + e.y + e.z));
      if (e.type === 'slam') assert.ok(e.strength > 0 && e.strength <= 1);
      if (e.type === 'eat') assert.ok(e.value > 0);
    }
    if (!p.alive && i % 200 === 0) sim.spawnPlayer({ name: 'deneme', skin: 3 });
    if (i++ % 10) continue;
    for (const c of sim.state.creatures) {
      if (!c.alive) continue;
      const sum = c.x + c.y + c.z + c.heading + c.pitch + c.roll + c.speed + c.verticalSpeed + c.mass + c.radius + c.length;
      assert.ok(Number.isFinite(sum), JSON.stringify({ ...c, spine: 0 }));
      assert.ok(c.turn >= -1 && c.turn <= 1 && c.jaw >= 0 && c.jaw <= 1);
      assert.ok(Math.abs(c.pitch) < 1.3 && Math.abs(c.roll) < 1.2, `duruş ${c.pitch} ${c.roll}`);
      assert.ok(c.skin >= 0 && c.skin < SKINS.length && Number.isInteger(c.score));
      assert.ok(c.nodeCount >= 3 && c.nodeCount <= CREATURE.maxNodes);
      assert.ok(c.breath >= 0 && c.breath <= 1 && c.depth >= 0 && c.depth <= 1);
      for (let k = 0; k < c.nodeCount; k++) assert.ok(Number.isFinite(c.bury[k]));
      for (let k = 0; k < c.nodeCount * 3; k++) assert.ok(Number.isFinite(c.spine[k]));
    }
  }
  t.diagnostic(`olaylar ${JSON.stringify(types)}; 5 dk sonunda kütleler ${sim.state.creatures.filter((c) => c.alive).map((c) => Math.round(c.mass)).sort((a, b) => b - a).join(' ')}`);
  assert.ok(types.eat > 100 && types.slam > 10 && types.spawn >= 10 && types.dive > 10 && types.breach > 10);
  assert.ok(sim.state.salt.data.some((v) => v > 0));
});
