// Hayvanın boğazı: kum yutma lokmaları, çığlığa kırılan böğürme ve böğürmeyle titreşen kum.
import { LOW, TAU, contour, createSvf, finish, grain } from './dsp.js';

// Her böğürmenin kendi eğrisi: kabaran inilti, kırılma anı, dalgalanan çığlık
const ROARS = [
  { crack: 1.02, low: [[0, 31], [0.9, 47], [1.5, 58], [3.7, 29]], high: [[0.7, 150], [1.12, 318], [1.7, 272], [2.2, 341], [3.6, 128]] },
  { crack: 0.84, low: [[0, 36], [0.8, 44], [1.9, 62], [3.7, 27]], high: [[0.5, 190], [0.95, 262], [1.9, 366], [2.5, 246], [3.6, 141]] },
  { crack: 1.22, low: [[0, 28], [1.1, 54], [2.2, 49], [3.7, 31]], high: [[0.9, 120], [1.34, 352], [1.65, 296], [2.4, 312], [3.6, 104]] },
];
// Çığlığın üst sesleri bilerek tam katlarda değildir: metalle et arası, tekinsiz bir renk
const PARTIALS = [[1, 1], [1.483, 0.72], [2.117, 0.62], [2.791, 0.5], [3.862, 0.36], [5.23, 0.2]];

export const THROAT = {
  // Bir lokma kum: içeri çekilen boğuk akış, kapanan boğazın vuruşu, geriye kayan taneler
  gulp: {
    rate: LOW,
    seconds: 0.95,
    variants: 5,
    fill(d, rate, rnd) {
      const shut = 0.24 + rnd() * 0.08;
      const root = 50 + rnd() * 12;
      const a = createSvf(rate);
      const b = createSvf(rate);
      let phase = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        const past = t - shut;
        const pull = past < 0 ? (t / shut) ** 1.8 : Math.exp(-past * 13);
        const cut = 190 + 330 * Math.min(1, t / shut) - (past > 0 ? 300 * (1 - Math.exp(-past * 12)) : 0);
        const speck = rnd() < 0.05 ? 3 : 0.7;
        const rush = b.step(a.step((rnd() * 2 - 1) * speck, cut, 0.9).band, 620, 1.2).low * pull;
        let throat = 0;
        if (past > 0) {
          phase += (TAU * (root + 48 * Math.exp(-past * 17))) / rate;
          throat = (Math.sin(phase) + 0.3 * Math.sin(phase * 2.03)) * (1 - Math.exp(-past * 70)) * Math.exp(-past * 9);
        }
        d[i] = Math.tanh(rush * 1.5 + throat * 0.62);
      }
      return finish(d, rate, 0.8, 0.2);
    },
  },

  roar: {
    rate: LOW,
    seconds: 3.8,
    variants: ROARS.length,
    fill(d, rate, rnd, variant) {
      const { crack, low, high } = ROARS[variant];
      const f1 = createSvf(rate);
      const f2 = createSvf(rate);
      const mouthA = createSvf(rate);
      const mouthB = createSvf(rate);
      const air = createSvf(rate);
      const smooth = createSvf(rate);
      const phases = PARTIALS.map(() => rnd() * TAU);
      const drift = PARTIALS.map(() => 0);
      let sub = 0;
      let rattle = 0;
      let slow = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        const n = rnd() * 2 - 1;
        slow += (n - slow) * 0.0025;
        const f = contour(low, t) * (1 + slow * 0.6);
        sub += (TAU * f) / rate;
        const body = contour([[0, 0], [0.7, 0.7], [crack + 0.25, 1], [2.4, 0.85], [3.75, 0]], t);
        // İnilti: dip dalga ve kaba perde vuruşları
        const pulse = (Math.exp(4.2 * (Math.cos(sub) - 1)) - 0.2) * (1 + 0.5 * Math.cos(sub / 2));
        const chest = f1.step(pulse + n * 0.1, 105 + 90 * body, 0.42).band + 0.8 * f2.step(pulse, 270 + 190 * body, 0.32).band;
        const groan = (0.6 * Math.sin(sub) + 2.7 * chest) * body;
        // Çığlık: birbirine oturmayan sesler, düzensiz çırpınan boğaz ve yırtılan hava
        const open = contour([[crack - 0.12, 0], [crack + 0.1, 1], [2.3, 0.86], [2.9, 0.5], [3.6, 0]], t);
        let scream = 0;
        if (open > 0) {
          const waver = 1 + 0.035 * Math.sin(TAU * 5.3 * t + 2 * Math.sin(TAU * 0.9 * t)) + slow * 0.9;
          const pitch = contour(high, t) * waver;
          for (let k = 0; k < PARTIALS.length; k++) {
            drift[k] += ((rnd() * 2 - 1) - drift[k]) * 0.004;
            phases[k] += (TAU * pitch * PARTIALS[k][0] * (1 + drift[k] * 0.35)) / rate;
            scream += PARTIALS[k][1] * Math.sin(phases[k] + 0.9 * Math.sin(sub));
          }
          rattle += (TAU * (41 + 19 * Math.sin(TAU * 0.7 * t) + 160 * slow)) / rate;
          const flutter = 0.58 + 0.42 * Math.sin(rattle + 1.3 * Math.sin(rattle * 0.53));
          const torn = air.step(n, 1500 + 700 * open, 0.55).band * 1.5;
          const raw = Math.tanh((scream * 0.95 + torn) * flutter * 1.7);
          const wide = 0.8 + 0.2 * Math.sin(TAU * 1.7 * t);
          scream = (0.35 * raw + 0.9 * mouthA.step(raw, 720 * wide + 260 * open, 0.4).band + 0.85 * mouthB.step(raw, 1750 * wide, 0.36).band) * open;
        }
        d[i] = smooth.step(Math.tanh(groan * 0.85 + scream * 0.95), 3000, 1.2).low;
      }
      return finish(d, rate, 0.92, 0.35);
    },
  },

  // Böğürme sürerken yüzeyde zıplayan kum
  shiver: {
    seconds: 4,
    fill(d, rate, rnd) {
      let t = 0.05;
      while (t < 3.8) {
        const swell = Math.min(1, t / 0.9) * Math.exp(-Math.max(0, t - 2.2) * 1.5);
        const hop = 0.35 + 0.65 * Math.max(0, Math.sin(TAU * (23 - 2 * t) * t)) ** 2;
        grain(d, rate, t, (0.2 + 0.8 * rnd() ** 2) * swell * hop, 0.0008 + rnd() * 0.0022, 0.12 + rnd() * 0.26, rnd);
        t += (0.3 + 1.4 * rnd()) / (90 + 900 * swell);
      }
      return finish(d, rate, 0.7, 0.4);
    },
  },
};
