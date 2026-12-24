// 렌더 파이프라인: HDR(반정밀 부동소수) MSAA 타깃 → 다중 스케일 블룸 → 노출·AgX 톤매핑·색보정·비네트·필름 그레인.
import * as THREE from '../vendor/three.module.min.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const DOWN = `
precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uKaris;
vec3 S(float x, float y){ return min(texture2D(tSrc, vUv + vec2(x, y) * uTexel).rgb, vec3(120.0)); }
float kw(vec3 c){ return 1.0 / (1.0 + max(c.r, max(c.g, c.b))); }
void main(){
  vec3 a = S(-2.,2.), b = S(0.,2.), c = S(2.,2.), d = S(-2.,0.), e = S(0.,0.), f = S(2.,0.), g = S(-2.,-2.), h = S(0.,-2.), i = S(2.,-2.);
  vec3 j = S(-1.,1.), k = S(1.,1.), l = S(-1.,-1.), m = S(1.,-1.);
  vec3 col;
  if (uKaris > 0.5) {
    vec3 g0 = (a+b+d+e)*0.25, g1 = (b+c+e+f)*0.25, g2 = (d+e+g+h)*0.25, g3 = (e+f+h+i)*0.25, g4 = (j+k+l+m)*0.25;
    float w0 = kw(g0)*0.125, w1 = kw(g1)*0.125, w2 = kw(g2)*0.125, w3 = kw(g3)*0.125, w4 = kw(g4)*0.5;
    col = (g0*w0 + g1*w1 + g2*w2 + g3*w3 + g4*w4) / (w0 + w1 + w2 + w3 + w4);
  } else {
    col = e*0.125 + (a+c+g+i)*0.03125 + (b+d+f+h)*0.0625 + (j+k+l+m)*0.125;
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

const UP = `
precision highp float; varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain;
vec3 S(float x, float y){ return texture2D(tSrc, vUv + vec2(x, y) * uTexel).rgb; }
void main(){
  vec3 c = S(-1.,1.) + 2.0*S(0.,1.) + S(1.,1.) + 2.0*S(-1.,0.) + 4.0*S(0.,0.) + 2.0*S(1.,0.) + S(-1.,-1.) + 2.0*S(0.,-1.) + S(1.,-1.);
  gl_FragColor = vec4(c / 16.0 * uGain, 1.0);
}`;

const COMPOSITE = `
precision highp float; varying vec2 vUv;
uniform sampler2D tScene, tBloom;
uniform float uBloom, uBloomN, uExposure, uVig, uGrain, uTime, uCA, uBlur, uSat, uContrast, uFade, uSharp;
uniform vec2 uTexel;
uniform vec3 uLift;
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
// AgX (three.js/Filament 구현)
vec3 agxContrast(vec3 x){ vec3 x2 = x*x, x4 = x2*x2; return 15.5*x4*x2 - 40.14*x4*x + 31.96*x4 - 6.868*x2*x + 0.4298*x2 + 0.1191*x - 0.00232; }
vec3 AgX(vec3 color){
  const mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
  const mat3 fromRec2020 = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  color = inset * (toRec2020 * color);
  color = clamp((log2(max(color, 1e-10)) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0);
  color = outset * agxContrast(color);
  color = pow(max(vec3(0.0), color), vec3(2.2));
  return clamp(fromRec2020 * color, 0.0, 1.0);
}
vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main(){
  vec2 c = vUv - 0.5; float r2 = dot(c, c);
  vec3 col = vec3(0.0);
  if (uBlur > 0.002) {
    float j = h12(gl_FragCoord.xy + fract(uTime) * 37.0);
    float w = smoothstep(0.015, 0.30, r2);
    for (int i = 0; i < 8; i++) col += texture2D(tScene, 0.5 + c * (1.0 - uBlur * w * (float(i) + j) / 8.0)).rgb;
    col /= 8.0;
  } else {
    float ca = uCA * r2;
    col.r = texture2D(tScene, 0.5 + c * (1.0 + ca)).r;
    col.g = texture2D(tScene, vUv).g;
    col.b = texture2D(tScene, 0.5 + c * (1.0 - ca)).b;
    // 낮은 내부 해상도를 늘려 그릴 때 흐려지는 만큼 윤곽을 되살린다 (밝은 광원 주변은 번지지 않게 제한)
    if (uSharp > 0.001) {
      vec3 n = texture2D(tScene, vUv + vec2(uTexel.x, 0.0)).rgb + texture2D(tScene, vUv - vec2(uTexel.x, 0.0)).rgb
             + texture2D(tScene, vUv + vec2(0.0, uTexel.y)).rgb + texture2D(tScene, vUv - vec2(0.0, uTexel.y)).rgb;
      col = max(col + clamp(col - n * 0.25, -0.5 * col, 0.5 * col) * uSharp, 0.0);
    }
  }
  col = mix(col, texture2D(tBloom, vUv).rgb * uBloomN, uBloom);
  col *= uExposure * (1.0 - uVig * smoothstep(0.05, 0.55, r2));
  col = AgX(col);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col = toSRGB(clamp(col, 0.0, 1.0));
  col = clamp((col - 0.5) * uContrast + 0.5 + uLift, 0.0, 1.0);
  col += (h12(gl_FragCoord.xy * 0.71 + fract(uTime) * 91.7) - 0.5) * uGrain * (1.0 - 0.6 * l);
  gl_FragColor = vec4(col * uFade, 1.0);
}`;

export class Post {
  constructor(renderer) {
    this.r = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.tri = new THREE.Mesh(g); this.tri.frustumCulled = false; this.scene.add(this.tri);
    const mk = (fs, uniforms, extra = {}) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, ...extra });
    this.mDown = mk(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uKaris: { value: 0 } });
    this.mUp = mk(UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } }, { blending: THREE.AdditiveBlending, transparent: true });
    this.mComp = mk(COMPOSITE, {
      tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 0.06 }, uBloomN: { value: 1 / 6 }, uExposure: { value: 1 }, uVig: { value: 0.32 },
      uGrain: { value: 0.035 }, uTime: { value: 0 }, uCA: { value: 0.006 }, uBlur: { value: 0 }, uSat: { value: 1.2 },
      uContrast: { value: 1.08 }, uFade: { value: 1 }, uLift: { value: new THREE.Vector3(0, 0, 0) }, uSharp: { value: 0.12 }, uTexel: { value: new THREE.Vector2(1 / 1024, 1 / 768) },
    });
    this.levels = 6; this.samples = 4; this.w = 0; this.h = 0;
    this.main = null; this.mips = [];
  }

  get uniforms() { return this.mComp.uniforms; }

  setSize(w, h, samples = this.samples) {
    w = Math.max(64, Math.round(w)); h = Math.max(64, Math.round(h));
    if (w === this.w && h === this.h && samples === this.samples && this.main) return;
    this.w = w; this.h = h; this.samples = samples; this.mComp.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.main?.dispose(); this.mips.forEach(m => m.dispose()); this.mips = [];
    this.main = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples, depthBuffer: true });
    this.main.texture.minFilter = this.main.texture.magFilter = THREE.LinearFilter;
    let mw = w, mh = h;
    for (let i = 0; i < this.levels; i++) {
      mw = Math.max(2, mw >> 1); mh = Math.max(2, mh >> 1);
      const rt = new THREE.WebGLRenderTarget(mw, mh, { type: THREE.HalfFloatType, depthBuffer: false });
      rt.texture.minFilter = rt.texture.magFilter = THREE.LinearFilter;
      this.mips.push(rt);
    }
  }

  _pass(mat, target) { this.tri.material = mat; this.r.setRenderTarget(target); this.r.render(this.scene, this.cam); }

  render(scene, camera, time) {
    const r = this.r;
    r.setRenderTarget(this.main); r.clear(); r.render(scene, camera);
    // 블룸: 축소 체인 → 확대하며 누적
    let src = this.main;
    for (let i = 0; i < this.mips.length; i++) {
      const u = this.mDown.uniforms;
      u.tSrc.value = src.texture; u.uTexel.value.set(1 / src.width, 1 / src.height); u.uKaris.value = i === 0 ? 1 : 0;
      this._pass(this.mDown, this.mips[i]); src = this.mips[i];
    }
    r.autoClear = false;
    for (let i = this.mips.length - 1; i > 0; i--) {
      const u = this.mUp.uniforms;
      u.tSrc.value = this.mips[i].texture; u.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      this._pass(this.mUp, this.mips[i - 1]);
    }
    r.autoClear = true;
    const c = this.mComp.uniforms;
    c.tScene.value = this.main.texture; c.tBloom.value = this.mips[0].texture; c.uTime.value = time;
    this._pass(this.mComp, null);
  }
}
