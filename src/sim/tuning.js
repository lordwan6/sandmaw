// Simülasyona özel ayarlar. Ortak sabitler src/config.js içindedir; burada yalnızca
// fizik, kural ve bot davranışını belirleyen değerler bulunur. Birim: metre, saniye.

export const STEP = {
  max: 1 / 60, // alt adım üst sınırı
  maxFrame: 0.25, // tek step() çağrısında ilerlenecek en uzun süre (sekme arkada kalırsa)
};

export const PHYS = {
  gravity: 17,

  // Dönüş: küçük (yarıçap 14) -> dev (yarıçap 32). Kayma bedeliyle ~75 m -> ~190 m dönüş yarıçapı
  yawMax: [0.461, 0.191], // rad/s
  // Komut iki kattan geçer: zincir ağır ağır gerilir, sonra baş atalet yüzünden geç başlar, biraz savrulur, geç durur
  pullRise: [0.35, 0.8], // s, zincir gerginliğinin %90'a varması
  yawFreq: [5.9, 3], // rad/s, başın dönüş yayının sıklığı; küçük = ağır
  yawDamp: 0.53, // < 1: hedefi biraz aşar
  grip: [3.7, 2.3], // hız yönünün başa yetişme hızı (1/s); küçük = daha çok kayar
  gripLoss: 0.2, // tam dönüşte yitirilen tutuş payı
  sideSlide: 1.3, // yan yamaçta aşağı kayma (yerçekimi payı)
  airSteer: 0.4, // havadayken kalan dönüş yetkisi
  airGrip: 0.8, // havadayken yörünge neredeyse değişmez
  maxSlip: 0.7,

  // İtki = sürükleme dengesi baseSpeed'de kurulur
  thrust: 9, // m/s²
  overDrag: 0.45, // baseSpeed üstündeki ek sürüklemenin payı; yokuş aşağı daha çok hızlanır
  airDrag: 0.12, // havada kalan sürükleme oranı
  slipDrag: 0.5, // yana kaymanın hız bedeli

  // Kum teması (baş)
  headDamp: 20,
  headPush: 8,
  headCling: [0.6, 0.12], // tepe aşarken devi momentumu taşır; karın hâlâ kuma gömülüyken tutunma
  embed: 0.45, // merkez bu kadar yarıçap yükselince karın kumdan çıkar
  footprint: 12, // m, zemini örnekleyen ayak izinin üst sınırı
  headFloor: 0.6, // en fazla bu kadar yarıçap gömülür

  // Çakılma
  slamMin: 4.5, // m/s, altındaki inişler olay üretmez
  slamBase: 0.18, // en hafif çakılmanın şiddeti; her çakılma ağır duyulur
  slamCurve: 1.7, // şiddet 1'e doygunlaşarak yaklaşır
  slamFull: 30, // m/s, doygunlaşmadan önceki şiddet = 1 (orta boy için)
  slamMass: [0.75, 1.5], // küçük -> dev, aynı çarpma hızının şiddeti
  slamDrop: 0.012, // düşülen her metrenin eklediği şiddet
  slamCooldown: 1.5,
  slamAirTime: 0.18,
  hop: 0.8, // m; baş bu kadar kalkınca düşüş sayılmaya başlar
  // Çakılınca kum ezilir: baş derine gömülür, hız biraz yiter, sonra ağır ağır doğrulur
  crush: 0.42, // * yarıçap, şiddet 1 iken en derin ezilme
  crushFreq: [3.6, 1.8], // 1/s; en derin an 1/freq saniye sonra
  trench: 0.8, // ezilen çukurun gövdeye kalan payı
  jolt: [6, 10], // m/s, şiddet 1 iken yitirilen hız

  // Gövde zinciri
  bodyGravity: 25, // gerilen halat gibi başa göre daha çabuk iner
  bodyDamp: 24,
  bodyPush: 13,
  bodyCling: 7,
  bend: 12, // komşulara uyma, yalnız konum (1/s)
  bendStiff: 220, // eğilme direnci (1/s²), küçük yaratıkta; yarıçapla ters orantılı azalır
  strain: 16, // komşu düğüm hız farkını söndürme (1/s)
  maxSlope: 0.88, // komşu düğümler arası dikey fark / aralık
  bodyFloor: 0.45,

  // Tünel: gömülü düğümü çevreleyen kum iki yönlü tutar
  holdSpan: 0.4, // bu kadar yarıçap gömülünce tutuş tamdır
  holdDamp: 60,
  holdPush: 45,

  // Duruş: arka bölüm kademeli batar
  sinkFrom: 0.72, // boyun bu oranından sonra; görünen gövdeyle aynıdır
  sinkDepth: 1.2, // * yarıçap, kuyruk ucu

  slack: 18, // m/s; gövde doğrulup uzarken bir düğümün yol üzerinde fazladan alabileceği hız
  slackTop: 1.35, // * slack; kesin sınır
  nodeFall: 50, // m/s; gövde parçası kuma bundan hızlı oturmaz (dev kütle ağır görünür)
  lateShare: 0.05, // geciken payın komşular arası en büyük farkı (* aralık)
  headSunk: 0.72, // * yarıçap; yüzeydeki baş zeminin en çok bu kadar altına iner (dalmış sayılmaz)

  pathStep: 1, // baş yolunun örnek aralığı
  pathSize: 2048, // 2'nin kuvveti; 2048 m geçmiş (en uzun gövde 1600 m)
};

