// Ağır ve inatçı sürüş: komut geç işler, hayvan arada direnir; ama tuş her zaman güvenilirdir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';
import { TEMPER } from '../src/sim/tuning.js';
import { CREATURE } from '../src/config.js';

const DT = 1 / 60;
const flat = () => 0;

// Tek başına oyuncu. mass verilirse o boyda, yüzeyde başlar
function rider({ mass = 100, heightAt = flat, seed = 5, botCount = 0, x = 0, z = 0 } = {}) {
  const sim = createSim({ seed, heightAt, botCount });
  sim.debug.salt.amount.fill(0);
  sim.debug.salt.growing = false;
  const c = sim.spawnPlayer({ name: 'a', skin: 0 });
  const slot = botCount;
  sim.debug.place(slot, { x, z, heading: 0, mass });
  return { sim, c, body: sim.debug.bodies[slot], temper: sim.debug.tempers[slot] };
}
const home = (c) => { // kenara yaklaşınca merkeze döner
  if (Math.hypot(c.x, c.z) < 450) return 0;
  const e = Math.atan2(-c.z, -c.x) - c.heading;
  return Math.max(-1, Math.min(1, Math.atan2(Math.sin(e), Math.cos(e)) * 2));
};
// İnadı hemen başlatır: süresi ve yanı belli olsun diye rastgelelik sabitlenir
function provoke(r, side) {
  r.body.age = 60;
  r.temper.rng = () => 0.5;
  r.temper.pickSide = () => side;
  r.temper.wait = 0;
  r.temper.since = 99;
}

test('inat: çekiş sınırı, 9-20 s aralık, önce yarım saniye işaret', (t) => {
  const starts = [];
  const warns = [];
  const lasts = [];
  for (const mass of [100, 5000]) {
    const r = rider({ mass });
    const { sim, c, body } = r;
    let prev = 0;
    let warned = -1;
    let from = -1;
    let last = -Infinity;
    for (let i = 0; i < 60 * 400; i++) {
      const was = c.strain;
      sim.step(DT, { turn: home(c) });
      const now = i * DT;
      assert.ok(Math.abs(body.fight) <= 0.45 + 1e-9 && Math.abs(c.buck) <= 1, `çekiş ${body.fight}`);
      assert.ok(c.strain >= 0 && c.strain <= 1 && Math.abs(c.strain - was) < 0.12, 'strain sıçradı');
      if (c.strain > 0.55 && warned < 0) warned = now;
      if (c.strain < 0.55 && c.buck === 0) warned = -1;
      if (c.buck !== 0 && prev === 0) {
        assert.ok(now >= 12, 'doğumdan hemen sonra inat');
        assert.ok(warned >= 0 && c.strain > 0.55, 'işaretsiz inat');
        warns.push(now - warned);
        if (last > 0) starts.push(now - last);
        last = from = now;
      }
      if (c.buck === 0 && prev !== 0) lasts.push(now - from);
      prev = c.buck;
    }
    assert.ok(c.alive);
  }
  t.diagnostic(`${starts.length} inat; aralık ${Math.min(...starts).toFixed(1)}-${Math.max(...starts).toFixed(1)} s, süre ${Math.min(...lasts).toFixed(1)}-${Math.max(...lasts).toFixed(1)} s, işaret ${Math.min(...warns).toFixed(2)}-${Math.max(...warns).toFixed(2)} s`);
  assert.ok(starts.length > 25);
  assert.ok(Math.min(...starts) >= 9 && Math.max(...starts) <= 24, 'aralık');
  assert.ok(Math.min(...warns) >= 0.3 && Math.max(...warns) <= 1, 'işaret süresi');
  assert.ok(Math.max(...lasts) <= 2.5 + TEMPER.fall + 0.05);
});

