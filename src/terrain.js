// 지형(잔디·호안·제방), 자전거도로와 보행로, 경계석. 구간(SECTION) 단위로 만든다.
import * as THREE from '../vendor/three.module.min.js';
import { patch, worldMat } from './materials.js';
import { GeoBatch } from './geo.js';
import {
  px, bankD, leftD, groundH, groundN, sOf, GLSL_WORLD, CROSSINGS,
  SECTION, Z_MAX, EMB_W, BANK_W, BIKE_HALF, WALK_A, WALK_B, CURB, WATER_Y,
} from './world.js';

const f = n => { const s = Number(n).toString(); return /[.e]/.test(s) ? s : s + '.0'; };
const STEP = 2, NZ = SECTION / STEP;
const NE = 6, NL = 12, NR = 9, NB = 10, NCOL = NE + 1 + NL + 3 + 1 + NR + NB;
const E_BIKE = BIKE_HALF + CURB, E_W0 = WALK_A - CURB, E_W1 = WALK_B + CURB;
const BREAK_A = NE + NL, BREAK_B = NE + NL + 3; // 이 열과 다음 열 사이(도로 밑)는 면을 만들지 않는다

function rowCols(z, out) {
  const bd = bankD(z), ld = leftD(z); let n = 0;
  for (let k = 0; k <= NE; k++) out[n++] = -ld - EMB_W + EMB_W * k / NE;
  for (let k = 1; k <= NL; k++) out[n++] = -E_BIKE - (ld - E_BIKE) * Math.pow(1 - k / NL, 1.6);
  out[n++] = E_BIKE; out[n++] = (E_BIKE + E_W0) / 2; out[n++] = E_W0;
  out[n++] = E_W1;
  for (let k = 1; k <= NR; k++) out[n++] = E_W1 + (bd - E_W1) * Math.pow(k / NR, 1.5);
  for (let k = 1; k <= NB; k++) out[n++] = bd + (BANK_W + 2.5) * k / NB;
  return n;
}

const TERRAIN_MAP = `
{
  vec2 P = vWPos.xz; float zz = P.y;
  float pd = P.x - wPx(zz), bd = wBank(zz), ld = wLeft(zz);
  float nA = hgVn(P * 0.045), nB = hgVn(P * 0.19 + 31.7), nC = hgVn(P * 1.3 + 5.1);
  vec4 g1 = texture2D(tGrass, P * 0.25), g2 = texture2D(tGrass, P.yx * 0.071 + 0.37);
  vec3 grass = mix(g1.rgb, g2.rgb, 0.45);
  grass *= mix(vec3(0.72, 0.80, 0.62), vec3(1.22, 1.14, 0.80), nA) * mix(0.85, 1.12, nB);
  float emb = 1.0 - smoothstep(-ld - 1.5, -ld + 1.0, pd);
  grass *= mix(vec3(1.0), vec3(0.62, 0.74, 0.55), emb);
  vec4 dirt = texture2D(tDirt, P * 0.5);
  vec4 rock = texture2D(tRock, P * 0.25);
  float under = wUnder(zz);
  float edgeD = min(min(abs(pd + ${f(E_BIKE)}), abs(pd - ${f(E_BIKE)})), min(abs(pd - ${f(E_W0)}), abs(pd - ${f(E_W1)})));
  float worn = (1.0 - smoothstep(0.0, 0.6, edgeD)) * smoothstep(0.30, 0.70, nB + nC * 0.4 - 0.2);
  float bare = smoothstep(0.80, 0.92, nA * 0.6 + nB * 0.55) * 0.42;
  float wDirt = clamp(max(under, max(worn, bare)), 0.0, 1.0);
  float wRock = smoothstep(bd + 0.6 + nB * 1.2, bd + 2.0 + nB * 1.2, pd);
  vec3 alb = mix(grass, dirt.rgb * mix(0.8, 1.1, nA), wDirt);
  alb = mix(alb, rock.rgb, wRock);
  float wet = 1.0 - smoothstep(${f(WATER_Y + 0.05)}, ${f(WATER_Y + 0.6)}, vWPos.y + nC * 0.18);
  alb = mix(alb, alb * vec3(0.30, 0.35, 0.29), wet);
  diffuseColor.rgb *= alb;
  hgRough = mix(mix(0.93, 0.96, wDirt), 0.84, wRock); hgRough = mix(hgRough, 0.22, wet * 0.8);
  hgTN = mix(mix(texture2D(tGrassN, P * 0.25).xy, texture2D(tDirtN, P * 0.5).xy, wDirt), texture2D(tRockN, P * 0.25).xy, wRock) * 2.0 - 1.0;
  hgTN *= mix(0.8, 1.8, wRock);
}`;

