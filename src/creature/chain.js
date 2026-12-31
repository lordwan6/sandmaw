// Halatlar ve kancalar. Her halat küçük bir verlet zinciridir; sürücünün çerçevesinde saklanır, dünyada
// çözülür ve kabuğun gerçek yüzeyinin dışına itilir: bol halat kabuğa yatar, içinden geçmez.
import { Batch } from './batch.js';
import { metalMaterial, ropeMaterial } from './materials.js';
import { hookGeometry, knotGeometry, HOOK_EYE } from './forge.js';
import { createTubes } from './rope.js';
import { HINGE, hinge, unhinge, onMain, besideMain, flare } from './plates.js';

const N = 25; // halat düğümü
const STRIDE = 19;
const NEAR = 72, FAR = 22; // halat başına çizim halkası
const ROPE = 0.05; // m, halatın yarıçapı: elden kancaya kadar hep aynı
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// Gövdenin sürücü çevresindeki kısa parçası: ardışık halkaların çerçeveleri (önden arkaya), bükülmesi,
// plaka açıklıkları ve yüzey haritaları. Nokta, gölgelendiricideki dönüşümün tersiyle halkanın yerel uzayına alınır.
export class Hull {
  constructor(maps, max = 12) {
    this.maps = maps;
    this.max = max;
    this.count = 0;
    this.d = new Float32Array(max * STRIDE); // merkez, ileri, yukarı, sağ, yarıçap, enine ölçek, ky, kp, incelme, açıklık (sol, sağ)
    this.v = new Uint8Array(max);
    this.lift = 0; // m, yüzeyden pay
    this.l = new Float32Array(3); this.t = new Float32Array(3); // yerel nokta; en kötü halkadaki itme (dünya)
  }

  // g: { x, y, z, f, s, ky, kp, taper }; open: sol ve sağ plakanın açısı
  add(g, r, open, variant) {
    if (this.count >= this.max) return;
    this.v[this.count] = variant;
    const o = this.count++ * STRIDE, d = this.d;
    d[o] = g.x; d[o + 1] = g.y; d[o + 2] = g.z;
    for (let k = 0; k < 9; k++) d[o + 3 + k] = g.f[k];
    d[o + 12] = r; d[o + 13] = g.s; d[o + 14] = g.ky; d[o + 15] = g.kp; d[o + 16] = g.taper; d[o + 17] = open[0]; d[o + 18] = open[1];
  }

  // i. halkanın yüzeyine uzaklık (m); limit altındaysa dışarı itme vektörü this.t içine yazılır
  gapAt(i, px, py, pz, limit) {
    const d = this.d, o = i * STRIDE, r = d[o + 12], S = r * d[o + 13], ky = d[o + 14], kp = d[o + 15], L = this.l;
    const dx = px - d[o], dy = py - d[o + 1], dz = pz - d[o + 2];
    const U = (dx * d[o + 3] + dy * d[o + 4] + dz * d[o + 5]) / r;
    if (U > 1.6 || U < -1.1) return 9; // harita bu aralığın dışında boştur
    const V = (dx * d[o + 6] + dy * d[o + 7] + dz * d[o + 8]) / S, W = (dx * d[o + 9] + dy * d[o + 10] + dz * d[o + 11]) / S;
    let x = U, y = V, z = W;
    for (let k = 0; k < 4; k++) {
      x = U / Math.max(0.35, 1 - ky * z - kp * y);
      y = V - 0.5 * kp * x * x; z = W - 0.5 * ky * x * x;
    }
    const taper = Math.max(0.3, 1 + d[o + 16] * x);
    y /= taper; z /= taper;
    // Aralanmış plaka: nokta plakanın kapalı durumuna geri döndürülür
    const side = z < 0 ? -1 : 1, swell = flare(ky, side), open = d[o + (z < 0 ? 17 : 18)] + swell;
    let swung = false, t = Math.atan2(z / 1.25, y / 0.8), pad = 0;
    if (open > 1e-3 && x > HINGE.x) {
      unhinge(L, x, y, z, side, open);
      if (onMain(Math.atan2(L[2] / 1.25, L[1] / 0.8))) { swung = true; x = L[0]; y = L[1]; z = L[2]; t = Math.atan2(z / 1.25, y / 0.8); }
    }
    if (!swung) pad = besideMain(x, t, open) + 0.30 * swell; // yanındaki plakalar ve dönüşte aralananlar
    const R = this.maps[this.v[i]].at(x, t);
    if (R <= 0) return 9;
    const q = Math.max(0.05, Math.hypot(y / 0.8, z / 1.25)), gap = (q - R) * S * 0.9 - pad * S;
    if (gap >= limit) return gap;
    const g = (limit - gap) / (S * 0.9 * q) * S * taper;
    if (swung) hinge(L, 0, y * g, z * g, side, open, true); else { L[0] = 0; L[1] = y * g; L[2] = z * g; }
    for (let k = 0; k < 3; k++) this.t[k] = d[o + 3 + k] * L[0] + d[o + 6 + k] * L[1] + d[o + 9 + k] * L[2];
    return gap;
  }

