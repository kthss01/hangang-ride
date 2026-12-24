// 모든 재질이 공유하는 셰이더 확장.
//  - 높이 안개 + 태양 방향 산란색 (하늘 지평선 색과 같은 식이라 원경이 하늘에 자연스럽게 녹는다)
//  - 다리 밑 하늘 가림 (IBL 환경광을 다리 상판이 막는 효과)
//  - 가로등 조명: 등 간격이 규칙적이므로 실제 광원 없이 식으로 계산한다
//  - 잎/풀의 역광 투과
import * as THREE from '../vendor/three.module.min.js';
import { GLSL_PX, OCCLUDERS, LAMP_GAP, LAMP_D, LAMP_H, LAMP_ARM } from './world.js';

export const NBR = OCCLUDERS.length;
const f = n => { const s = Number(n).toString(); return /[.e]/.test(s) ? s : s + '.0'; };

// 전역 유니폼 (모든 재질이 같은 객체를 참조)
export const U = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color(1, 1, 1) },
  uSunXZ: { value: new THREE.Vector2(0, -1) },
  uFogBase: { value: new THREE.Color(0.5, 0.6, 0.7) },
  uFogSun: { value: new THREE.Color(0, 0, 0) },
  uFogP: { value: new THREE.Vector3(0.0002, 1 / 380, 1) }, // 밀도, 높이 감쇠, 최대 불투명도
  uBridges: { value: OCCLUDERS.map(o => new THREE.Vector4(o.z, o.hw, o.bottom, 0)) },
  uLampOn: { value: 0 },
  uLampCol: { value: new THREE.Color(40, 32.5, 23) },   // 가로등 광도 (색 × 세기)
  uNight: { value: 0 },
  uWind: { value: new THREE.Vector4(0.8, 0.6, 1, 0) }, // 방향 xz, 세기, 돌풍
  uHead: { value: new THREE.Vector4(0, 0, 0, 0) },     // 전조등 위치 xyz, 세기
  uHeadDir: { value: new THREE.Vector3(0, 0, -1) },
  tNoise: { value: null },
};

export const HG_PARS_V = `varying vec3 vWPos;\n`;
export const HG_MAIN_V = `
{ vec4 hgW = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  hgW = instanceMatrix * hgW;
#endif
  vWPos = ( modelMatrix * hgW ).xyz; }
`;

// 안개·가림·가로등 (프래그먼트 공용)
export const HG_PARS_F = `
#define NBR ${NBR}
varying vec3 vWPos;
uniform vec3 uFogBase; uniform vec3 uFogSun; uniform vec2 uSunXZ; uniform vec3 uFogP;
uniform vec4 uBridges[NBR];
uniform float uLampOn; uniform vec3 uLampCol; uniform float uTime; uniform float uNight;
uniform vec4 uHead; uniform vec3 uHeadDir;
uniform sampler2D tNoise;
${GLSL_PX}
float hgVn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return textureLod(tNoise, (i + f + 0.5) / 256.0, 0.0).r; }
float hgSkyVis(vec3 p){
  float o = 0.0;
  for (int i = 0; i < NBR; i++){
    vec4 b = uBridges[i]; float H = b.z - p.y;
    float dz = max(abs(p.z - b.x) - b.y, 0.0);
    float k = 1.0 - clamp(dz / (max(H, 0.0) * 1.15 + 0.6), 0.0, 1.0);
    o = max(o, k * step(0.0, H));
  }
  return 1.0 - 0.88 * o * o * (3.0 - 2.0 * o);
}
vec3 hgFogColor(vec3 rd){
  vec2 hd = normalize(rd.xz + vec2(1e-5));
  float s = max(dot(hd, uSunXZ), 0.0);
  return uFogBase + uFogSun * (0.22 * s + 0.78 * pow(s, 6.0));
}
vec3 hgFog(vec3 col){
  vec3 rd = vWPos - cameraPosition; float dist = length(rd); rd /= max(dist, 1e-4);
  float t = uFogP.y * rd.y * dist;
  float k = abs(t) < 1e-3 ? 1.0 : (1.0 - exp(-t)) / t;
  float a = uFogP.x * exp(-uFogP.y * max(cameraPosition.y, -5.0)) * dist * k;
  return mix(col, hgFogColor(rd), (1.0 - exp(-a)) * uFogP.z);
}
vec3 hgLamps(vec3 wp, vec3 wn){
  vec3 acc = vec3(0.0);
  if (uLampOn > 0.002){
    float zi = floor(wp.z / ${f(LAMP_GAP)} + 0.5);
    for (int k = -1; k <= 1; k++){
      float lz = (zi + float(k)) * ${f(LAMP_GAP)};
      vec3 L = vec3(wPx(lz) + ${f(LAMP_D + LAMP_ARM)}, ${f(LAMP_H - 0.15)}, lz) - wp;
      float d2 = dot(L, L); L *= inversesqrt(d2);
      acc += max(dot(wn, L), 0.0) * pow(max(L.y, 0.0), 1.3) / (d2 + 2.5);
    }
    acc *= uLampCol * uLampOn;
  }
  if (uHead.w > 0.002){
    vec3 L = uHead.xyz - wp; float d2 = dot(L, L); L *= inversesqrt(d2);
    float cone = smoothstep(0.80, 0.995, dot(-L, uHeadDir)); cone *= cone;
    acc += vec3(0.95, 0.97, 1.0) * uHead.w * cone * max(dot(wn, L), 0.0) / (d2 + 10.0);
  }
  return acc;
}
vec3 hgBump(vec3 sp, vec3 sn, vec2 dH){
  vec3 sx = dFdx(sp), sy = dFdy(sp);
  vec3 r1 = cross(sy, sn), r2 = cross(sn, sx);
  float det = dot(sx, r1);
  vec3 g = sign(det) * (dH.x * r1 + dH.y * r2);
  return normalize(abs(det) * sn - g);
}
`;

