// İlk 20 saniyenin ipuçları: en çok üç kısa cümle, teker teker. Ayrıca ilk inatta bir kez, tek cümle.
// Oyuncu işi yapınca ipucu hemen kalkar ve bir daha gösterilmez.
import { t } from '../i18n.js';

const START = 0.7; // s, sürüş başlayınca ilk ipucuna kadar
const GAP = 0.45; // s, iki ipucu arası
const STAY = 7; // s, yapılmasa da en çok bu kadar kalır
const WINDOW = 20; // s, bundan sonra yeni ipucu açılmaz
const THANKS = 0.4; // s, "yapıldı" parıltısı
const SALT_ENOUGH = 4; // damarın üstünden gerçekten geçmiş sayılan kızıltuz

const HINTS = [
  { key: 'yon', text: [['A'], ['D'], 'ya da fareyle yön ver'], touch: ['Parmağınla sağa sola yön ver'] },
  { key: 'tuz', text: ['Kızıl damarları izle, yedikçe büyürsün'] },
  { key: 'dal', text: [['Boşluk'], 'ile dal, gövdelerin altından geç'], touch: ['Dal düğmesine bas, gövdelerin altından geç'] },
  { key: 'hiz', text: [['Shift'], 'ile hızlan, önüne kırıp gövdene çarptır'], touch: ['Hızlanınca önüne kırıp gövdene çarptırabilirsin'] },
];

// Hayvan ilk kez inat edince sıraya bakmadan açılır
const STUBBORN = { key: 'inat', text: ['Direnince zinciri ters yana çek'], touch: ['Direnince ters yana sürükle'] };

// Yol gösteren ipuçları bitince bir kez görünür; dokunmatikte tuş olmadığı için çıkmaz
const ROAR = { key: 'bogur', text: [['E'], 'böğür'] };

export function createHints({ recall, remember, storeKey }) {
  const element = document.createElement('p');
  element.className = 'kk-hint';
  element.setAttribute('role', 'status');
  const touch = window.matchMedia?.('(pointer: coarse)');
  const known = new Set((recall(storeKey) || '').split(','));

  let queue = [];
  let current = null;
  let clock = 0; // sürüşün başından beri
  let wait = 0; // sıradaki ipucuna kalan
  let shown = 0; // görünen ipucunun yaşı
  let steering = 0;
  let salt = 0;
  let settled = 0; // inat ipucu açıkken hayvanın yatıştığı süre

  function open(hint) {
    current = hint;
    shown = 0;
    const parts = (touch?.matches && hint.touch) || hint.text;
    element.replaceChildren(
      ...parts.map((part) => {
        const node = document.createElement(Array.isArray(part) ? 'kbd' : 'span');
        node.textContent = t(Array.isArray(part) ? part[0] : part);
        return node;
      }),
    );
    element.classList.remove('is-done');
    element.classList.add('is-on');
  }

  function close() {
    if (current === ROAR) learn('bogur');
    current = null;
    wait = GAP;
    element.classList.remove('is-on');
  }

  function learn(key) {
    if (known.has(key)) return;
    known.add(key);
    remember(storeKey, [...known].filter(Boolean).join(','));
    queue = queue.filter((hint) => hint.key !== key);
    if (current?.key === key) {
      element.classList.add('is-done');
      shown = STAY - THANKS;
    }
  }

  function stubborn(dt, bucking) {
    if (current === STUBBORN) {
      settled = bucking ? 0 : settled + dt;
      if (settled > 0.8) learn('inat');
      return;
    }
    if (!bucking || known.has('inat')) return;
    if (current) queue.unshift(current);
    settled = 0;
    open(STUBBORN);
  }

  return {
    element,

    start() {
      close();
      queue = HINTS.filter((hint) => !known.has(hint.key));
      clock = steering = salt = 0;
      wait = START;
    },

    // `hold`: fırtına uyarısı ya da uzak bakış sürerken ipucu beklemede kalır
    update(dt, player, hold, bucking = false) {
      clock += dt;
      steering = Math.abs(player.turn || 0) > 0.4 ? steering + dt : 0;
      if (steering > 0.25) learn('yon');
      if (player.diving) learn('dal');
      if (player.boosting) learn('hiz');
      if (hold) return;
      stubborn(dt, bucking);
      if (current) {
        if ((shown += dt) >= STAY) close();
      } else if (queue.length && clock < WINDOW && (wait -= dt) <= 0) open(queue.shift());
      else if ((!queue.length || clock >= WINDOW) && clock > 8 && !known.has('bogur') && !touch?.matches) open(ROAR);
    },

    roared() {
      learn('bogur');
    },

    ate(value) {
      salt += value;
      if (salt >= SALT_ENOUGH) learn('tuz');
    },
  };
}