  // p[o..o+2] noktasını yüzeyin dışına iter. Döner: ilk konumun yüzeye uzaklığı (m; eksi = içeride)
  push(p, o, move = true) {
    let first = 9;
    for (let it = 0; it < (move ? 3 : 1); it++) {
      let low = 9, tx = 0, ty = 0, tz = 0;
      for (let i = 0; i < this.count; i++) {
        const g = this.gapAt(i, p[o], p[o + 1], p[o + 2], this.lift) - this.lift;
        if (g < low) { low = g; tx = this.t[0]; ty = this.t[1]; tz = this.t[2]; }
      }
      if (!it) first = low;
      if (!move || low >= -1e-4) break;
      p[o] += tx; p[o + 1] += ty; p[o + 2] += tz;
    }
    return first;
  }
}

export function createRopes({ scene, max }) {
  const metal = metalMaterial(), cord = ropeMaterial();
  const ropes = createTubes(scene, cord.material, 8, NEAR + 2, 9);
  const ropesFar = createTubes(scene, cord.material, max * 2, FAR + 2, 5);
  const knots = new Batch(scene, max * 2);
  knots.add(knotGeometry(), cord, { plain: true });
  const hooks = new Batch(scene, max * 2);
  hooks.add(hookGeometry(), metal, { plain: true });

  const w = new Float32Array(N * 3), prev = new Float32Array(N * 3);
  const f = new Float32Array(9), g9 = new Float32Array(9);
  const len = new Float32Array(N), lift = new Float32Array(N); // düğüme kadar boy, yüzeyden pay
  const ends = new Float32Array((NEAR + 1) * 3), soft = new Float32Array((NEAR + 1) * 3); // çizim noktaları
  let clock = 0;
  let worst = 9; // sınama: halat ekseninin yüzeye en küçük uzaklığı (m)

  const makeState = () => ({ p: new Float32Array(N * 3), q: new Float32Array(N * 3), ready: false, n: 0, yaw: 0, pitch: 0 });

  // Kabuğa çarpma esnemez: itilen düğüm hız kazanmaz, halat havaya fırlamaz
  function shove(hull, k) {
    hull.lift = lift[k / 3];
    const x = w[k], y = w[k + 1], z = w[k + 2];
    if (hull.push(w, k) >= 0) return;
    prev[k] += w[k] - x; prev[k + 1] += w[k + 1] - y; prev[k + 2] += w[k + 2] - z;
  }

  // x ekseni (dx,dy,dz); yukarı ekseni verilen vektöre en yakın
  function basis(dx, dy, dz, ux, uy, uz) {
    const d = ux * dx + uy * dy + uz * dz;
    ux -= dx * d; uy -= dy * d; uz -= dz * d;
    const l = 1 / (Math.hypot(ux, uy, uz) || 1); ux *= l; uy *= l; uz *= l;
    const rx = dy * uz - dz * uy, ry = dz * ux - dx * uz, rz = dx * uy - dy * ux;
    f[0] = dx; f[1] = dy; f[2] = dz; f[3] = ux; f[4] = uy; f[5] = uz; f[6] = rx; f[7] = ry; f[8] = rz;
  }

  // Kanca başa bakan dudağın önünden dolanıp ucu plakayı alttan delip üste çıkar, sapı plakanın üstünden sürücüye uzanır.
  // grip: { e: kenar noktası, b: plaka boyunca geriye (sürücüye), n: plakanın dış normali, thick: kenar kalınlığı (m) } (dünya)
  // seat: sürücünün yeri ve çerçevesi; size: takımın insan ölçeğine göre boyu; ten: 0 bol .. 1 gergin
  function write(st, dt, side, hand, o, grip, hull, seat, size, ten, near) {
    const { e, b, n } = grip;
    // 1) Kanca: kenarı kavramış durumda halatın yönüne biraz döner
    let dx = hand[o] - e[0], dy = hand[o + 1] - e[1], dz = hand[o + 2] - e[2];
    const d = 1 / (Math.hypot(dx, dy, dz) || 1); dx *= d; dy *= d; dz *= d;
    const tx = b[1] * n[2] - b[2] * n[1], ty = b[2] * n[0] - b[0] * n[2], tz = b[0] * n[1] - b[1] * n[0];
    const along = dx * b[0] + dy * b[1] + dz * b[2], over = dx * n[0] + dy * n[1] + dz * n[2], across = dx * tx + dy * ty + dz * tz;
    const ease = !st.ready ? 1 : dt > 0 ? 1 - Math.exp(-9 * dt) : 0;
    st.yaw += (clamp(Math.atan2(across, Math.max(along, 0.2)), -0.62, 0.62) * (0.55 + 0.45 * ten) - st.yaw) * ease;
    st.pitch += (clamp(Math.atan2(over, Math.hypot(along, across)) - 0.05, -0.04, 0.16) - st.pitch) * ease;
    const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw), cp = Math.cos(st.pitch), sp = Math.sin(st.pitch);
    basis(-(b[0] * cy + tx * sy) * cp - n[0] * sp, -(b[1] * cy + ty * sy) * cp - n[1] * sp, -(b[2] * cy + tz * sy) * cp - n[2] * sp, n[0], n[1], n[2]);
    // Boy insan ölçeğinde kalır; yalnız ağız açıklığı kenarın kalınlığına uyar
    const need = grip.thick / 0.082, hs = Math.max(3.0 * size, 0.8 * need), rad = ROPE * size, open = Math.max(hs, need) / hs;
    g9.set(f);
    for (let k = 3; k < 6; k++) g9[k] *= open;
    hooks.push(e[0], e[1], e[2], g9, hs, hs);
    const h1 = HOOK_EYE[0] * hs, h2 = HOOK_EYE[1] * hs * open;
    const ex = e[0] + f[0] * h1 + f[3] * h2, ey = e[1] + f[1] * h1 + f[4] * h2, ez = e[2] + f[2] * h1 + f[5] * h2;

    // 2) Halat: düğüm 0 el, son düğüm kancanın halkası
    const S = seat.f, O = seat.o;
    const last = (N - 1) * 3;
    const cx = ex - hand[o], cyy = ey - hand[o + 1], cz = ez - hand[o + 2];
    const chord = Math.hypot(cx, cyy, cz);
    if (chord < 0.2) return;
    if (!st.ready) {
      for (let i = 0; i < N; i++) {
        const t = i / (N - 1);
        w[i * 3] = hand[o] + cx * t; w[i * 3 + 1] = hand[o + 1] + cyy * t; w[i * 3 + 2] = hand[o + 2] + cz * t;
      }
      prev.set(w);
      st.ready = true;
    } else {
      for (let k = 0; k < N * 3; k += 3) {
        for (let a = 0; a < 3; a++) {
          w[k + a] = O[a] + S[a] * st.p[k] + S[3 + a] * st.p[k + 1] + S[6 + a] * st.p[k + 2];
          prev[k + a] = O[a] + S[a] * st.q[k] + S[3 + a] * st.q[k + 1] + S[6 + a] * st.q[k + 2];
        }
      }
    }
    const steps = dt > 0 ? clamp(Math.ceil(dt * 60 - 0.3), 1, 3) : 0;
    const h = Math.min(dt, 0.05) / (steps || 1);
    const loose = 1 - ten;
    for (let i = 0; i < N; i++) lift[i] = rad + 0.02;
    const rest = (chord * (1.0015 + 0.035 * loose * loose)) / (N - 1);
    const g = -14 * (0.12 + 0.88 * loose) * h * h, keep = Math.exp(-(1.6 + 5 * ten) * h);
    for (let s = 0; s < steps; s++) {
      for (let k = 3; k < last; k += 3) {
        for (let a = 0; a < 3; a++) {
          const v = clamp(w[k + a] - prev[k + a], -0.4, 0.4) * keep;
          prev[k + a] = w[k + a];
          w[k + a] += v + (a === 1 ? g : 0);
        }
      }
      for (let it = 0; it < (near ? 9 : 4); it++) {
        w[0] = hand[o]; w[1] = hand[o + 1]; w[2] = hand[o + 2];
        w[last] = ex; w[last + 1] = ey; w[last + 2] = ez;
        for (let q = 0; q < N - 1; q++) { // sırayla iki uçtan: gerginlik çabuk yayılır
          const i = it & 1 ? N - 2 - q : q;
          const k = i * 3, m = k + 3;
          const x = w[m] - w[k], y = w[m + 1] - w[k + 1], z = w[m + 2] - w[k + 2];
          const l = Math.hypot(x, y, z) || 1e-5;
          if (l < rest) continue; // halat itmez, yalnız çeker
          const c = (l - rest) / l;
          const wa = i === 0 ? 0 : i === N - 2 ? 1 : 0.5;
          w[k] += x * c * wa; w[k + 1] += y * c * wa; w[k + 2] += z * c * wa;
          w[m] -= x * c * (1 - wa); w[m + 1] -= y * c * (1 - wa); w[m + 2] -= z * c * (1 - wa);
        }
        // Halat kırılmaz: üç ardışık düğüm birbirine katlanamaz, büküm geniş kavise yayılır
        for (let k = 0; k < last - 3; k += 3) {
          const m = k + 6, x = w[m] - w[k], y = w[m + 1] - w[k + 1], z = w[m + 2] - w[k + 2];
          const l = Math.hypot(x, y, z) || 1e-5, min = 1.94 * rest;
          if (l >= min) continue;
          const c = (l - min) / l * 0.5, wa = k === 0 ? 0 : m === last ? 1 : 0.5;
          w[k] += x * c * wa; w[k + 1] += y * c * wa; w[k + 2] += z * c * wa;
          w[m] -= x * c * (1 - wa); w[m + 1] -= y * c * (1 - wa); w[m + 2] -= z * c * (1 - wa);
        }
        if (it & 1 || !near) for (let k = 3; k < last; k += 3) shove(hull, k);
      }
      for (let k = 3; k < last; k += 3) shove(hull, k);
    }
    w[0] = hand[o]; w[1] = hand[o + 1]; w[2] = hand[o + 2];
    w[last] = ex; w[last + 1] = ey; w[last + 2] = ez;
    for (let k = 0; k < N * 3; k += 3) {
      const ax = w[k] - O[0], ay = w[k + 1] - O[1], az = w[k + 2] - O[2], bx = prev[k] - O[0], by = prev[k + 1] - O[1], bz = prev[k + 2] - O[2];
      for (let a = 0; a < 3; a++) {
        st.p[k + a] = ax * S[a * 3] + ay * S[a * 3 + 1] + az * S[a * 3 + 2];
        st.q[k + a] = bx * S[a * 3] + by * S[a * 3 + 1] + bz * S[a * 3 + 2];
      }
    }
    // Yük altında uğuldayan titreşim (yalnız çizimde)
    if (ten > 0.6 && near) {
      const amp = 0.05 * size * (ten - 0.6);
      for (let i = 1; i < N - 1; i++) {
        const t = i / (N - 1), k = i * 3;
        const v = Math.sin(Math.PI * t * 5) * Math.sin(clock * 71 + side) + Math.sin(Math.PI * t * 2) * Math.sin(clock * 47 + side * 2);
        for (let a = 0; a < 3; a++) w[k + a] += n[a] * amp * v;
        hull.lift = lift[i]; hull.push(w, k);
      }
    }

    // 3) Çizim noktaları: düğümlerin arasından geçen yumuşak eğri, eşit aralıkla
    len[0] = 0;
    for (let i = 1; i < N; i++) {
      const k = i * 3;
      len[i] = len[i - 1] + Math.hypot(w[k] - w[k - 3], w[k + 1] - w[k - 2], w[k + 2] - w[k - 1]);
    }
    const total = len[N - 1], count = near ? NEAR : FAR;
    for (let i = 0, seg = 1; i <= count; i++) {
      const s = total * i / count;
      while (seg < N - 1 && len[seg] < s) seg++;
      const t = clamp((s - len[seg - 1]) / (len[seg] - len[seg - 1] || 1), 0, 1), t2 = t * t, t3 = t2 * t;
      const k1 = (seg - 1) * 3, k2 = seg * 3, k0 = Math.max(0, k1 - 3), k3 = Math.min(last, k2 + 3);
      for (let a = 0; a < 3; a++) {
        ends[i * 3 + a] = 0.5 * (2 * w[k1 + a] + (w[k2 + a] - w[k0 + a]) * t + (2 * w[k0 + a] - 5 * w[k1 + a] + 4 * w[k2 + a] - w[k3 + a]) * t2 + (3 * w[k1 + a] - w[k0 + a] - 3 * w[k2 + a] + w[k3 + a]) * t3);
      }
    }
    // Plaka dudağı iki düğümün arasında kalabilir: her nokta kabuğun dışına itilir, sonra eğri yumuşatılır
    if (near) {
      const end = count * 3;
      for (let pass = 0; pass < 9; pass++) {
        hull.lift = rad * 1.15;
        for (let k = 3; k < end; k += 3) hull.push(ends, k);
        if (pass === 8) break;
        soft.set(ends);
        for (let k = 3; k < end; k++) ends[k] = 0.5 * soft[k] + 0.25 * (soft[k - 3] + soft[k + 3]);
      }
      hull.lift = 0;
      for (let k = 6; k < end - 3; k += 3) worst = Math.min(worst, hull.push(ends, k, false));
    }
    (near ? ropes : ropesFar).push(ends, count + 1, rad, n);

    // 4) Düğüm: halat kancanın halkasından geçip kendi üstüne sarılır
    const k = count * 3, x = ends[k] - ends[k - 6], y = ends[k + 1] - ends[k - 5], z = ends[k + 2] - ends[k - 4];
    const l = 1 / (Math.hypot(x, y, z) || 1);
    basis(x * l, y * l, z * l, n[0], n[1], n[2]);
    knots.push(ex, ey, ez, f, rad, rad);
  }

  const all = [ropes, ropesFar, hooks, knots];
  return {
    makeState,
    write,
    begin(dt) { clock += dt; for (const b of all) b.count = 0; },
    commit() { for (const b of all) b.commit(); },
    dispose() { for (const b of all) b.dispose(); },
    takeWorst() { const v = worst; worst = 9; return v; },
  };
}
