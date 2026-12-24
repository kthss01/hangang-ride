// 절차적 인체: SkinnedMesh 하나(드로콜 1). 뼈는 모두 메시의 직계 자식(평평한 구조)이고
// 포즈 함수가 관절 위치를 계산(2-본 IK 포함)해 뼈 행렬을 직접 채운다.
// 좌표: 앞 = -Z, 위 = +Y, 오른쪽 = +X. 원점 = 두 발 사이 지면 (라이딩 포즈에서는 자전거 로컬 좌표를 그대로 쓴다).
// 도형은 (성별, 복장, LOD …) 조합별로 한 번만 만들고, 인스턴스는 정점색만 따로 가진다.
import * as THREE from '../vendor/three.module.min.js';
import { patch } from './materials.js';
import { sRGB } from './geo.js';
import { rng } from './world.js';

const TAU = Math.PI * 2, REF = 1.74;
const sm = t => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smin = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return lerp(b, a, h) - k * h * (1 - h); };

export const HUMAN_PART = { SKIN: 0, HAIR: 1, TOP: 2, TOP2: 3, BOTTOM: 4, SHOE: 5, SOLE: 6, SOCK: 7, HELMET: 8, ACCENT: 9, GLOVE: 10, LENS: 11 };
const Q = HUMAN_PART;
// 부위별 거칠기 (uv.x 로 전달)
const HRM = [0.62, 0.5, 0.84, 0.84, 0.8, 0.6, 0.9, 0.9, 0.32, 0.5, 0.75, 0.1];
export const BONE = {
  PELVIS: 0, BELLY: 1, CHEST: 2, NECK: 3, HEAD: 4, UARM_L: 5, ELB_L: 6, FARM_L: 7, HAND_L: 8, UARM_R: 9, ELB_R: 10, FARM_R: 11, HAND_R: 12,
  THIGH_L: 13, KNEE_L: 14, SHIN_L: 15, FOOT_L: 16, THIGH_R: 17, KNEE_R: 18, SHIN_R: 19, FOOT_R: 20, FING1_L: 21, FING2_L: 22, FING1_R: 23, FING2_R: 24,
};
const B = BONE, NB = 25;
const UX = [1, 0, 0], VF = [0, 0, -1], VU = [0, 1, 0];
// 손목 기준 손가락 관절 (오른손, 손바닥 쪽 = -X): 손허리 관절, 가운데 마디 관절
const KNU = [-0.006, -0.09], PIPJ = [-0.0126, -0.1226];

function makeMat(hide) {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 }), {
    key: 'human', uniforms: { uHide: { value: hide } },
    vpars: 'varying vec2 vRM;\n',
    vrep: [['#include <begin_vertex>', '#include <begin_vertex>\nvRM = uv;']],
    fpars: 'varying vec2 vRM;\nuniform vec4 uHide;\n',
    frep: [
      ['#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif ( uHide.w > 0.0 && distance( vWPos, uHide.xyz ) < uHide.w ) discard;'],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;'],
    ],
  });
}
let _mat = null;
const sharedMat = () => (_mat ||= makeMat(new THREE.Vector4(0, 0, 0, 0)));

// ---------------------------------------------------------------- 도형 빌더 (고리 이어 붙이기 + 스킨 가중치)
class HB {
  constructor() { this.p = []; this.pid = []; this.mul = []; this.si = []; this.sw = []; this.i = []; this.count = 0; }
  vert(x, y, z, part, mul, w, map) {
    this.p.push(x, y, z); this.pid.push(part); this.mul.push(mul);
    if (typeof w === 'number') { this.si.push(map ? map[w] : w, 0, 0, 0); this.sw.push(1, 0, 0, 0); }
    else { this.si.push(map ? map[w[0]] : w[0], map ? map[w[1]] : w[1], 0, 0); this.sw.push(1 - w[2], w[2], 0, 0); }
    return this.count++;
  }
  /**
   * rings: [{ c:[x,y,z], u, v, ru, rp, rn, e, part, mul, w, grow }]
   *   점 = c + u·ru·X(θ) + v·(rp|rn)·Y(θ) (초타원 지수 e). part/mul: 값 또는 (cs, sn, j) 함수. w: 뼈 | [뼈A, 뼈B, t]
   * o: { mx: 좌우 반전, bones: 뼈 번호 매핑, capA/capB: 마개 중심을 축 방향으로 미는 거리, xf: (x,y,z)=>[x,y,z] }
   */
  loft(rings, seg, o = {}) {
    const base = this.count, mx = o.mx || 1, nr = rings.length, idx = [], xf = o.xf;
    const put = (x, y, z, part, mul, w) => { if (xf) [x, y, z] = xf(x, y, z); return this.vert(mx * x, y, z, part, mul, w, o.bones); };
    for (let r = 0; r < nr; r++) {
      const g = rings[r], ex = 2 / (g.e || 2), u = g.u || UX, v = g.v || VF, rn = g.rn ?? g.rp;
      for (let j = 0; j < seg; j++) {
        const th = j / seg * TAU, cs = Math.cos(th), sn = Math.sin(th);
        const a = Math.sign(cs) * Math.pow(Math.abs(cs), ex) * g.ru, b = Math.sign(sn) * Math.pow(Math.abs(sn), ex) * (sn >= 0 ? g.rp : rn);
        const part = typeof g.part === 'function' ? g.part(cs, sn, j) : g.part, gr = (g.grow && g.grow[part]) || 1;
        const mul = typeof g.mul === 'function' ? g.mul(cs, sn, j) : (g.mul ?? 1);
        put(g.c[0] + (u[0] * a + v[0] * b) * gr, g.c[1] + (u[1] * a + v[1] * b) * gr, g.c[2] + (u[2] * a + v[2] * b) * gr, part, mul, g.w);
      }
    }
    for (let r = 0; r < nr - 1; r++) for (let j = 0; j < seg; j++) {
      const a = base + r * seg + j, b = base + r * seg + (j + 1) % seg, c = a + seg, d = b + seg;
      idx.push(a, b, d, a, d, c);
    }
    for (const [r, first] of [[0, true], [nr - 1, false]]) {
      const g = rings[r], g2 = rings[first ? 1 : nr - 2], off = (first ? o.capA : o.capB) || 0;
      const dx = g.c[0] - g2.c[0], dy = g.c[1] - g2.c[1], dz = g.c[2] - g2.c[2], l = Math.hypot(dx, dy, dz) || 1;
      const part = typeof g.part === 'function' ? g.part(1, 0, 0) : g.part;
      const ci = put(g.c[0] + dx / l * off, g.c[1] + dy / l * off, g.c[2] + dz / l * off, part, typeof g.mul === 'function' ? 1 : (g.mul ?? 1), g.w);
      for (let j = 0; j < seg; j++) { const a = base + r * seg + j, b = base + r * seg + (j + 1) % seg; if (first) idx.push(ci, b, a); else idx.push(ci, a, b); }
    }
    // 부피 부호로 감는 방향 보정
    let vol = 0; const p = this.p;
    for (let k = 0; k < idx.length; k += 3) {
      const a = idx[k] * 3, b = idx[k + 1] * 3, c = idx[k + 2] * 3;
      vol += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    if (vol < 0) for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; }
    for (const k of idx) this.i.push(k);
    return this;
  }
}

// 세로 관(몸통·팔·다리): rows = [y, rx, rf, rb, 고LOD전용?] (위→아래). 옷 경계(hems)에서는 고리를 둘로 나눈다.
function tubeRings(rows, o) {
  const R = o.hi ? rows : rows.filter(r => !r[4]), k = o.k || 1, out = [];
  const hems = (o.hems || []).slice().sort((a, b) => b - a);
  const push = (r, ye) => {
    const g = o.grow ? o.grow(ye) : 0;
    out.push({ c: [o.cx || 0, r[0], o.cz ? o.cz(r[0]) : 0], ru: r[1] * k + g, rp: r[2] * k + g, rn: r[3] * k + g, e: o.e, part: o.part(ye), w: o.w(r[0]), mul: o.mul ? o.mul(ye) : 1 });
  };
  for (let i = 0; i < R.length; i++) {
    push(R[i], R[i][0]);
    if (i < R.length - 1) for (const h of hems) if (h < R[i][0] - 1e-4 && h > R[i + 1][0] + 1e-4) {
      const t = (R[i][0] - h) / (R[i][0] - R[i + 1][0]), r = [h, lerp(R[i][1], R[i + 1][1], t), lerp(R[i][2], R[i + 1][2], t), lerp(R[i][3], R[i + 1][3], t)];
      push(r, h + 1e-3); push(r, h - 1e-3);
    }
  }
  return out;
}

