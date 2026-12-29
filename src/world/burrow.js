// Gömülme bilgisi: düğüm başına bury ve gövdenin yüzeyi kestiği noktalar (delikler).
// İz, toz ve kum akıntısı aynı kesişim listesini kullanır.
import { CREATURE } from '../config.js';
import { len2 } from './num.js';

export const LINE = 0.8; // bury bu değeri geçince düğüm tamamen gömülüdür
const PER = 6; // yaratık başına en çok kesişim
const SLOTS = 32;

const step01 = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function crossing() {
  return { x: 0, y: 0, z: 0, tx: 1, tz: 0, r: 1, node: 0, emerge: false, steady: 0, age: 0, speed: 0, slot: 0, own: false };
}

export function createBurrow(heightfield) {
  const { heightAt } = heightfield;
  const slots = [];
  for (let i = 0; i < SLOTS; i++) {
    slots.push({
      id: null,
      bury: new Float32Array(CREATURE.maxNodes),
      now: Array.from({ length: PER }, crossing),
      old: Array.from({ length: PER }, crossing),
      count: 0,
      fresh: true,
    });
  }
  const list = []; // bu karedeki tüm kesişimler

  function update(dt, creatures) {
    list.length = 0;
    for (let ci = 0; ci < creatures.length && ci < SLOTS; ci++) {
      const c = creatures[ci];
      const s = slots[ci];
      if (!c.alive || c.nodeCount < 2) {
        s.id = null;
        s.count = 0;
        continue;
      }
      if (s.id !== c.id) {
        s.id = c.id;
        s.count = 0;
        s.fresh = true;
      }
      const n = c.nodeCount;
      const sp = c.spine;
      const b = s.bury;
      if (c.bury) for (let i = 0; i < n; i++) b[i] = c.bury[i];
      else for (let i = 0; i < n; i++) b[i] = (heightAt(sp[i * 3], sp[i * 3 + 2]) - sp[i * 3 + 1]) / c.radius;

      const prev = s.now;
      const prevCount = s.count;
      s.now = s.old;
      s.old = prev;
      s.count = 0;
      for (let i = 1; i < n && s.count < PER; i++) {
        const a = b[i - 1];
        const d = b[i];
        if (a < LINE === d < LINE) continue;
        const f = (LINE - a) / (d - a);
        const o = i * 3;
        const k = s.now[s.count];
        let tx = sp[o - 3] - sp[o];
        let tz = sp[o - 1] - sp[o + 2];
        const l = len2(tx, tz) || 1;
        tx /= l;
        tz /= l;
        k.x = sp[o - 3] + (sp[o] - sp[o - 3]) * f;
        k.z = sp[o - 1] + (sp[o + 2] - sp[o - 1]) * f;
        k.y = heightAt(k.x, k.z);
        k.tx = tx;
        k.tz = tz;
        k.r = c.radius;
        k.node = i;
        k.emerge = a < LINE;
        k.slot = ci;
        k.speed = c.speed;
        k.own = c.isPlayer;
        // Aynı kesişimi önceki karede bul: yerinde duruyorsa delik, gövdeyle ilerliyorsa yalnız batıştır
        let best = null;
        let bd = c.radius * 1.6 + c.speed * dt * 2;
        for (let j = 0; j < prevCount; j++) {
          const p = prev[j];
          if (p.emerge !== k.emerge) continue;
          const dist = len2(p.x - k.x, p.z - k.z);
          if (dist < bd) {
            bd = dist;
            best = p;
          }
        }
        if (best && dt > 0) {
          const v = bd / dt / Math.max(8, c.speed);
          const want = 1 - step01(0.25, 0.65, v);
          k.steady = best.steady + (want - best.steady) * Math.min(1, dt * 3);
          k.age = best.age + dt;
        } else {
          k.steady = best ? best.steady : i <= 3 && !s.fresh ? 1 : 0;
          k.age = 0;
        }
        s.count++;
        list.push(k);
      }
      s.fresh = false;
    }
    return list;
  }

  return { update, slots, list };
}
