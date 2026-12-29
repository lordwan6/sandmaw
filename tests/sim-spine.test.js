import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { BOOST, CREATURE } from '../src/config.js';
import { pointSeg2 } from '../src/sim/util.js';

const DT = 1 / 60;
const hf = createHeightfield({ resolution: 1024 });

// Bir yaratığı kıvrılarak sürer; her adımda omurgayı denetler
function drive({ mass, boost = false, meal = 0, every = 60, seconds = 60 }) {
  const sim = createSim({ seed: 3, heightAt: hf.heightAt, botCount: 1 });
  const c = sim.debug.place(0, { x: 0, z: 0, heading: 0.4, mass });
  const body = sim.debug.bodies[0];
  const prev = new Float32Array(c.spine.length);
  const out = { c, startNodes: c.nodeCount, spacing: 0, node: 0, tail: 0, countStep: 0, minSeg: Infinity };
  let pn = 0;
  let pr = 0;
  for (let i = 0; i < seconds * 60; i++) {
    sim.debug.control(0, Math.hypot(c.x, c.z) > 540 ? 0.8 : Math.sin(i / 200) * 0.9);
    if (meal && i % every === 0) body.pending += meal;
    if (i % 840 === 300) sim.debug.dive(0, 1); // 14 s'de bir dalar, nefesi bitince çıkar
    sim.debug.boost(0, boost);
    sim.step(DT, {});
    assert.ok(c.alive);
    const s = c.spine;
    const n = c.nodeCount;
    assert.equal(s[0], Math.fround(c.x));
    assert.equal(s[1], Math.fround(c.y));
    for (let k = 1; k < n; k++) {
      const o = k * 3;
      const d = Math.hypot(s[o] - s[o - 3], s[o + 1] - s[o - 2], s[o + 2] - s[o - 1]);
      if (k < n - 1) out.spacing = Math.max(out.spacing, Math.abs(d / c.spacing - 1));
      else out.minSeg = Math.min(out.minSeg, d);
    }
    if (pn) {
      const jump = (a, b) => Math.hypot(s[a] - prev[b], s[a + 1] - prev[b + 1], s[a + 2] - prev[b + 2]) / DT;
      for (let k = 0; k < Math.min(n, pn); k++) out.node = Math.max(out.node, jump(k * 3, k * 3));
      out.tail = Math.max(out.tail, jump((n - 1) * 3, (pn - 1) * 3));
      out.countStep = Math.max(out.countStep, Math.abs(n - pn));
      assert.ok(c.radius >= pr);
    }
    prev.set(s);
    pn = n;
    pr = c.radius;
  }
  return out;
}

// Baş en çok maxSpeed ile gider; gövde eğilip düşerken bir düğüm buna dikey hız da ekler.
const LIMIT = CREATURE.maxSpeed * 1.35;
const BOOSTED = (CREATURE.maxSpeed + (BOOST.speed - 1) * CREATURE.baseSpeed) * 1.35; // hızlanırken tavan hız da yükselir

for (const opt of [
  { mass: 100 },
  { mass: 1500 },
  { mass: 9000 },
  { mass: 100, meal: 40 },
  { mass: 1200, meal: 700, every: 600 },
  { mass: 6000, meal: 600 },
  { mass: 100, boost: true },
  { mass: 9000, boost: true },
]) {
  test(`omurga aralığı sabit ve sürekli: ${JSON.stringify(opt)}`, () => {
    const r = drive(opt);
    assert.ok(r.spacing < 0.09, `aralık sapması %${(r.spacing * 100).toFixed(1)}`);
    assert.ok(r.node < (opt.boost ? BOOSTED : LIMIT), `düğüm hızı ${r.node.toFixed(1)} m/s`);
    assert.ok(r.tail < (opt.boost ? BOOSTED : LIMIT), `kuyruk hızı ${r.tail.toFixed(1)} m/s`);
    assert.ok(r.countStep <= 1);
    assert.ok(r.minSeg > 0.01, 'üst üste binen düğüm');
    assert.ok(r.c.nodeCount <= CREATURE.maxNodes);
    if (opt.meal) assert.ok(r.c.mass > opt.mass * 1.5);
    if (opt.mass === 100 && opt.meal) assert.ok(r.c.nodeCount > r.startNodes + 10);
  });
}

test('ölçüler CREATURE formüllerine uyar', () => {
  const sim = createSim({ seed: 1, heightAt: () => 0, botCount: 1 });
  for (const mass of [100, 250, 1000, 5000, 20000, 200000]) {
    const c = sim.debug.place(0, { x: 0, z: 0, mass });
    assert.equal(c.radius, CREATURE.radius(mass));
    assert.equal(c.length, CREATURE.length(mass));
    assert.equal(c.spacing, CREATURE.spacing(c.radius));
    assert.ok(c.nodeCount <= CREATURE.maxNodes);
    // Omurga boyu (batan kuyruk dahil, üç boyutta) gerçekten length kadar
    let sum = 0;
    for (let k = 3; k < c.nodeCount * 3; k += 3) sum += Math.hypot(c.spine[k] - c.spine[k - 3], c.spine[k + 1] - c.spine[k - 2], c.spine[k + 2] - c.spine[k - 1]);
    assert.ok(Math.abs(sum - c.length) < 0.05, `${sum} / ${c.length}`);
  }
});

test('gövde başın yolunu izler (içeri kesmez)', () => {
  const sim = createSim({ seed: 1, heightAt: () => 0, botCount: 1 });
  const c = sim.debug.place(0, { x: 0, z: 0, mass: 1500 });
  // Doğduğu düz çizgi de yolun parçasıdır
  const trail = [];
  for (let d = c.length + 1; d > 0; d -= 5) trail.push([-d, 0]);
  let worst = 0;
  for (let i = 0; i < 60 * 25; i++) {
    sim.debug.control(0, Math.sin(i / 45));
    if (i === 60 * 8) sim.debug.dive(0, 1);
    sim.step(DT, {});
    trail.push([c.x, c.z]);
    if (i % 25 === 0) {
      for (let k = 1; k < c.nodeCount; k += 5) {
        let d = Infinity;
        for (let q = 1; q < trail.length; q++) {
          d = Math.min(d, pointSeg2(c.spine[k * 3], c.spine[k * 3 + 2], ...trail[q - 1], ...trail[q]));
        }
        worst = Math.max(worst, Math.sqrt(d));
      }
    }
  }
  assert.ok(worst < 0.1, `yoldan sapma ${worst}`);
});
