// 광점: 가로등·차량 불빛·항공장애등처럼 "멀리서 점으로 보이는 빛"을 가산 혼합 점으로 그린다.
// 고정 광점과, 직선(또는 자전거도로와 나란한 곡선)을 따라 흐르는 광점(원경 차량)을 한 버퍼에 담는다.
import * as THREE from '../vendor/three.module.min.js';
import { U } from './materials.js';
import { GLSL_PX } from './world.js';

const VERT = `
attribute vec3 aCol; attribute vec4 aP; attribute vec4 aDir; attribute vec2 aQ;
uniform float uTime, uLampOn, uNight, uPx; uniform vec3 uFogP;
varying vec3 vCol;
${GLSL_PX}
void main(){
  vec3 p = position;
  if ( aP.z != 0.0 ) {
    p += aDir.xyz * mod( aQ.x + uTime * aP.z, aP.w );
    if ( aDir.w > 0.5 ) p.x += wPx( p.z );
  }
  vec4 mv = modelViewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * mv;
  float dist = max( -mv.z, 0.5 );
  float want = aP.x * uPx / dist, size = clamp( want, 1.8, 46.0 );
  float k = want / size;                                   // 최소 크기로 키운 만큼 밝기를 줄여 에너지를 보존
  float on = aQ.y < 0.5 ? uLampOn : ( aQ.y < 1.5 ? mix( 0.10, 1.0, uNight ) : ( aQ.y < 2.5 ? step( 0.55, fract( uTime * 0.5 + aP.y ) ) * mix( 0.15, 1.0, uNight ) : 1.0 ) );
  float tw = 0.86 + 0.14 * sin( uTime * ( 2.0 + aP.y * 3.0 ) + aP.y * 40.0 );
  vCol = aCol * ( on * tw * max( k * k, 0.10 ) * exp( -dist * uFogP.x * 1.4 ) );
  gl_PointSize = size;
}`;
const FRAG = `
varying vec3 vCol;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d2 = dot( c, c ) * 4.0;
  float a = exp( -d2 * 5.5 ) + 0.22 * exp( -d2 * 1.6 );
  gl_FragColor = vec4( vCol * a * ( 1.0 - smoothstep( 0.8, 1.0, d2 ) ), 1.0 );
}`;

export const LAMP = 0, TRAFFIC = 1, BLINK = 2, ALWAYS = 3;

export class LightField {
  constructor() { this.p = []; this.c = []; this.a = []; this.d = []; this.q = []; this.mesh = null; }

  /** 고정 광점. size 는 빛나는 부분의 지름(m), group 은 켜지는 조건 (LAMP: 가로등 시간, TRAFFIC: 항상 약하게·밤에 강하게, BLINK: 점멸) */
  add(x, y, z, color, intensity = 1, size = 0.5, group = LAMP, phase = Math.random()) {
    this.p.push(x, y, z); this.c.push(color[0] * intensity, color[1] * intensity, color[2] * intensity);
    this.a.push(size, phase, 0, 1); this.d.push(0, 0, 0, 0); this.q.push(0, group);
    return this;
  }

  /** 흐르는 광점: (x,y,z) 에서 dir 방향으로 speed m/s, span m 를 돌고 돈다. curve 면 x 에 자전거도로 곡선을 더한다. */
  addMover(x, y, z, dir, speed, span, phase, color, intensity = 1, size = 0.4, curve = false, group = TRAFFIC) {
    this.p.push(x, y, z); this.c.push(color[0] * intensity, color[1] * intensity, color[2] * intensity);
    this.a.push(size, Math.random(), speed, span); this.d.push(dir[0], dir[1], dir[2], curve ? 1 : 0); this.q.push(phase, group);
    return this;
  }

  build(reflect = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aP', new THREE.Float32BufferAttribute(this.a, 4));
    g.setAttribute('aDir', new THREE.Float32BufferAttribute(this.d, 4));
    g.setAttribute('aQ', new THREE.Float32BufferAttribute(this.q, 2));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.uniforms = { uTime: U.uTime, uLampOn: U.uLampOn, uNight: U.uNight, uFogP: U.uFogP, uPx: { value: 600 } };
    const m = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    this.mesh = new THREE.Points(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 950; this.mesh.matrixAutoUpdate = false;
    if (reflect) this.mesh.layers.enable(1);
    this.count = this.p.length / 3;
    this.p = this.c = this.a = this.d = this.q = null;
    return this.mesh;
  }

  /** 화면 세로 픽셀 수와 시야각에 맞춰 점 크기 배율을 갱신 */
  setViewport(h, fovDeg) { if (this.uniforms) this.uniforms.uPx.value = h / (2 * Math.tan(fovDeg * Math.PI / 360)); }
}

// 매 프레임 위치가 바뀌는 소수의 광점 (자전거 전조등·후미등)
const DVERT = `
attribute vec3 aCol; attribute float aSize;
uniform float uPx; uniform vec3 uFogP;
varying vec3 vCol;
void main(){
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  float dist = max( -mv.z, 0.3 );
  float want = aSize * uPx / dist, size = clamp( want, 1.6, 40.0 ), k = want / size;
  vCol = aCol * ( max( k * k, 0.12 ) * exp( -dist * uFogP.x * 1.4 ) );
  gl_PointSize = size;
}`;
export class DynamicLights {
  constructor(max = 64) {
    this.max = max; this.n = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(max * 3), 3); this.col = new THREE.BufferAttribute(new Float32Array(max * 3), 3); this.size = new THREE.BufferAttribute(new Float32Array(max), 1);
    for (const a of [this.pos, this.col, this.size]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('aCol', this.col); g.setAttribute('aSize', this.size);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); g.setDrawRange(0, 0);
    this.uniforms = { uFogP: U.uFogP, uPx: { value: 600 } };
    this.mesh = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: DVERT, fragmentShader: FRAG, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 951; this.mesh.matrixAutoUpdate = false;
  }
  begin() { this.n = 0; }
  push(p, r, g, b, size) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pos.setXYZ(i, p.x, p.y, p.z); this.col.setXYZ(i, r, g, b); this.size.setX(i, size);
  }
  end() { this.pos.needsUpdate = this.col.needsUpdate = this.size.needsUpdate = true; this.mesh.geometry.setDrawRange(0, this.n); }
  setViewport(h, fovDeg) { this.uniforms.uPx.value = h / (2 * Math.tan(fovDeg * Math.PI / 360)); }
}
