// Yaratığın örneklenmiş (instanced) malzemeleri. Gövde bükülmesi, palet kürekleme, kuma gömülme
// ve renk takımları gölgelendiricide yapılır; CPU yalnız halka başına birkaç sayı yazar.
import * as THREE from 'three';
import { SKINS } from '../config.js';
import { HINGE_GLSL } from './plates.js';

export const shared = {
  uTime: { value: 0 },
  uSunView: { value: new THREE.Vector3(0, 1, 0) }, // rider-material.js kullanır
  uSand: { value: new THREE.Color().setRGB(0.56, 0.305, 0.13) },
  uDetail: { value: null }, // döşenebilir yakın plan ayrıntısı: RG eğim, B ton
  uHuman: { value: null }, // insan ölçeği (4 m = 1 kare): RG eğim, B ton
  uPivot: { value: new THREE.Vector3() }, // ağız perdesinin menteşesi ve ağız merkezinin yüksekliği, baş çerçevesinde
  uMouth: { value: 0 },
  uSkins: { value: SKINS.flatMap((s) => [s.shell, s.trim, s.belly, s.glow].map((c) => new THREE.Color(c))) },
};

// iBend: yanal eğrilik, dikey eğrilik, incelme eğimi, faz
// iGround: zemin y, eğim x, eğim z, renk takımı + örnek tohumu (kesir)
// iMisc: ışıma, öndeki kıvrımın gerilmesi (oran), kum (tam kısım: yeni örtü 0..63, kesir: sabit pay), kürek vuruşunun genliği
const VERT_PARS = /* glsl */ `
attribute vec4 iBend;
attribute vec4 iGround;
attribute vec4 iMisc;
#ifdef KK_PADDLE
attribute float aSide;
mat3 kkRow() {
  float ph = iBend.w + aSide * 0.35;
  float s = 0.50 * iMisc.w * sin(ph);
  float l = aSide * (0.10 - 0.34 * iMisc.w * max(cos(ph), -0.35));
  float cs = cos(s * aSide), ss = sin(s * aSide), cl = cos(l), sl = sin(l);
  return mat3(cs, 0.0, -ss, 0.0, 1.0, 0.0, ss, 0.0, cs) * mat3(1.0, 0.0, 0.0, 0.0, cl, sl, 0.0, -sl, cl);
}
#endif
#ifdef KK_PLATE
${HINGE_GLSL}
#endif
#ifdef KK_IRIS
// Yedi perde: her biri kendi menteşesinde döner, hafifçe içeri çekilir; sonra ağız çevresindeki yerine gider
attribute float aBlade; uniform vec3 uPivot; uniform float uMouth;
vec3 kkRoll(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c); }
vec3 kkBlade(vec3 p, float pos) {
  float j = clamp(iBend.w * 1.12 - 0.02 * mod(aBlade * 3.0, 7.0), 0.0, 1.0); // perdeler tam aynı anda oynamaz
  vec3 C = vec3(0.0, uMouth, 0.0);
  p = kkRoll((p - uPivot * pos) * mix(vec3(1.0), vec3(1.0, vec2(1.0 - 0.30 * j)), pos), -1.0472 * j);
  p += pos * (uPivot - C + vec3(-0.20 * j, (uPivot.yz - C.yz) * 0.05 * j));
  return kkRoll(p, aBlade * ${(Math.PI * 2 / 7).toFixed(6)}) + C * pos;
}
#endif
#ifdef KK_GRIND
attribute float aRing; uniform float uMouth;
vec3 kkGrind(vec3 p, float pos) { // komşu taş halkalar birbirine ters, ağır ağır döner
  float a = iBend.w * (1.0 + 0.35 * aRing) * (mod(aRing, 2.0) < 0.5 ? 1.0 : -1.0), c = cos(a), s = sin(a);
  p.y -= uMouth * pos;
  return vec3(p.x, p.y * c - p.z * s + uMouth * pos, p.y * s + p.z * c);
}
#endif
vec3 kkPlace(vec3 p) {
#ifdef KK_IRIS
  p = kkBlade(p, 1.0);
#endif
#ifdef KK_GRIND
  p = kkGrind(p, 1.0);
#endif
#ifdef KK_PLATE
  p = kkHinge(p);
#endif
#ifdef KK_PADDLE
  p = kkRow() * p * 1.3 + vec3(0.0, -0.10, aSide * 1.06);
#endif
#ifdef KK_SEG
  if (uv.y > 0.895) p.x *= 1.0 + iMisc.y; // boğumlar arasındaki deri uzar, kısalır; kabuk esnemez
#endif
  float x = p.x;
  p.yz *= 1.0 + iBend.z * x;
  p.x -= x * (iBend.x * p.z + iBend.y * p.y);
  p.z += 0.5 * iBend.x * x * x;
  p.y += 0.5 * iBend.y * x * x;
  return p;
}
vec3 kkTurn(vec3 n, vec3 p) {
  float x = p.x;
#ifdef KK_IRIS
  n = kkBlade(n, 0.0);
#endif
#ifdef KK_GRIND
  n = kkGrind(n, 0.0);
#endif
#ifdef KK_PLATE
  if (kkHinged()) { n = kkSwing(n, kkAngle()); x = kkHinge(p).x; }
#endif
#ifdef KK_PADDLE
  n = kkRow() * n;
#endif
  return normalize(vec3(n.x - x * (iBend.x * n.z + iBend.y * n.y), n.y + x * iBend.y * n.x, n.z + x * iBend.x * n.x));
}
`;

