// Kum yüzeyi: odağı izleyen iç içe halkalar (clipmap) + kum malzemesi.
import * as THREE from 'three';
import { WORLD, SALT } from '../config.js';
import { arenaUniform, atmosphereGLSL, glf } from './atmosphere.js';
import { heightGLSL, RIPPLE_COUNT, RIPPLE_SLOPE } from './bake.js';
import { trailGLSL, trailDetailGLSL } from './trails.js';
import { shockGLSL } from './shock.js';

export const CASTER_LAYER = 7;

// Tüm halkalar aynı köşe ızgarasını paylaşır; yalnız index tamponu değişir.
// Delik, içteki halkanın o anki yarım-adım kaymasına göre dört konumdan birindedir.
function buildGrids(n) {
  const side = n + 1;
  const pos = new Float32Array(side * side * 3);
  for (let j = 0, k = 0; j < side; j++) {
    for (let i = 0; i < side; i++, k += 3) {
      pos[k] = i - n / 2;
      pos[k + 2] = j - n / 2;
    }
  }
  const position = new THREE.BufferAttribute(pos, 3);
  const build = (hole, ox, oz) => {
    const idx = [];
    const a0 = n / 4;
    const a1 = n / 4 + n / 2;
    // Köşe önbelleği için 16'lık bloklar
    for (let bj = 0; bj < n; bj += 16) {
      for (let bi = 0; bi < n; bi += 16) {
        for (let j = bj; j < Math.min(n, bj + 16); j++) {
          for (let i = bi; i < Math.min(n, bi + 16); i++) {
            if (hole && i >= a0 + ox && i < a1 + ox && j >= a0 + oz && j < a1 + oz) continue;
            const v = j * side + i;
            if ((i + j) & 1) idx.push(v, v + side, v + 1, v + 1, v + side, v + side + 1);
            else idx.push(v, v + side, v + side + 1, v, v + side + 1, v + 1);
          }
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', position);
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
    return g;
  };
  return {
    full: build(false, 0, 0),
    rings: [build(true, 0, 0), build(true, 1, 0), build(true, 0, 1), build(true, 1, 1)],
  };
}

const vertexShader = (hf) => /* glsl */ `
#include <common>
#include <shadowmap_pars_vertex>
${heightGLSL(hf)}
${trailGLSL}
${shockGLSL}
uniform vec2 uFocus;
uniform float uHalfN;
varying vec3 vWorld;
void main() {
  float s = modelMatrix[0][0];
  vec2 p = position.xz * s + modelMatrix[3].xz;
  // Dış kenara yaklaşırken tek sayılı köşeler komşusuna kayar: halkalar arasında çatlak ve sıçrama olmaz
  vec2 d = abs(p - uFocus) / s;
  const float M = 14.0;
  float k = clamp((max(d.x, d.y) - (uHalfN - 2.0 - M)) / M, 0.0, 1.0);
  p -= mod(abs(position.xz), 2.0) * s * k;
  // Oynanan bölgede heightAt() ile birebir; uzakta tepe çizgisi basamaksız (yumuşatılmış)
  vec2 h2 = kkHeight2(p);
  float h = mix(h2.x, h2.y, smoothstep(40.0, 90.0, length(p - uFocus)));
  // Seyrek ağda karık tırtıklanır; uzakta yalnız gölgelemede kalır
  vec2 td = abs(p - uFocus);
  float carve = 1.0 - smoothstep(3.2 * uHalfN, 5.4 * uHalfN, max(td.x, td.y));
  vec3 worldPos = vec3(p.x, h + (carve > 0.0 ? kkTrail(p).r * carve : 0.0), p.y);
  // Şok halkası: ağ, halkayı taşıyamayacak kadar seyrekse yalnız gölgelemede kalır
  if (uShocks > 0) {
    float wake;
    worldPos.y += kkShock(p, wake).x * (1.0 - smoothstep(5.0, 12.0, s));
  }
  vWorld = worldPos;
  vec4 worldPosition = vec4(worldPos, 1.0);
  vec4 mvPosition = viewMatrix * worldPosition;
  #include <shadowmap_vertex>
  gl_Position = projectionMatrix * mvPosition;
}`;

const w = { x: Math.cos(WORLD.windAngle), z: Math.sin(WORLD.windAngle) };

const fragmentShader = (hf) => /* glsl */ `
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
${heightGLSL(hf)}
${trailGLSL}
${shockGLSL}
${trailDetailGLSL}
${atmosphereGLSL()}
uniform sampler2D uTerrain;
uniform sampler2D uRelief;
uniform sampler2D uCrust;
uniform sampler2D uSalt;
uniform sampler2D uNoise;
uniform sampler2D uGrain;
uniform sampler2D uRipple;
uniform sampler2D uCast;
uniform float uTime;
uniform float uFlashV; // şimşek anında gökten gelen ek dolgu
varying vec3 vWorld;

const vec2 WIND = vec2(${glf(w.x)}, ${glf(w.z)});
const vec2 ACROSS = vec2(${glf(-w.z)}, ${glf(w.x)});
const float RIP_N = ${RIPPLE_COUNT}.0;
const float RIP_S = ${RIPPLE_SLOPE}.0;

// Dallanma içinde kendiliğinden türevli okuma derleyiciye dalı düzleştirtir (her piksel her şeyi
// öder); bu yüzden dallarda türev ya da mip düzeyi açıkça verilir.
vec2 DX, DY;
vec4 grad(sampler2D t, vec2 uv, float scale) { return textureGrad(t, uv, DX * scale, DY * scale); }
float saltAt(vec2 p) { return grad(uSalt, p * ${glf(1 / SALT.size)} + 0.5, ${glf(1 / SALT.size)}).r; }

// Eğim aşağı akan taneler: gürültü akış yönünde ortalanır (ince şeritler) ve iki fazla kaydırılır.
// Koordinat döndürülmediğinden yön değişse de desen burulmaz.
float pouring(vec2 p, vec2 down, float lod) {
  float a = fract(uTime * 0.55), b = fract(uTime * 0.55 + 0.5);
  float na = 0.0, nb = 0.0;
  for (int i = 0; i < 3; i++) {
    float s = float(i) * 0.75;
    na += textureLod(uNoise, (p - down * (a * 2.4 + s)) / 15.0, lod).b;
    nb += textureLod(uNoise, (p - down * (b * 2.4 + s)) / 15.0 + 0.37, lod).b;
  }
  return clamp((mix(na, nb, abs(a * 2.0 - 1.0)) / 3.0 - 0.5) * 1.8 + 0.5, 0.0, 1.0);
}

// Dört doğrusal okumayla B-spline: 1.37 m'lik örnek aralığı gölgelemede görünmez
vec4 smoothTerrain(vec2 uv) {
  vec2 x = uv * KK_N - 0.5;
  vec2 i = floor(x), f = x - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0) / KK_N;
  vec2 b = (i + 1.5 + w3 / g1) / KK_N;
  return g0.y * (g0.x * textureLod(uTerrain, a, 0.0) + g1.x * textureLod(uTerrain, vec2(b.x, a.y), 0.0))
       + g1.y * (g0.x * textureLod(uTerrain, vec2(a.x, b.y), 0.0) + g1.x * textureLod(uTerrain, b, 0.0));
}

// Rüzgâr çerçevesinde dalgacık: xy = dünya eğimi, z = yükseklik
vec3 rippleAt(vec2 q, float wave, float steep) {
  float k = 1.0 / (wave * RIP_N);
  vec3 t = textureGrad(uRipple, q * k, vec2(dot(DX, WIND), dot(DX, ACROSS)) * k, vec2(dot(DY, WIND), dot(DY, ACROSS)) * k).xyz;
  vec2 s = (t.xy * 2.0 - 1.0) * RIP_S * steep;
  return vec3(WIND * s.x + ACROSS * s.y, t.z);
}

uint glintHash(ivec2 p) {
  uvec2 u = uvec2(p);
  uint h = u.x * 0x9E3779B1u ^ u.y * 0x85EBCA77u;
  h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 13; h *= 0x297A2D39u; h ^= h >> 16;
  return h;
}
// Dünyaya sabit hücrelerde rastgele mikro yüzeyler; güneşi göze yansıtan parlar
float glints(vec2 p, float cell, vec3 N, vec3 H) {
  vec2 q = p / cell, id = floor(q);
  uint h = glintHash(ivec2(id));
  vec4 r = vec4(uvec4(h, h >> 8, h >> 16, h >> 24) & 255u) / 255.0;
  float d = length(q - id - 0.3 - 0.4 * r.xy);
  vec3 m = normalize(N + (vec3(r.z, fract(r.x * 7.31 + r.w), r.w) - 0.5) * 1.0);
  float a = max(dot(m, H), 0.0);
  a *= a; a *= a; a *= a; a *= a; a *= a; a *= a;
  return a * smoothstep(0.30, 0.08, d) * smoothstep(0.45, 1.0, r.y) * 1.5;
}

void main() {
  vec2 p = vWorld.xz;
  vec3 rel = vWorld - cameraPosition;
  float dist = length(rel);
  vec3 V = -rel / dist;
  vec2 dx = dFdx(p), dy = dFdy(p);
  DX = dx;
  DY = dy;
  float foot = sqrt(sqrt(max(dot(dx, dx) * dot(dy, dy), 1e-12))); // piksel izi (m)
  float footLong = sqrt(max(dot(dx, dx), dot(dy, dy)));

  // --- Kumulun kendisi ---
  vec2 tuv = kkTerrainUv(p);
  vec4 T;
  #ifdef KK_HIGH
    float nearT = 1.0 - smoothstep(0.7, 1.4, footLong);
    if (nearT > 0.0) T = smoothTerrain(tuv);
    if (nearT < 1.0) {
      vec4 far = grad(uTerrain, tuv, KK_INV / KK_N);
      T = nearT > 0.0 ? mix(far, T, nearT) : far;
    }
  #else
    T = texture2D(uTerrain, tuv);
  #endif
  vec4 big = texture2D(uNoise, p / 430.0);
  vec4 mid = texture2D(uNoise, vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8) / 47.0);
  vec2 baseG = T.xy;
  float curv = T.w;
  float alongSlope = dot(baseG, WIND);
  float slip = smoothstep(0.22, 0.38, -alongSlope + (mid.b - 0.5) * 0.10);     // rüzgâr altı kayma yüzü
  float crest = smoothstep(0.5, 2.6, curv);
  float trough = 1.0 - smoothstep(-2.4, -0.3, curv);
  vec4 form = texture2D(uRelief, tuv);
  float relief = form.r * 2.0 - 1.0;                                             // çevresine göre yükseklik

  // --- Yaratık izleri ---
  vec4 tr = kkTrail(p);
  float churn = clamp(tr.g, 0.0, 1.0);
  vec4 tb = churn + abs(tr.r) > 0.01 ? kkTrailB(p) : vec4(0.0);

  // --- Şok dalgası: halka, zıplayan taneler, ardından akan kayma yüzleri ---
  float wake = 0.0;
  vec4 quake = vec4(0.0);
  if (uShocks > 0) quake = kkShock(p, wake);
  float hop = clamp(quake.w, 0.0, 1.0);

  // --- Rüzgâr dalgacıkları ---
  vec2 wp = vec2(dot(p, WIND), dot(p, ACROSS));
  vec2 warp = (textureLod(uNoise, p / 61.0, 4.0).rg - 0.5) * 4.6;
  float calm = (1.0 - 0.97 * slip) * (1.0 - churn) * (1.0 - 0.55 * crest) * (1.0 - 0.85 * hop);
  float patchy = smoothstep(0.30, 0.62, mid.g * 0.55 + big.r * 0.45 + 0.10 * trough);
  float a1 = calm * (0.40 + 0.75 * patchy);
  vec3 r1 = rippleAt(wp + warp, 0.62, 0.085);
  vec2 g = r1.xy * a1;
  float ripH = (r1.z - 0.45) * a1;
  float ripFade = 1.0 - smoothstep(0.12, 0.34, footLong);
  #ifdef KK_HIGH
    float fineFade = 1.0 - smoothstep(0.035, 0.11, footLong);
    if (fineFade > 0.0) {
      vec3 r2 = rippleAt(wp * vec2(1.0, 0.93) + warp * 0.35 + 3.7, 0.17, 0.070);
      float a2 = calm * (1.15 - 0.75 * patchy) * fineFade;
      g += r2.xy * a2;
      ripH += (r2.z - 0.45) * a2 * 0.6;
    }
  #endif
  // Orta mesafe: metrelerce uzunlukta alçak kum dalgaları
  // Uzak bakışta düzenli desen gibi okunmasın diye erken söner ve lekelenir
  float wideFade = (1.0 - smoothstep(0.30, 1.30, footLong)) * (0.35 + 0.65 * smoothstep(0.36, 0.62, mix(mid.r, big.g, 0.5)));
  vec3 r3 = rippleAt(wp + warp * 2.0, 5.6, 0.036);
  g += r3.xy * (1.0 - slip) * (1.0 - churn) * (0.30 + 0.9 * (1.0 - patchy)) * wideFade;
  float broadH = (r3.z - 0.45) * (1.0 - slip) * (1.0 - churn) * wideFade;

  // --- Kayma yüzünde kum akıntıları ---
  float flow = 0.5;
  if (slip > 0.01) {
    vec2 fuv = vec2(wp.x * 0.016, wp.y * 0.075) + warp * vec2(0.030, 0.022);
    float fl = max(log2(footLong * 38.0), 0.0) + 1.6;
    flow = textureLod(uNoise, fuv, fl).r;
    float fl2 = textureLod(uNoise, fuv + vec2(0.0, 0.006), fl).r;
    g += ACROSS * (fl2 - flow) * 1.15 * slip * (1.0 - smoothstep(0.15, 0.7, footLong));
    flow = mix(0.5, flow, 0.35 + 0.9 * smoothstep(0.35, 0.65, big.b));
  }

  // --- Tane / topak ---
  vec4 g1 = texture2D(uGrain, p / 3.1);
  vec4 g2 = texture2D(uGrain, vec2(p.y, -p.x) / 0.83 + 0.37);
  float rough = 0.16 + 0.10 * trough + 0.16 * churn;
  g += (g1.xy - 0.5) * rough;
  g += vec2(-(g2.y - 0.5), g2.x - 0.5) * (0.20 + 0.2 * churn);
  // Eşelenmiş kumda iri topaklar; alttan itilen ve akan kum ise kuru ve pürüzsüzdür
  float loose = clamp(max(tb.r * 1.3, smoothstep(0.02, 0.30, tb.g)), 0.0, 1.0);
  if (churn > 0.01) {
    vec2 c1 = grad(uGrain, vec2(p.x + p.y * 0.5, p.y - p.x * 0.5) / 15.0 + 0.11, 1.1 / 15.0).xy - 0.5;
    vec2 c2 = grad(uGrain, vec2(p.x - p.y * 0.3, p.y + p.x * 0.3) / 52.0 + mid.rg * 0.05, 1.05 / 52.0).xy - 0.5;
    g += (c1 * 0.85 * smoothstep(0.38, 0.80, mid.b) + c2 * 0.75) * churn * (1.0 - 0.85 * loose);
  }

  if (hop > 0.01) {
    // Taneler havalanır: yüzey bir an kaynar gibi pürüzlenir
    vec2 j = floor(vec2(uTime * 31.0, uTime * 23.0)) * vec2(0.37, 0.61);
    vec4 q = textureLod(uGrain, p / 6.3 + j, max(log2(footLong * 81.0), 0.0));
    g += (q.xy - 0.5) * 1.5 * hop * (1.0 - smoothstep(0.4, 2.5, footLong));
  }

  // --- Dik kenardan aşağı akan kum ---
  float steepT = length(tr.ba);
  float pour = clamp(tb.b + tb.a * 0.8, 0.0, 1.0) * smoothstep(0.28, 0.70, steepT);
  pour = max(pour, 0.85 * tb.r * smoothstep(0.04, 0.20, steepT));
  float grains = 0.5;
  if (pour > 0.02 && footLong < 1.6) {
    grains = mix(0.5, pouring(p, -tr.ba / steepT, max(log2(footLong * 34.0), 0.0)), 1.0 - smoothstep(0.5, 1.6, footLong));
    g += vec2(-tr.a, tr.b) / steepT * (grains - 0.5) * mix(1.5, 0.75, loose) * pour;
  }

  // Sarsıntı kayma yüzlerinden küçük çığlar koparır: diller hâlinde aşağı iner
  float shedding = 0.0;
  if (wake > 0.01) {
    float steepB = length(baseG);
    vec2 down = -baseG / max(steepB, 1e-3);
    float tongue = textureLod(uNoise, vec2(dot(p, vec2(-down.y, down.x)) / 46.0, dot(p, down) / 260.0 - uTime * 0.02), 1.0).g;
    shedding = wake * smoothstep(0.20, 0.44, steepB) * smoothstep(0.40, 0.60, tongue);
    if (shedding > 0.01 && footLong < 3.0) {
      float gr = mix(0.5, pouring(p * 0.7, down, max(log2(footLong * 24.0), 0.0)), 1.0 - smoothstep(0.8, 3.0, footLong));
      g += vec2(-down.y, down.x) * (gr - 0.5) * 1.6 * shedding;
      grains = mix(grains, gr, shedding);
      pour = max(pour, shedding * 0.9);
    }
  }

  // --- Kızıltuz: kuma karışmış kırmızı mineral tozu ---
  float salt = 0.0, core = 0.0;
  // Kaba mip: yakında hiç tuz yoksa (piksellerin çoğu) hepsi atlanır
  if (textureLod(uSalt, p * ${glf(1 / SALT.size)} + 0.5, 5.0).r > 0.0004) {
    vec2 sw = (mid.rg - 0.5) * vec2(15.0, 13.0) + (textureLod(uNoise, p.yx / 13.0, 1.0).rg - 0.5) * 5.0;
    float d0 = saltAt(p + sw);
    // Rüzgârla sürüklenen ince tüller: yoğunluk rüzgâr üstünden okunur, akıntı çizgileriyle kesilir
    float streak = textureLod(uNoise, vec2(wp.x * 0.007, wp.y * 0.080) + warp * 0.012, max(log2(footLong * 24.0), 0.0)).b;
    float d1 = saltAt(p + sw * 0.7 - WIND * 9.0);
    float d2 = saltAt(p + sw * 0.5 - WIND * 21.0);
    float wisp = max(d1 * 0.62, d2 * 0.40) * smoothstep(0.47, 0.66, streak);
    float dens = max(d0, wisp) * (0.62 + 0.76 * mid.r);
    if (dens > 0.004) {
      // Toz önce dalgacık çukurlarında ve tane aralarında birikir
      float bed = 0.30 * (1.0 - r1.z) * ripFade + 0.15 * (1.0 - ripFade)
                + 0.36 * g1.w + 0.24 * g2.w + 0.24 * (mid.b - 0.5) + 0.06;
      float soft = mix(0.10, 0.55, smoothstep(0.04, 0.70, footLong));
      salt = smoothstep(bed - soft, bed + soft, dens * 1.30) * smoothstep(0.004, 0.10, dens);
      core = smoothstep(0.50, 0.92, d0 * (0.70 + 0.60 * mid.g)) * salt;
      // Gövde geçince toz kuma karışır
      salt *= 1.0 - 0.55 * churn;
      core *= 1.0 - 0.80 * churn;
      if (core > 0.02 && footLong < 0.8) {
        float cf = core * (1.0 - smoothstep(0.25, 0.8, footLong));
        vec4 k = grad(uCrust, p / 5.3 + mid.rg * 0.06, 1.0 / 5.3);
        g += (k.ba - 0.5) * 0.85 * cf + (g1.xy - 0.5) * 0.45 * cf;
        float seam = (1.0 - smoothstep(0.03, 0.16, k.r)) * cf;
        salt *= 1.0 - 0.45 * seam;
        core *= 1.0 - 0.60 * seam;
      }
    }
  }

  g += baseG + tr.ba + quake.yz;
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 Ns = normalize(vec3(-baseG.x - tr.b - quake.y, 1.0, -baseG.y - tr.a - quake.z));

  // --- Rüzgârla akan ince kum ("kum yılanları") ---
  float drift = 0.0;
  #ifdef KK_HIGH
    float dn = texture2D(uNoise, vec2(wp.x * 0.018 - uTime * 0.115, wp.y * 0.085 + mid.r * 0.12)).b;
    float dm = texture2D(uNoise, vec2(wp.x * 0.004 - uTime * 0.022, wp.y * 0.007)).r;
    drift = smoothstep(0.52, 0.80, dn) * smoothstep(0.42, 0.66, dm) * (1.0 - slip) * (1.0 - churn)
          * (0.35 + 0.65 * crest) * (1.0 - smoothstep(90.0, 260.0, dist));
  #endif

  // --- Albedo: bakır-bal ---
  vec3 honey = vec3(0.585, 0.310, 0.122);
  vec3 copper = vec3(0.455, 0.212, 0.078);
  vec3 pale = vec3(0.700, 0.450, 0.225);
  // Ton, lekeden çok biçimi izler: çukurlar koyu ve iri taneli, tepeler açık ve ince
  float tone = 0.5 + (big.g - 0.5) * 0.50 + (mid.r - 0.5) * 0.18 - clamp(curv, -3.0, 3.0) * 0.055 - relief * 0.34;
  vec3 albedo = mix(honey, copper, smoothstep(0.46, 0.80, tone));
  albedo = mix(albedo, pale, smoothstep(0.50, 0.20, tone) * 0.55);
  albedo *= (1.0 - 0.12 * trough) * (1.0 + 0.16 * relief);
  albedo = mix(albedo, pale * 1.06, crest * 0.42 * (1.0 - churn));    // sırtta ince, açık kum
  albedo *= 1.0 - 0.13 * slip;                                         // kayma yüzü pürüzsüz ve koyu
  albedo *= 1.0 + (flow - 0.5) * 0.26 * slip;
  albedo *= 1.0 + ripH * 0.52 * ripFade + broadH * 0.22;        // çukurlarda iri koyu tane
  albedo *= 0.80 + 0.40 * mix(g1.z, g2.z, 0.45);               // benek
  albedo = mix(albedo, albedo * vec3(0.80, 0.80, 0.81), churn * (1.0 - 0.75 * loose)); // altı nemli, koyu kum
  albedo *= 1.0 - 0.20 * tb.b;                                  // yeni açılmış nemli kum
  albedo *= 1.0 - 0.17 * smoothstep(0.40, 0.95, tb.g) * smoothstep(0.05, 0.5, tb.r); // tepede yeni dönmüş kum
  albedo *= mix(1.0, mix(0.72 + 0.56 * grains, 0.86 + 0.30 * grains, loose), pour);
  albedo = mix(albedo, pale, drift * 0.38);
  albedo = mix(albedo, pale * 1.05, hop * 0.30);                // sıçrayan taneler halkayı ağartır
  albedo *= 1.0 - 0.16 * shedding;
  if (salt > 0.0) {
    float hue = clamp(big.b * 0.5 + mid.g * 0.7 + (g2.z - 0.5) * 0.5 - 0.10, 0.0, 1.0);
    vec3 red = mix(vec3(0.46, 0.020, 0.022), vec3(0.43, 0.105, 0.035), smoothstep(0.35, 0.75, hue));
    red *= (0.62 + 0.76 * mix(g1.z, g2.z, 0.5)) * mix(1.0, 0.78, core);
    // Seyrek toz kumu boyar, yoğun toz örter
    albedo = mix(albedo, mix(albedo * vec3(1.05, 0.34, 0.30), red, smoothstep(0.15, 0.75, salt)), salt);
  }

  // --- Gölge ---
  float shadow = 1.0 - smoothstep(-0.06, 0.55, T.z);
  // İz sırtlarının kendi gölgesi: güneşe doğru birkaç adım
  #ifdef KK_HIGH
  if (dist < 900.0 && churn + abs(tr.r) > 0.02) {
    float tanEl = KK_SUN.y / length(KK_SUN.xz) - dot(baseG, KK_SUN_H);
    float occ = 0.0;
    occ = max(occ, kkTrail(p + KK_SUN_H * 1.3).r - tr.r - 1.3 * tanEl);
    occ = max(occ, kkTrail(p + KK_SUN_H * 3.2).r - tr.r - 3.2 * tanEl);
    occ = max(occ, kkTrail(p + KK_SUN_H * 6.0).r - tr.r - 6.0 * tanEl);
    occ = max(occ, kkTrail(p + KK_SUN_H * 10.5).r - tr.r - 10.5 * tanEl);
    shadow *= 1.0 - 0.88 * smoothstep(0.02, 0.60, occ);
  }
  #endif
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    vec4 sc = vDirectionalShadowCoord[0];
    vec2 se = abs(sc.xy * 2.0 - 1.0);
    float inMap = 1.0 - smoothstep(0.88, 0.98, max(se.x, se.y));
    if (inMap > 0.0) {
      DirectionalLightShadow ds = directionalLightShadows[0];
      float sm = getShadow(directionalShadowMap[0], ds.shadowMapSize, ds.shadowIntensity, ds.shadowBias, ds.shadowRadius, sc);
      shadow *= mix(1.0, sm, inMap);
    }
    // Gölge haritasının dışında devlerin yere düşen uzun, yumuşak gölgesi
    if (inMap < 1.0) shadow *= 1.0 - 0.94 * (1.0 - inMap) * textureLod(uCast, p / 2048.0 + 0.5, 0.0).r;
  #endif

  // --- Işık ---
  vec3 L = KK_SUN;
  vec3 sun = directionalLights[0].color;
  float nl = dot(N, L);
  float nls = dot(Ns, L);
  // Sarmalı + kontrast eğrili dağılım: alçak güneşte kumullar okunur, terminatör yumuşak kalır
  float wrapd = clamp((nl + 0.07) / 1.07, 0.0, 1.0);
  // Güneş arkadayken gölgeler görünmez; biçimi eğri ve gök görünürlüğü taşır
  float away = smoothstep(0.10, 0.85, dot(V.xz, KK_SUN_H));
  float diff = mix(pow(wrapd, 1.55) * 1.95, pow(wrapd, 1.95) * 2.85, away);
  // Pürüzlü yüzey: güneş arkadayken kum düzleşip parlar
  float back = pow(clamp(dot(V, L), 0.0, 1.0), 3.0);
  diff *= 1.0 + 0.07 * back;

  float open = clamp((form.g - 0.62) / 0.36, 0.0, 1.0);        // gök görünürlüğü
  float ao = clamp(1.0 + min(curv, 0.0) * 0.055, 0.68, 1.0) * mix(mix(0.52, 0.36, away), 1.10, open);
  ao *= clamp(1.0 + min(tr.r, 0.0) * 0.085, 0.38, 1.0) * (1.0 - 0.35 * tb.a * (1.0 - smoothstep(-3.0, 0.0, tr.r)));
  ao *= 1.0 + ripH * 0.55 * ripFade + broadH * 0.25;
  ao *= clamp(1.0 + quake.x * 0.16, 0.55, 1.25);
  // Çukurda doğrudan ışık da biraz kısılır: tane arası gölge
  shadow *= mix(mix(0.86, 0.68, away), 1.05, open);
  vec3 skyFill = vec3(0.45, 0.73, 1.26) * (0.58 + 0.42 * N.y);
  // Karşı yamaçlardan dönen sıcak ışık
  float toSunSide = clamp(-dot(N.xz, KK_SUN_H) * 0.9 + 0.35, 0.0, 1.0);
  vec3 bounce = vec3(0.52, 0.32, 0.17) * (0.40 + 0.8 * toSunSide) * (1.15 - 0.6 * N.y)
              + vec3(0.95, 0.52, 0.24) * form.b * 0.9;
  vec3 fill = (skyFill + bounce) * (0.60 + 0.40 * uFlashV) * ao;
  // Sırt çizgisinde ince parlak kenar: taneler arasından süzülen ve sıyıran ışık
  diff += crest * (1.0 - churn) * (0.10 + 0.16 * smoothstep(0.0, 0.5, nls));

  vec3 col = albedo * RECIPROCAL_PI * (sun * diff * shadow + fill);

  // --- Yansımalar ---
  float nv = clamp(dot(Ns, V), 0.0, 1.0);
  vec3 H = normalize(L + V);
  vec3 Nm = normalize(mix(Ns, N, 0.55));
  float graze = pow(1.0 - nv, 5.0);
  float nh = clamp(dot(Nm, H), 0.0, 1.0);
  float lit = shadow * smoothstep(-0.02, 0.18, nls);
  col += sun * vec3(1.0, 0.86, 0.66) * (0.045 * pow(nh, 14.0) + 0.16 * graze * pow(nh, 34.0)) * lit * (1.0 - 0.6 * churn);
  // Sıyırma açısında gök ışığı
  col += kkSky(normalize(vec3(rel.x, abs(rel.y) * 0.2 + dist * 0.12, rel.z))) * graze * 0.05 * ao;

  // Kızıltuzun kendi soluk ışıltısı: gölgede ve uzakta damar okunur kalır
  if (salt > 0.0) {
    float pulse = 0.85 + 0.30 * textureLod(uNoise, p / 90.0 + uTime * 0.006, 2.0).g;
    col += vec3(0.85, 0.050, 0.030) * salt * (0.055 + 0.13 * core) * pulse * (1.0 + 1.5 * smoothstep(60.0, 420.0, dist));
  }

  #ifdef KK_HIGH
  float gf = exp(-dist / 36.0) * lit;
  if (salt > 0.02 && dist < 140.0) {
    // Kristal tanecikleri göze dönük oldukça kırmızı parlar
    float fade = salt * (1.0 - smoothstep(50.0, 140.0, dist));
    float c1 = max(0.018, foot * 2.2);
    float lv = exp2(floor(log2(c1 / 0.018)));
    float rg = glints(p + 5.7, 0.018 * lv, N, normalize(V + vec3(0.25, 0.5, 0.1)));
    col += vec3(1.0, 0.13, 0.07) * rg * fade * (0.30 + 0.9 * lit);
  }
  if (gf > 0.01) {
    float lod = max(log2(foot * 1.9 / 0.012), 0.0);
    float lf = floor(lod), lr = lod - lf;
    float c0 = 0.012 * exp2(lf);
    float gl = glints(p, c0, N, H) * (1.0 - lr) + glints(p + 17.3, c0 * 2.0, N, H) * lr;
    col += sun * vec3(1.0, 0.90, 0.74) * gl * gf * 0.95 * (1.0 - 0.5 * churn);
  }
  #endif

  vec4 fog = kkFog(cameraPosition, rel);
  col = mix(col, fog.rgb, fog.a);
  gl_FragColor = vec4(col, 1.0);
  #ifdef KK_DEBUG
    KK_DEBUG
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createTerrain({ scene, heightfield, tex, land, trails, salt, shock, arenaRadius, high }) {
  const n = high ? 192 : 96;
  const levels = high ? 7 : 8;
  const inner = 0.5;
  const grids = buildGrids(n);
  const focus = new THREE.Vector2();
  const material = new THREE.ShaderMaterial({
    vertexShader: vertexShader(heightfield),
    fragmentShader: fragmentShader(heightfield),
    defines: high ? { KK_HIGH: 1 } : {},
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
      uHeight: { value: land.height },
      uTerrain: { value: land.terrain },
      uNoise: { value: tex.noise },
      uGrain: { value: tex.grain },
      uRipple: { value: tex.ripple },
      uCrust: { value: tex.crust },
      uRelief: { value: land.relief },
      uTime: { value: 0 },
      uFlashV: { value: 0 },
      uKkArena: arenaUniform,
      uFocus: { value: focus },
      uHalfN: { value: n / 2 },
      ...trails.uniforms,
      ...trails.castUniform,
      ...salt.uniforms,
      ...shock.uniforms,
    },
    lights: true,
  });

  const group = new THREE.Group();
  group.name = 'kum';
  const meshes = [];
  for (let l = 0; l < levels; l++) {
    const m = new THREE.Mesh(l === 0 ? grids.full : grids.rings[0], material);
    const s = inner * 2 ** l;
    m.scale.set(s, 1, s);
    m.frustumCulled = false;
    m.receiveShadow = true;
    m.renderOrder = l;
    m.matrixAutoUpdate = false;
    meshes.push(m);
    group.add(m);
  }

  // Gölge haritası için kaba arazi: kumun kendisi pişmiş gölgeyi kullanır, bu ağ yalnız
  // yaratıkların kumul gölgesine girmesini sağlar. Kendini gölgelememesi için aşağı çekilir.
  const casterGeo = new THREE.PlaneGeometry(1, 1, 112, 64).rotateX(-Math.PI / 2);
  const casterDrop = { value: 1.3 }; // ağ seyreldikçe daha aşağı çekilir
  const casterMat = new THREE.MeshDepthMaterial();
  casterMat.onBeforeCompile = (sh) => {
    sh.uniforms.uHeight = { value: land.height };
    sh.uniforms.uDrop = casterDrop;
    Object.assign(sh.uniforms, trails.uniforms);
    sh.vertexShader = heightGLSL(heightfield) + trailGLSL + 'uniform float uDrop;\n' + sh.vertexShader.replace(
      '#include <project_vertex>',
      `vec4 wp = modelMatrix * vec4(position.x, 0.0, position.z, 1.0);
       // Karık ve delik tabanı, üstündeki zemin varmış gibi kararmasın
       wp.y = kkHeight(wp.xz) - uDrop + min(kkTrail(wp.xz).r, 0.0) * 1.15;
       vec4 mvPosition = viewMatrix * wp;
       gl_Position = projectionMatrix * mvPosition;`,
    );
  };
  casterMat.side = THREE.DoubleSide;
  const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  hidden.shadowSide = THREE.DoubleSide;
  const caster = new THREE.Mesh(casterGeo, hidden);
  caster.customDepthMaterial = casterMat;
  caster.castShadow = true;
  caster.frustumCulled = false;
  caster.matrixAutoUpdate = false;
  caster.layers.set(CASTER_LAYER); // ana kamera görmez, yalnız gölge kamerası çizer
  group.add(caster);
  scene.add(group);

  function update(fx, fz, time) {
    focus.set(fx, fz);
    material.uniforms.uTime.value = time;
    let px = 0;
    let pz = 0;
    for (let l = 0; l < levels; l++) {
      const s = inner * 2 ** l;
      const cx = Math.floor(fx / (2 * s)) * 2 * s;
      const cz = Math.floor(fz / (2 * s)) * 2 * s;
      const m = meshes[l];
      if (l > 0) {
        const ox = Math.round((px - cx) / s);
        const oz = Math.round((pz - cz) / s);
        m.geometry = grids.rings[ox + 2 * oz];
      }
      m.position.set(cx, 0, cz);
      m.updateMatrix();
      px = cx;
      pz = cz;
    }
  }

  return {
    group,
    material,
    caster,
    casterDrop,
    update,
    get triangles() {
      let t = 0;
      for (const m of meshes) t += m.geometry.index.count / 3;
      return t;
    },
    dispose() {
      scene.remove(group);
      grids.full.dispose();
      for (const g of grids.rings) g.dispose();
      casterGeo.dispose();
      casterMat.dispose();
      hidden.dispose();
      material.dispose();
    },
  };
}
