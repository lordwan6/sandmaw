// İz / deformasyon: iki katman aynı kuralla işler.
//   ince  : odağı tam-doku-pikseli adımlarla izleyen 512 m'lik pencere
//   geniş : tüm arenayı kaplayan sabit 2048 m'lik harita; pencereye yeni giren şerit buradan
//           doldurulur, uzak kamera da onu görür. Böylece pencere kenarı hiç görünmez.
// Gövde parçaları derinlik testiyle "en yakın kazanır" diye basılır (uzaklık, yarıçap, gömülme, baş yakınlığı);
// birleştirme geçişi gömülmeye göre karık, sırt, kabartı ya da delik biçimlendirir.
//   doku 0: R yükseklik farkı (m)  G eşelenme  B,A = dR/dx, dR/dz
//   doku 1: R akma (yanlardan kayan kuru kum)  G kabartı kesiti (1 tepe .. 0 etek)
//           B tazelik (nemli, yeni açılmış kum)  A delik yakınlığı
import * as THREE from 'three';
import { passMaterial } from './bake.js';
import { CREATURE } from '../config.js';
import { sunDirection } from './atmosphere.js';
import { len2 } from './num.js';

const REACH = 2.5; // etki yarıçapı / gövde yarı genişliği
const MAX_STAMPS = CREATURE.maxCreatures * CREATURE.maxNodes;
const MAX_HOLES = 10;

export const WIDTH = 1.25; // gövde yarı genişliği / yarıçap

// Kuyruğa doğru incelme (yaratık modelinin kaba izdüşümü)
export const taper = (t) => (t < 0.94 ? 1 : 1 - 0.68 * ((t - 0.94) / 0.06));

const FAR_SIZE = 2048;

