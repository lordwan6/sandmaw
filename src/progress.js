// Hedefler, rekorlar ve açılan kabuklar. Tarayıcıya bağımlı değildir: depo dışarıdan verilir.
import { SKINS } from './config.js';

const KEY = 'sandmaw.ilerleme';
export const SLOTS = 3; // aynı anda açık hedef

// Sırayla açılırlar. 'stat' o sürüşün sayacıdır; mode varsa yalnız o türde sayılır.
// at: 'end' yalnız sürüş biterken bakılır. down: küçük olan iyidir (sıralama).
export const GOALS = [
  { id: 'tuz60', text: 'Tek sürüşte {0} kızıltuz ye', stat: 'salt', need: 60 },
  { id: 'siyir1', text: 'Bir gövdeyi çarpmadan kıl payı sıyır', stat: 'skims', need: 1 },
  { id: 'kir1', text: 'Bir solucan kır', stat: 'kills', need: 1 },
  { id: 'dayan3', text: 'Tek sürüşte {0} saniye dayan', stat: 'seconds', need: 180 },
  { id: 'urkut3', text: 'Tek sürüşte böğürerek {0} solucan ürküt', stat: 'scared', need: 3 },
  { id: 'puskur1', text: 'Bir kızıltuz püskürmesine yetiş', stat: 'geysers', need: 1 },
  { id: 'puan400', text: 'Tek sürüşte {0} puan topla', stat: 'score', need: 400 },
  { id: 'siyir5', text: 'Tek sürüşte {0} kez sıyır', stat: 'skims', need: 5 },
  { id: 'alti40', text: 'Tek sürüşte kum altında {0} saniye geçir', stat: 'under', need: 40 },
  { id: 'kir3', text: 'Tek sürüşte {0} solucan kır', stat: 'kills', need: 3 },
  { id: 'sure500', text: 'Üç dakika türünde {0} puan topla', stat: 'score', need: 500, mode: 'sure' },
  { id: 'kral1', text: 'Kum kralını kır', stat: 'crowns', need: 1 },
  { id: 'ilk3', text: 'Kapanan fırtınada ilk üçe kal', stat: 'rank', need: 3, mode: 'firtina', at: 'end', down: true },
  { id: 'seri2', text: '12 saniye içinde iki solucan kır', stat: 'streak', need: 2 },
  { id: 'puan1200', text: 'Tek sürüşte {0} puan topla', stat: 'score', need: 1200 },
  { id: 'birinci', text: 'Kum kralı ol', stat: 'reigns', need: 1 },
  { id: 'kir6', text: 'Tek sürüşte {0} solucan kır', stat: 'kills', need: 6 },
  { id: 'son', text: 'Kapanan fırtınada son kalan ol', stat: 'wins', need: 1, mode: 'firtina' },
];

const fresh = () => ({
  done: [], best: { serbest: 0, sure: 0, firtina: 0 },
  runs: 0, seconds: 0, kills: 0, salt: 0, skims: 0, wins: 0, length: 0, streak: 0,
});
const newRun = (mode) => ({
  mode, salt: 0, skims: 0, kills: 0, seconds: 0, scared: 0, geysers: 0, score: 0, under: 0,
  crowns: 0, reigns: 0, streak: 0, wins: 0, rank: 99, length: 0,
});
const count = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

export function tidyData(raw) {
  const d = fresh();
  if (!raw || typeof raw !== 'object') return d;
  if (Array.isArray(raw.done)) d.done = GOALS.map((g) => g.id).filter((id) => raw.done.includes(id));
  for (const key of Object.keys(d.best)) d.best[key] = count(raw.best?.[key]);
  for (const key of ['runs', 'seconds', 'kills', 'salt', 'skims', 'wins', 'length', 'streak']) d[key] = count(raw[key]);
  return d;
}

export function createProgress(store = globalThis.localStorage) {
  let data;
  try {
    data = tidyData(JSON.parse(store.getItem(KEY)));
  } catch {
    data = fresh();
  }
  let run = newRun('serbest');
  let live = false;
  let earned = []; // bu sürüşte tamamlananlar

  const save = () => {
    try {
      store.setItem(KEY, JSON.stringify(data));
    } catch {
      // depolama kapalı: ilerleme bu oturumla sınırlı kalır
    }
  };
  const reached = (g) => (g.down ? run[g.stat] <= g.need : run[g.stat] >= g.need);
  const open = () => GOALS.filter((g) => !data.done.includes(g.id)).slice(0, SLOTS);
  const unlocked = (index) => (SKINS[index]?.need ?? 0) <= data.done.length;

  // Tamamlanan hedefleri işler. Yeni açılan hedef aynı turda sayılmaz: sürüş ortasında zincirleme bitmesin
  function check(ending) {
    if (!live) return [];
    const won = open().filter((g) => (!g.mode || g.mode === run.mode) && (ending || g.at !== 'end') && reached(g));
    if (!won.length) return won;
    const before = data.done.length;
    data.done.push(...won.map((g) => g.id));
    earned.push(...won);
    save();
    for (const g of won) g.skins = [];
    won[won.length - 1].skins = SKINS.filter((s) => s.need > before && s.need <= data.done.length);
    return won;
  }

  return {
    data,
    get run() { return run; },
    get done() { return data.done.length; },
    open,
    unlocked,

    // Açık hedefler ve bu sürüşteki ilerlemeleri
    list() {
      return open().map((g) => ({ ...g, now: live && !g.down && (!g.mode || g.mode === run.mode) ? Math.min(g.need, Math.floor(run[g.stat])) : 0 }));
    },

    begin(mode) {
      run = newRun(mode);
      live = true;
      earned = [];
    },

    event(e, playerId) {
      if (!live) return;
      if (e.type === 'eat' && e.id === playerId) run.salt += e.value || 0;
      else if (e.type === 'skim' && e.id === playerId) run.skims++;
      else if (e.type === 'scare' && e.id === playerId) run.scared += e.count;
      else if (e.type === 'geyser-reach' && e.id === playerId) run.geysers++;
      else if (e.type === 'crown' && e.id === playerId) run.reigns++;
      else if (e.type === 'finish' && e.reason === 'last') run.wins = 1;
      else if (e.type === 'death' && e.killerId === playerId && e.id !== playerId) {
        run.kills++;
        run.streak = Math.max(run.streak, e.streak || 1);
        if (e.crown) run.crowns++;
      }
    },

    // Her karede; yeni tamamlanan hedefleri döndürür
    tick(dt, player) {
      if (!live) return [];
      run.seconds += dt;
      if (player) {
        run.score = Math.max(run.score, player.score);
        run.length = Math.max(run.length, player.length);
        if (player.depth > 0.6) run.under += dt;
      }
      return check(false);
    },

    // Sürüş bitti: rekorları işler, sonuç ekranının ekini döndürür
    end({ score = 0, rank = 99 } = {}) {
      if (!live) return { earned: [], best: 0, record: false };
      run.score = Math.max(run.score, score);
      run.rank = rank;
      check(true);
      live = false;
      const old = data.best[run.mode] ?? 0;
      const record = run.score > old && run.score > 0;
      if (record) data.best[run.mode] = run.score;
      data.runs++;
      for (const key of ['seconds', 'kills', 'salt', 'skims', 'wins']) data[key] += run[key];
      data.length = Math.max(data.length, run.length);
      data.streak = Math.max(data.streak, run.streak);
      save();
      return { earned, best: Math.max(old, run.score), old, record };
    },
  };
}
