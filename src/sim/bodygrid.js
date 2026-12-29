// Gövde parçalarının uzamsal ızgarası: çarpışma ve bot algısı buradan sorgulanır.
import { CREATURE } from '../config.js';
import { RULES } from './tuning.js';
import { clamp, pointSeg2, segSeg2 } from './util.js';

const CELL = 40;
const HALF = 1240;
const G = Math.ceil((HALF * 2) / CELL);
const N = CREATURE.maxNodes;
const R_MAX = CREATURE.radius(1e9);
// Bir parçanın orta noktasından, dış yüzeyine en çok bu kadar uzaklık olabilir
const SEG_REACH = R_MAX * RULES.bodyHalfWidth + CREATURE.spacing(R_MAX) * 0.52;
const cellOf = (v) => clamp(((v + HALF) / CELL) | 0, 0, G - 1);

// Düşey açıklık: biri tamamen gömülü, öbürü yüzeydeyse değmezler; ayrıca yükseklikler örtüşmeli
export function touches(ya, ra, ba, yb, rb, bb) {
  if (ba > RULES.buried && bb < RULES.shallow) return false;
  if (bb > RULES.buried && ba < RULES.shallow) return false;
  return Math.abs(ya - yb) <= (ra + rb) * RULES.halfHeight;
}

// Gövde kalınlığı sabittir; yalnız kuyruk ucu kapanır
export function taper(i, n) {
  const t = i / (n - 1);
  return t < 0.94 ? 1 : 1 - ((t - 0.94) / 0.06) * 0.65;
}

export class BodyGrid {
  constructor(bodies, maxBodies) {
    this.bodies = bodies;
    this.head = new Int32Array(G * G);
    this.next = new Int32Array(maxBodies * N);
  }

  rebuild() {
    this.head.fill(-1);
    for (let b = 0; b < this.bodies.length; b++) {
      const c = this.bodies[b].c;
      if (!c.alive) continue;
      const s = c.spine;
      for (let i = 0; i < c.nodeCount - 1; i++) {
        const o = i * 3;
        const k = cellOf((s[o + 2] + s[o + 5]) * 0.5) * G + cellOf((s[o] + s[o + 3]) * 0.5);
        const id = b * N + i;
        this.next[id] = this.head[k];
        this.head[k] = id;
      }
    }
  }

  // Burun ucunun bir alt adımda çizdiği (x0,z0)->(x1,z1) çizgisi bir gövdeye değdi mi?
  // Çizgi tarandığı için hızlı baş ince kuyruğun içinden atlayamaz. y, r, bury: ucun yüksekliği,
  // başın yarıçapı, ucun gömülmesi. Gövdenin sırası ya da -1.
  // blind: oyuncu; tamamen gömülü ucu hiçbir şeye, görünen ucu gömülü gövdelere takılmaz.
  sweep(x0, z0, x1, z1, self, extra, y, r, bury, blind = false) {
    const { bodies, head, next } = this;
    const reach = SEG_REACH + extra;
    const i0 = cellOf(Math.min(x0, x1) - reach);
    const i1 = cellOf(Math.max(x0, x1) + reach);
    const j0 = cellOf(Math.min(z0, z1) - reach);
    const j1 = cellOf(Math.max(z0, z1) + reach);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (let id = head[j * G + i]; id >= 0; id = next[id]) {
          const b = (id / N) | 0;
          if (b === self) continue;
          const c = bodies[b].c;
          if (!c.alive) continue;
          const k = id - b * N;
          const o = k * 3;
          const s = c.spine;
          const w = c.radius * RULES.bodyHalfWidth * taper(k + 0.5, c.nodeCount) + extra;
          // Duruşu gereği batık duran kuyruk görünmez: ne üstünden geçeni ne dalıp çıkanı öldürür
          if (!bodies[b].tunnel[k] && (bury > RULES.buried || (c.bury[k] + c.bury[k + 1]) * 0.5 > RULES.buried)) continue;
          if (blind && (bury > RULES.buried || (c.bury[k] + c.bury[k + 1]) * 0.5 > RULES.buried)) continue;
          if (segSeg2(x0, z0, x1, z1, s[o], s[o + 2], s[o + 3], s[o + 5]) >= w * w) continue;
          if (!touches(y, r, bury, (s[o + 1] + s[o + 4]) * 0.5, c.radius, (c.bury[k] + c.bury[k + 1]) * 0.5)) continue;
          return b;
        }
      }
    }
    return -1;
  }

  // Botların ileri bakışı: extra yarıçapa eklenen pay, t bakılan an, deep: o an kum altında mıyız?
  // Kuyruğu o zamana dek geçip gitmiş ve öbür katmandaki parçalar yok sayılır.
  // fresh: rakibin son bu kadar saniyede serdiği gövde henüz fark edilmemiştir.
  hit(x, z, self, extra, t, deep, fresh = 0) {
    const { bodies, head, next } = this;
    const reach = SEG_REACH + extra;
    const i0 = cellOf(x - reach);
    const i1 = cellOf(x + reach);
    const j0 = cellOf(z - reach);
    const j1 = cellOf(z + reach);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (let id = head[j * G + i]; id >= 0; id = next[id]) {
          const b = (id / N) | 0;
          if (b === self) continue;
          const c = bodies[b].c;
          if (!c.alive) continue;
          const k = id - b * N;
          const bury = c.bury[k];
          if (deep ? !bodies[b].tunnel[k] : bury > RULES.buried) continue;
          if (fresh > 0 && k * c.spacing < c.speed * fresh) continue;
          if ((c.nodeCount - 1 - k) * c.spacing < c.speed * (t - 0.3)) continue;
          const o = k * 3;
          const s = c.spine;
          const w = c.radius * RULES.bodyHalfWidth * taper(k, c.nodeCount) + extra;
          if (pointSeg2(x, z, s[o], s[o + 2], s[o + 3], s[o + 5]) < w * w) return b;
        }
      }
    }
    return -1;
  }
}