test('karşı çekmek inadı kısaltır ve sapmayı azaltır; bırakmak sürdürür', () => {
  const out = [-1, 0, 1].map((turn) => { // hayvan sağa (+1) çeker
    const r = rider({ mass: 1000 });
    for (let i = 0; i < 120; i++) r.sim.step(DT, { turn: 0 });
    provoke(r, 1);
    let time = 0;
    for (let i = 0; i < 60 * 5; i++) {
      // Karşı çekiş, çekişi hissedince başlar
      r.sim.step(DT, { turn: r.c.buck !== 0 || time > 0 ? turn * (r.c.buck !== 0 ? 1 : 0) : 0 });
      if (r.c.buck !== 0) time += DT;
    }
    return { time, heading: r.c.heading };
  });
  const [against, none, along] = out;
  assert.ok(against.time < none.time * 0.7, `karşı ${against.time}, serbest ${none.time}`);
  assert.ok(Math.abs(along.time - none.time) < 0.1);
  assert.ok(none.heading > 0.1, 'çekiş hayvanı döndürmüyor');
  assert.ok(against.heading < 0, 'sürücü hayvanı yenemiyor');
});

test('inat sırasında da basılı tuş kendi yanına döndürür', () => {
  for (const mass of [100, 14400]) {
    for (const u of [1, -1]) {
      const r = rider({ mass });
      for (let i = 0; i < 180; i++) r.sim.step(DT, { turn: u });
      provoke(r, -u);
      let low = Infinity;
      let fought = false;
      for (let i = 0; i < 60 * 4; i++) {
        r.sim.step(DT, { turn: u });
        fought ||= r.c.buck * -u > 0.95;
        low = Math.min(low, r.body.yawRate * u);
      }
      assert.ok(fought);
      assert.ok(low > 0.45 * r.body.yawMax, `açısal hız payı ${low / r.body.yawMax}`);
    }
  }
});

test('inat yok: doğumdan sonra 12 s, dalarken, havadayken ve önünde gövde varken', () => {
  // Doğum
  const a = rider();
  a.temper.wait = 0;
  for (let i = 0; i < 60 * 11.9; i++) {
    a.sim.step(DT, { turn: 0 });
    assert.ok(a.c.buck === 0 && a.temper.phase === 0);
  }
  // Dalış: başlatmaz; başlamışsa bırakır
  const b = rider();
  for (let i = 0; i < 60; i++) b.sim.step(DT, { turn: 0 });
  provoke(b, 1);
  for (let i = 0; i < 60; i++) b.sim.step(DT, { turn: 0 });
  assert.ok(b.c.buck > 0.5);
  b.sim.step(DT, { turn: 0, dive: 1 });
  for (let i = 0; i < 60 * 4; i++) {
    b.temper.wait = 0;
    b.sim.step(DT, { turn: 0 });
    if (i > 60 * TEMPER.fall + 2) assert.equal(b.c.buck, 0, 'dalarken çekti');
  }
  // Önünü kesen gövde: duvar yaklaşırken hiç çekmez, çekiyorsa 2.5 s kala bırakır
  for (const early of [false, true]) {
    const r = rider({ botCount: 1, mass: 100, x: -260 });
    const wall = r.sim.debug.place(0, { x: 0, z: 300, heading: Math.PI / 2, mass: 8000 });
    r.sim.debug.control(0, 0);
    if (!early) for (let i = 0; i < 60 * 3; i++) r.sim.step(DT, { turn: 0 });
    provoke(r, 1);
    let seen = 0;
    for (let i = 0; i < 60 * 8 && r.c.alive; i++) {
      r.temper.wait = Math.min(r.temper.wait, 0);
      r.sim.step(DT, { turn: 0 });
      const left = (-r.c.x - 1.2 * r.c.radius - 1.1 * wall.radius) / r.c.speed;
      if (r.c.buck !== 0) seen++;
      if (left < 2.5 - TEMPER.fall - 0.15) assert.equal(r.c.buck, 0, `gövdeye ${left.toFixed(2)} s kala çekiyor`);
    }
    assert.equal(r.c.alive, false, 'sınama gövdeye varmadı');
    assert.equal(seen > 0, early);
  }
});

