// Hızlanma ve dayanıklılık (v0.5)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { BOOST, CREATURE } from '../src/config.js';

const DT = 1 / 60;
const flat = () => 0;
function solo(at = {}) {
  const sim = createSim({ seed: 5, heightAt: flat, botCount: 1 });
  sim.debug.salt.amount.fill(0);
  sim.debug.salt.growing = false;
  const c = sim.debug.place(0, { x: -600, z: 0, heading: 0, mass: 100, ...at });
  sim.debug.control(0, 0);
  const go = (seconds, boost, each) => {
    sim.debug.boost(0, boost);
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      sim.step(DT, {});
      if (each) each((i + 1) * DT);
    }
  };
  return { sim, c, body: sim.debug.bodies[0], go };
}

test('hızlanma: hız BOOST.speed katına ağır ağır çıkar ve iner, kütle eksilmez', () => {
  for (const mass of [100, 9000]) {
    const { c, go } = solo({ mass });
    go(1, false);
    const base = c.speed;
    let up = 0;
    go(2, true, (t) => { if (!up && c.speed > base + 0.9 * (BOOST.speed - 1) * base) up = t; });
    assert.ok(Math.abs(c.speed / base - BOOST.speed) < 0.03, `oran ${c.speed / base}`);
    assert.ok(up > 0.3 && up < 0.7, `çıkış ${up} s`);
    let down = 0;
    go(2, false, (t) => { if (!down && c.speed < base + 0.1 * (BOOST.speed - 1) * base) down = t; });
    assert.ok(down > 0.5 && down < 1.1, `iniş ${down} s`);
    assert.equal(c.mass, mass);
  }
});

test('dayanıklılık: biter, hızlanma kesilir, minStamina dolmadan yeniden başlamaz', () => {
  const { c, go } = solo();
  assert.equal(c.stamina, 1);
  let end = 0;
  go(BOOST.stamina + 0.5, true, (t) => {
    assert.ok(c.stamina >= 0 && c.stamina <= 1);
    if (!end && !c.boosting) end = t;
  });
  assert.ok(Math.abs(end - BOOST.stamina) < 0.05, `bitiş ${end}`);
  let again = 0;
  go(2, true, (t) => { if (!again && c.boosting) again = t; });
  assert.ok(Math.abs(again + 0.5 - BOOST.minStamina * BOOST.recharge) < 0.1, `yeniden ${again}`);
  go(BOOST.recharge + 0.1, false);
  assert.equal(c.stamina, 1);
  assert.equal(c.boosting, false);
});

test('kum altında da hızlanılır; nefes ve dayanıklılık ayrıdır', () => {
  const { sim, c, go } = solo();
  sim.debug.dive(0, 1);
  go(2.5, false);
  assert.equal(c.stamina, 1);
  go(1.5, true);
  assert.ok(c.depth > 0.95 && c.boosting);
  assert.ok(c.speed > CREATURE.baseSpeed * BOOST.speed * 0.95, `hız ${c.speed}`);
});

test('hızlanırken dönüş yarıçapı biraz büyür ve gövde yılankavi çırpınır', () => {
  for (const mass of [100, 9000]) {
    const radius = [false, true].map((boost) => {
      const { sim, c, body, go } = solo({ x: 0, mass });
      sim.debug.control(0, 1);
      go(4, boost);
      return c.speed / body.yawRate;
    });
    const k = radius[1] / radius[0];
    assert.ok(k > 1.04 && k < 1.35, `oran ${k}`);
    const { c, go } = solo({ mass });
    let wide = 0;
    go(1, false);
    assert.ok(Math.abs(c.z) < 1e-6);
    go(4.5, true, () => { wide = Math.max(wide, Math.abs(c.z)); });
    assert.ok(wide > 0.1 * c.radius && wide < c.radius, `savrulma ${wide / c.radius} yarıçap`);
  }
});

test('oyuncunun girdisi: boost alanı yoksa hızlanmaz, doğunca dayanıklılık dolar', () => {
  const sim = createSim({ seed: 2, heightAt: flat, botCount: 0 });
  let p = sim.spawnPlayer({ name: 'a', skin: 0 });
  for (const control of [undefined, {}, { turn: 0 }, { boost: false }]) {
    sim.step(DT, control);
    assert.equal(p.boosting, false);
  }
  for (let i = 0; i < 120; i++) sim.step(DT, { turn: 0, dive: 0, boost: true });
  assert.ok(p.boosting && p.stamina < 0.7);
  p = sim.spawnPlayer({ name: 'a', skin: 0 });
  assert.equal(p.stamina, 1);
  assert.equal(p.boosting, false);
});