const PATH_MAP = `
{
  float d = vPath.x, s = vPath.y; vec2 P = vWPos.xz;
  float walk = step(2.5, d);
  float nA = hgVn(vec2(d * 0.31, s * 0.045)), nB = hgVn(vec2(d * 1.7, s * 0.45) + 11.0), nC = hgVn(vec2(d, s) * 5.0 + 3.0);
  vec4 a1 = texture2D(tAsph, P * 0.5), an = texture2D(tAsphN, P * 0.5);
  vec2 q = vec2(d, s) * 0.5;
  vec4 p1 = texture2D(tPaver, q), pn = texture2D(tPaverN, q);
  // --- 자전거도로
  vec3 albB = a1.rgb * mix(0.80, 1.20, nA) * mix(0.90, 1.08, nB);
  float lane = exp(-pow((abs(d) - 0.95) / 0.55, 2.0));
  albB *= 1.0 + 0.10 * lane;
  float roughB = an.a - 0.06 * lane;
  // 보수 흔적: 타르로 메운 가로 균열, 새로 깐 아스팔트 조각
  float ci = floor(s / 19.0), ch = hgVn(vec2(ci * 3.17, 0.5));
  float cw = (fract(s / 19.0) - 0.5) * 19.0 + (hgVn(vec2(d * 1.4 + ci * 5.0, 2.5)) - 0.5) * 1.5 + (ch - 0.5) * 9.0;
  float tar = (1.0 - smoothstep(0.014, 0.034, abs(cw))) * step(0.52, ch) * step(abs(d), 1.98);
  float pi_ = floor(s / 67.0), ph = hgVn(vec2(pi_ * 1.91, 7.5)), ph2 = hgVn(vec2(pi_ * 4.3, 19.5));
  float ps = s - (pi_ + 0.5) * 67.0 - (ph - 0.5) * 34.0, pl = 1.6 + ph2 * 3.4;
  float pd0 = ph2 > 0.5 ? 0.12 : -1.92, pd1 = pd0 + 1.8;
  float pin = step(abs(ps), pl) * step(pd0, d) * step(d, pd1) * step(0.42, ph);
  float pe = min(min(abs(abs(ps) - pl), abs(d - pd0)), abs(d - pd1));
  tar = max(tar, (1.0 - smoothstep(0.012, 0.03, pe)) * step(abs(ps), pl + 0.03) * step(pd0 - 0.03, d) * step(d, pd1 + 0.03) * step(0.42, ph));
  albB *= 1.0 - 0.24 * pin;
  albB = mix(albB, vec3(0.022, 0.022, 0.024), tar * 0.9);
  roughB = mix(roughB + 0.03 * pin, 0.64, tar);
  float red = 0.0, zebra = 0.0;
  for (int i = 0; i < NCROSS; i++){
    float ds = abs(s - uCross[i]);
    red = max(red, 1.0 - smoothstep(10.0, 10.25, ds));
    zebra = max(zebra, 1.0 - smoothstep(1.5, 1.53, ds));
  }
  float wear = smoothstep(0.26, 0.60, a1.a * 0.75 + nC * 0.45 + nB * 0.12);
  albB = mix(albB, vec3(0.23, 0.060, 0.045) * (0.65 + 0.7 * a1.a) * mix(0.85, 1.1, nA), red * 0.86);
  float aa = fwidth(d) * 1.2 + 0.003, as = fwidth(s) * 1.2 + 0.003;
  float center = 1.0 - smoothstep(0.055 - aa, 0.055 + aa, abs(d));
  float fs = fract(s / 6.0);
  float dash = smoothstep(0.0, as / 6.0, fs) * (1.0 - smoothstep(0.5, 0.5 + as / 6.0, fs));
  dash = mix(dash, 1.0, red);
  float edge = 1.0 - smoothstep(0.05 - aa, 0.05 + aa, abs(abs(d) - 1.84));
  float bars = step(fract((d + 2.0) / 0.8 + 0.25), 0.5) * zebra * step(abs(d), 1.9);
  float mY = center * dash * wear * (1.0 - zebra);
  float mW = max(edge * (1.0 - zebra), bars) * wear;
  albB = mix(albB, vec3(0.66, 0.43, 0.045), mY * 0.93);
  albB = mix(albB, vec3(0.64, 0.64, 0.61), mW * 0.9);
  roughB = mix(roughB, 0.6, max(mY, mW));
  float dust = smoothstep(0.42, 0.78, nB * 0.7 + nC * 0.45);
  albB = mix(albB, vec3(0.105, 0.085, 0.055), smoothstep(1.45, 2.0, abs(d)) * dust * 0.55);
  // --- 보행로
  vec3 albW = p1.rgb * mix(0.82, 1.15, nA) * mix(0.92, 1.06, nB);
  float litW = max(1.0 - smoothstep(0.0, 0.5, d - ${f(WALK_A)}), 1.0 - smoothstep(0.0, 0.5, ${f(WALK_B)} - d));
  albW = mix(albW, vec3(0.105, 0.085, 0.055), litW * dust * 0.5);
  diffuseColor.rgb *= mix(albB, albW, walk);
  hgRough = clamp(mix(roughB, pn.a, walk), 0.05, 1.0);
  hgTN = mix((an.xy * 2.0 - 1.0) * 1.2, vec2(pn.x * 2.0 - 1.0, 1.0 - pn.y * 2.0), walk);
}`;

