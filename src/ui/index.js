// Sandmaw arayüzü: menü, oyun göstergeleri, ölüm ekranı.
// DOM yalnızca değer değişince yazılır; adlar her zaman textContent ile basılır.
import './ui.css';
import { BOOST, DIVE, MODES, SKINS } from '../config.js';
import { lang, switchLang, t } from '../i18n.js';
import { installDisplayFont } from './font.js';
import { getVolume, setVolume } from '../audio/volume.js';
import { applySkin, createPlate, createWordmark, icon } from './emblem.js';
import { createChains } from './chains.js';
import { createHints } from './hints.js';
import { createMinimap } from './minimap.js';
import { el } from './dom.js';
import { createPanels, goalRow, MODE_TEXT, TABS } from './panels.js';
import { settings } from '../settings.js';

const NAME_LIMIT = 16;
const DEFAULT_NAME = t('Çapacı');
const STORM_LIMIT = 4; // s, arena dışında dayanma süresi
const BOARD_SIZE = 5;
const FEED_LIMIT = 3;
const FEED_SECONDS = 6;
const QUIET_AFTER = 6; // s, değişmeyen pano bundan sonra solar
const GIANT = { ratio: 1.5, range: 250 }; // bu kadar iri ve bu kadar yakın (m) olan kenarı karartır
const DEATH_GUARD = 700; // ms, ölürken basılan Boşluk/Enter yeni oyun başlatmasın
const STORE = { name: 'sandmaw.ad', skin: 'sandmaw.kabuk', muted: 'sandmaw.sessiz', hints: 'sandmaw.ipucu', mode: 'sandmaw.mod' };

// ---------------------------------------------------------------- yardımcılar
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const whole = (v) => String(Math.max(0, Math.round(v || 0))).replace(/\B(?=(\d{3})+$)/g, lang === 'en' ? ',' : '.');
const decimal = (v) => Math.max(0, v || 0).toFixed(1).replace('.', lang === 'en' ? '.' : ',');
const duration = (seconds) => {
  const s = Math.max(0, Math.round(seconds || 0));
  return s < 60 ? t('{0} sn', s) : t('{0} dk {1} sn', Math.floor(s / 60), s % 60);
};
const cleanName = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT);

function recall(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* gizli pencere ya da kapalı depolama: hatırlamadan devam */
  }
}

// Aynı değeri ikinci kez yazmayan küçük bağlayıcılar.
function textSlot(node) {
  let last = null;
  return (value) => {
    if (value === last) return;
    last = value;
    node.textContent = value;
  };
}
function classSlot(node, name) {
  let last = null;
  return (on) => {
    if (on === last) return;
    last = on;
    node.classList.toggle(name, on);
  };
}

// Bir süre değişmeyen pano geri çekilir; sahne büyük, arayüz küçük kalır.
function quietSlot(node) {
  const quiet = classSlot(node, 'is-quiet');
  let left = QUIET_AFTER;
  return {
    wake() {
      left = QUIET_AFTER;
      quiet(false);
    },
    tick(dt) {
      if (left > 0 && (left -= dt) <= 0) quiet(true);
    },
  };
}

