// Örnek örnek hesaplanan seslerin ortak parçaları.
export const TAU = Math.PI * 2;
export const LOW = 22050; // pes sesler bu hızda hesaplanır: yarı bellek, yarı süre

export function createRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Ortalamayı atar ve tepe değerini sabitler (döngüler için; uçlara dokunmaz)
export function level(data, peak) {
  let mean = 0;
  for (const v of data) mean += v;
  mean /= data.length;
  let max = 1e-9;
  for (const v of data) max = Math.max(max, Math.abs(v - mean));
  for (let i = 0; i < data.length; i++) data[i] = ((data[i] - mean) * peak) / max;
  return data;
}

// Baş ve sonu sıfıra indirir, tepe değerini sabitler: tık sesi çıkmaz.
export function finish(data, rate, peak, fadeOut = 0.03) {
  let max = 1e-9;
  for (const v of data) max = Math.max(max, Math.abs(v));
  const gain = peak / max;
  const inN = Math.max(1, Math.round(rate * 0.0015));
  const outN = Math.min(data.length, Math.max(1, Math.round(rate * fadeOut)));
  for (let i = 0; i < data.length; i++) {
    const a = i < inN ? i / inN : 1;
    const b = i >= data.length - outN ? (data.length - 1 - i) / outN : 1;
    data[i] *= gain * a * b;
  }
  return data;
}

// Sönümlü sinüs grubu ekler (özyinelemeli osilatör: Math.sin çağrısı yok).
// `wrap`: taşan kuyruk başa döner, döngü dikişsiz kalır.
export function ring(data, rate, at, modes, wrap = false) {
  const start = Math.round(at * rate);
  const n = data.length;
  for (const [freq, amp, decay] of modes) {
    if (freq > rate * 0.45) continue;
    const w = (TAU * freq) / rate;
    const damp = Math.exp(-1 / (decay * rate));
    const k = 2 * Math.cos(w) * damp;
    const k2 = damp * damp;
    let y1 = 0;
    let y0 = amp * Math.sin(w);
    const span = Math.round(decay * 7 * rate);
    const end = wrap ? start + Math.min(n, span) : Math.min(n, start + span);
    for (let i = start; i < end; i++) {
      data[wrap ? i % n : i] += y0;
      const next = k * y0 - k2 * y1;
      y1 = y0;
      y0 = next;
    }
  }
}

// Serbest çubuk titreşim oranları: 1 : 2.756 : 5.404 : 8.933
export const bar = (f, amp, decay, bright = 1) => [
  [f, amp, decay],
  [f * 2.756, amp * 0.45 * bright, decay * 0.5],
  [f * 5.404, amp * 0.22 * bright, decay * 0.24],
  [f * 8.933, amp * 0.1 * bright, decay * 0.12],
];

// Tek kum tanesi: süzülmüş çok kısa gürültü
export function grain(data, rate, at, amp, decay, tone, rnd, wrap = false) {
  const start = Math.floor(at * rate);
  const life = decay * rate;
  const rise = rate * 0.0005;
  let lp = 0;
  for (let i = 0; i < life * 6; i++) {
    const k = start + i;
    if (!wrap && k >= data.length) return;
    lp += (rnd() * 2 - 1 - lp) * tone;
    data[wrap ? k % data.length : k] += lp * amp * Math.min(1, i / rise) * Math.exp(-i / life);
  }
}

// Kesimi her örnekte kaydırılabilen süzgeç; `band` tepe kazancı 1'dir
export function createSvf(rate) {
  const s = {
    low: 0,
    band: 0,
    raw: 0,
    step(x, hz, damp) {
      const f = 2 * Math.sin((Math.PI * Math.min(hz, rate / 7)) / rate);
      s.low += f * s.raw;
      s.raw += f * (x - s.low - damp * s.raw);
      s.band = s.raw * damp;
      return s;
    },
  };
  return s;
}

// [[an, değer], ...] noktaları arasında yumuşak geçiş
export function contour(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t > keys[i][0]) continue;
    const [a, from] = keys[i - 1];
    const [b, to] = keys[i];
    const u = (t - a) / (b - a);
    return from + (to - from) * u * u * (3 - 2 * u);
  }
  return keys[keys.length - 1][1];
}
