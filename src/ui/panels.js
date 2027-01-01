// Menüden ve duraklatmadan açılan kumaş pano: hedefler, rekorlar, nasıl oynanır, ayarlar.
import { MODES, SKINS } from '../config.js';
import { t } from '../i18n.js';
import { GOALS } from '../progress.js';
import { change, settings } from '../settings.js';
import { el } from './dom.js';
import { applySkin, createPlate } from './emblem.js';

export const MODE_TEXT = {
  serbest: { name: 'Serbest sürüş', note: 'Süre yok, büyüdükçe büyü' },
  sure: { name: 'Üç dakika', note: 'Süre dolmadan en çok puan' },
  firtina: { name: 'Kapanan fırtına', note: 'Arena daralır, son kalan kazanır' },
};
export const TABS = { hedef: 'Hedefler', rekor: 'Rekorlar', nasil: 'Nasıl oynanır', ayar: 'Ayarlar' };

// [tuş yazıları], ne yapar
const KEYS = [
  [['A', 'D'], 'Yön ver. Ok tuşları, fare ya da parmak da olur.'],
  [['Boşluk'], 'Dal ya da çık. Kum altında gövdelerin altından geçersin.'],
  [['Shift'], 'Hızlan. Farenin sol tuşu da olur.'],
  [['E'], 'Böğür. Yakındaki solucanlar ürküp kaçar, dalmış olan yüzeye çıkar. Senden çok iri olanlar aldırmaz.'],
  [['C'], 'Basılı tut, uzaktan bak.'],
  [['Esc'], 'Duraklat.'],
];
const RULES = [
  'Başın bir gövdeye değerse kırılırsın. Başkasını kırmak için önüne geç, gövdene çarpsın.',
  'Bir gövdeyi değmeden sıyırırsan dayanıklılık ve kütle kazanırsın. Arka arkaya sıyırdıkça artar.',
  'Haritada halka görürsen kızıltuz püskürecek demektir. İlk yetişen doyar.',
  'Taçlı solucan kum kralıdır. Kırana fazladan kütle verir.',
];
const PAD = 'Oyun kolu: sol çubuk yön, A dal, RT hızlan, B böğür, LT uzaktan bak, Start duraklat.';

// Çeviri testi bunları denetler
export const PANEL_TEXTS = [
  ...Object.values(MODE_TEXT).flatMap((m) => [m.name, m.note]), ...Object.values(TABS), ...KEYS.map(([, text]) => text), ...RULES, PAD,
];

export function goalRow(goal) {
  const bar = el('i', 'kk-goal-fill');
  bar.style.transform = `scaleX(${goal.now / goal.need})`;
  const row = el('li', 'kk-goal', el('span', 'kk-goal-text', t(goal.text, goal.need)));
  if (goal.now > 0 && goal.need > 1) row.append(el('span', 'kk-soft', `${goal.now} / ${goal.need}`));
  row.append(el('div', 'kk-goal-bar', bar));
  return row;
}

