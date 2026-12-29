// Sandmaw — modülleri birleştirir ve oyun döngüsünü çalıştırır.
import * as THREE from 'three';
import { WORLD, CREATURE, ROAR } from './config.js';
import { createHeightfield } from './world/heightfield.js';
import { createWorld } from './world/index.js';
import { createSim } from './sim/index.js';
import { createCreatureView } from './creature/index.js';
import { createUI } from './ui/index.js';
import { createAudio } from './audio/index.js';
import { createChaseCamera } from './camera.js';
import { createInput } from './input.js';
import { BOT_NAMES_EN, lang, t } from './i18n.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('sahne');
const loading = document.getElementById('yukleme');
document.documentElement.lang = lang;
loading.textContent = t('Kumlar seriliyor…');

async function start() {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  // Ekran kartı bağlamı koparsa GPU'da üretilen dokular geri gelmez: temiz yeniden başlat
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    renderer.setAnimationLoop(null);
    const note = document.createElement('button');
    note.textContent = t('Ekran kartı bağlantısı koptu. Yeniden başlatmak için tıkla.');
    note.style.cssText =
      'position:fixed;inset:0;border:0;background:#c99a62;color:#2b1a10;font:600 18px/1.5 system-ui;cursor:pointer;z-index:99';
    note.onclick = () => location.reload();
    document.body.append(note);
    note.focus();
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 4200);

  const heightfield = createHeightfield();
  const { heightAt, normalAt } = heightfield;
  const world = createWorld({
    renderer,
    scene,
    heightfield,
    arenaRadius: WORLD.arenaRadius,
    quality: params.get('kalite') === 'dusuk' ? 'low' : 'high',
  });
  const sim = createSim({
    seed: params.has('tohum') ? Number(params.get('tohum')) : (Math.random() * 1e9) | 0,
    heightAt,
    arenaRadius: WORLD.arenaRadius,
    names: lang === 'en' ? BOT_NAMES_EN : undefined,
  });
  const creatures = await createCreatureView({
    scene,
    heightAt,
    normalAt,
    sunDirection: world.sunDirection,
    maxCreatures: CREATURE.maxCreatures,
  });

  const chase = createChaseCamera({ camera, heightAt });
  const input = createInput(canvas);
  const audio = createAudio();

  let screen = 'menu'; // menu | game | death
  let startedAt = 0;
  const lastSeen = { x: 0, y: 0, z: 0 };

  const ui = createUI({
    root: document.getElementById('arayuz'),
    onPlay: ({ name, skin }) => {
      audio.unlock();
      sim.spawnPlayer({ name, skin });
      input.setActive(true);
      chase.cut();
      startedAt = sim.state.time;
      screen = 'game';
      ui.showGame();
    },
    onMute: (muted) => audio.setMuted(muted),
    onDive: () => input.requestDive(),
    onMenu: () => {
      screen = 'menu';
    },
  });

  // --- Çözünürlük: kare süresine göre kendini ayarlar ---
  const maxRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  const fixedRatio = params.has('olcek') ? Number(params.get('olcek')) : 0;
  let ratio = fixedRatio || maxRatio;
  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  // Ekran kartının gerçek kare süresi ölçülür. Yalnızca FPS'e bakmak yanıltıcıdır:
  // tarayıcı arka planda kareleri kısınca çözünürlük boş yere düşerdi.
  const gl = renderer.getContext();
  const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let query = null;
  let queryActive = false;
  let gpuMs = 0;
  function gpuBegin() {
    if (!timerExt) return;
    if (query && !queryActive) {
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return;
      if (!gl.getParameter(timerExt.GPU_DISJOINT_EXT)) {
        const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        gpuMs = gpuMs ? gpuMs + (ms - gpuMs) * 0.1 : ms;
      }
      gl.deleteQuery(query);
      query = null;
    }
    query = gl.createQuery();
    gl.beginQuery(timerExt.TIME_ELAPSED_EXT, query);
    queryActive = true;
  }
  function gpuEnd() {
    if (!queryActive) return;
    gl.endQuery(timerExt.TIME_ELAPSED_EXT);
    queryActive = false;
  }

  let fps = 60;
  let sampleTime = 0;
  let sampleFrames = 0;
  let calm = 0;
  let samples = 0;
  function adapt(rawDt) {
    if (rawDt > 0.25) return; // sekme arkadaydı
    sampleTime += rawDt;
    sampleFrames++;
    if (sampleTime < 1) return;
    fps = sampleFrames / sampleTime;
    sampleTime = 0;
    sampleFrames = 0;
    if (++samples <= 3) {
      gpuMs = 0; // açılıştaki gölgelendirici derlemeleri ölçümü şişirir
      return;
    }
    if (fixedRatio) return;
    const slow = timerExt ? gpuMs > 13.5 : fps < 50;
    const roomy = timerExt ? gpuMs < 9 : fps > 58;
    if (slow && ratio > 0.6) {
      ratio = Math.max(0.6, ratio * 0.88);
      calm = 0;
      resize();
    } else if (roomy && ratio < maxRatio && ++calm > 4) {
      ratio = Math.min(maxRatio, ratio * 1.08);
      calm = 0;
      resize();
    }
  }

  const byId = (id) => sim.state.creatures.find((c) => c.id === id && c.alive);

  function rankOf(creature) {
    let rank = 1;
    for (const c of sim.state.creatures) {
      if (c !== creature && c.alive && c.score > creature.score) rank++;
    }
    return rank;
  }

  // Yer sarsıntısı kumda yol alır: uzaktaki çakılma gecikerek ve zayıflayarak ulaşır
  const quakes = [];
  const QUAKE_SPEED = 150; // m/s
  function quake(e, power, playerId) {
    const radius = sim.state.creatures.find((c) => c.id === e.id)?.radius ?? CREATURE.radius(CREATURE.startMass);
    world.shock?.(e.x, e.y, e.z, power, radius);
    const own = e.id === playerId;
    const d = own ? 0 : Math.hypot(e.x - lastSeen.x, e.z - lastSeen.z);
    const v = power * Math.max(0, 1 - d / (240 + radius * 16));
    if (v > 0.03) quakes.push({ wait: d / QUAKE_SPEED, v, own });
  }
  function runQuakes(dt) {
    for (let i = quakes.length - 1; i >= 0; i--) {
      const q = quakes[i];
      q.wait -= dt;
      if (q.wait > 0) continue;
      if (q.own) chase.addImpact(q.v);
      // Sarsıntı kamerada karesiyle işler; kök almazsak uzak düşüşler hissedilmez
      else chase.addShake(Math.sqrt(q.v) * 0.6);
      quakes.splice(i, 1);
    }
  }

  function handleEvent(e, playerId) {
    ui.event(e);
    audio.event(e, { player: byId(playerId) ?? null });
    if (e.type === 'slam' || e.type === 'breach') {
      const power = 0.35 + (e.strength ?? 0.5) * 0.65;
      world.burst(e.x, e.y, e.z, power);
      quake(e, power, playerId);
    } else if (e.type === 'dive') {
      world.burst(e.x, e.y, e.z, 0.45);
      quake(e, 0.35, playerId);
    } else if (e.type === 'death') {
      world.burst(e.x, e.y, e.z, 1);
      quake(e, 0.9, playerId);
      if (e.id === playerId && screen === 'game') {
        const me = sim.state.creatures.find((c) => c.id === e.id);
        screen = 'death';
        input.setActive(false);
        setFar(false);
        chase.addShake(1);
        ui.showDeath({
          score: me?.score ?? 0,
          rank: me ? rankOf(me) : 0,
          kills: me?.kills ?? 0,
          seconds: sim.state.time - startedAt,
          killerName: e.killerName ?? '',
          reason: e.reason,
        });
      }
    }
  }

  const frameArgs = { camera, focus: { x: 0, z: 0 }, creatures: sim.state.creatures, time: 0, salt: null };
  const uiArgs = { arenaRadius: WORLD.arenaRadius, fps: 60 };
  const audioArgs = { player: null, camera, state: sim.state };

  const simInput = { turn: 0, dive: 0, boost: false };
  let farView = false;
  function setFar(on) {
    if (on === farView) return;
    farView = on;
    ui.setFarView?.(on);
  }

  // E: böğürme. Ses, ağız ve hafif sarsıntı; oynanışa etkisi yoktur
  let roarWait = 0;
  function runRoar(dt, player, playing) {
    roarWait = Math.max(0, roarWait - dt);
    if (!input.takeRoar() || !playing || !player || roarWait > 0) return;
    roarWait = ROAR.cooldown;
    audio.event({ type: 'roar', id: player.id, x: player.x, y: player.y, z: player.z }, { player });
    creatures.roar?.(player.id);
    chase.addShake(0.42);
  }

  function step(dt) {
    gpuBegin();
    const { state } = sim;
    const playerId = state.playerId;
    const playing = screen === 'game';
    simInput.turn = playing ? input.turn : 0;
    simInput.boost = playing && input.boost;
    simInput.dive = playing ? input.takeDive(byId(playerId)?.diving ?? false) : 0;
    sim.step(dt, simInput);
    for (const e of sim.drainEvents()) handleEvent(e, playerId);

    runQuakes(dt);

    const player = byId(state.playerId);
    runRoar(dt, player, playing);
    creatures.update(dt, state, camera);

    let subject = player;
    if (screen === 'game' && player) {
      setFar(input.far);
      chase.chase(dt, player, creatures, farView);
    } else {
      if (screen === 'menu') {
        subject = state.creatures.find((c) => c.alive);
        if (subject) Object.assign(lastSeen, { x: subject.x, y: subject.y, z: subject.z });
      }
      chase.orbit(dt, lastSeen.x, lastSeen.y, lastSeen.z);
    }
    if (player) {
      lastSeen.x = player.x;
      lastSeen.y = player.y;
      lastSeen.z = player.z;
    }

    frameArgs.focus.x = lastSeen.x;
    frameArgs.focus.z = lastSeen.z;
    frameArgs.creatures = state.creatures;
    frameArgs.time = state.time;
    frameArgs.salt = state.salt;
    world.update(dt, frameArgs);

    uiArgs.fps = fps;
    ui.update(dt, state, uiArgs);
    audioArgs.player = player ?? null;
    audioArgs.state = state;
    audioArgs.lightning = world.lightning ?? 0;
    audio.update(dt, audioArgs);
    renderer.render(scene, camera);
    gpuEnd();
  }

  ui.showMenu();
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const raw = Math.max(0, (now - last) / 1000);
    last = now;
    adapt(raw);
    step(Math.min(raw, 0.05));
  });

  // Geliştirme ve otomatik testler için
  window.__sandmaw = { sim, renderer, scene, camera, world, step, input, get fps() { return fps; }, get ratio() { return ratio; }, get gpuMs() { return gpuMs; }, get screen() { return screen; } };
  loading.classList.add('bitti');
  setTimeout(() => loading.remove(), 800);
}

start().catch((err) => {
  console.error(err);
  loading.textContent = t('Oyun açılamadı: {0}', err?.message ?? err);
});
