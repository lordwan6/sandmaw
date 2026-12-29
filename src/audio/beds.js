// Süren seslerin döngüleri. Çalma hızı yarıçapla düşer: iri gövdede hem pesleşir hem ağırlaşır.
// Hepsi çevrimsel hesaplanır; döngünün başı ile sonu birbirine oturur.
import { LOW, TAU, createRandom, createSvf, grain, level, ring } from './dsp.js';

const wave = (u, turns, shift) => Math.sin(TAU * (turns * u + shift)); // `turns` tam sayıdır

function noise(seed, n) {
  const rnd = createRandom(seed);
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = rnd() * 2 - 1;
  return d;
}

// Süzgeçler aynı girdinin üstünde iki tur döner; ikinci turda durum oturur
function cycle(n, step) {
  const d = new Float32Array(n);
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) d[i] = step(i, i / n);
  return d;
}

function toUnitPower(d) {
  let power = 0;
  for (const v of d) power += v * v;
  const gain = 1 / Math.sqrt(power / d.length + 1e-12);
  for (let i = 0; i < d.length; i++) d[i] *= gain;
  return d;
}

export const BEDS = {
  white: { rate: 44100, make: (rate) => noise(9173, Math.round(rate * 3.1)) },

  brown: {
    rate: 44100,
    make(rate) {
      const white = noise(4211, Math.round(rate * 6.3));
      let y = 0;
      return level(cycle(white.length, (i) => (y = y * 0.995 + white[i] * 0.05)), 0.9);
    },
  },

  // Gövdenin ağırlığı: 45 Hz çevresinde dar bir gürültü. Katlanınca 90-300 Hz arasında
  // ona bağlı üst sesler doğar; küçük hoparlör dibi veremese de ağırlık duyulur.
  mass: {
    rate: LOW,
    make(rate) {
      const n = Math.round(rate * 11);
      const white = noise(4417, n);
      const air = noise(881, n);
      const a = createSvf(rate);
      const b = createSvf(rate);
      const core = toUnitPower(cycle(n, (i, u) => b.step(a.step(white[i], 45 + 6 * wave(u, 3, 0.1), 0.5).band, 45 + 6 * wave(u, 5, 0.6), 0.5).band));
      const throat = createSvf(rate);
      const soft = createSvf(rate);
      return level(cycle(n, (i, u) => {
        const x = core[i] * (0.72 + 0.2 * wave(u, 4, 0.2) + 0.14 * wave(u, 7, 0.7));
        const rough = throat.step(air[i], 170 + 40 * wave(u, 2, 0.4), 0.9).band * 3.2 * Math.max(0, x);
        return soft.step(0.85 * Math.tanh(1.5 * x) + 0.34 * x * Math.abs(x) + 0.3 * x * x + rough, 430, 1.2).low;
      }), 0.9);
    },
  },

  // Üst üste binen kabuk plakaları: ağır ağır kayar, takılır, yeniden kayar
  grind: {
    rate: LOW,
    make(rate) {
      const seconds = 13;
      const n = Math.round(rate * seconds);
      const rnd = createRandom(2087);
      const d = new Float32Array(n);
      const slide = new Float32Array(n);
      let t = 0;
      while (t < seconds - 0.8) {
        const length = 0.8 + rnd() * 1.5;
        const f = 74 + rnd() * 78;
        const force = 0.45 + 0.55 * rnd();
        for (let at = 0; at < length; ) {
          const u = at / length;
          const press = force * Math.sin(Math.PI * u) ** 0.7;
          const amp = press * (0.35 + 0.65 * rnd());
          const bend = 1 + 0.14 * u + (rnd() - 0.5) * 0.05;
          ring(d, rate, t + at, [[f * bend, amp, 0.055], [f * 2.31 * bend, amp * 0.75, 0.036], [f * 3.94 * bend, amp * 0.5, 0.022], [f * 6.3 * bend, amp * 0.3, 0.012]], true);
          at += (0.022 + 0.05 * u) * (0.6 + 0.9 * rnd());
        }
        const from = Math.floor(t * rate);
        const span = Math.floor(length * rate);
        for (let i = 0; i < span; i++) slide[(from + i) % n] += force * Math.sin((Math.PI * i) / span) ** 2;
        t += length * (0.55 + 0.7 * rnd());
      }
      const white = noise(619, n);
      const stone = createSvf(rate);
      const scrape = cycle(n, (i, u) => stone.step(white[i], 430 + 150 * wave(u, 4, 0.3), 0.8).band * (0.12 + slide[i]));
      for (let i = 0; i < n; i++) d[i] += scrape[i] * 1.5;
      return level(d, 0.9);
    },
  },

  // Yanlardan dökülen kum: kesik kesik akan tane perdeleri
  pour: {
    rate: 44100,
    make(rate) {
      const seconds = 6;
      const n = Math.round(rate * seconds);
      const rnd = createRandom(5501);
      const d = new Float32Array(n);
      const flow = (u) => 0.5 + 0.3 * wave(u, 2, 0.15) + 0.2 * wave(u, 5, 0.55);
      for (let g = 0; g < 5200; g++) {
        const u = rnd();
        if (rnd() > flow(u)) continue;
        grain(d, rate, u * seconds, 0.25 + 0.75 * rnd() ** 2, 0.0008 + rnd() * 0.0028, 0.14 + rnd() * 0.32, rnd, true);
      }
      const white = noise(3331, n);
      const veil = createSvf(rate);
      const soft = cycle(n, (i, u) => veil.step(white[i], 1900 + 600 * wave(u, 3, 0.8), 1.1).band * flow(u));
      for (let i = 0; i < n; i++) d[i] += soft[i] * 0.34;
      return level(d, 0.8);
    },
  },

  // Zorlanan hayvanın göğsünden gelen inilti
  groan: {
    rate: LOW,
    make(rate) {
      const seconds = 9;
      const n = Math.round(rate * seconds);
      const cycles = 54 * seconds; // çift sayı: yarım perde de döngüye oturur
      const white = noise(7703, n);
      const f1 = createSvf(rate);
      const f2 = createSvf(rate);
      const f3 = createSvf(rate);
      let drift = 0;
      return level(cycle(n, (i, u) => {
        drift += (white[i] - drift) * 0.002;
        const phase = TAU * (cycles * u + 1.1 * wave(u, 3, 0) + 0.5 * wave(u, 7, 0.3) + drift * 2);
        const pulse = (Math.exp(5 * (Math.cos(phase) - 1)) - 0.18) * (1 + 0.42 * Math.cos(phase / 2));
        const x = pulse + white[i] * 0.09;
        const body = f1.step(x, 128 + 26 * wave(u, 2, 0.2), 0.45).band + 0.75 * f2.step(x, 300 + 90 * wave(u, 3, 0.7), 0.35).band + 0.3 * f3.step(x, 640 + 130 * wave(u, 4, 0.1), 0.3).band;
        return Math.tanh(body * 2.2) * (0.74 + 0.16 * wave(u, 4, 0.5) + 0.1 * wave(u, 71, 0));
      }), 0.9);
    },
  },

  // Ağza dolan kumun boğuk akışı: tek tek seçilmeyen, içeri çekilen iri öbekler
  suck: {
    rate: LOW,
    make(rate) {
      const seconds = 5;
      const n = Math.round(rate * seconds);
      const rnd = createRandom(6421);
      const d = new Float32Array(n);
      for (let g = 0; g < 1500; g++) grain(d, rate, rnd() * seconds, 0.3 + 0.7 * rnd() ** 2, 0.004 + rnd() * 0.012, 0.03 + rnd() * 0.07, rnd, true);
      const white = noise(2713, n);
      const a = createSvf(rate);
      const b = createSvf(rate);
      return level(cycle(n, (i, u) => b.step(d[i] + a.step(white[i], 260 + 70 * wave(u, 4, 0.2), 0.8).band * 0.5, 520, 1.2).low * (0.8 + 0.2 * wave(u, 9, 0.4))), 0.85);
    },
  },

  // Zorlanan dev ciğerler: uzun, boğuk soluk alış; daha ağır, hırıltılı veriş
  breath: {
    rate: LOW,
    make(rate) {
      const cycles = 4;
      const n = Math.round(rate * 7.2);
      const white = noise(3907, n);
      const a = createSvf(rate);
      const b = createSvf(rate);
      const c = createSvf(rate);
      return level(cycle(n, (i, u) => {
        const p = (u * cycles) % 1;
        const inhale = p < 0.4 ? Math.sin((Math.PI * p) / 0.4) ** 2 : 0;
        const exhale = p > 0.46 ? Math.sin(Math.PI * ((p - 0.46) / 0.54) ** 0.6) ** 2 : 0;
        const x = white[i];
        const rasp = 0.72 + 0.28 * wave(u, 211, 0.3);
        return a.step(x, 520 + 260 * inhale, 0.55).band * inhale * 0.55
          + (b.step(x, 230 + 90 * exhale, 0.5).band * 1.5 + c.step(x, 610, 0.5).band * 0.45) * exhale * rasp;
      }), 0.85);
    },
  },

  // Kopacak gibi gerilen zincir: takılıp kayan baklaların çığlığı
  squeal: {
    rate: 44100,
    make(rate) {
      const seconds = 7;
      const n = Math.round(rate * seconds);
      const rnd = createRandom(1613);
      const d = new Float32Array(n);
      for (let t = 0; t < seconds; ) {
        const u = t / seconds;
        const bend = 1 + 0.035 * wave(u, 3, 0.2) + 0.02 * wave(u, 8, 0.6);
        const hold = Math.max(0, 0.55 + 0.35 * wave(u, 4, 0.1) + 0.35 * wave(u, 9, 0.4));
        const amp = hold * (0.55 + 0.45 * rnd());
        if (amp > 0.02) ring(d, rate, t, [[512 * bend, amp, 0.045], [1130 * bend, amp * 0.6, 0.032], [1987 * bend, amp * 0.34, 0.019], [2903 * bend, amp * 0.16, 0.011]], true);
        t += (0.94 + 0.12 * rnd()) / (74 + 24 * wave(u, 2, 0) + 12 * wave(u, 5, 0.35));
      }
      return level(d, 0.8);
    },
  },
};
