// Kızıltuz ızgarasını mini harita için küçük tuvallere indirger.
// Yalnızca okur: salt.dirty alanı dünya modülünündür, buradan yazılmaz.
const FINE = 256;
const GLOW = 96;
const COARSE = 32;
const REFRESH = 0.25; // s, iki tazeleme arası en kısa süre
const ROWS = 48; // bir çağrıda okunan satır

function canvasOf(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  return canvas;
}

export function createSaltMap() {
  const fine = canvasOf(FINE);
  const glow = canvasOf(GLOW);
  const fineCtx = fine.getContext('2d');
  const glowCtx = glow.getContext('2d');
  const image = fineCtx.createImageData(FINE, FINE);
  const pixels = new Uint32Array(image.data.buffer);
  const amount = new Float32Array(COARSE * COARSE);
  const sumX = new Float32Array(COARSE * COARSE);
  const sumZ = new Float32Array(COARSE * COARSE);

  // Yoğunluk -> renk: seyrek yerde koyu kızıl, damarın ortasında parlak
  const colors = new Uint32Array(256);
  for (let i = 1; i < 256; i++) {
    const t = Math.min(1, ((i / 255) * 2.8) ** 0.8);
    const mix = (a, b) => Math.round(a + (b - a) * t * t);
    colors[i] = (Math.round(255 * Math.min(1, 0.12 + t * 1.15)) << 24) | (mix(24, 58) << 16) | (mix(20, 78) << 8) | mix(200, 255);
  }

  let version = null; // tuvallerdeki görüntünün ait olduğu sürüm
  let source = null;
  let reading = -1; // sıradaki satır; -1 ise okuma yok
  let readingVersion = null;
  let wait = 0;
  let size = 0;
  let rich = []; // zengin damarların ağırlık merkezleri, metre

  function begin(salt) {
    reading = 0;
    readingVersion = salt.version;
    source = salt.data;
    wait = REFRESH;
    amount.fill(0);
    sumX.fill(0);
    sumZ.fill(0);
  }

  function readRows(salt, rows) {
    const { data, resolution } = salt;
    const step = Math.max(1, Math.floor(resolution / FINE));
    const area = step * step;
    const block = FINE / COARSE;
    const end = Math.min(FINE, reading + rows);
    for (let z = reading; z < end; z++) {
      const coarseRow = Math.floor(z / block) * COARSE;
      for (let x = 0; x < FINE; x++) {
        let sum = 0;
        for (let j = 0; j < step; j++) {
          const row = (z * step + j) * resolution + x * step;
          for (let i = 0; i < step; i++) sum += data[row + i];
        }
        const mean = (sum / area) | 0;
        pixels[z * FINE + x] = colors[mean];
        if (mean > 0) {
          const cell = coarseRow + ((x / block) | 0);
          amount[cell] += mean;
          sumX[cell] += mean * x;
          sumZ[cell] += mean * z;
        }
      }
    }
    reading = end;
  }

  function finish(salt) {
    reading = -1;
    version = readingVersion;
    size = salt.size;
    fineCtx.putImageData(image, 0, 0);
    glowCtx.clearRect(0, 0, GLOW, GLOW);
    glowCtx.drawImage(fine, 0, 0, GLOW, GLOW);
    let most = 0;
    for (const v of amount) most = Math.max(most, v);
    const meters = size / FINE;
    rich = [];
    for (let i = 0; i < amount.length; i++) {
      if (most === 0 || amount[i] < most * 0.3) continue;
      rich.push({
        x: (sumX[i] / amount[i] + 0.5) * meters - size / 2,
        z: (sumZ[i] / amount[i] + 0.5) * meters - size / 2,
      });
    }
  }

  return {
    fine,
    glow,
    get size() {
      return size;
    },
    // Okuma birkaç çağrıya bölünür ki tek kare uzamasın; yeni görüntü hazır olunca true döner.
    update(salt, dt) {
      wait -= dt;
      if (!salt?.data) return false;
      if (salt.data !== source) {
        begin(salt); // yeni ızgara (ilk açılış ya da yeni oyun): beklemeden tamamını oku
        readRows(salt, FINE);
      } else if (reading >= 0) {
        readRows(salt, ROWS);
      } else {
        if (wait <= 0 && salt.version !== version) begin(salt);
        return false;
      }
      if (reading < FINE) return false;
      finish(salt);
      return true;
    },
    // Görüş dışındaki en yakın zengin damarlar; birbirinden ayrı yönlerde en çok `count` tane
    nearestRich(x, z, beyond, count) {
      const found = [];
      for (const spot of rich) {
        const distance = Math.hypot(spot.x - x, spot.z - z);
        if (distance > beyond) found.push({ x: spot.x, z: spot.z, distance, angle: Math.atan2(spot.z - z, spot.x - x) });
      }
      found.sort((a, b) => a.distance - b.distance);
      const picked = [];
      for (const f of found) {
        if (picked.every((p) => Math.cos(p.angle - f.angle) < 0.8)) picked.push(f);
        if (picked.length === count) break;
      }
      return picked;
    },
  };
}
