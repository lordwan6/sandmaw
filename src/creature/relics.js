// Sürücünün çevresindeki insan ölçeği: küçük pullar, taşlar, eski sürücülerden kalma kırık çapalar ve
// lifleri açılmış halatlar. Yerler metre cinsindendir; yaratık büyüyünce bunlar büyümez.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { SKINS } from '../config.js';
import { hookGeometry } from './forge.js';
import { metalMaterial, relicMaterial, shared } from './materials.js';
import { FOOT } from './rider.js';

const rng = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

// Kalkan biçimli pul: arkası gömülü, başa bakan dudağı kalkık. Boy 1 birim, ileri +x
function scuteGeometry() {
  const g = new THREE.SphereGeometry(1, 15, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 + 0.10 * Math.sin(a * 3 + 1) + 0.07 * Math.sin(a * 7) + 0.05 * Math.sin(a * 11 + 2);
    x *= 0.62 * k; z *= 0.46 * k;
    y = Math.pow(y, 0.55) * 0.12 + 0.05 * Math.exp(-((z / 0.10) ** 2)) * y + x * 0.10;
    p.setXYZ(i, x, y - 0.03, z);
  }
  g.deleteAttribute('uv');
  const m = mergeVertices(g, 1e-3);
  m.computeVertexNormals();
  return m;
}
function stoneGeometry() {
  let g = new THREE.IcosahedronGeometry(1, 1);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + 0.20 * Math.sin(x * 4.1 + y * 2.3) + 0.15 * Math.sin(z * 5.3 + x * 3.1);
    p.setXYZ(i, x * k, y * k * 0.68 + 0.25, z * k * 0.82);
  }
  g = g.toNonIndexed();
  g.computeVertexNormals();
  return g;
}
// Kabuğa yatmış halat parçası; bir ucunda lifler açılmış
function ropeGeometry(seed) {
  const r = rng(seed), pts = [];
  let x = 0, z = 0, a = r() * 6;
  for (let i = 0; i < 9; i++) { pts.push(new THREE.Vector3(x, 0.02 + 0.03 * r(), z)); a += (r() - 0.5) * 1.5; x += Math.cos(a) * 0.26; z += Math.sin(a) * 0.26; }
  const parts = [new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.034, 6)];
  const end = pts[8], dir = new THREE.Vector3().subVectors(pts[8], pts[7]).normalize();
  for (let i = 0; i < 6; i++) {
    const s = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar((r() - 0.5) * 0.7);
    const c = [end.clone().addScaledVector(dir, -0.05), end.clone().addScaledVector(dir, 0.10).addScaledVector(s, 0.12), end.clone().addScaledVector(dir, 0.22 + 0.2 * r()).addScaledVector(s, 0.5).setY(0.01 + 0.05 * r())];
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(c), 6, 0.009, 4));
  }
  // Halatın burgusu
  const g = mergeGeometries(parts);
  const uv = g.attributes.uv, p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) { const k = 0.007 * Math.sin(uv.getY(i) * Math.PI * 6 + uv.getX(i) * 150); p.setXYZ(i, p.getX(i) + n.getX(i) * k, p.getY(i) + n.getY(i) * k, p.getZ(i) + n.getZ(i) * k); }
  g.deleteAttribute('uv');
  return g;
}

