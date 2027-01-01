// Dünya modülü: gökyüzü, sis, ışık, kum, iz/deformasyon, toz ve fırtına duvarı.
import * as THREE from 'three';
import {
  arenaUniform, installFog, sunDirection, SUN_COLOR, SUN_INTENSITY, SKY_FILL, GROUND_FILL, FILL_INTENSITY,
} from './atmosphere.js';
import { createPass, bakeTextures, bakeTerrain } from './bake.js';
import { createBurrow } from './burrow.js';
import { createSalt } from './salt.js';
import { createTrails } from './trails.js';
import { createTerrain, CASTER_LAYER } from './terrain.js';
import { createSky, createStormWall, createShafts } from './sky.js';
import { createDust } from './dust.js';
import { createShock, createSkirt } from './shock.js';
import { createTitans } from './titans.js';
import { createMarkers } from './markers.js';
import { len2 } from './num.js';

export function createWorld({ renderer, scene, heightfield, arenaRadius, quality = 'high' }) {
  const high = quality !== 'low';
  const uninstallFog = installFog(scene, arenaRadius);
  const pass = createPass(renderer);
  const tex = bakeTextures(renderer, pass, { high });
  const land = bakeTerrain(renderer, pass, heightfield, { high });
  const burrow = createBurrow(heightfield);
  const salt = createSalt({ renderer, pass, high });
  const trails = createTrails({ renderer, pass, noise: tex.noise, burrow, high });
  const shock = createShock();
  const terrain = createTerrain({ scene, heightfield, tex, land, trails, salt, shock, arenaRadius, high });
  const titans = createTitans({ scene, tex, arenaRadius });
  const sky = createSky({ scene, tex, flash: titans.flash, arenaRadius });
  const shafts = high ? createShafts({ scene, tex }) : null;
  const wall = createStormWall({ scene, heightfield, land, tex, flash: titans.flash, arenaRadius, high });
  const dust = createDust({ scene, heightfield, land, tex, burrow, shock, arenaRadius, high });
  const markers = createMarkers({ scene, heightfield, land, tex, shock, dust, arenaRadius, high });
  const skirt = createSkirt({ scene, heightfield, land, tex, shock, arenaRadius, high });

  // --- Işık ---
  const L = sunDirection.clone();
  const sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY);
  sun.name = 'gunes';
  sun.castShadow = true;
  // Kapsam kamera uzaklığıyla büyür: yakında keskin, uzak bakışta bütün gövdeyi kaplar
  const HALF_W = 150; // güneşe dik genişlik
  const HALF_H = 88; // alçak güneşte yerde ~±235 m eder
  const DIST = 900;
  const mapW = high ? 2048 : 1024;
  const mapH = high ? 1536 : 768;
  sun.shadow.mapSize.set(mapW, mapH);
  const sc = sun.shadow.camera;
  sc.near = 1;
  sc.far = 1700;
  sc.layers.set(0);
  sc.layers.enable(CASTER_LAYER);
  sun.shadow.radius = 1.6;
  scene.add(sun, sun.target);
  let span = 0;
  let level = 0;
  function setSpan(k) {
    if (k === span) return;
    span = k;
    sc.left = -HALF_W * k;
    sc.right = HALF_W * k;
    sc.bottom = -HALF_H * k;
    sc.top = HALF_H * k;
    sc.updateProjectionMatrix();
    sun.shadow.bias = -0.0003 * Math.sqrt(k);
    sun.shadow.normalBias = 0.16 * k;
  }
  setSpan(1);

  const hemi = new THREE.HemisphereLight(SKY_FILL, GROUND_FILL, FILL_INTENSITY);
  hemi.name = 'gok-dolgu';
  scene.add(hemi);

  // Işık uzayı tabanı: gölge haritası tam doku pikseli adımlarla kayar, kenarlar titremez
  const bx = new THREE.Vector3(0, 1, 0).cross(L).normalize();
  const by = L.clone().cross(bx).normalize();
  const p = new THREE.Vector3();
  const fwd = new THREE.Vector3();

  function aimSun(focus, camera) {
    const away = len2(camera.position.x - focus.x, camera.position.z - focus.z);
    // Kademeler arasında gidip gelmesin diye eşikler paylıdır
    const want = Math.log2(Math.max(1, away / 75));
    if (want > level + 0.15 || want < level - 0.65) level = Math.min(3, Math.ceil(want * 2) / 2);
    setSpan(2 ** (level * 0.75));
    // Harita, bakılan yöne doğru biraz kaydırılır
    camera.getWorldDirection(fwd);
    const l = len2(fwd.x, fwd.z) || 1;
    const k = Math.min(1, l * 1.6) * 76 * Math.max(0, 1 - level);
    const cx = focus.x + (fwd.x / l) * k;
    const cz = focus.z + (fwd.z / l) * k;
    const texW = (HALF_W * span * 2) / mapW;
    const texH = (HALF_H * span * 2) / mapH;
    p.set(cx, heightfield.heightAt(focus.x, focus.z), cz);
    const a = Math.round(p.dot(bx) / texW) * texW;
    const b = Math.round(p.dot(by) / texH) * texH;
    const c = Math.round(p.dot(L));
    sun.target.position.set(0, 0, 0).addScaledVector(bx, a).addScaledVector(by, b).addScaledVector(L, c);
    sun.position.copy(sun.target.position).addScaledVector(L, DIST);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    // Gölge için arazi ağı: genişlik güneşe dik, uzunluk güneş yönünde (güneş tarafı daha uzun)
    const m = terrain.caster.matrixWorld;
    const hx = L.x / len2(L.x, L.z);
    const hz = L.z / len2(L.x, L.z);
    terrain.casterDrop.value = 1.3 + 2.2 * (span - 1);
    const len = 640 * span;
    const wide = 300 * span;
    const ox = cx + hx * 110;
    const oz = cz + hz * 110;
    // yerel x -> güneş yönü, yerel z -> yatay dik
    m.set(hx * len, 0, -hz * wide, ox, 0, 1, 0, 0, hz * len, 0, hx * wide, oz, 0, 0, 0, 1);
    terrain.caster.matrix.copy(m);
  }

  // Fırtına duvarı ve sis kuşağı bu yarıçapa oturur
  function setArena(radius) {
    arenaUniform.value = radius;
    scene.fog.density = radius;
  }

  const noCreatures = [];
  let clock = 0;
  function update(dt, { camera, focus, creatures = noCreatures, time, salt: grid = null }) {
    clock += dt;
    const t = time ?? clock;
    burrow.update(dt, creatures); // iz ve toz bu kesişimleri okur
    shock.update(dt, camera);
    skirt.update(t);
    markers.update(dt, t, camera, creatures);
    if (grid) salt.update(dt, grid);
    trails.update(dt, focus.x, focus.z, creatures);
    // Ayrıntı merkezi odakla kamera arasında: yakın plan da ince ağdan pay alır
    const dx = camera.position.x - focus.x;
    const dz = camera.position.z - focus.z;
    const pull = Math.min(0.5, 30 / Math.max(1, len2(dx, dz)));
    terrain.update(focus.x + dx * pull, focus.z + dz * pull, t);
    titans.update(dt, t, camera);
    hemi.intensity = FILL_INTENSITY * (1 + 0.45 * titans.level);
    terrain.material.uniforms.uFlashV.value = titans.level;
    sky.update(t);
    wall.update(t);
    shafts?.update(t, camera);
    dust.update(dt, { camera, focus, creatures });
    aimSun(focus, camera);
  }

  return {
    sun,
    sunDirection: L,
    update,
    setArena,
    get lightning() { return titans.level; }, // 0..1 anlık şimşek ışığı (ses için)
    burst: dust.burst,
    shock: shock.add, // (x, y, z, kuvvet 0..1, yarıçap): kumda ilerleyen halka dalga
    dispose() {
      skirt.dispose();
      markers.dispose();
      dust.dispose();
      wall.dispose();
      shafts?.dispose();
      titans.dispose();
      sky.dispose();
      terrain.dispose();
      trails.dispose();
      salt.dispose();
      land.dispose();
      tex.dispose();
      pass.dispose();
      scene.remove(sun, sun.target, hemi);
      sun.shadow.dispose();
      sun.dispose();
      hemi.dispose();
      uninstallFog();
    },
    // geliştirme için
    debug: { terrain, trails, dust, land, tex, burrow, salt, shock, titans, markers, heightAt: heightfield.heightAt },
  };
}
