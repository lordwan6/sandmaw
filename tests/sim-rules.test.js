import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { CREATURE, SALT } from '../src/config.js';
import { VEIN } from '../src/sim/tuning.js';

const DT = 1 / 60;
const flat = () => 0;

// Haritadaki bütün tuzu kaldırır; yenisi açılmaz
function bare(sim) {
  const { salt } = sim.debug;
  for (let i = 0; i < salt.amount.length; i++) salt.set(i, 0);
  salt.growing = false;
  return salt;
}
const placed = (salt) => salt.amount.reduce((a, b) => a + b, 0) * VEIN.massPerCell;

function duel(a, b, heightAt = flat) {
  const sim = createSim({ seed: 9, heightAt, botCount: 2 });
  sim.debug.control(0, 0);
  sim.debug.control(1, 0);
  const A = sim.debug.place(0, a);
  const B = sim.debug.place(1, b);
  bare(sim);
  sim.drainEvents();
  return { sim, A, B };
}
const cell = (x, z) => {
  const at = (v) => Math.floor(((v + SALT.size / 2) / SALT.size) * SALT.resolution);
  return at(z) * SALT.resolution + at(x);
};
function until(sim, seconds, type) {
  for (let i = 0; i < seconds * 60; i++) {
    sim.step(DT, {});
    const hit = sim.drainEvents().filter((e) => e.type === type);
    if (hit.length) return hit;
  }
  return [];
}

test('baş gövdeye çarpınca ölür, tuz damarı kalır, öldüren sayılır', () => {
  const { sim, A, B } = duel({ x: 0, z: -80, heading: Math.PI / 2, mass: 400 }, { x: 60, z: 0, heading: 0, mass: 1500 });
  const { version } = sim.state.salt;
  const idA = A.id;
  const [e, ...rest] = until(sim, 6, 'death');
  assert.ok(e, 'ölüm olmadı');
  assert.equal(rest.length, 0);
  assert.equal(e.id, idA);
  assert.equal(e.killerId, B.id);
  assert.equal(e.reason, 'body');
  assert.equal(e.killerName, B.name);
  assert.equal(A.alive, false);
  assert.ok(B.alive);
  assert.equal(B.kills, 1);
  assert.ok(sim.state.salt.version > version);
});

test('çarpışma burun ucundan: düğüm 0 gövdeye varmadan ölünür', () => {
  for (const mass of [100, 2000]) {
    const { sim, A, B } = duel({ x: 0, z: -90, heading: Math.PI / 2, mass }, { x: 90, z: 0, heading: 0, mass: 1500 });
    const [e] = until(sim, 6, 'death');
    assert.equal(e.reason, 'body');
    const node0 = Math.abs(A.z); // B'nin omurgası z = 0 üzerinde
    const snout = node0 - 1.2 * A.radius;
    const touch = 1.1 * B.radius + 0.4 * A.radius;
    assert.ok(snout <= touch && snout > touch - 1, `burun ${snout}, temas ${touch}`);
    assert.ok(node0 > touch + A.radius, 'düğüm 0 hâlâ uzakta olmalı');
  }
});

test('burun taraması: tek adımda gövdenin öbür yanına geçen uç yakalanır', () => {
  const { sim, B } = duel({ x: 0, z: -300, mass: 100 }, { x: 60, z: 0, heading: 0, mass: 1500 });
  const { grid } = sim.debug;
  const r = 14;
  assert.equal(grid.sweep(0, -34, 0, 34, 0, 0, B.y, r, 0), 1);
  assert.equal(grid.sweep(0, -60, 0, -30, 0, 0, B.y, r, 0), -1);
  assert.equal(grid.sweep(0, -34, 0, 34, 0, 0, B.y + 47, r, -5), -1, 'dikey açıklık kuralı');
  assert.equal(grid.sweep(0, -34, 0, 34, 0, 0, B.y - 8, r, 0.9), -1, 'gömülü uç yüzeydekine değmez');
  assert.equal(grid.sweep(0, -34, 0, 34, 1, 0, B.y, r, 0), -1, 'kendi gövdesi sayılmaz');
});

test('ölüm, kütlenin yaklaşık %60\'ını gövde boyunca tuz damarı olarak bırakır', (t) => {
  const shares = [];
  for (const mass of [150, 900, 6000]) {
    const { sim, A } = duel({ x: 0, z: -90, heading: Math.PI / 2, mass }, { x: 120, z: 0, heading: 0, mass: 8000 });
    const { salt } = sim.debug;
    assert.ok(until(sim, 6, 'death').length);
    shares.push(placed(salt) / A.mass);
    assert.ok(Math.abs(shares.at(-1) - 0.6) < 0.03, `kütle ${mass}: oran ${shares.at(-1)}`);
    const cell = SALT.size / SALT.resolution;
    // Hücre en çok 1 dolabilir: devin tuzu gövdesinden daha geniş bir şerit ister
    const need = (0.6 * A.mass) / VEIN.massPerCell * cell * cell / A.length / 2;
    const reach = Math.max(A.radius * 2.5, need * 1.25);
    let near = 0;
    let all = 0;
    for (let i = 0; i < salt.amount.length; i++) {
      if (salt.amount[i] === 0) continue;
      const x = ((i % SALT.resolution) + 0.5) * cell - SALT.size / 2;
      const z = (Math.floor(i / SALT.resolution) + 0.5) * cell - SALT.size / 2;
      let d = Infinity;
      for (let k = 0; k < A.nodeCount; k++) d = Math.min(d, Math.hypot(A.spine[k * 3] - x, A.spine[k * 3 + 2] - z));
      all += salt.amount[i];
      if (d < reach) near += salt.amount[i];
    }
    assert.ok(near / all > 0.9, `tuzun yalnız %${(100 * near / all).toFixed(0)}'i gövdenin yanında`);
  }
  t.diagnostic(`oranlar ${shares.map((v) => v.toFixed(3)).join(' ')}`);
});

