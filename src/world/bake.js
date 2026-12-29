// Açılışta bir kez, kodla üretilen dokular: gürültü, kum tanesi, rüzgâr dalgacığı (ripple),
// arazi eğim/gölge haritası ve toz atlası. Hiçbir görsel dosya yüklenmez.
import * as THREE from 'three';
import { sunDirection } from './atmosphere.js';

export function createPass(renderer) {
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  const mesh = new THREE.Mesh(geometry);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.matrixAutoUpdate = false;
  scene.add(mesh);
  const run = (material, target) => {
    const oldTarget = renderer.getRenderTarget();
    const oldClear = renderer.autoClear;
    renderer.autoClear = false;
    mesh.material = material;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(oldTarget);
    renderer.autoClear = oldClear;
  };
  return { run, camera, geometry, dispose: () => geometry.dispose() };
}

export function passMaterial(fragmentShader, uniforms = {}, extra = {}) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
    ...extra,
  });
}

const NOISE = /* glsl */ `
precision highp float;
precision highp int;
uint kkHash(uvec2 p, uint s) {
  uint h = p.x * 0x9E3779B1u ^ (p.y * 0x85EBCA77u + s * 0xC2B2AE3Du);
  h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 12; h *= 0x297A2D39u; h ^= h >> 15;
  return h;
}
float rnd(ivec2 p, uint s) { return float(kkHash(uvec2(p), s) >> 8) / 16777216.0; }
ivec2 wrap(ivec2 p, int per) { return ivec2((p.x % per + per) % per, (p.y % per + per) % per); }
float gdot(ivec2 c, vec2 d, int per, uint s) {
  float a = rnd(wrap(c, per), s) * 6.2831853;
  return dot(vec2(cos(a), sin(a)), d);
}
// Döşenebilir gradyan gürültüsü; uv 0..1 bir döşeme
float gnoise(vec2 uv, int per, uint s) {
  vec2 x = uv * float(per);
  vec2 fl = floor(x); vec2 t = x - fl; ivec2 i = ivec2(fl);
  vec2 w = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  return mix(
    mix(gdot(i, t, per, s), gdot(i + ivec2(1, 0), t - vec2(1, 0), per, s), w.x),
    mix(gdot(i + ivec2(0, 1), t - vec2(0, 1), per, s), gdot(i + ivec2(1, 1), t - vec2(1, 1), per, s), w.x),
    w.y) * 1.5;
}
float fbm(vec2 uv, int per, int oct, uint s) {
  float a = 0.5, v = 0.0;
  for (int o = 0; o < oct; o++) { v += a * gnoise(uv, per, s + uint(o)); a *= 0.5; per *= 2; }
  return v;
}
`;

function tileTarget(size, renderer, { type = THREE.UnsignedByteType, mip = true, aniso = 1 } = {}) {
  const t = new THREE.WebGLRenderTarget(size, size, {
    type,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    generateMipmaps: mip,
    minFilter: mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy: Math.min(aniso, renderer.capabilities.getMaxAnisotropy()),
  });
  t.texture.colorSpace = THREE.NoColorSpace;
  return t;
}

export const RIPPLE_COUNT = 40; // bir döşemedeki dalgacık sayısı
export const RIPPLE_SLOPE = 5; // eğim paketleme ölçeği (yükseklik/dalgaboyu = 1 için)

