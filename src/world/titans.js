// Ufuk Devleri: fırtına duvarının ardında ağır ağır yürüyen, sırık bacaklı yaylalar.
// Kökten perdeler sarkar, karnının altında soluk bir fener sallanır. Çoğu zaman toza gömülüdürler;
// kuru şimşek arkadan vurunca bir an bütün boylarıyla seçilirler. Arenaya teğet yürür, hiç yaklaşmazlar.
import * as THREE from 'three';
import { arenaUniform, atmosphereGLSL, glf } from './atmosphere.js';
import { len2 } from './num.js';

const TITANS = [
  // orbit: merkeze uzaklık, az: başlangıç açısı, dir: yürüyüş yönü, H: karın altı yüksekliği
  { orbit: 2230, az: 1.72, dir: 1, belly: 455, thick: 135, a: 350, b: 135, legs: 8, speed: 4.4, seed: 11 },
  { orbit: 2520, az: 4.62, dir: -1, belly: 600, thick: 170, a: 420, b: 165, legs: 10, speed: 5.0, seed: 47 },
  { orbit: 2380, az: 5.85, dir: 1, belly: 385, thick: 120, a: 285, b: 115, legs: 6, speed: 3.8, seed: 83 },
];
const N = TITANS.length;
const STRIDE = 165;

