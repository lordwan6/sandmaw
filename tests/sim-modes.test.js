import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { FREE_SKINS, MODES, ROAR } from '../src/config.js';
import { GEYSER } from '../src/sim/tuning.js';

const flat = () => 0;
const run = (sim, seconds, input = {}, each = () => {}) => {
  const seen = [];
  for (let t = 0; t < seconds; t += 1 / 30) {
    each();
    sim.step(1 / 30, { turn: 0, dive: 0, ...input });
    seen.push(...sim.drainEvents());
  }
  return seen;
};
// Oyuncu ortada tur atar; ötekiler uzağa konur
const park = (sim) => sim.debug.bodies.forEach((b, i) => { if (!b.c.isPlayer) sim.debug.place(i, { x: -700 + i * 200, z: 700, heading: 0, mass: 100 }); });

test('üç dakika türü süre dolunca bir kez biter', () => {
  const sim = createSim({ seed: 5, heightAt: flat, botCount: 0 });
  sim.start('sure');
  sim.spawnPlayer();
  sim.debug.place(0, { x: 0, z: 0 });
  const ends = run(sim, MODES.sure.seconds + 4, { turn: 1 }).filter((e) => e.type === 'finish');
  assert.deepEqual(ends.map((e) => e.reason), ['time']);
  assert.equal(sim.state.left, 0);
});

test('kapanan fırtına daralır, ölen geri gelmez, serbeste dönünce arena açılır', () => {
  const sim = createSim({ seed: 9, heightAt: flat, botCount: 3 });
  sim.start('firtina');
  sim.spawnPlayer();
  const me = sim.debug.bodies.length - 1;
  sim.debug.place(me, { x: 0, z: 0 });
  const { calm, over, radius } = MODES.firtina.closing;
  const seen = run(sim, calm + over / 2, { turn: 1 });
  if (sim.debug.bodies[me].c.alive) assert.ok(Math.abs(sim.state.arenaRadius - (1000 + radius) / 2) < 5);
  const fallen = new Set(seen.filter((e) => e.type === 'death').map((e) => e.id));
  for (const c of sim.state.creatures) assert.ok(!c.alive || !fallen.has(c.id));
  sim.start('serbest');
  assert.equal(sim.state.arenaRadius, 1000);
  assert.equal(sim.state.creatures.filter((c) => c.alive).length, 3);
  assert.ok(sim.state.creatures.filter((c) => c.alive).every((c) => c.skin < FREE_SKINS));
});

test('son kalan kazanır', () => {
  const sim = createSim({ seed: 3, heightAt: flat, botCount: 1 });
  sim.start('firtina');
  sim.spawnPlayer();
  sim.debug.place(1, { x: 0, z: 0 });
  sim.debug.place(0, { x: 1500, z: 0 });
  assert.deepEqual(run(sim, 8, { turn: 1 }).filter((e) => e.type === 'finish').map((e) => e.reason), ['last']);
});

test('böğürme küçükleri ürkütür, devler aldırmaz', () => {
  const sim = createSim({ seed: 4, heightAt: flat, botCount: 2 });
  sim.spawnPlayer();
  sim.debug.place(2, { x: 0, z: 0, heading: 0, mass: 100 });
  sim.debug.place(0, { x: 150, z: 120, heading: -Math.PI / 2, mass: 100 }); // üstüne geliyor
  sim.debug.place(1, { x: -150, z: -200, heading: Math.PI, mass: 100 * ROAR.brave + 60 });
  sim.step(1 / 60, { turn: 0, dive: 0, roar: true });
  const scare = sim.drainEvents().find((e) => e.type === 'scare');
  assert.equal(scare.count, 1);
  assert.equal(scare.bold, 1);
  assert.ok(sim.debug.drivers[0].fear > 0);
  assert.ok(!(sim.debug.drivers[1].fear > 0));
});

test('sıyırma ödüllendirilir, uzaktan geçiş sayılmaz', () => {
  const pass = (gap) => {
    const sim = createSim({ seed: 4, heightAt: flat, botCount: 1 });
    sim.spawnPlayer();
    run(sim, 3.5);
    // Yan yana, ters yönlerde: gövdenin yanından geçer
    sim.debug.control(0, 0);
    sim.debug.place(0, { x: 330, z: 0, heading: 0, mass: 100 });
    const me = sim.debug.place(1, { x: 200, z: gap, heading: Math.PI, mass: 100 });
    me.stamina = 0.2;
    sim.debug.bodies[1].age = 5;
    return { sim, me, seen: run(sim, 4) };
  };
  const close = pass(14 * 1.9);
  assert.ok(close.me.alive);
  assert.equal(close.seen.filter((e) => e.type === 'skim').length, 1);
  assert.equal(pass(14 * 3.4).seen.filter((e) => e.type === 'skim').length, 0);
});

test('püskürme önce haber verir, sonra kızıltuz yayar', () => {
  const sim = createSim({ seed: 11, heightAt: flat, botCount: 0, lively: true });
  sim.debug.salt.growing = false;
  const before = sim.debug.salt.total;
  const seen = run(sim, GEYSER.first[1] + GEYSER.warn + GEYSER.pour + 1);
  const kinds = seen.map((e) => e.type).filter((k) => k.startsWith('geyser'));
  assert.deepEqual(kinds, ['geyser-warn', 'geyser']);
  assert.ok(sim.debug.salt.total > before + 60, `${sim.debug.salt.total - before}`);
});

test('uzun fırtına türünde sayılar sağlam kalır', () => {
  const sim = createSim({ seed: 21, heightAt: (x, z) => Math.sin(x / 90) * 6 + Math.cos(z / 70) * 5, lively: true });
  sim.start('firtina');
  sim.spawnPlayer();
  let least = 1000;
  run(sim, 60, { turn: 0.8, roar: true }, () => { least = Math.min(least, sim.state.arenaRadius); });
  for (const c of sim.state.creatures) assert.ok([c.x, c.y, c.z, c.mass, c.stamina].every(Number.isFinite));
  assert.ok(sim.debug.salt.total >= 0 && least <= 1000);
});
