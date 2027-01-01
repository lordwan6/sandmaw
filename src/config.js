// Sandmaw — ortak ayarlar. Birim: metre, saniye. Y yukarı.
// Yön (heading) h: ileri = (cos h, 0, sin h), sağ = (-sin h, 0, cos h). h artarsa SAĞA döner.

export const WORLD = {
  seed: 7341,
  size: 2800, // yükseklik haritasının kapladığı kare, merkezi (0,0)
  resolution: 2048, // bir kenardaki örnek sayısı
  arenaRadius: 1000, // oynanabilir daire
  windAngle: 0.55, // rüzgârın ESTİĞİ yön (radyan)
};

export const SUN = {
  azimuth: 2.35, // güneşin bulunduğu yön (radyan, heading ile aynı tanım)
  elevation: 0.36, // ufuktan yükseklik (radyan) — alçak güneş, uzun gölgeler
};

export const CREATURE = {
  maxCreatures: 14,
  maxNodes: 96, // omurga düğümü üst sınırı
  startMass: 100,
  baseSpeed: 40, // m/s, asla durmaz
  minSpeed: 26,
  maxSpeed: 60,
  // mass -> ölçüler (v0.5: bir kat daha dev)
  radius: (mass) => Math.min(32, 14 * Math.pow(mass / 100, 0.19)),
  length: (mass) => Math.min(1600, 340 * Math.pow(mass / 100, 0.39)),
  spacing: (radius) => radius * 0.8, // omurga düğümleri arası yay uzunluğu
  // gövde merkezinin zeminden yüksekliği = radius * rideHeight (yaklaşık yarısı gömülü)
  rideHeight: 0.05,
  // Sürücü, düğüm 0'ın bu kadar yarıçap GERİSİNDE durur
  saddleBack: 4.2,
};

// Hızlanma (Shift / farenin sol tuşu): dayanıklılık bitince soluklanır
// E tuşu: böğürme. Menzildeki, senden çok iri olmayan solucanlar ürker, dalmış olan yüzeye fırlar.
// range m, brave: bu kütle oranının üstündekiler aldırmaz, fear s
export const ROAR = { cooldown: 7, length: 3.2, range: 330, brave: 1.35, fear: 3 };

// Oyun türleri. seconds: süre sınırı; closing: fırtına kapanır, ölen geri gelmez. Yarıçap önce radius'a, sonra end'e iner
export const MODES = {
  serbest: { id: 'serbest' },
  sure: { id: 'sure', seconds: 180 },
  firtina: { id: 'firtina', closing: { calm: 20, over: 280, radius: 230, end: 110, endOver: 70 } },
};

export const BOOST = {
  speed: 1.55, // hız çarpanı
  stamina: 5, // s, dolu dayanıklılıkla hızlanma süresi
  recharge: 9, // s, sıfırdan dolma süresi
  minStamina: 0.2, // yeniden hızlanmak için gereken oran
};

export const DIVE = {
  depth: 1.9, // tam dalışta merkez, zeminin bu kadar yarıçap altında
  breath: 7, // s, dolu nefesle kum altında kalma süresi
  recharge: 11, // s, sıfırdan dolma süresi
  minBreath: 0.25, // yeniden dalmak için gereken nefes oranı
};

// Kızıltuz: kuma serili kırmızı mineral tozu, yoğunluk ızgarası olarak tutulur
export const SALT = {
  size: 2048, // m, merkezi (0,0)
  resolution: 512, // hücre kenarı 4 m
  veins: 46,
  color: 0xd3261c,
};

// Renk takımları: kabuk, kabuk vurgusu, karın, kristal/göz ışıması
// 'need': açılması için tamamlanacak hedef sayısı. Kilitli olanlar sonda durur; botlar yalnız açıkları giyer.
export const SKINS = [
  { id: 'arduvaz', name: 'Arduvaz', shell: 0x2f4a52, trim: 0x7d6a4a, belly: 0xb9a384, glow: 0xffa53a },
  { id: 'pas', name: 'Pas', shell: 0x6b2f1f, trim: 0x2a1a17, belly: 0xc7a07a, glow: 0x59e0d0 },
  { id: 'kemik', name: 'Kemik', shell: 0xb8ab90, trim: 0x5a4c3c, belly: 0x8d7a62, glow: 0xff5a4a },
  { id: 'obsidyen', name: 'Obsidyen', shell: 0x1c1a22, trim: 0x4b3b63, belly: 0x5d5360, glow: 0xb07bff },
  { id: 'yosun', name: 'Yosun', shell: 0x46512f, trim: 0x8a7433, belly: 0xa89a72, glow: 0xc9ff5e },
  { id: 'bakir', name: 'Bakır', shell: 0x8a4f2b, trim: 0x2f6b62, belly: 0xcbb08a, glow: 0x6fd3ff },
  { id: 'kor', name: 'Kor', shell: 0x3b1613, trim: 0xb8481f, belly: 0x9a6a50, glow: 0xff6a2a, need: 3 },
  { id: 'sedef', name: 'Sedef', shell: 0xcfcac0, trim: 0x5f8a92, belly: 0xd9bfae, glow: 0x9fe8ff, need: 8 },
  { id: 'altin', name: 'Altın', shell: 0xa87a26, trim: 0x33240f, belly: 0xd8bd84, glow: 0xffe27a, need: 14 },
];
export const FREE_SKINS = SKINS.filter((s) => !s.need).length;