export function bakeTextures(renderer, pass, { high }) {
  const run = (frag, uniforms, target) => {
    const m = passMaterial(frag, uniforms);
    pass.run(m, target);
    m.dispose();
    return target;
  };

  // R,G: geniş bulutsu gürültü  B: orta ölçek  A: ince benek
  const noise = run(
    NOISE +
      /* glsl */ `
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / 512.0;
  vec2 w = vec2(fbm(uv, 4, 4, 90u), fbm(uv, 4, 4, 97u)) * 0.09;
  float a = fbm(uv + w, 4, 7, 1u);
  float b = fbm(uv - w.yx, 6, 6, 20u);
  float c = fbm(uv, 24, 4, 40u);
  float d = 0.6 * gnoise(uv, 128, 60u) + 0.6 * gnoise(uv, 256, 61u);
  o = clamp(vec4(a, b, c, d) * 0.85 + 0.5, 0.0, 1.0);
}`,
    {},
    tileTarget(512, renderer, { aniso: high ? 8 : 2 }),
  );

  // Kum tanesi / topak yüksekliği -> eğim
  const grainH = run(
    NOISE +
      /* glsl */ `
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / 512.0;
  ivec2 p = ivec2(gl_FragCoord.xy);
  float h = 0.55 * gnoise(uv, 34, 3u) + 0.42 * gnoise(uv, 79, 4u) + 0.30 * gnoise(uv, 170, 5u);
  float white = rnd(p, 11u) - 0.5;
  h += white * 0.22;
  o = vec4(h, white + 0.5, rnd(p, 12u), 1.0);
}`,
    {},
    tileTarget(512, renderer, { type: THREE.HalfFloatType, mip: false }),
  );
  const grain = run(
    /* glsl */ `
precision highp float;
uniform sampler2D t;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  #define F(x, y) texelFetch(t, (p + ivec2(x, y)) & 511, 0)
  float dx = F(1, 0).r - F(-1, 0).r;
  float dz = F(0, 1).r - F(0, -1).r;
  vec4 c = F(0, 0);
  o = clamp(vec4(vec2(dx, dz) * 0.9 + 0.5, c.g * 0.6 + c.r * 0.35 + 0.2, c.r * 0.6 + 0.5), 0.0, 1.0);
}`,
    { t: { value: grainH.texture } },
    tileTarget(512, renderer, { aniso: high ? 8 : 2 }),
  );
  grainH.dispose();

  // Rüzgâr dalgacıkları: rastgele düzlem dalgalardan oluşan karmaşık alanın FAZI şerit yönünü
  // verir; alanın sıfırları gerçek kumdaki gibi çatallanma noktaları üretir. +x rüzgâr yönüdür.
  const waves = [];
  let s = 90173;
  const rng = () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const gauss = () => (rng() + rng() + rng() + rng() - 2) * 1.0;
  for (let i = 0; i < 36; i++) {
    waves.push(
      new THREE.Vector4(
        Math.round(RIPPLE_COUNT + gauss() * 4.4),
        Math.round(gauss() * 5.6),
        rng() * Math.PI * 2,
        0.6 + rng() * 0.8,
      ),
    );
  }
  const rs = high ? 1024 : 512;
  const rippleH = run(
    NOISE +
      /* glsl */ `
uniform vec4 waves[36];
uniform float size;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / size;
  vec2 q = uv + vec2(gnoise(uv, 5, 7u), gnoise(uv, 5, 8u)) * 0.012;
  vec2 F = vec2(0.0);
  float norm = 0.0;
  for (int i = 0; i < 36; i++) {
    float a = 6.2831853 * dot(waves[i].xy, q) + waves[i].z;
    F += vec2(cos(a), sin(a)) * waves[i].w;
    norm += waves[i].w * waves[i].w;
  }
  float amp = length(F) / sqrt(norm);
  float ph = fract(atan(F.y, F.x) / 6.2831853 + gnoise(uv, 64, 9u) * 0.05);
  // Yayvan rüzgâr yüzü, dik arka yüz, yuvarlak çukur
  float crest = 0.68;
  float h;
  if (ph < crest) { float k = ph / crest; h = k * k * (1.75 - 0.75 * k); }
  else { float k = (1.0 - ph) / (1.0 - crest); h = k * k * (3.0 - 2.0 * k); }
  // Çatallanma noktalarında dalgacık sönmez, düzlüğe karışır
  h = mix(0.45, h, smoothstep(0.02, 0.55, amp) * (0.75 + 0.25 * smoothstep(0.6, 1.5, amp)));
  o = vec4(h, amp, 0.0, 1.0);
}`,
    { waves: { value: waves }, size: { value: rs } },
    tileTarget(rs, renderer, { type: THREE.HalfFloatType, mip: false }),
  );
  const ripple = run(
    /* glsl */ `
precision highp float;
uniform sampler2D t;
uniform int size;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  #define F(x, y) texelFetch(t, (p + ivec2(x, y)) & (size - 1), 0).r
  // 3x3 Sobel; birim: dalgaboyu başına yükseklik
  float gx = (F(1,-1) + 2.0*F(1,0) + F(1,1) - F(-1,-1) - 2.0*F(-1,0) - F(-1,1)) / 8.0;
  float gz = (F(-1,1) + 2.0*F(0,1) + F(1,1) - F(-1,-1) - 2.0*F(0,-1) - F(1,-1)) / 8.0;
  float k = float(size) / ${RIPPLE_COUNT}.0 / ${RIPPLE_SLOPE}.0;
  float h = F(0,0);
  o = clamp(vec4(vec2(gx, gz) * k * 0.5 + 0.5, h, smoothstep(0.55, 0.95, h)), 0.0, 1.0);
}`,
    { t: { value: rippleH.texture }, size: { value: rs } },
    tileTarget(rs, renderer, { aniso: high ? 8 : 2 }),
  );
  rippleH.dispose();

  // Kabuk: çatlayıp yana yatan kum plakaları. R: çatlağa uzaklık, G: plaka tohumu, BA: plaka eğimi
  const crust = run(
    NOISE +
      /* glsl */ `
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / 512.0;
  vec2 q = uv + vec2(fbm(uv, 7, 4, 61u), fbm(uv, 7, 4, 66u)) * 0.055;
  const int PER = 9;
  vec2 x = q * float(PER);
  ivec2 c = ivec2(floor(x));
  float d1 = 9.0, d2 = 9.0;
  vec2 p1 = vec2(0.0), p2 = vec2(0.0);
  ivec2 id = c;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    ivec2 k = c + ivec2(i, j);
    ivec2 w = wrap(k, PER);
    vec2 p = vec2(k) + 0.5 + 0.86 * (vec2(rnd(w, 31u), rnd(w, 32u)) - 0.5) - x;
    float d = dot(p, p);
    if (d < d1) { d2 = d1; p2 = p1; d1 = d; p1 = p; id = w; }
    else if (d < d2) { d2 = d; p2 = p; }
  }
  float edge = dot(0.5 * (p1 + p2), normalize(p2 - p1));
  vec2 tilt = vec2(rnd(id, 41u), rnd(id, 42u)) - 0.5;
  // Plaka ortası hafif bombeli
  vec2 g = tilt * 0.9 - p1 * 0.55;
  o = clamp(vec4(edge * 2.0, rnd(id, 43u), g * 0.5 + 0.5), 0.0, 1.0);
}`,
    {},
    tileTarget(512, renderer, { aniso: high ? 8 : 2 }),
  );

  // Toz atlası 2x2: [yumuşak bulut, tanecik perdesi / ince akıntı, kabarık duman]
  // RG: sahte normal, B: ayrıntı, A: yoğunluk
  const atlasH = run(
    NOISE +
      /* glsl */ `
out vec4 o;
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy) / 256;
  vec2 uv = fract(gl_FragCoord.xy / 256.0);
  vec2 c = uv * 2.0 - 1.0;
  int id = cell.x + cell.y * 2;
  float r = length(c);
  float d = 0.0;
  if (id == 0) {
    float n = fbm(uv + 0.13, 4, 4, 3u);
    d = smoothstep(1.0, 0.1, r + n * 0.75) * smoothstep(1.0, 0.72, r);
  } else if (id == 1) {
    // Balistik kum perdesi: taneli ama yumuşak, kenarı dağılan küme
    float n = fbm(uv, 4, 4, 13u);
    float t = fbm(uv + n * 0.04, 13, 3, 71u);
    float g = rnd(ivec2(gl_FragCoord.xy), 5u) - 0.5;
    d = smoothstep(1.0, 0.0, r + n * 0.8) * clamp(0.66 + t * 0.34 + g * 0.20, 0.0, 1.0) * smoothstep(1.0, 0.5, r);
  } else if (id == 2) {
    // Rüzgâr akıntısı: x boyunca uzun teller
    float n = fbm(uv, 3, 4, 23u);
    float t = fbm(vec2(uv.x * 0.30 + n * 0.05, uv.y), 7, 4, 33u);
    d = (0.45 + 0.9 * t) * smoothstep(1.0, 0.0, abs(c.y) + n * 0.55) * smoothstep(1.0, 0.1, abs(c.x));
  } else {
    float n = fbm(uv + 0.4, 3, 4, 43u);
    float b = 1.0 - abs(fbm(uv, 4, 3, 53u)) * 1.5;
    d = smoothstep(1.0, 0.15, r + n * 0.8) * (0.55 + 0.45 * b) * smoothstep(1.0, 0.75, r);
  }
  o = vec4(clamp(d, 0.0, 1.0));
}`,
    {},
    tileTarget(512, renderer, { type: THREE.HalfFloatType, mip: false }),
  );
  const dust = run(
    /* glsl */ `
precision highp float;
uniform sampler2D t;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  #define F(x, y) texelFetch(t, clamp(p + ivec2(x, y), ivec2(0), ivec2(511)), 0).r
  float gx = 0.0, gy = 0.0;
  for (int i = 1; i <= 5; i++) { gx += F(-6 * i, 0) - F(6 * i, 0); gy += F(0, -6 * i) - F(0, 6 * i); }
  float d = F(0, 0);
  o = vec4(clamp(vec2(gx, gy) * 0.17 + 0.5, 0.0, 1.0), d * d, d);
}`,
    { t: { value: atlasH.texture } },
    tileTarget(512, renderer),
  );
  dust.texture.wrapS = dust.texture.wrapT = THREE.ClampToEdgeWrapping;
  atlasH.dispose();

  return {
    noise: noise.texture,
    grain: grain.texture,
    ripple: ripple.texture,
    dust: dust.texture,
    crust: crust.texture,
    dispose() {
      crust.dispose();
      noise.dispose();
      grain.dispose();
      ripple.dispose();
      dust.dispose();
    },
  };
}

