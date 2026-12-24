// 시간대에 따른 하늘·태양·안개·환경광.
// 하늘은 셰이더로 그리고(구름·별·달 포함), 같은 식을 작은 큐브맵에 렌더해 PMREM 환경광으로 쓴다.
import * as THREE from '../vendor/three.module.min.js';
import { U } from './materials.js';
import { clamp, sstep } from './world.js';

const D2R = Math.PI / 180;
const HEADING = 258; // 진행 방향(-Z)의 나침반 방위. 여름 일몰(약 296°)이 진행 방향 오른쪽 강 위로 떨어진다.

export const TIME_PRESETS = [
  { id: 'day', label: '낮', hour: 15.0 },
  { id: 'golden', label: '골든아워', hour: 18.9 },
  { id: 'sunset', label: '노을', hour: 19.62 },
  { id: 'night', label: '밤', hour: 21.5 },
];

// [시각, 태양 고도°, 방위°]
const SUN_TABLE = [[13, 66, 200], [15, 50, 246], [17, 30, 268], [18.5, 13.5, 283], [19.2, 6, 290], [19.75, 0.3, 296], [20.2, -5, 301], [21, -13, 309], [22.5, -22, 325]];

// 태양 고도별 색 (선형 RGB). sun 은 세기를 곱한 값.
const K = [
  { e: -20, sun: [0, 0, 0], zen: [.008, .013, .030], hor: [.050, .042, .044], hs: [.015, .009, .005], fd: .00020, exp: 1.5 },
  { e: -7, sun: [0, 0, 0], zen: [.030, .055, .15], hor: [.17, .14, .19], hs: [.45, .17, .07], fd: .00022, exp: 2.3 },
  { e: -1.5, sun: [.25, .07, .02], zen: [.08, .135, .33], hor: [.44, .33, .33], hs: [1.35, .50, .15], fd: .00024, exp: 1.9 },
  { e: 2, sun: [1.5, .60, .20], zen: [.105, .185, .43], hor: [.54, .44, .40], hs: [1.55, .66, .22], fd: .00025, exp: 1.55 },
  { e: 8, sun: [3.2, 1.95, 1.02], zen: [.125, .235, .55], hor: [.62, .56, .52], hs: [1.15, .70, .36], fd: .00024, exp: 1.25 },
  { e: 18, sun: [4.4, 3.35, 2.3], zen: [.13, .275, .66], hor: [.62, .66, .72], hs: [.60, .48, .34], fd: .00021, exp: 1.02 },
  { e: 35, sun: [5.2, 4.7, 3.85], zen: [.12, .30, .74], hor: [.58, .70, .86], hs: [.26, .25, .22], fd: .00018, exp: .88 },
  { e: 60, sun: [5.6, 5.4, 4.9], zen: [.11, .29, .78], hor: [.56, .70, .90], hs: [.16, .16, .16], fd: .00017, exp: .82 },
];

function sampleKeys(e) {
  let i = 0; while (i < K.length - 2 && e > K[i + 1].e) i++;
  const a = K[i], b = K[i + 1], t = clamp((e - a.e) / (b.e - a.e), 0, 1), o = {};
  for (const k in a) o[k] = Array.isArray(a[k]) ? a[k].map((v, j) => v + (b[k][j] - v) * t) : a[k] + (b[k] - a[k]) * t;
  return o;
}
function sunAt(hour) {
  const T = SUN_TABLE; let i = 0; while (i < T.length - 2 && hour > T[i + 1][0]) i++;
  const t = clamp((hour - T[i][0]) / (T[i + 1][0] - T[i][0]), 0, 1);
  return { elev: T[i][1] + (T[i + 1][1] - T[i][1]) * t, az: T[i][2] + (T[i + 1][2] - T[i][2]) * t };
}
function dirFrom(az, el, out) {
  const r = (az - HEADING) * D2R, e = el * D2R, c = Math.cos(e);
  return out.set(Math.sin(r) * c, Math.sin(e), -Math.cos(r) * c);
}