// 임의 경로를 따라가는 고리: u0 = 첫째 축 힌트, 둘째 축 = u × 접선. rad(k) → [ru, rp, rn?]
function pathRings(pts, u0, rad, part, w, e) {
  const out = [], n = pts.length;
  for (let k = 0; k < n; k++) {
    const a = pts[Math.max(0, k - 1)], c = pts[Math.min(n - 1, k + 1)];
    let tx = c[0] - a[0], ty = c[1] - a[1], tz = c[2] - a[2]; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    const d = u0[0] * tx + u0[1] * ty + u0[2] * tz; let ux = u0[0] - tx * d, uy = u0[1] - ty * d, uz = u0[2] - tz * d; const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const r = rad(k);
    out.push({ c: pts[k], u: [ux, uy, uz], v: [uy * tz - uz * ty, uz * tx - ux * tz, ux * ty - uy * tx], ru: r[0], rp: r[1], rn: r[2] ?? r[1], part: typeof part === 'function' ? part(k) : part, w: typeof w === 'function' ? w(k) : w, e });
  }
  return out;
}

// 기준 체형(키 1.74 m)의 관절 위치
function bindJoints(g) {
  const f = g === 'f', sx = f ? 0.15 : 0.172, hx = f ? 0.092 : 0.088, hs = f ? 0.9 : 1, m = p => [-p[0], p[1], p[2]];
  const J = { hs, pelvis: [0, 0.922, 0], belly: [0, 1.03, 0.012], chest: [0, 1.2, 0.018], neck: [0, 1.455, 0.02], head: [0, 1.585, 0.008], sh: [sx, 1.395, 0.005], el: [sx, 1.085, 0.005], wr: [sx, 0.835, 0.005], hip: [hx, 0.922, 0], kn: [hx, 0.496, 0], an: [hx, 0.075, 0] };
  J.k1 = [sx + KNU[0] * hs, J.wr[1] + KNU[1] * hs, J.wr[2]]; J.k2 = [sx + PIPJ[0] * hs, J.wr[1] + PIPJ[1] * hs, J.wr[2]];
  J.bind = [J.pelvis, J.belly, J.chest, J.neck, J.head, m(J.sh), m(J.el), m(J.el), m(J.wr), J.sh, J.el, J.el, J.wr, m(J.hip), m(J.kn), m(J.kn), m(J.an), J.hip, J.kn, J.kn, J.an, m(J.k1), m(J.k2), J.k1, J.k2];
  return J;
}

const TY = [1.462, 1.445, 1.42, 1.385, 1.34, 1.285, 1.22, 1.15, 1.09, 1.03, 0.97, 0.922, 0.875, 0.835, 0.805];
const TM = [[0.05, 0.048, 0.058], [0.092, 0.063, 0.079], [0.14, 0.082, 0.094], [0.158, 0.098, 0.102], [0.163, 0.112, 0.108], [0.16, 0.118, 0.105], [0.154, 0.11, 0.1], [0.143, 0.104, 0.092], [0.14, 0.104, 0.088], [0.15, 0.108, 0.094], [0.166, 0.104, 0.108], [0.172, 0.1, 0.118], [0.16, 0.096, 0.112], [0.11, 0.08, 0.09], [0.05, 0.045, 0.055]];
const TF = [[0.046, 0.046, 0.054], [0.08, 0.059, 0.071], [0.12, 0.075, 0.086], [0.138, 0.092, 0.094], [0.142, 0.112, 0.098], [0.142, 0.124, 0.096], [0.136, 0.104, 0.092], [0.126, 0.094, 0.086], [0.124, 0.092, 0.084], [0.148, 0.1, 0.094], [0.172, 0.102, 0.11], [0.182, 0.1, 0.122], [0.17, 0.096, 0.118], [0.115, 0.08, 0.095], [0.05, 0.045, 0.055]];
const ARM = [[1.447, 0.016, 0.016, 0.016], [1.437, 0.036, 0.037, 0.036], [1.419, 0.05, 0.052, 0.05], [1.39, 0.056, 0.058, 0.056], [1.35, 0.054, 0.056, 0.054, 1], [1.3, 0.047, 0.051, 0.049], [1.24, 0.043, 0.047, 0.046, 1], [1.17, 0.04, 0.043, 0.043], [1.128, 0.038, 0.04, 0.041], [1.106, 0.038, 0.039, 0.042, 1], [1.085, 0.038, 0.038, 0.043], [1.062, 0.039, 0.039, 0.04, 1], [1.035, 0.041, 0.04, 0.038], [0.98, 0.038, 0.037, 0.035, 1], [0.92, 0.032, 0.031, 0.03], [0.875, 0.026, 0.028, 0.027], [0.852, 0.021, 0.027, 0.026, 1], [0.838, 0.017, 0.024, 0.023], [0.826, 0.011, 0.017, 0.017]];
const LEG = [[0.985, 0.03, 0.03, 0.03], [0.965, 0.062, 0.062, 0.064], [0.935, 0.08, 0.082, 0.084], [0.9, 0.086, 0.089, 0.09], [0.85, 0.085, 0.09, 0.086, 1], [0.78, 0.079, 0.087, 0.079], [0.7, 0.071, 0.081, 0.071, 1], [0.62, 0.063, 0.073, 0.064], [0.56, 0.057, 0.065, 0.058], [0.528, 0.055, 0.062, 0.055, 1], [0.496, 0.053, 0.063, 0.052], [0.462, 0.05, 0.057, 0.052, 1], [0.425, 0.049, 0.05, 0.057], [0.365, 0.052, 0.046, 0.066], [0.3, 0.048, 0.042, 0.06, 1], [0.225, 0.04, 0.038, 0.046], [0.15, 0.034, 0.034, 0.038], [0.105, 0.031, 0.033, 0.035], [0.08, 0.031, 0.033, 0.034, 1], [0.06, 0.028, 0.03, 0.03]];
// 신발: [z, 중심 높이, 반폭, 위, 아래]
const FOOT = [[0.068, 0.036, 0.018, 0.02, 0.02], [0.055, 0.04, 0.03, 0.046, 0.036], [0.02, 0.045, 0.038, 0.066, 0.043], [-0.02, 0.045, 0.042, 0.062, 0.043], [-0.07, 0.04, 0.047, 0.045, 0.038], [-0.12, 0.034, 0.05, 0.032, 0.032], [-0.165, 0.03, 0.044, 0.026, 0.028], [-0.195, 0.028, 0.03, 0.02, 0.024], [-0.208, 0.026, 0.012, 0.01, 0.012]];
// 목·머리: [y, rx, rf, rb, cz, w]
const HEADR = [[1.425, 0.058, 0.05, 0.062, 0.02, [B.CHEST, B.NECK, 0.5]], [1.47, 0.055, 0.052, 0.058, 0.013, B.NECK], [1.505, 0.053, 0.054, 0.056, 0.008, [B.NECK, B.HEAD, 0.35]], [1.522, 0.058, 0.086, 0.064, 0.004, [B.NECK, B.HEAD, 0.8]], [1.54, 0.063, 0.093, 0.074, 0.002, B.HEAD], [1.562, 0.068, 0.097, 0.084, 0, B.HEAD], [1.592, 0.073, 0.098, 0.094, 0, B.HEAD], [1.625, 0.0765, 0.095, 0.1, 0, B.HEAD], [1.66, 0.076, 0.094, 0.102, 0, B.HEAD], [1.695, 0.071, 0.086, 0.097, 0.002, B.HEAD], [1.72, 0.058, 0.067, 0.08, 0.004, B.HEAD], [1.735, 0.034, 0.038, 0.048, 0.006, B.HEAD]];
// 헬멧 껍데기: [y, rx, rf, rb]
const HELM = [[1.652, 0.084, 0.104, 0.118], [1.668, 0.09, 0.112, 0.128], [1.705, 0.09, 0.111, 0.134], [1.738, 0.081, 0.096, 0.122], [1.762, 0.062, 0.07, 0.094], [1.777, 0.032, 0.036, 0.05]];
// 손바닥: [y, x, 반두께, 엄지 쪽 반폭, 새끼 쪽 반폭, 뼈]
const PALM = [[0.022, 0, 0.0235, 0.029, 0.028, 2], [0, 0, 0.0195, 0.0275, 0.0265, 3], [-0.03, -0.002, 0.0165, 0.036, 0.034, 3], [-0.062, -0.004, 0.0145, 0.041, 0.039, 3], [-0.09, -0.006, 0.012, 0.0405, 0.039, 3]];
// 손가락: [z, 길이, 반지름], 엄지 경로: [x, y, z, 반지름]
const FING = [[-0.0295, 0.072, 0.0088], [-0.0098, 0.08, 0.009], [0.0098, 0.075, 0.0086], [0.0285, 0.06, 0.0076]];
const THUMB = [[-0.004, -0.018, -0.022, 0.0135], [-0.012, -0.045, -0.043, 0.0125], [-0.022, -0.075, -0.053, 0.0105], [-0.03, -0.098, -0.054, 0.0075]];

