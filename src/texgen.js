// 절차적 텍스처: 외부 이미지 없이 GPU에서 한 번 구워 낸다.
// 각 레시피는 높이 H(uv), 색 A(uv,h), 거칠기 R(uv,h) 를 정의하고,
// 베이커가 (1) sRGB 알베도 + 알파=높이, (2) 노멀 + 알파=거칠기 두 장을 만든다. 모두 타일링된다.
import * as THREE from '../vendor/three.module.min.js';

export const NOISE_GLSL = `
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 h22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  vec2 i1 = mod(i + 1.0, per); i = mod(i, per);
  return mix(mix(h12(i), h12(vec2(i1.x, i.y)), f.x), mix(h12(vec2(i.x, i1.y)), h12(i1), f.x), f.y);
}
float fbm(vec2 p, vec2 per){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++){ s += a * vnoise(p, per); p *= 2.0; per *= 2.0; a *= 0.5; }
  return s / 0.96875;
}
// F1, F2, 셀 난수
vec3 worley(vec2 p, vec2 per){
  vec2 i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec2 g = vec2(float(x), float(y)); vec2 c = mod(i + g, per); vec2 o = h22(c);
    float d = length(g + o - f);
    if (d < d1){ d2 = d1; d1 = d; id = h12(c + 7.3); } else if (d < d2) d2 = d;
  }
  return vec3(d1, d2, id);
}
`;

