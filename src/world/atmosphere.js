// Atmosfer: gökyüzü rengi, sis ve ışık sabitleri. Aynı GLSL hem gökyüzünde, hem kumda, hem tozda,
// hem de three.js'in yerleşik malzemelerinde kullanılır; böylece sis her yönde ufuk rengine oturur.
import * as THREE from 'three';
import { SUN, WORLD } from '../config.js';

// v0.4: güneş daha alçak, gölgeler dört kat boyunda (config.js'teki değer üst sınırdır)
const elevation = Math.min(SUN.elevation, 0.265);
export const sunDirection = new THREE.Vector3(
  Math.cos(SUN.azimuth) * Math.cos(elevation),
  Math.sin(elevation),
  Math.sin(SUN.azimuth) * Math.cos(elevation),
).normalize();

export const SUN_COLOR = new THREE.Color(1.0, 0.70, 0.385);
export const SUN_INTENSITY = 5.9;
export const SKY_FILL = new THREE.Color(0.43, 0.58, 0.74);
export const GROUND_FILL = new THREE.Color(0.58, 0.34, 0.175);
export const FILL_INTENSITY = 0.92;

const f = (n) => {
  const s = Number(n).toFixed(6);
  return s.includes('.') ? s : s + '.0';
};
export const glf = f;
export const v3 = (v) => `vec3(${f(v.x ?? v.r)}, ${f(v.y ?? v.g)}, ${f(v.z ?? v.b)})`;

const hl = Math.hypot(sunDirection.x, sunDirection.z);

// Arena yarıçapı canlıdır (kapanan fırtına). atmosphereGLSL kullanan her malzeme bunu uKkArena olarak verir.
export const arenaUniform = { value: WORLD.arenaRadius };

export function atmosphereGLSL(arena = 'uKkArena') {
  return /* glsl */ `
#ifndef KK_ATMOSPHERE
#define KK_ATMOSPHERE
const vec3 KK_SUN = ${v3(sunDirection)};
const vec2 KK_SUN_H = vec2(${f(sunDirection.x / hl)}, ${f(sunDirection.z / hl)});
${arena === 'uKkArena' ? 'uniform float uKkArena;' : ''}
#define KK_ARENA ${arena}

// Yön -> gökyüzü rengi (güneş diski ve halka hariç). Ufkun altı ufuk rengine sabitlenir.
vec3 kkSky(vec3 d) {
  float e = max(d.y, 0.0);
  float hLen = max(length(d.xz), 1e-4);
  float az = 0.5 + 0.5 * dot(d.xz / hLen, KK_SUN_H);
  az = mix(az, 0.5, smoothstep(0.55, 1.0, e));
  float warm = az * az;
  float hk = sqrt(1.0 - e * e) / hLen;
  float mu = clamp(dot(vec3(d.x * hk, e, d.z * hk), KK_SUN), 0.0, 1.0);

  // Güneşin karşısı ağır ve koyu, güneş yanı bakır rengi ve parlak
  vec3 horizon = mix(vec3(0.345, 0.228, 0.150), vec3(0.88, 0.475, 0.205), warm);
  vec3 middle = mix(vec3(0.135, 0.205, 0.205), vec3(0.50, 0.345, 0.190), warm);
  vec3 zenith = vec3(0.016, 0.070, 0.105);
  vec3 c = mix(zenith, middle, exp(-e * 2.7));
  c = mix(c, horizon, exp(-e * 11.0));

  float m2 = mu * mu;
  float m8 = m2 * m2 * m2 * m2;
  float m64 = pow(m8, 8.0);
  c += vec3(0.46, 0.215, 0.065) * m8 * 0.60;
  c += vec3(1.0, 0.58, 0.24) * m64 * 0.55;
  c += vec3(1.0, 0.80, 0.52) * pow(m64, 9.0) * 1.5;
  return c;
}

vec3 kkStormColor(vec3 d) {
  float hLen = max(length(d.xz), 1e-4);
  float s = dot(d.xz / hLen, KK_SUN_H);
  // Güneşin karşısındaki duvar aydınlık, güneş yönündeki arkadan ışıklı ve koyudur
  return mix(vec3(0.265, 0.138, 0.064), vec3(0.285, 0.138, 0.054), 0.5 + 0.5 * s)
       + vec3(0.34, 0.17, 0.06) * pow(max(s, 0.0), 6.0);
}

// rel: kameradan noktaya vektör. .a = sis miktarı, .rgb = sis rengi
vec4 kkFog(vec3 cam, vec3 rel) {
  float dist = max(length(rel), 1e-3);
  vec3 d = rel / dist;
  const float H = 46.0;
  float dy = clamp(rel.y / H, -6.0, 6.0);
  float base = exp(-clamp(cam.y / H, -1.2, 6.0));
  float shape = abs(dy) < 1e-3 ? 1.0 : (1.0 - exp(-dy)) / dy;
  float optical = 0.00088 * base * shape * dist + 0.00016 * dist;
  // Gövdenin kaldırdığı ince pus: baş (40-90 m) hafifçe soluklaşır, 250 m'ye kadar artmaz
  optical += 0.085 * (1.0 - exp(-dist * 0.024)) * (1.0 - 0.8 * smoothstep(60.0, 260.0, cam.y));
  float a = 1.0 - exp(-optical);
  vec3 col = kkSky(d);

  // Fırtına kuşağı: arena dışında her şey kum perdesine gömülür
  float r = length(cam.xz + rel.xz);
  float rc = length(cam.xz);
  float band = smoothstep(KK_ARENA + 25.0, KK_ARENA + 210.0, r);
  // Uzak bakış kamerası arenanın dışına, fırtınanın çok üstüne çıkabilir: orada perde yoktur
  float inside = smoothstep(KK_ARENA - 10.0, KK_ARENA + 160.0, rc) * (1.0 - smoothstep(70.0, 170.0, cam.y));
  float storm = 1.0 - (1.0 - band) * exp(-inside * dist * 0.012);
  vec3 sc = kkStormColor(d);
  col = mix(col, sc, storm * (1.0 - a * 0.75));
  a = 1.0 - (1.0 - a) * (1.0 - storm);
  return vec4(col, a);
}
#endif
`;
}