function buildBody(v) {
  const f = v.g === 'f', hi = v.hi, J = bindJoints(v.g), b = new HB();
  const sT = hi ? 24 : 10, sL = hi ? 16 : 8, sA = hi ? 14 : 7, sH = hi ? 20 : 10;
  const loose = { roadie: 0.002, runner: 0.005, casual: 0.008, walker: 0.012 }[v.outfit];

  // ---- 몸통 (골반 포함)
  const topHem = v.outfit === 'walker' ? 0.945 : 0.985;
  const wT = y => (y < 0.99 ? B.PELVIS : y < 1.07 ? [B.PELVIS, B.BELLY, sm((y - 0.99) / 0.08)] : y < 1.15 ? B.BELLY : y < 1.25 ? [B.BELLY, B.CHEST, sm((y - 1.15) / 0.1)] : y < 1.44 ? B.CHEST : [B.CHEST, B.NECK, 0.3]);
  const panel = (cs) => (Math.abs(cs) > 0.84 ? Q.TOP2 : Q.TOP);
  b.loft(tubeRings(TY.map((y, k) => [y, ...(f ? TF : TM)[k], k === 6 || k === 9 ? 1 : 0]), {
    hi, hems: [topHem], e: 2.35, w: wT, cz: y => 0.008 + 0.012 * sm((y - 1) / 0.4),
    part: y => (y > topHem ? (v.outfit === 'roadie' && y < 1.37 ? panel : Q.TOP) : Q.BOTTOM),
    grow: y => (y > topHem ? loose * sm((1.43 - y) / 0.12) + 0.002 : 0.001),
  }), sT, {});

  // ---- 다리와 신발
  const hemL = v.legs === 'bib' ? 0.612 : v.legs === 'short' ? 0.725 : 0.108, sockTop = v.legs === 'bib' ? 0.215 : 0.135;
  const wL = y => (y >= 0.56 ? 0 : y >= 0.496 ? [0, 1, sm((0.56 - y) / 0.064)] : y >= 0.425 ? [1, 2, sm((0.496 - y) / 0.071)] : y >= 0.15 ? 2 : [2, 3, 0.7 * sm((0.15 - y) / 0.09)]);
  const legRings = tubeRings(LEG, {
    hi, cx: J.hip[0], hems: v.legs === 'long' ? [hemL] : [hemL, sockTop], w: wL, k: f ? 0.97 : 1,
    part: y => (y > hemL ? Q.BOTTOM : v.legs === 'long' || y < sockTop ? Q.SOCK : Q.SKIN),
    grow: y => (y > hemL ? (v.legs === 'bib' ? 0.003 : v.legs === 'short' ? 0.006 + 0.012 * sm((0.9 - y) / 0.17) : 0.006 + 0.01 * sm((0.56 - y) / 0.2) - 0.004 * sm((0.2 - y) / 0.1)) : y < sockTop ? 0.002 : 0),
  });
  const footIdx = hi ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [0, 1, 3, 5, 7, 8];
  const footRings = footIdx.map(k => FOOT[k]).map(([z, cy, ru, rp, rn]) => ({ c: [J.hip[0], cy, z], u: UX, v: VU, ru, rp, rn, e: 2.5, part: (cs, sn) => (sn < -0.55 ? Q.SOLE : Q.SHOE), w: 3 }));

  // ---- 팔
  const hemA = v.sleeve === 'long' ? 0.862 : 1.262;
  const wA = y => (y >= 1.128 ? 0 : y >= 1.085 ? [0, 1, sm((1.128 - y) / 0.043)] : y >= 1.035 ? [1, 2, sm((1.085 - y) / 0.05)] : y >= 0.875 ? 2 : [2, 3, sm((0.875 - y) / 0.055)]);
  const armRings = tubeRings(ARM, {
    hi, cx: J.sh[0], cz: () => 0.005, hems: [hemA], w: wA, k: f ? 0.86 : 1,
    part: y => (y > hemA ? Q.TOP : Q.SKIN),
    grow: y => (y > hemA ? Math.max(0.002, loose * 0.7) : 0),
  });
  // ---- 손: 손바닥 + 손가락(두 마디 뼈) + 엄지. 바인드에서 손끝 -Y, 손바닥은 몸 쪽(-X), 엄지는 앞(-Z)
  const W = J.wr, hs = J.hs, gl = v.gloves, hp = (x, y, z) => [W[0] + x * hs, W[1] + y * hs, W[2] + z * hs];
  const palmRings = (hi ? PALM : [PALM[0], PALM[1], PALM[3], PALM[4]]).map(([y, x, ru, rp, rn, w]) => ({ c: hp(x, y, 0), ru: ru * hs, rp: rp * hs, rn: rn * hs, e: 2.4, part: gl ? Q.GLOVE : Q.SKIN, w }));
  const dA = (a, l) => [-Math.sin(a) * l, -Math.cos(a) * l];
  const fingerPath = (Lf, n) => {   // 바인드에서 살짝 굽힌 손가락 (xy 평면)
    const a = dA(0.2, 0.45 * Lf), c = dA(0.5, 0.3 * Lf), d = dA(0.8, 0.2 * Lf);
    const P0 = [KNU[0] - a[0] * 0.25, KNU[1] - a[1] * 0.25], P2 = [KNU[0] + a[0], KNU[1] + a[1]], P3 = [P2[0] + c[0], P2[1] + c[1]], P4 = [P3[0] + d[0], P3[1] + d[1]];
    return n === 5 ? [P0, [KNU[0] + a[0] * 0.5, KNU[1] + a[1] * 0.5], P2, P3, P4] : [P0, P2, P4];
  };
  const FW = [3, 4, [4, 5, 0.5], 5, 5], FT = [1.05, 1, 0.97, 0.9, 0.76];
  const fingers = hi
    ? FING.map(([z, Lf, r]) => ({ seg: 6, cap: r * 0.5 * hs, rings: pathRings(fingerPath(Lf, 5).map(p => hp(p[0], p[1], z)), [0, 0, 1], k => [r * hs * FT[k], r * hs * FT[k]], k => (gl && k < 2 ? Q.GLOVE : Q.SKIN), k => FW[k]) }))
    : [{ seg: 6, cap: 0.004, rings: pathRings(fingerPath(0.074, 3).map(p => hp(p[0], p[1], 0)), [0, 0, 1], k => [[0.039, 0.038, 0.03][k] * hs, [0.0095, 0.009, 0.007][k] * hs], k => (gl && k < 1 ? Q.GLOVE : Q.SKIN), k => [3, [4, 5, 0.5], 5][k], 2.6) }];
  const thumbRings = pathRings(THUMB.map(p => hp(p[0], p[1], p[2])), [1, 0, 0], k => [THUMB[k][3] * hs, THUMB[k][3] * hs], k => (gl && k < 2 ? Q.GLOVE : Q.SKIN), 3);

  for (const side of [1, -1]) {
    const lb = side > 0 ? [B.THIGH_R, B.KNEE_R, B.SHIN_R, B.FOOT_R] : [B.THIGH_L, B.KNEE_L, B.SHIN_L, B.FOOT_L];
    const ab = side > 0 ? [B.UARM_R, B.ELB_R, B.FARM_R, B.HAND_R, B.FING1_R, B.FING2_R] : [B.UARM_L, B.ELB_L, B.FARM_L, B.HAND_L, B.FING1_L, B.FING2_L];
    b.loft(legRings, sL, { mx: side, bones: lb });
    b.loft(footRings, hi ? 12 : 7, { mx: side, bones: lb });
    b.loft(armRings, sA, { mx: side, bones: ab });
    b.loft(palmRings, hi ? 10 : 6, { mx: side, bones: ab, capB: 0.004 });
    for (const fg of fingers) b.loft(fg.rings, fg.seg, { mx: side, bones: ab, capB: fg.cap });
    b.loft(thumbRings, hi ? 6 : 4, { mx: side, bones: ab, capB: 0.004 });
  }

  // ---- 목과 머리
  const hairLine = y => (cs, sn) => (y > (sn > 0.45 ? 1.682 : sn > -0.3 ? 1.648 : 1.558) ? Q.HAIR : Q.SKIN);
  const hg = { [Q.HAIR]: f ? 1.09 : 1.06 };
  b.loft(HEADR.map(([y, rx, rf, rb, cz, w]) => ({ c: [0, y, cz], ru: rx, rp: rf, rn: rb, e: 2.1, part: y > 1.55 ? hairLine(y) : Q.SKIN, w, grow: hg })), sH, { capB: 0.006 });
  const HD = B.HEAD;
  b.loft(pathRings([[0, 1.603, -0.086], [0, 1.6, -0.106], [0, 1.598, -0.117]], UX, k => [[0.016, 0.03, 0.008], [0.0095, 0.012, 0.006], [0.004, 0.004, 0.003]][k], Q.SKIN, HD), hi ? 6 : 4, {});   // 코
  if (hi) for (const side of [1, -1]) b.loft(pathRings([[0.072, 1.613, 0.012], [0.084, 1.615, 0.016], [0.088, 1.615, 0.018]], [0, 0, 1], k => [[0.016, 0.028], [0.012, 0.024], [0.005, 0.01]][k], Q.SKIN, HD), 8, { mx: side });   // 귀
  // 얼굴 면을 따라 놓는 납작한 조각 (눈·눈썹·입)
  const fn = [Math.sin(0.5), 0, -Math.cos(0.5)], fu = [Math.cos(0.5), 0, Math.sin(0.5)];
  const patchRings = (c, n, u, r, part, mul) => pathRings([-0.004, 0.0011, 0.0015].map(t => [c[0] + n[0] * t, c[1] + n[1] * t, c[2] + n[2] * t]), u, k => r[k], part, HD).map(g => ({ ...g, mul }));
  if (v.glasses) {
    const gx = [-0.077, -0.056, -0.03, 0, 0.03, 0.056, 0.077], gz = [-0.05, -0.082, -0.0975, -0.1015, -0.0975, -0.082, -0.05], gh = [0.012, 0.019, 0.02, 0.014, 0.02, 0.019, 0.012];
    b.loft(pathRings(gx.map((x, k) => [x, 1.628, gz[k]]), [0, 1, 0], k => [gh[k], 0.005], Q.LENS, HD, 2.6), hi ? 8 : 4, {});
    if (hi) for (const side of [1, -1]) b.loft(pathRings([[0.077, 1.631, -0.05], [0.08, 1.634, -0.01], [0.079, 1.632, 0.025]], [0, 1, 0], () => [0.004, 0.0025], Q.ACCENT, HD), 4, { mx: side });
  } else for (const side of [1, -1]) {
    b.loft(patchRings([0.031, 1.628, -0.0872], fn, fu, [[0.0115, 0.0052], [0.0105, 0.0046], [0.004, 0.0018]], Q.ACCENT, 1), 6, { mx: side });      // 눈
    if (hi) b.loft(patchRings([0.032, 1.6475, -0.0868], fn, fu, [[0.0145, 0.0028], [0.0135, 0.0023], [0.005, 0.001]], Q.HAIR, 1), 6, { mx: side });   // 눈썹
  }
  if (hi) b.loft(patchRings([0, 1.571, -0.0968], [0, 0, -1], UX, [[0.0175, 0.0034], [0.016, 0.0028], [0.006, 0.001]], Q.SKIN, 0.62), 6, {});   // 입
  const tilt = (a, py, pz) => (x, y, z) => { const c = Math.cos(a), s = Math.sin(a), dy = y - py, dz = z - pz; return [x, py + dy * c - dz * s, pz + dy * s + dz * c]; };
  if (v.helmet) {
    const hx = tilt(0.16, 1.66, 0), hz = 0.012, e = 2.2;
    b.loft(HELM.map(([y, rx, rf, rb], k) => ({ c: [0, y, hz], ru: rx, rp: rf, rn: rb, e, w: HD, part: hi ? Q.HELMET : (cs, sn, j) => (k >= 1 && k <= 4 && j % 3 === 1 ? Q.ACCENT : Q.HELMET) })), sH, { capB: 0.004, xf: hx });
    if (hi) {   // 통풍구: 껍데기 자오선을 따라 얹은 어두운 띠
      const surf = (t, th) => {
        const k = Math.min(HELM.length - 2, Math.floor(t)), q = t - k, A = HELM[k], C = HELM[k + 1], cs = Math.cos(th), sn = Math.sin(th), ex = 2 / e;
        const rx = lerp(A[1], C[1], q), rz = sn >= 0 ? lerp(A[2], C[2], q) : lerp(A[3], C[3], q);
        const p = [Math.sign(cs) * Math.pow(Math.abs(cs), ex) * rx, lerp(A[0], C[0], q), hz - Math.sign(sn) * Math.pow(Math.abs(sn), ex) * rz];
        const dx = p[0], dy = p[1] - 1.69, dz = p[2] - hz, l = Math.hypot(dx, dy, dz) || 1;
        return [p[0] + dx / l * 0.0015, p[1] + dy / l * 0.0015, p[2] + dz / l * 0.0015];
      };
      const vr = [[0.004, 0.002], [0.0078, 0.003], [0.0085, 0.003], [0.007, 0.003], [0.0035, 0.002]];
      for (const deg of [90, 57, 123, 270, 237, 303]) {
        const th = deg * Math.PI / 180;
        b.loft(pathRings([1.3, 2, 3, 3.9, 4.5].map(t => surf(t, th)), [-Math.sin(th), 0, -Math.cos(th)], k => vr[k], Q.ACCENT, HD), 4, { xf: hx });
      }
    }
  } else if (v.cap) {
    const CR = [[1.655, 0.082, 0.1, 0.108], [1.69, 0.081, 0.096, 0.106], [1.722, 0.068, 0.078, 0.09], [1.744, 0.04, 0.045, 0.055]];
    b.loft(CR.map(([y, rx, rf, rb]) => ({ c: [0, y, 0.004], ru: rx, rp: rf, rn: rb, e: 2.1, w: HD, part: Q.HELMET })), sH, { capB: 0.004, xf: tilt(0.1, 1.66, 0) });
    b.loft([1.676, 1.67].map(y => ({ c: [0, y, -0.088], ru: 0.074, rp: 0.088, rn: 0.02, e: 2.4, w: HD, part: Q.HELMET })), hi ? 12 : 6, { xf: tilt(-0.1, 1.672, -0.09) });   // 챙
  }
  if (v.hair === 'bob') {
    const BR = [[1.65, 0.082, 0.03, 0.064, HD], [1.57, 0.087, 0.028, 0.068, HD], [1.5, 0.085, 0.022, 0.064, [B.HEAD, B.NECK, 0.6]], [1.452, 0.07, 0.016, 0.05, [B.NECK, B.CHEST, 0.5]]];
    b.loft(BR.map(([y, rx, rf, rb, w]) => ({ c: [0, y, 0.046], ru: rx, rp: rf, rn: rb, e: 2.2, w, part: Q.HAIR })), hi ? 12 : 6, {});
  } else if (v.hair === 'pony') {
    b.loft(pathRings([[0, 1.672, 0.096], [0, 1.64, 0.14], [0, 1.57, 0.162], [0, 1.49, 0.158], [0, 1.455, 0.152]], UX, k => [[0.026, 0.026], [0.03, 0.028], [0.027, 0.024], [0.019, 0.016], [0.008, 0.007]][k], Q.HAIR, k => (k < 2 ? HD : [B.HEAD, B.NECK, 0.3])), hi ? 8 : 5, {});
  }

  const n = b.count, uv = new Float32Array(n * 2);
  for (let k = 0; k < n; k++) uv[k * 2] = HRM[b.pid[k]];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(b.si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(b.sw, 4));
  geo.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(b.i, 1) : new THREE.Uint16BufferAttribute(b.i, 1));
  geo.computeVertexNormals();
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.6);
  return { geo, pid: Uint8Array.from(b.pid), mul: Float32Array.from(b.mul), J, tris: b.i.length / 3 };
}

