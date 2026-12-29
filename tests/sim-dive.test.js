import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { DIVE } from '../src/config.js';

const DT = 1 / 60;
const flat = () => 0;

function player(heightAt = flat) {
  const sim = createSim({ seed: 6, heightAt, botCount: 0 });
  sim.debug.salt.amount.fill(0);
  sim.debug.salt.growing = false;
  const p = sim.spawnPlayer({ name: 'a', skin: 0 });
  // Doğum kum altından olur: yüzeye çıkıp nefesi dolana dek bekle
  for (let i = 0; i < 60 * 6; i++) sim.step(DT, { turn: 0.4 });
  sim.drainEvents();
  return { sim, p };
}

test('dalış: kısa sürede gömülür, tam derinlikte kalır, çık komutuyla yüzeye döner', () => {
  const { sim, p } = player();
  assert.ok(p.breath === 1 && p.depth === 0 && !p.diving);
  sim.step(DT, { turn: 0, dive: 1 });
  assert.equal(p.diving, true);
  let under = 0;
  for (let i = 1; i <= 60 * 3; i++) {
    sim.step(DT, { turn: 0.4, dive: 0 });
    if (!under && p.bury[0] > 0.8) under = i * DT;
  }
  assert.ok(under > 0.2 && under < 1.2, `gömülme süresi ${under}`);
  assert.ok(p.depth > 0.97 && Math.abs(p.bury[0] - DIVE.depth) < 0.08, `derinlik ${p.depth} ${p.bury[0]}`);
  sim.step(DT, { turn: 0, dive: -1 });
  assert.equal(p.diving, false);
  let up = 0;
  for (let i = 1; i <= 60 * 3; i++) {
    sim.step(DT, { turn: 0.4 });
    if (!up && p.bury[0] < 0.35) up = i * DT;
  }
  assert.ok(up > 0.2 && up < 1.5, `çıkış süresi ${up}`);
  assert.ok(p.depth === 0 && !p.airborne);
  const ev = sim.drainEvents().filter((e) => e.type === 'dive' || e.type === 'breach');
  assert.deepEqual(ev.map((e) => e.type), ['dive', 'breach']);
  assert.ok(ev.every((e) => e.id === p.id && Number.isFinite(e.x + e.y + e.z)));
  assert.ok(ev[1].strength > 0 && ev[1].strength <= 1);
});

test('nefes: DIVE.breath saniyede biter, yaratık kendiliğinden çıkar, DIVE.recharge saniyede dolar', () => {
  const { sim, p } = player();
  sim.step(DT, { dive: 1 });
  let under = 0;
  let forced = 0;
  let low = 1;
  for (let i = 0; i < 60 * 12 && !(forced && p.depth === 0); i++) {
    const was = p.breath;
    sim.step(DT, { turn: 0.4 });
    if (p.breath < was) under += DT;
    if (!p.diving && !forced) forced = under;
    low = Math.min(low, p.breath);
    assert.ok(p.breath >= 0 && p.breath <= 1);
  }
  assert.equal(low, 0);
  assert.ok(Math.abs(forced - DIVE.breath) < 0.1, `nefes ${forced} s yetti`);
  assert.equal(p.depth, 0, 'yüzeye çıkmadı');
  // Yüzeyde dolar; minBreath altında dalış komutu yok sayılır, üstünde kabul edilir
  sim.step(DT, { dive: 1 });
  assert.ok(p.breath < DIVE.minBreath && !p.diving, 'nefessiz daldı');
  const from = p.breath;
  let t = 0;
  let allowed = -1;
  while (p.breath < 1 && t < 20) {
    sim.step(DT, { turn: 0.4 });
    t += DT;
    if (allowed < 0 && p.breath >= DIVE.minBreath) allowed = t;
    if (allowed < 0) {
      sim.step(DT, { turn: 0.4, dive: 1 });
      t += DT;
      assert.ok(!p.diving || p.breath >= DIVE.minBreath - 0.01, 'nefessiz daldı');
      if (p.diving) sim.step(DT, { dive: -1 });
    }
  }
  assert.ok(Math.abs(t - (1 - from) * DIVE.recharge) < 0.3, `dolma ${t} s`);
  sim.step(DT, { dive: 1 });
  assert.equal(p.diving, true);
});

