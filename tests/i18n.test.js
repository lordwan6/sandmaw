import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BOT_NAMES_EN, EN } from '../src/i18n.js';
import { BOT_NAMES } from '../src/sim/bots.js';
import { SKINS } from '../src/config.js';
import { GOALS } from '../src/progress.js';
import { PANEL_TEXTS } from '../src/ui/panels.js';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const holes = (text) => (text.match(/\{\d\}/g) || []).sort().join();

test('arayüzdeki her yazının İngilizcesi var', () => {
  const used = [...SKINS.map((skin) => skin.name), ...GOALS.map((goal) => goal.text), ...PANEL_TEXTS];
  for (const file of ['ui/index.js', 'ui/panels.js', 'main.js']) for (const [, text] of read(file).matchAll(/\bt\('([^']+)'/g)) used.push(text);
  for (const [, list] of read('ui/hints.js').matchAll(/(?:text|touch): (\[.*?\])(?:,? touch|,? \})/g)) {
    for (const [, text] of list.matchAll(/'([^']+)'/g)) if (!/^(A|D|E|Shift)$/.test(text)) used.push(text);
  }
  // t() dışında kalmış Türkçe yazı olmasın (dil düğmesindeki 'Türkçe' hariç)
  const code = read('ui/index.js').replace(/\/\/.*$/gm, '').replace(/\bt\('[^']*'/g, '');
  assert.deepEqual((code.match(/'[^'\n]*'/g) || []).filter((text) => text !== "'Türkçe'" && (EN[text.slice(1, -1)] || /[çğışöüÇĞİŞÖÜ]/.test(text))), []);
  assert.ok(used.length > 60, `yalnızca ${used.length} yazı bulundu`);
  assert.deepEqual(used.filter((text) => !EN[text]), []);
});

test('çevirilerde boşluklar aynı, bot adları tekil', () => {
  for (const [tr, en] of Object.entries(EN)) assert.equal(holes(en), holes(tr), tr);
  assert.equal(new Set(BOT_NAMES_EN).size, BOT_NAMES.length);
});