// Hızlanma (BOOST'un hissi): ağır gövde hızını yavaş toplar, yavaş bırakır
export const SURGE = {
  rise: 0.5, // s
  fall: 0.8, // s
  air: 0.2, // havadayken hız toplama/bırakma payı
  yaw: 0.65, // açısal hız, hız çarpanının bu üssüyle artar; 1'den küçük = dönüş yarıçapı büyür
  weave: 0.16, // rad, gövdenin sağa sola çırpınışı
  waveLength: 1.1, // * yarıçap / rad: çırpınışın boyu
};

export const PLUNGE = {
  accel: [34, 62], // m/s², dalış yayının sertliği (küçük -> dev)
  maxSlope: [0.6, 0.66], // yerin eğimine göre en dik dalış/çıkış (küçük -> dev)
  exit: 4, // * sqrt(yarıçap) m/s: yüzeye çıkış hızı; başı biraz havaya kaldırır
  follow: 1.2, // * yarıçap: kum altında zemini izlerken yumuşatma
  steer: 0.92, // kum altında dönüş yetkisi
  gravityShare: 0.5, // tünelde eğimin hıza etkisi
  under: 0.5, // * yarıçap: baş bundan derinse "kum altında" (dive olayı)
  out: 0.35, // * yarıçap: bundan sığsa yüzeyde (breach olayı)
};

export const GROWTH = {
  rate: 2.2, // yenen kütlenin bedene işlenme hızı (1/s)
  maxLengthRate: 16, // m/s; gövde ilerleme hızından yavaş uzar, kuyruk asla geri kaymaz
};

export const RULES = {
  bodyHalfWidth: 1.1, // * yarıçap
  halfHeight: 0.5, // * yarıçap; düşey açıklık
  buried: 0.8, // * yarıçap; bundan derindeki parça yüzeydekine değmez
  shallow: 0.55, // * yarıçap; bundan sığ olan yüzeyde sayılır
  snout: 1.2, // * yarıçap; çarpışma ucunun merkezi, düğüm 0'ın önünde. snout + noseWidth = kör başın ucu (~1.6)
  mouthAhead: 1.2, // * yarıçap; yeme dairesinin merkezi (dairenin önü başın ucunu biraz geçer)
  mouthWidth: 1.1, // * yarıçap; ağzın yarı genişliği
  noseWidth: 0.4, // * yarıçap; ucun yarı genişliği
  // Oyuncunun ucu botlarınkinden biraz küçüktür: kıl payı sıyırmalar affedilir
  playerSnout: 1.05,
  playerNose: 0.2,
  playerHead: 0.75, // baş kapsülünün yarı genişliği (botlarda headHalfWidth)
  headHalfWidth: 1, // * yarıçap; baş kapsülü (düğüm 0 -> burun ucu)
  headTie: 1.1, // kütle oranı bunun altındaysa ikisi de ölür
  stormTime: 4,
  dropShare: 0.6,
  respawn: [3, 6.5],
  botMass: [100, 600],
  botRespawnMass: [85, 320],
  smallBots: 3, // başlangıçta oyuncunun boyunda ya da daha küçük doğan bot sayısı
  smallMass: [85, 105],
};

