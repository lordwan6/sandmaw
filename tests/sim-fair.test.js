// Haksız ölüm yok: yüzeydeki ya da yüzeye çıkan baş, görünmeyen (kuma gömülü) gövdeye çarpıp ölmez.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeightfield } from '../src/world/heightfield.js';
import { createSim } from '../src/sim/index.js';
import { RULES } from '../src/sim/tuning.js';

const field = createHeightfield({ resolution: 512 });
// 12 tohum iki dosyaya bölünür (paralel koşsun diye): 1-6 burada, 7-12 sim-fair2.test.js'te
const SEEDS = globalThis.fairSeeds ?? [1, 2, 3, 4, 5, 6];

function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(ax + dx * t - px, az + dz * t - pz);
}

test(`yüzeydeki baş, tamamen gömülü bir gövde parçasından ölmez (tohum ${SEEDS[0]}-${SEEDS.at(-1)})`, (t) => {
  let deaths = 0;
  const unfair = [];
  for (const seed of SEEDS) {
    const sim = createSim({ seed, heightAt: field.heightAt, arenaRadius: 1000, botCount: 13 });
    const { bodies } = sim.debug;
    for (let i = 0; i < 60 * 120; i++) {
      sim.step(1 / 60, { turn: 0, dive: 0 });
      for (const e of sim.drainEvents()) {
        if (e.type !== 'death' || e.reason !== 'body') continue;
        const me = bodies.find((b) => b.c.id === e.id);
        const it = bodies.find((b) => b.c.id === e.killerId);
        if (!me || !it) continue;
        deaths++;
        // Ucun değebileceği parçalar arasında görünür ya da aynı tünelde olan var mı?
        const { spine, bury, nodeCount, radius } = it.c;
        const reach = radius * RULES.bodyHalfWidth + me.c.radius;
        const surface = !me.sand;
        let fair = false;
        for (let k = 0; k < nodeCount - 1 && !fair; k++) {
          const o = k * 3;
          if (segDist(me.sx, me.sz, spine[o], spine[o + 2], spine[o + 3], spine[o + 5]) > reach) continue;
          const mean = (bury[k] + bury[k + 1]) / 2;
          fair = mean <= RULES.buried + 0.02 || (!surface && !!it.tunnel[k]);
        }
        if (!fair) unfair.push(`tohum ${seed} t=${(i / 60).toFixed(1)}`);
      }
    }
  }
  t.diagnostic(`${deaths} gövde ölümü incelendi`);
  assert.ok(deaths > 20, `ölçüm için yeterli ölüm yok: ${deaths}`);
  assert.deepEqual(unfair, []);
});