export function createRelics({ scene, maps }) {
  const kinds = {};
  const add = (name, geometry, material, n) => {
    const mesh = new THREE.InstancedMesh(geometry, material, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.instanceColor.array.fill(1);
    mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.count = 0; mesh.visible = false;
    scene.add(mesh);
    kinds[name] = mesh;
  };
  const body = relicMaterial();
  add('scute', scuteGeometry(), body, 130);
  add('stone', stoneGeometry(), body, 130);
  add('ropeA', ropeGeometry(5), body, 4);
  add('ropeB', ropeGeometry(23), body, 4);
  add('hook', hookGeometry(), metalMaterial().material, 9);

  // Yerleşim: d ileri, w yan (m, sürücünün ayak noktasına göre), yaw, boy, eğim, gömülme
  const items = [];
  const r = rng(90210);
  const put = (kind, d, w, yaw, s, o = {}) => items.push({ kind, d, w, yaw, s, pitch: 0, roll: 0, up: 0, tint: r(), p: [0, 0, 0], n: [0, 1, 0], ring: -1, show: 0, ...o });
  // Botların sıkıştığı çatlak: burunların üstüne binen iki pul, topukların ardında iki küçük pul
  FOOT.forEach(([x, z], i) => {
    put('scute', x + 0.56, z * 1.25, i ? 0.22 : -0.18, 0.78, { pitch: -0.10, up: 0.055, hold: true });
    put('scute', x - 0.36, z * 1.2, i ? 2.9 : 3.4, 0.46, { up: 0.02, hold: true });
  });
  for (let i = 0; i < 26; i++) { // pul öbekleri: sırta dizili, arkaya doğru üst üste biner
    const d = -11 + 25 * r(), w = (r() - 0.5) * 13;
    if (Math.hypot(d, w) < 1.5) continue;
    const n = 2 + Math.floor(r() * 4), s = 0.45 + 0.9 * r() ** 2;
    for (let k = 0; k < n; k++) put('scute', d - k * s * 0.62, w + (r() - 0.5) * s * 0.7, (r() - 0.5) * 0.5, s * (0.75 + 0.45 * r()), { pitch: -0.04 - 0.07 * r(), up: 0.01 });
  }
  for (let i = 0; i < 118; i++) {
    const near = r() < 0.35;
    const d = near ? (r() - 0.5) * 7 : -11 + 25 * r(), w = near ? (r() - 0.5) * 6 : (r() - 0.5) * 14;
    if (Math.hypot(d, w) < 0.55) continue;
    put('stone', d, w, r() * 6.3, 0.035 + 0.17 * r() ** 4, { roll: (r() - 0.5) * 0.8, up: -0.01 });
  }
  // Eski sürücülerden kalanlar: yarısı gömülü kırık çapalar, halat artıkları
  [[2.7, -1.9, 0.5], [-1.8, 2.3, 2.4], [5.2, 2.8, -0.6], [-4.4, -2.7, 1.3], [8.5, -4.2, 0.2], [-6.6, 1.6, 3.0], [10.5, 3.6, 1.9]].forEach(([d, w, yaw], i) => {
    const s = 1.5 + 0.9 * r();
    put('hook', d, w, yaw, s, { pitch: 0.5 + 0.5 * r(), roll: (r() - 0.5) * 1.2, up: 0.02 * s });
    if (i < 6) put(i & 1 ? 'ropeB' : 'ropeA', d + 0.1, w, yaw + 1 + r() * 2, 1.0 + 0.5 * r(), { up: 0.0 });
  });

  const m4 = new THREE.Matrix4(), rot = new THREE.Matrix4(), e = new THREE.Euler();
  const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  const color = new THREE.Color(), shell = new THREE.Color(), trim = new THREE.Color();
  const L = [0, 0, 0], M = [0, 0, 0], W = new Float32Array(3), W1 = new Float32Array(3), W2 = new Float32Array(3);
  let lastR = 0, lastKey = '';
  const counts = {};

  // Yer değişimi yalnız yaratık büyüyünce yeniden hesaplanır
  function layout(r0, footArc, variant) {
    for (const it of items) {
      const arc = footArc - it.d / r0;
      const i = Math.floor((arc + 0.44) / 0.8), x = i * 0.8 - arc, z = it.w / r0;
      it.ring = i; it.show = 0;
      if (i < 1) continue;
      const map = maps[variant(i)];
      const edge = it.hold ? 1 : Math.min((map.front - x) * r0 / 0.5, (x + 0.27) * r0 / 0.4, (0.55 - Math.abs(z)) * r0 / 0.8);
      if (edge <= 0) continue;
      it.show = Math.min(1, edge);
      const k = Math.max(0.05, it.s * 0.35) / r0;
      map.point(L, x, z); it.p[0] = L[0]; it.p[1] = L[1]; it.p[2] = L[2];
      map.point(L, x + k, z); map.point(M, x - k, z);
      const sx = (L[1] - M[1]) / (2 * k);
      map.point(L, x, z + k); map.point(M, x, z - k);
      const sz = (L[1] - M[1]) / (2 * k), l = 1 / Math.hypot(sx, 1, sz);
      it.n[0] = -sx * l; it.n[1] = l; it.n[2] = -sz * l;
    }
  }

  return {
    hide() { for (const k in kinds) { kinds[k].count = 0; kinds[k].visible = false; } },
    // ringTo(i) halkayı seçer (görünmüyorsa false), toWorld yerel noktayı dünyaya taşır
    draw({ radius, footArc, variant, ringTo, toWorld, skin, id, coat }) {
      const key = id + ':' + skin;
      if (Math.abs(radius - lastR) > 0.004 * radius || key !== lastKey) {
        layout(radius, footArc, variant);
        if (key !== lastKey) { shell.set(SKINS[skin].shell); trim.set(SKINS[skin].trim); }
        lastR = radius; lastKey = key;
      }
      for (const k in kinds) counts[k] = 0;
      let ring = -1, ok = false;
      for (const it of items) {
        if (!it.show) continue;
        if (it.ring !== ring) { ring = it.ring; ok = ringTo(ring); }
        if (!ok) continue;
        const mesh = kinds[it.kind], c = counts[it.kind];
        if (c >= mesh.instanceMatrix.count) continue;
        const [x, y, z] = it.p, [nx, ny, nz] = it.n, q = 0.5 / radius;
        toWorld(W, radius, x, y, z);
        toWorld(W1, radius, x + nx * q, y + ny * q, z + nz * q);
        toWorld(W2, radius, x + q, y - nx / ny * q, z);
        Y.set(W1[0] - W[0], W1[1] - W[1], W1[2] - W[2]).normalize();
        X.set(W2[0] - W[0], W2[1] - W[1], W2[2] - W[2]); X.addScaledVector(Y, -X.dot(Y)).normalize();
        Z.crossVectors(X, Y);
        m4.makeBasis(X, Y, Z);
        rot.makeRotationFromEuler(e.set(it.roll, it.yaw, it.pitch, 'YZX'));
        m4.multiply(rot);
        const s = it.s * it.show;
        X.setScalar(s); m4.scale(X);
        m4.setPosition(W[0] + Y.x * it.up, W[1] + Y.y * it.up, W[2] + Y.z * it.up);
        mesh.setMatrixAt(c, m4);
        if (it.kind === 'scute') color.copy(shell).lerp(trim, 0.10 + 0.40 * it.tint).multiplyScalar(0.9 + 0.7 * it.tint);
        else if (it.kind === 'stone') color.copy(shared.uSand.value).lerp(trim, 0.35 + 0.4 * it.tint).multiplyScalar(0.55 + 0.7 * it.tint);
        else if (it.kind === 'hook') color.setScalar(0.8);
        else color.setRGB(0.30, 0.21, 0.12);
        color.lerp(shared.uSand.value, Math.min(1, coat[it.ring] * 1.4) * 0.92); // dalıştan sonra bunlar da kumludur
        mesh.setColorAt(c, color);
        counts[it.kind] = c + 1;
      }
      for (const k in kinds) {
        const mesh = kinds[k];
        mesh.count = counts[k]; mesh.visible = counts[k] > 0;
        mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
      }
    },
    dispose() { for (const k in kinds) { scene.remove(kinds[k]); kinds[k].geometry.dispose(); kinds[k].material.dispose(); kinds[k].dispose(); } },
  };
}
