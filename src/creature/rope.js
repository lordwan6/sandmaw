// Halat boruları: her karede noktaların çevresine örülen tek tampon. Kalınlık baştan sona aynıdır.
// uv.x: halat boyunca uzaklık (yarıçap birimi), uv.y: çevre 0..1; burgu bunlardan gölgelendiricide çizilir.
import * as THREE from 'three';

export function createTubes(scene, material, capacity, rings, sides) {
  const cols = sides + 1, verts = rings * cols, faces = (rings - 1) * sides * 6;
  const attr = (n) => new THREE.BufferAttribute(new Float32Array(capacity * verts * n), n).setUsage(THREE.DynamicDrawUsage);
  const position = attr(3), normal = attr(3), uv = attr(2);
  const index = new Uint32Array(capacity * faces);
  for (let c = 0, q = 0; c < capacity; c++) {
    for (let i = 0; i < rings - 1; i++) {
      for (let j = 0; j < sides; j++) {
        const a = c * verts + i * cols + j, b = a + cols;
        index[q++] = a; index[q++] = a + 1; index[q++] = b;
        index[q++] = b; index[q++] = a + 1; index[q++] = b + 1;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('uv', uv);
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);
  const cos = Float32Array.from({ length: cols }, (_, j) => Math.cos((j % sides) / sides * Math.PI * 2));
  const sin = Float32Array.from({ length: cols }, (_, j) => Math.sin((j % sides) / sides * Math.PI * 2));

  return {
    count: 0,
    // pts: n nokta (n <= rings - 1); up: kesitin başlangıç yönü. İlk nokta avuçtadır: halatın ucu avucun arkasından biraz taşar
    push(pts, n, r, up) {
      if (this.count >= capacity) return;
      const P = position.array, N = normal.array, T = uv.array;
      let o = this.count++ * verts, ux = up[0], uy = up[1], uz = up[2], s = 0;
      for (let i = 0; i < rings; i++) {
        const k = Math.min(Math.max(0, i - 1), n - 1) * 3, a = Math.max(0, k - 3), b = Math.min((n - 1) * 3, k + 3);
        let dx = pts[b] - pts[a], dy = pts[b + 1] - pts[a + 1], dz = pts[b + 2] - pts[a + 2];
        const l = 1 / (Math.hypot(dx, dy, dz) || 1); dx *= l; dy *= l; dz *= l;
        // Kesit çerçevesi bir öncekinden taşınır: halat kendi çevresinde aniden dönmez
        const d = ux * dx + uy * dy + uz * dz;
        ux -= dx * d; uy -= dy * d; uz -= dz * d;
        const m = 1 / (Math.hypot(ux, uy, uz) || 1); ux *= m; uy *= m; uz *= m;
        const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
        const back = i ? 0 : 3 * r;
        const x = pts[k] - dx * back, y = pts[k + 1] - dy * back, z = pts[k + 2] - dz * back;
        if (i === 1) s = 3; else if (i > 1) s += Math.hypot(pts[k] - pts[k - 3], pts[k + 1] - pts[k - 2], pts[k + 2] - pts[k - 1]) / r;
        const w = i ? r : r * 0.55;
        for (let j = 0; j < cols; j++, o++) {
          const nx = ux * cos[j] + vx * sin[j], ny = uy * cos[j] + vy * sin[j], nz = uz * cos[j] + vz * sin[j];
          N[o * 3] = nx; N[o * 3 + 1] = ny; N[o * 3 + 2] = nz;
          P[o * 3] = x + nx * w; P[o * 3 + 1] = y + ny * w; P[o * 3 + 2] = z + nz * w;
          T[o * 2] = s; T[o * 2 + 1] = j / sides;
        }
      }
    },
    commit() {
      for (const a of [position, normal, uv]) {
        a.clearUpdateRanges(); a.addUpdateRange(0, this.count * verts * a.itemSize);
        if (this.count) a.needsUpdate = true;
      }
      geometry.setDrawRange(0, this.count * faces);
      mesh.visible = this.count > 0;
    },
    dispose() { scene.remove(mesh); geometry.dispose(); material.dispose(); },
  };
}
