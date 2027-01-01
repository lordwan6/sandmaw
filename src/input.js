import { settings } from './settings.js';

// Yön (sağ/sol), dal/çık ve uzak bakış. Klavye, fare ve dokunma aynı -1..1 değerine iner.
export function createInput(target) {
  const held = { left: false, right: false, far: false, boost: false };
  let press = false; // farede sol tuş basılı: hızlan
  let pointer = 0;
  let source = 'keys';
  let dive = null; // 'toggle' | 1 | -1
  let roar = false;
  let active = false;
  let touchBoost = false;
  // Oyun kolu: her karede okunur
  const pad = { turn: 0, boost: false, far: false, down: [] };
  let pausePress = false;
  let confirmPress = false;

  const HOLD = {
    KeyA: 'left', ArrowLeft: 'left',
    KeyD: 'right', ArrowRight: 'right',
    KeyC: 'far',
    ShiftLeft: 'boost', ShiftRight: 'boost',
  };
  const DIVE = { Space: 'toggle', KeyS: 1, ArrowDown: 1, KeyW: -1, ArrowUp: -1 };
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '');

  function onKeyDown(e) {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = HOLD[e.code];
    // Basılı tuşlar oyun dışında da izlenir: ölüm ekranından basılı tuşla dönünce yön kaybolmaz
    if (k) held[k] = true;
    if (!active) return;
    if (k) {
      if (k === 'left' || k === 'right') source = 'keys';
      e.preventDefault();
    } else if (e.code === 'KeyE') {
      if (!e.repeat) roar = true;
      e.preventDefault();
    } else if (e.code in DIVE) {
      if (!e.repeat) dive = DIVE[e.code];
      e.preventDefault(); // odaktaki bir düğmenin Boşluk ile tıklanmasını da önler
    }
  }
  function onKeyUp(e) {
    const k = HOLD[e.code];
    if (k) held[k] = false;
  }
  function onPointer(e) {
    if (e.pointerType === 'mouse' && Math.abs(e.movementX) + Math.abs(e.movementY) < 1) return;
    const u = (e.clientX / window.innerWidth) * 2 - 1;
    // Ortada küçük ölü bölge; ekranın ~%65'inde tam çekiş
    const a = Math.max(0, Math.abs(u) - 0.05) / 0.6;
    pointer = Math.sign(u) * Math.min(1, a * settings.steer);
    source = 'pointer';
  }
  function onPress(e) {
    if (e.pointerType === 'mouse' && e.button === 0) press = true;
    onPointer(e);
  }
  function release(e) {
    if (e.pointerType === 'mouse' && e.button === 0) press = false;
    if (e.pointerType !== 'mouse' && e.target === target) pointer = 0; // düğmeden kalkan parmak yönü bozmasın
  }
  function reset() {
    held.left = held.right = held.far = held.boost = press = touchBoost = false;
    pointer = 0;
    dive = null;
  }

  function poll() {
    pausePress = confirmPress = false;
    let found = null;
    for (const p of navigator.getGamepads?.() ?? []) if (p?.connected && p.mapping === 'standard') found ??= p;
    if (!found) {
      pad.turn = 0;
      pad.boost = pad.far = false;
      return;
    }
    const { buttons, axes } = found;
    const on = (i) => (buttons[i]?.value ?? 0) > 0.4 || !!buttons[i]?.pressed;
    const hit = (i) => {
      const was = pad.down[i];
      pad.down[i] = on(i);
      return pad.down[i] && !was;
    };
    const x = axes[0] ?? 0;
    const stick = Math.sign(x) * Math.min(1, Math.max(0, Math.abs(x) - 0.14) / 0.76);
    pad.turn = on(15) ? 1 : on(14) ? -1 : stick;
    pad.boost = on(7) || on(5) || on(2);
    pad.far = on(6) || on(4);
    const a = hit(0);
    const b = hit(1);
    confirmPress = a;
    pausePress = hit(9);
    if (!active) return;
    if (a) dive = 'toggle';
    if (b) roar = true;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', reset);
  target.addEventListener('pointermove', onPointer);
  target.addEventListener('pointerdown', onPress);
  window.addEventListener('pointerup', release);
  target.addEventListener('pointercancel', release);

  return {
    reset,
    poll,
    get pausePress() { return pausePress; },
    get confirmPress() { return confirmPress; },
    requestRoar() {
      if (active) roar = true;
    },
    holdBoost(on) {
      touchBoost = on;
    },
    setActive(on) {
      active = on;
      pointer = 0;
      press = false;
      dive = null;
      roar = false;
    },
    requestDive() {
      dive = 'toggle';
    },
    // Böğürme isteğini bir kez verir
    takeRoar() {
      const r = roar;
      roar = false;
      return r;
    },
    // Bekleyen komutu bir kez verir: 1 dal, -1 çık, 0 yok
    takeDive(isDiving) {
      const d = dive;
      dive = null;
      if (d === 'toggle') return isDiving ? -1 : 1;
      return d ?? 0;
    },
    get boost() {
      return held.boost || press || touchBoost || pad.boost;
    },
    get far() {
      return held.far || pad.far;
    },
    get turn() {
      const keys = (held.right ? 1 : 0) - (held.left ? 1 : 0);
      if (keys === 0 && pad.turn !== 0) return pad.turn;
      return source === 'keys' || keys !== 0 ? keys : pointer;
    },
  };
}