export function createTrails({ renderer, pass, noise, burrow, high }) {
  const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX_STAMPS * 9), 9);
  buf.setUsage(THREE.DynamicDrawUsage);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
  );
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.setAttribute('aA', new THREE.InterleavedBufferAttribute(buf, 4, 0));
  geo.setAttribute('aB', new THREE.InterleavedBufferAttribute(buf, 4, 4));
  geo.setAttribute('aBow', new THREE.InterleavedBufferAttribute(buf, 1, 8));
  geo.instanceCount = 0;
  const clearMat = passMaterial(`precision highp float;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() { o0 = vec4(0.0); o1 = vec4(0.0); }`);
  const stampScene = new THREE.Scene();
  const stampMesh = new THREE.Mesh(geo);
  stampMesh.frustumCulled = false;
  stampScene.add(stampMesh);
  const clearColor = new THREE.Color();

  // İki katman damgayı sırayla kullanır: tek hedef yeter (~12 MB kazanç)
  const RES = high ? 1024 : 512;
  const stamp = new THREE.WebGLRenderTarget(RES, RES, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    generateMipmaps: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });

  function makeLayer(size, res, far) {
    const texel = size / res;
    const state = () => {
      const t = new THREE.WebGLRenderTarget(res, res, {
        count: 2,
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        depthBuffer: false,
        generateMipmaps: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      for (const x of t.textures) x.colorSpace = THREE.NoColorSpace;
      pass.run(clearMat, t);
      return t;
    };
    let read = state();
    let write = state();
    const origin = new THREE.Vector2(far ? -size / 2 : 1e9, far ? -size / 2 : 1e9);
    const stampMat = new THREE.ShaderMaterial({
      uniforms: { uOrigin: { value: origin } },
      vertexShader: /* glsl */ `
attribute vec4 aA; // x, z, yarıçap, bury
attribute vec4 aB;
attribute float aBow;
uniform vec2 uOrigin;
varying vec2 vP;
flat varying vec4 vA;
flat varying vec4 vB;
flat varying float vBow;
void main() {
  vec2 d = aB.xy - aA.xy;
  float l = length(d);
  vec2 t = l > 1e-3 ? d / l : vec2(1.0, 0.0);
  vec2 n = vec2(-t.y, t.x);
  float w = max(aA.z, aB.z) * ${(REACH * WIDTH).toFixed(3)};
  vec2 p = (aA.xy + aB.xy) * 0.5 + t * position.x * (l * 0.5 + w) + n * position.y * w;
  vP = p; vA = aA; vB = aB; vBow = aBow;
  gl_Position = vec4((p - uOrigin) / ${size.toFixed(1)} * 2.0 - 1.0, 0.0, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec2 vP;
flat varying vec4 vA;
flat varying vec4 vB;
flat varying float vBow;
void main() {
  vec2 d = vB.xy - vA.xy;
  float t = clamp(dot(vP - vA.xy, d) / max(dot(d, d), 1e-4), 0.0, 1.0);
  vec2 rb = mix(vA.zw, vB.zw, t);
  float x = length(vP - vA.xy - d * t) / (rb.x * ${(REACH * WIDTH).toFixed(3)});
  if (x >= 1.0) discard;
  gl_FragDepth = x;
  gl_FragColor = vec4(1.0 - x, rb, vBow);
}`,
      depthTest: true,
      depthWrite: true,
      depthFunc: THREE.LessEqualDepth,
      blending: THREE.NoBlending,
      toneMapped: false,
    });

    const shift = new THREE.Vector2();
    const holes = Array.from({ length: MAX_HOLES }, () => new THREE.Vector4());
    const holeDirs = Array.from({ length: MAX_HOLES }, () => new THREE.Vector4());
    const mergeMat = passMaterial(
      /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D uPrev0;
uniform sampler2D uPrev1;
uniform sampler2D uFar0;
uniform sampler2D uFar1;
uniform sampler2D uStamp;
uniform sampler2D uNoise;
uniform vec2 uShift;
uniform vec2 uOrigin;
uniform float uDt;
uniform int uHoles;
uniform vec4 uHole[${MAX_HOLES}];    // x, z, yarıçap, kuvvet
uniform vec4 uHoleDir[${MAX_HOLES}]; // teğet, yaş, açıkta kalan yan (+1 ön, -1 arka)
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
const int RES = ${res};
const float TEXEL = ${texel.toFixed(6)};
const float LANE_LOD = ${Math.max(0, Math.log2((texel * 512) / 84)).toFixed(2)};
const float SLUMP = ${((0.3125 / texel) ** 2 * (far ? 4 : 1)).toFixed(6)};

bool inside(ivec2 p) { return p.x >= 0 && p.y >= 0 && p.x < RES && p.y < RES; }
vec2 farUv(ivec2 p) { return (uOrigin + (vec2(p - ivec2(uShift)) + 0.5) * TEXEL) / ${FAR_SIZE.toFixed(1)} + 0.5; }
vec4 prev(ivec2 p) {
  vec4 v = vec4(0.0);
  if (inside(p)) v = texelFetch(uPrev0, p, 0);
  ${far ? '' : 'else v = textureLod(uFar0, farUv(p), 0.0);'}
  return v;
}
float stampAt(ivec2 p) { return texelFetch(uStamp, clamp(p, ivec2(0), ivec2(RES - 1)), 0).r; }
// Durma açısını (~34°) aşan kum komşuya dökülür; simetrik akı kütleyi korur
float shed(float n, float h) { return max(n - h - 0.68 * TEXEL, 0.0) - max(h - n - 0.68 * TEXEL, 0.0); }
float ease(float rate) { return 1.0 - exp(-uDt * rate); }

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 q = p + ivec2(uShift);
  vec4 s = prev(q);
  vec4 e = vec4(0.0);
  if (inside(q)) e = texelFetch(uPrev1, q, 0);
  ${far ? '' : 'else e = textureLod(uFar1, farUv(q), 0.0);'}
  float l = prev(q + ivec2(-1, 0)).r, r = prev(q + ivec2(1, 0)).r;
  float d = prev(q + ivec2(0, -1)).r, u = prev(q + ivec2(0, 1)).r;
  vec2 w = uOrigin + gl_FragCoord.xy * TEXEL;

  vec4 st = texelFetch(uStamp, p, 0);
  float x = (1.0 - st.r) * ${REACH.toFixed(2)}; // 1 = gövde yanı
  float R = st.g, b = st.b, bow = st.a;
  float on = step(1e-4, st.r);
  float bare = on * (1.0 - smoothstep(0.62, 1.0, b));        // yüzeydeki pay
  float touching = 1.0 - smoothstep(0.35, 0.95, -b);         // havadaki gövde kuma değmez
  float held = bare * touching * (1.0 - smoothstep(1.5, 1.9, x));

  // Kayma açısını aşan dik kum hızla akar, yatık kum yavaşça yumuşar
  float steep = smoothstep(0.50, 1.0, length(s.ba));
  float h = s.r;
  float mound = smoothstep(0.0, 0.25, e.g); // alttan itilmiş gevşek kum
  float spill = (shed(l, h) + shed(r, h) + shed(d, h) + shed(u, h)) * min(0.22, uDt * 13.0) * (1.0 - held);
  h += spill;
  h += ((l + r + d + u) * 0.25 - h) * min(0.8, uDt * SLUMP * (0.35 + 3.0 * mound + 9.0 * steep * (1.0 - held)));
  // Kabartının altından gövde çekilince kum oturur; karık daha yavaş kapanır, delik ağır ağır dolar
  h *= exp(-uDt * mix(1.0 / 42.0, h > 0.0 ? 1.0 / 3.5 : 1.0 / 18.0, clamp(max(mound, e.a * 0.8), 0.0, 1.0)));
  float churn = s.g * exp(-uDt * mix(1.0 / 30.0, 1.0 / 4.5, mound));
  float slide = max(e.r * exp(-uDt / 3.5), 0.8 * smoothstep(0.004, 0.05, abs(spill) / TEXEL));
  float heave = e.g * exp(-uDt / 7.0);
  float fresh = e.b * exp(-uDt / 8.0);
  float hole = e.a * exp(-uDt / 14.0);

  if (on > 0.0) {
    vec4 n = texture(uNoise, w / 53.0);
    vec4 n2 = texture(uNoise, w.yx / 17.0);
    float side = sqrt(max(1.0 - x * x, 0.0));

    // Yüzeyde: gövdenin zemin çizgisi gömüldükçe daralır, sırt ona yaslanır
    if (bare * touching > 0.0) {
      float xg = sqrt(max(1.0 - b * b / 0.64, 0.06));
      float y = x / xg;
      float lump = 0.60 + 0.8 * n.r + 0.4 * (n2.b - 0.5);
      float peak = 0.24 * (1.0 + 0.55 * bow) * lump;
      float top = -b + 0.8 * side, bottom = -b - 0.8 * side;
      float under = min(max(-0.45 * side, bottom + 0.08), top - 0.14);
      float out1 = clamp((y - 0.98) / (1.0 + 0.35 * bow), 0.0, 1.0);
      float berm = peak * (1.0 - out1) * (1.0 - out1) * (1.0 + 0.5 * out1);
      float target = R * (mix(under, berm, smoothstep(0.66, 0.94, y))
        + (n2.b - 0.5) * 0.07 * (1.0 - smoothstep(1.0, 1.6, x)));
      // Sırt, daha önce yığılmış kumu silmez
      target = mix(target, max(target, h), smoothstep(1.0, 1.25, y));
      float reach = 1.0 - smoothstep(1.55, 2.3, x);
      h = mix(h, target, bare * touching * reach * ease(14.0));
      float ch = bare * touching * (1.0 - smoothstep(1.2, 2.05, x + (n.b - 0.5) * 0.9));
      churn = max(churn, ch);
      fresh = max(fresh, ch * (1.0 - smoothstep(1.0, 1.7, x)));
      heave *= 1.0 - ch * ease(3.0);
      slide *= 1.0 - ch * ease(3.0);
    }

    // Kum altında: derinlikle sönen, yayvanlaşan yuvarlak kabartı. Gevşek kum tepeden iki yana
    // diller hâlinde akar; dilin ucu kalın, çıktığı yer hafif oyuktur.
    float k = clamp(1.0 - (b - 0.75) / 1.85, 0.0, 1.0);
    if (on * (1.0 - bare) * k > 0.0) {
      float u = x / (1.62 + 0.55 * (1.0 - k)); // 0 tepe .. 1 etek
      float dome = max(1.0 - u * u, 0.0);
      dome *= sqrt(dome);
      vec2 dn = vec2(stampAt(p - ivec2(2, 0)) - stampAt(p + ivec2(2, 0)), stampAt(p - ivec2(0, 2)) - stampAt(p + ivec2(0, 2)));
      dn /= max(length(dn), 1e-5);
      // Akış yönünde ortalanan gürültü: tepeden eteğe uzanan şeritler
      float big = clamp((R - 6.0) / 14.0, 0.0, 1.0) * 0.8;
      float lane = 0.0;
      for (int j = -2; j <= 2; j++) {
        vec2 a = w + dn * (float(j) * 0.26 * R);
        lane += mix(textureLod(uNoise, a / 84.0, LANE_LOD).b, textureLod(uNoise, a.yx / 190.0, LANE_LOD).b, big);
      }
      lane = clamp((lane * 0.2 - 0.5) * 3.4 + 0.5, 0.0, 1.0);
      float front = mix(0.30, 0.66 + 0.50 * lane, slide); // dil zamanla aşağı ilerler
      float toe = (1.0 - smoothstep(front - 0.12, front + 0.03, u))
        * (0.30 + 0.70 * smoothstep(front - 0.55, front - 0.08, u)) * smoothstep(0.10, 0.42, u);
      float scar = lane * (1.0 - smoothstep(0.05, 0.50, u));
      float lift = 0.42 * pow(k, 0.35) * (0.42 + 0.85 * bow) * (0.90 + 0.20 * n.r);
      float target = R * lift * (dome + toe * (0.10 + 0.30 * lane) - 0.12 * scar);
      target = mix(target, max(target, h), smoothstep(0.45, 0.95, u));
      float under = (1.0 - bare) * smoothstep(0.0, 0.08, k);
      h = mix(h, target, under * (1.0 - smoothstep(1.10, 1.22, u)) * ease(5.5));
      float act = (1.0 - bare) * smoothstep(0.0, 0.35, k) * clamp(max(smoothstep(0.02, 0.30, dome), toe * 1.4), 0.0, 1.0);
      heave = mix(heave, max(heave, (1.0 - bare) * smoothstep(0.0, 0.35, k) * max(dome, toe * 0.35)), ease(9.0));
      slide += max(act * (0.35 + 0.65 * bow) - slide, 0.0) * ease(2.4);
      churn = mix(churn, max(churn, act * (0.60 + 0.30 * bow)), ease(8.0));
    }
  }

  // Delikler: gövde aynı noktadan geçtikçe açık tutulur, sonra kendi hâline kalır
  for (int i = 0; i < uHoles; i++) {
    vec4 H = uHole[i];
    vec2 v = w - H.xy;
    if (dot(v, v) > H.z * H.z * 18.0) continue;
    vec4 n = texture(uNoise, w / (H.z * 9.0)); // pürüz ağızla ölçeklenir: dev delikte diken olmaz
    vec2 t = uHoleDir[i].xy;
    float along = dot(v, t), across = dot(v, vec2(-t.y, t.x));
    // Ağız gövdenin açıkta kalan yanına uzanır; gömülü yanda kum gövdenin üstüne kapanır
    float bare = along * uHoleDir[i].w - 0.45 * H.z;
    float dn = length(vec2(bare / (bare > 0.0 ? 1.45 : 0.62), across)) / (H.z * ${WIDTH.toFixed(2)}) + (n.r - 0.5) * 0.5 + (n.b - 0.5) * 0.12;
    float open = smoothstep(0.0, 1.0, H.w);
    float rim = 0.34 * (1.0 - smoothstep(1.32, 2.25, dn)) * (0.7 + 0.6 * n.g);
    rim *= 1.0 - 0.75 * smoothstep(0.55, 1.0, abs(along) / (length(v) + 0.01));
    float prof = mix(-0.50, rim, smoothstep(0.40, 1.50, dn));
    float k = open * (1.0 - smoothstep(1.9, 2.3, dn));
    h = mix(h, dn > 1.2 ? max(prof * H.z, h) : prof * H.z, k * ease(7.0));
    churn = max(churn, k * (1.0 - smoothstep(1.5, 2.2, dn)));
    fresh = max(fresh, k * (1.0 - smoothstep(1.2, 2.0, dn)));
    hole = max(hole, k * (1.0 - smoothstep(1.0, 1.9, dn)));
    slide = max(slide, k * smoothstep(0.7, 1.0, dn) * (1.0 - smoothstep(1.5, 2.2, dn)) * 0.8);
  }

  h = clamp(h, -24.0, 24.0);
  o0 = vec4(h, churn, (r - l) / (2.0 * TEXEL), (u - d) / (2.0 * TEXEL));
  o1 = vec4(slide, heave, fresh, hole);
}`,
      {
        uPrev0: { value: null },
        uPrev1: { value: null },
        uFar0: { value: null },
        uFar1: { value: null },
        uStamp: { value: stamp.texture },
        uNoise: { value: noise },
        uShift: { value: shift },
        uOrigin: { value: origin },
        uDt: { value: 0 },
        uHoles: { value: 0 },
        uHole: { value: holes },
        uHoleDir: { value: holeDirs },
      },
    );

    // Pencereye değen gövde parçalarını yaz
    function fill(creatures) {
      const a = buf.array;
      const half = size / 2;
      const cx = origin.x + half;
      const cz = origin.y + half;
      let count = 0;
      for (let ci = 0; ci < creatures.length && ci < burrow.slots.length; ci++) {
        const c = creatures[ci];
        if (!c.alive || c.nodeCount < 2) continue;
        const bury = burrow.slots[ci].bury;
        const sp = c.spine;
        const last = c.nodeCount - 1;
        const m = half + c.radius * WIDTH * REACH + 30;
        let pi = 0;
        while (pi < last) {
          // Yüzeyi kesen yerde sık, ötesinde iki düğümde bir
          let i = Math.min(last, pi + 2);
          if (Math.abs(bury[i] - bury[pi]) > 0.25) i = pi + 1;
          const x = sp[i * 3];
          const z = sp[i * 3 + 2];
          if (Math.abs(x - cx) < m && Math.abs(z - cz) < m && Math.min(bury[i], bury[pi]) < 2.65 && count < MAX_STAMPS) {
            const o = count * 9;
            a[o] = sp[pi * 3];
            a[o + 1] = sp[pi * 3 + 2];
            a[o + 2] = c.radius * taper(pi / last) * (pi === 0 ? 0.8 : 1);
            a[o + 3] = bury[pi];
            a[o + 4] = x;
            a[o + 5] = z;
            a[o + 6] = c.radius * taper(i / last);
            a[o + 7] = bury[i];
            a[o + 8] = Math.min(1, c.speed / 34) * Math.exp((-pi * c.spacing) / (c.radius * 4.5));
            count++;
          }
          pi = i;
        }
      }
      return count;
    }

    function update(dt, ox, oz, creatures, other) {
      if (far) shift.set(0, 0);
      else {
        ox = Math.round((ox - size / 2) / texel) * texel;
        oz = Math.round((oz - size / 2) / texel) * texel;
        if (origin.x > 1e8) shift.set(res * 2, 0);
        else shift.set(Math.round((ox - origin.x) / texel), Math.round((oz - origin.y) / texel));
        origin.set(ox, oz);
      }
      const count = fill(creatures);
      geo.instanceCount = count;
      if (count) buf.needsUpdate = true;
      const oldTarget = renderer.getRenderTarget();
      const oldClear = renderer.autoClear;
      renderer.getClearColor(clearColor);
      const oldAlpha = renderer.getClearAlpha();
      renderer.autoClear = false;
      renderer.setRenderTarget(stamp);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      if (count) {
        stampMesh.material = stampMat;
        renderer.render(stampScene, pass.camera);
      }
      renderer.setClearColor(clearColor, oldAlpha);
      renderer.setRenderTarget(oldTarget);
      renderer.autoClear = oldClear;

      let k = 0;
      const half = size / 2;
      const list = burrow.list;
      for (let i = 0; i < list.length && k < MAX_HOLES; i++) {
        const c = list[i];
        if (c.steady < 0.05) continue;
        const m = half + c.r * 4;
        if (Math.abs(c.x - origin.x - half) > m || Math.abs(c.z - origin.y - half) > m) continue;
        holes[k].set(c.x, c.z, c.r, c.steady);
        holeDirs[k].set(c.tx, c.tz, c.age, c.emerge ? 1 : -1);
        k++;
      }
      const u = mergeMat.uniforms;
      u.uHoles.value = k;
      u.uDt.value = dt;
      u.uPrev0.value = read.textures[0];
      u.uPrev1.value = read.textures[1];
      if (other) {
        u.uFar0.value = other.texture0;
        u.uFar1.value = other.texture1;
      }
      pass.run(mergeMat, write);
      const t = read;
      read = write;
      write = t;
    }

    return {
      update,
      origin,
      size,
      get texture0() { return read.textures[0]; },
      get texture1() { return read.textures[1]; },
      dispose() {
        read.dispose();
        write.dispose();
        stampMat.dispose();
        mergeMat.dispose();
      },
    };
  }

  const far = makeLayer(FAR_SIZE, RES, true);
  const near = makeLayer(576, RES, false);

  // Uzun gövde gölgeleri: gölge haritasının yetmediği uzaklıkta devlerin yere düşen gölgesi.
  // Güneş ışını düz zeminde geriye yürünür; yumuşak kenarı uzakta zaten görünmez.
  const cast = new THREE.WebGLRenderTarget(RES, RES, {
    type: THREE.UnsignedByteType,
    format: THREE.RedFormat,
    depthBuffer: false,
    generateMipmaps: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  cast.texture.colorSpace = THREE.NoColorSpace;
  const sunFlat = len2(sunDirection.x, sunDirection.z);
  const castMat = new THREE.ShaderMaterial({
    uniforms: {
      uL: { value: new THREE.Vector3(sunDirection.x / sunFlat, sunDirection.z / sunFlat, sunDirection.y / sunFlat) },
    },
    vertexShader: /* glsl */ `
attribute vec4 aA;
attribute vec4 aB;
uniform vec3 uL;
varying vec2 vP;
flat varying vec4 vA;
flat varying vec4 vB;
flat varying float vLen;
void main() {
  float R = max(aA.z, aB.z);
  float top = R * max(0.8 - min(aA.w, aB.w), 0.0);
  vLen = top / uL.z;
  vec2 lo = min(aA.xy, aB.xy) - R * ${WIDTH.toFixed(2)}, hi = max(aA.xy, aB.xy) + R * ${WIDTH.toFixed(2)};
  vec2 s = -uL.xy * vLen;
  lo += min(s, 0.0); hi += max(s, 0.0);
  vP = mix(lo, hi, position.xy * 0.5 + 0.5);
  vA = aA; vB = aB;
  gl_Position = top > 0.0 ? vec4(vP / ${(FAR_SIZE / 2).toFixed(1)}, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uL;
varying vec2 vP;
flat varying vec4 vA;
flat varying vec4 vB;
flat varying float vLen;
void main() {
  vec2 d = vB.xy - vA.xy;
  float inv = 1.0 / max(dot(d, d), 1e-4), occ = 0.0;
  for (int i = 0; i < 9; i++) {
    float s = vLen * float(i) / 8.0;
    vec2 q = vP + uL.xy * s - vA.xy;
    float t = clamp(dot(q, d) * inv, 0.0, 1.0);
    vec2 rb = mix(vA.zw, vB.zw, t);
    float x = length(q - d * t) / (rb.x * ${WIDTH.toFixed(2)});
    if (x < 1.0) occ = max(occ, rb.x * (0.8 * sqrt(1.0 - x * x) - rb.y) - s * uL.z);
  }
  gl_FragColor = vec4(smoothstep(0.0, 2.5, occ), 0.0, 0.0, 1.0);
}`,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.MaxEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    toneMapped: false,
  });
  // far.update'in doldurduğu damga listesini kullanır (bütün arenadaki yüzey parçaları)
  function drawCast() {
    const oldTarget = renderer.getRenderTarget();
    const oldClear = renderer.autoClear;
    renderer.getClearColor(clearColor);
    const oldAlpha = renderer.getClearAlpha();
    renderer.autoClear = false;
    renderer.setRenderTarget(cast);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    if (geo.instanceCount) {
      stampMesh.material = castMat;
      renderer.render(stampScene, pass.camera);
    }
    renderer.setClearColor(clearColor, oldAlpha);
    renderer.setRenderTarget(oldTarget);
    renderer.autoClear = oldClear;
  }

  const uniforms = {
    uTrail: { value: near.texture0 },
    uTrailB: { value: near.texture1 },
    uTrailFar: { value: far.texture0 },
    uTrailFarB: { value: far.texture1 },
    uTrailWin: { value: new THREE.Vector4(0, 0, 1 / near.size, near.size) },
  };
  const castUniform = { uCast: { value: cast.texture } };

  let farDebt = 0;
  let turn = 0;
  function update(dt, x, z, creatures) {
    // Geniş harita üç karede bir ilerler: 2 m'lik dokuda fark edilmez
    farDebt += dt;
    if (turn++ % 3 === 0) {
      far.update(farDebt, 0, 0, creatures, null);
      drawCast();
      farDebt = 0;
    }
    near.update(dt, x, z, creatures, far);
    uniforms.uTrail.value = near.texture0;
    uniforms.uTrailB.value = near.texture1;
    uniforms.uTrailFar.value = far.texture0;
    uniforms.uTrailFarB.value = far.texture1;
    uniforms.uTrailWin.value.set(near.origin.x, near.origin.y, 1 / near.size, near.size);
  }

  return {
    update,
    uniforms,
    castUniform,
    dispose() {
      cast.dispose();
      castMat.dispose();
      near.dispose();
      far.dispose();
      stamp.dispose();
      geo.dispose();
      clearMat.dispose();
    },
  };
}

export const trailGLSL = /* glsl */ `
#ifndef KK_TRAIL
#define KK_TRAIL
uniform sampler2D uTrail;
uniform sampler2D uTrailFar;
uniform vec4 uTrailWin;
float kkTrailNear(vec2 p, out vec2 uv) {
  uv = (p - uTrailWin.xy) * uTrailWin.z;
  vec2 e = min(uv, 1.0 - uv);
  return clamp(min(e.x, e.y) * 12.0, 0.0, 1.0);
}
vec4 kkTrail(vec2 p) {
  vec2 uv;
  float w = kkTrailNear(p, uv);
  vec4 a = w > 0.0 ? textureLod(uTrail, uv, 0.0) : vec4(0.0);
  return w < 1.0 ? mix(textureLod(uTrailFar, p / ${FAR_SIZE.toFixed(1)} + 0.5, 0.0), a, w) : a;
}
#endif
`;

export const trailDetailGLSL = /* glsl */ `
uniform sampler2D uTrailB;
uniform sampler2D uTrailFarB;
vec4 kkTrailB(vec2 p) {
  vec2 uv;
  float w = kkTrailNear(p, uv);
  vec4 a = w > 0.0 ? textureLod(uTrailB, uv, 0.0) : vec4(0.0);
  return w < 1.0 ? mix(textureLod(uTrailFarB, p / ${FAR_SIZE.toFixed(1)} + 0.5, 0.0), a, w) : a;
}
`;