test('baş başa: küçük ölür; denk ise ikisi de ölür', () => {
  const small = duel({ x: -90, z: 0, heading: 0, mass: 300 }, { x: 90, z: 0, heading: Math.PI, mass: 900 });
  const idA = small.A.id;
  const one = until(small.sim, 4, 'death');
  assert.deepEqual(one.map((e) => [e.id, e.reason]), [[idA, 'head']]);
  assert.ok(small.B.alive);
  const gap = Math.abs(small.A.x - small.B.x);
  assert.ok(gap > 1.2 * small.B.radius + small.A.radius, `burunlar değince ölünmeli, aralık ${gap}`);

  const even = duel({ x: -90, z: 0, heading: 0, mass: 500 }, { x: 90, z: 0, heading: Math.PI, mass: 510 });
  const both = until(even.sim, 4, 'death');
  assert.equal(both.length, 2);
  assert.ok(both.every((e) => e.reason === 'head'));
});

test('havadaki baş gövdenin üzerinden aşar', () => {
  // Aynı geçiş, tek fark başın yüksekliği
  for (const lift of [0, 26]) {
    const { sim, A } = duel({ x: 0, z: -56, heading: Math.PI / 2, mass: 100 }, { x: 60, z: 0, heading: 0, mass: 300 });
    if (lift) {
      A.y += lift;
      sim.debug.bodies[0].vy = 12;
    }
    const deaths = until(sim, 1.9, 'death');
    assert.equal(deaths.length, lift ? 0 : 1, `yükseklik ${lift}`);
    if (lift) assert.ok(A.z > 12, 'karşıya geçmedi');
  }
});

test('kendi gövdesi öldürmez', () => {
  const sim = createSim({ seed: 4, heightAt: flat, botCount: 1 });
  const c = sim.debug.place(0, { x: 0, z: 0, mass: 2500 });
  sim.debug.control(0, 1);
  let touched = 0;
  for (let i = 0; i < 60 * 40; i++) {
    sim.step(DT, {});
    for (let k = 12; k < c.nodeCount; k++) {
      if (Math.hypot(c.spine[k * 3] - c.x, c.spine[k * 3 + 2] - c.z) < c.radius) touched++;
    }
  }
  assert.ok(touched > 0, 'sınama kendi üstünden geçmedi');
  assert.ok(c.alive);
});

test('fırtına: arena dışında 4 saniye sonra ölüm, geri dönen kurtulur', () => {
  const sim = createSim({ seed: 4, heightAt: flat, botCount: 1, arenaRadius: 500 });
  sim.debug.control(0, 0);
  const c = sim.debug.place(0, { x: 480, z: 0, heading: 0 });
  sim.drainEvents();
  let out = 0;
  let death = null;
  for (let i = 0; i < 60 * 8 && !death; i++) {
    sim.step(DT, {});
    if (Math.hypot(c.x, c.z) > 500) out += DT;
    if (c.alive) assert.ok(Math.abs(c.outsideTime - out) < 0.02);
    death = sim.drainEvents().find((e) => e.type === 'death') || null;
  }
  assert.ok(death);
  assert.equal(death.reason, 'storm');
  assert.equal(death.killerId, -1);
  assert.ok(Math.abs(out - 4) < 0.1, `dışarıda ${out}`);

  sim.debug.place(0, { x: 410, z: 0, heading: 0 });
  sim.debug.control(0, 1);
  let longest = 0;
  for (let i = 0; i < 60 * 6; i++) {
    sim.step(DT, {});
    if (Math.hypot(c.x, c.z) < 500) assert.equal(c.outsideTime, 0);
    longest = Math.max(longest, c.outsideTime);
  }
  assert.ok(longest > 0.5, 'sınama arenadan hiç çıkmadı');
  assert.ok(c.alive);
});

