// Dev gövdelerin tek atımlık sesleri: çakılma, sarsıntı kuyruğu, kum sağanağı, zincir,
// çağrı, homurtu, ufuktaki adımlar ve kuru gök gürültüsü.
import { LOW, TAU, bar, contour, createSvf, finish, grain, ring } from './dsp.js';

// Rastgele anlarda kabaran, birbirine karışan öbekler
function lumps(rnd, count, from, to, width) {
  const list = Array.from({ length: count }, (_, i) => [from + ((to - from) * (i + 0.8 * rnd())) / count, width * (0.6 + 0.8 * rnd()), 0.45 + 0.55 * rnd()]);
  return (t) => {
    let sum = 0;
    for (const [at, w, amp] of list) {
      const x = (t - at) / w;
      if (x > -3 && x < 3) sum += amp * Math.exp(-x * x);
    }
    return sum;
  };
}

// Kısık, nefesli bir ses: perde vuruşları kayan üç boğaz süzgecinden geçer
function voice(d, rate, rnd, { pitch, open, env, breath = 0.12, rough = 0.4 }) {
  const f1 = createSvf(rate);
  const f2 = createSvf(rate);
  const f3 = createSvf(rate);
  let phase = 0;
  let jitter = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / rate;
    const n = rnd() * 2 - 1;
    jitter += (n - jitter) * 0.003;
    phase += (TAU * contour(pitch, t) * (1 + jitter * 0.5)) / rate;
    const pulse = (Math.exp(4.5 * (Math.cos(phase) - 1)) - 0.19) * (1 + rough * Math.cos(phase / 2));
    const x = pulse + n * breath;
    const o = contour(open, t);
    const y = f1.step(x, 96 + 70 * o, 0.4).band + 0.8 * f2.step(x, 235 + 210 * o, 0.32).band + 0.3 * o * f3.step(x, 610 + 160 * o, 0.3).band;
    d[i] = Math.tanh(y * 1.9) * contour(env, t);
  }
}

const CALLS = [
  { pitch: [[0, 35], [2, 47], [3.6, 45], [6.8, 28]], open: [[0, 0.1], [2.2, 0.9], [4, 0.5], [6.8, 0]], env: [[0, 0], [1.7, 0.9], [3.2, 1], [6.8, 0]] },
  { pitch: [[0, 40], [2.1, 40], [2.9, 70], [3.7, 66], [6.8, 34]], open: [[0, 0], [2.2, 0.3], [3, 1], [6.8, 0.1]], env: [[0, 0], [1.2, 0.7], [2.2, 0.5], [3.1, 1], [4.2, 0.8], [6.8, 0]] },
  { pitch: [[0, 30], [4.4, 52], [5.2, 50], [6.8, 41]], open: [[0, 0.6], [2.5, 0.1], [4.6, 0.8], [6.8, 0.2]], env: [[0, 0], [2, 0.55], [4.6, 1], [6.8, 0]] },
];