const RECIPES = {
  // 아스팔트 (2m 타일): 골재 알갱이 + 바인더 + 실금
  asphalt: `
float crackF(vec2 uv){
  vec2 q = uv * 5.0 + (vec2(fbm(uv * 9.0, vec2(9.0)), fbm(uv * 9.0 + 4.1, vec2(9.0))) - 0.5) * 0.7;
  vec3 c = worley(q, vec2(5.0));
  return smoothstep(0.03, 0.0, c.y - c.x) * smoothstep(0.50, 0.66, fbm(uv * 3.0 + 5.2, vec2(3.0)));
}
float H(vec2 uv){
  vec3 w = worley(uv * 170.0, vec2(170.0));
  vec3 w2 = worley(uv * 64.0 + 3.7, vec2(64.0));
  float st = smoothstep(0.55, 0.12, w.x) * (0.45 + 0.55 * w.z);
  float st2 = smoothstep(0.5, 0.15, w2.x) * step(0.84, w2.z);
  float h = 0.30 + 0.42 * max(st, st2 * 1.15) + (fbm(uv * 12.0, vec2(12.0)) - 0.5) * 0.22;
  return clamp(h - crackF(uv) * 0.5, 0.0, 1.0);
}
vec3 A(vec2 uv, float h){
  vec3 w = worley(uv * 170.0, vec2(170.0));
  vec3 w2 = worley(uv * 64.0 + 3.7, vec2(64.0));
  vec3 stone = mix(vec3(0.098, 0.097, 0.095), vec3(0.205, 0.20, 0.19), w.z * w.z);
  stone = mix(stone, vec3(0.16, 0.125, 0.095), step(0.9, w.z) * 0.6);
  float sm = max(smoothstep(0.5, 0.18, w.x), smoothstep(0.5, 0.15, w2.x) * step(0.84, w2.z));
  vec3 c = mix(vec3(0.060, 0.060, 0.063), stone, sm * 0.8);
  c *= 0.80 + 0.40 * fbm(uv * 6.0 + 1.3, vec2(6.0));
  c *= 0.80 + 0.36 * h;
  return c * (1.0 - 0.75 * crackF(uv));
}
float R(vec2 uv, float h){ return 0.93 - 0.22 * smoothstep(0.5, 0.8, h); }
`,
  // 보도블록 (2m 타일, 20x10cm 벽돌 엇갈림)
  paver: `
vec4 brick(vec2 uv){
  vec2 p = uv * vec2(10.0, 20.0); float row = floor(p.y);
  p.x += 0.5 * mod(row, 2.0);
  vec2 id = mod(vec2(floor(p.x), row), vec2(10.0, 20.0)); vec2 f = fract(p);
  vec2 e = min(f, 1.0 - f) * vec2(0.2, 0.1);
  return vec4(min(e.x, e.y), h12(id + 3.1), h12(id + 9.7), 0.0);
}
float H(vec2 uv){
  vec4 b = brick(uv);
  float top = smoothstep(0.002, 0.009, b.x);
  return clamp(0.15 + top * (0.62 + 0.12 * b.y) + (fbm(uv * 90.0, vec2(90.0)) - 0.5) * 0.16, 0.0, 1.0);
}
vec3 A(vec2 uv, float h){
  vec4 b = brick(uv);
  vec3 c = mix(vec3(0.27, 0.265, 0.255), vec3(0.40, 0.385, 0.36), b.y);
  c = mix(c, vec3(0.36, 0.27, 0.21), step(0.82, b.z) * 0.55);
  c *= 0.82 + 0.36 * fbm(uv * 40.0, vec2(40.0));
  c *= 0.9 + 0.2 * fbm(uv * 4.0 + 2.0, vec2(4.0));
  return mix(vec3(0.075, 0.068, 0.058), c, smoothstep(0.0015, 0.007, b.x));
}
float R(vec2 uv, float h){ return 0.86; }
`,
  // 콘크리트 (2m 타일)
  concrete: `
float H(vec2 uv){
  float h = 0.55 + (fbm(uv * 8.0, vec2(8.0)) - 0.5) * 0.25 + (fbm(uv * 60.0, vec2(60.0)) - 0.5) * 0.2;
  vec3 w = worley(uv * 46.0, vec2(46.0));
  h -= smoothstep(0.16, 0.0, w.x) * step(0.78, w.z) * 0.45;
  return clamp(h, 0.0, 1.0);
}
vec3 A(vec2 uv, float h){
  float m = fbm(uv * 3.0 + 7.0, vec2(3.0)), n = fbm(uv * 24.0, vec2(24.0));
  vec3 c = mix(vec3(0.36, 0.355, 0.34), vec3(0.50, 0.49, 0.47), m);
  c *= 0.86 + 0.28 * n;
  return c * (0.7 + 0.42 * h);
}
float R(vec2 uv, float h){ return 0.9; }
`,
  // 잔디 바닥 (4m 타일): 가까이서는 풀잎 인스턴스가 덮고, 멀리서는 이 텍스처가 잔디로 보인다
  grass: `
// 여러 방향으로 누운 풀잎 결. k 는 정수 전단이라 타일 경계가 이어진다.
float strk(vec2 uv, float k, vec2 f, float s){ return vnoise(vec2(uv.x + k * uv.y, uv.y) * f + s, f); }
float H(vec2 uv){
  float a = strk(uv, 0.0, vec2(470.0, 84.0), 0.0), b = strk(uv, 1.0, vec2(430.0, 76.0), 3.1), c = strk(uv, -1.0, vec2(450.0, 80.0), 7.7);
  float d = strk(uv.yx, 0.0, vec2(460.0, 88.0), 11.3), e = strk(uv.yx, 1.0, vec2(420.0, 78.0), 17.9), g = strk(uv.yx, -1.0, vec2(440.0, 82.0), 23.3);
  float m = max(max(max(a, b), max(c, d)), max(e, g));
  return clamp(smoothstep(0.52, 0.98, m) * (0.75 + 0.25 * vnoise(uv * 160.0 + 5.0, vec2(160.0))), 0.0, 1.0);
}
vec3 A(vec2 uv, float h){
  float m = fbm(uv * 7.0, vec2(7.0)), n = fbm(uv * 48.0 + 3.0, vec2(48.0));
  vec3 c = mix(vec3(0.026, 0.050, 0.011), vec3(0.098, 0.158, 0.036), h);
  c = mix(c, vec3(0.15, 0.20, 0.05), smoothstep(0.55, 0.85, n) * 0.5 * h);
  c = mix(c, vec3(0.19, 0.165, 0.07), smoothstep(0.62, 0.8, m) * 0.26 * h);
  return c * (0.84 + 0.32 * m);
}
float R(vec2 uv, float h){ return 0.9; }
`,
  // 흙·자갈 (2m 타일)
  dirt: `
float H(vec2 uv){
  vec3 w = worley(uv * 38.0, vec2(38.0));
  float st = smoothstep(0.45, 0.1, w.x) * step(0.55, w.z);
  return clamp(0.35 + st * 0.45 + (fbm(uv * 20.0, vec2(20.0)) - 0.5) * 0.4, 0.0, 1.0);
}
vec3 A(vec2 uv, float h){
  vec3 w = worley(uv * 38.0, vec2(38.0));
  float st = smoothstep(0.45, 0.1, w.x) * step(0.55, w.z);
  vec3 c = mix(vec3(0.19, 0.15, 0.105), vec3(0.27, 0.225, 0.165), fbm(uv * 5.0, vec2(5.0)));
  c = mix(c, mix(vec3(0.25), vec3(0.40, 0.39, 0.37), w.z), st * 0.8);
  return c * (0.72 + 0.4 * h);
}
float R(vec2 uv, float h){ return 0.95; }
`,
  // 호안 석축 (4m 타일): 맞물린 돌 + 틈
  rock: `
float H(vec2 uv){
  vec2 q = uv * 11.0 + (vec2(fbm(uv * 14.0, vec2(14.0)), fbm(uv * 14.0 + 3.3, vec2(14.0))) - 0.5) * 0.35;
  vec3 w = worley(q, vec2(11.0));
  float gap = smoothstep(0.0, 0.16, w.y - w.x);
  return clamp(gap * (0.55 + 0.3 * w.z) + (fbm(uv * 60.0, vec2(60.0)) - 0.5) * 0.25 * gap, 0.0, 1.0);
}
vec3 A(vec2 uv, float h){
  vec2 q = uv * 11.0 + (vec2(fbm(uv * 14.0, vec2(14.0)), fbm(uv * 14.0 + 3.3, vec2(14.0))) - 0.5) * 0.35;
  vec3 w = worley(q, vec2(11.0));
  float gap = smoothstep(0.0, 0.14, w.y - w.x);
  vec3 c = mix(vec3(0.22, 0.215, 0.205), vec3(0.40, 0.385, 0.36), w.z);
  c = mix(c, vec3(0.33, 0.28, 0.22), step(0.8, fract(w.z * 7.3)) * 0.5);
  c *= 0.75 + 0.5 * fbm(uv * 30.0, vec2(30.0));
  vec3 moss = vec3(0.07, 0.10, 0.035);
  return mix(mix(vec3(0.04, 0.042, 0.035), moss, 0.5), c, gap);
}
float R(vec2 uv, float h){ return 0.88; }
`,
  // 나무껍질 (1m 타일): 세로 골
  bark: `
float H(vec2 uv){
  vec2 p = vec2(uv.x * 22.0, uv.y * 3.0) + vec2(fbm(uv * vec2(6.0, 4.0), vec2(6.0, 4.0)) * 1.5, 0.0);
  float f = fbm(p, vec2(22.0, 3.0));
  float r = 1.0 - abs(2.0 * f - 1.0);
  return clamp(pow(r, 1.6) * 0.85 + 0.15 * fbm(uv * 50.0, vec2(50.0)), 0.0, 1.0);
}
vec3 A(vec2 uv, float h){
  vec3 c = mix(vec3(0.030, 0.024, 0.019), vec3(0.20, 0.165, 0.13), smoothstep(0.1, 0.8, h));
  c = mix(c, vec3(0.27, 0.26, 0.23), smoothstep(0.75, 1.0, h) * 0.5);
  c = mix(c, vec3(0.11, 0.13, 0.06), smoothstep(0.6, 0.8, fbm(uv * 4.0 + 8.0, vec2(4.0))) * 0.35);
  return c;
}
float R(vec2 uv, float h){ return 0.92; }
`,
  // 물결 노멀 (타일): 정수 파수 사인파 합 + 잔물결
  water: `
float H(vec2 uv){
  float h = 0.0; float TAU = 6.28318530718;
  h += 0.22 * sin(TAU * dot(uv, vec2(3.0, 1.0)) + 0.3);
  h += 0.18 * sin(TAU * dot(uv, vec2(-2.0, 4.0)) + 1.9);
  h += 0.13 * sin(TAU * dot(uv, vec2(5.0, -3.0)) + 4.1);
  h += 0.10 * sin(TAU * dot(uv, vec2(7.0, 2.0)) + 2.6);
  h += 0.07 * sin(TAU * dot(uv, vec2(-6.0, -5.0)) + 5.3);
  h += 0.06 * sin(TAU * dot(uv, vec2(1.0, 9.0)) + 0.9);
  h += 0.045 * sin(TAU * dot(uv, vec2(11.0, -7.0)) + 3.3);
  h += 0.04 * sin(TAU * dot(uv, vec2(-13.0, 4.0)) + 1.1);
  h += (fbm(uv * 16.0, vec2(16.0)) - 0.5) * 0.30 + (fbm(uv * 40.0 + 2.0, vec2(40.0)) - 0.5) * 0.10;
  return h * 0.5 + 0.5;
}
vec3 A(vec2 uv, float h){ return vec3(h); }
float R(vec2 uv, float h){ return 0.1; }
`,
};