const MODELS = new Map();
function getBody(v) {
  const k = [v.g, v.hi ? 1 : 0, v.outfit, v.helmet ? 1 : 0, v.cap ? 1 : 0, v.glasses ? 1 : 0, v.hair, v.sleeve, v.legs, v.gloves ? 1 : 0].join('|');
  if (!MODELS.has(k)) MODELS.set(k, buildBody(v));
  return MODELS.get(k);
}

// ---------------------------------------------------------------- 색
const SKINS = [0xe7b896, 0xdcaa86, 0xd09c78, 0xe2b08e, 0xc98f6c], HAIRS = [0x0d0b0a, 0x14100d, 0x1d1510, 0x2a1c12, 0x3b2a1b];
const PAL = {
  roadie: { top: [0xd9261c, 0x1565c0, 0xf2f2f2, 0x14171b, 0xf5b301, 0x0f9d58, 0xe85d04, 0x7b1fa2, 0x00a6c7, 0xff4f9a], top2: [0x111214, 0xf2f2f2, 0x111214], bottom: [0x0e0e10, 0x0e0e10, 0x15171c], shoes: [0xeeeeee, 0x111113, 0xd9261c, 0xf5d400], sock: [0xf4f4f4, 0x111113, 0xf5d400, 0xf4f4f4], helmet: [0xf2f2f2, 0x111214, 0xd9261c, 0xf5c400, 0x1565c0, 0x2a2d31], glove: [0x111113] },
  casual: { top: [0xf0f0f0, 0x23262b, 0x6d7b8d, 0x9aa37f, 0xc6b79b, 0x30475e, 0xb23b3b, 0xe8d8c3, 0x4f6d7a, 0x8fb7d9], top2: [0x23262b], bottom: [0x2b3a55, 0x1a1c20, 0x8b7d6b, 0x3d4f39, 0x44546a], shoes: [0xf3f3f3, 0x222326, 0x8a4b2a, 0xd8d8d8], sock: [0xf4f4f4, 0x222326], helmet: [0x2a2d31, 0xe8e8e8, 0x3a5a8c, 0xb9b3a7, 0x1d1f22], glove: [0x222326] },
  runner: { top: [0xff4f4f, 0x00c2a8, 0xf5d400, 0xffffff, 0x1e88e5, 0xff7ad9, 0x15171a, 0xff8a00], top2: [0x15171a], bottom: [0x101114, 0x1a2540, 0x101114], shoes: [0xff5a36, 0x39d353, 0xf5d400, 0xf3f3f3, 0x2196f3], sock: [0xf4f4f4, 0x111113], helmet: [0xf4f4f4, 0x15171a, 0xff4f4f, 0x1e88e5], glove: [0x111113] },
  walker: { top: [0x5b6b5a, 0x7a6f66, 0x2f3e4e, 0x8f3b3b, 0xb9b3a7, 0x3f4a59, 0x6b4f3a, 0x93a3b1, 0xc7a4b0], top2: [0x2f3e4e], bottom: [0x26282c, 0x4a4f57, 0x6b6257, 0x2b3a55, 0x1c1d20], shoes: [0x1f2023, 0xe6e6e6, 0x5a4636, 0x3a3f4a], sock: [0x2a2a2d, 0xf0f0f0], helmet: [0x222326, 0xbfb8a8, 0x4d5a6b, 0xe9e2d0, 0x7a2f2f], glove: [0x222326] },
};
function humanPalette(outfit, r, c = {}) {
  const pick = a => a[(r() * a.length) | 0], S = PAL[outfit], pal = [];
  pal[Q.SKIN] = sRGB(c.skin ?? pick(SKINS)); pal[Q.HAIR] = sRGB(c.hair ?? pick(HAIRS));
  pal[Q.TOP] = sRGB(c.top ?? pick(S.top)); pal[Q.TOP2] = sRGB(c.top2 ?? pick(S.top2)); pal[Q.BOTTOM] = sRGB(c.bottom ?? pick(S.bottom));
  pal[Q.SHOE] = sRGB(c.shoes ?? pick(S.shoes)); pal[Q.SOLE] = sRGB(c.sole ?? (r() < 0.5 ? 0xe4e4e0 : 0x18181a)); pal[Q.SOCK] = sRGB(c.socks ?? pick(S.sock));
  pal[Q.HELMET] = sRGB(c.helmet ?? pick(S.helmet)); pal[Q.ACCENT] = sRGB(0x0c0c0e); pal[Q.GLOVE] = sRGB(c.gloves ?? pick(S.glove)); pal[Q.LENS] = sRGB(c.lens ?? 0x0b0d12);
  return pal;
}

