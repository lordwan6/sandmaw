// Vektör amblemler: Sandmaw yazısı ve kabuk (skin) plakaları. Hepsi kodla çizilir.
import { GLYPHS } from './glyphs.js';

const NS = 'http://www.w3.org/2000/svg';

export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

export const hex = (n) => `#${(n >>> 0).toString(16).padStart(6, '0')}`;

export function applySkin(element, skin) {
  element.style.setProperty('--shell', hex(skin.shell));
  element.style.setProperty('--trim', hex(skin.trim));
  element.style.setProperty('--belly', hex(skin.belly));
  element.style.setProperty('--glow', hex(skin.glow));
}

// ---------------------------------------------------------------- yazı amblemi
// Harfler, kumdan çıkan bir sırtın kavsine göre bükülür: ortada yüksek, uçlarda alçak.

const WORD = 'SANDMAW';
const GAP = 9;
const FLOOR = 150; // SVG'de taban çizgisinin y'si
const widthOf = (text, gap) => [...text].reduce((sum, c) => sum + GLYPHS[c].w + gap, -gap);
const wordWidth = widthOf(WORD, GAP);
const totalWidth = wordWidth + 11;

const arch = (t) => Math.sin(Math.PI * Math.min(1, Math.max(0, t)) ** 0.88) ** 0.85 || 0;
const topAt = (x) => 58 + 50 * arch(x / wordWidth);
const baseAt = (x) => 9 * (2 * (x / wordWidth) - 1) ** 2;

function warp(x, y) {
  const base = baseAt(x);
  const height = base + (y / 70) * (topAt(x) - base);
  return [x + height * 0.1, FLOOR - height];
}

function warpedPath(flat, offsetX) {
  let d = '';
  for (let i = 0; i < flat.length; i += 2) {
    const j = (i + 2) % flat.length;
    const [ax, ay, bx, by] = [flat[i] + offsetX, flat[i + 1], flat[j] + offsetX, flat[j + 1]];
    const steps = Math.max(1, Math.ceil(Math.abs(bx - ax) / 5));
    for (let s = 0; s < steps; s++) {
      const [px, py] = warp(ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps);
      d += `${d ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`;
    }
  }
  return `${d}Z`;
}

const band = (x, w, y0, y1) => warpedPath([x - 6, y0, x - 6, y1, x + w + 6, y1, x + w + 6, y0], 0);

export function createWordmark() {
  const defs = svg('defs');
  const letters = svg('g');

  let x = 0;
  [...WORD].forEach((char, i) => {
    const g = GLYPHS[char];
    const d = [...g.o, ...(g.h || [])].map((c) => warpedPath(c, x)).join('');
    const clip = svg('clipPath', { id: `kk-wm-${i}` }, svg('path', { d, 'clip-rule': 'evenodd' }));
    defs.append(clip);
    const plates = svg('g', { 'clip-path': `url(#kk-wm-${i})` });
    // Üst üste binen üç plaka: her plakanın alt dudağı vurgu renginde, altı gölgeli.
    for (const y of [24, 47]) {
      plates.append(
        svg('path', { class: 'shade', d: band(x, g.w, y - 7, y) }),
        svg('path', { class: 'lip', d: band(x, g.w, y, y + 2.6) }),
      );
    }
    plates.append(svg('path', { class: 'sun', d: band(x, g.w, 66.5, 71) }));
    letters.append(
      svg(
        'g',
        { class: 'kk-wm-letter', style: `--i:${i}` },
        svg('path', { class: 'edge', d }),
        svg('path', { class: 'face', d, 'fill-rule': 'evenodd' }),
        plates,
      ),
    );
    x += g.w + GAP;
  });

  // Harflerin dibini örten kumul. Kırpma yolu, doğuş hareketinde kumun altını gizler.
  const right = totalWidth + 26;
  const crest = `M-30 ${FLOOR + 5}C20 ${FLOOR - 7} 62 ${FLOOR - 13} 112 ${FLOOR - 4}S196 ${FLOOR + 4} 244 ${FLOOR - 6}S384 ${FLOOR - 14} ${right} ${FLOOR + 5}`;
  const belly = `C${right - 70} ${FLOOR + 17} ${right - 170} ${FLOOR + 14} 190 ${FLOOR + 15}S30 ${FLOOR + 14} -30 ${FLOOR + 5}Z`;
  defs.append(
    svg('clipPath', { id: 'kk-wm-ground' }, svg('path', { d: `M-60 -40H${right + 40}V${FLOOR + 6}H-60Z` })),
  );
  const lee = `M30 ${FLOOR + 10}C110 ${FLOOR + 3} 170 ${FLOOR + 12} 240 ${FLOOR + 5}S360 ${FLOOR - 2} ${right - 10} ${FLOOR + 5}`;
  const dune = svg(
    'g',
    {},
    svg('path', { class: 'kk-wm-dune', d: crest + belly }),
    svg('path', { class: 'kk-wm-lee', d: `${lee}C${right - 70} ${FLOOR + 17} ${right - 170} ${FLOOR + 14} 190 ${FLOOR + 15}S60 ${FLOOR + 14} 30 ${FLOOR + 10}Z` }),
    svg('path', { class: 'kk-wm-crest', d: crest }),
  );

  return svg(
    'svg',
    { class: 'kk-wordmark', viewBox: `-34 0 ${totalWidth + 66} 170`, role: 'img', 'aria-label': 'Sandmaw' },
    defs,
    svg('g', { 'clip-path': 'url(#kk-wm-ground)' }, letters),
    dune,
  );
}