// size: 텍스처 해상도, bump: 노멀 세기, tile: 한 타일의 실제 크기(m) — 재질에서 UV 배율 계산에 사용
const SPECS = {
  asphalt: { size: 1024, bump: 3.6, tile: 2 },
  paver: { size: 1024, bump: 4.0, tile: 2 },
  concrete: { size: 512, bump: 2.5, tile: 2 },
  grass: { size: 1024, bump: 2.0, tile: 4 },
  dirt: { size: 512, bump: 3.5, tile: 2 },
  rock: { size: 1024, bump: 10.0, tile: 4 },
  bark: { size: 512, bump: 5.0, tile: 1 },
  water: { size: 512, bump: 8.0, tile: 1, normalOnly: true },
};

export class Baker {
  constructor(renderer) {
    this.r = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.scene.add(this.quad);
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }

  _material(body) {
    return new THREE.ShaderMaterial({
      uniforms: { uMode: { value: 0 }, uTexel: { value: 1 / 1024 }, uBump: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `precision highp float; varying vec2 vUv; uniform int uMode; uniform float uTexel, uBump;
${NOISE_GLSL}
${body}
vec3 toSRGB(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main(){
  float h = H(vUv);
  if (uMode == 0) gl_FragColor = vec4(toSRGB(A(vUv, h)), h);
  else {
    float e = uTexel;
    float hx = H(vUv + vec2(e, 0.0)) - H(vUv - vec2(e, 0.0)), hy = H(vUv + vec2(0.0, e)) - H(vUv - vec2(0.0, e));
    vec3 n = normalize(vec3(-hx * uBump, -hy * uBump, 2.0 * e * 100.0));
    gl_FragColor = vec4(n * 0.5 + 0.5, R(vUv, h));
  }
}`,
      depthTest: false, depthWrite: false,
    });
  }

  _run(mat, size, mode, srgb) {
    const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    mat.uniforms.uMode.value = mode;
    this.quad.material = mat;
    const prev = this.r.getRenderTarget();
    this.r.setRenderTarget(rt); this.r.render(this.scene, this.cam);
    const buf = new Uint8Array(size * size * 4);
    this.r.readRenderTargetPixels(rt, 0, 0, size, size, buf);
    this.r.setRenderTarget(prev); rt.dispose();
    const t = new THREE.DataTexture(buf, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.anisotropy = this.aniso; t.needsUpdate = true;
    return t;
  }

  /** @returns {{map: THREE.Texture, normal: THREE.Texture, tile: number}} */
  bake(name) {
    const spec = SPECS[name];
    const mat = this._material(RECIPES[name]);
    mat.uniforms.uTexel.value = 1 / spec.size; mat.uniforms.uBump.value = spec.bump;
    const out = { tile: spec.tile };
    if (!spec.normalOnly) out.map = this._run(mat, spec.size, 0, true);
    out.normal = this._run(mat, spec.size, 1, false);
    mat.dispose();
    return out;
  }
}
export const TEXTURE_NAMES = Object.keys(SPECS);

// 런타임 셰이더용 난수 텍스처 (texel 보간으로 값 노이즈를 1회 샘플에 얻는다)
export function makeNoiseTexture(seed = 7) {
  const n = 256, d = new Uint8Array(n * n * 4);
  let a = seed >>> 0;
  for (let i = 0; i < d.length; i++) { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; d[i] = a >>> 24; }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}

// 2D 캔버스 텍스처 공용.
// fill 을 주면 투명 픽셀의 RGB를 그 색으로 채운다 (알파 경계의 검은 테두리 방지).
// 캔버스는 내부적으로 알파를 곱해 저장해 투명 픽셀의 색을 잃으므로, 이 경우 픽셀 배열로 직접 올린다.
export function canvasTexture(canvas, { srgb = true, fill = null, aniso = 4, mip = true } = {}) {
  let t;
  if (fill) {
    const w = canvas.width, h = canvas.height;
    const src = canvas.getContext('2d').getImageData(0, 0, w, h).data, dst = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      let i = y * w * 4, o = (h - 1 - y) * w * 4; // 세로 뒤집기 (텍스처 좌표 기준)
      for (let x = 0; x < w; x++, i += 4, o += 4) {
        const a = src[i + 3] / 255;
        dst[o] = src[i] * a + fill[0] * (1 - a); dst[o + 1] = src[i + 1] * a + fill[1] * (1 - a);
        dst[o + 2] = src[i + 2] * a + fill[2] * (1 - a); dst[o + 3] = src[i + 3];
      }
    }
    t = new THREE.DataTexture(dst, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = THREE.LinearFilter;
  } else {
    t = new THREE.CanvasTexture(canvas);
  }
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso; t.generateMipmaps = mip;
  t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