// Güneş yönü sabit olduğundan kumulların kendi gölgesi tek süpürmeyle bulunur:
// güneş tarafından başlayıp her örnekte "gölge tavanı" bir önceki örnekten devralınır.
// Dönen değer işaretlidir: > 0 gölgede (metre cinsinden derinlik), < 0 aydınlık.
export function sweepShadow(heightfield) {
  const { data, resolution: n, cell } = heightfield;
  const out = new Float32Array(n * n);
  const sx = sunDirection.x;
  const sz = sunDirection.z;
  const alongX = Math.abs(sx) >= Math.abs(sz);
  const major = alongX ? sx : sz;
  const minor = alongX ? sz : sx;
  const dir = major > 0 ? 1 : -1; // güneşe doğru ana eksen adımı
  const lateral = minor / Math.abs(major);
  const step = cell / (Math.abs(major) / Math.hypot(sx, sz));
  const drop = (step * sunDirection.y) / Math.hypot(sx, sz);
  const strideA = alongX ? 1 : n;
  const strideB = alongX ? n : 1;
  let prev = new Float32Array(n);
  let next = new Float32Array(n);
  const first = dir > 0 ? n - 1 : 0;
  for (let b = 0; b < n; b++) {
    const k = first * strideA + b * strideB;
    prev[b] = data[k];
    out[k] = -drop;
  }
  for (let q = 1; q < n; q++) {
    const a = first - dir * q;
    for (let b = 0; b < n; b++) {
      let t = b + lateral;
      if (t < 0) t = 0;
      else if (t > n - 1.001) t = n - 1.001;
      const i = t | 0;
      const ceil = prev[i] + (prev[i + 1] - prev[i]) * (t - i) - drop;
      const k = a * strideA + b * strideB;
      const h = data[k];
      out[k] = ceil - h;
      next[b] = ceil > h ? ceil : h;
    }
    const tmp = prev;
    prev = next;
    next = tmp;
  }
  return out;
}

