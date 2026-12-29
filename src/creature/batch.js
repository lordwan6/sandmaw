// Ortak örnek (instance) tamponları: bir Batch'teki bütün ağlar aynı matris ve öznitelikleri paylaşır.
import * as THREE from 'three';

export class Batch {
  constructor(scene, capacity, plates = false) {
    this.scene = scene;
    this.capacity = capacity;
    this.count = 0;
    this.meshes = [];
    const make = (n) => new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n).setUsage(THREE.DynamicDrawUsage);
    this.attrs = [make(16), make(4), make(4), make(4)];
    if (plates) this.attrs.push(make(3)); // iOpen: sol ve sağ öbeğin açısı, zangırdama
    this.ranges = this.attrs.map(() => ({ start: 0, count: 0 }));
    [this.m, this.bend, this.ground, this.misc, this.open] = this.attrs.map((a) => a.array);
  }

  add(source, { material, depth }, { cast = true, plain = false } = {}) {
    const g = new THREE.BufferGeometry();
    g.index = source.index;
    for (const k in source.attributes) g.setAttribute(k, source.attributes[k]);
    if (!plain) {
      g.setAttribute('iBend', this.attrs[1]);
      g.setAttribute('iGround', this.attrs[2]);
      g.setAttribute('iMisc', this.attrs[3]);
      if (this.open) g.setAttribute('iOpen', this.attrs[4]);
    }
    const mesh = new THREE.InstancedMesh(g, material, 1);
    mesh.instanceMatrix = this.attrs[0];
    if (depth) mesh.customDepthMaterial = depth;
    mesh.frustumCulled = false;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.count = 0;
    this.scene.add(mesh);
    this.meshes.push(mesh);
    return mesh;
  }

  // f: 9 sayı (ileri, yukarı, sağ); sx boyuna, sy enine ölçek. Döner: örnek sırası ya da -1
  push(px, py, pz, f, sx, sy) {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    const o = i * 16;
    const m = this.m;
    m[o] = f[0] * sx; m[o + 1] = f[1] * sx; m[o + 2] = f[2] * sx; m[o + 3] = 0;
    m[o + 4] = f[3] * sy; m[o + 5] = f[4] * sy; m[o + 6] = f[5] * sy; m[o + 7] = 0;
    m[o + 8] = f[6] * sy; m[o + 9] = f[7] * sy; m[o + 10] = f[8] * sy; m[o + 11] = 0;
    m[o + 12] = px; m[o + 13] = py; m[o + 14] = pz; m[o + 15] = 1;
    return i;
  }

  pushMatrix(matrix) {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    matrix.toArray(this.m, i * 16);
    return i;
  }

  set(i, k0, k1, k2, k3, g0, g1, g2, g3, m0, m1, m2, m3) {
    const o = i * 4;
    const b = this.bend, g = this.ground, m = this.misc;
    b[o] = k0; b[o + 1] = k1; b[o + 2] = k2; b[o + 3] = k3;
    g[o] = g0; g[o + 1] = g1; g[o + 2] = g2; g[o + 3] = g3;
    m[o] = m0; m[o + 1] = m1; m[o + 2] = m2; m[o + 3] = m3;
  }

  commit() {
    for (let i = 0; i < this.attrs.length; i++) {
      const a = this.attrs[i];
      const r = this.ranges[i];
      r.start = 0;
      r.count = this.count * a.itemSize;
      a.updateRanges.length = 0;
      a.updateRanges.push(r);
      if (this.count) a.needsUpdate = true;
    }
    for (const mesh of this.meshes) {
      mesh.count = this.count;
      mesh.visible = this.count > 0;
    }
  }

  dispose() {
    for (const mesh of this.meshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.customDepthMaterial?.dispose();
    }
  }
}
