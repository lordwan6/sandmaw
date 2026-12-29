// Tek atımlık sesler ve gürültü zeminleri: örnek örnek hesaplanır, hazır dosya yoktur.
// Metal ve kristal sesleri serbest çubuk titreşim oranlarıyla (1 : 2.756 : 5.404 : 8.933) kurulur.

import { TAU, bar, createRandom, finish, ring } from './dsp.js';
import { DEEP } from './deep.js';
import { THROAT } from './throat.js';

export { createRandom } from './dsp.js';
export { BEDS } from './beds.js';

const RATE = 44100;

export const RECIPES = {
  ...DEEP,
  ...THROAT,
  // Kırış ödülü: kısa kristal çınlaması
  crystal: {
    seconds: 0.75,
    fill(d, rate, rnd) {
      ring(d, rate, 0, bar(620, 0.8, 0.13));
      ring(d, rate, 0.004, [[623.5, 0.35, 0.16]]);
      for (let i = 0; i < rate * 0.05; i++) d[i] += (rnd() * 2 - 1) * 0.4 * Math.exp(-i / (rate * 0.008));
      return finish(d, rate, 0.8);
    },
  },
  // Dalış: kum başın üstüne kapanır, tizler söner, gövde aşağı kayar
  swallow: {
    seconds: 2.2,
    fill(d, rate, rnd) {
      let phase = 0;
      let l1 = 0;
      let l2 = 0;
      let slow = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        const close = 0.012 + 0.5 * Math.exp(-t * 3.4);
        l1 += (rnd() * 2 - 1 - l1) * close;
        l2 += (l1 - l2) * close;
        slow += (l2 - slow) * 0.004;
        const pour = (l2 - slow) * (1.1 + 2.2 * t) * (1 - Math.exp(-t * 11)) * Math.exp(-t * 1.5);
        phase += (TAU * (30 + 62 * Math.exp(-t * 2.6))) / rate;
        const sink = Math.sin(phase) * (1 - Math.exp(-t * 7)) * Math.exp(-t * 1.9) * 0.8;
        d[i] = Math.tanh((pour + sink) * 1.3);
      }
      return finish(d, rate, 0.85, 0.35);
    },
  },
  // Yüzeye çıkış: ağır patlama, ardından uzun uzun dökülen taneler
  burst: {
    seconds: 4.2,
    variants: 2,
    fill(d, rate, rnd) {
      let phase = 0;
      let lp = 0;
      let slow = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        phase += (TAU * (27 + 70 * Math.exp(-t * 9))) / rate;
        const boom = Math.sin(phase) * (1 - Math.exp(-t * 90)) * Math.exp(-t * 2.6);
        lp += (rnd() * 2 - 1 - lp) * (0.08 + 0.55 * Math.exp(-t * 1.5));
        slow += (lp - slow) * 0.02;
        const roar = (lp - slow) * (1 - Math.exp(-t * 26)) * (Math.exp(-t * 2.1) + 0.16 * Math.exp(-t * 0.7));
        d[i] = Math.tanh((boom * 1.1 + roar * 1.5) * 1.3);
      }
      // Taneler: önce sağanak, sonra tek tük
      let t = 0.18;
      while (t < 3.7) {
        const at = Math.floor(t * rate);
        const amp = 0.34 * Math.exp(-t * 0.62) * (0.3 + 0.7 * rnd());
        const decay = rate * (0.001 + rnd() * 0.004);
        const tone = 0.12 + rnd() * 0.34;
        let g = 0;
        for (let i = 0; i < decay * 6 && at + i < d.length; i++) {
          g += (rnd() * 2 - 1 - g) * tone;
          d[at + i] += g * amp * Math.min(1, i / 20) * Math.exp(-i / decay);
        }
        t += (0.0022 + 0.004 * t * t) * (0.3 + 1.4 * rnd());
      }
      return finish(d, rate, 0.92, 0.6);
    },
  },
  // Nefes azalınca gövdeden gelen boğuk çift vuruş
  pulse: {
    seconds: 0.62,
    fill(d, rate) {
      for (const [at, amp] of [[0, 1], [0.19, 0.66]]) {
        let phase = 0;
        for (let i = 0; i < rate * 0.4; i++) {
          const t = i / rate;
          const k = Math.floor(at * rate) + i;
          if (k >= d.length) break;
          phase += (TAU * (47 + 34 * Math.exp(-t * 26))) / rate;
          d[k] += amp * (Math.sin(phase) + 0.28 * Math.sin(phase * 2)) * (1 - Math.exp(-t * 160)) * Math.exp(-t * 13);
        }
      }
      return finish(d, rate, 0.8, 0.12);
    },
  },
  // Zincir gıcırtısı: takılıp kayan halkalar
  creak: {
    seconds: 0.62,
    variants: 4,
    fill(d, rate, rnd) {
      const f = 330 + rnd() * 170;
      const pulses = 9 + Math.floor(rnd() * 6);
      let t = 0.004;
      for (let i = 0; i < pulses; i++) {
        const u = i / (pulses - 1);
        const bend = 1 + 0.16 * u + (rnd() - 0.5) * 0.03;
        const amp = (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, u * 1.1 + 0.08))) * (0.6 + 0.4 * rnd());
        ring(d, rate, t, [
          [f * bend, amp, 0.02],
          [f * 2.31 * bend, amp * 0.7, 0.014],
          [f * 4.07 * bend, amp * 0.4, 0.009],
          [f * 6.9 * bend, amp * 0.18, 0.006],
        ]);
        t += (0.034 - 0.02 * u) * (0.75 + 0.5 * rnd());
      }
      return finish(d, rate, 0.75);
    },
  },
  // İki halkanın birbirine vurması
  clink: {
    seconds: 0.4,
    variants: 3,
    fill(d, rate, rnd) {
      ring(d, rate, 0, bar(1180 + rnd() * 420, 0.6, 0.05));
      ring(d, rate, 0.018 + rnd() * 0.03, bar(1650 + rnd() * 500, 0.4, 0.035));
      return finish(d, rate, 0.6);
    },
  },
  // Yere çakılış gövdesi
  thump: {
    seconds: 1.1,
    fill(d, rate, rnd) {
      let phase = 0;
      let low = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        phase += (TAU * (36 + 78 * Math.exp(-t * 15))) / rate;
        low += (rnd() * 2 - 1 - low) * 0.09;
        const body = Math.sin(phase) * Math.exp(-t * 5.5);
        const dirt = low * 2.4 * Math.exp(-t * 16);
        d[i] = Math.tanh((body + dirt) * 1.8);
      }
      return finish(d, rate, 0.92, 0.08);
    },
  },
  // Havaya kalkıp dökülen kum
  spray: {
    seconds: 1.7,
    variants: 2,
    fill(d, rate, rnd) {
      let lp = 0;
      let slow = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        const white = rnd() * 2 - 1;
        lp += (white - lp) * (0.18 + 0.5 * Math.exp(-t * 2.2));
        slow += (lp - slow) * 0.05;
        const grain = rnd() < 0.0035 ? (rnd() * 2 - 1) * 2 : 0;
        const env = (1 - Math.exp(-t * 34)) * Math.exp(-t * 2.9);
        d[i] = (lp - slow + grain) * env;
      }
      return finish(d, rate, 0.7, 0.2);
    },
  },
  // Dağılan zırh: seyrekleşen plaka vuruşları, dip gümbürtüsü, akan kum
  collapse: {
    seconds: 3.8,
    fill(d, rate, rnd) {
      let phase = 0;
      let lp = 0;
      let slow = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        phase += (TAU * (31 + 34 * Math.exp(-t * 3))) / rate;
        const boom = Math.tanh(Math.sin(phase) * 1.6) * (1 - Math.exp(-t * 50)) * Math.exp(-t * 1.7);
        const white = rnd() * 2 - 1;
        lp += (white - lp) * (0.05 + 0.3 * Math.exp(-t * 1.1));
        slow += (lp - slow) * 0.012;
        const pour = (lp - slow) * 0.9 * (1 - Math.exp(-t * 3)) * Math.exp(-t * 0.95);
        d[i] = boom * 0.8 + pour;
      }
      let t = 0.01;
      for (let n = 0; n < 20 && t < 3; n++) {
        const amp = 0.55 * Math.exp(-t * 0.75) * (0.5 + 0.5 * rnd());
        ring(d, rate, t, bar(130 + rnd() * 330, amp, 0.045 + rnd() * 0.05, 0.9));
        t += 0.035 + rnd() * 0.09 * (1 + n * 0.22);
      }
      return finish(d, rate, 0.9, 0.5);
    },
  },
};

