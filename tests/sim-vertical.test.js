import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { CREATURE } from '../src/config.js';

const DT = 1 / 60;
const solo = (heightAt, at) => {
  const sim = createSim({ seed: 5, heightAt, botCount: 1 });
  sim.debug.control(0, 0);
  sim.debug.salt.amount.fill(0); // ölçüm boyunca kütle değişmesin
  sim.debug.salt.growing = false;
  const c = sim.debug.place(0, at);
  return { sim, c, body: sim.debug.bodies[0] };
};
// Duruş: gövdenin önü zemin + yarıçap * rideHeight'ta, arka beşte biri kademeli olarak kumun altında
const restY = (body, k) => -body.posture(k === body.c.nodeCount - 1 ? body.c.length : k * body.c.spacing);
// Yayvan çıkış, dik arka yüz: x=0'da keskin tepe
const crest = (x) => (x < -90 ? 0 : x < 0 ? (x + 90) * 0.2 : Math.max(0, 18 - x * 0.7));

test('düzlükte oturur: önü yarı gömülü, arka üçte biri kademeli batık, titreme yok', () => {
  for (const mass of [100, 3000]) {
    const { sim, c, body } = solo(() => 5, { x: -500, z: 0, mass });
    for (let i = 0; i < 300; i++) sim.step(DT, {});
    const n = c.nodeCount;
    for (let k = 0; k < n; k++) {
      const at = k / (n - 1);
      if (at < 0.68) assert.ok(Math.abs(c.bury[k] + CREATURE.rideHeight) < 0.02, `düğüm ${k} gömülmesi ${c.bury[k]}`);
      else assert.ok(c.bury[k] >= c.bury[k - 1] - 1e-3 && c.bury[k] - c.bury[k - 1] < 0.25, 'batış kademeli değil');
    }
    assert.ok(c.bury[n - 1] > 1, 'kuyruk görünüyor');
    let prev = null;
    for (let i = 0; i < 120; i++) {
      sim.step(DT, {});
      for (let k = 0; k < c.nodeCount; k++) {
        const y = c.spine[k * 3 + 1];
        const want = 5 + restY(body, k);
        assert.ok(Math.abs(y - want) < 0.05 * c.radius, `düğüm ${k}: ${y} / ${want}`);
        if (prev) assert.ok(Math.abs(y - prev[k]) < 0.002, 'titreme');
      }
      prev = Array.from({ length: c.nodeCount }, (_, k) => c.spine[k * 3 + 1]);
    }
    assert.equal(c.airborne, false);
    assert.ok(Math.abs(c.pitch) < 0.01 && Math.abs(c.roll) < 0.01);
  }
});

test('keskin tepeyi hızlı geçince havalanır, sonra çakılır', () => {
  const { sim, c } = solo(crest, { x: -150, z: 0, mass: 100 });
  let air = 0;
  let maxGap = 0;
  const slams = [];
  for (let i = 0; i < 60 * 14; i++) {
    sim.step(DT, {});
    if (c.airborne) {
      air += DT;
      assert.ok(c.x > -10, 'tepeden önce havalandı');
      maxGap = Math.max(maxGap, c.y - crest(c.x));
    }
    for (const e of sim.drainEvents()) if (e.type === 'slam') slams.push(e);
  }
  assert.ok(air > 0.4 && air < 3, `havada ${air} s`);
  assert.ok(maxGap > 2, `yükseklik ${maxGap}`);
  assert.equal(slams.length, 1, 'tek tepe, tek çakılma');
  assert.ok(slams[0].strength > 0.15 && slams[0].strength <= 1, `şiddet ${slams[0].strength}`);
  assert.equal(slams[0].id, c.id);
  assert.equal(c.airborne, false);
});

test('düz zeminde ve yumuşak tepede çakılma olmaz', () => {
  for (const h of [() => 0, (x) => 4 * Math.cos(x / 60)]) {
    const { sim, c } = solo(h, { x: -500, z: 0 });
    for (let i = 0; i < 60 * 20; i++) {
      sim.step(DT, {});
      assert.equal(c.airborne, false);
      assert.ok(!sim.drainEvents().some((e) => e.type === 'slam'));
    }
  }
});

test('gövde tepenin üzerine serilir ve arkada oturur', () => {
  const { sim, c, body } = solo(crest, { x: -150, z: 0, mass: 1500 });
  for (let i = 0; i < 60 * 40; i++) {
    sim.step(DT, {});
    if (c.x - c.length > 60) break;
  }
  for (let i = 0; i < 60; i++) sim.step(DT, {});
  for (let k = 0; k < c.nodeCount; k++) {
    const y = c.spine[k * 3 + 1] - crest(c.spine[k * 3]) - restY(body, k);
    assert.ok(Math.abs(y) < 0.4, `düğüm ${k} oturmadı: ${y}`);
  }
});

test('gerçek kumullarda düğümler kuma gömülüp kaybolmaz, havada asılı kalmaz', () => {
  const hf = createHeightfield({ resolution: 1024 });
  for (const mass of [100, 1500, 8000]) {
    const { sim, c, body } = solo(hf.heightAt, { x: 0, z: 0, heading: 0.4, mass });
    let n = 0;
    let lifted = 0;
    let loose = 0;
    for (let i = 0; i < 60 * 60; i++) {
      sim.debug.control(0, Math.hypot(c.x, c.z) > 540 ? 0.8 : Math.sin(i / 200) * 0.9);
      sim.step(DT, {});
      for (let k = 0; k < c.nodeCount; k++) {
        const g = c.spine[k * 3 + 1] - hf.heightAt(c.spine[k * 3], c.spine[k * 3 + 2]) - restY(body, k);
        assert.ok(g > -0.5 * c.radius, `düğüm ${k} çok gömüldü: ${g}`);
        assert.ok(g < 16, `düğüm ${k} çok yüksek: ${g}`);
        n++;
        if (g > 0.5 * c.radius) lifted++;
        if (c.bury[k] < -0.8) loose++; // karnı da kumdan ayrılmış
      }
    }
    assert.ok(lifted / n < 0.12, `kalkık düğüm oranı ${lifted / n}`);
    assert.ok(loose / n < 0.03, `havada asılı düğüm oranı ${loose / n}`);
  }
});