// ---------------------------------------------------------------- 인스턴스
// 걸음새: duty = 디딤 비율, w1/w2 = 뒤꿈치 닿기 끝 / 뒤꿈치 들기 시작(디딤 구간 안 비율), strike/off = 닿을 때·뗄 때 발 기울기
const WALK = { duty: 0.62, w1: 0.16, w2: 0.5, strike: -0.3, off: 1.0, offPow: 2.2, lift: 0.055, drop: 0.022, bob: 0.012, bobPh: 0.17, lean: 0.06, arm: 0.42, elbow: 0.22, elbowSw: 0.3, pYaw: 0.1, cYaw: 0.12, sway: 0.018, pRoll: 0.045, stepW: 0.082, zShift: 0.1, stride: 1.32, curl: 0.3, run: 0 };
const RUN = { duty: 0.36, w1: 0.12, w2: 0.35, strike: -0.1, off: 1.05, offPow: 1.6, lift: 0.27, drop: 0.055, bob: 0.03, bobPh: 0, lean: 0.17, arm: 0.8, elbow: 1.35, elbowSw: 0.25, pYaw: 0.16, cYaw: 0.22, sway: 0.008, pRoll: 0.03, stepW: 0.04, zShift: 0.16, stride: 2.2, curl: 1.1, run: 1 };
const OUTFITS = ['roadie', 'casual', 'runner', 'walker'];

function setBasis(m, o, x, y, z, sc) {
  m.set(x.x * sc.x, y.x * sc.y, z.x * sc.z, o.x, x.y * sc.x, y.y * sc.y, z.y * sc.z, o.y, x.z * sc.x, y.z * sc.y, z.z * sc.z, o.z, 0, 0, 0, 1);
}

/**
 * 사람 한 명.
 * opts = { seed, height, build = 1, gender: 'm'|'f', outfit: 'roadie'|'casual'|'runner'|'walker', helmet: bool,
 *          colors: { skin, hair, top, top2, bottom, shoes, sole, socks, helmet, gloves, lens }, lod: 'hi'|'lo' }
 */
