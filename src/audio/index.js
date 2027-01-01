// Sandmaw sesleri: tümü WebAudio ile sentezlenir.
// Süren sesler (gövde ağırlığı, kum, inilti, fırtına, komşular) bir kez kurulur, yalnızca kazançları
// ve hızları oynar; tek atımlık sesler sınırlı sayıda düğümle çalınır ve bitince bağlantıları kopar.
// Ağırlık kuralı: gövde büyüdükçe her şey pesleşir ve YAVAŞLAR.
import { CREATURE, WORLD } from '../config.js';
import { BEDS, ECHO, RECIPES, createRandom, rateOf, renderEcho, renderRecipe } from './buffers.js';
import { DEFAULT_VOLUME, getVolume, onVolume, volumeGain } from './volume.js';

const MAX_VOICES = 20;
const OWN_RESERVE = 8; // kalabalıkta bile oyuncunun kendi sesleri çalınsın
const NEIGHBOURS = 3;
const HEARING = 480; // m, devler uzaktan duyulur
const WAVE_SPEED = 150; // m/s, yer sarsıntısının hızı (main.js ile aynı)
const FAR_QUAKE = 900; // m, bundan uzaktaki çakılmalar duyulmaz
const MAX_PENDING = 24; // yolda olan en çok ses
const CONTROL_STEP = 1 / 30; // s, süren seslerin güncellenme aralığı
const BED = 0.62; // süren seslerin genel düzeyi: saatlerce yormasın, vuruşlara yer kalsın
const CHEW = 0.55; // s, ağızdaki kumun boşalma süresi
const ROAR_ECHOES = [[0.55, 0.36, 2000], [1.35, 0.34, 1250], [2.5, 0.31, 800], [4.1, 0.27, 520], [6.2, 0.22, 330]]; // [s, düzey, Hz]
const OPEN = 18000; // Hz, yüzeyde boğma süzgeci açıktır
const CLOSED = 260; // Hz, tam dalışta kesim

// Kendi ses dizimiz: 1, 9/8, 21/16, 3/2, 7/4 (yedili oranlar; açık ve durgun)
const SCALE = [1, 9 / 8, 21 / 16, 3 / 2, 7 / 4];
const degree = (n) => SCALE[((n % 5) + 5) % 5] * 2 ** Math.floor(n / 5);
const PAD_ROOT = 58; // Hz

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (v, lo, hi) => {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
};

