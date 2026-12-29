// Dil: anahtar Türkçe cümlenin kendisidir, İngilizcesi buradadır. Seçim sırası:
// ?dil=tr|en, oyuncunun menüdeki seçimi, tarayıcının dili (Türkçe değilse İngilizce).
export const LANG_KEY = 'sandmaw.dil';

export const EN = {
  // açılış
  'Kumlar seriliyor…': 'Laying down the sand…',
  'Oyun açılamadı: {0}': 'The game could not start: {0}',
  'Ekran kartı bağlantısı koptu. Yeniden başlatmak için tıkla.': 'Lost the connection to the graphics card. Click to restart.',
  // menü
  'Çapacı': 'Rider',
  'Adın': 'Your name',
  'Kabuğun': 'Your shell',
  'Arduvaz': 'Slate',
  'Pas': 'Rust',
  'Kemik': 'Bone',
  'Obsidyen': 'Obsidian',
  'Yosun': 'Moss',
  'Bakır': 'Copper',
  'Sür': 'Ride',
  'A / D, ok tuşları ya da fare: yön. Boşluk: dal / çık. Shift ya da farenin sol tuşu: hızlan. E: böğür. C basılı: uzaktan bak. Solucan asla durmaz.':
    'A / D, arrow keys or mouse: steer. Space: dive / surface. Shift or left mouse button: boost. E: roar. Hold C: far view. The worm never stops.',
  'Ana menü': 'Main menu',
  'Ses': 'Sound',
  'Sesi aç': 'Unmute',
  'Sesi kapat': 'Mute',
  // oyun
  'puan': 'points',
  'Sıra': 'Rank',
  'kızıltuz': 'redsalt',
  'En büyükler': 'Leaderboard',
  'Nefes': 'Breath',
  'Dayanıklılık': 'Stamina',
  'Dal': 'Dive',
  'Çık': 'Surface',
  'Boşluk': 'Space',
  'Fırtınanın içindesin': 'You are inside the storm',
  'Düz git, çıkıyorsun': 'Keep straight, you are getting out',
  'Sağa çek!': 'Pull right!',
  'Sola çek!': 'Pull left!',
  'Fırtınaya {0} m': 'Storm in {0} m',
  'Direniyor: sola çek': 'Resisting: pull left',
  'Direniyor: sağa çek': 'Resisting: pull right',
  'Nefesin bitiyor': 'Running out of breath',
  'Kum altında': 'Under the sand',
  'Dalıyor': 'Diving',
  'Çıkıyor': 'Surfacing',
  'Nefes topluyor': 'Catching breath',
  'Yüzeyde': 'On the surface',
  'Oyun göstergeleri': 'Game display',
  'Adsız': 'Nameless',
  'Fırtına aldı:': 'Taken by the storm:',
  'kırdı:': 'broke:',
  '{0} kırıldı': '{0} is broken',
  '{0} sn havada kaldın': '{0} s in the air',
  '{0} sn': '{0} s',
  '{0} dk {1} sn': '{0} min {1} s',
  // ölüm
  'Kırdığın solucan': 'Worms broken',
  'Süre': 'Time',
  'Yeniden sür': 'Ride again',
  'Menüye dön': 'Back to menu',
  'Sonuç': 'Result',
  'Fırtına yuttu': 'Swallowed by the storm',
  'Kırıldın': 'You broke',
  'Arenanın dışında 4 saniyeden uzun kaldın.': 'You stayed outside the arena for more than 4 seconds.',
  'Bir solucana çarptın.': 'You hit a worm.',
  '{0} ile kafa kafaya çarpıştın.': 'You and {0} collided head-on.',
  '{0} adlı solucanın gövdesine çarptın.': 'You hit the body of {0}.',
  // ipuçları
  'ya da fareyle yön ver': 'or the mouse to steer',
  'Parmağınla sağa sola yön ver': 'Steer left and right with your finger',
  'Kızıl damarları izle, yedikçe büyürsün': 'Follow the red veins, you grow as you eat',
  'ile dal, gövdelerin altından geç': 'to dive and pass under bodies',
  'Dal düğmesine bas, gövdelerin altından geç': 'Press Dive to pass under bodies',
  'ile hızlan, önüne kırıp gövdene çarptır': 'to boost, cut in front and make them hit you',
  'Hızlanınca önüne kırıp gövdene çarptırabilirsin': 'When boosting, cut in front and make them hit you',
  'Direnince zinciri ters yana çek': 'When it resists, pull the chain the other way',
  'Direnince ters yana sürükle': 'When it resists, drag the other way',
  'böğür': 'to roar',
};

export const BOT_NAMES_EN = [
  'Dustdevil', 'Scorched Rock', 'Auntie Mirage', 'Barefoot', 'Old Salty', 'Hot Wind', 'Sunstruck',
  'Thirsty Ray', 'Desert Rose', 'Sandspud', 'Camelthorn', 'Frying Pan', 'Scorpion Joe', 'Steppe Belle',
  'Carob', 'Dry Well', 'Dusty Duke', 'Cracked Jug', 'No Oasis', 'Lord Dune', 'Grandpa Gale',
  'Lady Date', 'Hot Stone', 'Shadeless', 'Caravan Stray', 'Headwind',
];

function pick() {
  if (typeof window === 'undefined') return 'tr'; // testler
  let saved = null;
  try {
    saved = localStorage.getItem(LANG_KEY);
  } catch {
    /* kapalı depolama */
  }
  const asked = new URLSearchParams(location.search).get('dil') || saved;
  if (asked === 'tr' || asked === 'en') return asked;
  return /^tr\b/i.test(navigator.language || '') ? 'tr' : 'en';
}

export const lang = pick();

export function t(text, ...values) {
  const line = lang === 'en' ? (EN[text] ?? text) : text;
  return line.replace(/\{(\d)\}/g, (_, i) => values[i]);
}

// Dil değişince sayfa baştan açılır: bütün yazılar tek seferde, eksiksiz değişir.
export function switchLang() {
  try {
    localStorage.setItem(LANG_KEY, lang === 'en' ? 'tr' : 'en');
  } catch {
    /* kapalı depolama */
  }
  const url = new URL(location.href);
  url.searchParams.set('dil', lang === 'en' ? 'tr' : 'en');
  location.replace(url);
}