// three.js yerleşik malzemelerinin sisini bu atmosferle değiştirir (yaratık, yem vb. aynı sise girer).
// Geri alma işlevi döndürür.
export function installFog(scene, arenaRadius) {
  const C = THREE.ShaderChunk;
  const saved = {
    fog_pars_vertex: C.fog_pars_vertex,
    fog_vertex: C.fog_vertex,
    fog_pars_fragment: C.fog_pars_fragment,
    fog_fragment: C.fog_fragment,
    opaque_fragment: C.opaque_fragment,
  };
  const savedFog = scene.fog;
  C.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vKKFogRel;
#endif`;
  C.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vKKFogRel = transpose( mat3( viewMatrix ) ) * mvPosition.xyz;
#endif`;
  C.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vKKFogRel;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  ${atmosphereGLSL('fogDensity')}
#endif`;
  // Sis, ton eşlemeden ÖNCE (doğrusal uzayda) karışır
  C.opaque_fragment = saved.opaque_fragment + /* glsl */ `
#ifdef USE_FOG
  #define KK_FOG_DONE
  { vec4 kkF = kkFog( cameraPosition, vKKFogRel );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, kkF.rgb, kkF.a ); }
#endif`;
  C.fog_fragment = /* glsl */ `
#if defined( USE_FOG ) && ! defined( KK_FOG_DONE )
  { vec4 kkF = kkFog( cameraPosition, vKKFogRel );
    #if defined( TONE_MAPPING )
      kkF.rgb = toneMapping( kkF.rgb );
    #endif
    gl_FragColor.rgb = mix( gl_FragColor.rgb, linearToOutputTexel( vec4( kkF.rgb, 1.0 ) ).rgb, kkF.a ); }
#endif`;
  scene.fog = new THREE.FogExp2(new THREE.Color(0.7, 0.5, 0.32), arenaRadius); // yoğunluk yuvası arena yarıçapını taşır
  return () => {
    Object.assign(C, saved);
    scene.fog = savedFog;
  };
}