export function createAudio({ context: given } = {}) {
  let ctx = null;
  let graph = null;
  let failed = false;
  let muted = false;
  let unlocked = !!given;
  let unlockedAt = -1e9;

  const random = createRandom(9173);
  const lastValue = new WeakMap();
  const buffers = {}; // ad -> hazır AudioBuffer listesi
  const listener = { x: 0, y: 0, z: 0, rx: 0, rz: 1 };
  let voices = 0;
  let voicesPeak = 0;
  let voicesTotal = 0;
  const played = {}; // ad -> sayı (yalnızca deneme sayfası için)
  const pending = []; // yolda olan sesler: { at, run }

  let controlClock = 0;
  let riderId = null; // son sürülen yaratık; öldüğü karede `player` artık gelmez
  let lastTurn = 0;
  let nextCreak = 0;
  let creakArmed = true;
  let volume = given ? DEFAULT_VOLUME : getVolume();
  let mouth = 0; // ağızdaki kum: yedikçe dolar, kendiliğinden boşalır
  let nextGulp = 0;
  let effort = 0; // 0..1 hızlanma çabası; bitince ağır ağır yatışır
  let nextAnswer = 0;
  let nextPulse = 0;
  let lastState = null;
  let lastSlam = -10;
  let nextTail = 0;
  let nextFar = 0;
  let bucking = false;
  let nextHeave = 0;
  let nextCall = 20;
  let strideLeft = 0;
  let strideGap = 3;
  let strideBearing = random() * Math.PI * 2;
  let nextStride = 14;
  let flashArmed = true;
  let nextThunder = 0;
  let dread = 0; // 0..1: kendi boyun ve yakındaki devler
  let nextPad = 0;
  let padDegree = 5;

  // ---------------------------------------------------------- yardımcılar
  function glide(param, value, tau = 0.08) {
    if (!Number.isFinite(value)) return;
    const last = lastValue.get(param);
    if (last !== undefined && Math.abs(last - value) <= Math.abs(last) * 0.008 + 1e-5) return;
    lastValue.set(param, value);
    param.setTargetAtTime(value, ctx.currentTime, tau);
  }

  const gainNode = (value, to) => {
    const node = ctx.createGain();
    node.gain.value = value;
    lastValue.set(node.gain, value);
    if (to) node.connect(to);
    return node;
  };
  const filterNode = (type, frequency, q, to) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    node.Q.value = q;
    if (to) node.connect(to);
    return node;
  };
  // Eski tarayıcılarda StereoPanner yoksa ses ortadan verilir.
  const panNode = (to) => {
    if (!ctx.createStereoPanner) return { input: gainNode(1, to), pan: null };
    const node = ctx.createStereoPanner();
    node.connect(to);
    return { input: node, pan: node.pan };
  };
  const loop = (buffer, rate, offset, to) => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = rate;
    source.connect(to);
    source.start(0, offset);
    return source.playbackRate;
  };
  const wrap = (data, rate) => {
    const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: rate });
    buffer.copyToChannel(data, 0);
    return buffer;
  };
  const lfo = (frequency, depth, target) => {
    const osc = ctx.createOscillator();
    osc.frequency.value = frequency;
    const amount = gainNode(depth, target);
    osc.connect(amount);
    osc.start();
    return { osc, amount };
  };

  const outLevel = () => (muted ? 0 : volumeGain(volume));

  // ---------------------------------------------------------- kurulum
  function build() {
    // Çıkış: sıkıştırıcı + yumuşak tavan. WaveShaper girişi eğrinin uçlarında
    // kestiği için çıkış hiçbir koşulda 0.94'ü geçemez.
    const muteGain = gainNode(outLevel(), ctx.destination);
    const ceiling = ctx.createWaveShaper();
    const curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / 512 - 1) * 1.25;
      curve[i] = (0.94 * Math.tanh(x)) / Math.tanh(1.25);
    }
    ceiling.curve = curve;
    ceiling.connect(muteGain);
    const trim = gainNode(0.74, ceiling);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 6;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.22;
    limiter.connect(trim);
    // 26 Hz altı duyulmaz ama tavanı doldurur; sıkıştırıcıdan önce atılır
    const direct = gainNode(1, filterNode('highpass', 26, 0.7, limiter));

    // Dünyanın bütün sesleri iki kutuplu süzgeç çiftinden geçer; dalınca kapanır.
    // Gövdeden gelen sesler (dip gümbürtü, nabız) `direct` ile süzgecin arkasından girer.
    const muffleB = filterNode('lowpass', OPEN, 0.5, direct);
    const muffleA = filterNode('lowpass', OPEN, 0.6, muffleB);
    const master = gainNode(1, muffleA);
    // Süren sesler ayrı girişlerdedir: çakılma anında ikisi birden kısılır, geriye sessizlik kalır
    const bed = gainNode(BED, master);
    const body = gainNode(BED, direct);

    // Yankı: gecikmeli girişler, her birine iki kulak için kısa birer evriştirici takılır
    const send = gainNode(1, null);
    send.channelCount = 1;
    send.channelCountMode = 'explicit';
    const echoIn = Array.from({ length: ECHO.parts }, (_, part) => {
      if (part === 0) return send;
      const wait = ctx.createDelay(ECHO.parts * ECHO.partSeconds);
      wait.delayTime.value = part * ECHO.partSeconds;
      send.connect(wait);
      return wait;
    });
    const echoOut = ctx.createChannelMerger(ECHO.ears);
    echoOut.connect(gainNode(0.5, master));

    // Gürültü zeminleri hazır oldukça bu girişlere bağlanır
    const input = () => gainNode(given ? 1 : 0, null);
    const inputs = { white: input(), brown: input(), brownFar: input(), mass: input(), massFar: input(), grind: input(), pour: input(), groan: input(), squeal: input(), suck: input(), breath: input() };
    const { white, brown, brownFar } = inputs;

    // Rüzgâr: iki bant; yavaş ve birbirine oturmayan salınımlar esinti yapar
    const windGain = gainNode(0.2, bed);
    const windBand = filterNode('bandpass', 420, 0.6, windGain);
    brown.connect(windBand);
    lfo(0.071, 0.06, windGain.gain);
    lfo(0.117, 0.05, windGain.gain);
    lfo(0.053, 150, windBand.frequency);
    const airGain = gainNode(0.012, bed);
    const airBand = filterNode('bandpass', 1500, 1.1, airGain);
    white.connect(airBand);
    lfo(0.089, 0.006, airGain.gain);
    lfo(0.061, 420, airBand.frequency);

    // Gövdenin ağırlığı: ayaktan gelir, süzgeçten geçmez. Kumu yaran yanlar dünyadan duyulur.
    // İkisi de gövdenin ağır dalgalanmasıyla birlikte kabarıp iner.
    const tread = gainNode(1, body);
    const massGain = gainNode(0, tread);
    inputs.mass.connect(massGain);
    const ridePan = panNode(bed);
    const stroke = gainNode(1, ridePan.input);
    const paddle = lfo(1.5, 0.26, stroke.gain);
    const heaving = gainNode(0.22, tread.gain);
    paddle.osc.connect(heaving);
    const growlGain = gainNode(0, stroke);
    const growlBand = filterNode('bandpass', 210, 1.1, growlGain);
    brownFar.connect(growlBand);
    const hissGain = gainNode(0, stroke);
    const hissBand = filterNode('bandpass', 900, 0.8, hissGain);
    white.connect(hissBand);
    const grindGain = gainNode(0, stroke);
    inputs.grind.connect(grindGain);
    const pourGain = gainNode(0, ridePan.input);
    const pourBand = filterNode('lowpass', 5200, 0.5, pourGain);
    inputs.pour.connect(pourBand);

    // Boğazdan geçen kum ve hızlanırken zorlanan soluk
    const suckGain = gainNode(0, bed);
    const suckBand = filterNode('lowpass', 420, 0.6, suckGain);
    inputs.suck.connect(suckBand);
    const breathGain = gainNode(0, bed);
    const breathBand = filterNode('lowpass', 1100, 0.5, breathGain);
    inputs.breath.connect(breathBand);

    // Kum altında gövdeyi saran basınç uğultusu
    const deepGain = gainNode(0, body);
    const deepBand = filterNode('lowpass', 74, 1.4, deepGain);
    brownFar.connect(deepBand);
    const scrapeGain = gainNode(0, body);
    const scrapeBand = filterNode('bandpass', 165, 2.2, scrapeGain);
    brown.connect(scrapeBand);
    const crawl = lfo(1.3, 0, deepGain.gain);

    // Direnen hayvanın iniltisi ve gerilen halatın iniltisi, hayvanın çektiği yandan
    const strainPan = panNode(bed);
    const strainGain = gainNode(0, strainPan.input);
    const strainA = filterNode('bandpass', 236, 16, strainGain);
    const strainB = filterNode('bandpass', 389, 20, strainGain);
    brownFar.connect(strainA);
    brownFar.connect(strainB);
    const groanGain = gainNode(0, strainPan.input);
    inputs.groan.connect(groanGain);
    const squealGain = gainNode(0, strainPan.input);
    const squealBand = filterNode('lowpass', 2600, 0.6, squealGain);
    inputs.squeal.connect(squealBand);

    // Fırtına duvarı
    const stormPan = panNode(bed);
    const stormGain = gainNode(0, stormPan.input);
    const stormBand = filterNode('bandpass', 300, 0.5, stormGain);
    brown.connect(stormBand);
    const howlGain = gainNode(0, stormPan.input);
    const howlBand = filterNode('bandpass', 560, 9, howlGain);
    white.connect(howlBand);
    lfo(0.19, 130, howlBand.frequency);
    const peltGain = gainNode(0, stormPan.input);
    const peltBand = filterNode('highpass', 3200, 0.5, peltGain);
    white.connect(peltBand);

    // Yakındaki yaratıklar için sabit sayıda kanal
    const neighbours = Array.from({ length: NEIGHBOURS }, () => {
      const pan = panNode(bed);
      const level = gainNode(0, pan.input);
      const band = filterNode('lowpass', 120, 0.8, level);
      inputs.massFar.connect(band);
      return { id: -1, level, band, pan };
    });

    graph = {
      inputs, rates: {}, muteGain, master, direct, bed, body, muffleA, muffleB, deepGain, deepBand, scrapeGain, scrapeBand, crawl, send, echoIn, echoOut,
      suckGain, suckBand, breathGain, breathBand, windGain, windBand, ridePan, paddle, massGain, growlGain, growlBand, hissGain, hissBand, grindGain, pourGain,
      strainPan, strainGain, strainA, strainB, groanGain, squealGain, stormPan, stormGain, stormBand, howlGain, peltGain, neighbours,
    };

    nextPad = ctx.currentTime + 2.5;
  }

  // Hazır olan döngüyü çizgedeki girişine takar; girişler yumuşak açılır, tık sesi çıkmaz.
  function attachBed(name, data) {
    const { inputs, rates } = graph;
    const buffer = wrap(data, BEDS[name].rate);
    const open = [name];
    rates[name] = loop(buffer, 1, 0, inputs[name]);
    if (name === 'brown') {
      loop(buffer, 0.77, 2.9, inputs.brownFar);
      open.push('brownFar');
    } else if (name === 'mass') {
      loop(buffer, 0.78, 4.7, inputs.massFar);
      open.push('massFar');
    }
    if (!given) for (const key of open) glide(inputs[key].gain, 1, 0.12);
  }

  function attachEcho(index, data) {
    const echo = ctx.createConvolver();
    echo.normalize = false;
    echo.buffer = wrap(data, ctx.sampleRate);
    graph.echoIn[index % ECHO.parts].connect(echo);
    echo.connect(graph.echoOut, 0, Math.floor(index / ECHO.parts));
  }

  // Bağlam ve çizge menü açılırken kurulur, örnekler bir işçide hesaplanır:
  // ilk dokunuşta yalnızca `resume` kalır. İşçi açılamazsa aynı iş boş anlara bölünür.
  function prepare() {
    for (const name of Object.keys(RECIPES)) buffers[name] = [];
    const echoRate = ctx.sampleRate;
    const take = (kind, name, data) => {
      if (kind === 'bed') attachBed(name, data);
      else if (kind === 'echo') attachEcho(name, data);
      else buffers[name].push(wrap(data, rateOf(RECIPES[name])));
    };
    const jobs = [];
    for (const [name, bed] of Object.entries(BEDS)) jobs.push(() => take('bed', name, bed.make(bed.rate)));
    for (let i = 0; i < ECHO.parts * ECHO.ears; i++) {
      jobs.push(() => take('echo', i, renderEcho(echoRate, Math.floor(i / ECHO.parts))[i % ECHO.parts]));
    }
    for (const [name, recipe] of Object.entries(RECIPES)) {
      for (let v = 0; v < (recipe.variants || 1); v++) jobs.push(() => take('shot', name, renderRecipe(name, v)));
    }
    if (given) {
      for (const job of jobs) job();
      return;
    }
    const inTurns = () => {
      const next = () => {
        jobs.shift()?.();
        if (jobs.length) setTimeout(next, 40);
      };
      next();
    };
    let arrived = 0;
    try {
      const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data: { kind, name, data } }) => {
        arrived++;
        take(kind, name, data);
      };
      worker.onerror = () => {
        worker.terminate();
        jobs.splice(0, arrived); // sıra aynıdır: gelenleri yeniden hesaplama
        inTurns();
      };
      worker.postMessage({ echoRate });
    } catch {
      inTurns();
    }
  }

  function open() {
    try {
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!given && !Context) {
        failed = true;
        return;
      }
      ctx = given || new Context({ latencyHint: 'interactive' });
      if (!given) {
        ctx.suspend()?.catch?.(() => {}); // ilk dokunuşa kadar bekler
        document.addEventListener('visibilitychange', onVisibility);
      }
      build();
      prepare();
    } catch (error) {
      failed = true;
      graph = null;
      console.warn('Ses başlatılamadı, oyun sessiz sürüyor.', error);
    }
  }

  function pickBuffer(name, variant) {
    const list = buffers[name];
    return list?.length ? list[(variant ?? Math.floor(random() * list.length)) % list.length] : null;
  }

  // ---------------------------------------------------------- tek atımlık ses
  // `low`: uzaktan gelen sesin tizleri yolda kalır (Hz)
  function shot(name, { gain = 0.5, rate = 1, pan = 0, delay = 0, echo = 0, low = 0, own = true, bus = 'master', variant } = {}) {
    if (!graph || voices >= MAX_VOICES + (own ? OWN_RESERVE : 0) || gain < 0.004) return;
    if (!Number.isFinite(gain * rate * pan * delay * low)) return;
    const buffer = pickBuffer(name, variant);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const panner = panNode(graph[bus]);
    if (panner.pan) panner.pan.value = clamp(pan, -1, 1);
    const level = gainNode(gain, panner.input);
    const veil = low > 0 && low < 9000 ? filterNode('lowpass', low, 0.5, level) : null;
    source.connect(veil || level);
    const sendNode = echo > 0 ? gainNode(echo, graph.send) : null;
    if (sendNode) level.connect(sendNode);
    voices++;
    voicesTotal++;
    voicesPeak = Math.max(voicesPeak, voices);
    played[name] = (played[name] || 0) + 1;
    source.onended = () => {
      voices--;
      source.disconnect();
      veil?.disconnect();
      level.disconnect();
      panner.input.disconnect();
      sendNode?.disconnect();
    };
    source.start(ctx.currentTime + Math.max(0, delay));
  }

  // Yolda olan ses: düğümleri ancak varacağı an kurulur, bekleyen ses kanal tutmaz
  function later(seconds, run) {
    if (pending.length < MAX_PENDING) pending.push({ at: ctx.currentTime + seconds, run });
  }
  function runPending() {
    const now = ctx.currentTime;
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].at > now + 0.03) continue;
      const { at, run } = pending[i];
      pending.splice(i, 1);
      run(Math.max(0, at - now));
    }
  }

  // Süren sesleri bir an için yutar, sonra ağır ağır geri verir
  function hush(floor, hold, back, attack = 0.014) {
    const now = ctx.currentTime;
    for (const { gain } of [graph.bed, graph.body]) {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(floor * BED, now, attack);
      gain.setTargetAtTime(BED, now + hold, back);
    }
  }

  const sideOf = (dx, dz, distance) => (distance > 1 ? clamp(((dx * listener.rx + dz * listener.rz) / distance) * Math.min(1, distance / 40), -1, 1) * 0.85 : 0);

  function hear(x, z, reach = 95) {
    const dx = x - listener.x;
    const dz = z - listener.z;
    const distance = Math.hypot(dx, dz);
    return { distance, level: 1 / (1 + (distance / reach) ** 2), pan: sideOf(dx, dz, distance), low: 130 + 6400 * Math.exp(-distance / 120) };
  }

  // ---------------------------------------------------------- ortam ezgisi
  // Kendi boyun ve yakındaki devler ezgiyi karartır, genişletir ve seyrekleştirir
  function padNote(frequency, at, level, pan) {
    const out = gainNode(0, null);
    const tone = filterNode('lowpass', 520 - 250 * dread + random() * 200, 0.4, out);
    const panner = panNode(graph.bed);
    if (panner.pan) panner.pan.value = pan;
    out.connect(panner.input);
    out.connect(graph.send);
    const rise = 3.6 + random() * 2.4 + 2 * dread;
    const hold = 1 + random() * 2.5;
    const fall = 6.5;
    const end = at + rise + hold + fall;
    out.gain.setValueAtTime(0, at);
    out.gain.linearRampToValueAtTime(level, at + rise);
    out.gain.setValueAtTime(level, at + rise + hold);
    out.gain.linearRampToValueAtTime(level * 0.3, at + rise + hold + fall * 0.4);
    out.gain.linearRampToValueAtTime(0, end);
    const parts = [['triangle', 1, 0.6], ['sine', 1.0035, 0.6], ['sine', 2.002, 0.14 + 0.16 * dread]].map(([type, ratio, amount]) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = frequency * ratio;
      const g = gainNode(amount, tone);
      osc.connect(g);
      osc.start(at);
      osc.stop(end + 0.05);
      return [osc, g];
    });
    parts[0][0].onended = () => {
      for (const pair of parts) for (const node of pair) node.disconnect();
      tone.disconnect();
      out.disconnect();
      panner.input.disconnect();
    };
  }

  function playPad() {
    const now = ctx.currentTime;
    if (now < nextPad) return;
    // Küçük adımlarla gezinen kök, üstüne seyrek bir eşlik sesi
    const root = PAD_ROOT * (dread > 0.45 ? 0.75 : 1);
    const wide = 0.3 + 0.6 * dread;
    const side = random() < 0.5 ? -1 : 1;
    padDegree = clamp(padDegree + Math.floor(random() * 5) - 2 - (dread > 0.6 && padDegree > 6 ? 1 : 0), 3, 10);
    padNote(root * degree(padDegree), now + 0.05, 0.034, side * wide * (0.4 + 0.6 * random()));
    if (random() < 0.62) padNote(root * degree(padDegree + 3), now + 1.2 + random() * 1.5, 0.022 * (1 - 0.4 * dread), -side * wide);
    if (random() < 0.3 + 0.5 * dread) padNote(root * degree(padDegree - 5), now + 0.4, 0.036 + 0.012 * dread, 0);
    // Devin gölgesinde bitişik bir ses daha: iki perde birbirine ağır ağır sürtünür
    if (dread > 0.5 && random() < 0.6) padNote(root * degree(padDegree + 1) * 0.5, now + 2.4 + random() * 2, 0.028, -side * wide * 0.7);
    nextPad = now + 10 + random() * 12 + 12 * dread * random();
  }

  // ---------------------------------------------------------- süren sesler
  function placeListener(camera, player) {
    const e = camera?.matrixWorld?.elements;
    if (e && Number.isFinite(e[12])) {
      const n = Math.hypot(e[0], e[2]) || 1;
      Object.assign(listener, { x: e[12], y: e[13], z: e[14], rx: e[0] / n, rz: e[2] / n });
    } else if (player) {
      Object.assign(listener, { x: player.x, y: player.y || 0, z: player.z, rx: -Math.sin(player.heading), rz: Math.cos(player.heading) });
    }
  }

  const bulk = (radius) => clamp(((radius || 9) - 9) / 13, 0, 1); // 9 m -> 0, 22 m -> 1

  function updateRide(player) {
    const g = graph;
    const { rates } = g;
    if (!player) {
      for (const node of [g.massGain, g.growlGain, g.hissGain, g.grindGain, g.pourGain, g.strainGain, g.groanGain, g.squealGain, g.deepGain, g.crawl.amount, g.scrapeGain, g.suckGain, g.breathGain]) glide(node.gain, 0, 0.35);
      glide(g.windGain.gain, 0.2, 0.6);
      glide(g.windBand.frequency, 420, 0.6);
      mouth = effort = 0;
      glide(g.muffleA.frequency, OPEN, 0.3);
      glide(g.muffleB.frequency, OPEN, 0.3);
      bucking = false;
      return;
    }
    const now = ctx.currentTime;
    const pace = clamp((player.speed - CREATURE.minSpeed) / (CREATURE.maxSpeed - CREATURE.minSpeed), 0, 1);
    const size = bulk(player.radius);
    const depth = clamp(player.depth || 0, 0, 1);
    const above = 1 - depth;
    const turn = clamp(player.turn || 0, -1, 1);
    const hard = Math.abs(turn);
    const strain = clamp(player.strain || 0, 0, 1);
    const buck = clamp(player.buck || 0, -1, 1);
    const ground = player.airborne ? 0 : 1;
    const tau = player.airborne ? 0.05 : 0.09;
    // Dev gövde düşerken dünya soluğunu tutar; çakılma bu sessizliğe iner
    const quiet = player.airborne ? 1 - 0.9 * smooth(-(player.verticalSpeed || 0), 1, 11) : 1;
    // Hızlanma: çaba çabuk yükselir, soluk ağır ağır yatışır; dayanıklılık bitince hayvan zorlanır
    const boosting = player.boosting ? 1 : 0;
    effort += (boosting - effort) * (boosting ? 0.09 : 0.022);
    const tired = effort * (1 - smooth(clamp(player.stamina ?? 1, 0, 1), 0.05, 0.6));
    const wave = (1 + 0.45 * effort) * clamp(player.speed / (Math.max(1, player.radius) * 4.4), 0.25, 1.4); // Hz, gövdenin ağır dalgası

    glide(g.massGain.gain, (0.25 + 0.75 * ground) * quiet * (0.27 + 0.07 * pace + 0.15 * size) * (1 + 0.25 * depth), tau);
    if (rates.mass) glide(rates.mass, 1.12 - 0.42 * size + 0.08 * pace, 0.4);
    glide(g.growlGain.gain, ground * (0.13 + 0.16 * pace + 0.16 * hard * hard), tau);
    glide(g.growlBand.frequency, 250 - 120 * size + 80 * pace, 0.15);
    glide(g.hissGain.gain, ground * (0.022 + 0.05 * pace + 0.08 * hard * hard), tau);
    glide(g.hissBand.frequency, 640 + 620 * pace + 460 * hard - 260 * size, 0.12);
    // Plakalar dönüşte ve direnişte birbirine biner
    glide(g.grindGain.gain, (0.35 + 0.65 * ground) * quiet * (0.13 + 0.1 * size + 0.2 * hard + 0.16 * strain + 0.14 * effort), 0.2);
    if (rates.grind) glide(rates.grind, 1.06 - 0.42 * size + 0.12 * pace + 0.1 * strain + 0.3 * effort, 0.3);
    glide(g.pourGain.gain, ground * above * (0.09 + 0.1 * pace + 0.12 * hard + 0.07 * size), 0.25);
    if (rates.pour) glide(rates.pour, 1.02 - 0.34 * size, 0.4);
    glide(g.paddle.osc.frequency, wave, 0.4);
    if (g.ridePan.pan) glide(g.ridePan.pan, turn * 0.22, 0.12);
    // Havadayken kumun sesi kesilir, rüzgâr kulağa dolar
    glide(g.windGain.gain, ((0.2 + 0.1 * pace + 0.16 * effort + (player.airborne ? 0.34 : 0)) * above + 0.03) * quiet, 0.12);

    glide(g.windBand.frequency, 420 + 230 * effort, 0.4);

    glide(g.breathGain.gain, effort * (0.3 + 0.34 * tired) * (1 - 0.6 * depth), 0.15);
    glide(g.breathBand.frequency, 820 + 700 * tired - 260 * size, 0.3);
    if (rates.breath) glide(rates.breath, (1 + 0.42 * tired) * (1 - 0.3 * size), 0.4);

    // Kum yutma: akış yenen miktarı izler, lokmalar boğazın kendi hızında iner
    mouth *= Math.exp(-CONTROL_STEP / CHEW);
    const full = 1 - Math.exp(-mouth / 2.2);
    glide(g.suckGain.gain, full > 0.02 ? 0.38 * full : 0, full > 0.3 ? 0.1 : 0.2);
    glide(g.suckBand.frequency, 300 + 260 * full - 90 * size, 0.15);
    if (rates.suck) glide(rates.suck, 1.05 - 0.35 * size, 0.4);
    if (mouth > 0.35 && now >= nextGulp) {
      const slow = 1 - 0.34 * size;
      shot('gulp', { gain: 0.11 + 0.11 * full + 0.04 * size, rate: (0.94 + random() * 0.14) * slow, pan: random() * 0.24 - 0.12 });
      nextGulp = now + (0.62 + 0.3 * random() - 0.12 * full) / slow;
    }

    // Derinlik: dünya boğulur, gövdenin kendi uğultusu öne çıkar
    const cut = OPEN * (CLOSED / OPEN) ** depth;
    glide(g.muffleA.frequency, cut, 0.07);
    glide(g.muffleB.frequency, cut, 0.07);
    glide(g.deepGain.gain, depth * (0.36 + 0.2 * size + 0.12 * pace), 0.16);
    glide(g.deepBand.frequency, 80 - 22 * size + 16 * pace, 0.2);
    glide(g.crawl.amount.gain, depth * 0.14, 0.2);
    glide(g.crawl.osc.frequency, wave * 0.8, 0.3);
    glide(g.scrapeGain.gain, depth * (0.4 + 0.35 * hard), 0.16);

    // Direniş: inilti ve halat gıcırtısı `strain` ile yükselir, hayvanın çektiği yandan gelir
    const pull = smooth(strain, 0.06, 0.95);
    glide(g.groanGain.gain, (pull * 0.3 + 0.13 * tired * boosting) * (1 + 0.8 * depth), 0.16);
    if (rates.groan) glide(rates.groan, (0.82 + 0.36 * strain) * (1 - 0.28 * size), 0.22);
    glide(g.squealGain.gain, 0.3 * strain ** 1.7 * (1 - 0.5 * depth), 0.1);
    if (rates.squeal) glide(rates.squeal, 0.66 + 0.5 * strain + 0.08 * hard, 0.14);
    glide(g.strainGain.gain, (1.1 * smooth(hard, 0.45, 1) + 0.9 * pull) * (1 - 0.5 * depth), 0.1);
    glide(g.strainA.frequency, 236 + 150 * strain, 0.2);
    glide(g.strainB.frequency, 389 + 260 * strain, 0.2);
    if (g.strainPan.pan) glide(g.strainPan.pan, Math.sign(turn) * 0.45 * (1 - pull) + buck * 0.8 * pull, 0.15);
    if (!bucking && Math.abs(buck) > 0.3 && strain > 0.15) {
      bucking = true;
      if (now >= nextHeave) {
        shot('heave', { gain: 0.34 + 0.2 * strain, rate: (0.98 + random() * 0.12) * (1 - 0.28 * size), pan: buck * 0.6, echo: 0.22 });
        nextHeave = now + 3;
      }
    } else if (Math.abs(buck) < 0.12) bucking = false;

    // Halat sert dönüşe girerken ve dönüş sürerken aralıklı gıcırdar
    const breath = clamp(player.breath ?? 1, 0, 1);
    if (depth > 0.4 && breath < 0.25 && now >= nextPulse) {
      const urge = 1 - breath / 0.25;
      shot('pulse', { gain: 0.4 + 0.3 * urge, bus: 'direct' });
      nextPulse = now + 1.05 - 0.45 * urge;
    }
    const load = Math.max(hard, strain);
    const jerk = Math.abs(turn - lastTurn) / CONTROL_STEP;
    lastTurn = turn;
    if (load < 0.35) {
      creakArmed = true;
    }
    if (load > 0.55 && now >= nextCreak) {
      const fresh = creakArmed || jerk > 2;
      shot('creak', { gain: (fresh ? 0.11 : 0.06) * (0.6 + 0.6 * load), rate: 0.66 + random() * 0.34, pan: (strain > hard ? buck : Math.sign(turn)) * 0.45, echo: 0.1 });
      creakArmed = false;
      nextCreak = now + (fresh ? 0.9 : 1.4 - 0.6 * strain) + random() * 1.4;
    }
  }

  function updateStorm(player) {
    const g = graph;
    const arena = lastState?.arenaRadius ?? WORLD.arenaRadius;
    const x = player ? player.x : listener.x;
    const z = player ? player.z : listener.z;
    const distance = Math.hypot(x, z);
    const near = player ? smooth(distance, arena - 240, arena + 30) : 0;
    const inside = player ? clamp((player.outsideTime || 0) / 4, 0, 1) : 0;
    const power = near * near;
    glide(g.stormGain.gain, 1.5 * power + 0.7 * inside, 0.25);
    glide(g.stormBand.frequency, 240 + 260 * near + 200 * inside, 0.3);
    glide(g.howlGain.gain, 0.4 * power + 0.35 * inside, 0.3);
    glide(g.peltGain.gain, 0.05 * power + 0.08 * inside, 0.2);
    if (g.stormPan.pan) {
      const side = distance > 1 ? (x * listener.rx + z * listener.rz) / distance : 0;
      glide(g.stormPan.pan, side * 0.7 * (1 - inside), 0.25);
    }
  }

  function updateNeighbours(state, player) {
    const near = [];
    let threat = 0;
    for (const c of state?.creatures || []) {
      if (!c.alive || c === player || (player && c.id === player.id)) continue;
      // Uzun gövdenin en yakın noktasını dinle, yalnızca başını değil
      let best = hear(c.x, c.z);
      const nodes = Math.min(c.nodeCount | 0, (c.spine?.length || 0) / 3);
      for (let i = 8; i < nodes; i += 8) {
        const spot = hear(c.spine[i * 3], c.spine[i * 3 + 2]);
        if (spot.distance < best.distance) best = spot;
      }
      if (best.distance < HEARING) near.push({ c, ...best });
      // Senden iri olanın yakınlığı ezgiyi karartır
      if (player) threat = Math.max(threat, (1 - smooth(best.distance, 90, HEARING)) * clamp((c.radius / player.radius - 0.9) / 0.7, 0, 1));
    }
    dread += (Math.max(threat, player ? 0.75 * bulk(player.radius) : 0) - dread) * 0.02;
    near.sort((a, b) => a.distance - b.distance);
    near.length = Math.min(near.length, NEIGHBOURS);
    // Kanalını koruyan yaratık yerinde kalır; ses bir kulaktan öbürüne sıçramaz
    const slots = graph.neighbours;
    for (const slot of slots) if (!near.some((n) => n.c.id === slot.id)) slot.id = -1;
    for (const n of near) {
      const slot = slots.find((s) => s.id === n.c.id) || slots.find((s) => s.id === -1);
      if (!slot) continue;
      slot.id = n.c.id;
      const fade = 1 - smooth(n.distance, HEARING * 0.6, HEARING);
      const under = clamp(n.c.depth || 0, 0, 1);
      glide(slot.level.gain, (0.28 + 0.42 * bulk(n.c.radius)) * n.level * fade * (n.c.airborne ? 0.2 : 1) * (1 - 0.35 * under), 0.18);
      glide(slot.band.frequency, (90 + 330 * n.level) * (1 - 0.3 * bulk(n.c.radius)) * (1 - 0.55 * under), 0.2);
      if (slot.pan.pan) glide(slot.pan.pan, n.pan, 0.18);
    }
    for (const slot of slots) if (slot.id === -1) glide(slot.level.gain, 0, 0.18);
  }

  // ---------------------------------------------------------- uzaklar
  // Fırtına duvarının ardında yürüyen şey: üç dört ağır adım, sonra uzun bir sessizlik
  function updateHorizon(now) {
    if (now < nextStride) return;
    if (strideLeft <= 0) {
      strideLeft = 3 + Math.floor(random() * 2);
      strideGap = 2.8 + random() * 0.9;
      strideBearing += (random() - 0.5) * 1.6;
    }
    strideLeft--;
    strideBearing += 0.03;
    const pan = clamp(Math.cos(strideBearing) * listener.rx + Math.sin(strideBearing) * listener.rz, -1, 1) * 0.5;
    const near = smooth(Math.hypot(listener.x, listener.z), WORLD.arenaRadius * 0.4, WORLD.arenaRadius);
    shot('footfall', { gain: (0.13 + 0.09 * near) * (0.85 + 0.3 * random()), rate: (strideLeft % 2 ? 0.8 : 0.86) + random() * 0.02, pan, low: 210 + 130 * near, echo: 0.3, own: false });
    nextStride = now + (strideLeft > 0 ? strideGap * (0.95 + 0.1 * random()) : 20 + random() * 18);
  }

  const callRate = (radius) => (1.04 - 0.34 * bulk(radius)) * (0.97 + random() * 0.06);

  // Seyrek çağrı: biri seslenir, uzaktan bir başkası karşılık verir
  function updateCalls(state, player, now) {
    if (!player || now < nextCall) return;
    if ((player.strain || 0) > 0.3 || player.airborne || now - lastSlam < 3) {
      nextCall = now + 2;
      return;
    }
    const others = (state?.creatures || []).filter((c) => c.alive && c.id !== player.id);
    const far = others.map((c) => ({ c, ...hear(c.x, c.z, 320) })).sort((a, b) => b.c.radius - a.c.radius);
    const distant = far.filter((f) => f.distance > 220);
    const cry = (f, wait) => later(wait, (delay) => {
      const at = hear(f.c.x, f.c.z, 320);
      shot('call', { gain: 0.13 + 0.28 * at.level, rate: callRate(f.c.radius), pan: at.pan, low: 200 + at.low * 0.5, echo: 0.6, delay, own: false });
    });
    if (random() < 0.5 || !distant.length) {
      shot('call', { gain: 0.27, rate: callRate(player.radius), echo: 0.4, bus: 'direct' });
      if (distant.length) cry(distant[Math.floor(random() * Math.min(3, distant.length))], 5.5 + random() * 3);
    } else {
      cry(distant[0], 0);
      if (distant.length > 1 && random() < 0.7) cry(distant[1 + Math.floor(random() * (distant.length - 1))], 6 + random() * 4);
    }
    nextCall = now + 48 + random() * 55;
  }

  // Kuru şimşek: ışık önce, ses saniyeler sonra
  function updateThunder(lightning, now) {
    const flash = clamp(Number(lightning) || 0, 0, 1);
    if (flash < 0.12) flashArmed = true;
    if (flash < 0.25 || !flashArmed) return;
    flashArmed = false;
    if (now < nextThunder) return;
    nextThunder = now + 4;
    const wait = 2.2 + random() * 3.6; // s, uzaklık
    const pan = random() * 1.4 - 0.7;
    later(wait, (delay) => shot('thunder', { gain: 0.36 - 0.036 * wait, rate: 0.78 + random() * 0.2, pan, low: 2700 - 330 * wait, echo: 0.3, delay, own: false }));
  }

  // ---------------------------------------------------------- yer sarsıntıları
  // Kendi çakılman: kısacık bir sessizlik, üst üste vuruş, uzun kuyruk, kum yağmuru
  function ownQuake(strength, size, now) {
    const slow = 1 - 0.28 * size;
    if (strength < 0.22) {
      shot('thump', { gain: 0.2 + 1.2 * strength, rate: 0.85 * slow });
      shot('spray', { gain: 0.08 + 0.4 * strength, rate: 0.8 * slow, delay: 0.03, echo: 0.1 });
      return;
    }
    const pause = 0.045 + 0.045 * strength;
    lastSlam = now;
    hush(0.03, pause + 0.35 + 0.8 * strength, 0.7);
    shot('impact', { gain: 0.42 + 0.4 * strength, rate: (1.12 - 0.18 * strength) * slow, delay: pause, echo: 0.12, bus: 'direct' });
    shot('sandrain', { gain: 0.16 + 0.3 * strength, rate: (0.95 - 0.1 * strength) * slow, delay: pause + 0.16, echo: 0.1 });
    if (now >= nextTail && strength > 0.32) {
      nextTail = now + 3;
      shot('tail', { gain: 0.25 + 0.45 * strength, rate: 0.98 * slow, delay: pause + 0.1, echo: 0.15, bus: 'direct' });
    }
  }

  // Başkasının sarsıntısı kumda 150 m/s yol alır; tizi yolda kalır
  function farQuake(event, strength, radius, kind) {
    const size = bulk(radius);
    const reach = 130 + 9 * (radius || 9);
    const { distance } = hear(event.x, event.z);
    const now = ctx.currentTime;
    if (distance > FAR_QUAKE || (distance > 320 && now < nextFar)) return;
    if (distance > 320) nextFar = now + 1.5;
    later(distance / WAVE_SPEED, (delay) => {
      const at = hear(event.x, event.z, reach);
      const slow = 1 - 0.28 * size;
      const gain = at.level * (0.22 + 0.4 * strength) * (0.8 + 0.3 * size);
      const common = { pan: at.pan, own: false };
      if (kind === 'breach') shot('burst', { ...common, gain: gain * 0.9, rate: (1 - 0.1 * strength) * slow, low: at.low, echo: 0.2, delay });
      else if (kind === 'dive') shot('swallow', { ...common, gain: gain * 0.7, rate: slow, low: at.low, delay });
      else {
        shot('impact', { ...common, gain, rate: (1.1 - 0.16 * strength) * slow, low: at.low, echo: 0.2, delay });
        if (distance < 260) shot('sandrain', { ...common, gain: gain * 0.4, rate: 0.9 * slow, low: at.low, delay: delay + 0.2 });
      }
      if (strength > 0.55 && kind !== 'dive' && size > 0.25) shot('tail', { ...common, gain: gain * 0.6, rate: slow, low: at.low, delay: delay + 0.15 });
    });
  }

  // ---------------------------------------------------------- böğürme
  // Tek boğazdan çıkar, sonra kumullar ve fırtına duvarı onu geç, boğuk ve yandan geri verir
  function roar(source, own, now) {
    const size = bulk(source.radius);
    const variant = Math.floor(random() * RECIPES.roar.variants);
    const rate = (1.03 - 0.3 * size) * (0.96 + random() * 0.08);
    const at = own ? { level: 1, pan: 0, low: 0, distance: 0 } : hear(source.x, source.z, 260);
    const wait = own ? 0.02 : at.distance / WAVE_SPEED;
    const common = { variant, rate, own };
    if (own) {
      hush(0.4, 3.6, 1.6, 0.12);
      nextCall = Math.max(nextCall, now + 22);
      shot('roar', { ...common, gain: 0.62, delay: wait, echo: 0.45 });
      shot('shiver', { gain: 0.12, rate: 0.95 - 0.2 * size, delay: 0.25 });
    } else later(wait, (delay) => shot('roar', { ...common, gain: 0.45 * at.level, pan: at.pan, low: at.low, delay, echo: 0.5 }));
    let side = random() < 0.5 ? -1 : 1;
    for (const [after, amount, low] of ROAR_ECHOES) {
      const late = after * (0.9 + 0.2 * random()) + wait;
      const pan = side * (0.45 + 0.35 * random());
      side = -side;
      later(late, (delay) => shot('roar', { ...common, rate: rate * (0.985 + random() * 0.015), gain: 0.62 * amount * at.level, pan, low, delay, echo: 0.5 }));
    }
    // Ara sıra uzaktan biri karşılık verir
    if (!own || now < nextAnswer || random() > 0.35) return;
    const others = (lastState?.creatures || []).filter((c) => c.alive && c.id !== source.id).map((c) => ({ c, ...hear(c.x, c.z, 320) })).filter((f) => f.distance > 180);
    if (!others.length) return;
    nextAnswer = now + 18;
    const { c } = others[Math.floor(random() * others.length)];
    later(6.4 + random() * 2.5, (delay) => {
      const far = hear(c.x, c.z, 320);
      shot('roar', { gain: 0.1 + 0.2 * far.level, rate: (0.9 - 0.26 * bulk(c.radius)) * (0.96 + random() * 0.08), pan: far.pan, low: 260 + far.low * 0.35, echo: 0.7, delay, own: false });
    });
  }

  // ---------------------------------------------------------- dış arayüz
  const ready = () => unlocked && graph !== null && !failed;
  // Bağlam `resume`dan sonra kısa bir an daha "suspended" görünür; o andaki olaylar kaybolmasın
  const audible = () => given || ctx.state === 'running' || (!document.hidden && performance.now() - unlockedAt < 1200);

  let held = false;
  function onVisibility() {
    if (!unlocked) return;
    if (document.hidden || held) ctx.suspend?.().catch(() => {});
    else ctx.resume?.().catch(() => {});
  }

  function applyOutput() {
    if (!graph) return;
    const { gain } = graph.muteGain;
    if (unlocked) glide(gain, outLevel(), 0.06);
    else {
      gain.value = outLevel();
      lastValue.set(gain, gain.value);
    }
  }

  open();
  if (!given) {
    onVolume((value) => {
      volume = value;
      applyOutput();
    });
  }

  return {
    // Duraklatma: bütün sesler olduğu yerde donar
    pause(on) {
      held = on;
      onVisibility();
    },

    // Bir kullanıcı hareketinin içinde çağrılır
    unlock() {
      if (failed || given) return;
      if (!unlocked) unlockedAt = performance.now();
      unlocked = true;
      if (ctx.state !== 'running' && !document.hidden) ctx.resume()?.catch?.(() => {});
    },

    setMuted(value) {
      muted = !!value;
      applyOutput();
    },

    // 0-100. Oyunda düzeyi volume.js bildirir; bu giriş hoparlörsüz ölçüm içindir
    setVolume(value) {
      volume = clamp(value, 0, 100);
      applyOutput();
    },

    update(dt, { player, camera, state, lightning = 0 } = {}) {
      if (!ready()) return;
      updateThunder(lightning, ctx.currentTime); // çakış bir kareden kısa sürebilir
      runPending();
      controlClock += dt || 0;
      if (controlClock < CONTROL_STEP) return;
      controlClock %= CONTROL_STEP;
      const rider = player && player.alive !== false ? player : null;
      if (rider) riderId = rider.id;
      lastState = state;
      placeListener(camera, rider);
      updateRide(rider);
      updateStorm(rider);
      updateNeighbours(state, rider);
      updateHorizon(ctx.currentTime);
      updateCalls(state, rider, ctx.currentTime);
      playPad();
    },

    event(event, { player } = {}) {
      if (!ready() || !event || !audible()) return;
      const own = event.id === (player ? player.id : riderId);
      const now = ctx.currentTime;

      if (event.type === 'eat') {
        if (!own) return;
        mouth = Math.min(9, mouth + Math.sqrt(Math.max(0, event.value || 0)));
        return;
      }

      if (event.type === 'skim' && own) {
        // Yanından geçen dev gövdenin rüzgârı ve ince bir kristal
        shot('spray', { gain: 0.2, rate: 1.15, echo: 0.1 });
        shot('crystal', { gain: 0.05, rate: degree(event.chain) * 0.62, delay: 0.05, echo: 0.35 });
        return;
      }
      if (event.type === 'geyser-warn' || event.type === 'geyser') {
        farQuake(event, event.type === 'geyser' ? 1 : 0.3, 26, event.type === 'geyser' ? 'breach' : 'dive');
        return;
      }
      if (['scare', 'crown', 'finish', 'geyser-reach'].includes(event.type)) return;

      if (event.type === 'roar') {
        const source = own && player ? player : lastState?.creatures?.find((c) => c.id === event.id);
        roar({ id: event.id, x: event.x, z: event.z, radius: source?.radius }, own, now);
        return;
      }

      const radius = own && player ? player.radius : lastState?.creatures?.find((c) => c.id === event.id)?.radius;
      const size = bulk(radius);
      const strength = clamp(event.strength ?? 0.6, 0, 1);
      if (event.type === 'spawn') {
        if (!own) return;
        nextCall = now + 13 + random() * 9;
        nextStride = now + 9 + random() * 8;
        strideLeft = 0;
        shot('spray', { gain: 0.3, rate: 0.6, echo: 0.2 });
        shot('tail', { gain: 0.3, rate: 0.9, bus: 'direct' });
      } else if (event.type === 'death') {
        const at = own ? { level: 1, pan: 0, low: 0 } : hear(event.x, event.z, 190);
        const wait = own ? 0 : at.distance / WAVE_SPEED;
        if (own) {
          hush(0.02, 1.4, 1.2);
          shot('impact', { gain: 0.75, rate: 0.86 * (1 - 0.28 * size), delay: 0.05, echo: 0.2, bus: 'direct' });
          shot('tail', { gain: 0.55, rate: 0.85, delay: 0.2, bus: 'direct' });
        }
        if (wait < FAR_QUAKE / WAVE_SPEED) {
          const fall = (delay) => shot('collapse', { gain: at.level * (own ? 0.7 : 0.75), rate: (own ? 0.86 : 0.95) * (1 - 0.28 * size), pan: at.pan, low: at.low, echo: 0.25, delay, own });
          if (own) fall(0.06);
          else later(wait, fall);
        }
        if (player && !own && event.killerId === player.id) {
          // Kırış ödülü: aynı diziden yükselen üç kristal
          [0, 2, 5].forEach((d, i) => shot('crystal', { gain: 0.09, rate: degree(d) * 0.62, delay: 0.12 + i * 0.16, echo: 0.4 }));
        }
      } else if (!own) {
        if (event.type === 'slam' || event.type === 'breach' || event.type === 'dive') farQuake(event, event.type === 'dive' ? 0.4 : strength, radius, event.type);
      } else if (event.type === 'slam') {
        ownQuake(strength, size, now);
      } else if (event.type === 'dive') {
        shot('swallow', { gain: 0.6, rate: 0.95 * (1 - 0.28 * size), echo: 0.08 });
        shot('sandrain', { gain: 0.14, rate: 0.8 * (1 - 0.28 * size), delay: 0.2 });
      } else if (event.type === 'breach') {
        const slow = 1 - 0.28 * size;
        lastSlam = now;
        hush(0.12, 0.3, 0.6);
        shot('burst', { gain: 0.45 + 0.4 * strength, rate: (1.02 - 0.14 * strength) * slow, delay: 0.03, echo: 0.2 });
        shot('sandrain', { gain: 0.2 + 0.18 * strength, rate: 0.9 * slow, delay: 0.35 });
      }
    },

    // Yalnızca deneme sayfası için
    stats: () => ({ state: ctx?.state ?? 'yok', failed, voices, voicesPeak, voicesTotal, played: { ...played }, pending: pending.length, dread, mouth, effort, buffers: Object.values(buffers).flat().length }),
  };
}
