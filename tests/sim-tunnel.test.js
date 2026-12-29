import test from 'node:test';
import assert from 'node:assert/strict';
import { createSim } from '../src/sim/index.js';
import { createHeightfield } from '../src/world/heightfield.js';

// Tünel kuralı: gövde başın çıktığı delikten sırayla çıkar, daldığı delikten sırayla batar.
const DT = 1 / 60;
const DEEP = 0.8; // bury bunun üstündeyse düğüm tamamen gömülüdür
const NEAR = 1.5; // * yarıçap, delikten izin verilen en büyük uzaklık
const hf = createHeightfield({ resolution: 1024 });

// Duruşu gereği yüzeyde kalan düğümler (arka üçte birin batmayan kısmı dahil) her delikten
// tam bir kez geçmelidir; duruşu zaten gömülü olanlar (kuyruk) hiç görünmemelidir.
function follow({ heightAt, mass, steer, born }) {
  const sim = createSim({ seed: 5, heightAt, botCount: 1 });
  sim.debug.salt.amount.fill(0); // büyüme düğümlerin duruşunu kaydırmasın
  sim.debug.salt.growing = false;
  const c = sim.debug.place(0, { x: -300, z: -200, heading: 0.5, mass, dived: born });
  const body = sim.debug.bodies[0];
  const n = c.nodeCount;
  const posture = (k) => body.posture(k * c.spacing) / c.radius;
  const surface = [];
  const tail = [];
  for (let k = 1; k < n; k++) {
    if (posture(k) <= 0.65) surface.push(k);
    else if (posture(k) >= 1) tail.push(k);
  }
  assert.ok(surface.length > n * 0.75, 'gövdenin çoğu denetlenmeli');
  const prev = Float32Array.from(c.bury);
  const holes = []; // { dir: 1 dalış | -1 çıkış, x, z, at, hits: [{k, d, at}] }
  let tailUp = 0;
  const clearTime = c.length / 24 + 2; // gövdenin delikten geçme süresinden uzun
  const diveAt = born ? clearTime : 1;
  const plan = [[diveAt, 1], [diveAt + 3.5, -1]];
  const total = diveAt + 3.5 + clearTime + 2;
  for (let i = 0; i < total / DT; i++) {
    if (plan.length && i * DT >= plan[0][0]) sim.debug.dive(0, plan.shift()[1]);
    // Kenardaki dik sırta çıkmadan geri döner
    sim.debug.control(0, Math.hypot(c.x, c.z) > 480 ? 1 : steer * Math.sin(i / 110));
    sim.step(DT, {});
    for (let k = 0; k < n; k++) {
      const a = prev[k];
      const b = c.bury[k];
      // Kuyruk ucu eşikte titreyebilir; yarıçapın onda birinden çok açılırsa görünür sayılır
      if (tail.includes(k) && a > DEEP - 0.1 && b <= DEEP - 0.1) tailUp++;
      if ((a > DEEP) === (b > DEEP)) continue;
      const dir = b > DEEP ? 1 : -1;
      const x = c.spine[k * 3];
      const z = c.spine[k * 3 + 2];
      if (k === 0) holes.push({ dir, x, z, at: i, hits: [] });
      else if (surface.includes(k)) {
        // Aynı yöndeki deliklerden en yakını
        let hole = null;
        let d = Infinity;
        for (const h of holes) {
          const e = Math.hypot(h.x - x, h.z - z) / c.radius;
          if (h.dir === dir && e < d) [hole, d] = [h, e];
        }
        assert.ok(hole, `düğüm ${k} baştan önce geçti`);
        hole.hits.push({ k, d, at: i });
      }
    }
    prev.set(c.bury);
  }
  assert.ok(c.alive, 'sınama yarıda kaldı');
  return { holes, surface, tailUp, c };
}

for (const [ground, heightAt] of [['düz', () => 0], ['kumul', hf.heightAt]]) {
  for (const mass of [100, 1000, 8000]) {
    test(`tünel kuralı: ${ground}, kütle ${mass}`, (t) => {
      let worst = 0;
      let count = 0;
      for (const steer of [0, 0.8]) {
        for (const born of [false, true]) {
          const r = follow({ heightAt, mass, steer, born });
          assert.deepEqual(r.holes.map((h) => h.dir), born ? [-1, 1, -1] : [1, -1]);
          for (const h of r.holes) {
            // Her düğüm bir kez, baştan kuyruğa sırayla
            assert.deepEqual(h.hits.map((v) => v.k), r.surface, `geçiş sırası (${h.dir > 0 ? 'dalış' : 'çıkış'})`);
            for (const v of h.hits) {
              worst = Math.max(worst, v.d);
              assert.ok(v.d < NEAR, `düğüm ${v.k} delikten ${v.d.toFixed(1)} yarıçap uzakta geçti`);
            }
            count += h.hits.length;
            // Bir anda belirmez: son düğüm, baştan gövde boyu / hız kadar sonra çıkar
            const last = h.hits[h.hits.length - 1];
            const travel = (last.k * r.c.spacing) / 52;
            assert.ok((last.at - h.at) * DT > travel * 0.9, 'gövde bir anda belirdi');
          }
          assert.equal(r.tailUp, 0, 'gömülü kuyruk delik dışında yüze çıktı');
        }
      }
      t.diagnostic(`${count} geçiş, delikten en uzak ${worst.toFixed(2)} yarıçap`);
    });
  }
}
