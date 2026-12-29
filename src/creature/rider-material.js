// Sürücünün malzemesi: üç kemikli yumuşak deri, dalıştan sonra akan kum örtüsü, sürücüye özgü renk payı.
import * as THREE from 'three';
import { SUN } from '../config.js';
import { shared } from './materials.js';

const f3 = (...v) => `vec3(${v.map((x) => x.toFixed(4)).join(', ')})`;
export const SUN_DIR = f3(Math.cos(SUN.azimuth) * Math.cos(SUN.elevation), Math.sin(SUN.elevation), Math.sin(SUN.azimuth) * Math.cos(SUN.elevation));

const PARS = /* glsl */ `
  attribute vec3 aSkin; attribute vec4 iInfo; uniform highp sampler2D uBones;
  varying vec4 vDust; varying vec2 vTone; // dünya konumu, kum örtüsü; renk payı
  mat4 kkM;
  mat4 kkBone(float b) {
    int c = int(b + 0.5) * 3, r = int(iInfo.x + 0.5);
    return transpose(mat4(texelFetch(uBones, ivec2(c, r), 0), texelFetch(uBones, ivec2(c + 1, r), 0), texelFetch(uBones, ivec2(c + 2, r), 0), vec4(0.0, 0.0, 0.0, 1.0)));
  }
  mat4 kkSkin() {
    float p = aSkin.x + 0.5;
    mat4 m = kkBone(mod(p, 32.0) - 0.5) * (1.0 - aSkin.y - aSkin.z);
    if (aSkin.y > 0.0) m += kkBone(mod(floor(p / 32.0), 32.0)) * aSkin.y;
    if (aSkin.z > 0.0) m += kkBone(floor(p / 1024.0)) * aSkin.z;
    return m;
  }`;

export function riderSkinMaterial(boneTexture, tex) {
  const patch = (s) => {
    s.uniforms.uBones = { value: boneTexture };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('void main() {', 'void main() {\nkkM = kkSkin();')
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mat3(kkM) * normal);')
      .replace('#include <begin_vertex>', 'vec3 transformed = (kkM * vec4(position, 1.0)).xyz; vDust = vec4(position, iInfo.y); vTone = iInfo.zw;');
  };
  const m = new THREE.MeshStandardMaterial({
    map: tex.mask, normalMap: tex.normal, roughnessMap: tex.orm, metalnessMap: tex.orm, aoMap: tex.orm,
    roughness: 1, metalness: 0.75, side: THREE.DoubleSide,
  });
  m.normalScale.set(1.25, 1.25);
  m.onBeforeCompile = (s) => {
    patch(s);
    s.uniforms.uSand = shared.uSand;
    s.uniforms.uTime = shared.uTime;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec4 vDust; varying vec2 vTone; uniform vec3 uSand; uniform float uTime;
        float rHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float rNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(rHash(i), rHash(i + vec2(1, 0)), f.x), mix(rHash(i + vec2(0, 1)), rHash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', /* glsl */ `
        vec3 kkAlbedo = texture2D(map, vMapUv).rgb; kkAlbedo *= kkAlbedo;
        // Renk payı yalnız kumaşa: doygun ve açık tonlar değişir, deri ve demir kalır
        float kkCloth = smoothstep(0.03, 0.12, max(kkAlbedo.r, kkAlbedo.b));
        kkAlbedo = mix(kkAlbedo, kkAlbedo * vec3(1.0 + 0.30 * vTone.x, 1.0, 1.0 - 0.45 * vTone.x) * (1.0 + vTone.y), kkCloth);
        kkAlbedo = mix(vec3(dot(kkAlbedo, vec3(0.3, 0.6, 0.1))), kkAlbedo, 0.86) * 0.88; // güneşte solmuş kumaş
        diffuseColor.rgb = kkAlbedo;`)
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        float kkUp = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
        { // yolculuğun ince tozu omuz ve kol üstlerinde birikir
          float n = rNoise(vDust.xz * 38.0 + vDust.y * 21.0);
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * 0.85, smoothstep(0.55, 1.0, kkUp + (n - 0.5) * 0.5) * 0.30);
        }
        if (vDust.w > 0.01) { // dalıştan sonra: kum önce her yeri kaplar, kıvrımlarda en uzun kalır
          float n = rNoise(vec2((vDust.x + vDust.z) * 26.0, vDust.y * 12.0 + uTime * 2.2)) * 0.6 + rNoise(vDust.xz * 60.0 + vDust.y * 40.0) * 0.4;
          float hold = 0.44 + 0.34 * kkUp + (n - 0.5) * 0.7;
          float edge = 1.18 - vDust.w * 1.42;
          float sand = smoothstep(edge, edge + 0.24, hold) * min(1.0, vDust.w * 4.0) * 0.94;
          diffuseColor.rgb = mix(diffuseColor.rgb, uSand * (0.82 + 0.3 * n), sand);
          roughnessFactor = mix(roughnessFactor, 0.97, sand);
          metalnessFactor *= 1.0 - sand;
        }`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        { // tozlu kumaşın tüyü ters ışıkta parlar: siluet kabuktan ayrılır
          vec3 V = normalize(vViewPosition);
          float back = pow(clamp(0.5 - 0.5 * dot(V, (viewMatrix * vec4(${SUN_DIR}, 0.0)).xyz), 0.0, 1.0), 2.0);
          // Gölgede kalan yüze kumdan ve gökten dönen ışık: koyu kabuk önünde de okunur, parlamaz
          totalEmissiveRadiance += diffuseColor.rgb * (0.27 + 0.12 * back) * (0.75 + 0.25 * kkUp);
          totalEmissiveRadiance += (diffuseColor.rgb * 0.7 + uSand * 0.3) * pow(1.0 - clamp(abs(dot(V, normal)), 0.0, 1.0), 2.6) * (0.12 + 1.1 * back);
        }`);
  };
  m.customProgramCacheKey = () => 'kk-rider-skin';
  const d = new THREE.MeshDepthMaterial();
  d.onBeforeCompile = patch;
  d.customProgramCacheKey = () => 'kk-rider-skin-depth';
  return { material: m, depth: d };
}

// Tek dosyadan iki geometri: yakın gövde ve uzak kopya (aBone parça numarasıdır)
export function splitRider(source, names) {
  const part = source.attributes.aBone, index = source.index;
  const make = (id) => {
    const map = new Map(), list = [];
    for (let i = 0; i < index.count; i++) {
      const v = index.getX(i);
      if (part.getX(v) !== id) continue;
      if (!map.has(v)) map.set(v, map.size);
      list.push(map.get(v));
    }
    const g = new THREE.InstancedBufferGeometry();
    for (const [from, to] of [['position', 'position'], ['normal', 'normal'], ['uv', 'uv'], ['_skn', 'aSkin']]) {
      const a = source.attributes[from], n = a.itemSize, out = new Float32Array(map.size * n);
      for (const [v, k] of map) for (let c = 0; c < n; c++) out[k * n + c] = a.getComponent(v, c);
      g.setAttribute(to, new THREE.BufferAttribute(out, n));
    }
    g.setIndex(map.size > 65535 ? new THREE.Uint32BufferAttribute(list, 1) : new THREE.Uint16BufferAttribute(list, 1));
    return g;
  };
  return [make(names.indexOf('body')), make(names.indexOf('lod'))];
}