// ---------------------------------------------------------------- arayüz
export function createUI({ root, onPlay, onMute, onDive, onBoost, onRoar, onMenu, onPause, muted, progress } = {}) {
  installDisplayFont();
  const host = root || document.body;
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  let screen = '';
  let skin = clamp(parseInt(recall(STORE.skin), 10) || 0, 0, SKINS.length - 1);
  if (!progress.unlocked(skin)) skin = 0;
  let mode = MODES[recall(STORE.mode)] ? recall(STORE.mode) : 'serbest';
  let paused = false;
  let isMuted = typeof muted === 'boolean' ? muted : recall(STORE.muted) === '1';

  // ---- menü
  const nameInput = el('input', 'kk-name');
  Object.assign(nameInput, {
    type: 'text',
    id: 'kk-name',
    maxLength: NAME_LIMIT,
    placeholder: DEFAULT_NAME,
    autocomplete: 'off',
    spellcheck: false,
    value: cleanName(recall(STORE.name)),
  });
  nameInput.setAttribute('enterkeyhint', 'go');
  const nameLabel = el('label', 'kk-label', t('Adın'));
  nameLabel.htmlFor = 'kk-name';

  const skins = el('fieldset', 'kk-skins', el('legend', 'kk-label', t('Kabuğun')));
  const skinRow = el('div', 'kk-skin-row');
  const skinOptions = [];
  const radios = SKINS.map((entry, index) => {
    const radio = el('input', 'kk-skin-radio');
    Object.assign(radio, { type: 'radio', name: 'kk-skin', value: String(index), checked: index === skin });
    const label = el('span', 'kk-skin-name');
    const option = el('label', 'kk-skin', radio, createPlate(), label);
    applySkin(option, entry);
    skinOptions.push({ entry, index, option, radio, label });
    radio.addEventListener('change', () => chooseSkin(index));
    skinRow.append(option);
    return radio;
  });
  skins.append(skinRow);

  const playButton = el('button', 'kk-play', t('Sür'));
  playButton.type = 'submit';
  const modes = el('fieldset', 'kk-modes', el('legend', 'kk-label', t('Oyun türü')));
  const modeRow = el('div', 'kk-mode-row');
  for (const id of Object.keys(MODES)) {
    const radio = el('input', 'kk-skin-radio');
    Object.assign(radio, { type: 'radio', name: 'kk-mode', value: id, checked: id === mode });
    radio.addEventListener('change', () => {
      mode = id;
      remember(STORE.mode, id);
    });
    modeRow.append(el('label', 'kk-mode', radio, el('strong', '', t(MODE_TEXT[id].name)), el('span', '', t(MODE_TEXT[id].note))));
  }
  modes.append(modeRow);
  const panelLinks = () => Object.entries(TABS).map(([key, name]) => {
    const button = el('button', 'kk-quiet', t(name));
    button.type = 'button';
    button.addEventListener('click', () => panels.open(key));
    return button;
  });

  const form = el(
    'form',
    'kk-deck',
    el('div', 'kk-deck-top', modes, el('nav', 'kk-links', ...panelLinks())),
    el('div', 'kk-deck-name', nameLabel, nameInput),
    skins,
    playButton,
    el('p', 'kk-controls', t('A / D, ok tuşları ya da fare: yön. Boşluk: dal / çık. Shift ya da farenin sol tuşu: hızlan. E: böğür. C basılı: uzaktan bak. Solucan asla durmaz.')),
  );
  const menu = el('section', 'kk-menu', el('h1', 'kk-title', createWordmark()), form);
  menu.setAttribute('aria-label', t('Ana menü'));

  // ---- oyun göstergeleri
  const scoreNode = el('strong', 'kk-score-value', '0');
  const eatenNode = el('span', '', '0');
  const lengthNode = el('span', '', '0 m');
  const rankNode = el('strong', 'kk-rank-value', '-');
  const saltIcon = icon('tuz');
  const score = el(
    'section',
    'kk-cloth kk-score',
    el('div', 'kk-score-line', scoreNode, el('span', 'kk-soft', t('puan')), el('span', 'kk-rank', el('span', 'kk-soft', t('Sıra')), rankNode)),
    el('div', 'kk-score-facts', el('span', 'kk-eaten', saltIcon, eatenNode, el('span', '', t('kızıltuz'))), lengthNode),
  );
  const feed = el('ol', 'kk-feed');

  const boardRows = Array.from({ length: BOARD_SIZE + 1 }, () => {
    const place = el('span', 'kk-row-place');
    const chip = el('span', 'kk-row-chip');
    const name = el('span', 'kk-row-name');
    const points = el('span', 'kk-row-score');
    const row = el('li', 'kk-row', place, chip, name, points);
    row.hidden = true;
    return {
      row,
      place: textSlot(place),
      name: textSlot(name),
      points: textSlot(points),
      own: classSlot(row, 'is-own'),
      apart: classSlot(row, 'is-apart'),
      skin: -1,
      chip,
    };
  });
  const board = el('section', 'kk-cloth kk-board', el('ol', 'kk-rows', ...boardRows.map((r) => r.row)));
  board.setAttribute('aria-label', t('En büyükler'));

  // Süreli ve fırtınalı türde üstte asılı sayaç
  const clockValue = el('strong', 'kk-clock-value');
  const clockText = el('span', 'kk-soft');
  const clock = el('section', 'kk-cloth kk-clock', clockValue, clockText);

  const map = createMinimap();
  const chains = createChains();
  const notice = el('p', 'kk-notice');
  const hints = createHints({ recall, remember, storeKey: STORE.hints });

  // Nefes: alt kenardan yükselen kumaş şerit; dümen halatı üst kenarında uzanır
  const breathState = el('span', 'kk-breath-state');
  const breathFill = el('i', 'kk-breath-fill');
  const breathMark = el('i', 'kk-breath-mark'); // yeniden dalmak için gereken nefes
  breathMark.style.left = `${DIVE.minBreath * 100}%`;
  const breathBar = el('div', 'kk-breath-bar', breathFill, breathMark);
  breathBar.setAttribute('role', 'meter');
  breathBar.setAttribute('aria-label', t('Nefes'));
  breathBar.setAttribute('aria-valuemin', '0');
  breathBar.setAttribute('aria-valuemax', '100');
  const diveLabel = el('span', 'kk-dive-label', t('Dal'));
  const staminaFill = el('i', 'kk-stamina-fill');
  const staminaMark = el('i', 'kk-breath-mark');
  staminaMark.style.left = `${BOOST.minStamina * 100}%`;
  const staminaBar = el('div', 'kk-stamina-bar', staminaFill, staminaMark);
  staminaBar.setAttribute('role', 'meter');
  staminaBar.setAttribute('aria-label', t('Dayanıklılık'));
  staminaBar.setAttribute('aria-valuemin', '0');
  staminaBar.setAttribute('aria-valuemax', '100');
  const bars = el('div', 'kk-bars', breathBar, staminaBar);
  const diveButton = el('button', 'kk-dive', diveLabel, el('span', 'kk-dive-key', t('Boşluk')));
  diveButton.type = 'button';
  const buckLabel = el('p', 'kk-buck');
  buckLabel.setAttribute('role', 'status');
  const breath = el('div', 'kk-breath', chains.element, buckLabel, breathState, bars, diveButton);

  const stormTime = el('strong', 'kk-storm-time');
  const stormWay = el('span', 'kk-storm-way');
  const stormBar = el('i', 'kk-storm-bar');
  const storm = el(
    'div',
    'kk-storm',
    stormTime,
    el('div', 'kk-storm-text', el('strong', '', t('Fırtınanın içindesin')), stormWay),
    stormBar,
  );
  const border = el('p', 'kk-border');
  const stormEdge = el('div', 'kk-storm-edge', el('i', 'kk-storm-streaks'));

  // Uyarı, ipucu ve kısa haberler yukarıda, gökyüzünün önünde durur; sürücüyü örtmez
  const top = el('div', 'kk-top', storm, border, hints.element, notice);
  // Yakındaki dev, bulunduğu yandan ekranın kenarını karartır
  const loomLeft = el('i', 'kk-loom');
  const loomRight = el('i', 'kk-loom is-right');
  const game = el('section', 'kk-game', loomLeft, loomRight, stormEdge, score, feed, board, clock, top, breath, map.element);
  game.setAttribute('aria-label', t('Oyun göstergeleri'));

  // ---- ölüm ekranı
  const deathTitle = el('h2', 'kk-death-title');
  const deathReason = el('p', 'kk-death-reason');
  const deathScore = el('strong', 'kk-death-score');
  const fact = (label) => {
    const value = el('dd');
    return { value, node: el('div', '', el('dt', '', label), value) };
  };
  const deathMode = el('span', 'kk-soft kk-death-mode');
  const deathBest = el('p', 'kk-death-best');
  const deathGoals = el('ol', 'kk-goals');
  const deathRank = fact(t('Sıra'));
  const deathKills = fact(t('Kırdığın solucan'));
  const deathTime = fact(t('Süre'));
  const againButton = el('button', 'kk-play', t('Yeniden sür'));
  const menuButton = el('button', 'kk-quiet', t('Menüye dön'));
  againButton.type = menuButton.type = 'button';
  const death = el(
    'section',
    'kk-death',
    el(
      'div',
      'kk-death-slab',
      deathTitle,
      deathReason,
      el('p', 'kk-death-line', deathScore, el('span', 'kk-soft', t('puan')), deathMode),
      deathBest,
      el('dl', 'kk-facts', deathRank.node, deathKills.node, deathTime.node),
      deathGoals,
      el('div', 'kk-death-actions', againButton, menuButton),
    ),
  );
  death.setAttribute('aria-label', t('Sonuç'));

  // ---- duraklatma
  const resumeButton = el('button', 'kk-play', t('Devam et'));
  const quitButton = el('button', 'kk-quiet', t('Sürüşü bırak'));
  resumeButton.type = quitButton.type = 'button';
  const pauseGoals = el('ol', 'kk-goals');
  const pause = el(
    'section',
    'kk-pause',
    el(
      'div',
      'kk-death-slab',
      el('h2', 'kk-death-title', t('Durakladı')),
      el('p', 'kk-death-reason', t('Solucan bekliyor. Sırtından inme.')),
      pauseGoals,
      el('div', 'kk-death-actions', resumeButton, quitButton),
      el('nav', 'kk-links', ...panelLinks()),
    ),
  );
  pause.setAttribute('aria-label', t('Durakladı'));

  // ---- ses ve FPS
  const muteButton = el('button', 'kk-mute');
  muteButton.type = 'button';
  const fpsNode = el('span', 'kk-fps');
  const volumeInput = el('input');
  Object.assign(volumeInput, { type: 'range', id: 'kk-volume', min: '0', max: '100', step: '5', value: String(getVolume()) });
  const volumeText = el('output', '', String(getVolume()));
  volumeText.setAttribute('for', 'kk-volume');
  const volumeLabel = el('label', '', t('Ses'));
  volumeLabel.htmlFor = 'kk-volume';
  const volumeBox = el('div', 'kk-volume', volumeLabel, volumeInput, volumeText);
  // Düğmenin yazısı geçilecek dilin kendi adıdır
  const langButton = el('button', 'kk-lang', lang === 'en' ? 'Türkçe' : 'English');
  langButton.type = 'button';
  langButton.lang = lang === 'en' ? 'tr' : 'en';
  langButton.addEventListener('click', () => {
    remember(STORE.name, cleanName(nameInput.value));
    switchLang();
  });
  const pauseButton = el('button', 'kk-mute kk-pause-button', icon('pause'));
  pauseButton.type = 'button';
  pauseButton.title = `${t('Duraklat')} (Esc)`;
  pauseButton.setAttribute('aria-label', t('Duraklat'));
  // Böğürme düğmesi dolum göstergesidir; hızlanma düğmesi yalnız dokunmatikte görünür
  const roarFill = el('i', 'kk-roar-fill');
  const roarButton = el('button', 'kk-dive kk-roar', roarFill, el('span', 'kk-dive-label', t('Böğür')), el('span', 'kk-dive-key', 'E'));
  const boostButton = el('button', 'kk-dive kk-boost', el('span', 'kk-dive-label', t('Hızlan')));
  roarButton.type = boostButton.type = 'button';
  const corner = el('div', 'kk-corner', muteButton, volumeBox, pauseButton, roarButton, boostButton, langButton, fpsNode);

  const panels = createPanels({
    progress,
    whole,
    duration,
    onReload: () => location.reload(),
    onChange: () => set.fps(''),
  });
  const ui = el('div', 'kk', game, menu, death, pause, corner, panels.element);
  host.append(ui);

  // ---- durum
  const set = {
    score: textSlot(scoreNode),
    eaten: textSlot(eatenNode),
    length: textSlot(lengthNode),
    rank: textSlot(rankNode),
    notice: textSlot(notice),
    noticeOn: classSlot(notice, 'is-on'),
    stormOn: classSlot(ui, 'is-storm'),
    stormTime: textSlot(stormTime),
    stormWay: textSlot(stormWay),
    border: textSlot(border),
    borderOn: classSlot(border, 'is-on'),
    fps: textSlot(fpsNode),
    far: classSlot(ui, 'is-far'),
    breathState: textSlot(breathState),
    breathLow: classSlot(breath, 'is-low'),
    boosting: classSlot(breath, 'is-boosting'),
    spent: classSlot(breath, 'is-spent'),
    breathUnder: classSlot(breath, 'is-under'),
    diveLabel: textSlot(diveLabel),
    diveOff: classSlot(diveButton, 'is-off'),
    buck: textSlot(buckLabel),
    buckOn: classSlot(buckLabel, 'is-on'),
    buckRight: classSlot(buckLabel, 'is-right'),
    tense: classSlot(breath, 'is-tense'),
    clock: textSlot(clockValue),
    clockText: textSlot(clockText),
    clockHurry: classSlot(clock, 'is-hurry'),
    timed: classSlot(ui, 'has-clock'),
    roarReady: classSlot(roarButton, 'is-off'),
    paused: classSlot(ui, 'is-paused'),
  };
  const quiet = { score: quietSlot(score), board: quietSlot(board), corner: quietSlot(corner) };
  const cloths = Object.values(quiet);
  let playerId = -1;
  let eaten = 0;
  let crowd = 0; // hayattaki yaratık sayısı ("3 / 14" için)
  let ranked = [];
  let boardClock = 0;
  let mapClock = 0;
  let fpsClock = 0;
  let airTime = 0;
  let lastAirTime = 0;
  let noticeLeft = 0;
  let stormLevel = -1;
  let breathLevel = -1;
  let staminaLevel = -1;
  let roarLevel = -1;
  let wasRiding = false; // kum kralı olduğu bir kez söylenir
  let shownAt = 0;
  let scoreKey = '';
  let boardKey = '';
  let bucking = 0; // hayvanın çektiği yan: -1 sol, 1 sağ, 0 sakin
  let loomClock = 0;
  const loomWant = [0, 0]; // sol, sağ
  const loomNow = [0, 0];
  const loomShown = [-1, -1];
  const feedItems = [];

  function chooseSkin(index) {
    skin = index;
    applySkin(ui, SKINS[index]);
    remember(STORE.skin, String(index));
  }

  // Kilitli kabuk soluk durur, altında kaç hedef istediği yazar
  function refreshSkins() {
    for (const { entry, index, option, radio, label } of skinOptions) {
      const locked = !progress.unlocked(index);
      radio.disabled = locked;
      option.classList.toggle('is-locked', locked);
      label.textContent = locked ? t('{0} hedef', entry.need) : t(entry.name);
      option.title = locked ? t('{0}: {1} hedef tamamlayınca açılır', t(entry.name), entry.need) : '';
    }
  }

  function setPaused(on) {
    if (on === paused || (on && screen !== 'game')) return;
    paused = on;
    if (on) {
      pauseGoals.replaceChildren(...progress.list().map(goalRow));
      set.far(false);
    } else panels.close();
    set.paused(on);
    if (on) resumeButton.focus({ preventScroll: true });
    else document.activeElement?.blur?.();
    onPause?.(on);
  }

  function setMuted(value, notify) {
    isMuted = value;
    quiet.corner.wake();
    volumeBox.classList.toggle('is-muted', value);
    muteButton.replaceChildren(icon(value ? 'muted' : 'sound'));
    muteButton.setAttribute('aria-pressed', String(value));
    muteButton.setAttribute('aria-label', value ? t('Sesi aç') : t('Sesi kapat'));
    muteButton.title = value ? `${t('Sesi aç')} (M)` : `${t('Sesi kapat')} (M)`;
    remember(STORE.muted, value ? '1' : '0');
    if (notify) onMute?.(value);
  }

  function show(next) {
    screen = next;
    ui.dataset.screen = next;
    shownAt = performance.now();
  }

  function play() {
    const name = cleanName(nameInput.value);
    nameInput.value = name;
    remember(STORE.name, name);
    document.activeElement?.blur?.();
    onPlay?.({ name: name || DEFAULT_NAME, skin, mode });
  }

  // Haberler üst üste binmez: sırayla gösterilir
  const news = [];
  function say(text, seconds) {
    if (noticeLeft > 0.7) {
      if (news.length < 4) news.push([text, seconds]);
      noticeLeft = Math.min(noticeLeft, 1.1);
      return;
    }
    set.notice(text);
    set.noticeOn(true);
    noticeLeft = seconds;
  }

  function pushFeed(event) {
    const byStorm = event.reason === 'storm' || !event.killerName;
    const victim = el('b', event.id === playerId ? 'is-fallen is-own' : 'is-fallen');
    victim.textContent = event.name || t('Adsız');
    const item = el('li', '');
    if (!byStorm) {
      const killer = el('b', event.killerId === playerId ? 'is-own' : '');
      killer.textContent = event.killerName;
      item.append(killer);
    }
    const mark = icon(byStorm ? 'storm' : 'crack');
    mark.removeAttribute('aria-hidden');
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', byStorm ? t('Fırtına aldı:') : t('kırdı:'));
    item.append(mark, victim);
    feed.append(item);
    feedItems.push({ item, left: FEED_SECONDS });
    while (feedItems.length > FEED_LIMIT) feedItems.shift().item.remove();
  }

  function clearRun() {
    eaten = 0;
    airTime = lastAirTime = noticeLeft = 0;
    news.length = 0;
    wasRiding = false;
    set.eaten('0');
    set.noticeOn(false);
    set.borderOn(false);
    setStorm(0);
    hints.start();
    bucking = 0;
    set.buckOn(false);
    set.tense(false);
    chains.set(0);
    calmLoom();
    for (const cloth of cloths) cloth.wake();
    for (const entry of feedItems.splice(0)) entry.item.remove();
    boardClock = mapClock = 0;
  }

  function setStorm(outside) {
    const on = outside > 0;
    set.stormOn(on);
    const level = Math.round(clamp(outside / STORM_LIMIT, 0, 1) * 50) / 50;
    if (level === stormLevel) return;
    stormLevel = level;
    stormEdge.style.opacity = on ? String(0.45 + 0.55 * level) : '0';
    stormBar.style.transform = `scaleX(${1 - level})`;
  }

  function refreshBoard(state) {
    ranked = state.creatures.filter((c) => c.alive);
    ranked.sort((a, b) => b.score - a.score || a.id - b.id);
    crowd = ranked.length;
    const own = ranked.findIndex((c) => c.id === playerId);
    set.rank(own >= 0 ? `${own + 1} / ${crowd}` : `- / ${crowd}`);
    let order = `${own}|`;
    for (let i = 0; i <= BOARD_SIZE; i++) {
      const slot = boardRows[i];
      const extra = i === BOARD_SIZE;
      const at = extra ? (own >= BOARD_SIZE ? own : -1) : i;
      const c = at >= 0 ? ranked[at] : null;
      if (slot.row.hidden !== !c) slot.row.hidden = !c;
      if (!c) continue;
      order += `${c.id},`;
      slot.place(String(at + 1));
      slot.name(c.name || t('Adsız'));
      slot.points(whole(c.score));
      slot.own(c.id === playerId);
      slot.apart(extra && own > BOARD_SIZE);
      if (slot.skin !== c.skin) {
        slot.skin = c.skin;
        applySkin(slot.chip, SKINS[c.skin] || SKINS[0]);
      }
    }
    if (order !== boardKey) {
      boardKey = order;
      quiet.board.wake();
      quiet.score.wake(); // kendi sıran orada yazar
    }
  }

  // Puan ya da sıralama değişince pano yeniden belirir
  function wakePanels(player, dt) {
    const now = `${player.score}|${Math.round(player.length)}|${Math.round(eaten)}`;
    if (now !== scoreKey) {
      scoreKey = now;
      quiet.score.wake();
    }
    for (const cloth of cloths) cloth.tick(dt);
  }

  // Hayvan bir yana çekiyorsa: titreyen halat ve karşı çekilecek yan
  function refreshStrain(player, dt) {
    const strain = clamp(player.strain || 0, 0, 1);
    const buck = clamp(player.buck || 0, -1, 1);
    const side = Math.sign(buck);
    // Eşiğin iki yanı ayrı: yazı titreyip durmasın
    if (bucking && (side !== bucking || Math.abs(buck) < 0.12 || strain < 0.1)) bucking = 0;
    if (!bucking && Math.abs(buck) > 0.25 && strain > 0.2) bucking = side;
    chains.set(player.turn, strain, buck, dt);
    set.tense(strain > 0.3);
    set.buckOn(bucking !== 0);
    if (!bucking) return;
    set.buck(bucking > 0 ? t('Direniyor: sola çek') : t('Direniyor: sağa çek'));
    set.buckRight(bucking < 0);
  }

  // Senden bir buçuk kat iri olan yaklaşınca, bulunduğu yan kararır
  function findGiants(state, player) {
    loomWant[0] = loomWant[1] = 0;
    for (const c of state.creatures) {
      if (!c.alive || c === player || !(c.radius > player.radius * GIANT.ratio)) continue;
      let best = Infinity;
      let dx = 0;
      let dz = 0;
      const nodes = Math.max(1, Math.min(c.nodeCount | 0, (c.spine?.length || 0) / 3));
      for (let i = 0; i < nodes; i += 4) {
        const x = (i ? c.spine[i * 3] : c.x) - player.x;
        const z = (i ? c.spine[i * 3 + 2] : c.z) - player.z;
        const d = x * x + z * z;
        if (d >= best) continue;
        best = d;
        dx = x;
        dz = z;
      }
      const distance = Math.sqrt(best);
      if (distance > GIANT.range) continue;
      const power = 0.35 + 0.65 * (1 - distance / GIANT.range);
      // +1 tam sağda, -1 tam solda; önde ya da arkadaysa iki yan da hafif kararır
      const across = distance > 1 ? (-Math.sin(player.heading) * dx + Math.cos(player.heading) * dz) / distance : 0;
      loomWant[0] = Math.max(loomWant[0], power * clamp(0.4 - across, 0, 1));
      loomWant[1] = Math.max(loomWant[1], power * clamp(0.4 + across, 0, 1));
    }
  }
  function drawLoom(dt) {
    const pace = 1 - Math.exp(-dt * 1.8);
    [loomLeft, loomRight].forEach((node, side) => {
      loomNow[side] += (loomWant[side] - loomNow[side]) * pace;
      const level = Math.round(loomNow[side] * 50) / 50;
      if (level === loomShown[side]) return;
      loomShown[side] = level;
      node.style.opacity = String(level);
    });
  }
  function calmLoom() {
    loomWant.fill(0);
    loomNow.fill(0);
    drawLoom(0);
  }

  function refreshBorder(player, arenaRadius) {
    if (player.outsideTime > 0) {
      set.borderOn(false);
      set.stormTime(decimal(STORM_LIMIT - player.outsideTime));
      const wrapped = Math.atan2(-player.z, -player.x) - player.heading;
      const bearing = Math.atan2(Math.sin(wrapped), Math.cos(wrapped));
      set.stormWay(Math.abs(bearing) < 0.35 ? t('Düz git, çıkıyorsun') : bearing > 0 ? t('Sağa çek!') : t('Sola çek!'));
      return;
    }
    const distance = Math.hypot(player.x, player.z);
    const left = arenaRadius - distance;
    const outward = player.x * Math.cos(player.heading) + player.z * Math.sin(player.heading) > 0;
    const near = left < 110 && outward;
    set.borderOn(near);
    if (near) set.border(t('Fırtınaya {0} m', Math.max(5, Math.ceil(left / 5) * 5)));
  }

  function refreshClock(state) {
    const timed = state.mode === 'sure';
    set.timed(timed || state.mode === 'firtina');
    if (timed) {
      const s = Math.ceil(state.left);
      set.clock(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
      set.clockText(t('kaldı'));
      set.clockHurry(s <= 20);
    } else if (state.mode === 'firtina') {
      set.clock(String(state.rivals));
      set.clockText(t('rakip, arena {0} m', Math.round(state.arenaRadius / 10) * 10));
      set.clockHurry(state.rivals <= 1);
    }
  }

  function refreshRoar(ready) {
    const level = Math.round(clamp(ready, 0, 1) * 50) / 50;
    if (level === roarLevel) return;
    roarLevel = level;
    roarFill.style.transform = `scaleX(${level})`;
    set.roarReady(level < 1);
    quiet.corner.wake();
  }

  function refreshStamina(player) {
    const amount = clamp(player.stamina ?? 1, 0, 1);
    const level = Math.round(amount * 100);
    if (level !== staminaLevel) {
      staminaLevel = level;
      staminaFill.style.transform = `scaleX(${level / 100})`;
      staminaBar.setAttribute('aria-valuenow', String(level));
    }
    set.boosting(!!player.boosting);
    set.spent(amount < BOOST.minStamina);
  }

  function refreshBreath(player) {
    refreshStamina(player);
    const amount = clamp(player.breath ?? 1, 0, 1);
    const depth = clamp(player.depth || 0, 0, 1);
    const level = Math.round(amount * 100);
    if (level !== breathLevel) {
      breathLevel = level;
      breathFill.style.transform = `scaleX(${level / 100})`;
      breathBar.setAttribute('aria-valuenow', String(level));
    }
    const under = depth > 0.5;
    const diving = !!player.diving;
    const low = amount < DIVE.minBreath;
    if (diving && low) set.breathState(t('Nefesin bitiyor'));
    else if (diving) set.breathState(depth > 0.85 ? t('Kum altında') : t('Dalıyor'));
    else if (depth > 0.15) set.breathState(t('Çıkıyor'));
    else set.breathState(low ? t('Nefes topluyor') : t('Yüzeyde'));
    set.breathLow(low);
    set.breathUnder(under);
    set.diveLabel(diving ? t('Çık') : t('Dal'));
    set.diveOff(!diving && low);
  }

  function refreshAir(player, dt) {
    if (player.airborne) {
      airTime += dt;
    } else if (airTime > 0) {
      lastAirTime = airTime;
      airTime = 0;
    }
  }

  // ---- olaylar
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (screen === 'menu') play();
  });
  // Ada "a" ya da "d" yazmak yaratığı çevirmesin.
  for (const type of ['keydown', 'keyup', 'keypress']) nameInput.addEventListener(type, (event) => event.stopPropagation());
  againButton.addEventListener('click', play);
  menuButton.addEventListener('click', () => {
    api.showMenu();
    onMenu?.();
  });
  muteButton.addEventListener('click', () => {
    setMuted(!isMuted, true);
    muteButton.blur(); // boşluk tuşu oyun içinde sesi açıp kapatmasın
  });

  volumeInput.addEventListener('input', () => {
    const value = Number(volumeInput.value);
    volumeText.textContent = String(value);
    setVolume(value);
    if (isMuted && value > 0) setMuted(false, true); // düzeyi açan, sesi duymak istiyordur
  });

  diveButton.addEventListener('click', () => {
    diveButton.blur(); // boşluk tuşu aynı anda düğmeyi de basmasın
    onDive?.();
  });

  resumeButton.addEventListener('click', () => setPaused(false));
  quitButton.addEventListener('click', () => {
    setPaused(false);
    api.showMenu();
    onMenu?.();
  });
  pauseButton.addEventListener('click', () => setPaused(true));
  roarButton.addEventListener('click', () => {
    roarButton.blur();
    onRoar?.();
  });
  boostButton.addEventListener('pointerdown', () => onBoost?.(true));
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) boostButton.addEventListener(type, () => onBoost?.(false));
  boostButton.addEventListener('contextmenu', (event) => event.preventDefault());

  function onKey(event) {
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.code === 'Escape' || (event.code === 'KeyP' && event.target !== nameInput)) {
      if (panels.isOpen) panels.close();
      else if (screen === 'game') setPaused(!paused);
      return;
    }
    if (panels.isOpen) return;
    if (event.code === 'KeyM' && event.target !== nameInput) {
      setMuted(!isMuted, true);
      return;
    }
    if (event.code === 'KeyE' && screen === 'game') hints.roared();
    const go = event.key === 'Enter' || (event.key === ' ' && screen === 'death');
    if (!go || screen === 'game' || event.target?.tagName === 'BUTTON') return;
    event.preventDefault();
    play();
  }
  // Ölüm ekranı yeni açıldıysa Boşluk ve Enter hiçbir şeye, odaktaki düğmeye bile ulaşmaz.
  function onEarlyKey(event) {
    if (screen !== 'death' || performance.now() - shownAt >= DEATH_GUARD) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, onEarlyKey, true);
  window.addEventListener('keydown', onKey);

  chooseSkin(skin);
  refreshSkins();
  setMuted(isMuted, false);
  if (isMuted) queueMicrotask(() => onMute?.(true));
  setStorm(0);

  const api = {
    element: ui,

    showMenu() {
      set.far(false);
      set.timed(false);
      refreshSkins();
      radios[skin].checked = true;
      setStorm(0);
      show('menu');
      nameInput.focus({ preventScroll: true });
      nameInput.select();
    },

    showGame() {
      clearRun();
      set.far(false);
      show('game');
    },

    showDeath({ score: points = 0, rank = 0, kills = 0, seconds = 0, killerName = '', reason = 'body', mode: played = 'serbest', field = 0, earned = [], old = 0, record = false } = {}) {
      setPaused(false);
      const byStorm = reason === 'storm';
      deathTitle.textContent = reason === 'time' ? t('Süre doldu') : reason === 'last' ? t('Son kalan sensin') : byStorm ? t('Fırtına yuttu') : t('Kırıldın');
      if (reason === 'time') deathReason.textContent = t('Üç dakikanın sonuna kadar dayandın.');
      else if (reason === 'last') deathReason.textContent = t('Bütün rakiplerin gitti, kum artık senin.');
      else if (byStorm) deathReason.textContent = t('Arenanın dışında 4 saniyeden uzun kaldın.');
      else if (!killerName) deathReason.textContent = t('Bir solucana çarptın.');
      else if (reason === 'head') deathReason.textContent = t('{0} ile kafa kafaya çarpıştın.', killerName);
      else deathReason.textContent = t('{0} adlı solucanın gövdesine çarptın.', killerName);
      deathScore.textContent = whole(points);
      deathRank.value.textContent = rank > 0 ? ((field || crowd) >= rank ? `${rank} / ${field || crowd}` : `${rank}.`) : '-';
      deathKills.value.textContent = whole(kills);
      deathTime.value.textContent = duration(seconds);
      deathMode.textContent = played === 'serbest' ? '' : t(MODE_TEXT[played].name);
      deathBest.textContent = record ? (old > 0 ? t('Yeni rekor! Eskisi {0} idi.', whole(old)) : t('İlk rekorun!')) : old > 0 ? t('Rekorun {0}', whole(old)) : '';
      deathBest.classList.toggle('is-record', record);
      const wonRows = earned.slice(-3).map((goal) => {
        const row = goalRow({ ...goal, now: goal.need });
        row.classList.add('is-done');
        return row;
      });
      deathGoals.replaceChildren(...wonRows, ...progress.list().slice(0, 3 - wonRows.length).map((goal) => goalRow({ ...goal, now: 0 })));
      setStorm(0);
      set.far(false);
      show('death');
    },

    // C basılıyken: panolar kenarlardan çekilir, yalnızca harita ve ince nefes çubuğu kalır
    setFarView(on) {
      set.far(!!on && screen === 'game');
    },

    setPaused,
    get paused() {
      return paused;
    },

    // Oyun kolunun onay düğmesi: ekranda ne varsa ana düğmesine basar
    confirm() {
      if (panels.isOpen) panels.close();
      else if (paused) setPaused(false);
      else if (screen !== 'game' && performance.now() - shownAt > DEATH_GUARD) play();
    },

    goalDone(goal) {
      say(t('Hedef tamam: {0}', t(goal.text, goal.need)), 2.6);
      for (const shell of goal.skins) say(t('Yeni kabuk açıldı: {0}', t(shell.name)), 2.6);
    },

    update(dt, state, { arenaRadius = 1000, fps = 0, roar = 1 } = {}) {
      const step = clamp(dt || 0, 0, 0.25);
      fpsClock -= step;
      if (fpsClock <= 0) {
        fpsClock = 0.5;
        set.fps(fps > 0 && settings.fps ? `${Math.round(fps)} FPS` : '');
      }
      if (!state || screen !== 'game') return;

      playerId = state.playerId ?? -1;
      refreshClock(state);
      refreshRoar(roar);
      let player = null;
      for (const c of state.creatures) {
        if (c.id === playerId && c.alive) player = c;
      }

      boardClock -= step;
      if (boardClock <= 0) {
        boardClock = 0.25;
        refreshBoard(state);
      }
      mapClock -= step;
      if (mapClock <= 0) {
        const since = 1 / 30 - mapClock;
        mapClock = 1 / 30;
        map.draw(state, player, arenaRadius, since);
      }

      loomClock -= step;
      if (loomClock <= 0) {
        loomClock = 0.1;
        if (player) findGiants(state, player);
        else loomWant.fill(0);
      }
      drawLoom(step);

      if (player) {
        set.score(whole(player.score));
        set.length(`${whole(player.length)} m`);
        refreshStrain(player, step);
        wakePanels(player, step);
        setStorm(player.outsideTime || 0);
        refreshBorder(player, arenaRadius);
        refreshAir(player, step);
        refreshBreath(player);
        hints.update(step, player, ui.classList.contains('is-far') || player.outsideTime > 0, bucking !== 0);
      } else {
        setStorm(0);
        set.borderOn(false);
      }

      if (noticeLeft > 0 && (noticeLeft -= step) <= 0) {
        set.noticeOn(false);
        noticeLeft = 0;
        if (news.length) say(...news.shift());
      }
      for (let i = feedItems.length - 1; i >= 0; i--) {
        const entry = feedItems[i];
        entry.left -= step;
        if (entry.left < 0.4) entry.item.classList.add('is-leaving');
        if (entry.left <= 0) {
          entry.item.remove();
          feedItems.splice(i, 1);
        }
      }
    },

    event(event) {
      if (!event) return;
      if (event.type === 'eat') {
        if (event.id !== playerId) return;
        const value = event.value > 0 ? event.value : 1;
        eaten += value;
        hints.ate(value);
        set.eaten(whole(eaten));
        if (!calm?.matches) {
          saltIcon.getAnimations?.().forEach((a) => a.cancel());
          saltIcon.animate?.([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
        }
      } else if (event.type === 'death') {
        pushFeed(event);
        if (event.killerId === playerId && playerId >= 0 && event.id !== playerId) {
          const name = event.name || t('Adsız');
          say(event.crown ? t('Kum kralı {0} kırıldı', name) : event.streak > 1 ? t('{0} kırıldı, art arda {1}', name, event.streak) : t('{0} kırıldı', name), 1.8);
        }
      } else if (event.type === 'skim' && event.id === playerId) {
        say(event.chain > 1 ? t('Kıl payı x{0}, +{1}', event.chain, event.bonus) : t('Kıl payı, +{0}', event.bonus), 1.2);
      } else if (event.type === 'scare' && event.id === playerId) {
        if (event.count) say(t('{0} solucan ürktü', event.count), 1.4);
        else if (event.bold) say(t('Bu dev aldırmadı'), 1.4);
      } else if (event.type === 'geyser-warn') {
        say(t('Kum kabarıyor, kızıltuz püskürecek. Haritada halkaya bak.'), 3.2);
      } else if (event.type === 'crown' && event.id === playerId && !wasRiding) {
        wasRiding = true;
        say(t('Artık kum kralı sensin'), 2.4);
      } else if (event.type === 'slam' && event.id === playerId) {
        const strength = clamp(event.strength || 0, 0, 1);
        const time = airTime || lastAirTime;
        lastAirTime = 0;
        if (time > 1) say(t('{0} sn havada kaldın', decimal(time)), 1.5);
        if (!calm?.matches && strength > 0.1) {
          const drop = `0 ${(2 + 9 * strength).toFixed(1)}px`;
          breath.animate?.([{ translate: '0 0' }, { translate: drop, offset: 0.2 }, { translate: '0 0' }], { duration: 620, easing: 'ease-out' });
        }
      }
    },

    dispose() {
      window.removeEventListener('keydown', onKey);
      for (const type of ['keydown', 'keyup']) window.removeEventListener(type, onEarlyKey, true);
      map.dispose();
      ui.remove();
    },
  };
  return api;
}