const HG_LIGHT_F = `
#include <lights_fragment_end>
{ float hgV = hgSkyVis( vWPos );
  // 하늘빛만으로는 그늘이 지나치게 파랗다: 주변 사물에서 되튀는 빛만큼 채도를 낮춘다
  reflectedLight.indirectDiffuse = mix( vec3( dot( reflectedLight.indirectDiffuse, vec3( 0.2126, 0.7152, 0.0722 ) ) ), reflectedLight.indirectDiffuse, 0.62 );
  reflectedLight.indirectDiffuse *= hgV;
  reflectedLight.indirectSpecular *= mix( hgV, 1.0, 0.12 );
#ifdef HG_SPEC
  reflectedLight.directSpecular *= HG_SPEC; reflectedLight.indirectSpecular *= HG_SPEC;
#endif
#ifndef HG_NO_LAMPS
  vec3 hgWn = inverseTransformDirection( geometryNormal, viewMatrix );
  vec3 hgLp = hgLamps( vWPos, hgWn );
#ifdef HG_FOLIAGE
  hgLp = min( hgLp * 0.7, vec3( 4.0, 3.3, 2.4 ) );
#endif
  reflectedLight.directDiffuse += hgLp * BRDF_Lambert( material.diffuseColor );
#endif
}
`;

// 잎 재질용: 감싸는 확산광 + 역광 투과.
// 반사광에는 원래의 N·L 을 그대로 써야 한다 (감싼 값을 쓰면 N·L, N·V 가 모두 0 인 잎에서 가시성 항이 폭주해 하얗게 탄다).
const IRR_DIFF = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
function foliageChunk() {
  const src = THREE.ShaderChunk.lights_physical_pars_fragment;
  if (!src.includes(IRR_DIFF)) console.warn('[materials] foliage hook not found');
  return src.replace(IRR_DIFF, `#ifdef HG_FOLIAGE
	float hgWrap = saturate( ( dot( geometryNormal, directLight.direction ) + 0.6 ) / 1.6 );
	float hgBack = pow( saturate( dot( - geometryViewDir, directLight.direction ) ), 2.5 );
	reflectedLight.directDiffuse += directLight.color * hgWrap * 0.82 * BRDF_Lambert( material.diffuseColor );
	reflectedLight.directDiffuse += directLight.color * hgBack * HG_TRANS * material.diffuseColor * RECIPROCAL_PI;
	#else
	${IRR_DIFF}
	#endif`);
}
let _foliage = null;

let csm = null;
export function setCSM(c) { csm = c; }

function rep(src, target, replacement, name) {
  if (!src.includes(target)) { console.warn(`[patch:${name}] not found: ${target}`); return src; }
  return src.replace(target, replacement);
}

/**
 * 내장 재질에 공용 확장을 주입한다.
 * o.key      프로그램 캐시 키 (셰이더 내용이 다르면 반드시 달라야 한다)
 * o.uniforms 추가 유니폼
 * o.vpars / o.fpars  선언부에 덧붙일 GLSL
 * o.vrep / o.frep    [찾을 문자열, 바꿀 문자열] 목록
 * o.foliage  잎 투과 조명 사용
 * o.lamps    false 면 가로등 계산 생략
 * o.spec     반사광 배율 (잎·풀처럼 반사가 과하면 안 되는 재질)
 */