// R: heightAt() ile birebir aynı örnekler. G: 1-2-1 yumuşatılmış; yalnız uzaktaki tepe
// çizgilerinde ızgara basamaklarını gidermek için (oynanan bölgede kullanılmaz).
function heightPairs({ data, resolution: n }) {
  const out = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    const u = (j > 0 ? j - 1 : j) * n;
    const c = j * n;
    const d = (j < n - 1 ? j + 1 : j) * n;
    for (let i = 0; i < n; i++) {
      const l = i > 0 ? i - 1 : i;
      const r = i < n - 1 ? i + 1 : i;
      const k = (c + i) * 2;
      out[k] = data[c + i];
      out[k + 1] = 0.25 * data[c + i] + 0.125 * (data[c + l] + data[c + r] + data[u + i] + data[d + i])
        + 0.0625 * (data[u + l] + data[u + r] + data[d + l] + data[d + r]);
    }
  }
  return out;
}

// height: RG32F yükseklik (köşe gölgelendiricisi texelFetch ile okur)
// terrain: RGBA16F mipmap'li  R=dh/dx  G=dh/dz  B=gölge derinliği  A=eğrilik (çukur<0<tepe)
export function bakeTerrain(renderer, pass, heightfield, { high }) {
  const n = heightfield.resolution;
  const make = (data, format, internalFormat) => {
    const t = new THREE.DataTexture(data, n, n, format, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.internalFormat = internalFormat;
    // Yüklendikten sonra CPU kopyası gereksiz (bağlam koparsa sayfa zaten yenilenir)
    t.onUpdate = () => { t.image.data = null; };
    t.needsUpdate = true;
    return t;
  };
  const height = make(heightPairs(heightfield), THREE.RGFormat, 'RG32F');
  const shadow = make(sweepShadow(heightfield), THREE.RedFormat, 'R32F');
  const target = new THREE.WebGLRenderTarget(n, n, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    anisotropy: Math.min(high ? 4 : 1, renderer.capabilities.getMaxAnisotropy()),
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  const m = passMaterial(
    /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tH;
uniform sampler2D tS;
uniform float cell;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 m = ivec2(${n - 1});
  #define F(x, y) texelFetch(tH, clamp(p + ivec2(x, y), ivec2(0), m), 0).r
  #define S(x, y) texelFetch(tS, clamp(p + ivec2(x, y), ivec2(0), m), 0).r
  float c = F(0, 0);
  float gx = (F(1,-1) + 2.0*F(1,0) + F(1,1) - F(-1,-1) - 2.0*F(-1,0) - F(-1,1)) / (8.0 * cell);
  float gz = (F(-1,1) + 2.0*F(0,1) + F(1,1) - F(-1,-1) - 2.0*F(0,-1) - F(1,-1)) / (8.0 * cell);
  float wide = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982;
    wide += F(int(round(cos(a) * 5.0)), int(round(sin(a) * 5.0)));
    wide += F(int(round(cos(a + 0.39) * 12.0)), int(round(sin(a + 0.39) * 12.0)));
  }
  float curv = c - wide / 16.0;
  float s = 0.4 * S(0,0) + 0.15 * (S(1,0) + S(-1,0) + S(0,1) + S(0,-1));
  o = vec4(gx, gz, clamp(s, -2.0, 6.0), curv);
}`,
    { tH: { value: height }, tS: { value: shadow }, cell: { value: heightfield.cell } },
  );
  pass.run(m, target);
  m.dispose();
  shadow.dispose();

  // Kaba biçim haritası: güneşe sırt dönükken de kumulu okutan gök görünürlüğü ve sekme ışığı
  // R: çevresine göre yükseklik, G: gök görünürlüğü, B: karşı yamaçlardan dönen ışık
  const rn = high ? 1024 : 512;
  const relief = new THREE.WebGLRenderTarget(rn, rn, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    anisotropy: Math.min(high ? 4 : 1, renderer.capabilities.getMaxAnisotropy()),
  });
  relief.texture.colorSpace = THREE.NoColorSpace;
  const rm = passMaterial(
    /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D tH;
uniform sampler2D tT;
uniform vec3 uL;
out vec4 o;
float H(vec2 uv) {
  vec2 x = clamp(uv, 0.0, 1.0) * ${n}.0 - 0.5;
  ivec2 i = clamp(ivec2(floor(x)), ivec2(0), ivec2(${n - 2}));
  vec2 f = clamp(x - vec2(i), 0.0, 1.0);
  return mix(mix(texelFetch(tH, i, 0).r, texelFetch(tH, i + ivec2(1, 0), 0).r, f.x),
             mix(texelFetch(tH, i + ivec2(0, 1), 0).r, texelFetch(tH, i + ivec2(1, 1), 0).r, f.x), f.y);
}
void main() {
  vec2 uv = gl_FragCoord.xy / ${rn}.0;
  float h = H(uv), mean = 0.0, vis = 0.0, bounce = 0.0;
  float turn = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) * 0.3927;
  for (int k = 0; k < 16; k++) {
    float a = (float(k) + 0.5) * 0.3927 + turn * 0.35;
    vec2 d = vec2(cos(a), sin(a));
    float horizon = 0.0;
    for (int i = 0; i < 9; i++) {
      float dist = 4.0 * pow(1.52, float(i)); // 4 .. 114 m
      vec2 q = uv + d * dist / ${(n * heightfield.cell).toFixed(4)};
      float hq = H(q);
      float s = (hq - h) / dist;
      if (s > horizon) {
        vec4 T = textureLod(tT, q, 2.0);
        float lit = max(dot(normalize(vec3(-T.x, 1.0, -T.y)), uL), 0.0) * (1.0 - smoothstep(-0.1, 0.8, T.z));
        // Yalnız bize bakan aydınlık yamaç ışık gönderir
        bounce += lit * (s - horizon) * max(dot(T.xy, d) + 0.15, 0.0) * 4.0;
        horizon = s;
      }
      if (i > 4) mean += hq;
    }
    vis += 1.0 - horizon / sqrt(1.0 + horizon * horizon);
  }
  mean /= 64.0;
  o = clamp(vec4((h - mean) / 26.0 + 0.5, vis / 16.0, bounce / 16.0 * 3.0, 1.0), 0.0, 1.0);
}`,
    { tH: { value: height }, tT: { value: target.texture }, uL: { value: sunDirection } },
  );
  pass.run(rm, relief);
  rm.dispose();
  return {
    height,
    terrain: target.texture,
    relief: relief.texture,
    dispose() {
      relief.dispose();
      height.dispose();
      target.dispose();
    },
  };
}

