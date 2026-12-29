// Kızıltuz yoğunluğu: benzetimin 4 m'lik ızgarasını GPU'ya taşır (yalnız değişen dikdörtgen),
// sonra yumuşatılmış ve zamanla izleyen bir kopya üretir; yenen şerit bir anda değil süzülerek kaybolur.
import * as THREE from 'three';
import { passMaterial } from './bake.js';
import { SALT } from '../config.js';

export function createSalt({ renderer, pass, high }) {
  const gl = renderer.getContext();
  const size = SALT.size;
  const out = high ? 1024 : 512;
  const make = () => {
    const t = new THREE.WebGLRenderTarget(out, out, {
      type: THREE.HalfFloatType,
      format: THREE.RedFormat,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      anisotropy: Math.min(high ? 4 : 1, renderer.capabilities.getMaxAnisotropy()),
    });
    t.texture.colorSpace = THREE.NoColorSpace;
    return t;
  };
  let read = make();
  let write = make();
  const uniforms = { uSalt: { value: read.texture } };

  let source = null;
  let data = null;
  let version = -1;
  let active = 0;
  let first = true;

  const mat = passMaterial(
    /* glsl */ `
precision highp float;
uniform sampler2D uSource;
uniform sampler2D uPrev;
uniform vec3 uStep; // artış, azalış, ızgara çözünürlüğü
out vec4 o;
// B-spline: hücre köşeleri görünmez
float grid(vec2 uv) {
  vec2 x = uv * uStep.z - 0.5;
  vec2 i = floor(x), f = x - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = 1.0 - g0;
  vec2 a = (i - 0.5 + w1 / g0) / uStep.z;
  vec2 b = (i + 1.5 + w3 / g1) / uStep.z;
  return g0.y * (g0.x * texture(uSource, a).r + g1.x * texture(uSource, vec2(b.x, a.y)).r)
       + g1.y * (g0.x * texture(uSource, vec2(a.x, b.y)).r + g1.x * texture(uSource, b).r);
}
void main() {
  vec2 uv = gl_FragCoord.xy / ${out}.0;
  float want = grid(uv);
  float now = texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0).r;
  o = vec4(now + (want - now) * (want > now ? uStep.x : uStep.y), 0.0, 0.0, 1.0);
}`,
    { uSource: { value: null }, uPrev: { value: null }, uStep: { value: new THREE.Vector3(1, 1, SALT.resolution) } },
  );
  const clear = passMaterial('precision highp float; out vec4 o; void main() { o = vec4(0.0); }');
  pass.run(clear, read);
  pass.run(clear, write);

  function adopt(salt) {
    source?.dispose();
    data = salt.data;
    const n = salt.resolution;
    source = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.UnsignedByteType);
    source.minFilter = source.magFilter = THREE.LinearFilter;
    source.unpackAlignment = 1;
    source.needsUpdate = true;
    renderer.initTexture(source);
    mat.uniforms.uSource.value = source;
    mat.uniforms.uStep.value.z = n;
    first = true;
  }

  function upload(x0, z0, x1, z1, n) {
    const handle = renderer.properties.get(source).__webglTexture;
    const state = renderer.state;
    state.bindTexture(gl.TEXTURE_2D, handle);
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    state.pixelStorei(gl.UNPACK_ROW_LENGTH, n);
    state.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0);
    state.pixelStorei(gl.UNPACK_SKIP_ROWS, z0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, z0, x1 - x0 + 1, z1 - z0 + 1, gl.RED, gl.UNSIGNED_BYTE, data);
    state.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    state.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    state.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    state.unbindTexture();
  }

  function update(dt, salt) {
    if (!salt) return;
    if (salt.data !== data) {
      adopt(salt);
      active = 4;
    } else if (salt.dirty || salt.version !== version) {
      const n = salt.resolution;
      const d = salt.dirty;
      // Dikdörtgen başka biri tarafından silinmişse güvenli yol: tümünü yükle
      if (d) {
        const x0 = Math.max(0, d.x0 | 0);
        const z0 = Math.max(0, d.z0 | 0);
        const x1 = Math.min(n - 1, d.x1 | 0);
        const z1 = Math.min(n - 1, d.z1 | 0);
        if (x1 >= x0 && z1 >= z0) upload(x0, z0, x1, z1, n);
      } else upload(0, 0, n - 1, n - 1, n);
      active = 4;
    }
    salt.dirty = null;
    version = salt.version;
    if (active <= 0) return;
    active -= dt;
    mat.uniforms.uPrev.value = read.texture;
    mat.uniforms.uStep.value.x = first ? 1 : 1 - Math.exp(-dt * 1.6);
    mat.uniforms.uStep.value.y = first ? 1 : 1 - Math.exp(-dt * 2.6);
    first = false;
    pass.run(mat, write);
    const t = read;
    read = write;
    write = t;
    uniforms.uSalt.value = read.texture;
  }

  return {
    update,
    uniforms,
    dispose() {
      source?.dispose();
      read.dispose();
      write.dispose();
      mat.dispose();
      clear.dispose();
    },
  };
}