const NORMAL_REP = `
normal = normalize( normal + ( viewMatrix * vec4( hgTN.x, 0.0, hgTN.y, 0.0 ) ).xyz );`;

export function makeGroundMaterials(T) {
  const terrain = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    key: 'terrain',
    uniforms: {
      tGrass: { value: T.grass.map }, tGrassN: { value: T.grass.normal }, tDirt: { value: T.dirt.map }, tDirtN: { value: T.dirt.normal },
      tRock: { value: T.rock.map }, tRockN: { value: T.rock.normal },
    },
    fpars: `uniform sampler2D tGrass, tGrassN, tDirt, tDirtN, tRock, tRockN; float hgRough; vec2 hgTN;\n${GLSL_WORLD}`,
    frep: [['#include <map_fragment>', TERRAIN_MAP], ['#include <roughnessmap_fragment>', 'float roughnessFactor = hgRough;'], ['#include <normal_fragment_maps>', NORMAL_REP]],
  });
  const cross = CROSSINGS.map(z => sOf(z));
  const path = patch(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), {
    key: 'path',
    defines: { NCROSS: cross.length },
    uniforms: {
      tAsph: { value: T.asphalt.map }, tAsphN: { value: T.asphalt.normal }, tPaver: { value: T.paver.map }, tPaverN: { value: T.paver.normal },
      uCross: { value: cross },
    },
    vpars: 'attribute vec2 aPath; varying vec2 vPath;\n',
    vrep: [['#include <begin_vertex>', '#include <begin_vertex>\nvPath = aPath;']],
    fpars: 'uniform sampler2D tAsph, tAsphN, tPaver, tPaverN; uniform float uCross[NCROSS]; varying vec2 vPath; float hgRough; vec2 hgTN;\n',
    frep: [['#include <map_fragment>', PATH_MAP], ['#include <roughnessmap_fragment>', 'float roughnessFactor = hgRough;'], ['#include <normal_fragment_maps>', NORMAL_REP]],
  });
  // 경계석: 1m 마다 줄눈
  const curb = worldMat({ map: T.concrete.map, roughness: 0.95, color: 0xb9b6ae }, {
    scale: 0.5, bump: 0.12, key: 'curb',
    extra: { frep: [['#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix( 0.5, 1.0, smoothstep( 0.0, 0.03, abs( fract( vWPos.z ) - 0.5 ) ) );']] },
  });
  return { terrain, path, curb };
}

