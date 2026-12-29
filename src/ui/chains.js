// Dümen göstergesi: nefes şeridinin üst kenarında uzanan ince zincir.
// Tutamak dönülen yana kayar. Hayvan direnince zincir titrer; kızıl baklalar onun çektiği yanı,
// kemik rengi baklalar senin çektiğin yanı gösterir.
import { svg } from './emblem.js';

const REACH = 176; // tam çekişte tutamağın ortadan uzaklığı
const END = 212;
const BEND = 6 / 200 ** 2; // şeridin kavisli kenarını izler
const BASE_Y = 13;

// Ortadan x'e kadar uzanan kavis; bakla dizisi hep ortadan başladığı için
// aydınlanan parça alttaki zincirle üst üste oturur. `bow`: titreşen telin karnı.
const arc = (x, bow = 0) => `M0 ${BASE_Y}Q${(x / 2).toFixed(1)} ${(BASE_Y + bow).toFixed(2)} ${x.toFixed(1)} ${(BASE_Y + BEND * x * x).toFixed(2)}`;
const unit = (v) => Math.min(1, Math.max(-1, Number.isFinite(v) ? v : 0));

export function createChains() {
  const links = (className, d) => ['edge', 'thin', 'link', 'hole'].map((part) => svg('path', { class: `kk-chain-${part} ${className}`, d }));
  const left = links('', arc(-END));
  const right = links('', arc(END));
  const pull = links('is-buck', arc(0));
  const lit = links('is-lit', arc(0));
  const grip = svg('path', { class: 'kk-grip', d: 'M-5 -11H5L6 0L5 11H-5L-6 0Z' });
  const element = svg('svg', { class: 'kk-chains', viewBox: '-220 0 440 30', 'aria-hidden': 'true' }, ...left, ...right, ...pull, ...lit, grip);
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const draw = (paths, d) => {
    for (const path of paths) path.setAttribute('d', d);
  };
  let last = '';
  let clock = 0;

  const api = {
    element,
    set(turn, strain = 0, buck = 0, dt = 0) {
      const steer = Math.round(unit(turn) * 40) / 40;
      const drag = Math.round(unit(buck) * 40) / 40;
      const tense = Math.max(0, unit(strain));
      const shaking = tense > 0.06 && !still?.matches;
      const key = `${steer}|${drag}`;
      if (key === last && !shaking) return;
      last = shaking ? '' : key; // titreme bitince zincir düz hâline bir kez daha çizilir
      clock += dt;
      // Birbirine oturmayan iki salınım: kalın bir zincirin düzensiz sarsıntısı
      const bow = shaking ? tense * (5.5 * Math.sin(clock * 47) + 3.5 * Math.sin(clock * 71 + 1)) : 0;
      draw(left, arc(-END, -bow));
      draw(right, arc(END, bow));
      const x = steer * REACH;
      draw(pull, arc(drag * REACH, drag > 0 ? bow : -bow));
      draw(lit, arc(x, x > 0 ? bow : -bow));
      const jolt = shaking ? tense * 2 * Math.sin(clock * 59) : 0;
      const tilt = (Math.atan(2 * BEND * x) * 180) / Math.PI + jolt * 2;
      grip.setAttribute('transform', `translate(${(x + jolt).toFixed(1)} ${(BASE_Y + BEND * x * x).toFixed(1)}) rotate(${tilt.toFixed(1)})`);
    },
  };
  api.set(0);
  return api;
}