const SKY_FRAG = `
precision highp float;
varying vec3 vDir;
uniform vec3 uSunDir, uSunCol, uZenith, uHorizon, uHorizonSun, uFogBase, uFogSun, uMoonDir, uGround;
uniform vec2 uSunXZ;
uniform float uTime, uCloud, uStars, uDisc, uMoon;
uniform sampler2D tNoise;

float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return textureLod(tNoise, (i + f + 0.5) / 256.0, 0.0).r; }
const mat2 M2 = mat2(1.6, 1.2, -1.2, 1.6);
float fbm5(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a * n2(p); p = M2 * p + 7.1; a *= 0.5; } return s; }
float fbm3(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++){ s += a * n2(p); p = M2 * p + 3.7; a *= 0.5; } return s; }

vec3 fogTint(vec3 rd){
  vec2 hd = normalize(rd.xz + vec2(1e-5)); float s = max(dot(hd, uSunXZ), 0.0);
  return uFogBase + uFogSun * (0.22 * s + 0.78 * pow(s, 6.0));
}
vec3 skyBase(vec3 rd){
  float y = max(rd.y, 0.0);
  float sd = max(dot(rd, uSunDir), 0.0);
  float az = max(dot(normalize(rd.xz + vec2(1e-5)), uSunXZ), 0.0);
  vec3 c = mix(uHorizon, uZenith, 1.0 - exp(-y * 3.4));
  c += uHorizonSun * (0.25 * az + 0.75 * pow(az, 5.0)) * exp(-y * 6.5);
  c += uSunCol * (0.035 * pow(sd, 8.0) + 0.10 * pow(sd, 48.0) + 0.42 * pow(sd, 500.0) + 2.4 * pow(sd, 6000.0)) * uDisc;
  return mix(c, fogTint(rd), exp(-y * 22.0));
}
void main(){
  vec3 rd = normalize(vDir);
  vec3 col;
  if (rd.y < 0.0) {
    col = mix(fogTint(rd), uGround, smoothstep(0.0, -0.35, rd.y));
  } else {
    col = skyBase(rd);
#ifndef ENV
    float sd = max(dot(rd, uSunDir), 0.0);
    float hf = smoothstep(0.012, 0.15, rd.y);
    // 고층 새털구름
    vec2 pc = rd.xz / (rd.y + 0.22) * 2.2 + vec2(uTime * 0.0035, uTime * 0.001);
    float ci = fbm3(pc * vec2(0.55, 2.4) + fbm3(pc * 0.7) * 1.4);
    ci = smoothstep(0.50, 0.88, ci) * 0.6 * uCloud;
    // 중층 구름
    vec2 p = rd.xz / (rd.y + 0.14) * 1.25 + vec2(uTime * 0.008, uTime * 0.003);
    float d = fbm5(p);
    float cov = mix(0.74, 0.36, uCloud);
    float m = smoothstep(cov, cov + 0.22, d);
    float d2 = fbm5(p + uSunXZ * 0.22);
    float lit = clamp(0.55 + (d - d2) * 3.2, 0.0, 1.0);
    vec3 amb = uZenith * 0.75 + uHorizon * 0.55;
    vec3 sunC = uSunCol * (0.16 + 0.5 * pow(sd, 5.0)) * uDisc;
    vec3 cc = mix(amb * 0.55, amb + sunC, lit);
    cc += uSunCol * uDisc * 0.4 * pow(sd, 10.0) * (1.0 - m);
    cc = mix(cc, fogTint(rd), exp(-rd.y * 7.0));
    // 별
    if (uStars > 0.01) {
      vec3 sp = rd * 180.0, ip = floor(sp), fp = fract(sp) - 0.5;
      float h = fract(sin(dot(ip, vec3(127.1, 311.7, 74.7))) * 43758.5453);
      float st = step(0.9965, h) * smoothstep(0.30, 0.0, length(fp));
      col += vec3(0.8, 0.86, 1.0) * st * uStars * (h - 0.9965) * 700.0 * smoothstep(0.05, 0.4, rd.y);
    }
    // 달
    float mm = dot(rd, uMoonDir);
    col += vec3(0.92, 0.94, 1.0) * uMoon * (smoothstep(0.99986, 0.99992, mm) * 5.0 + pow(max(mm, 0.0), 260.0) * 0.22);
    // 태양 원반
    float mu = dot(rd, uSunDir);
    col += uSunCol * uDisc * 70.0 * smoothstep(0.99993, 0.99998, mu);
    col = mix(col, amb + sunC * 1.2, ci * hf * (1.0 - m));
    col = mix(col, cc, m * hf * 0.94);
#endif
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export class Environment {
  constructor(renderer, scene, noiseTex) {
    this.renderer = renderer; this.scene = scene;
    this.hour = 18.9; this.timeSpeed = 0; this.exposure = 1; this.elev = 9; this.night = 0;
    this.sunDir = new THREE.Vector3(); this.moonDir = new THREE.Vector3(-0.506, 0.616, -0.604).normalize();
    this.lightDir = new THREE.Vector3(); this.lightColor = new THREE.Color(); this.lightIntensity = 1;
    this._lastEnvElev = 999;

    this.uniforms = {
      uSunDir: U.uSunDir, uSunCol: U.uSunCol, uSunXZ: U.uSunXZ, uFogBase: U.uFogBase, uFogSun: U.uFogSun, uTime: U.uTime,
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uHorizonSun: { value: new THREE.Color() },
      uMoonDir: { value: this.moonDir }, uGround: { value: new THREE.Color() },
      uCloud: { value: 0.5 }, uStars: { value: 0 }, uDisc: { value: 1 }, uMoon: { value: 0 }, tNoise: { value: noiseTex },
    };
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
      uniforms: this.uniforms, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }',
    }));
    this.dome.frustumCulled = false; this.dome.renderOrder = 900; this.dome.layers.enable(1);
    scene.add(this.dome);

    // 환경광용 큐브맵
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
      uniforms: this.uniforms, fragmentShader: SKY_FRAG, side: THREE.BackSide, defines: { ENV: '' },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    })));
    this.cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
    this.cubeCam = new THREE.CubeCamera(0.1, 50, this.cubeRT);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.apply(true);
  }

  setHour(h) { this.hour = h; }

  // 현재 시각의 색·조명 값을 유니폼에 반영
  apply(force = false) {
    const { elev, az } = sunAt(this.hour);
    this.elev = elev;
    const k = sampleKeys(elev), u = this.uniforms;
    dirFrom(az, elev, this.sunDir);
    U.uSunDir.value.copy(this.sunDir);
    U.uSunXZ.value.set(this.sunDir.x, this.sunDir.z).normalize();
    U.uSunCol.value.setRGB(k.sun[0], k.sun[1], k.sun[2]);
    u.uZenith.value.setRGB(...k.zen); u.uHorizon.value.setRGB(...k.hor); u.uHorizonSun.value.setRGB(...k.hs);
    U.uFogBase.value.setRGB(k.hor[0] * 0.92, k.hor[1] * 0.92, k.hor[2] * 0.92);
    U.uFogSun.value.setRGB(k.hs[0] * 0.75, k.hs[1] * 0.75, k.hs[2] * 0.75);
    U.uFogP.value.x = k.fd;
    this.night = sstep(4, -5, elev);
    U.uNight.value = this.night;
    U.uLampOn.value = sstep(2.5, -3, elev);
    u.uStars.value = sstep(-4, -12, elev);
    u.uDisc.value = sstep(-1.2, 0.4, elev);
    const moonK = sstep(-5, -11, elev);
    u.uMoon.value = moonK;

    // 주광: 해가 지면 달빛으로 전환. 그림자가 지나치게 길어지지 않도록 광원 고도는 3° 이상으로 제한.
    const sunI = Math.max(k.sun[0], k.sun[1], k.sun[2]);
    if (moonK > 0.001) {
      this.lightDir.copy(this.moonDir);
      this.lightColor.setRGB(0.55, 0.68, 1.0); this.lightIntensity = 0.22 * moonK;
    } else {
      dirFrom(az, Math.max(elev, 3), this.lightDir);
      if (sunI > 1e-4) this.lightColor.setRGB(k.sun[0] / sunI, k.sun[1] / sunI, k.sun[2] / sunI);
      this.lightIntensity = sunI * sstep(-4, -1, elev);
    }
    const sy = Math.max(this.sunDir.y, 0) / Math.PI;
    u.uGround.value.setRGB(
      0.09 * (k.sun[0] * sy + (k.zen[0] + k.hor[0]) * 0.5),
      0.10 * (k.sun[1] * sy + (k.zen[1] + k.hor[1]) * 0.5),
      0.07 * (k.sun[2] * sy + (k.zen[2] + k.hor[2]) * 0.5));
    this.exposure = k.exp;

    if (force || Math.abs(elev - this._lastEnvElev) > 0.12) {
      this._lastEnvElev = elev;
      this.cubeCam.update(this.renderer, this.envScene);
      this.envRT = this.pmrem.fromCubemap(this.cubeRT.texture, this.envRT);
      this.scene.environment = this.envRT.texture;
    }
  }

  update(dt, csm) {
    if (this.timeSpeed !== 0) {
      this.hour += this.timeSpeed * dt;
      if (this.hour > 22.4) this.hour = 13.2;
    }
    this.apply();
    if (csm) {
      csm.lightDirection.copy(this.lightDir).negate();
      for (const l of csm.lights) { l.color.copy(this.lightColor); l.intensity = this.lightIntensity; }
    }
  }
}
