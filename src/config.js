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
export const ROAR = { cooldown: 5, length: 3.2 }; // s, E tuşu: böğürme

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
export const SKINS = [
  { id: 'arduvaz', name: 'Arduvaz', shell: 0x2f4a52, trim: 0x7d6a4a, belly: 0xb9a384, glow: 0xffa53a },
  { id: 'pas', name: 'Pas', shell: 0x6b2f1f, trim: 0x2a1a17, belly: 0xc7a07a, glow: 0x59e0d0 },
  { id: 'kemik', name: 'Kemik', shell: 0xb8ab90, trim: 0x5a4c3c, belly: 0x8d7a62, glow: 0xff5a4a },
  { id: 'obsidyen', name: 'Obsidyen', shell: 0x1c1a22, trim: 0x4b3b63, belly: 0x5d5360, glow: 0xb07bff },
  { id: 'yosun', name: 'Yosun', shell: 0x46512f, trim: 0x8a7433, belly: 0xa89a72, glow: 0xc9ff5e },
  { id: 'bakir', name: 'Bakır', shell: 0x8a4f2b, trim: 0x2f6b62, belly: 0xcbb08a, glow: 0x6fd3ff },
];
