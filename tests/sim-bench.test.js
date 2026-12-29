import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';

test('adım süresi: 10 yaratık, 60 Hz, ortalama < 1.5 ms', (t) => {
  const hf = createHeightfield();
  const sim = createSim({ seed: 21, heightAt: hf.heightAt });
  const p = sim.spawnPlayer({ name: 'deneme', skin: 0 });
  const run = (n) => {
    const times = new Float64Array(n);
    const cpu = process.cpuUsage();
    for (let i = 0; i < n; i++) {
      if (!p.alive) sim.spawnPlayer({ name: 'deneme', skin: 0 });
      const a = performance.now();
      sim.step(1 / 60, { turn: Math.sin(i / 80) });
      times[i] = performance.now() - a;
      sim.drainEvents();
    }
    const used = process.cpuUsage(cpu);
    times.sort();
    return {
      cpu: (used.user + used.system) / 1000 / n,
      mean: times.reduce((a, b) => a + b, 0) / n, p99: times[Math.floor(n * 0.99)], max: times[n - 1] };
  };
  run(600);
  const normal = run(6000);
  // En ağır durum: herkes dev
  for (const b of sim.debug.bodies) b.pending += 9000;
  run(60 * 60);
  const giant = run(3000);
  const f = (r) => `ort ${r.mean.toFixed(3)} (işlemci ${r.cpu.toFixed(3)}) p99 ${r.p99.toFixed(3)} en çok ${r.max.toFixed(2)} ms`;
  t.diagnostic(`olağan: ${f(normal)}; devler: ${f(giant)}`);
  // İşlemci süresi ölçülür: başka işler makineyi doldurunca duvar saati simülasyonu ölçmez
  assert.ok(normal.cpu < 1.5);
  assert.ok(giant.cpu < 1.5);
});
