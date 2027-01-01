// Yuvarlak mini harita. Oyuncu ortadadır ve baktığı yön hep yukarıdır:
// haritada soldaki damar için sola, sağdaki için sağa çekilir.
import { SKINS, WORLD } from '../config.js';
import { GEYSER } from '../sim/tuning.js';
import { hex } from './emblem.js';
import { createSaltMap } from './saltmap.js';

const VIEW = 450; // m, haritanın yarıçapı
const BURIED = 0.8; // düğüm bu değerin üstünde tamamen kum altındadır
const INK = '#141b42';
const CLOTH = '#222d62';
const BONE = '#fbf3df';
const SALT_MARK = '#ff7a5c';
const TILE = 170; // m, rüzgâr izi dokusunun kenarı

// Yaratıklar ışıma renkleriyle çizilir; kızıl ışıma kızıltuzla karışacağı için kabuk rengine döner.
const STROKES = SKINS.map((s) => {
  const [r, g, b] = [s.glow >> 16, (s.glow >> 8) & 255, s.glow & 255];
  return r > 200 && g < 120 && b < 120 ? '#cfc09c' : hex(s.glow);
});

export function createMinimap() {
  const canvas = document.createElement('canvas');
  canvas.className = 'kk-map';
  const ctx = canvas.getContext('2d');
  const salt = createSaltMap();
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const wind = windPattern();
  let size = 0;
  let marks = [];
  let markClock = 0;

  const measure = (width) => {
    const next = Math.round(width * Math.min(2, window.devicePixelRatio || 1));
    if (next && next !== size) size = canvas.width = canvas.height = next;
  };
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((list) => measure(list[0].contentRect.width));
  observer?.observe(canvas);

  // Dünyaya sabit rüzgâr izleri: harita kayarken hareketi okutur
  function windPattern() {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 96;
    const c = tile.getContext('2d');
    c.strokeStyle = 'rgba(251,243,223,0.11)';
    c.lineWidth = 2.4;
    for (let i = -1; i <= 4; i++) {
      c.beginPath();
      for (let x = -4; x <= 100; x += 4) c.lineTo(x, i * 24 + 12 + Math.sin((x / 96) * Math.PI * 2) * 5);
      c.stroke();
    }
    const pattern = ctx.createPattern(tile, 'repeat');
    pattern.setTransform(new DOMMatrix().rotate((WORLD.windAngle * 180) / Math.PI + 90).scale(TILE / 96));
    return pattern;
  }

  function drawStorm(player, arenaRadius) {
    if (Math.hypot(player.x, player.z) + VIEW * 1.05 < arenaRadius) return;
    ctx.beginPath();
    ctx.arc(0, 0, arenaRadius + 2 * VIEW + 400, 0, Math.PI * 2);
    ctx.arc(0, 0, arenaRadius, 0, Math.PI * 2, true);
    ctx.fillStyle = '#b98a55';
    ctx.fill();
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(255,232,190,0.55)';
    for (let ring = 0; ring < 6; ring++) {
      const radius = arenaRadius + 34 + ring * 62;
      ctx.setLineDash([60 + ring * 14, 46 + ring * 9]);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = BONE;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.arc(0, 0, arenaRadius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Gövdeyi yüzeydeki ve gömülü parçalara ayırıp iki ayrı yol olarak çizer
  function drawBody(c, color, px, own) {
    const nodes = Math.min(c.nodeCount | 0, (c.spine?.length || 0) / 3);
    const width = Math.max(c.radius * 2, (own ? 4 : 2.8) * px);
    if (nodes < 2) return;
    const step = Math.max(1, Math.ceil((3 * px) / Math.max(0.1, c.spacing)));
    const open = new Path2D();
    const buried = new Path2D();
    let anyOpen = false;
    let anyBuried = false;
    let last = null;
    for (let i = 0; i < nodes; i += step) {
      const next = Math.min(nodes - 1, i + step);
      if (next === i) break;
      const under = (c.bury ? c.bury[i] : 0) > BURIED;
      const path = under ? buried : open;
      if (last !== under) path.moveTo(c.spine[i * 3], c.spine[i * 3 + 2]);
      path.lineTo(c.spine[next * 3], c.spine[next * 3 + 2]);
      last = under;
      if (under) anyBuried = true;
      else anyOpen = true;
    }
    if (anyBuried && (own || anyOpen)) {
      ctx.globalAlpha = own ? 0.5 : 0.38;
      ctx.lineCap = 'butt';
      ctx.setLineDash([4 * px, 4 * px]);
      ctx.strokeStyle = color;
      ctx.lineWidth = width * 0.6;
      ctx.stroke(buried);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.lineCap = 'round';
    }
    if (!anyOpen) return;
    ctx.strokeStyle = INK;
    ctx.lineWidth = width + 3 * px;
    ctx.stroke(open);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(open);
  }

  // Tamamen dalmış yaratık: yalnızca kum kabartısının halkaları
  function drawRipple(c, color, px, time) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6 * px;
    for (let i = 0; i < 2; i++) {
      const t = still?.matches ? 0.35 + i * 0.4 : (time * 0.55 + i * 0.5) % 1;
      ctx.globalAlpha = 0.5 * (1 - t);
      ctx.beginPath();
      ctx.arc(c.x, c.z, (3 + 9 * t) * px, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Püskürme: kabarırken içe çekilen halkalar, fışkırınca dolu göz
  function drawGeyser(g, px, time) {
    const near = still?.matches ? 0.5 : (time * 0.8) % 1;
    ctx.strokeStyle = SALT_MARK;
    ctx.lineWidth = 2.2 * px;
    ctx.beginPath();
    ctx.arc(g.x, g.z, GEYSER.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.8 * near;
    ctx.beginPath();
    ctx.arc(g.x, g.z, GEYSER.radius * (g.phase === 'warn' ? 2.4 - 1.4 * near : 1 + 0.8 * near), 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Kum kralının başı üstünde küçük taç; ekrana göre dik durur
  function drawCrown(c, player, unit, r, scale, turn) {
    const dx = (c.x - player.x) * scale;
    const dz = (c.z - player.z) * scale;
    const x = dx * Math.cos(turn) - dz * Math.sin(turn);
    const y = dx * Math.sin(turn) + dz * Math.cos(turn);
    if (Math.hypot(x, y) > r * 0.96) return;
    ctx.setTransform(unit, 0, 0, unit, r + x, r + y - 9 * unit);
    ctx.beginPath();
    for (const [a, b] of [[-6, 3], [-7, -4], [-3, -1], [0, -6], [3, -1], [7, -4], [6, 3]]) ctx.lineTo(a, b);
    ctx.closePath();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = '#ffd36b';
    ctx.fill();
  }

  // Görüş dışındaki şeyin yönünü kenarda gösteren ok
  function drawArrow(x, z, s, color, player, unit, r, turn) {
    ctx.setTransform(unit, 0, 0, unit, r, r);
    ctx.rotate(Math.atan2(z - player.z, x - player.x) + turn);
    ctx.translate(97, 0);
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s * 0.7, s);
    ctx.lineTo(-s * 0.2, 0);
    ctx.lineTo(-s * 0.7, -s);
    ctx.closePath();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
  }

  return {
    element: canvas,
    draw(state, player, arenaRadius, dt) {
      if (!player) return;
      if (!size) measure(canvas.clientWidth);
      if (!size) return;
      const time = state.time || 0;
      const r = size / 2;
      const unit = size / 220;
      const scale = r / VIEW;
      const px = unit / scale; // bir harita biriminin metre karşılığı
      const turn = -player.heading - Math.PI / 2;

      const fresh = salt.update(state.salt, dt);
      markClock -= dt;
      if (fresh || markClock <= 0) {
        markClock = 0.5;
        marks = salt.nearestRich(player.x, player.z, VIEW * 0.98, 3);
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = CLOTH;
      ctx.fillRect(0, 0, size, size);
      ctx.translate(r, r);
      ctx.rotate(turn);
      ctx.scale(scale, scale);
      ctx.translate(-player.x, -player.z);
      ctx.fillStyle = wind;
      ctx.fillRect(player.x - VIEW * 1.5, player.z - VIEW * 1.5, VIEW * 3, VIEW * 3);

      if (salt.size) {
        const pulse = still?.matches ? 0.75 : 0.72 + 0.28 * Math.sin(time * 1.7);
        const half = salt.size / 2;
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = pulse;
        ctx.drawImage(salt.glow, -half, -half, salt.size, salt.size);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.72 + 0.28 * pulse;
        ctx.drawImage(salt.fine, -half, -half, salt.size, salt.size);
        ctx.globalAlpha = 1;
      }

      drawStorm(player, arenaRadius);
      const { geyser } = state;
      if (geyser) drawGeyser(geyser, px, time);

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const c of state.creatures) {
        if (!c.alive || c === player) continue;
        if (Math.hypot(c.x - player.x, c.z - player.z) > VIEW + c.length) continue;
        const color = STROKES[c.skin] || BONE;
        drawBody(c, color, px, false);
        if ((c.depth || 0) > 0.6) {
          drawRipple(c, color, px, time);
        } else {
          ctx.fillStyle = BONE;
          ctx.beginPath();
          ctx.arc(c.x, c.z, Math.max(c.radius * 0.8, 1.9 * px), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      drawBody(player, BONE, px, true);

      // Oyuncu imi ekrana sabittir: hep ortada, hep yukarı bakar
      ctx.setTransform(unit, 0, 0, unit, r, r);
      ctx.beginPath();
      ctx.moveTo(0, -13);
      ctx.lineTo(8, 5);
      ctx.lineTo(0, 1.5);
      ctx.lineTo(-8, 5);
      ctx.closePath();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.4;
      ctx.stroke();
      ctx.fillStyle = (player.depth || 0) > 0.6 ? '#aeb6df' : BONE;
      ctx.fill();

      // Görüş dışındaki zengin damarların yönü
      for (const mark of marks) {
        const near = 1 - Math.min(1, (mark.distance - VIEW) / 900);
        drawArrow(mark.x, mark.z, 5 + 4 * near, SALT_MARK, player, unit, r, turn);
      }
      if (geyser && Math.hypot(geyser.x - player.x, geyser.z - player.z) > VIEW) {
        const beat = still?.matches ? 1 : 1 + 0.25 * Math.sin(time * 7);
        drawArrow(geyser.x, geyser.z, 10 * beat, '#ffd36b', player, unit, r, turn);
      }
      const king = state.crown >= 0 && state.creatures.find((c) => c.id === state.crown && c.alive);
      if (king) drawCrown(king, player, unit, r, scale, turn);
    },
    dispose() {
      observer?.disconnect();
    },
  };
}