function rng(seed) {
  let s = seed * 7919 + 17;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// Tek ağ: gövde, bacak, kök ve fener ipi aynı tamponda; tür köşe verisinde
function build() {
  const pos = [];
  const kind = []; // dev, tür, t, evre
  const data = []; // türe göre
  const idx = [];
  const put = (x, y, z, k0, k1, k2, k3, a, b, c, d) => {
    pos.push(x, y, z);
    kind.push(k0, k1, k2, k3);
    data.push(a, b, c, d);
    return pos.length / 3 - 1;
  };
  TITANS.forEach((T, ti) => {
    const r = rng(T.seed);
    // --- Yayla: dik yarlı, altı oyuk, kenarı kırık levha ---
    const around = 40;
    const jag = Array.from({ length: around }, () => 0.86 + 0.26 * r());
    for (let i = 0; i < 4; i++) { // büyük girintiler
      const at = (r() * around) | 0;
      jag[at] *= 0.8;
      jag[(at + 1) % around] *= 0.88;
    }
    const levels = [
      [-0.62, 0.06], [-0.55, 0.30], [-0.30, 0.62], [-0.06, 0.93], [0.10, 1.0], [0.38, 0.97], [0.42, 0.90],
      [0.80, 0.86], [0.84, 0.78], [1.0, 0.72], [1.02, 0.02],
    ];
    // Her yaylanın kendi kırığı var: ardı çökmüş basamak, ortasından yarılmış çift kütle, tek yana yığılmış sırt
    const ramp = (a, b, x) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    const step = [
      (x) => 0.85 * ramp(-0.30, -0.16, x) * (1 - 0.55 * ramp(0.42, 0.52, x)),
      (x) => Math.max(0.72 * (1 - ramp(-0.42, -0.32, x)), 0.95 * ramp(0.02, 0.12, x) * (1 - 0.6 * ramp(0.62, 0.7, x))),
      (x) => 0.9 * ramp(-0.62, -0.5, x) * (1 - 0.75 * ramp(-0.05, 0.05, x)),
    ][ti];
    const start = pos.length / 3;
    levels.forEach(([h, k], j) => {
      for (let i = 0; i < around; i++) {
        const an = (i / around) * Math.PI * 2;
        const rough = (r() - 0.5) * 0.13 * T.thick;
        const ca = Math.cos(an);
        const sa = Math.sin(an);
        const boxy = (Math.abs(ca) ** 3.2 + Math.abs(sa) ** 3.2) ** (-1 / 3.2);
        const m = k * boxy * (j > 1 && j < levels.length - 1 ? jag[i] : 1);
        const x = ca * m;
        const up = h > 0.2 ? h * (0.34 + 1.02 * step(x)) : h * (0.75 + 0.45 * Math.sin(x * 4 + T.seed));
        put(x * T.a, T.belly + T.thick * (up + 0.62 + 0.10 * x) + rough, sa * m * T.b, ti, 0, 0, 0, 0, 0, 0, 0);
      }
    });
    for (let j = 0; j < levels.length - 1; j++) {
      for (let i = 0; i < around; i++) {
        const a = start + j * around + i;
        const b = start + j * around + ((i + 1) % around);
        idx.push(a, a + around, b, b, a + around, b + around);
      }
    }
    // Üstünde kırık kaya kuleleri: siluetin tacı
    for (let k = 0; k < 9; k++) {
      const an = r() * Math.PI * 2;
      const q = 0.62 * Math.sqrt(r());
      const cx = Math.cos(an) * T.a * q;
      const cz = Math.sin(an) * T.b * q;
      const w = 9 + r() * 22;
      const h = (k < 3 ? 60 : 18) + r() * 55;
      const lean = (r() - 0.5) * 16;
      const base = T.belly + T.thick * (0.58 + 0.10 * (cx / T.a) + 0.34 + 1.02 * step(cx / T.a) - 0.1);
      const v = [];
      for (const [f, s] of [[0, 1], [0.55, 0.78], [0.6, 0.95], [1, 0.42]]) {
        for (let i = 0; i < 5; i++) {
          const b = (i / 5) * Math.PI * 2 + k;
          v.push(put(cx + Math.cos(b) * w * s + lean * f, base + h * f + (r() - 0.5) * 5, cz + Math.sin(b) * w * s, ti, 0, 0, 0, 0, 0, 0, 0));
        }
      }
      for (let j = 0; j < 3; j++) for (let i = 0; i < 5; i++) {
        const a = v[j * 5 + i];
        const b = v[j * 5 + ((i + 1) % 5)];
        idx.push(a, v[(j + 1) * 5 + i], b, b, v[(j + 1) * 5 + i], v[(j + 1) * 5 + ((i + 1) % 5)]);
      }
      idx.push(v[15], v[17], v[16], v[15], v[18], v[17], v[15], v[19], v[18]);
    }
    // --- Sırık bacaklar ---
    for (let l = 0; l < T.legs; l++) {
      const side = l % 2 ? 1 : -1;
      const along = ((Math.floor(l / 2) + 0.5) / Math.ceil(T.legs / 2) - 0.5) * 1.78 + (r() - 0.5) * 0.10;
      const hx = along * T.a;
      const hz = side * T.b * 0.90;
      const hy = T.belly + T.thick * 0.55;
      const phase = (l * 0.382 + (side > 0 ? 0.5 : 0)) % 1; // hiçbir zaman ikisi birden kalkmaz
      const segs = 14;
      const sides = 6;
      const base = pos.length / 3;
      for (let j = 0; j <= segs; j++) {
        const t = j / segs;
        let w = 19 - 11 * t + 6 * Math.exp(-(((t - 0.36) / 0.045) ** 2)) + 4.5 * Math.exp(-(((t - 0.70) / 0.04) ** 2));
        if (j < 2) w *= 1.7 - 0.35 * j;
        w += (r() - 0.5) * 2;
        for (let i = 0; i < sides; i++) {
          const an = (i / sides) * Math.PI * 2;
          put(Math.cos(an) * w, 0, Math.sin(an) * w, ti, 1, t, phase, hx, hy, hz, side);
        }
      }
      for (let j = 0; j < segs; j++) for (let i = 0; i < sides; i++) {
        const a = base + j * sides + i;
        const b = base + j * sides + ((i + 1) % sides);
        idx.push(a, a + sides, b, b, a + sides, b + sides);
      }
    }
    // --- Kök perdeler: yay boyunca dizili, boyları dalgalanan teller ---
    const ribbon = (x, y, z, len, w, phase, type) => {
      const segs = 6;
      const base = pos.length / 3;
      for (let j = 0; j <= segs; j++) {
        const t = j / segs;
        const hw = w * (1 - 0.82 * t) * (0.8 + 0.4 * r());
        for (const s of [-1, 1]) put(s * hw, 0, 0, ti, type, t, phase, x, y, z, len);
      }
      for (let j = 0; j < segs; j++) {
        const a = base + j * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    };
    for (let c = 0; c < 5; c++) {
      const cx = (r() * 1.5 - 0.75) * T.a;
      const cz = (r() * 1.2 - 0.6) * T.b;
      const dirA = r() * Math.PI;
      const span = 50 + r() * 90;
      const reach = T.belly * (0.16 + 0.46 * r() * r());
      const count = 11;
      for (let i = 0; i < count; i++) {
        const u = (i / (count - 1)) * 2 - 1;
        const x = cx + Math.cos(dirA) * u * span;
        const z = cz + Math.sin(dirA) * u * span + u * u * 22;
        const e = len2(x / T.a, z / T.b);
        if (e > 0.94) continue;
        const y = T.belly + T.thick * (0.02 + 0.52 * e * e);
        const len = reach * (0.35 + 0.65 * (1 - u * u)) * (0.35 + 1.1 * r() * r());
        ribbon(x, y, z, len, 3.0 + r() * 4.5, c * 1.7 + i * 0.11 + r() * 0.3, 2);
      }
    }
    // Fener ipi ve kafesi
    ribbon(0, T.belly + 10, 0, T.belly * 0.44, 2.6, 0, 3);
    for (let i = 0; i < 5; i++) ribbon(0, T.belly + 10, 0, T.belly * 0.44, 3.2, (i / 5) * Math.PI, 4);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 4));
  g.setAttribute('aData', new THREE.Float32BufferAttribute(data, 4));
  g.setIndex(idx);
  return g;
}

export function createTitans({ scene, tex, arenaRadius }) {
  const rnd = rng(5);
  const place = TITANS.map(() => new THREE.Vector4()); // x, z, yön, adım evresi
  const swing = TITANS.map(() => new THREE.Vector4()); // fener salınımı x,z, karın yüksekliği, gövde salınımı
  const flash = new THREE.Vector4(1, 0, 0, 0); // yön xz, şiddet, tohum
  const shared = {
    uKkArena: arenaUniform,
    uNoise: { value: tex.noise },
    uTime: { value: 0 },
    uFlash: { value: flash },
    uTitan: { value: place },
    uSwing: { value: swing },
  };
  const geometry = build();
  const vertexShader = /* glsl */ `
#include <common>
attribute vec4 aKind;
attribute vec4 aData;
uniform vec4 uTitan[${N}];
uniform vec4 uSwing[${N}];
uniform float uTime;
varying vec3 vP;
varying vec3 vLamp;
varying float vThin;
invariant gl_Position;
vec3 toWorld(vec3 p, vec4 T) {
  float c = cos(T.z), s = sin(T.z);
  return vec3(T.x + p.x * c - p.z * s, p.y, T.y + p.x * s + p.z * c);
}
void main() {
  int i = int(aKind.x + 0.5);
  vec4 T = uTitan[i], S = uSwing[i];
  float t = aKind.z;
  vec3 bob = vec3(0.0, S.w, 0.0);
  float hang = S.z * 0.44;
  vec3 lamp = vec3(S.x * hang, S.z + 10.0 - hang, S.y * hang) + bob;
  vLamp = toWorld(lamp, T);
  vThin = 0.0;
  vec3 p;
  if (aKind.y < 0.5) p = position + bob;
  else if (aKind.y < 1.5) {
    // Bacak: ayak yere basılı kalırken gövde üstünden geçer, sonra ağır ağır öne uzanır
    float ph = fract(T.w + aKind.w);
    float sw = max(ph - 0.80, 0.0) / 0.20;
    float k = ph < 0.80 ? 0.5 - ph / 0.80 : -0.5 + sw * sw * (3.0 - 2.0 * sw);
    vec3 hip = aData.xyz + bob;
    vec3 foot = vec3(aData.x * 1.30 + k * ${glf(STRIDE)}, -30.0 + 95.0 * sin(PI * sw), aData.z * 1.35 + aData.w * 90.0);
    vec3 knee = mix(hip, foot, 0.40) + vec3(k * 40.0 + aData.x * 0.20, 70.0, aData.w * (95.0 + 60.0 * sin(PI * sw)));
    p = mix(mix(hip, knee, t), mix(knee, foot, t), t) + position;
  } else {
    vec3 root = aData.xyz + bob;
    float len = aData.w;
    if (aKind.y < 2.5) {
      float w = uTime * 0.17 + aKind.w;
      p = root + vec3(sin(w) * 0.11, -t, cos(w * 0.83 + 1.0) * 0.10 + sin(w * 0.4) * 0.05) * vec3(t * len, len, t * len);
      vThin = 1.0;
    } else {
      p = mix(root, lamp, t);
      if (aKind.y > 3.5) {
        // Kafes: feneri saran beş dikey tel
        float a = aKind.w * 2.0 + uTime * 0.05, y = t * 2.0 - 1.0;
        p = lamp + vec3(cos(a), 0.0, sin(a)) * 22.0 * sqrt(max(1.0 - y * y, 0.0)) + vec3(0.0, -y * 34.0, 0.0);
      }
    }
    vec3 wp = toWorld(p, T);
    vec2 f = normalize(cameraPosition.xz - wp.xz);
    vP = wp + vec3(-f.y, 0.0, f.x) * position.x;
    gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
    return;
  }
  vP = toWorld(p, T);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`;
  // Saydam ama iç içe parçaları üst üste binmeyen siluet: önce yalnız derinlik, sonra renk
  const depthMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader,
    fragmentShader: 'varying vec3 vP; void main() { if (vP.y < 20.0) discard; gl_FragColor = vec4(0.0); }',
    colorWrite: false,
    transparent: true,
    side: THREE.DoubleSide,
  });
  const colorMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader,
    fragmentShader: /* glsl */ `
#include <common>
${atmosphereGLSL()}
uniform sampler2D uNoise;
uniform float uTime;
uniform vec4 uFlash;
varying vec3 vP;
varying vec3 vLamp;
varying float vThin;
void main() {
  if (vP.y < 20.0) discard;
  vec3 rel = vP - cameraPosition;
  float dist = length(rel);
  vec3 d = rel / dist;
  vec3 N = normalize(cross(dFdx(vP), dFdy(vP)));
  // Toz perdeleri dünyaya bağlı akar: silueti yer yer yutar, yer yer bırakır
  float across = dot(vP.xz, normalize(vec2(-d.z, d.x)));
  float n = texture2D(uNoise, vec2(across / 2100.0 + uTime * 0.0016, vP.y / 1500.0 - uTime * 0.0007)).r;
  float m = texture2D(uNoise, vec2(across / 640.0 - uTime * 0.0031, vP.y / 420.0)).g;
  float veil = smoothstep(0.36, 0.74, n * 0.74 + m * 0.26);
  float clear = mix(0.10, 1.0, smoothstep(90.0, 460.0, vP.y)) * exp(-max(dist - 1100.0, 0.0) / 2600.0);
  float vis = clear * mix(0.05, 0.50, veil) * mix(1.0, 0.75, vThin);
  float f = uFlash.z * pow(max(dot(normalize(d.xz), uFlash.xy), 0.0), 26.0);
  vis = mix(vis, max(vis, 0.90 * mix(0.35, 1.0, smoothstep(60.0, 300.0, vP.y))), min(f * 1.5, 1.0));
  vec3 storm = kkStormColor(d);
  float lit = max(dot(N, KK_SUN), 0.0);
  vec3 col = storm * (0.30 + 0.55 * lit * (1.0 - vThin)) + vec3(0.012, 0.017, 0.020);
  col = mix(col, vec3(0.022, 0.018, 0.024), min(f * 1.7, 1.0) * 0.92); // şimşek önünde kapkara
  // Fenerin yakın çevresine düşen soluk ışığı
  float lamp = length(vP - vLamp);
  col += vec3(0.80, 0.86, 0.52) * exp(-lamp / 58.0) * 0.55;
  vis = max(vis, exp(-lamp / 70.0) * 0.5);
  gl_FragColor = vec4(col, vis);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.EqualDepth,
    side: THREE.DoubleSide,
  });
  const group = new THREE.Group();
  group.name = 'devler';
  const add = (geo, mat, order) => {
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = order;
    group.add(m);
    return m;
  };
  add(geometry, depthMat, -36);
  add(geometry, colorMat, -35);

  // --- Fener ışıması: tozda dağılan hale ---
  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  quad.setAttribute('aSlot', new THREE.InstancedBufferAttribute(Float32Array.from({ length: N }, (_, i) => i), 1));
  quad.instanceCount = N;
  const glowMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: /* glsl */ `
attribute float aSlot;
uniform vec4 uTitan[${N}];
uniform vec4 uSwing[${N}];
uniform float uTime;
varying vec2 vUv;
varying float vI;
void main() {
  int i = int(aSlot + 0.5);
  vec4 T = uTitan[i], S = uSwing[i];
  float hang = S.z * 0.44, c = cos(T.z), s = sin(T.z);
  vec3 l = vec3(S.x * hang, S.z + 10.0 - hang + S.w, S.y * hang);
  vec3 w = vec3(T.x + l.x * c - l.z * s, l.y, T.y + l.x * s + l.z * c);
  vUv = position.xy;
  float dist = length(w - cameraPosition);
  vI = exp(-max(dist - 1000.0, 0.0) / 2600.0) * (0.78 + 0.22 * sin(uTime * 0.41 + aSlot * 2.0) * sin(uTime * 0.13));
  vec4 v = viewMatrix * vec4(w, 1.0);
  v.xy += position.xy * 270.0;
  gl_Position = projectionMatrix * v;
}`,
    fragmentShader: /* glsl */ `
varying vec2 vUv;
varying float vI;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float core = smoothstep(0.075, 0.020, r) * 1.5;
  float halo = pow(1.0 - r, 3.2) * 0.30 + pow(1.0 - r, 9.0) * 0.55;
  vec3 c = vec3(0.92, 0.95, 0.62) * core + vec3(0.72, 0.74, 0.40) * halo;
  gl_FragColor = vec4(c * vI * 0.62, 1.0);
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  add(quad, glowMat, -34);

  // --- Kuru şimşek: fırtınanın içinde dallanan ince çizgi ---
  const boltGeo = new THREE.BufferGeometry();
  boltGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  boltGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const boltMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uAt: { value: new THREE.Vector2() } },
    vertexShader: /* glsl */ `
uniform vec2 uAt;
varying vec2 vUv;
void main() {
  vec2 f = normalize(cameraPosition.xz - uAt);
  vUv = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(vec3(uAt.x, position.y * 1050.0, uAt.y) + vec3(-f.y, 0.0, f.x) * position.x * 420.0, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D uNoise;
uniform vec4 uFlash;
varying vec2 vUv;
float path(float y, float s) {
  return (textureLod(uNoise, vec2(y * 0.55, s), 0.0).r - 0.5) * 0.95 + (textureLod(uNoise, vec2(y * 1.9, s + 0.31), 0.0).g - 0.5) * 0.30
       + (textureLod(uNoise, vec2(y * 7.0, s + 0.57), 0.0).b - 0.5) * 0.07;
}
void main() {
  float y = vUv.y, s = uFlash.w;
  float x = vUv.x - path(y, s) * smoothstep(1.0, 0.75, y);
  float glow = 0.0045 / (abs(x) + 0.0035);
  for (int i = 0; i < 3; i++) {
    float yb = 0.78 - 0.19 * float(i) - 0.10 * fract(s * 7.0 + float(i) * 0.37);
    float dn = yb - y;
    if (dn < 0.0) continue;
    float side = fract(s * 13.0 + float(i) * 0.618) > 0.5 ? 1.0 : -1.0;
    float bx = vUv.x - path(yb, s) - side * dn * (0.75 + 0.3 * float(i)) - (path(y, s + 0.2 + float(i) * 0.17) - path(yb, s + 0.2 + float(i) * 0.17));
    glow += 0.0020 / (abs(bx) + 0.0030) * smoothstep(0.30, 0.05, dn);
  }
  float dusty = textureLod(uNoise, vUv * vec2(0.35, 0.8) + s, 1.0).r;
  float a = glow * smoothstep(0.02, 0.22, y) * smoothstep(1.0, 0.80, y) * smoothstep(1.0, 0.6, abs(vUv.x)) * mix(0.25, 1.0, smoothstep(0.35, 0.60, dusty));
  float i = pow(uFlash.z, 1.6);
  gl_FragColor = vec4(vec3(0.86, 0.84, 1.0) * a * i * 1.4, 1.0);
  #include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const bolt = add(boltGeo, boltMat, -37);
  bolt.visible = false;
  scene.add(group);

  // --- Zamanlama ---
  let wait = 6 + rnd() * 6;
  let since = 1e9;
  let level = 0;
  const pulseAt = new Float32Array(5);
  const pulseV = new Float32Array(5);
  let pulses = 0;
  const TAU = Math.PI * 2;

  function strike(camera) {
    const e = camera.matrixWorld.elements;
    const look = Math.atan2(-e[10], -e[8]);
    // Çoğu, bir devin arkasında çakar; iki seferde bir bakılan yöne en yakın olanı seçilir
    let az = rnd() * TAU;
    if (rnd() < 0.78) {
      let best = (rnd() * N) | 0;
      if (rnd() < 0.55) {
        let bd = 9;
        for (let i = 0; i < N; i++) {
          const a = Math.atan2(place[i].y - camera.position.z, place[i].x - camera.position.x);
          const d = Math.abs(Math.atan2(Math.sin(a - look), Math.cos(a - look)));
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
      }
      az = Math.atan2(place[best].y - camera.position.z, place[best].x - camera.position.x) + (rnd() - 0.5) * 0.16;
    }
    flash.x = Math.cos(az);
    flash.y = Math.sin(az);
    flash.w = rnd();
    // Ufkun arkasında, arena merkezine göre sabit uzaklıkta
    const cx = camera.position.x;
    const cz = camera.position.z;
    const b = cx * flash.x + cz * flash.y;
    const s = -b + Math.sqrt(Math.max(0, b * b - (cx * cx + cz * cz) + 2850 * 2850));
    boltMat.uniforms.uAt.value.set(cx + flash.x * s, cz + flash.y * s);
    pulses = 2 + ((rnd() * 3.99) | 0);
    let at = 0;
    const peak = 0.62 + 0.38 * rnd();
    for (let i = 0; i < pulses; i++) {
      pulseAt[i] = at;
      pulseV[i] = peak * (i === 0 ? 0.75 : 0.45 + 0.55 * rnd());
      at += 0.05 + rnd() * rnd() * 0.42;
    }
    since = 0;
    wait = 8 + 17 * Math.pow(rnd(), 1.25);
  }

  function update(dt, time, camera) {
    shared.uTime.value = time;
    for (let i = 0; i < N; i++) {
      const T = TITANS[i];
      const a = T.az + (T.dir * T.speed * time) / T.orbit;
      // Merkezden uzaklık salınır ama asla azalmaz: arenaya yaklaşmazlar
      place[i].set(
        Math.cos(a) * T.orbit,
        Math.sin(a) * T.orbit,
        a + (T.dir * Math.PI) / 2,
        ((time * T.speed * 0.8) / STRIDE + i * 0.31) % 1,
      );
      swing[i].set(
        0.17 * Math.sin((time * TAU) / 21 + i),
        0.13 * Math.sin((time * TAU) / 27 + i * 2.2),
        T.belly,
        7 * Math.sin((time * T.speed * 0.8 * TAU * 2) / STRIDE + i),
      );
    }
    wait -= dt;
    if (wait <= 0) strike(camera);
    level = 0;
    if (since < 2.5) {
      for (let i = 0; i < pulses; i++) {
        const d = since - pulseAt[i];
        if (d >= 0) level = Math.max(level, pulseV[i] * Math.exp(-d * (i === pulses - 1 ? 5.5 : 13)));
      }
      since += dt;
    }
    if (level < 0.004) level = 0;
    flash.z = level;
    bolt.visible = level > 0.02;
  }

  return {
    update,
    flash,
    strike,
    get level() { return level; },
    place,
    dispose() {
      scene.remove(group);
      geometry.dispose();
      quad.dispose();
      boltGeo.dispose();
      depthMat.dispose();
      colorMat.dispose();
      glowMat.dispose();
      boltMat.dispose();
    },
  };
}