test('tuz yalnız yüzeyde yenir: baş yolu boşaltır, yenen kütle bedene geçer', () => {
  const eaten = {};
  for (const deep of [false, true]) {
    const sim = createSim({ seed: 4, heightAt: flat, botCount: 1 });
    sim.debug.control(0, 0);
    const c = sim.debug.place(0, { x: -200, z: 0, heading: 0, mass: 400, dived: deep });
    const salt = bare(sim);
    // Dalmışken geçilecek uzunlukta, yolu enine kesen şerit
    for (let x = -140; x < -20; x += 4) for (let z = -30; z <= 30; z += 4) salt.add(cell(x, z), 0.8);
    salt.flush();
    sim.drainEvents();
    if (deep) sim.debug.dive(0, 1);
    const before = placed(salt);
    let jaw = 0;
    let grew = 0;
    let value = 0;
    let times = [];
    for (let i = 0; i < 60 * 6.5; i++) {
      const m = c.mass;
      sim.step(DT, {});
      grew = Math.max(grew, c.mass - m);
      jaw = Math.max(jaw, c.jaw);
      for (const e of sim.drainEvents()) {
        if (e.type !== 'eat') continue;
        value += e.value;
        times.push(sim.state.time);
        assert.ok((e.x - c.x) * Math.cos(c.heading) > c.radius * 0.8, 'olay ağızda değil');
      }
    }
    assert.ok(c.x > 0, 'şeridi geçemedi');
    const gone = before - placed(salt);
    eaten[deep] = gone;
    assert.ok(Math.abs(c.mass + sim.debug.bodies[0].pending - 400 - gone) < 0.1, 'kütle korunmadı');
    if (deep) {
      assert.equal(gone, 0, 'kum altında tuz yendi');
      assert.equal(times.length, 0);
      continue;
    }
    assert.ok(Math.abs(value - gone) < 1, `olay toplamı ${value}, yenen ${gone}`);
    assert.ok(salt.at(-80, 0) < 0.05, 'başın geçtiği hücre boşalmadı');
    assert.ok(salt.at(-80, 26) > 0.5, 'ağzın dışındaki hücre boşaldı');
    assert.ok(jaw > 0.4 && grew < 3, `çene ${jaw}, büyüme adımı ${grew}`);
    assert.ok(times.length <= (times.at(-1) - times[0]) * 6 + 1.01, 'saniyede en çok 6 olay');
    assert.ok(Number.isInteger(c.score) && c.score >= 300);
  }
  assert.ok(eaten.false > 50, `yüzeyde yenen ${eaten.false}`);
});

test('tuz ızgarası sözleşmesi: dirty bütün değişenleri kapsar, version artar, toplam tükenmez', () => {
  const sim = createSim({ seed: 8, heightAt: flat });
  const { salt } = sim.state;
  assert.equal(salt.data.length, salt.resolution * salt.resolution);
  assert.equal(salt.size, SALT.size);
  const start = salt.data.reduce((a, b) => a + b, 0);
  let copy = salt.data.slice();
  salt.dirty = null;
  let { version } = salt;
  for (let i = 0; i < 60 * 40; i++) {
    sim.step(DT, {});
    if (i % 30) continue;
    let changed = 0;
    for (let k = 0; k < copy.length; k++) {
      if (copy[k] === salt.data[k]) continue;
      changed++;
      const x = k % salt.resolution;
      const z = Math.floor(k / salt.resolution);
      const d = salt.dirty;
      assert.ok(d && x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1, 'dirty dışında değişen hücre');
    }
    if (changed) assert.ok(salt.version > version);
    version = salt.version;
    copy = salt.data.slice();
    salt.dirty = null;
  }
  const end = salt.data.reduce((a, b) => a + b, 0);
  assert.ok(end > start * 0.75 && end < start * 1.5, `tuz oranı ${end / start}`);
});

test('oyuncu güvenli yerde, kum altında doğar; düz giderse 4 saniye ölmez', () => {
  let died = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const sim = createSim({ seed, heightAt: flat });
    for (let i = 0; i < 60 * 5; i++) sim.step(DT, {});
    sim.drainEvents();
    const p = sim.spawnPlayer({ name: 'a', skin: 0 });
    assert.equal(sim.state.playerId, p.id);
    assert.equal(sim.drainEvents().filter((e) => e.type === 'spawn' && e.id === p.id).length, 1);
    for (let i = 0; i < 60 * 4; i++) sim.step(DT, { turn: 0 });
    if (!p.alive) died++;
  }
  assert.equal(died, 0);
});

test('spawnPlayer eskinin yerine geçer; ölü bot yeni id ile döner', () => {
  const sim = createSim({ seed: 3, heightAt: flat });
  const id1 = sim.spawnPlayer({ name: 'a', skin: 0 }).id;
  const id2 = sim.spawnPlayer({ name: 'b', skin: 99 }).id;
  assert.notEqual(id1, id2);
  assert.equal(sim.state.creatures.filter((c) => c.isPlayer).length, 1);
  assert.equal(sim.state.creatures.length, 8);
  assert.ok(sim.state.creatures.length <= CREATURE.maxCreatures);

  const bot = sim.state.creatures[0];
  const old = bot.id;
  sim.debug.control(0, 0);
  sim.debug.place(0, { x: 995, z: 0, heading: 0 });
  let sawDead = false;
  for (let i = 0; i < 60 * 12; i++) {
    sim.step(DT, {});
    if (!bot.alive) {
      sawDead = true;
      sim.debug.control(0, undefined);
    }
  }
  assert.ok(sawDead && bot.alive && bot.id !== old);
});