test('inat tek başına öldürmez: tam güçte çeken botlarda bile ölüm anında çekiş yok', (t) => {
  const share = TEMPER.botShare;
  TEMPER.botShare = 1;
  const hf = createHeightfield({ resolution: 512 });
  let deaths = 0;
  let during = 0;
  let fights = 0;
  for (const seed of [1, 2, 3]) {
    const sim = createSim({ seed, heightAt: hf.heightAt });
    const { bodies } = sim.debug;
    const active = bodies.map(() => 0); // çekişin son görüldüğü an
    const was = bodies.map(() => 0);
    for (let i = 0; i < 60 * 240; i++) {
      bodies.forEach((b, k) => {
        if (b.c.buck !== 0 && was[k] === 0) fights++;
        was[k] = b.c.buck;
        if (Math.abs(b.c.buck) > 0.3) active[k] = sim.state.time;
      });
      sim.step(DT, {});
      for (const e of sim.drainEvents()) {
        if (e.type !== 'death') continue;
        deaths++;
        if (sim.state.time - active[bodies.findIndex((b) => b.c.id === e.id)] < 1) during++;
      }
    }
  }
  TEMPER.botShare = share;
  t.diagnostic(`${fights} inat, ${deaths} ölüm, inadın bitiminden sonraki 1 s içinde ${during}`);
  assert.ok(fights > 200 && deaths > 10);
  assert.ok(during <= deaths * 0.05, `${during}/${deaths}`);
});

test('ağır sürüş: zincir geç gerilir, dönüş geç başlar, biraz savrulur, geç durur', (t) => {
  const seen = [];
  for (const [mass, pull] of [[100, 0.35], [14400, 0.8]]) {
    const { sim, c, body } = rider({ mass });
    for (let i = 0; i < 60; i++) sim.step(DT, { turn: 0 });
    let t90 = 0;
    let early = 0;
    let peak = 0;
    for (let i = 1; i <= 60 * 4; i++) {
      sim.step(DT, { turn: 1 });
      if (!t90 && body.pull > 0.9) t90 = i * DT;
      if (i === 6) early = body.yawRate / body.yawMax;
      peak = Math.max(peak, body.yawRate / body.yawMax);
      assert.ok(body.yawRate > 0);
    }
    assert.ok(Math.abs(t90 - pull) < 0.05, `zincir ${t90}`);
    assert.ok(early < 0.1, `0.1 s sonra dönüş hızı ${early}`);
    assert.ok(peak > 1.01 && peak < 1.12, `savrulma ${peak}`);
    assert.ok(Math.abs(body.yawRate / body.yawMax - 1) < 0.01, 'basılı tuşta dönüş kararlı değil');
    const h = c.heading;
    let stop = 0;
    for (let i = 1; i <= 60 * 4; i++) {
      sim.step(DT, { turn: 0 });
      if (Math.abs(body.yawRate) > 0.1 * body.yawMax) stop = i * DT;
    }
    assert.ok(c.heading > h + 0.1, 'bırakınca dönüş sürmeli');
    assert.ok(stop > pull && stop < pull * 3, `durma ${stop}`);
    seen.push(`${mass}: savrulma %${((peak - 1) * 100).toFixed(1)}, durma ${stop.toFixed(2)} s`);
  }
  t.diagnostic(seen.join('; '));
});

test('küçük düzeltme mümkün: kısa dokunuş küçük ve orantılı açı verir', () => {
  for (const mass of [100, 14400]) {
    const turned = [6, 12].map((frames) => {
      const { sim, c, body } = rider({ mass });
      for (let i = 0; i < 60 * 5; i++) sim.step(DT, { turn: i < frames ? -1 : 0 });
      assert.ok(Math.abs(body.yawRate) < 1e-3);
      return -c.heading / (body.yawMax * frames * DT);
    });
    for (const k of turned) assert.ok(k > 0.9 && k < 1.1, `beklenen açının ${k} katı`);
  }
});

