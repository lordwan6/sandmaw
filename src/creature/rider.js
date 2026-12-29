// Çapacı: botlarını iki plakanın arasındaki çatlağa sıkıştırıp zincirlere asılan sürücü. Hareket rider-motion.js'te,
// iskelet rider-rig.js'te, malzeme rider-material.js'tedir. Yakın gövde ve uzak kopya birer çizim çağrısıdır.
import * as THREE from 'three';
import { shared } from './materials.js';
import { createChains } from './chain.js';
import { BONES, skinLocal, skinWorld } from './rider-rig.js';
import { FOOT, makeMotion, solve, pose } from './rider-motion.js';
import { riderSkinMaterial, splitRider, SUN_DIR } from './rider-material.js';

export { FOOT };
export const probe = { on: false, all: [], ms: 0, cloth: 0 }; // sınama: seçilen sürücünün duruş sayıları
if (import.meta.env?.DEV) globalThis.__kkRider = probe;

const TAILS = 1; // başörtüsünün düğümden çıkan tek kısa ucu
const NODES = 9;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export function createRiders({ scene, models, max }) {
  const width = BONES.length * 3;
  const data = new Float32Array(width * max * 4);
  const boneTex = new THREE.DataTexture(data, width, max, THREE.RGBAFormat, THREE.FloatType);
  const mats = riderSkinMaterial(boneTex, models.textures.rider);
  // 0 yakın, 1 uzak. iInfo: sıra, kum örtüsü, renk payı, açıklık payı
  const sets = splitRider(models.rider, models.bones).map((geo) => {
    const info = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iInfo', info);
    geo.instanceCount = 0;
    const mesh = new THREE.Mesh(geo, mats.material);
    mesh.customDepthMaterial = mats.depth;
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return { geo, info, mesh, n: 0 };
  });

  const chain = createChains({ scene, max });

  // Atkı ucu: bütün sürücüler için tek dinamik geometri
  const vTotal = max * TAILS * NODES * 3;
  const sPos = new THREE.BufferAttribute(new Float32Array(vTotal * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const sNor = new THREE.BufferAttribute(new Float32Array(vTotal * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const sCol = new THREE.BufferAttribute(new Float32Array(vTotal * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
  const sIdx = [];
  for (let t = 0; t < max * TAILS; t++) {
    for (let i = 0; i < NODES - 1; i++) {
      const a = (t * NODES + i) * 3;
      for (let e = 0; e < 2; e++) sIdx.push(a + e, a + e + 1, a + e + 3, a + e + 1, a + e + 4, a + e + 3);
    }
  }
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('position', sPos);
  sGeo.setAttribute('normal', sNor);
  sGeo.setAttribute('color', sCol);
  sGeo.setIndex(sIdx);
  const scarf = new THREE.Mesh(sGeo, new THREE.MeshStandardMaterial({ color: 0xd08218, roughness: 0.94, side: THREE.DoubleSide, vertexColors: true }));
  scarf.material.onBeforeCompile = (m) => { // ince kumaş arkadan gelen güneşi geçirir
    m.fragmentShader = m.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * (0.10 + 0.95 * max(0.0, -dot(normal, (viewMatrix * vec4(${SUN_DIR}, 0.0)).xyz)));`);
  };
  scarf.material.customProgramCacheKey = () => 'kk-rider-scarf';
  // Köşe rengi kumaş rengiyle çarpılır; tam örtüde sonuç kum rengi olur
  const tint = [0, 1, 2].map((i) => shared.uSand.value.toArray()[i] / scarf.material.color.toArray()[i] * 0.62 - 1);
  scarf.frustumCulled = false;
  scarf.castShadow = scarf.receiveShadow = true;
  scene.add(scarf);

  let count = 0;
  let clock = 0;
  let S = 1, ox = 0, oy = 0, oz = 0;
  const A = new Float32Array(9); // taban eksenleri: ileri, yukarı, sağ
  const handW = new Float32Array(6), root = new Float32Array(6);
  const seat = { o: new Float32Array(3), f: new Float32Array(9) };
  const Q = new Float32Array(9); // kabuk yüzeyinin eksenleri, sürücünün çerçevesinde
  const giants = { n: 0, p: new Float32Array(max * 2) }, next = new Float32Array(max * 2); // geçen karedeki sürücü yerleri
  const toWorld = (p, i, out, o) => {
    for (let r = 0; r < 3; r++) out[o + r] = (A[r] * p[i] + A[3 + r] * p[i + 1] + A[6 + r] * p[i + 2]) * S + (r === 0 ? ox : r === 1 ? oy : oz);
  };

  function makeState() {
    const motion = makeMotion();
    // index.js yeniden doğuşta ready, lastY, knee, kneeV, lean, press alanlarını sıfırlar
    return {
      motion, skin: new Float32Array(BONES.length * 12), ends: new Float32Array(12), wait: 0, held: 0, // uzakta duruş seyrek çözülür
      p: new Float32Array(TAILS * NODES * 3), q: new Float32Array(TAILS * NODES * 3), root: new Float32Array(6), ready: false,
      chains: [chain.makeState(), chain.makeState()], knee: 0, kneeV: 0,
      get lastY() { return motion.lastY; }, set lastY(v) { motion.lastY = v; },
      get lean() { return motion.lean; }, set lean(v) { motion.lean = v; motion.cruise = 0; },
      get press() { return motion.press; }, set press(v) { motion.press = v; },
    };
  }

  // frame: gövde dengesi (9 sayı), deck: kabuğun gerçek çerçevesi (9 sayı); grips: sol ve sağ çapanın tuttuğu kenar
  // o: { turn, airborne, near, chains, speed, crouch, dust, strain, buck, slam, chainSize, hull }
  function write(st, dt, frame, deck, x, y, z, scale, o, grips) {
    if (count >= max) return;
    const t0 = probe.on ? performance.now() : 0;
    const slot = count++, M = st.motion;
    next[slot * 2] = x; next[slot * 2 + 1] = z;
    const set = sets[o.near ? 0 : 1], k = set.n++ * 4, info = set.info.array;
    info[k] = slot; info[k + 1] = o.dust; info[k + 2] = M.hue; info[k + 3] = M.val;
    A.set(frame); S = scale * M.height; ox = x; oy = y; oz = z;
    for (let a = 0; a < 3; a++) for (let c = 0; c < 3; c++) Q[a * 3 + c] = deck[a * 3] * A[c * 3] + deck[a * 3 + 1] * A[c * 3 + 1] + deck[a * 3 + 2] * A[c * 3 + 2];

    st.held += dt;
    if (o.near || st.wait-- <= 0 || Number.isNaN(M.lastY)) {
      solve(M, st.held, A, Q, x, y, z, o, giants);
      st.held = 0; st.wait = 2;
      skinLocal(st.skin, pose.p, pose.m);
      st.ends.set(pose.chain); st.ends.set(pose.knot, 6); st.ends.set(pose.neck, 9);
    }
    skinWorld(data, slot * width * 4, st.skin, A, S, ox, oy, oz);
    toWorld(st.ends, 0, handW, 0); toWorld(st.ends, 3, handW, 3);
    toWorld(st.ends, 6, root, 0); toWorld(st.ends, 9, root, 3);
    const t1 = probe.on ? performance.now() : 0;
    if (probe.on) probe.all[slot] = { x, y, z, near: o.near, F: Array.from(A), S, M, P: Array.from(pose.p), hand: Array.from(pose.hand), gap: pose.gap };

    // Çapalar ve zincirler: dönüşün tersindeki zincir gerilir
    if (o.chains) {
      seat.o[0] = x; seat.o[1] = y; seat.o[2] = z; seat.f.set(A);
      for (let i = 0; i < 2; i++) {
        const s = i ? 1 : -1;
        const ten = clamp(0.58 - 0.64 * M.lean * s + 0.30 * M.strain - 0.35 * M.buck * s - 0.35 * M.press + 0.18 * M.boost, 0, 1);
        chain.write(st.chains[i], dt, s, handW, i * 3, grips[i], o.hull, seat, o.chainSize, ten, o.near);
      }
    } else st.chains[0].ready = st.chains[1].ready = false;
    const t2 = probe.on ? performance.now() : 0;
    writeScarf(st, slot, dt, o.near, o.speed, o.dust, M.boost);
    if (probe.on) { probe.ms += t1 - t0; probe.cloth += performance.now() - t2; }
  }

  function writeScarf(st, slot, dt, near, speed, dust, boost) {
    const p = st.p, q = st.q;
    const seg = 0.060 * S;
    const jump = Math.hypot(root[0] - st.root[0], root[1] - st.root[1], root[2] - st.root[2]);
    const reset = !st.ready || jump > 12 || !near;
    if (reset) {
      for (let t = 0; t < TAILS; t++) {
        for (let i = 0; i < NODES; i++) {
          const o = (t * NODES + i) * 3;
          const w = Math.sin(clock * 8 - i * 0.75 + t * 1.4 + slot) * 0.05 * i * S * 0.5;
          const back = i * seg * 0.97;
          for (let r = 0; r < 3; r++) p[o + r] = q[o + r] = root[t * 3 + r] - A[r] * back + A[6 + r] * w;
          p[o + 1] = q[o + 1] = p[o + 1] - back * 0.16 + w * 0.6;
        }
      }
      st.ready = near;
    } else if (dt > 0) {
      const steps = Math.max(1, Math.min(3, Math.ceil(dt * 60 - 0.2)));
      const h = Math.min(dt, 0.05) / steps;
      const keep = Math.exp(-5.5 * h);
      for (let k = 1; k <= steps; k++) {
        const a = k / steps;
        for (let t = 0; t < TAILS; t++) {
          const o0 = t * NODES * 3;
          for (let r = 0; r < 3; r++) {
            const n0 = st.root[t * 3 + r];
            p[o0 + r] = q[o0 + r] = n0 + (root[t * 3 + r] - n0) * a;
          }
          for (let i = 1; i < NODES; i++) {
            const o = o0 + i * 3;
            const g = clock * (8.5 + 4 * boost) - i * 0.85 + t * 1.7 + st.motion.seed;
            const gust = (Math.sin(g) + 0.6 * Math.sin(g * 1.93 + 1.1)) * (6 + speed * 1.7) * (1 + 0.35 * boost);
            for (let r = 0; r < 3; r++) {
              const v = (p[o + r] - q[o + r]) * keep;
              q[o + r] = p[o + r];
              const acc = A[6 + r] * (gust + 26) + (r === 1 ? 2 + (-2) + gust * 0.45 : 0);
              p[o + r] += v + acc * h * h;
            }
          }
          for (let it = 0; it < 4; it++) {
            for (let i = 1; i < NODES; i++) {
              const o = o0 + i * 3;
              const dx = p[o] - p[o - 3], dy = p[o + 1] - p[o - 2], dz = p[o + 2] - p[o - 1];
              const d = Math.hypot(dx, dy, dz) || 1e-5;
              const e = (d - seg) / d;
              const w1 = i === 1 ? 1 : 0.62, w0 = i === 1 ? 0 : 0.38;
              p[o] -= dx * e * w1; p[o + 1] -= dy * e * w1; p[o + 2] -= dz * e * w1;
              p[o - 3] += dx * e * w0; p[o - 2] += dy * e * w0; p[o - 1] += dz * e * w0;
            }
          }
        }
      }
    }
    st.root.set(root);

    const P = sPos.array, N = sNor.array, C = sCol.array;
    for (let t = 0; t < TAILS; t++) {
      for (let i = 0; i < NODES; i++) {
        const o = (t * NODES + i) * 3;
        const a = i ? o - 3 : o, b = i < NODES - 1 ? o + 3 : o;
        let tx = p[b] - p[a], ty = p[b + 1] - p[a + 1], tz = p[b + 2] - p[a + 2];
        const tl = 1 / (Math.hypot(tx, ty, tz) || 1); tx *= tl; ty *= tl; tz *= tl;
        const tw = 0.9 * Math.sin(clock * 3.1 + i * 0.42 + t * 2.2);
        const ux = A[6] * Math.cos(tw) + A[3] * Math.sin(tw), uy = A[7] * Math.cos(tw) + A[4] * Math.sin(tw), uz = A[8] * Math.cos(tw) + A[5] * Math.sin(tw);
        const d = ux * tx + uy * ty + uz * tz;
        let wx = ux - tx * d, wy = uy - ty * d, wz = uz - tz * d;
        const wl = 1 / (Math.hypot(wx, wy, wz) || 1); wx *= wl; wy *= wl; wz *= wl;
        const hw = S * (0.022 + 0.042 * Math.min(1, i / 4)) * (i === NODES - 1 ? 0.8 : 1) * 0.9;
        const v = ((slot * TAILS + t) * NODES + i) * 9;
        const nx = wy * tz - wz * ty, ny = wz * tx - wx * tz, nz = wx * ty - wy * tx;
        // Kum atkıdan topak topak dökülür: her düğümün eşiği farklı
        const h = Math.sin(i * 7.7 + t * 3.1 + slot) * 0.5 + 0.5;
        const cover = clamp((dust - 0.18 - 0.42 * h) / 0.16, 0, 1) * 0.9;
        // Uç saçaklı ve soluk; kumaş enine bombeli
        const worn = 0.86 + 0.22 * Math.sin(i * 2.3 + t + st.motion.seed) + 0.25 * (i / (NODES - 1)) ** 3, curl = hw * 0.55 * Math.sin(clock * 5 - i * 0.9 + t * 2);
        for (let e = 0; e < 3; e++) {
          const k = v + e * 3, m = (e - 1) * hw, c = e === 1 ? curl : 0, tilt = (e - 1) * -0.9 * curl / hw;
          P[k] = p[o] + wx * m + nx * c; P[k + 1] = p[o + 1] + wy * m + ny * c; P[k + 2] = p[o + 2] + wz * m + nz * c;
          N[k] = nx - wx * tilt; N[k + 1] = ny - wy * tilt; N[k + 2] = nz - wz * tilt;
          for (let c = 0; c < 3; c++) C[k + c] = worn * (e === 1 ? 1 : 0.8) * (1 - cover) + (1 + tint[c]) * cover;
        }
      }
    }
  }

  return {
    makeState,
    write,
    chain,
    begin(dt) {
      clock += dt;
      giants.n = count; giants.p.set(next);
      if (probe.on) probe.all.length = 0;
      count = 0; sets[0].n = sets[1].n = 0;
      chain.begin(dt);
    },
    commit() {
      for (const s of sets) { s.geo.instanceCount = s.n; s.mesh.visible = s.n > 0; s.info.needsUpdate = true; }
      scarf.visible = count > 0;
      sGeo.setDrawRange(0, count * TAILS * (NODES - 1) * 12);
      boneTex.needsUpdate = sPos.needsUpdate = sNor.needsUpdate = sCol.needsUpdate = true;
      chain.commit();
    },
    dispose() {
      for (const s of sets) { scene.remove(s.mesh); s.geo.dispose(); }
      scene.remove(scarf);
      sGeo.dispose(); boneTex.dispose();
      mats.material.dispose(); mats.depth.dispose(); scarf.material.dispose();
      chain.dispose();
    },
  };
}