// Köşe gölgelendiricileri için ortak yükseklik okuması: heightAt() ile aynı çift doğrusal örnekleme
export function heightGLSL(hf) {
  const g = (v) => Number(v).toFixed(8);
  return /* glsl */ `
#ifndef KK_HEIGHT
#define KK_HEIGHT
uniform highp sampler2D uHeight;
const float KK_HALF = ${g(hf.half)};
const float KK_INV = ${g(1 / hf.cell)};
const float KK_N = ${hf.resolution}.0;
vec2 kkHeight2(vec2 p) {
  vec2 u = clamp((p + KK_HALF) * KK_INV, 0.0, KK_N - 1.001);
  ivec2 i = ivec2(u);
  vec2 t = u - vec2(i);
  vec2 a = texelFetch(uHeight, i, 0).rg;
  vec2 b = texelFetch(uHeight, i + ivec2(1, 0), 0).rg;
  vec2 c = texelFetch(uHeight, i + ivec2(0, 1), 0).rg;
  vec2 d = texelFetch(uHeight, i + ivec2(1, 1), 0).rg;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
float kkHeight(vec2 p) { return kkHeight2(p).x; }
vec2 kkTerrainUv(vec2 p) { return ((p + KK_HALF) * KK_INV + 0.5) / KK_N; }
#endif
`;
}