const _n = [0, 0, 0], _cols = new Float32Array(NCOL);

/** i 번째 구간의 지형·도로·경계석 메시를 만든다 */
export function buildGround(i, mats) {
  const zA = Z_MAX - i * SECTION, rows = NZ + 1;
  // --- 지형
  const pos = new Float32Array(rows * NCOL * 3), nor = new Float32Array(rows * NCOL * 3), idx = [];
  for (let r = 0; r < rows; r++) {
    const z = zA - r * STEP, cx = px(z); rowCols(z, _cols);
    for (let c = 0; c < NCOL; c++) {
      const x = cx + _cols[c], o = (r * NCOL + c) * 3;
      pos[o] = x; pos[o + 1] = groundH(x, z); pos[o + 2] = z;
      groundN(x, z, _n); nor[o] = _n[0]; nor[o + 1] = _n[1]; nor[o + 2] = _n[2];
    }
  }
  for (let r = 0; r < NZ; r++) for (let c = 0; c < NCOL - 1; c++) {
    if (c === BREAK_A || c === BREAK_B) continue;
    const a = r * NCOL + c, b = a + 1, d = a + NCOL, e = d + 1;
    idx.push(a, b, e, a, e, d);
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  tg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  tg.setIndex(idx); tg.computeBoundingSphere(); tg.computeBoundingBox();
  const terrain = new THREE.Mesh(tg, mats.terrain);
  terrain.receiveShadow = true; terrain.matrixAutoUpdate = false;

  // --- 자전거도로 + 보행로
  const lanes = [[-BIKE_HALF, BIKE_HALF], [WALK_A, WALK_B]];
  const pp = [], pn = [], pa = [], pi = [];
  for (const [d0, d1] of lanes) {
    const base = pp.length / 3;
    for (let r = 0; r < rows; r++) {
      const z = zA - r * STEP, cx = px(z), s = sOf(z);
      pp.push(cx + d0, 0, z, cx + d1, 0, z); pn.push(0, 1, 0, 0, 1, 0); pa.push(d0, s, d1, s);
    }
    for (let r = 0; r < NZ; r++) { const a = base + r * 2; pi.push(a, a + 1, a + 3, a, a + 3, a + 2); }
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3));
  pg.setAttribute('normal', new THREE.Float32BufferAttribute(pn, 3));
  pg.setAttribute('aPath', new THREE.Float32BufferAttribute(pa, 2));
  pg.setIndex(pi); pg.computeBoundingSphere(); pg.computeBoundingBox();
  const path = new THREE.Mesh(pg, mats.path);
  path.receiveShadow = true; path.matrixAutoUpdate = false;

  // --- 경계석 (윗면 + 바깥 옆면 + 안쪽 턱)
  const cb = new GeoBatch(), top = 0.035;
  const curbs = [[-BIKE_HALF, -E_BIKE], [BIKE_HALF, E_BIKE], [WALK_A, E_W0], [WALK_B, E_W1]];
  for (const [di, dout] of curbs) {
    const sg = Math.sign(dout - di);
    for (let r = 0; r < NZ; r++) {
      const z0 = zA - r * STEP, z1 = z0 - STEP, x0 = px(z0), x1 = px(z1);
      cb.quad([x0 + di, top, z0], [x0 + dout, top, z0], [x1 + dout, top, z1], [x1 + di, top, z1], [0, 1, 0]);
      cb.quad([x0 + dout, top, z0], [x0 + dout, -0.08, z0], [x1 + dout, -0.08, z1], [x1 + dout, top, z1], [sg, 0, 0]);
      cb.quad([x0 + di, top, z0], [x0 + di, 0, z0], [x1 + di, 0, z1], [x1 + di, top, z1], [-sg, 0, 0]);
    }
  }
  const curb = new THREE.Mesh(cb.build(), mats.curb);
  curb.receiveShadow = true; curb.matrixAutoUpdate = false;
  return { terrain, path, curb };
}