test('yan yamaçta aşağı kayar, düzlükte kaymaz', () => {
  const drift = [0, 0.25].map((k) => {
    const { sim, c } = rider({ heightAt: (x, z) => z * k }); // sağ taraf yüksek
    for (let i = 0; i < 60 * 4; i++) sim.step(DT, { turn: 0 });
    return c.z;
  });
  assert.ok(Math.abs(drift[0]) < 0.01);
  assert.ok(drift[1] < -3 && drift[1] > -40, `kayma ${drift[1]}`);
});

test('çakılma kütleyle ve düşüş yüksekliğiyle güçlenir; kumu ezer, hız yitirir, ağır ağır doğrulur', (t) => {
  const table = [100, 1500, 14400].map((mass) => [5, 10, 18].map((lift) => {
    const { sim, c, body } = rider({ mass });
    for (let i = 0; i < 120; i++) sim.step(DT, { turn: 0 });
    c.y += lift;
    const slams = [];
    let deep = 0;
    let slow = Infinity;
    let at = 0;
    let back = 0;
    for (let i = 0; i < 60 * 8; i++) {
      sim.step(DT, { turn: 0 });
      for (const e of sim.drainEvents()) if (e.type === 'slam') slams.push(e.strength);
      if (!slams.length) continue;
      if (c.bury[0] > deep) [deep, at, back] = [c.bury[0], i, 0];
      else if (!back && c.bury[0] < deep * 0.2) back = (i - at) * DT;
      slow = Math.min(slow, c.speed);
      assert.ok(c.bury[0] < 0.6 && !body.under, 'çakılma dalış sayıldı');
    }
    assert.equal(slams.length, 1);
    assert.ok(slow >= CREATURE.minSpeed && slow < CREATURE.baseSpeed - 1);
    assert.ok(c.speed > CREATURE.baseSpeed - 2, `hız geri gelmedi: ${c.speed}`);
    return { s: slams[0], deep, back, slow };
  }));
  t.diagnostic(table.map((row) => row.map((v) => `${v.s.toFixed(2)}/${v.deep.toFixed(2)}r/${v.back.toFixed(1)}s/${v.slow.toFixed(0)}`).join(' ')).join(' | '));
  for (const row of table) assert.ok(row[0].s < row[1].s && row[1].s < row[2].s, 'yükseklik');
  for (const k of [0, 1, 2]) assert.ok(table[0][k].s < table[1][k].s && table[1][k].s <= table[2][k].s, 'kütle');
  assert.ok(table[2][2].deep > 0.2, 'dev kumu ezmedi');
  assert.ok(table[2][2].back > table[0][2].back, 'dev daha ağır doğrulmalı');
});

test('uzun sert dönüş ve dik tırmanış da zorlar ama çekiş getirmez', () => {
  const strain = (turn, heightAt) => {
    const { sim, c } = rider({ heightAt });
    for (let i = 0; i < 60 * 6; i++) {
      sim.step(DT, { turn });
      assert.equal(c.buck, 0);
    }
    return c.strain;
  };
  assert.ok(strain(0, flat) < 0.01);
  for (const v of [strain(1, flat), strain(0, (x) => x * 0.35)]) assert.ok(v > 0.25 && v <= TEMPER.effort + 1e-6, `strain ${v}`);
});

test('hız, dik yüz ve çakılma inadı sıklaştırır', () => {
  const left = (prepare) => {
    const r = rider();
    for (let i = 0; i < 60; i++) r.sim.step(DT, { turn: 0 });
    r.temper.wait = 15;
    prepare(r);
    for (let i = 0; i < 60; i++) r.temper.update(DT, r.body, { bodies: [], arenaRadius: 1000 }, 1);
    return r.temper.wait;
  };
  const calm = left(() => {});
  assert.ok(left((r) => { r.c.speed = 58; }) < calm - 0.3);
  assert.ok(left((r) => { r.body.slope = 0.5; }) < calm - 0.3);
  assert.ok(left((r) => { r.temper.update(DT, Object.assign(r.body, { slam: 0.8 }), {}, 1); r.body.slam = 0; }) < calm - 3);
});