export const VEIN = {
  massPerCell: 0.5, // tam dolu hücrenin kütlesi
  length: [170, 480],
  halfWidth: [7, 12],
  density: [0.35, 0.62],
  richDensity: 0.8,
  richShare: 0.2, // merkezden uzak, geniş ve yoğun damarlar
  biteRate: 16, // 1/s, ağzın altındaki hücrenin boşalma hızı
  bloomTime: 14, // s, yeni damarın kuma yayılma süresi
  bloomTick: 0.2,
  eatEvents: 6, // yaratık başına saniyede en çok
};

// Botların becerisi: her doğuşta 0 (acemi) .. 1 (usta) çekilir
export const SKILL = {
  curve: 1.4, // > 1: acemiler çoğunlukta
  notice: [1.7, 0.4], // s, önünden geçen gövdeyi fark etme gecikmesi (acemi -> usta)
  foresee: [0.2, 1.6], // s, rakip başın gideceği çizgiyi bu kadar ileri kestirir
  headOn: 1.6, // s, karşıdan gelen baş bundan kısa kestirilmez: kesişmeyi görmez ama tokuşmaktan kaçar
  slow: [0.22, 0], // s, tepki süresine eklenen pay
  truce: 60, // s, oyuncu doğduktan sonra kimse onu avlamaz
  boostEvery: [14, 34], // s, hızlanma isteği aralığı
  boostLast: [0.8, 2], // s
};

// Kıl payı geçiş: baş, bir gövdeye değmeden çok yakınından geçerse
export const SKIM = {
  gap: 1.15, // * yarıçap; çarpışma payının üstüne eklenen yakınlık
  hold: 0.22, // s, en az bu kadar sürmeli
  most: 1.3, // s, bitmese de bu kadar sürünce sayılır
  again: 6, // s, aynı gövde bundan önce yeniden sayılmaz
  chain: 7, // s, arka arkaya sıyırmalar bu süre içinde zincir olur
  stamina: 0.3,
  mass: 4, // * zincir (en çok 5)
};

export const SPOILS = {
  streak: 12, // s, bu süre içindeki kırışlar art arda sayılır
  streakMass: 10, // * art arda sayısı (ikinciden başlayarak)
  crownMass: 50, // kum kralını kırınca
  crownFrom: 200, // taç için gereken en az kütle
};

// Kızıltuz püskürmesi: önce kum kabarır, sonra damar yüzeye fışkırır
export const GEYSER = {
  first: [24, 38], // s
  every: [55, 85], // s
  warn: 9, // s
  pour: 2.4, // s
  stay: 18, // s, haritada işaretli kalır
  radius: 45, // m
  reach: 60, // m, bu yakınlığa gelen yetişmiş sayılır
};

// Hayvanın inadı (temper.js). Çekiş, sürücünün dönüş yetkisinin payı olarak verilir
export const TEMPER = {
  torque: 0.45, // en çok
  botShare: 0.4, // botlarda çekişin payı
  grace: 12, // s, doğumdan sonra inat yok
  every: [9, 20], // s, iki inadın başlangıcı arası
  warn: 0.55, // s, strain yükselir ama çekiş henüz yoktur
  last: [1, 2.5], // s
  rise: 0.3, // s, çekişin dolma süresi
  fall: 0.3,
  counter: 1.6, // tam karşı çekişte süre bu kadar daha hızlı tükenir
  sight: 2.5, // s, önünde bu süre içinde gövde varsa inat yok
  effort: 0.5, // sert dönüş ve tırmanıştan gelen direncin tavanı
};
