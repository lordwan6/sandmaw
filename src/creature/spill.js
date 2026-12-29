// Kalkan plakanın kenarından dökülen kum: küçük bir nokta bulutu, bütün yaratıklar için tek çizim.
import * as THREE from 'three';
import { shared } from './materials.js';

export function createSpill({ scene, max = 700 }) {
  const pos = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const look = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage); // boy (m), saydamlık, tohum
  const vel = new Float32Array(max * 3), life = new Float32Array(max), age = new Float32Array(max).fill(9), size = new Float32Array(max);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', pos);
  g.setAttribute('aLook', look);
  const view = new THREE.Vector4();
  const material = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uSand: shared.uSand, uPx: { value: 500 } },
    vertexShader: /* glsl */ `
      attribute vec3 aLook; varying vec3 vLook; uniform float uPx;
      #include <fog_pars_vertex>
      void main() {
        vLook = aLook;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = min(200.0, aLook.x * projectionMatrix[1][1] * uPx / max(0.1, -mvPosition.z));
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vLook; uniform vec3 uSand;
      #include <common>
      #include <fog_pars_fragment>
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + vLook.z * 43.0) * 43758.5); }
      float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        // Düşen kum: dikey ince akıntılar
        float a = (1.0 - smoothstep(0.25, 1.0, length(q * vec2(1.6, 1.0)))) * smoothstep(0.30, 0.75, n(vec2(q.x * 9.0, q.y * 2.0)) * 0.6 + n(q * 11.0) * 0.4);
        gl_FragColor = vec4(uSand * (1.75 - 0.35 * q.y), a * vLook.y);
        if (gl_FragColor.a < 0.01) discard;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false, fog: true,
  });
  const mesh = new THREE.Points(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.onBeforeRender = (renderer) => { material.uniforms.uPx.value = renderer.getCurrentViewport(view).w * 0.5; };
  scene.add(mesh);
  let head = 0, seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  return {
    rnd,
    // Dünya noktası, gövdenin hızı (m/s) ve tane kümesinin boyu (m)
    emit(x, y, z, vx, vy, vz, s) {
      const i = head; head = (head + 1) % max;
      pos.setXYZ(i, x, y, z);
      const o = i * 3;
      vel[o] = vx + (rnd() - 0.5) * s * 2; vel[o + 1] = vy - rnd() * s; vel[o + 2] = vz + (rnd() - 0.5) * s * 2;
      age[i] = 0; life[i] = 0.9 + 0.9 * rnd(); size[i] = s * (0.6 + 0.9 * rnd());
      look.array[o + 2] = rnd();
    },
    update(dt) {
      const p = pos.array, l = look.array;
      let live = 0;
      for (let i = 0; i < max; i++) {
        const o = i * 3;
        if (age[i] >= life[i]) { l[o + 1] = 0; l[o] = 0; continue; }
        age[i] += dt; live++;
        const k = Math.min(1, age[i] / life[i]);
        const drag = Math.exp(-0.6 * dt);
        vel[o] *= drag; vel[o + 2] *= drag; vel[o + 1] = vel[o + 1] * drag - 9.8 * dt;
        p[o] += vel[o] * dt; p[o + 1] += vel[o + 1] * dt; p[o + 2] += vel[o + 2] * dt;
        l[o] = size[i] * (1 + 1.6 * k); l[o + 1] = 0.85 * Math.min(1, k * 12) * (1 - k) ** 1.3;
      }
      mesh.visible = live > 0;
      if (live) pos.needsUpdate = look.needsUpdate = true;
    },
    dispose() { scene.remove(mesh); g.dispose(); material.dispose(); },
  };
}