export function makeHuman(opts = {}) {
  const seed = opts.seed ?? 1, r = rng(seed * 131 + 17);
  const g = opts.gender === 'f' ? 'f' : 'm', outfit = OUTFITS.includes(opts.outfit) ? opts.outfit : 'casual', lod = opts.lod === 'lo' ? 'lo' : 'hi';
  const helmet = opts.helmet ?? (outfit === 'roadie'), r1 = r(), r2 = r(), r3 = r(), r4 = r();
  const variant = {
    g, hi: lod === 'hi', outfit, helmet,
    cap: !helmet && r1 < (outfit === 'runner' ? 0.6 : outfit === 'walker' ? 0.45 : 0.3),
    glasses: outfit === 'roadie' || r2 < 0.25,
    hair: g === 'f' ? (outfit === 'roadie' || outfit === 'runner' || r3 < 0.5 ? 'pony' : 'bob') : 'short',
    sleeve: outfit === 'walker' ? 'long' : outfit === 'casual' && r3 < 0.45 ? 'long' : 'short',
    legs: outfit === 'roadie' ? 'bib' : outfit === 'runner' ? 'short' : outfit === 'walker' ? 'long' : r4 < 0.65 ? 'long' : 'short',
    gloves: outfit === 'roadie',
  };
  const M = getBody(variant), J = M.J;
  const height = opts.height ?? (g === 'f' ? 1.62 : 1.74), build = opts.build ?? 1;
  const s = height / REF, sh = Math.pow(s, 0.6), bl = 0.3 + 0.7 * build;
  let pal = humanPalette(outfit, r, opts.colors);

  // 도형: 공유 속성 + 인스턴스 색
  const geo = new THREE.BufferGeometry(), nv = M.pid.length;
  for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) geo.setAttribute(k, M.geo.attributes[k]);
  geo.setIndex(M.geo.index); geo.boundingSphere = M.geo.boundingSphere;
  const col = new THREE.BufferAttribute(new Float32Array(nv * 3), 3);
  const paint = () => { for (let k = 0; k < nv; k++) { const c = pal[M.pid[k]], m = M.mul[k]; col.array[k * 3] = c[0] * m; col.array[k * 3 + 1] = c[1] * m; col.array[k * 3 + 2] = c[2] * m; } col.needsUpdate = true; };
  paint(); geo.setAttribute('color', col);

  const bones = [];
  for (let k = 0; k < NB; k++) { const bn = new THREE.Bone(); bn.matrixAutoUpdate = false; bones.push(bn); }
  const skeleton = new THREE.Skeleton(bones, J.bind.map(p => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2])));
  const mesh = new THREE.SkinnedMesh(geo, sharedMat());
  for (const bn of bones) mesh.add(bn);
  mesh.bind(skeleton, new THREE.Matrix4());
  mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;

  // 치수 (키·체격 반영)
  const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const sub = (a, c) => V3(a[0] - c[0], a[1] - c[1], a[2] - c[2]);
  const scT = V3(s * build, s, s * (0.4 + 0.6 * build)), scL = V3(s * bl, s, s * bl), scN = V3(s * (0.5 + 0.5 * build), s, s * (0.5 + 0.5 * build)), scH = V3(sh, sh, sh), scE = V3(s, s, s);
  const oBelly = sub(J.belly, J.pelvis), oChest = sub(J.chest, J.belly), oNeck = sub(J.neck, J.chest), oHead = sub(J.head, J.neck);
  const oShR = sub(J.sh, J.chest), oShL = oShR.clone(); oShL.x *= -1;
  const oHipR = sub(J.hip, J.pelvis), oHipL = oHipR.clone(); oHipL.x *= -1;
  const oSit = V3(0, -0.092, 0.03), oEye = V3(0, 0.042, -0.092), oHeadC = V3(0, 0.075, 0.005);
  const hs = s * J.hs, kX = KNU[0] * hs, kY = KNU[1] * hs, pX = (PIPJ[0] - KNU[0]) * hs, pY = (PIPJ[1] - KNU[1]) * hs;
  const L = { thigh: (J.hip[1] - J.kn[1]) * s, shin: (J.kn[1] - J.an[1]) * s, uarm: (J.sh[1] - J.el[1]) * s, farm: (J.el[1] - J.wr[1]) * s, torso: 0.46 * s, ankle: J.an[1] * s, ball: 0.12 * s, toe: 0.15 * s, heel: 0.055 * s, hipY: J.hip[1] * s };
  const legMax = 0.992 * (L.thigh + L.shin);

  // 스크래치
  const Hc = V3(), pB = V3(), pC = V3(), pN = V3(), pH = V3(), shR = V3(), shL = V3(), hipR = V3(), hipL = V3(), headC = V3();
  const qp = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), qn = new THREE.Quaternion(), qh = new THREE.Quaternion(), eu = new THREE.Euler();
  const mkF = () => ({ x: V3(), y: V3(), z: V3() }), F1 = mkF(), F2 = mkF(), F3 = mkF(), F4 = mkF(), F5 = mkF(), F6 = mkF();
  const IK = { mid: V3(), end: V3(), perp: V3(), reach: 0 }, dv = V3(), t0 = V3(), t1 = V3(), t2 = V3(), pole = V3(), pf = V3();
  const wrR = V3(), wrL = V3(), haR = V3(), haL = V3(), thR = V3(), thL = V3(), wm = V3(), palm = V3(), ff = V3(), fu = V3(), ankle = V3(), el = V3(), wr = V3(), dU = V3(), dF = V3(), h1 = V3(), h2 = V3();
  const FR = { p: V3(), tau: 0 }, FL = { p: V3(), tau: 0 }, FA = { p: V3(), tau: 0 }, FB = { p: V3(), tau: 0 };
  const A = { p: [0, 0, 0], b: [0, 0, 0], c: [0, 0, 0], n: [0, 0, 0], h: [0, 0, 0] };
  const POLE_UP = V3(0, 1, 0.25);

  const setQ = (q, a) => q.setFromEuler(eu.set(-a[1], a[0], a[2], 'YXZ'));
  const child = (out, o, q, sc, off) => out.copy(off).multiply(sc).applyQuaternion(q).add(o);
  const comp = (k, o, q, sc) => { bones[k].matrix.compose(o, q, sc); bones[k].matrixWorldNeedsUpdate = true; };
  const put = (k, o, F, sc) => { setBasis(bones[k].matrix, o, F.x, F.y, F.z, sc); bones[k].matrixWorldNeedsUpdate = true; };
  const set3 = (a, x, y, z) => { a[0] = x; a[1] = y; a[2] = z; };

  // 골반(Hc) → 머리 사슬. A 의 각은 메시 로컬 기준 절대 각 [yaw, pitch(+ = 앞으로 숙임), roll(+ = 왼쪽으로 기울임)]
  function torso() {
    setQ(qp, A.p); comp(B.PELVIS, Hc, qp, scT);
    child(pB, Hc, qp, scT, oBelly); setQ(qb, A.b); comp(B.BELLY, pB, qb, scT);
    child(pC, pB, qb, scT, oChest); setQ(qc, A.c); comp(B.CHEST, pC, qc, scT);
    child(pN, pC, qc, scT, oNeck); setQ(qn, A.n); comp(B.NECK, pN, qn, scN);
    child(pH, pN, qn, scN, oHead); setQ(qh, A.h); comp(B.HEAD, pH, qh, scH);
    child(shR, pC, qc, scT, oShR); child(shL, pC, qc, scT, oShL);
    child(hipR, Hc, qp, scT, oHipR); child(hipL, Hc, qp, scT, oHipL);
    child(api.eye, pH, qh, scH, oEye); child(headC, pH, qh, scH, oHeadC);
  }
  // 두 마디 IK: a → (mid) → c
  function ik2(a, c, l1, l2, pl) {
    dv.subVectors(c, a); const d = dv.length() || 1e-6;
    const dc = clamp(d, Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);
    dv.multiplyScalar(1 / d);
    const x = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    IK.perp.copy(pl).addScaledVector(dv, -pl.dot(dv));
    if (IK.perp.lengthSq() < 1e-10) IK.perp.set(0, 0, -1).addScaledVector(dv, dv.z);
    IK.perp.normalize();
    IK.mid.copy(a).addScaledVector(dv, x).addScaledVector(IK.perp, h);
    IK.end.copy(a).addScaledVector(dv, dc);
    IK.reach = d / (l1 + l2);
  }
  // 분절 좌표계: 바인드에서 팔다리 축은 -Y(근위→원위), 앞은 -Z
  function frame(F, a, c, hint) {
    F.y.subVectors(a, c).normalize();
    F.z.copy(hint).addScaledVector(F.y, -hint.dot(F.y));
    if (F.z.lengthSq() < 1e-10) F.z.set(0.01, 0, -1).addScaledVector(F.y, F.y.z);
    F.z.normalize().negate();
    F.x.crossVectors(F.y, F.z);
  }
  function mid(F, P, R) { F.y.addVectors(P.y, R.y).normalize(); F.x.addVectors(P.x, R.x); F.z.crossVectors(F.x, F.y).normalize(); F.x.crossVectors(F.y, F.z); }
  function rotZ(out, F, a) { const c = Math.cos(a), sn = Math.sin(a); out.x.copy(F.x).multiplyScalar(c).addScaledVector(F.y, sn); out.y.copy(F.y).multiplyScalar(c).addScaledVector(F.x, -sn); out.z.copy(F.z); }

  function leg(side, hip, an, fwd, up, pl) {
    const K = side > 0 ? B.THIGH_R : B.THIGH_L;
    ik2(hip, an, L.thigh, L.shin, pl);
    frame(F1, hip, IK.mid, IK.perp); put(K, hip, F1, scL);
    frame(F2, IK.mid, IK.end, IK.perp); put(K + 2, IK.mid, F2, scL);
    mid(F3, F1, F2); put(K + 1, IK.mid, F3, scL);
    F4.z.copy(fwd).normalize().negate(); F4.y.copy(up).addScaledVector(F4.z, -up.dot(F4.z)).normalize(); F4.x.crossVectors(F4.y, F4.z);
    put(K + 3, IK.end, F4, scE);
  }
  // 손과 손가락: F = 손 좌표계, c1/c2 = 손허리·가운데 마디를 손바닥 쪽으로 굽히는 각
  function hand(side, w, F, c1, c2) {
    const K1 = side > 0 ? B.FING1_R : B.FING1_L;
    put(side > 0 ? B.HAND_R : B.HAND_L, w, F, scE);
    pf.copy(w).addScaledVector(F.x, side * kX).addScaledVector(F.y, kY);
    rotZ(F5, F, -side * c1); put(K1, pf, F5, scE);
    pf.addScaledVector(F5.x, side * pX).addScaledVector(F5.y, pY);
    rotZ(F6, F, -side * (c1 + c2)); put(K1 + 1, pf, F6, scE);
  }
  // 팔 (어깨·팔꿈치·손목이 정해진 뒤): hU/hF = 상완·전완의 앞 방향, hf = 손 좌표계(없으면 전완을 그대로 잇는다)
  function armFK(side, sh, e, w, hU, hF, hf, c1, c2) {
    const K = side > 0 ? B.UARM_R : B.UARM_L;
    frame(F1, sh, e, hU); put(K, sh, F1, scL);
    frame(F2, e, w, hF); put(K + 2, e, F2, scL);
    mid(F3, F1, F2); put(K + 1, e, F3, scL);
    hand(side, w, hf || F2, c1, c2);
  }
  // 손 좌표계: 바인드에서 손 축 -Y(손목→손끝), 엄지 -Z
  function handFrame(F, axis, thumb) { F.y.copy(axis).normalize().negate(); F.z.copy(thumb).addScaledVector(F.y, -thumb.dot(F.y)).normalize().negate(); F.x.crossVectors(F.y, F.z); }
  function armIK(side, sh, w, axis, thumb, pl, c1, c2) {
    ik2(sh, w, L.uarm, L.farm, pl);
    el.copy(IK.mid); wr.copy(IK.end);
    h1.copy(IK.perp).negate(); h2.copy(h1).addScaledVector(t0.copy(thumb).normalize(), 1);
    handFrame(F4, axis, thumb);
    armFK(side, sh, el, wr, h1, h2, F4, c1, c2);
  }
  // 걷기·달리기처럼 어깨에서 흔드는 팔: a = 앞으로 드는 각, bend = 팔꿈치 굽힘, out = 옆으로 벌림
  function armSwing(side, a, bend, out, inF, curl) {
    const sh = side > 0 ? shR : shL;
    dU.set(side * out, -Math.cos(a), -Math.sin(a)).normalize();
    dF.set(side * out * 0.4 - side * inF, -Math.cos(a + bend), -Math.sin(a + bend)).normalize();
    el.copy(sh).addScaledVector(dU, L.uarm); wr.copy(el).addScaledVector(dF, L.farm);
    h1.set(0, Math.sin(a), -Math.cos(a)); h2.set(-side * (0.15 + inF), Math.sin(a + bend), -Math.cos(a + bend));
    armFK(side, sh, el, wr, h1, h2, null, curl, curl * 1.15);
  }

  // 디딤 구간 w(0→1)의 발목 위치와 발 피치(앞코가 내려가면 +)
  function stancePose(G, SL, w, x, out) {
    const half = G.duty * SL / 2, z = G.zShift * s - half + 2 * half * w, aH = L.ankle;
    let tau = 0;
    if (w < G.w1) tau = G.strike * (1 - w / G.w1); else if (w > G.w2) tau = G.off * Math.pow((w - G.w2) / (1 - G.w2), G.offPow);
    const c = Math.cos(tau), sn = Math.sin(tau);
    if (tau < 0) out.p.set(x, c * aH - sn * L.heel, z + L.heel - sn * aH - c * L.heel);      // 뒤꿈치를 축으로
    else out.p.set(x, c * aH + sn * L.toe, z - L.toe - sn * aH + c * L.toe);                 // 앞꿈치를 축으로
    out.tau = tau;
  }
  function gaitFoot(G, SL, u, x, out) {
    if (u < G.duty) return stancePose(G, SL, u / G.duty, x, out);
    const w = (u - G.duty) / (1 - G.duty);
    stancePose(G, SL, 1, x, FA); stancePose(G, SL, 0, x, FB);
    out.p.lerpVectors(FA.p, FB.p, sm(w));
    out.p.y += G.lift * s * Math.sin(Math.PI * Math.pow(w, 0.8));
    out.tau = lerp(FA.tau, FB.tau, sm((w - 0.1) / 0.8)) + (G.run ? 0.35 * Math.sin(Math.PI * w) : 0);
  }
  // 다리가 다 펴지지 않는 골반 최대 높이
  const hipMax = F => F.p.y + Math.sqrt(Math.max(0.04, legMax * legMax - F.p.z * F.p.z));
  function gait(ph, G, o) {
    const SL = o.stride ?? G.stride * s, k = o.armSwing ?? 1, c1 = Math.cos(ph), mid0 = Math.PI * G.duty, cm = Math.cos(ph - mid0);
    const uR = ((ph / TAU) % 1 + 1) % 1, uL = (uR + 0.5) % 1, lean = G.lean + (o.lean || 0), look = o.look || 0;
    gaitFoot(G, SL, uR, G.stepW * s, FR); gaitFoot(G, SL, uL, -G.stepW * s, FL);
    let y = L.hipY - G.drop * s - G.bob * s * Math.cos(2 * (ph - (G.run ? mid0 : G.bobPh)));
    y = smin(y, hipMax(FR), 0.012 * s); y = smin(y, hipMax(FL), 0.012 * s);
    Hc.set(G.sway * s * cm, y, 0);
    set3(A.p, G.pYaw * c1, lean * 0.4, G.pRoll * cm); set3(A.b, 0, lean * 0.8, G.pRoll * 0.3 * cm);
    set3(A.c, -G.cYaw * c1, lean * 1.1, -G.pRoll * 0.4 * cm); set3(A.n, -G.cYaw * 0.4 * c1 + look * 0.4, lean * 0.4, 0); set3(A.h, look, -0.02, 0);
    torso();
    for (const side of [1, -1]) {
      const F = side > 0 ? FR : FL, c = Math.cos(F.tau), sn = Math.sin(F.tau);
      ff.set(side * 0.1, -sn, -c).normalize(); fu.set(0, c, -sn);
      leg(side, side > 0 ? hipR : hipL, F.p, ff, fu, pole.set(side * 0.12, 0.1, -1));
      const a = -side * c1 * G.arm * k, fw = Math.max(0, a / G.arm);
      armSwing(side, a + lean * 0.5, G.elbow + G.elbowSw * (G.run ? a / G.arm : fw), 0.09 + (G.run ? 0.06 : 0), G.run ? 0.3 * (0.4 + fw) : 0.06 * fw, G.curl);
    }
  }

  let ownMat = null, hidden = false, hideR = 0.2, hideDrop = 0; const hide = new THREE.Vector4(0, 0, 0, 0), wv = V3();
  const api = {
    mesh, bones, height, gender: g, outfit, lod, tris: M.tris,
    eye: V3(0, height * 0.935, -0.09),      // 마지막 포즈 기준 눈 위치 (mesh 로컬)
    footPitchL: 0, footPitchR: 0,           // 마지막 라이딩 포즈의 발 기울기 → bike.setPedalPitch 에 넘길 수 있다

    /**
     * 라이딩. an = bike.anchors() (같은 로컬 공간). o = { crank, tuck 0..1, look, lean, effort 0..1, stand 0..1 }
     * 엉덩이는 안장, 손은 그립, 발볼은 페달 윗면에 붙는다.
     */
    poseRide(an, o = {}) {
      const crank = o.crank || 0, tuck = o.tuck ?? 0.5, look = o.look || 0, effort = o.effort || 0, stand = o.stand || 0;
      const bar = an.grip === 'bar', roll = (o.lean || 0) + effort * 0.045 * Math.sin(crank);
      for (const side of [1, -1]) {
        const w = side > 0 ? wrR : wrL, gp = side > 0 ? an.gripR : an.gripL, ax = side > 0 ? haR : haL, th = side > 0 ? thR : thL;
        if (bar) {   // 그립을 위에서 감싸 쥔다: 엄지 쪽이 자전거 안쪽, 손 축은 그립 축에 수직
          const gd = side > 0 ? an.gripDirR : an.gripDirL;
          if (gd) th.copy(gd).negate(); else th.set(-side, 0, 0);
          ax.set(0, -0.3, -1); ax.addScaledVector(th, -ax.dot(th)).normalize();
          palm.set(-side * 0.0315, -0.072, 0);
        } else {     // 후드 위에 손아귀를 얹는다: 손바닥이 안쪽·아래를 본다
          ax.set(-side * 0.03, -0.33, -1).normalize(); th.set(-side * 0.77, 0.64, 0); palm.set(-side * 0.012, -0.055, -0.022);
        }
        handFrame(F4, ax, th);
        w.copy(gp).addScaledVector(F4.x, -palm.x * hs).addScaledVector(F4.y, -palm.y * hs).addScaledVector(F4.z, -palm.z * hs);
      }
      wm.addVectors(wrR, wrL).multiplyScalar(0.5);
      // 상체 숙임: 엉덩이→손목을 (몸통, 팔) 두 마디로 보고 어깨 위치를 푼다
      const armLen = (L.uarm + L.farm) * lerp(0.975, 0.86, tuck), phiMin = bar ? 0.1 : 0.22;
      let phi = 0.6, php = 0.35;
      for (let it = 0; it < 2; it++) {
        set3(A.p, 0, php, 0); setQ(qp, A.p);
        Hc.copy(oSit).multiply(scT).applyQuaternion(qp).negate().add(an.saddle);
        Hc.y += stand * (0.1 + 0.015 * Math.cos(2 * crank)) * s; Hc.z -= stand * 0.15 * s;
        ik2(Hc, wm, L.torso, armLen, POLE_UP);
        phi = clamp(Math.atan2(Hc.z - IK.mid.z, IK.mid.y - Hc.y), phiMin, 1.3);
        php = 0.5 * phi + 0.05;
      }
      set3(A.p, 0, php, roll * 0.25); set3(A.b, 0, 0.92 * phi, roll * 0.6); set3(A.c, look * 0.12, 1.18 * phi + 0.05 * tuck, roll);
      set3(A.n, look * 0.45, 0.6 * phi, roll * 0.3); set3(A.h, look, 0.24 * phi - 0.03, 0);
      torso();
      for (const side of [1, -1]) {
        armIK(side, side > 0 ? shR : shL, side > 0 ? wrR : wrL, side > 0 ? haR : haL, side > 0 ? thR : thL, pole.set(side * 0.55, -0.8, 0.3), bar ? 1.2 : 0.8, bar ? 1.3 : 0.95);
        const th = crank + (side > 0 ? 0 : Math.PI), ped = side > 0 ? an.pedalR : an.pedalL, hip = side > 0 ? hipR : hipL;
        let tau = (bar ? 0.12 : 0.3) - (bar ? 0.07 : 0.16) * Math.cos(th - 0.5) + stand * 0.12;
        for (let it = 0; it < 4; it++) {
          const c = Math.cos(tau), sn = Math.sin(tau);
          ff.set(side * 0.05, -sn, -c).normalize(); fu.set(0, c, -sn);
          ankle.copy(ped).addScaledVector(fu, L.ankle).addScaledVector(ff, -L.ball);
          if (it === 3 || ankle.distanceTo(hip) < (L.thigh + L.shin) * 0.985) break;
          tau += 0.14;
        }
        if (side > 0) api.footPitchR = tau; else api.footPitchL = tau;
        leg(side, hip, ankle, ff, fu, pole.set(side * 0.1, 0.3, -1));
      }
      return api;
    },
    /** 걷기. phase(rad) 한 바퀴 = 두 걸음. o = { stride(m, 두 걸음 길이), armSwing, lean, look } — 위상은 2π·이동거리/stride 로 올리면 발이 미끄러지지 않는다 */
    poseWalk(phase, o = {}) { gait(phase, WALK, o); return api; },
    poseRun(phase, o = {}) { gait(phase, RUN, o); return api; },
    /** 서 있기. o = { t(시간, 무게중심 이동), look } */
    poseStand(o = {}) {
      const t = o.t || 0, sw = Math.sin(t * 0.6), look = o.look || 0;
      Hc.set(sw * 0.012 * s, L.hipY - 0.005 * s, 0);
      set3(A.p, 0, 0.02, sw * 0.02); set3(A.b, 0, 0, sw * 0.008); set3(A.c, 0, 0.03 + 0.006 * Math.sin(t * 1.4), -sw * 0.012);
      set3(A.n, look * 0.4, 0.05, 0); set3(A.h, look, 0, 0);
      torso();
      for (const side of [1, -1]) {
        ff.set(side * 0.16, 0, -1).normalize(); fu.set(0, 1, 0);
        leg(side, side > 0 ? hipR : hipL, ankle.set(side * 0.1 * s, L.ankle, 0.01 * s), ff, fu, pole.set(side * 0.15, 0, -1));
        armSwing(side, 0.05, 0.2, 0.1, 0.02, 0.28);
      }
      return api;
    },
    /** 앉기. o = { seatH(좌면 높이, 기본 0.44), look, t } */
    poseSit(o = {}) {
      const seat = o.seatH ?? 0.44, look = o.look || 0, t = o.t || 0;
      set3(A.p, 0, -0.16, 0); setQ(qp, A.p);
      Hc.copy(oSit).multiply(scT).applyQuaternion(qp).negate(); Hc.y += seat; Hc.x = 0;
      set3(A.b, 0, -0.05, 0); set3(A.c, 0, 0.07 + 0.006 * Math.sin(t * 1.4), 0); set3(A.n, look * 0.4, 0.1, 0); set3(A.h, look, 0.04, 0);
      torso();
      for (const side of [1, -1]) {
        ff.set(side * 0.12, 0, -1).normalize(); fu.set(0, 1, 0);
        leg(side, side > 0 ? hipR : hipL, ankle.set(side * 0.11 * s, L.ankle, Hc.z - L.thigh * 0.97 - 0.05 * s), ff, fu, pole.set(side * 0.1, 1, -0.5));
        t1.set(side * 0.02, -0.25, -1).normalize(); t2.set(-side, 0.15, 0);
        armIK(side, side > 0 ? shR : shL, wr.set(side * 0.115 * s, seat + 0.115 * s, Hc.z - 0.26 * s), t1, t2, pole.set(side * 0.8, -0.2, 0.6), 0.15, 0.2);
      }
      return api;
    },
    /**
     * 1인칭용: 주 카메라에서만 머리(헬멧·목 포함)를 그리지 않는다. 그림자에는 머리가 그대로 남는다.
     * radius = 머리 중심에서 가리는 반지름(m), drop = 가림 중심을 아래로 내리는 거리 (목·옷깃까지 가릴 때)
     */
    setHeadVisible(vis, radius = 0.2, drop = 0) {
      hidden = !vis; hideR = radius; hideDrop = drop;
      if (hidden && !ownMat) {
        ownMat = makeMat(hide); mesh.material = ownMat;
        mesh.onBeforeRender = () => {
          wv.copy(headC); wv.y -= hideDrop; wv.applyMatrix4(mesh.matrixWorld);
          hide.set(wv.x, wv.y, wv.z, hidden ? hideR * sh * mesh.matrixWorld.getMaxScaleOnAxis() : 0);
        };
      }
      return api;
    },
    /** 색 바꾸기 (풀에서 재사용할 때). 복장 종류·체형은 그대로 */
    setColors(colors = {}, newSeed = seed) { const rr = rng(newSeed * 131 + 17); rr(); rr(); rr(); rr(); pal = humanPalette(outfit, rr, colors); paint(); return api; },
    dispose() {
      for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) geo.deleteAttribute(k);
      geo.setIndex(null); geo.dispose(); skeleton.dispose(); if (ownMat) ownMat.dispose(); mesh.removeFromParent();
    },
  };
  api.poseStand();
  mesh.userData.human = api;
  return api;
}