export function patch(mat, o = {}) {
  const key = o.key || 'std';
  mat.defines = mat.defines || {};
  if (o.defines) Object.assign(mat.defines, o.defines);
  if (o.lamps === false) mat.defines.HG_NO_LAMPS = '';
  if (o.spec !== undefined) mat.defines.HG_SPEC = Number(o.spec).toFixed(3);
  if (o.foliage) { mat.defines.HG_FOLIAGE = ''; mat.defines.HG_TRANS = o.trans || 'vec3(1.20,1.42,0.46)'; }
  let csmCb = null;
  if (csm) { csm.setupMaterial(mat); csmCb = mat.onBeforeCompile; } // 그림자를 받지 않는 재질도 CSM 을 거쳐야 조명이 한 번만 더해진다
  mat.onBeforeCompile = shader => {
    if (csmCb) csmCb(shader);
    for (const k in U) shader.uniforms[k] = U[k];
    if (o.uniforms) Object.assign(shader.uniforms, o.uniforms);
    let vs = shader.vertexShader, fs = shader.fragmentShader;
    vs = rep(vs, '#include <common>', `#include <common>\n${HG_PARS_V}${o.vpars || ''}`, key);
    vs = rep(vs, '#include <project_vertex>', `#include <project_vertex>\n${HG_MAIN_V}`, key);
    fs = rep(fs, '#include <common>', `#include <common>\n${HG_PARS_F}${o.fpars || ''}`, key);
    if (fs.includes('#include <lights_fragment_end>')) fs = fs.replace('#include <lights_fragment_end>', HG_LIGHT_F);
    if (o.foliage) fs = rep(fs, '#include <lights_physical_pars_fragment>', (_foliage ||= foliageChunk()), key);
    fs = rep(fs, '#include <fog_fragment>', 'gl_FragColor.rgb = hgFog( gl_FragColor.rgb );', key);
    for (const [a, b] of o.vrep || []) vs = rep(vs, a, b, key);
    for (const [a, b] of o.frep || []) fs = rep(fs, a, b, key);
    shader.vertexShader = vs; shader.fragmentShader = fs;
    if (o.onShader) o.onShader(shader);
  };
  mat.customProgramCacheKey = () => 'hg:' + key;
  return mat;
}

// 월드 좌표 기준 텍스처 (UV 없는 도형용). map 의 알파에 높이가 들어 있으면 범프도 적용.
export const WORLD_UV = {
  fpars: `uniform float uTexScale; uniform float uBump; uniform vec3 uSunDir;
vec2 hgTriUv(){
  vec3 n = abs(normalize(cross(dFdx(vWPos), dFdy(vWPos))));
  return (n.y > 0.6 ? vWPos.xz : (n.x > n.z ? vWPos.zy : vWPos.xy)) * uTexScale;
}`,
  frep: [
    ['#include <map_fragment>', `
#ifdef USE_MAP
  vec4 hgTex = texture2D( map, hgTriUv() );
  diffuseColor.rgb *= hgTex.rgb;
#endif`],
    ['#include <normal_fragment_maps>', `
#ifdef USE_MAP
  { vec3 hgGeoN = normal;
    normal = hgBump( - vViewPosition, normal, vec2( dFdx( hgTex.a ), dFdy( hgTex.a ) ) * uBump );
    // 해를 등진 면에서 요철 법선만 해 쪽을 향해 점점이 빛나는 것을 막는다
    vec3 hgSunV = normalize( ( viewMatrix * vec4( uSunDir, 0.0 ) ).xyz );
    float hgG = dot( hgGeoN, hgSunV ), hgNl = dot( normal, hgSunV ), hgLim = max( hgG, 0.0 ) + 0.03;
    if ( hgG < 0.15 && hgNl > hgLim ) normal = normalize( normal - hgSunV * ( hgNl - hgLim ) );
  }
#endif`],
  ],
};

export function worldMat(params, { scale = 0.5, bump = 0.6, key = 'wuv', extra = {} } = {}) {
  const m = new THREE.MeshStandardMaterial(params);
  return patch(m, {
    key, ...extra,
    uniforms: { uTexScale: { value: scale }, uBump: { value: bump }, ...(extra.uniforms || {}) },
    fpars: WORLD_UV.fpars + (extra.fpars || ''),
    frep: [...WORLD_UV.frep, ...(extra.frep || [])],
  });
}