// ---------------------------------------------------------------- kabuk plakası
export function createPlate() {
  const node = svg('svg', { class: 'kk-plate', viewBox: '0 10 100 58', 'aria-hidden': 'true' });
  node.append(svg('path', { class: 'belly', d: 'M7 44H92Q90 60 74 60H22Q8 59 7 44Z' }));
  for (let i = 0; i < 4; i++) {
    const x = 6 + i * 19;
    node.append(
      svg('path', { class: 'shell', d: `M${x} 26Q${x + 12} 19 ${x + 25} 20Q${x + 35} 34 ${x + 27} 50Q${x + 14} 53 ${x} 49Q${x + 7} 37 ${x} 26Z` }),
      svg('path', { class: 'lip', d: `M${x} 26Q${x + 7} 37 ${x} 49` }),
    );
  }
  return node;
}

// ---------------------------------------------------------------- küçük simgeler
export function icon(name) {
  const paths = {
    // Kızıltuz: rüzgârda savrulan tuz taneleri
    tuz: ['M5.5 5L9.5 8L7 13.5L2 11Z', 'M10.5 1.5L13.5 3.2L12 6.4L9.4 4.6ZM12 9L15 10L13.6 12.8L11 12ZM3.4 1.6L5.4 2.6L4.4 4.4L2.6 3.6Z'],
    crack: ['M2 3H7L5.6 6.6L8 8.6L6 13H2Z', 'M9 3H14V13H8.4L10.6 8.2L8 6.2Z'],
    storm: ['M2 5.2Q5 2.6 8 5.2T14 5.2V7Q11 9.4 8 7T2 7Z', 'M2 10.2Q5 7.6 8 10.2T14 10.2V12Q11 14.4 8 12T2 12Z'],
    pause: ['M3 2.5H6.6V13.5H3Z', 'M9.4 2.5H13V13.5H9.4Z'],
    sound: ['M2 6H5L9 2.5V13.5L5 10H2Z', 'M11 5.5Q13 8 11 10.5M12.8 3.6Q16 8 12.8 12.4'],
    muted: ['M2 6H5L9 2.5V13.5L5 10H2Z', 'M11 6L15 10M15 6L11 10'],
  };
  const lines = name === 'sound' || name === 'muted';
  const node = svg('svg', { class: `kk-icon kk-icon-${name}`, viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  node.append(svg('path', { d: paths[name][0], fill: 'currentColor' }));
  node.append(
    svg('path', lines ? { d: paths[name][1], class: 'line', fill: 'none' } : { d: paths[name][1], fill: 'currentColor' }),
  );
  return node;
}
