import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { BOOST, CREATURE } from '../src/config.js';

const DT = 1 / 60;
const flat = () => 0;
const solo = (heightAt, at) => {
  const sim = createSim({ seed: 5, heightAt, botCount: 1 });
  sim.debug.salt.amount.fill(0); // ölçüm boyunca kütle değişmesin
  sim.debug.salt.growing = false;
  const c = sim.debug.place(0, at);
  return { sim, c, body: sim.debug.bodies[0], steer: (t) => sim.debug.control(0, t) };
};
const run = (sim, seconds, each) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    sim.step(DT, { turn: 0 });
    if (each) each(i);
  }
};

test('asla durmaz, hız sınırların içinde kalır', () => {
  const hf = createHeightfield({ resolution: 512 });
  const sim = createSim({ seed: 11, heightAt: hf.heightAt });
  const p = sim.spawnPlayer({ name: 'deneme', skin: 0 });
  let x = p.x;
  let z = p.z;
  let id = p.id;
  for (let i = 0; i < 60 * 60; i++) {
    sim.step(DT, { turn: Math.sin(i / 70) });
    for (const c of sim.state.creatures) {
      if (!c.alive) continue;
      assert.ok(c.speed >= CREATURE.minSpeed - 1e-9 && c.speed <= CREATURE.maxSpeed + (BOOST.speed - 1) * CREATURE.baseSpeed + 1e-9, `hız ${c.speed}`);
    }
    if (p.alive && p.id === id) assert.ok(Math.hypot(p.x - x, p.z - z) > 0.05, 'baş yerinde kaldı');
    if (!p.alive) sim.spawnPlayer({ name: 'deneme', skin: 0 });
    ({ x, z, id } = p);
  }
});

test('düzlükte denge hızı baseSpeed', () => {
  const { sim, c, steer } = solo(flat, { x: -400, z: 0 });
  steer(0);
  run(sim, 12);
  assert.ok(Math.abs(c.speed - CREATURE.baseSpeed) < 0.3, `hız ${c.speed}`);
});

test('+1 sağa döner ve heading artar, -1 tersi', () => {
  for (const u of [1, -1]) {
    const { sim, c, steer } = solo(flat, { x: 0, z: 0, heading: 0 });
    steer(u);
    run(sim, 1.4);
    assert.ok(c.heading * u > 0.3);
    assert.ok(c.z * u > 0, 'sağ = (-sin h, 0, cos h): h=0 iken +z');
    assert.ok(c.turn * u > 0.9);
    assert.ok(c.roll * u > 0.1, 'dönülen yana yatar');
  }
});

test('step girdisi oyuncuyu sürer; geçersiz girdi zararsız', () => {
  const sim = createSim({ seed: 2, heightAt: flat, botCount: 0 });
  const p = sim.spawnPlayer({ name: 'a', skin: 2 });
  const h = p.heading;
  for (let i = 0; i < 90; i++) sim.step(DT, { turn: 1 });
  assert.ok(p.heading - h > 0.5);
  for (const bad of [undefined, null, {}, { turn: NaN }, { turn: 50 }]) sim.step(DT, bad);
  sim.step(0, { turn: 1 });
  sim.step(NaN, { turn: 1 });
  assert.ok(Number.isFinite(p.x + p.y + p.z + p.heading));
});

test('dönüş: yarıçap, en yüksek açısal hız ve tepki süresi kütleye bağlı', () => {
  const cases = [
    { mass: 100, rate: 0.461, rise: 0.54, radius: [70, 79] },
    { mass: 14400, rate: 0.191, rise: 1.13, radius: [178, 194] },
  ];
  for (const { mass, rate, rise, radius } of cases) {
    const { sim, c, body, steer } = solo(flat, { x: 0, z: 0, heading: 0, mass });
    steer(0);
    run(sim, 2);
    steer(1);
    let t90 = 0;
    run(sim, 4, (i) => { if (!t90 && body.yawRate > 0.9 * rate) t90 = (i + 1) * DT; });
    assert.ok(Math.abs(body.yawRate - rate) < 0.03, `açısal hız ${body.yawRate}`);
    assert.ok(Math.abs(t90 - rise) < 0.06, `tepki ${t90} beklenen ${rise}`);
    // Çember: tam turdaki en uç noktalar arası = çap
    let minX = Infinity;
    let maxX = -Infinity;
    run(sim, (Math.PI * 2) / rate, () => {
      minX = Math.min(minX, c.x);
      maxX = Math.max(maxX, c.x);
    });
    const r = (maxX - minX) / 2;
    assert.ok(r > radius[0] && r < radius[1], `dönüş yarıçapı ${r}`);
  }
});

test('sert dönüşte hız yönü başın gerisinde kalır ve biraz hız kaybedilir', () => {
  const { sim, c, body, steer } = solo(flat, { x: 0, z: 0 });
  steer(1);
  run(sim, 5);
  const slip = c.heading - body.course;
  assert.ok(slip > 0.08 && slip < 0.35, `kayma ${slip}`);
  assert.ok(c.speed < CREATURE.baseSpeed - 0.5 && c.speed > CREATURE.baseSpeed * 0.8, `hız ${c.speed}`);
});

test('yokuş aşağı hızlanır, yokuş yukarı ağırlaşır', () => {
  const speeds = [0.2, -0.2].map((k) => {
    const { sim, c, steer } = solo((x) => x * k, { x: -200, z: 0 });
    steer(0);
    run(sim, 8);
    return c.speed;
  });
  assert.ok(speeds[0] < CREATURE.baseSpeed - 2, `yukarı ${speeds[0]}`);
  assert.ok(speeds[1] > CREATURE.baseSpeed + 2, `aşağı ${speeds[1]}`);
});

test('kare hızından bağımsız: 30, 60, 144 Hz benzer yol', () => {
  const ends = [30, 60, 144].map((hz) => {
    const { sim, c, steer } = solo((x, z) => 3 * Math.sin(x / 30) + 2 * Math.cos(z / 40), { x: 0, z: 0 });
    steer(0.5);
    for (let i = 0; i < hz * 4; i++) sim.step(1 / hz, {});
    return [c.x, c.z];
  });
  for (const e of ends) assert.ok(Math.hypot(e[0] - ends[1][0], e[1] - ends[1][1]) < 1.5, JSON.stringify(ends));
});