function patchVertex(shader, extraPars = '', extraMain = '') {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_PARS}${extraPars}`)
    .replace('#include <begin_vertex>', `vec3 transformed = kkPlace(position);\n${extraMain}`);
  if (shader.vertexShader.includes('#include <beginnormal_vertex>')) {
    shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = kkTurn(normal, position);');
  }
}

const COLOR_PARS = /* glsl */ `
uniform vec3 uSkins[${SKINS.length * 4}];
varying vec3 vShell; varying vec3 vTrim; varying vec3 vBelly; varying vec3 vGlow;
varying vec4 vKk; // zemine uzaklık / yarıçap, ışıma, kum miktarı, kıvrımın gerilmesi
varying vec4 vKp; // yerel konum, yeni kum örtüsü
varying vec4 vMet; // metre cinsinden yerel konum, kameraya uzaklık
varying vec3 vNl; // yerel normal
varying float vSeed;
#ifdef KK_FLAP
varying float vOpen;
#endif
`;
const COLOR_MAIN = /* glsl */ `
{
  int s = int(iGround.w + 0.005) * 4;
  vShell = uSkins[s]; vTrim = uSkins[s + 1]; vBelly = uSkins[s + 2]; vGlow = uSkins[s + 3];
  vec3 o = instanceMatrix[3].xyz;
  vec3 w = (instanceMatrix * vec4(transformed, 1.0)).xyz;
  float r = length(instanceMatrix[0].xyz);
  vKk = vec4((w.y - iGround.x - iGround.y * (w.x - o.x) - iGround.z * (w.z - o.z)) / r, iMisc.x, fract(iMisc.z) / 0.99, iMisc.y);
  vKp = vec4(position, floor(iMisc.z) / 63.0);
  vSeed = fract(iGround.w);
  vMet = vec4(position * r, distance(w, cameraPosition));
  vNl = normal;
#ifdef KK_FLAP
  vOpen = aPlate < 0.0 ? iOpen.x : iOpen.y;
#endif
}`;
const NOISE = /* glsl */ `
float kkHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float kkNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(kkHash(i), kkHash(i + vec2(1.0, 0.0)), f.x), mix(kkHash(i + vec2(0.0, 1.0)), kkHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;
const FRAG_PARS = /* glsl */ `
uniform vec3 uSand; uniform float uTime; uniform sampler2D uDetail; uniform sampler2D uHuman;
varying vec3 vShell; varying vec3 vTrim; varying vec3 vBelly; varying vec3 vGlow; varying vec4 vKk;
varying vec4 vKp; varying vec4 vMet; varying vec3 vNl; varying float vSeed;
#ifdef KK_FLAP
varying float vOpen;
#endif
#ifdef KK_GRIND
uniform float uMouth;
#endif
float kkSand = 0.0;
${NOISE}`;

function depthMaterial(defines) {
  const m = new THREE.MeshDepthMaterial();
  m.defines = { ...defines };
  m.onBeforeCompile = (s) => { s.uniforms.uTime = shared.uTime; s.uniforms.uPivot = shared.uPivot; s.uniforms.uMouth = shared.uMouth; patchVertex(s); };
  m.customProgramCacheKey = () => 'kk-depth' + Object.keys(defines).join();
  return m;
}

// Kabuk: maske dokusu + renk takımı + toplanan kum
// fine: ayrıntı dokusunun atlas boyunca tekrar sayısı
export function shellMaterial(tex, fine, defines = {}, side = THREE.FrontSide) {
  const m = new THREE.MeshStandardMaterial({
    map: tex.mask, normalMap: tex.normal, roughnessMap: tex.orm, aoMap: tex.orm,
    roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1.1, 1.1), side,
  });
  m.defines = { ...m.defines, ...defines, KK_FINE: fine.toFixed(1) };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    patchVertex(s, COLOR_PARS, COLOR_MAIN);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec3 kkMask = texture2D(map, vMapUv).rgb;
        vec3 kkOrm = texture2D(roughnessMap, vRoughnessMapUv).rgb;
        // Piksele düşen doku miktarı arttıkça ayrıntı kontrastı söner: uzak kenarlar titremez
        float kkFar = smoothstep(0.8, 8.0, length(fwidth(vMapUv)) * 2048.0);
        kkOrm.b = mix(kkOrm.b, 0.5, 0.40 * kkFar);
        kkOrm.r = mix(max(kkOrm.r, 0.16), 1.0, 0.38 * kkFar);
        vec3 kkCol = mix(vShell, vTrim, kkMask.r * mix(0.72, 0.42, max(kkFar, 1.0 - smoothstep(20.0, 60.0, vMet.w))));
        kkCol = mix(kkCol, vBelly, kkMask.g);
        vec3 kkFine = texture2D(uDetail, vMapUv * KK_FINE).rgb;
        kkOrm.b = clamp(kkOrm.b + (kkFine.b - 0.5) * 0.55, 0.0, 1.0);
        float kkWeather = kkNoise(vKp.xz * 2.3 + vSeed * 71.0); // halkadan halkaya değişen solma
        kkCol = mix(kkCol, vTrim * 0.8 + uSand * 0.12, (1.0 - kkMask.g) * 0.24 * smoothstep(0.45, 0.95, kkWeather));
        // İnsan ölçeği: yalnız yakında. Çatlak, kopuk katman, çakıl; kum çukurlara ve düzlüklere yığılır
        float kkNear = 1.0 - smoothstep(26.0, 75.0, vMet.w);
        // Baskın yüze göre düzlemsel eşleme: üst (x,z), plaka alnı (z,y), yan (x,y)
        vec3 kkMx = dFdx(vMet.xyz) * 0.25, kkMy = dFdy(vMet.xyz) * 0.25, kkAn = abs(vNl) * vec3(0.9, 1.25, 1.0);
        vec2 kkUv = vMet.xz * 0.25, kkDx = kkMx.xz, kkDy = kkMy.xz;
        if (kkAn.x > kkAn.y && kkAn.x > kkAn.z) { kkUv = vMet.zy * 0.25; kkDx = kkMx.zy; kkDy = kkMy.zy; }
        else if (kkAn.z > kkAn.y) { kkUv = vMet.xy * 0.25; kkDx = kkMx.xy; kkDy = kkMy.xy; }
        kkUv += vSeed * 7.0;
        vec3 kkH = vec3(0.5); float kkDrift = 0.0;
        if (kkNear > 0.01) {
          kkH = textureGrad(uHuman, kkUv, kkDx, kkDy).rgb;
          vec3 h2 = textureGrad(uHuman, kkUv.yx * 0.29 + 0.37, kkDx.yx * 0.29, kkDy.yx * 0.29).rgb; // iri çatlaklar, döşemeyi gizler
          kkH.rg += (h2.gr - 0.5) * 0.8;
          float n = kkNoise(vMet.xz * 0.42 + vSeed * 31.0) * 0.62 + kkNoise(vMet.xz * 1.7 + 9.0) * 0.26 + (0.5 - h2.b) * 0.5 + (0.5 - kkH.b) * 0.18;
          kkDrift = smoothstep(0.60, 0.72, n) * kkNear;
          float stone = smoothstep(0.76, 0.80, kkH.b);
          float tone = mix(0.42 + 1.16 * kkH.b, 1.0, stone) * (0.62 + 0.76 * h2.b);
          kkCol = mix(kkCol, mix(kkCol, uSand * 0.9 + 0.05, 0.55), stone * kkNear);
          kkCol *= mix(1.0, tone, 0.72 * kkNear * (1.0 - 0.5 * kkMask.g)); // büyüme çizgileri okunur kalır: kabuk kayaya dönmez
          kkOrm.g = clamp(kkOrm.g + (0.5 - kkH.b) * 0.35 * kkNear, 0.0, 1.0);
        }
        kkCol *= (0.86 + 0.30 * vSeed) * (0.30 + 1.45 * kkOrm.b) * mix(1.0, kkOrm.r, 0.50);
#ifdef KK_SEG
        float kkU = (fract((vMapUv.x - (vMapUv.x < 0.5 ? 0.004 : 0.504)) / 0.123) - 0.012) / 0.976; // atlas hücresi: dört sıra plaka
        { // başa bakan serbest dudak: aşınıp açılmış kalın kenar, hemen altında gölge; arkasında büyüme basamakları
          float plate = 1.0 - kkMask.g, chip = (kkOrm.b - 0.5) * 0.10;
          float rim = smoothstep(0.83, 0.90, kkU + chip) * (1.0 - smoothstep(0.955, 0.985, kkU));
          float step1 = smoothstep(0.60, 0.625, kkU + chip) * (1.0 - smoothstep(0.625, 0.70, kkU + chip));
          float step2 = smoothstep(0.785, 0.81, kkU + chip) * (1.0 - smoothstep(0.81, 0.835, kkU + chip));
          kkCol *= 1.0 + 0.32 * plate * (1.0 - rim);
          kkCol = mix(kkCol, mix(vTrim, vec3(0.62, 0.54, 0.43), 0.45) * 1.05, rim * plate * 0.80);
          kkCol *= 1.0 - plate * (0.16 * step1 + 0.38 * step2);
          kkOrm.r *= 1.0 - 0.75 * plate * smoothstep(0.965, 0.995, kkU);
        }
        kkOrm.r *= mix(0.50 + 0.50 * smoothstep(0.02, 0.34, kkU), 1.0, kkMask.g); // plakanın öndekinin altına giren arkası gölgede kalır
        { // boğum arası deri: soluk ve ince; gerilince açılır, sıkışınca kararır
          float w = max(vKk.w * 2.6, -0.45);
          kkCol = mix(kkCol, mix(kkCol, vec3(0.60, 0.50, 0.42) * (0.35 + 0.95 * kkOrm.b), 0.60) * (1.35 + w), kkMask.g);
          kkOrm.r = mix(kkOrm.r, max(kkOrm.r, 0.62 + 0.3 * w), kkMask.g);
        }
#endif
#ifdef KK_FLAP
        { // Kalkan plakanın altındaki deri: açıldıkça aydınlanan soluk kösele, kat yerine doğru et rengi
          float deep = smoothstep(0.42, 0.16, vKp.x);
          kkOrm.r = mix(1.0, 0.22, deep) * mix(0.35, 1.0, smoothstep(0.03, 0.30, vOpen));
          kkCol = mix(mix(vBelly, vec3(0.62, 0.55, 0.50), 0.55), vec3(0.34, 0.12, 0.09), 0.06 + 0.62 * deep) * (0.55 + 0.95 * kkOrm.b) * mix(0.45, 1.0, kkOrm.r);
          kkOrm.g = mix(0.55, 0.30, deep);
        }
#endif
#ifdef KK_GRIND
        // Boğazın karanlığı: ortaya doğru gök ışığı azalır, kor ışığı artar
        float kkRho = length(vKp.yz - vec2(uMouth, 0.0));
        kkOrm.r *= mix(0.25, 0.75, smoothstep(0.08, 0.50, kkRho));
        kkCol = mix(kkCol, vec3(0.16, 0.13, 0.11) * (0.4 + 1.2 * kkOrm.b), 0.72) * mix(0.35, 0.62, smoothstep(0.10, 0.50, kkRho)); // kara, aşınmış taş
#endif
        diffuseColor.rgb = kkCol;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(0.30 + 0.72 * kkOrm.g, 0.0, 1.0);')
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        vec3 mapN = texture2D(normalMap, vNormalMapUv).xyz * 2.0 - 1.0;
        // Küçültülmüş (mip) normalin kısalması pürüze eklenir: parıltı kırpışmaz
        roughnessFactor = min(1.0, roughnessFactor + (1.0 - min(1.0, length(mapN))) * 0.7 + 0.10 * kkFar);
        mapN.xy = mapN.xy * normalScale * mix(1.0, 0.45, kkFar) + (kkFine.rg - 0.5) * 1.1 * (1.0 - kkFar);
        normal = normalize(tbn * mapN);
        if (kkNear > 0.01) {
          vec2 kkS = (kkH.rg - 0.5) * 1.1 * kkNear * (1.0 - 0.75 * kkDrift);
          normal = normalize(getTangentFrame(-vViewPosition, normal, kkUv) * vec3(kkS, 1.0));
        }
        {
          vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          float n = (kkOrm.b - 0.5) * 0.55 + (kkOrm.r - 0.7) * -0.25;
          float px = length(fwidth(vKp.xyz));
          float flow = mix(0.5, kkNoise(vec2((vKp.x + vKp.z * 0.7) * 9.0 + vSeed * 40.0, vKk.x * 2.2 + uTime * 1.5)), smoothstep(0.11, 0.04, px));
          float grain = mix(0.5, kkNoise(vKp.xz * 5.0 + vSeed * 61.0), smoothstep(0.20, 0.07, px));
          float hSand = vKk.x + n * 0.6 + (grain - 0.5) * 0.22;
          float low = max(smoothstep(0.20, -0.02, hSand), 0.62 * smoothstep(0.62, 0.05, hSand));
          float dust = smoothstep(0.35, 0.95, dot(normal, up)) * smoothstep(1.0, 0.62, kkOrm.r + n * 0.5) * smoothstep(0.10, 0.45, kkOrm.r);
          // Plakaların altındaki dar aralıklar kumla dolmuştur: simsiyah yarık görünmez
          float packed = smoothstep(0.62, 0.22, kkOrm.r) * smoothstep(-0.15, 0.45, dot(normal, up)) * (1.0 - kkMask.g);
          kkSand = clamp(low + dust * 0.20 + packed * 0.60, 0.0, 1.0) * vKk.z * (1.0 - kkMask.b);
          // Sırtta birikmiş kum yığınları: yumuşak kenarlı, düzlüklerde
          kkSand = max(kkSand, kkDrift * smoothstep(0.62, 0.90, dot(normal, up)) * 0.70 * vKk.z * (1.0 - kkMask.b));
          // Kumdan yeni çıkmış parça: önce her yeri kaplar, sonra yanlardan şerit şerit akar, en son düz yerler açılır
          float hold = dot(normal, up) * 0.42 + 0.46 + (0.62 - kkOrm.r) * 0.45 + (flow - 0.5) * 0.55;
          float edge = 1.22 - vKp.w * 1.45;
          kkSand = max(kkSand, smoothstep(edge, edge + 0.22, hold) * min(1.0, vKp.w * 4.0) * (1.0 - 0.65 * kkMask.b));
#ifdef KK_FLAP
          kkSand *= 0.30;
#endif
#ifdef KK_GRIND
          kkSand *= 0.22; // öğüten taşta kum tutunmaz: boğaz kara kalır
#endif
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * (0.80 + 0.2 * kkOrm.b + 0.2 * grain), kkSand);
          roughnessFactor = mix(roughnessFactor, 0.96, kkSand);
        }`)
      .replace('#include <aomap_fragment>', /* glsl */ `
        float kkAo = mix(1.0, max(kkOrm.r, 0.34), 0.80);
        reflectedLight.indirectDiffuse *= kkAo;
        reflectedLight.indirectSpecular *= kkAo;
        // Güneşli kumdan yansıyan sıcak ışık: gölgede kalan dik yüzeyler kararmaz
        float kkSide = 0.5 - 0.5 * dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
        reflectedLight.indirectDiffuse += diffuseColor.rgb * uSand * kkSide * kkAo * 1.15;`)
      .replace('#include <emissivemap_fragment>', 'KK_GRIND' in defines
        ? 'float kkHot = smoothstep(0.52, 0.06, kkRho); vec3 kkEmber = mix(vGlow, vec3(1.0, 0.24, 0.035), 0.8); totalEmissiveRadiance += (kkEmber * kkMask.b * mix(0.5, 3.2, kkHot) + kkCol * kkEmber * 5.0 * kkHot) * vKk.y * (1.0 - kkSand);'
        : 'totalEmissiveRadiance += vGlow * kkMask.b * vKk.y * 2.2 * (1.0 - kkSand);');
  };
  m.customProgramCacheKey = () => 'kk-shell' + fine + Object.keys(defines).join();
  return { material: m, depth: depthMaterial(defines) };
}

// Sürücü: kemik matrisleri veri dokusunda; tek çizim çağrısıyla bütün sürücüler
export function riderMaterial(boneTexture, tex) {
  const pars = /* glsl */ `
    attribute float aBone; attribute float iRider; attribute float iDust; uniform highp sampler2D uBones;
    varying vec4 vDust; // dünya konumu, kum örtüsü
    mat4 kkBone() {
      int b = int(aBone + 0.5) * 3, r = int(iRider + 0.5);
      return transpose(mat4(texelFetch(uBones, ivec2(b, r), 0), texelFetch(uBones, ivec2(b + 1, r), 0),
        texelFetch(uBones, ivec2(b + 2, r), 0), vec4(0.0, 0.0, 0.0, 1.0)));
    }`;
  const patch = (s) => {
    s.uniforms.uBones = { value: boneTexture };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${pars}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mat3(kkBone()) * normal);')
      .replace('#include <begin_vertex>', 'vec3 transformed = (kkBone() * vec4(position, 1.0)).xyz; vDust = vec4(position, iDust);');
  };
  const m = new THREE.MeshStandardMaterial({
    map: tex.mask, normalMap: tex.normal, roughnessMap: tex.orm, metalnessMap: tex.orm, aoMap: tex.orm,
    roughness: 1, metalness: 0.75, side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (s) => {
    patch(s);
    s.uniforms.uSand = shared.uSand;
    s.uniforms.uTime = shared.uTime;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vDust; uniform vec3 uSand; uniform float uTime;\n${NOISE}`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        if (vDust.w > 0.01) { // dalıştan sonra: kum önce her yeri kaplar, kıvrımlarda ve düz yerlerde en uzun kalır
          float n = kkNoise(vec2((vDust.x + vDust.z) * 26.0, vDust.y * 12.0 + uTime * 2.2)) * 0.6 + kkNoise(vDust.xz * 60.0 + vDust.y * 40.0) * 0.4;
          float hold = 0.44 + 0.34 * dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)) + (n - 0.5) * 0.7;
          float edge = 1.18 - vDust.w * 1.42;
          float sand = smoothstep(edge, edge + 0.24, hold) * min(1.0, vDust.w * 4.0) * 0.94;
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * (0.82 + 0.3 * n), sand);
          roughnessFactor = mix(roughnessFactor, 0.97, sand);
          metalnessFactor *= 1.0 - sand;
        }`)
      .replace('#include <map_fragment>', 'vec3 kkAlbedo = texture2D(map, vMapUv).rgb; diffuseColor.rgb = kkAlbedo * kkAlbedo;');
  };
  m.customProgramCacheKey = () => 'kk-rider';
  const d = new THREE.MeshDepthMaterial();
  d.onBeforeCompile = patch;
  d.customProgramCacheKey = () => 'kk-rider-depth';
  return { material: m, depth: d };
}

// Dövme demir: çapa ve zincir. Pas, aşınmış sırtlar ve oyuklarda kum
export function metalMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x5a5550, roughness: 0.46, metalness: 0.6 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uSand = shared.uSand;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvM = position + vec3(0.0, 0.0, 3.0);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vM; uniform vec3 uSand;\n${NOISE}`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        {
          vec2 a = vM.xy * 7.0 + vM.zx * 5.0;
          float n = kkNoise(a) * 0.55 + kkNoise(a * 3.1 + 7.0) * 0.30 + kkNoise(a * 8.0) * 0.15;
          float px = length(fwidth(a));
          n = mix(n, 0.5, smoothstep(0.15, 0.9, px));
          // Çekiç izleri: gürültünün eğimi normali kırar
          vec3 dn = vec3(dFdx(n), dFdy(n), 0.0) / max(length(vec2(dFdx(n), dFdy(n))), 1e-4);
          normal = normalize(normal - dn * 0.16 * smoothstep(0.35, 0.60, n) * (1.0 - smoothstep(0.1, 0.5, px)));
          float rust = smoothstep(0.46, 0.66, n);
          float up = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
          float sand = smoothstep(0.55, 0.95, up) * smoothstep(0.60, 0.40, n) * 0.55;
          diffuseColor.rgb = mix(diffuseColor.rgb * (0.70 + 0.7 * n), vec3(0.24, 0.085, 0.035), rust * 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * 0.9, sand);
          roughnessFactor = mix(mix(0.36, 0.85, rust), 0.95, sand);
          metalnessFactor *= (1.0 - 0.8 * rust) * (1.0 - sand);
        }`);
  };
  m.customProgramCacheKey = () => 'kk-metal';
  return { material: m };
}

// Siyah halat: üç kollu burgu, ince lif, üst yüzünde toz. uv.x yarıçap biriminde boy, uv.y çevre
export function ropeMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x0d0c0b, roughness: 0.86, metalness: 0 });
  m.defines = { USE_UV: '' };
  m.onBeforeCompile = (s) => {
    s.uniforms.uSand = shared.uSand;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uSand;\n${NOISE}`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        {
          float q = vUv.y * 3.0 + vUv.x * 0.30, px = fwidth(vUv.x) * 0.30;
          float show = 1.0 - smoothstep(0.20, 0.70, px);
          float strand = abs(sin(q * 3.14159265)); // kolun sırtı 1, aradaki oluk 0
          vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
          vec3 r1 = cross(dy, normal), r2 = cross(normal, dx);
          float det = dot(dx, r1), h = strand * 0.030;
          vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
          normal = normalize(mix(normal, normalize(abs(det) * normal - g), show));
          float fibre = kkNoise(vec2(q * 9.0, vUv.x * 1.3 - vUv.y * 4.0));
          diffuseColor.rgb *= mix(1.0, (0.35 + 0.95 * strand) * (0.7 + 0.6 * fibre), show);
          float up = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * 0.5, 0.09 * smoothstep(0.3, 0.95, up) * smoothstep(0.35, 0.75, fibre));
        }`);
  };
  m.customProgramCacheKey = () => 'kk-rope';
  return { material: m };
}

// Sırttaki küçük döküntüler: örnek rengi + gürültü; üst yüzlerde kum
export function relicMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uSand = shared.uSand;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvM = position * length(instanceMatrix[0].xyz) + fract(instanceColor.rgb * 91.0) * 7.0;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vM; uniform vec3 uSand;\n${NOISE}`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        {
          vec2 a = vM.xz * 11.0 + vM.yx * 7.0;
          float n = kkNoise(a) * 0.5 + kkNoise(a * 3.3) * 0.3 + kkNoise(a * 9.0) * 0.2;
          float up = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
          vec3 dn = vec3(dFdx(n), dFdy(n), 0.0) / max(length(fwidth(a)), 1e-4);
          normal = normalize(normal - dn * 0.5);
          diffuseColor.rgb *= 0.45 + 1.1 * n;
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * (0.85 + 0.2 * n), smoothstep(0.62, 1.0, up + (n - 0.5) * 0.9) * 0.42);
        }`);
  };
  m.customProgramCacheKey = () => 'kk-relic';
  return m;
}
