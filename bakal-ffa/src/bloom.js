import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/* ---------------------------------------------------------------------------
   Compact bloom for integrated GPUs.

   The stock UnrealBloomPass runs 5 blur mips (10 blur passes) plus a bright
   pass, a composite and an additive blend at half resolution — 13 passes in
   total, ~8 ms per frame on an Intel UHD iGPU. This version produces the same
   HDR glow with just three tiny quarter-resolution passes (bright/downsample,
   horizontal blur, vertical blur) and lets the grade shader add the result
   while it is already writing the final image. No composite, no blend step.
   --------------------------------------------------------------------------- */

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Bright pass + box downsample in one go, rendered at quarter resolution.
const BRIGHT_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec2 uOffset;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;

  vec3 bright(vec2 uv) {
    vec3 c = texture2D(tDiffuse, uv).rgb;
    float l = max(c.r, max(c.g, c.b));
    float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 0.0001);
    float contrib = max(soft, l - uThreshold) / max(l, 0.0001);
    return c * contrib;
  }

  void main() {
    vec3 c = bright(vUv + vec2(-uOffset.x, -uOffset.y));
    c += bright(vUv + vec2(uOffset.x, -uOffset.y));
    c += bright(vUv + vec2(-uOffset.x, uOffset.y));
    c += bright(vUv + vec2(uOffset.x, uOffset.y));
    gl_FragColor = vec4(c * 0.25, 1.0);
  }
`;

// Separable 9-tap gaussian folded into 5 bilinear fetches.
const BLUR_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec2 uDirection;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb * 0.2042;
    c += (texture2D(tDiffuse, vUv + uDirection * 1.407).rgb + texture2D(tDiffuse, vUv - uDirection * 1.407).rgb) * 0.3040;
    c += (texture2D(tDiffuse, vUv + uDirection * 3.294).rgb + texture2D(tDiffuse, vUv - uDirection * 3.294).rgb) * 0.0939;
    gl_FragColor = vec4(c, 1.0);
  }
`;

function makeTarget(type) {
  const rt = new THREE.WebGLRenderTarget(1, 1, {
    type,
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  rt.texture.generateMipmaps = false;
  return rt;
}

export class CompactBloomPass extends Pass {
  constructor({ strength = 0.86, threshold = 0.82, knee = 0.14, spread = 1.7, downscale = 4, type = THREE.HalfFloatType } = {}) {
    super();
    this.needsSwap = false;
    this.strength = strength;
    this.threshold = threshold;
    this.knee = knee;
    this.spread = spread;
    this.downscale = downscale; // glow buffer is width / downscale

    this.mip0 = makeTarget(type);
    this.tmp0 = makeTarget(type);

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uOffset: { value: new THREE.Vector2() },
        uThreshold: { value: threshold },
        uKnee: { value: knee },
      },
      vertexShader: VERTEX,
      fragmentShader: BRIGHT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uDirection: { value: new THREE.Vector2() },
      },
      vertexShader: VERTEX,
      fragmentShader: BLUR_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });

    this._quad = new FullScreenQuad(this.brightMat);
    this._size = new THREE.Vector2(1, 1);
    this._srcSize = new THREE.Vector2(1, 1);
  }

  setSize(width, height) {
    const w = Math.max(1, Math.round(width / this.downscale));
    const h = Math.max(1, Math.round(height / this.downscale));
    this._size.set(w, h);
    this._srcSize.set(width, height);
    this.mip0.setSize(w, h);
    this.tmp0.setSize(w, h);
  }

  render(renderer, writeBuffer, readBuffer /* , deltaTime, maskActive */) {
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    const quad = this._quad;
    const w = this._size.x;
    const h = this._size.y;

    // 1. Soft bright pass with a 4x4 box downsample, quarter resolution.
    quad.material = this.brightMat;
    this.brightMat.uniforms.tDiffuse.value = readBuffer.texture;
    const a = (this.downscale - 1) * 0.5;
    this.brightMat.uniforms.uOffset.value.set(a / Math.max(1, readBuffer.width), a / Math.max(1, readBuffer.height));
    this.brightMat.uniforms.uThreshold.value = this.threshold;
    this.brightMat.uniforms.uKnee.value = this.knee;
    renderer.setRenderTarget(this.mip0);
    quad.render(renderer);

    // 2-3. Separable blur: horizontal into tmp, vertical back into mip0.
    quad.material = this.blurMat;
    const spread = this.spread;
    this.blurMat.uniforms.tDiffuse.value = this.mip0.texture;
    this.blurMat.uniforms.uDirection.value.set(spread / w, 0);
    renderer.setRenderTarget(this.tmp0);
    quad.render(renderer);
    this.blurMat.uniforms.tDiffuse.value = this.tmp0.texture;
    this.blurMat.uniforms.uDirection.value.set(0, spread / h);
    renderer.setRenderTarget(this.mip0);
    quad.render(renderer);

    renderer.setRenderTarget(null);
    renderer.autoClear = oldAutoClear;
  }

  dispose() {
    this.mip0.dispose();
    this.tmp0.dispose();
    this.brightMat.dispose();
    this.blurMat.dispose();
    this._quad.dispose();
  }
}