export function createPanels({ progress, whole, duration, onReload, onClose, onChange }) {
  const title = el('h2', 'kk-panel-title');
  const body = el('div', 'kk-panel-body');
  const closeButton = el('button', 'kk-play kk-panel-close', t('Tamam'));
  closeButton.type = 'button';
  const tabs = Object.entries(TABS).map(([key, name]) => {
    const button = el('button', 'kk-tab', t(name));
    button.type = 'button';
    button.addEventListener('click', () => open(key));
    return [key, button];
  });
  const box = el('div', 'kk-panel-box', el('nav', 'kk-tabs', ...tabs.map(([, b]) => b)), title, body, closeButton);
  const element = el('section', 'kk-panel', box);
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-modal', 'true');
  element.hidden = true;
  let back = null; // pano kapanınca odak buraya döner

  const fact = (name, value) => el('div', '', el('dt', '', name), el('dd', '', value));

  function goals() {
    const done = progress.done;
    const open = progress.list();
    const shells = SKINS.map((s, i) => ({ s, i })).filter(({ s }) => s.need).map(({ s, i }) => {
      const card = el('li', progress.unlocked(i) ? 'kk-prize' : 'kk-prize is-locked', createPlate(), el('span', '', t(s.name)),
        el('span', 'kk-soft', progress.unlocked(i) ? t('Açıldı') : t('{0} hedef', s.need)));
      applySkin(card, s);
      return card;
    });
    return [
      el('p', 'kk-soft', t('{0} / {1} hedef tamam', done, GOALS.length)),
      open.length ? el('ol', 'kk-goals', ...open.map(goalRow)) : el('p', '', t('Bütün hedefleri bitirdin.')),
      el('h3', 'kk-panel-sub', t('Hedeflerle açılan kabuklar')),
      el('ol', 'kk-prizes', ...shells),
    ];
  }

  function records() {
    const d = progress.data;
    return [
      el('h3', 'kk-panel-sub', t('En yüksek puan')),
      el('dl', 'kk-facts', ...Object.keys(MODES).map((id) => fact(t(MODE_TEXT[id].name), d.best[id] ? whole(d.best[id]) : '-'))),
      el('h3', 'kk-panel-sub', t('Bütün sürüşler')),
      el('dl', 'kk-facts is-split',
        fact(t('Sürüş'), whole(d.runs)), fact(t('Toplam süre'), duration(d.seconds)),
        fact(t('Kırdığın solucan'), whole(d.kills)), fact(t('Yediğin kızıltuz'), whole(d.salt)),
        fact(t('Sıyırma'), whole(d.skims)), fact(t('En uzun boy'), `${whole(d.length)} m`),
        fact(t('En uzun kırış serisi'), whole(d.streak)), fact(t('Fırtınada son kalan'), whole(d.wins))),
    ];
  }

  function howTo() {
    return [
      el('dl', 'kk-keys', ...KEYS.map(([keys, text]) => el('div', '', el('dt', '', ...keys.map((k) => el('kbd', '', t(k)))), el('dd', '', t(text))))),
      el('ul', 'kk-rules', ...RULES.map((text) => el('li', '', t(text)))),
      el('p', 'kk-soft', t(PAD)),
    ];
  }

  function choice(label, options, value, pick) {
    const name = `kk-set-${label}`;
    const buttons = options.map(([v, text]) => {
      const radio = el('input', 'kk-skin-radio');
      Object.assign(radio, { type: 'radio', name, checked: v === value });
      radio.addEventListener('change', () => pick(v));
      return el('label', 'kk-chip', radio, el('span', '', text));
    });
    return el('fieldset', 'kk-setting', el('legend', '', label), el('div', 'kk-chips', ...buttons));
  }

  function options() {
    const apply = el('button', 'kk-quiet', t('Sayfayı yenile ve uygula'));
    apply.type = 'button';
    apply.hidden = true;
    apply.addEventListener('click', onReload);
    const was = settings.quality;
    const steer = el('input');
    Object.assign(steer, { type: 'range', id: 'kk-steer', min: '50', max: '160', step: '10', value: String(Math.round(settings.steer * 100)) });
    const steerText = el('output', '', `%${steer.value}`);
    steer.addEventListener('input', () => {
      steerText.textContent = `%${steer.value}`;
      change({ steer: Number(steer.value) / 100 });
    });
    const steerLabel = el('label', '', t('Fare ve parmak hassasiyeti'));
    steerLabel.htmlFor = 'kk-steer';
    return [
      choice(t('Görüntü kalitesi'), [['high', t('Yüksek')], ['low', t('Düşük')]], settings.quality, (quality) => {
        change({ quality });
        apply.hidden = quality === was;
      }),
      apply,
      choice(t('Kamera sarsıntısı'), [[1, t('Tam')], [0.4, t('Az')], [0, t('Kapalı')]], settings.shake, (shake) => change({ shake })),
      choice(t('FPS göstergesi'), [[true, t('Açık')], [false, t('Kapalı')]], settings.fps, (fps) => {
        change({ fps });
        onChange?.();
      }),
      el('div', 'kk-setting', steerLabel, el('div', 'kk-slide', steer, steerText)),
    ];
  }

  const PAGES = { hedef: goals, rekor: records, nasil: howTo, ayar: options };

  function open(key) {
    if (element.hidden) back = document.activeElement;
    title.textContent = t(TABS[key]);
    element.setAttribute('aria-label', t(TABS[key]));
    body.replaceChildren(...PAGES[key]());
    body.scrollTop = 0;
    for (const [id, button] of tabs) button.setAttribute('aria-pressed', String(id === key));
    element.hidden = false;
    closeButton.focus({ preventScroll: true });
  }
  function close() {
    if (element.hidden) return;
    element.hidden = true;
    back?.focus?.({ preventScroll: true });
    onClose?.();
  }
  closeButton.addEventListener('click', close);
  element.addEventListener('pointerdown', (event) => {
    if (event.target === element) close();
  });

  return { element, open, close, get isOpen() { return !element.hidden; } };
}
