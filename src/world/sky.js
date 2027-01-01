// Gökyüzü: alçak güneş, toz bantları ve ufuktan ufka uzanan gezegen halkası.
// Fırtına duvarı: arena kenarında iki katmanlı, akan, yumuşak kum perdesi.
import * as THREE from 'three';
import { arenaUniform, atmosphereGLSL, glf, v3, sunDirection } from './atmosphere.js';
import { heightGLSL } from './bake.js';

export function createSky({ scene, tex, flash, arenaRadius }) {
  // Halka düzleminin ekseni (gezegenin dönme ekseni) ve gözlemcinin enlemi
  const lat = 0.52;
  const poleAz = 0.95;
  const axis = new THREE.Vector3(Math.cos(poleAz) * Math.cos(lat), Math.sin(lat), Math.sin(poleAz) * Math.cos(lat)).normalize();

  // Halkanın altında, ufuk pusuna yarı gömülü ay (açısal yarıçapı ~14°)
  const MOON_SIZE = 0.245;
  const moonAz = 4.18;
  const moonEl = 0.205;
  const moonDir = new THREE.Vector3(Math.cos(moonAz) * Math.cos(moonEl), Math.sin(moonEl), Math.sin(moonAz) * Math.cos(moonEl));
  const moonU = new THREE.Vector3(0, 1, 0).cross(moonDir).normalize();
  const moonV = moonDir.clone().cross(moonU).normalize();

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  const material = new THREE.ShaderMaterial({
    uniforms: { uNoise: { value: tex.noise }, uTime: { value: 0 }, uFlash: { value: flash }, uKkArena: arenaUniform },
    vertexShader: /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
  vDir = transpose(mat3(viewMatrix)) * (v.xyz / v.w);
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`,
    fragmentShader: /* glsl */ `
#include <common>
${atmosphereGLSL()}
uniform sampler2D uNoise;
uniform float uTime;
uniform vec4 uFlash; // şimşek: yön xz, şiddet
varying vec3 vDir;
const vec3 AXIS = ${v3(axis)};
const vec3 MOON = ${v3(moonDir)};
const vec3 MOON_U = ${v3(moonU)};
const vec3 MOON_V = ${v3(moonV)};
const float MOON_R = ${glf(Math.sin(MOON_SIZE))};

// Ufka gömülmüş dev ay. rgb: ışık, a: örtme
vec4 moon(vec3 d) {
  float b = dot(d, MOON), q = b * b - (1.0 - MOON_R * MOON_R);
  if (b < 0.0 || q <= 0.0) return vec4(0.0);
  vec3 n = (d * (b - sqrt(q)) - MOON) / MOON_R;
  float edge = smoothstep(0.0, 0.0022, q);
  vec2 s = vec2(dot(n, MOON_U), dot(n, MOON_V));
  s *= 1.0 + 0.35 * dot(s, s); // kenarda sıkışan yüzey
  vec4 a = textureLod(uNoise, s * 0.21 + 0.13, 0.0), c = textureLod(uNoise, s * 0.83 + 0.57, 0.0);
  float seas = smoothstep(0.42, 0.62, a.r * 0.7 + c.r * 0.3);
  // Çukurlar: gürültünün sınır çizgileri, ışık yönüne göre kabartılmış
  vec2 l = vec2(dot(KK_SUN, MOON_U), dot(KK_SUN, MOON_V)) * 0.035;
  float relief = textureLod(uNoise, (s + l) * 0.83 + 0.57, 0.0).g - c.g;
  float nl = dot(n, KK_SUN);
  float lit = smoothstep(-0.10, 0.80, nl + relief * 0.42);
  vec3 col = mix(vec3(0.84, 0.76, 0.62), vec3(0.50, 0.47, 0.43), seas) * (0.90 + 0.30 * relief) * lit;
  return vec4(col, edge);
}

float ringBand(float a, float b, float s, float r) {
  return smoothstep(a - s, a + s, r) * (1.0 - smoothstep(b - s, b + s, r));
}

// Yüzeydeki gözlemciden halka düzlemine ışın: gerçek perspektifli kavis
vec4 ring(vec3 d) {
  float den = dot(d, AXIS);
  vec3 o = vec3(0.0, 1.0, 0.0);
  float t = -dot(o, AXIS) / den;
  if (t <= 0.0) return vec4(0.0);
  vec3 x = o + d * t;
  float r = length(x);
  float s = max(fwidth(r) * 0.75, 0.0012);
  if (r > 2.3 || r < 1.5 || s > 0.08) return vec4(0.0);
  float a = 0.0;
  a += 0.26 * ringBand(1.700, 1.742, s, r);
  a += 0.70 * ringBand(1.760, 1.862, s, r);
  a += 0.95 * ringBand(1.869, 1.938, s, r);
  a += 0.50 * ringBand(1.968, 2.016, s, r);
  a += 0.34 * ringBand(2.052, 2.060, s, r);
  // İnce oluklar
  float fine = texture2D(uNoise, vec2(r * 3.9, 0.37)).r * 0.6 + texture2D(uNoise, vec2(r * 11.7, 0.71)).r * 0.4;
  a *= 0.42 + 1.05 * fine;
  // Gezegenin halkaya düşen gölgesi
  float along = dot(x, KK_SUN);
  float off = length(x - KK_SUN * along);
  float sh = along < 0.0 ? smoothstep(0.93, 1.05, off) : 1.0;
  float phase = 0.75 + 0.45 * pow(max(dot(d, KK_SUN), 0.0), 3.0);
  vec3 c = mix(vec3(0.98, 0.80, 0.56), vec3(0.86, 0.84, 0.74), fine) * phase * mix(0.10, 1.0, sh);
  return vec4(c, a);
}

void main() {
  vec3 d = normalize(vDir);
  float e = max(d.y, 0.0);
  vec3 col = kkSky(d);

  vec4 rg = ring(d);
  float haze = smoothstep(0.02, 0.42, d.y);
  vec4 mn = moon(d);
  float sunk = smoothstep(0.02, 0.36, d.y);
  col = mix(col, col * 0.82, mn.a * sunk);
  col += mn.rgb * mn.a * (0.05 + 0.30 * sunk);
  col += rg.rgb * rg.a * haze * 0.24 * (1.0 - 0.6 * mn.a);

  // Yüksekte ince toz bantları
  float sunward = 0.5 + 0.5 * dot(normalize(d.xz + 1e-5), KK_SUN_H);
  vec2 q = d.xz / (e + 0.16);
  float ca = cos(0.55), sa = sin(0.55);
  vec2 w = vec2(ca * q.x + sa * q.y, -sa * q.x + ca * q.y);
  float n = texture2D(uNoise, w * vec2(0.030, 0.125) + vec2(uTime * 0.0006, 0.0)).r;
  float m = texture2D(uNoise, w * vec2(0.011, 0.034) + 0.31).g;
  float veil = smoothstep(0.50, 0.86, n * 0.62 + m * 0.42) * smoothstep(0.035, 0.20, d.y) * (1.0 - 0.75 * smoothstep(0.35, 0.95, e));
  col = mix(col, mix(vec3(0.33, 0.300, 0.255), vec3(1.02, 0.70, 0.40), sunward * sunward), veil * 0.42);

  // Güneş diski: toz içinde yumuşak kenarlı
  float mu = dot(d, KK_SUN);
  float ang = acos(clamp(mu, -1.0, 1.0));
  col += vec3(1.0, 0.86, 0.62) * (1.0 - smoothstep(0.0215, 0.0265, ang)) * 12.0;
  col += vec3(1.0, 0.70, 0.38) * exp(-ang * 22.0) * 1.15;

  // --- Fırtına sırtı: ufkun arkasında kat kat yükselen toz dağı, Ufuk Devleri'nin arka perdesi ---
  if (d.y < 0.58) {
    vec2 dh = normalize(d.xz + 1e-5);
    float turn = atan(d.z, d.x) / 6.2831853;
    float anti = 0.5 - 0.5 * dot(dh, KK_SUN_H);
    vec4 b1 = textureLod(uNoise, vec2(turn * 3.0 + uTime * 0.00012, d.y * 0.42 - uTime * 0.0002), 0.6);
    vec4 b2 = textureLod(uNoise, vec2(turn * 8.0 - uTime * 0.0005, d.y * 1.25 - uTime * 0.0008 + b1.g * 0.12), 0.0);
    float fold = 1.0 - abs(b2.g * 2.0 - 1.0) * 1.5;
    float top = (0.235 + (b1.r - 0.5) * 0.36) * (0.50 + 0.85 * anti) + (b2.r - 0.5) * 0.08 + (b2.b - 0.5) * 0.025;
    float bank = smoothstep(top + 0.055, top - 0.045, d.y) * (0.80 + 0.16 * anti);
    float ghost = smoothstep(top + 0.20, top, d.y) * 0.32 * anti; // üstünde dağılan ince perde
    vec3 bc = kkStormColor(d) * (0.44 + 0.36 * fold * smoothstep(-0.02, 0.16, d.y) + 0.30 * smoothstep(top - 0.14, top + 0.03, d.y));
    bc = mix(bc, kkSky(vec3(d.x, 0.02, d.z)), 0.20 + 0.34 * (1.0 - anti));
    float f = uFlash.z * pow(max(dot(dh, uFlash.xy), 0.0), 20.0);
    bc += vec3(0.78, 0.74, 0.84) * f * (0.35 + 1.15 * fold * b1.b * 1.6) * smoothstep(top + 0.16, top - 0.10, d.y) * 0.95;
    col = mix(col, bc, max(bank, ghost));
    col += vec3(0.34, 0.32, 0.40) * f * exp(-e * 5.0) * 0.55;
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Bantlaşmaya karşı titreşim
  gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}`,
    depthWrite: false,
    depthTest: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 900; // opak listenin sonunda: yalnız boş kalan pikseller
  mesh.name = 'gokyuzu';
  scene.add(mesh);
  return {
    update(time) {
      material.uniforms.uTime.value = time;
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}

// Tozun içinden süzülen güneş huzmeleri: güneşe bakarken ekrana hafifçe eklenen ışınlar
export function createShafts({ scene, tex }) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uNoise: { value: tex.noise },
      uTime: { value: 0 },
      uSunAt: { value: new THREE.Vector3() }, // ekrandaki yer, şiddet
      uAspect: { value: 1.7 },
    },
    vertexShader: `varying vec2 vN; void main() { vN = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
uniform vec3 uSunAt;
uniform float uAspect;
varying vec2 vN;
void main() {
  vec2 v = (vN - uSunAt.xy) * vec2(uAspect, 1.0);
  float r = length(v);
  float a = atan(v.y, v.x) / 6.2831853;
  // Birbirinin üstünden kayan iki ışın takımı; uzaklaştıkça dağılır
  float n = textureLod(uNoise, vec2(a * 2.0 + uTime * 0.0014, 0.21 + uTime * 0.003 + r * 0.02), 2.6).r;
  float m = textureLod(uNoise, vec2(a * 5.0 - uTime * 0.0022, 0.68 + uTime * 0.004 - r * 0.03), 2.2).g;
  float rays = smoothstep(0.40, 0.86, n * 0.62 + m * 0.42);
  // Alttaki huzmeler tozlu havadan geçer: daha uzun ve belirgin
  float fall = exp(-r * 1.05) * smoothstep(0.05, 0.45, r) * (0.55 + 0.45 * smoothstep(0.25, -0.35, v.y));
  gl_FragColor = vec4(vec3(1.0, 0.66, 0.33) * rays * fall * uSunAt.z, 1.0);
}`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'perde';
  mesh.frustumCulled = false;
  mesh.renderOrder = 60;
  scene.add(mesh);
  const p = new THREE.Vector3();
  const f = new THREE.Vector3();
  return {
    update(time, camera) {
      camera.getWorldDirection(f);
      const k = f.dot(sunDirection);
      mesh.visible = k > 0.25;
      if (!mesh.visible) return;
      p.copy(sunDirection).multiplyScalar(1000).add(camera.position).project(camera);
      const s = Math.min(1, (k - 0.25) / 0.4);
      material.uniforms.uSunAt.value.set(p.x, p.y, 0.24 * s * s * (3 - 2 * s));
      material.uniforms.uAspect.value = camera.aspect;
      material.uniforms.uTime.value = time % 5000;
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}

export function createStormWall({ scene, heightfield, land, tex, flash, arenaRadius, high }) {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, 160, 1, true);
  const make = (offset, layer, H) => {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uHeight: { value: land.height },
        uNoise: { value: tex.noise },
        uTime: { value: 0 },
        uFlash: { value: flash },
        uKkArena: arenaUniform,
      },
      vertexShader: /* glsl */ `
${heightGLSL(heightfield)}
uniform float uKkArena;
varying vec3 vP;
varying float vH;
varying float vS;
void main() {
  vec2 c = position.xz * (uKkArena + ${glf(offset)});
  float g = kkHeight(c);
  float up = position.y + 0.5;
  vP = vec3(c.x, g - 14.0 + up * ${glf(H)}, c.y);
  vH = up;
  vS = uv.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`,
      fragmentShader: /* glsl */ `
#include <common>
${atmosphereGLSL()}
uniform sampler2D uNoise;
uniform float uTime;
uniform vec4 uFlash;
varying vec3 vP;
varying float vH;
varying float vS;
void main() {
  // Çevre boyunca tam sayıda döşeme: dikişsiz
  float u = vS;
  float y = vH * ${glf(H)};
  float dir = ${layer ? '1.0' : '-1.0'};
  vec2 a = vec2(u * ${layer ? '7.0' : '10.0'} + dir * uTime * 0.0016, y / 1900.0 - uTime * 0.0030);
  vec4 t1 = texture2D(uNoise, a, 1.2);
  vec2 b = vec2(u * ${layer ? '19.0' : '27.0'} + dir * uTime * 0.0042, y / 300.0 - uTime * 0.0085 + t1.g * 0.08);
  // Yakından bakınca ince damarlar değil, iri ve yumuşak kabarıklar görünür
  vec3 rel = vP - cameraPosition;
  float dist = length(rel);
  float close = 1.0 - smoothstep(180.0, 900.0, dist);
  vec4 t2 = mix(texture2D(uNoise, b, 0.8), textureLod(uNoise, b, 3.2), 0.35 + 0.55 * close);
  // Karnabahar gibi kabaran topaklar: gürültünün yumuşatılmış mutlak değeri
  float crease = t2.g * 2.0 - 1.0;
  float puff = 1.08 - sqrt(crease * crease + 0.012) * 1.7;
  float n = clamp(t1.r * 0.62 + puff * 0.38, 0.0, 1.0);
  float roll = textureLod(uNoise, a, 3.6).r;
  float base = ${layer ? '0.74' : '0.50'} + (roll - 0.5) * 1.3;
  float top = base + ((puff - 0.62) * 0.26 + (t2.r - 0.5) * 0.16) * smoothstep(base - 0.34, base - 0.10, vH);
  top = min(top, 0.72 + 0.28 * smoothstep(0.72, 1.6, top));
  float edge = top - vH;
  float body = smoothstep(-0.03 - 0.05 * close, 0.16 + 0.10 * t1.b + 0.14 * close, edge);
  float veil = smoothstep(-0.30, 0.10, edge) * 0.34;
  float al = max(body * mix(0.98, 0.90 + 0.10 * puff, smoothstep(0.05, 0.6, vH)), veil);
  vec3 d = rel / dist;
  al *= smoothstep(6.0, 90.0, dist);
  vec3 c = kkStormColor(d);
  // Üst kabarıklar güneş alır, kıvrım araları koyu kalır
  float rim = smoothstep(0.30, 0.0, edge) * body;
  float shade = 0.82 + (0.42 - 0.20 * close) * (puff - 0.45) * smoothstep(0.0, 0.35, vH) + 0.40 * (t1.r - 0.5) + (0.55 - 0.25 * close) * rim * vH;
  c *= mix(1.0, shade, smoothstep(0.0, 0.18, vH));
  c = mix(c, kkSky(normalize(vec3(d.x, max(d.y, 0.02), d.z))), (1.0 - body) * 0.5 * smoothstep(base - 0.25, base + 0.05, vH));
  // Mesafe pusu (fırtına kuşağı olmadan)
  float haze = 1.0 - exp(-dist * 0.00042);
  c = mix(c, kkSky(vec3(d.x, min(d.y, 0.03), d.z)), haze);
  // Şimşek perdeyi içeriden aydınlatır; kıvrımlar karanlık kalır
  float f = uFlash.z * pow(max(dot(normalize(d.xz), uFlash.xy), 0.0), 34.0);
  c += vec3(0.62, 0.55, 0.58) * f * clamp(puff, 0.0, 1.0) * (0.25 + 0.75 * vH) * 0.7;
  al = clamp(al, 0.0, 1.0) * ${layer ? '0.97' : '0.85'};
  if (al < 0.004) discard;
  gl_FragColor = vec4(c, al);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = -20 + (layer ? 0 : 1); // saydamların en arkası; dış katman önce
    mesh.name = 'firtina';
    scene.add(mesh);
    return mesh;
  };
  const layers = high ? [make(235, 1, 215), make(95, 0, 145)] : [make(150, 1, 180)];
  return {
    update(time) {
      for (const m of layers) m.material.uniforms.uTime.value = time;
    },
    dispose() {
      for (const m of layers) {
        scene.remove(m);
        m.material.dispose();
      }
      geometry.dispose();
    },
  };
}
