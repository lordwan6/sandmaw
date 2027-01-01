// Oyuncu ayarları: panel yazar, kamera ve girdi okur. Tarayıcıda saklanır.
const KEY = 'sandmaw.ayar';
export const DEFAULTS = Object.freeze({ quality: 'high', shake: 1, steer: 1, fps: true });

const near = (v, lo, hi, or) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);

export function tidy(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    quality: s.quality === 'low' ? 'low' : 'high',
    shake: near(s.shake, 0, 1, DEFAULTS.shake),
    steer: near(s.steer, 0.5, 1.6, DEFAULTS.steer),
    fps: s.fps !== false,
  };
}

function load() {
  try {
    return tidy(JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return { ...DEFAULTS };
  }
}

export const settings = load();

export function change(patch) {
  Object.assign(settings, tidy({ ...settings, ...patch }));
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // saklanamazsa yalnızca bu oturumda geçerlidir
  }
}
