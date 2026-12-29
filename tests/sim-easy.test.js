// Kolaylaştırma kuralları (v0.5)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { CREATURE } from '../src/config.js';
import { SKILL } from '../src/sim/tuning.js';

const DT = 1 / 60;
const flat = () => 0;
const hf = createHeightfield({ resolution: 512 });

test('başlangıçta en az üç bot oyuncunun boyunda ya da daha küçüktür', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const sim = createSim({ seed, heightAt: flat });
    const small = sim.state.creatures.filter((c) => c.mass <= CREATURE.startMass * 1.05).length;
    assert.ok(small >= 3, `tohum ${seed}: ${small}`);
  }
});

test('ilk dakikada oyuncuyu kimse avlamaz; botlar hızlanmayı seyrek kullanır', () => {
  let boosted = 0;
  let alive = 0;
  const skills = new Set();
  for (const seed of [1, 2, 3, 4]) {
    const sim = createSim({ seed, heightAt: hf.heightAt });
    sim.spawnPlayer({ name: 'a', skin: 0 });
    let age = 0;
    for (let i = 0; i < 60 * 90; i++) {
      sim.step(DT, { turn: 0.4 });
      const p = sim.state.creatures.at(-1);
      if (!p.alive) {
        sim.spawnPlayer({ name: 'a', skin: 0 });
        age = 0;
      }
      age += DT;
      const { playerId } = sim.state;
      for (const [k, d] of sim.debug.drivers.entries()) {
        const c = sim.state.creatures[k];
        if (!c.alive) continue;
        skills.add(d.skill);
        alive++;
        if (c.boosting) boosted++;
        if (age < SKILL.truce - 1) assert.notEqual(d.prey, playerId, 'oyuncu erken avlandı');
        if (d.prey === playerId) assert.equal(d.persona.kind, 'avci');
      }
    }
  }
  const share = boosted / alive;
  assert.ok(share > 0.005 && share < 0.12, `hızlanma payı ${share}`);
  const s = [...skills];
  assert.ok(Math.max(...s) - Math.min(...s) > 0.6, 'beceriler çeşitli değil');
});

test('yeni serilen gövde geç fark edilir, eskisi hemen görülür', () => {
  const sim = createSim({ seed: 1, heightAt: flat, botCount: 2 });
  const c = sim.debug.place(1, { x: 0, z: 0, heading: 0, mass: 100 });
  sim.debug.place(0, { x: 0, z: 600, heading: 0, mass: 100 });
  const { grid } = sim.debug;
  assert.equal(grid.hit(-30, 0, 0, 0, 0, false, 0), 1);
  assert.equal(grid.hit(-30, 0, 0, 0, 0, false, 1.5), -1);
  assert.equal(grid.hit(-1.5 * c.speed - 60, 0, 0, 0, 0, false, 1.5), 1);
});

// Oyuncu ya da bot, duvarın (düz yatan dev gövde) yanından verilen uzaklıkla geçer
function pass(isPlayer, { gap = 0, wallDived = false, dive = false } = {}) {
  const sim = createSim({ seed: 4, heightAt: flat, botCount: 2 });
  sim.debug.salt.amount.fill(0);
  sim.debug.salt.growing = false;
  sim.spawnPlayer({ name: 'a', skin: 0 });
  const me = isPlayer ? 2 : 0;
  sim.debug.control(0, 0);
  sim.debug.control(1, 0);
  sim.debug.control(2, 0);
  sim.debug.place(isPlayer ? 0 : 2, { x: -700, z: -500, heading: 0, mass: 100 });
  const wall = sim.debug.place(1, { x: 200, z: 0, heading: 0, mass: 1500, dived: wallDived });
  if (wallDived) sim.debug.dive(1, 1);
  if (gap) {
    // Ucun merkezi, duvarın kenarından gap yarıçap uzakta paralel gider
    sim.debug.place(me, { x: 60, z: 1.1 * wall.radius + gap * 14, heading: 0, mass: 100 });
  } else sim.debug.place(me, { x: 0, z: -130, heading: Math.PI / 2, mass: 100 });
  if (dive) sim.debug.dive(me, 1);
  const c = sim.state.creatures[me];
  const { id } = c;
  for (let i = 0; i < 60 * 5; i++) {
    sim.step(DT, {});
    if (dive && c.z > 60) sim.debug.dive(me, -1);
  }
  return c.alive && c.id === id;
}

test('oyuncunun burnu kıl payı sıyırmayı affeder, görünen gövde yine öldürür', () => {
  assert.equal(pass(false, { gap: 0.3 }), false, 'bot sıyırınca ölür');
  assert.equal(pass(true, { gap: 0.3 }), true, 'oyuncu sıyırınca yaşar');
  assert.equal(pass(true, { gap: 0.1 }), false, 'değen oyuncu ölür');
  assert.equal(pass(true), false, 'yüzeydeki gövdeye çarpan oyuncu ölür');
});

test('kum altındaki oyuncu göremediği gömülü gövdeden ölmez', () => {
  assert.equal(pass(true, { dive: true, wallDived: true }), true);
  assert.equal(pass(false, { dive: true, wallDived: true }), false, 'botlar için kum altı serttir');
});