test('dalış komutu tek seferliktir; debug.dive aynı işi yapar', () => {
  const { sim, p } = player();
  const slot = sim.debug.bodies.findIndex((b) => b.c === p);
  sim.debug.dive(slot, 1);
  sim.step(DT, {});
  assert.equal(p.diving, true);
  for (let i = 0; i < 90; i++) sim.step(DT, {});
  sim.debug.dive(slot, -1);
  for (let i = 0; i < 120; i++) sim.step(DT, {});
  assert.ok(!p.diving && p.depth === 0, 'eski komut yineleniyor');
});

// A, B'nin gövdesini dik keser
function cross({ dive, heightAt = flat, mass = 100, wall = 1500, wallDived = false, wallX = 150 }) {
  const sim = createSim({ seed: 9, heightAt, botCount: 2 });
  sim.debug.salt.amount.fill(0);
  sim.debug.salt.growing = false;
  sim.debug.control(0, 0);
  sim.debug.control(1, 0);
  const A = sim.debug.place(0, { x: 0, z: -110, heading: Math.PI / 2, mass });
  const B = sim.debug.place(1, { x: wallX, z: 0, heading: 0, mass: wall, dived: wallDived });
  if (dive) sim.debug.dive(0, 1);
  if (wallDived) sim.debug.dive(1, 1);
  let over = 0;
  let at = 0;
  for (let i = 0; i < 60 * 8 && A.alive; i++) {
    sim.step(DT, {});
    // Burun gövdenin kenarına vardığında B'nin oradaki gömülmesi
    if (!over && A.z > -1.5 * A.radius - 1.6 * B.radius) {
      over = i;
      let d = Infinity;
      for (let k = 0; k < B.nodeCount; k++) {
        const e = Math.hypot(B.spine[k * 3] - A.x, B.spine[k * 3 + 2]);
        if (e < d) [d, at] = [e, B.bury[k]];
      }
    }
    if (over && dive && A.z > 40) sim.debug.dive(0, -1);
  }
  return { A, B, over, at };
}

test('dalan yaratık gövdenin altından sağ geçer, yüzeyde çarpan ölür', () => {
  const hf = createHeightfield({ resolution: 1024 });
  for (const heightAt of [flat, hf.heightAt]) {
    for (const mass of [100, 1500, 8000]) {
      const under = cross({ dive: true, heightAt, mass });
      assert.ok(under.over && under.A.alive && under.B.alive, `kütle ${mass}: alttan geçemedi`);
      assert.ok(under.A.z > 30 && under.A.depth < 0.2, 'öbür yanda yüzeye çıkmadı');
      assert.equal(cross({ dive: false, heightAt, mass }).A.alive, false, `kütle ${mass}: gövdeye çarpan ölmedi`);
    }
  }
});

test('arka üçte bir: batık kuyruk kimseyi öldürmez, yarı batık kesim yalnız yüzeydekini öldürür', () => {
  for (const dive of [false, true]) {
    const r = cross({ dive, mass: 1500, wallX: 855 });
    assert.ok(r.at > 0.8 && r.at < 1.1, `kuyruk değil, gömülmesi ${r.at.toFixed(2)} olan kesim sınandı`);
    assert.ok(r.A.alive && r.A.z > 30, `${dive ? 'alttan' : 'üstten'} geçemedi`);
  }
  // Küçük dalgıcın derinliği devin yarı batık kesimiyle aynı yüksekliktedir; yine de altından geçer
  for (const dive of [false, true]) {
    const r = cross({ dive, mass: 100, wall: 8000, wallX: 1345 });
    assert.ok(r.at > 0.5 && r.at < 0.78, `gömülmesi ${r.at.toFixed(2)} olan kesim sınandı`);
    assert.equal(r.A.alive, dive);
  }
});

test('gömülü gövdenin üstünden yüzeyde geçilir; ikisi de gömülüyse çarpışılır', () => {
  assert.ok(cross({ dive: false, wallDived: true }).A.alive, 'yüzeydeki, gömülü gövdeye takıldı');
  assert.equal(cross({ dive: true, wallDived: true, mass: 1500 }).A.alive, false, 'kum altında da gövde serttir');
});