export const DEEP = {
  // Çakılma: dibe inen vuruş, onun duyulur üst sesleri, yarılan kum ve içeride çöken parçalar
  impact: {
    rate: LOW,
    seconds: 3.4,
    variants: 2,
    fill(d, rate, rnd) {
      const slab = createSvf(rate);
      const dirt = createSvf(rate);
      let phase = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        phase += (TAU * (29 + 58 * Math.exp(-t * 8))) / rate;
        const n = rnd() * 2 - 1;
        const sub = Math.tanh(2.6 * Math.sin(phase)) * Math.exp(-t * 1.35) + 0.42 * Math.sin(2 * phase) * Math.exp(-t * 2.4);
        const mass = slab.step(n, 95 + 170 * Math.exp(-t * 6), 0.7).band * 2.6 * Math.exp(-t * 2.3);
        const crack = dirt.step(n, 420 + 1700 * Math.exp(-t * 16), 1).low * 0.9 * Math.exp(-t * 13);
        d[i] = Math.tanh((sub * 0.85 + mass + crack) * (1 - Math.exp(-t * 150)) * 1.15);
      }
      for (let k = 0; k < 10; k++) {
        const f = 62 + rnd() * 95;
        const amp = 0.2 + 0.22 * rnd();
        ring(d, rate, 0.07 + rnd() ** 1.4 * 1.2, [[f, amp, 0.09], [f * 2.31, amp * 0.55, 0.05], [f * 3.94, amp * 0.25, 0.03]]);
      }
      return finish(d, rate, 0.95, 0.5);
    },
  },
  // Çakılmadan sonra yerin altında yuvarlanan uzun sarsıntı
  tail: {
    rate: LOW,
    seconds: 7.5,
    variants: 2,
    fill(d, rate, rnd) {
      const roll = lumps(rnd, 11, 0.3, 6.2, 0.42);
      const a = createSvf(rate);
      const b = createSvf(rate);
      const c = createSvf(rate);
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        const n = rnd() * 2 - 1;
        const env = (1 - Math.exp(-t * 3)) * Math.exp(-t * 0.46) * (0.4 + 0.75 * roll(t));
        const low = b.step(a.step(n, 62, 0.8).band, 62, 0.9).band * 7;
        const stones = c.step(n, 210, 0.8).band * 1.1 * Math.max(0, low);
        d[i] = Math.tanh((low + stones) * 1.4) * env;
      }
      return finish(d, rate, 0.85, 1.4);
    },
  },
  // Havaya kalkan kum geri yağar
  sandrain: {
    seconds: 5.5,
    variants: 2,
    fill(d, rate, rnd) {
      const gusts = lumps(rnd, 6, 0.4, 4.4, 0.4);
      let t = 0.08;
      while (t < 5) {
        const fall = Math.min(1, t / 0.9) ** 1.5 * Math.exp(-Math.max(0, t - 0.9) * 0.72);
        const dense = fall * (0.45 + 0.7 * gusts(t));
        grain(d, rate, t, (0.25 + 0.75 * rnd() ** 2) * (0.4 + 0.6 * fall), 0.0009 + rnd() * 0.0034, 0.1 + rnd() * 0.3, rnd);
        t += (0.3 + 1.4 * rnd()) / (60 + 1250 * dense);
      }
      const veil = createSvf(rate);
      for (let i = 0; i < d.length; i++) {
        const s = i / rate;
        const fall = Math.min(1, s / 0.7) ** 1.5 * Math.exp(-Math.max(0, s - 0.7) * 0.95);
        d[i] += veil.step(rnd() * 2 - 1, 1500 - 160 * s, 1).band * 0.3 * fall;
      }
      return finish(d, rate, 0.75, 0.8);
    },
  },
  // Sarsıntıyla savrulan iri zincirler
  rattle: {
    seconds: 2.6,
    variants: 3,
    fill(d, rate, rnd) {
      for (let t = 0.004; t < 2; ) {
        const amp = Math.exp(-t * 1.7) * (0.3 + 0.7 * rnd());
        ring(d, rate, t, bar(360 + rnd() * 520, amp, 0.035 + rnd() * 0.05, 0.9));
        t += (0.016 + 0.055 * t) * (0.4 + 1.3 * rnd());
      }
      return finish(d, rate, 0.7, 0.3);
    },
  },
  // Solucanın seyrek çağrısı
  call: {
    rate: LOW,
    seconds: 6.9,
    variants: CALLS.length,
    fill(d, rate, rnd, variant) {
      voice(d, rate, rnd, CALLS[variant]);
      return finish(d, rate, 0.9, 0.4);
    },
  },
  // İnat ederken göğüsten kopan homurtu
  heave: {
    rate: LOW,
    seconds: 2.1,
    variants: 3,
    fill(d, rate, rnd, variant) {
      const f = [56, 49, 62][variant];
      voice(d, rate, rnd, {
        pitch: [[0, f * 0.86], [0.35, f * 1.12], [2, f * 0.66]],
        open: [[0, 0.2], [0.4, 1], [2, 0]],
        env: [[0, 0], [0.22, 1], [0.9, 0.7], [2, 0]],
        breath: 0.2,
        rough: 0.65,
      });
      return finish(d, rate, 0.9, 0.2);
    },
  },
  // Fırtınanın ardında ağır ağır yürüyen bir şeyin tek adımı: basış, sonra ağırlığın oturması
  footfall: {
    rate: LOW,
    seconds: 4.4,
    variants: 2,
    fill(d, rate, rnd) {
      const earth = createSvf(rate);
      const settle = 0.44 + rnd() * 0.12;
      const step = (t) => (t < 0 ? 0 : (1 - Math.exp(-t * 20)) * Math.exp(-t * 1.6));
      let phase = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        phase += (TAU * (30 + 20 * Math.exp(-t * 4) + 9 * step(t - settle))) / rate;
        const env = step(t) + 0.6 * step(t - settle);
        const s = Math.sin(phase);
        const dust = earth.step(rnd() * 2 - 1, 120, 0.8).band * 1.7;
        d[i] = (Math.tanh(2.2 * s) + 0.5 * Math.sin(2 * phase) + 0.22 * Math.sin(3 * phase) + dust) * env;
      }
      return finish(d, rate, 0.9, 0.7);
    },
  },
  // Kuru gök gürültüsü: yırtılma, sonra uzaklaşan yuvarlanma
  thunder: {
    rate: LOW,
    seconds: 8.5,
    variants: 2,
    fill(d, rate, rnd) {
      const roll = lumps(rnd, 10, 0.9, 7, 0.5);
      const tears = Array.from({ length: 20 }, () => [rnd() ** 1.3 * 1.5, 0.35 + 0.65 * rnd()]);
      const a = createSvf(rate);
      const b = createSvf(rate);
      for (let i = 0; i < d.length; i++) {
        const t = i / rate;
        const n = rnd() * 2 - 1;
        let tear = 0;
        for (const [at, amp] of tears) if (t >= at && t < at + 0.25) tear += amp * Math.exp(-(t - at) * 26);
        const cut = 110 + 1500 * Math.exp(-t * 1.25);
        const env = 0.9 * tear + (1 - Math.exp(-t * 4)) * Math.exp(-t * 0.5) * (0.25 + roll(t));
        const low = b.step(a.step(n, cut, 1).low, cut, 1).low;
        d[i] = Math.tanh(low * 3.4 * env);
      }
      return finish(d, rate, 0.9, 1.6);
    },
  },
};
