// Genel ses düzeyi (0-100): arayüz yazar, ses motoru dinler. Seçim tarayıcıda saklanır.
const KEY = 'sandmaw.ses';
export const DEFAULT_VOLUME = 60;

const tidy = (v) => Math.round(Math.min(100, Math.max(0, v)));
const listeners = new Set();
let volume = DEFAULT_VOLUME;
try {
  const saved = localStorage.getItem(KEY);
  if (saved !== null && saved !== '' && Number.isFinite(Number(saved))) volume = tidy(Number(saved));
} catch {
  // Depolama kapalıysa varsayılan düzey kullanılır
}

export const getVolume = () => volume;

export function setVolume(value) {
  if (!Number.isFinite(value)) return;
  volume = tidy(value);
  try {
    localStorage.setItem(KEY, String(volume));
  } catch {
    // saklanamazsa yalnızca bu oturumda geçerlidir
  }
  for (const listener of listeners) listener(volume);
}

export const onVolume = (listener) => listeners.add(listener);

// Kulak düzeyi oranla duyar: sürgünün altı da ince ayar yapabilsin
export const volumeGain = (value) => (value / 100) ** 1.2;
