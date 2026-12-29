// GLB dosyalarını yükler ve oyunun kullandığı geometri / doku / nokta tablolarına ayırır.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { markPlates, flapGeometry, ShellMap } from './plates.js';

const cache = new Map();
const base = import.meta.env?.BASE_URL ?? '/';

function loadGLB(name) {
  if (!cache.has(name)) cache.set(name, new GLTFLoader().loadAsync(`${base}models/${name}`));
  return cache.get(name);
}

const tag = (g, name, v) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1));
const copies = (g, n, name) => mergeGeometries(Array.from({ length: n }, (_, i) => tag(g.clone(), name, i)));

export const VARIANTS = 3; // birbirinden farklı gövde halkası sayısı

function raw(t, repeat = false) {
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}
// Kabukta map = maske (R vurgu, G karın, B ışıma), orm = AO / pürüz / ton.
// Sürücüde map = albedo (karekök kodlu), orm = AO / pürüz / metal.
const textureSet = (m) => ({ mask: raw(m.map), orm: raw(m.roughnessMap), normal: raw(m.normalMap) });

export async function loadCreatureModels() {
  const [creature, riderFile] = await Promise.all([loadGLB('creature.glb'), loadGLB('rider.glb')]);
  const nodes = {};
  creature.scene.traverse((o) => { nodes[o.name] = o; });
  const geo = (n) => nodes[n].geometry;
  const at = (n) => nodes[n].position.clone();

  // Sol paletten sağ paleti aynala; aSide kökün hangi yanda olduğunu söyler
  const left = geo('paddle').clone();
  const right = left.clone();
  const p = right.attributes.position;
  const nrm = right.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    p.setZ(i, -p.getZ(i));
    nrm.setZ(i, -nrm.getZ(i));
  }
  const ix = right.index;
  for (let i = 0; i < ix.count; i += 3) {
    const a = ix.getX(i);
    ix.setX(i, ix.getX(i + 1));
    ix.setX(i + 1, a);
  }
  const side = (g, s) => g.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(s), 1));
  side(left, -1);
  side(right, 1);

  // Sürücü: eklem hiyerarşisi tek geometriye, köşe başına kemik numarasıyla
  const bones = [];
  const parts = [];
  let cloth = null;
  riderFile.scene.updateMatrixWorld(true);
  riderFile.scene.traverse((o) => {
    // Eyer ve koşum halatı v0.4'te kalktı
    if (!o.name.startsWith('r_') || !o.isMesh || /saddle|ip[LR]$/.test(o.name)) return;
    cloth = o.material;
    const g = o.geometry.clone();
    g.setAttribute('aBone', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(bones.length), 1));
    bones.push(o.name.slice(2));
    parts.push(g);
  });

  const segments = Array.from({ length: VARIANTS }, (_, i) => geo(`segment${i}`));
  const edges = segments.map((g) => markPlates(g)); // çeşit -> [sol, sağ] kenar noktası
  return {
    segments, edges, flap: flapGeometry(),
    maps: segments.map((g) => new ShellMap(g)),
    segmentLods: Array.from({ length: VARIANTS }, (_, i) => geo(`segment${i}_lod`)),
    head: geo('head'), iris: copies(geo('perde'), 7, 'aBlade'),
    grind: mergeGeometries([0, 1, 2, 3].map((i) => tag(geo(`halka${i}`).clone(), 'aRing', i))),
    tail: geo('tail'),
    paddle: mergeGeometries([left, right]),
    rider: mergeGeometries(parts), bones,
    pivot: at('mentese'), mouth: at('agiz').y,
    textures: {
      segment: textureSet(nodes.segment0.material),
      head: textureSet(nodes.head.material),
      fins: textureSet(nodes.paddle.material),
      rider: textureSet(cloth),
      detail: raw(nodes.ayrinti.material.map, true),
      human: raw(nodes.insan.material.map, true),
    },
  };
}