export const rateOf = (recipe) => recipe.rate || RATE;

export function renderRecipe(name, variant) {
  const recipe = RECIPES[name];
  const rate = rateOf(recipe);
  const data = new Float32Array(Math.round(rate * recipe.seconds));
  recipe.fill(data, rate, createRandom(101 + variant * 37 + name.length * 7), variant);
  return data;
}

// Açık çölde uzak kaya yüzlerinden dönen yumuşak yankı. ConvolverNode içini ana iş
// parçacığında açar (saniyelik yanıt ~14 ms sürer); bu yüzden yanıt art arda çalan
// kısa parçalara bölünür ve her parça ayrı bir anda takılır.
export const ECHO = { parts: 4, partSeconds: 0.375, ears: 2 };

export function renderEcho(rate, ear) {
  const rnd = createRandom(ear ? 733 : 311);
  const size = Math.round(rate * ECHO.partSeconds);
  const d = new Float32Array(size * ECHO.parts);
  let lp = 0;
  let power = 0;
  for (let i = 0; i < d.length; i++) {
    const u = i / d.length;
    lp += (rnd() * 2 - 1 - lp) * (0.32 - 0.18 * u);
    d[i] = lp * (1 - Math.exp(-u * 22)) * Math.exp(-u * 2.9) * (1 - u);
    power += d[i] * d[i];
  }
  // ConvolverNode'un kendi denkleştirmesiyle aynı düzey (parçalar ayrı ayrı denkleştirilemez)
  const gain = (0.00125 * (44100 / rate)) / Math.sqrt(power / d.length);
  for (let i = 0; i < d.length; i++) d[i] *= gain;
  return Array.from({ length: ECHO.parts }, (_, k) => d.slice(k * size, (k + 1) * size));
}
