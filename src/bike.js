// 자전거 모델 (절차 생성): 로드바이크(road)와 생활자전거(city).
// 좌표: 앞 = -Z, 위 = +Y, 오른쪽 = +X, 단위 m. 원점 = BB(크랭크축) 바로 아래 지면.
// 도형은 (kind, lod) 별로 한 번만 만들어 공유하고, 인스턴스는 정점색(color) 속성만 따로 가진다.
// 거칠기·금속성은 부위별 상수이므로 공유 속성 uv 에 (roughness, metalness) 로 넣어 재질 하나로 처리한다.
import * as THREE from '../vendor/three.module.min.js';
import { patch } from './materials.js';
import { GeoBatch, sRGB } from './geo.js';
import { rng } from './world.js';

const TAU = Math.PI * 2, RAD = Math.PI / 180;
const V = (x, y, z) => new THREE.Vector3(x, y, z);

export const BIKE_PART = { FRAME: 0, FRAME2: 1, RUBBER: 2, DARK: 3, SILVER: 4, LENS: 5, TAIL: 6, TAPE: 7, SADDLE: 8, REFL: 9, PLASTIC: 10, BOTTLE: 11, CHAIN: 12, SCREEN: 13, RIM: 14 };
const P = BIKE_PART;
// 부위별 [거칠기, 금속성]
const RM = [[0.3, 0], [0.36, 0], [0.9, 0], [0.42, 0.85], [0.27, 1], [0.12, 0], [0.2, 0], [0.86, 0], [0.6, 0], [0.3, 0], [0.55, 0], [0.36, 0], [0.42, 0.9], [0.16, 0], [0.3, 0.65]];

let _mat = null;
function bikeMaterial() {
  return _mat ||= patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 }), {
    key: 'bike',
    vpars: 'varying vec2 vRM;\n',
    vrep: [['#include <begin_vertex>', '#include <begin_vertex>\nvRM = uv;']],
    fpars: 'varying vec2 vRM;\n',
    frep: [['#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;'], ['#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;']],
  });
}

// ---------------------------------------------------------------- 부위 id 를 기록하는 도형 모음
class PB extends GeoBatch {
  constructor() { super(); this.pid = []; this.cur = 0; }
  part(id) { this.sync(); this.cur = id; return this; }
  sync() { for (let k = this.pid.length; k < this.count; k++) this.pid.push(this.cur); }
  obox(w, h, d, m) { return this.add(new THREE.BoxGeometry(w, h, d), m); }

  /** 폴리라인을 따라가는 관. rad: 수 | [rN, rB] | (u, i) => 수|배열. o: { up, cap:'a'|'b'|'ab', mul:(u,i)=>수 } */
  pipe(pts, rad, seg = 8, o = {}) {
    const n = pts.length, base = this.count, T = V(0, 0, 0), N = V(0, 0, 0), B = V(0, 0, 0), v = V(0, 0, 0), len = [0], ends = [];
    for (let i = 1; i < n; i++) len.push(len[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const total = len[n - 1] || 1;
    T.subVectors(pts[1], pts[0]).normalize();
    if (o.up) N.copy(o.up); else N.set(0, 1, 0);
    if (Math.abs(N.dot(T)) > 0.95) { if (Math.abs(T.x) > 0.9) N.set(0, 1, 0); else N.set(1, 0, 0); }
    N.addScaledVector(T, -N.dot(T)).normalize();
    for (let i = 0; i < n; i++) {
      T.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
      N.addScaledVector(T, -N.dot(T)).normalize(); B.crossVectors(T, N);
      const u = len[i] / total, r = typeof rad === 'function' ? rad(u, i) : rad;
      const rw = Array.isArray(r) ? r[0] : r, rh = Array.isArray(r) ? r[1] : r, m = o.mul ? o.mul(u, i) : 1;
      for (let j = 0; j < seg; j++) {
        const a = j / seg * TAU, c = Math.cos(a), s = Math.sin(a);
        this.p.push(pts[i].x + N.x * c * rw + B.x * s * rh, pts[i].y + N.y * c * rw + B.y * s * rh, pts[i].z + N.z * c * rw + B.z * s * rh);
        v.copy(N).multiplyScalar(c * rh).addScaledVector(B, s * rw).normalize();
        this.n.push(v.x, v.y, v.z); this.u.push(0, 0); this.c.push(m, m, m);
      }
      if (i === 0 || i === n - 1) ends.push({ T: T.clone(), N: N.clone(), B: B.clone(), rw, rh, m });
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
      const a = base + i * seg + j, b = base + i * seg + (j + 1) % seg, c = a + seg, d = b + seg;
      this.i.push(a, b, d, a, d, c);
    }
    this.count += n * seg;
    const cap = o.cap || '';
    for (const [flag, e, p, sg] of [['a', ends[0], pts[0], -1], ['b', ends[1], pts[n - 1], 1]]) {
      if (!cap.includes(flag)) continue;
      const cb = this.count;
      this.p.push(p.x, p.y, p.z); this.n.push(e.T.x * sg, e.T.y * sg, e.T.z * sg); this.u.push(0, 0); this.c.push(e.m, e.m, e.m);
      for (let j = 0; j < seg; j++) {
        const a = j / seg * TAU, c = Math.cos(a), s = Math.sin(a);
        this.p.push(p.x + e.N.x * c * e.rw + e.B.x * s * e.rh, p.y + e.N.y * c * e.rw + e.B.y * s * e.rh, p.z + e.N.z * c * e.rw + e.B.z * s * e.rh);
        this.n.push(e.T.x * sg, e.T.y * sg, e.T.z * sg); this.u.push(0, 0); this.c.push(e.m, e.m, e.m);
      }
      for (let j = 0; j < seg; j++) { const a = cb + 1 + j, b = cb + 1 + (j + 1) % seg; if (sg < 0) this.i.push(cb, b, a); else this.i.push(cb, a, b); }
      this.count += seg + 1;
    }
    return this;
  }

  /**
   * X축 둘레 회전체. prof: [[x, r], ...] — x 를 오른쪽, r 을 위로 놓고 볼 때 진행 방향의 왼쪽이 바깥.
   * o: { c:[x,y,z], closed, hard, arc:[a0,a1], mul:(k,j)=>수 }. 각도 0 = +Y, 양의 방향 = +Z 쪽.
   */
  revolve(prof, seg, o = {}) {
    const c = o.c || [0, 0, 0], closed = !!o.closed, full = !o.arc, a0 = full ? 0 : o.arc[0], a1 = full ? TAU : o.arc[1];
    const np = prof.length, ns = closed ? np : np - 1, sn = [], vs = [], strips = [];
    for (let k = 0; k < ns; k++) { const p = prof[k], q = prof[(k + 1) % np], dx = q[0] - p[0], dr = q[1] - p[1], l = Math.hypot(dx, dr) || 1; sn.push([-dr / l, dx / l]); }
    if (o.hard) {
      for (let k = 0; k < ns; k++) { const p = prof[k], q = prof[(k + 1) % np]; vs.push([p[0], p[1], sn[k][0], sn[k][1]], [q[0], q[1], sn[k][0], sn[k][1]]); strips.push([k * 2, k * 2 + 1]); }
    } else {
      for (let k = 0; k < np; k++) {
        const a = sn[closed ? (k - 1 + ns) % ns : Math.max(0, k - 1)], b = sn[closed ? k % ns : Math.min(ns - 1, k)];
        const nx = a[0] + b[0], nr = a[1] + b[1], l = Math.hypot(nx, nr) || 1;
        vs.push([prof[k][0], prof[k][1], nx / l, nr / l]);
      }
      for (let k = 0; k < ns; k++) strips.push([k, (k + 1) % np]);
    }
    const base = this.count, cols = full ? seg : seg + 1, nv = vs.length;
    for (let j = 0; j < cols; j++) {
      const a = a0 + (a1 - a0) * j / seg, ca = Math.cos(a), sa = Math.sin(a);
      for (let k = 0; k < nv; k++) {
        const v = vs[k], m = o.mul ? o.mul(k, j) : 1;
        this.p.push(c[0] + v[0], c[1] + v[1] * ca, c[2] + v[1] * sa);
        this.n.push(v[2], v[3] * ca, v[3] * sa); this.u.push(0, 0); this.c.push(m, m, m);
      }
    }
    for (let j = 0; j < seg; j++) {
      const j1 = full ? (j + 1) % seg : j + 1;
      for (const [k0, k1] of strips) { const a = base + j * nv + k0, b = base + j1 * nv + k0, cc = base + j * nv + k1, d = base + j1 * nv + k1; this.i.push(a, b, d, a, d, cc); }
    }
    this.count += cols * nv;
    return this;
  }

  /** 고리(Vector3 목록, 점 수 동일)를 이어 닫힌 곡면을 만든다. 감는 방향은 부피 부호로 자동 보정, 법선은 면 평균 */
  loft(rings) {
    const base = this.count, nr = rings.length, m = rings[0].length, idx = [], pos = [];
    for (let r = 0; r < nr; r++) for (let j = 0; j < m; j++) pos.push(rings[r][j]);
    for (let r = 0; r < nr - 1; r++) for (let j = 0; j < m; j++) { const a = r * m + j, b = r * m + (j + 1) % m, c = a + m, d = b + m; idx.push(a, b, d, a, d, c); }
    for (const [r, first] of [[0, true], [nr - 1, false]]) {
      const cen = V(0, 0, 0); for (const p of rings[r]) cen.add(p); cen.multiplyScalar(1 / m);
      const ci = pos.length; pos.push(cen);
      for (let j = 0; j < m; j++) { const a = r * m + j, b = r * m + (j + 1) % m; if (first) idx.push(ci, b, a); else idx.push(ci, a, b); }
    }
    let vol = 0; const t = V(0, 0, 0);
    for (let k = 0; k < idx.length; k += 3) vol += pos[idx[k]].dot(t.crossVectors(pos[idx[k + 1]], pos[idx[k + 2]]));
    if (vol < 0) for (let k = 0; k < idx.length; k += 3) { const s = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = s; }
    const nrm = pos.map(() => V(0, 0, 0)), e1 = V(0, 0, 0), e2 = V(0, 0, 0);
    for (let k = 0; k < idx.length; k += 3) {
      const a = pos[idx[k]], b = pos[idx[k + 1]], c = pos[idx[k + 2]];
      t.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
      nrm[idx[k]].add(t); nrm[idx[k + 1]].add(t); nrm[idx[k + 2]].add(t);
    }
    for (let k = 0; k < pos.length; k++) {
      const n = nrm[k].normalize();
      this.p.push(pos[k].x, pos[k].y, pos[k].z); this.n.push(n.x, n.y, n.z); this.u.push(0, 0); this.c.push(1, 1, 1);
    }
    for (const k of idx) this.i.push(base + k);
    this.count += pos.length;
    return this;
  }

  /** → { geo(color 없음), pid, mul }. xf 가 있으면 도형에 적용 (조향 묶음을 조향축 좌표로 옮길 때) */
  finish(xf = null) {
    this.sync();
    const n = this.count, u = new Array(n * 2);
    for (let k = 0; k < n; k++) { const rm = RM[this.pid[k]]; u[k * 2] = rm[0]; u[k * 2 + 1] = rm[1]; }
    this.u = u;
    const mul = Float32Array.from(this.c), geo = this.build();
    geo.deleteAttribute('color');
    if (xf) geo.applyMatrix4(xf);
    return { geo, pid: Uint8Array.from(this.pid), mul, tris: this.i.length / 3 };
  }
}

// ---------------------------------------------------------------- 치수
function derive(d) {
  const ca = Math.cos(d.hta * RAD), sa = Math.sin(d.hta * RAD);
  const frontZ = d.rearZ - d.wb, trail = (d.R * ca - d.rake) / sa;
  const G = V(0, 0, frontZ - trail), u = V(0, sa, ca);          // 조향축: 지면 교점 G, 방향 u (위·뒤)
  const axleF = V(0, d.R, frontZ), tAxle = axleF.clone().sub(G).dot(u);
  const tCrown = tAxle + Math.sqrt(d.fork * d.fork - d.rake * d.rake), tTop = tCrown + d.ht;
  const sdir = V(0, Math.sin(d.sta * RAD), Math.cos(d.sta * RAD));
  const BB = V(0, d.bbY, 0);
  return {
    ...d, frontZ, trail, u, tCrown, tTop, sdir, BB, axleF, axleR: V(0, d.R, d.rearZ),
    ax: t => G.clone().addScaledVector(u, t),
    saddleTop: BB.clone().addScaledVector(sdir, d.saddle),
    tilt: Math.atan2(ca, sa),
  };
}

// ---------------------------------------------------------------- 공용 부품
function wheelGeo(d, hi, city) {
  const b = new PB(), R = d.R, rt = d.tireR, seg = hi ? 52 : 18;
  // 타이어 (원형 단면을 시계 방향으로)
  const nt = hi ? 10 : 5, tp = [];
  for (let k = 0; k < nt; k++) { const a = k / nt * TAU; tp.push([rt * Math.sin(a), R - rt + rt * Math.cos(a)]); }
  b.part(P.RUBBER).revolve(tp, seg, { closed: true });
  // 림: 옆벽에 밝은 띠를 몇 군데 넣어 회전이 보이게 한다
  const w = city ? 0.0135 : 0.0105, r1 = R - 2 * rt + (city ? 0.008 : 0.005), depth = city ? 0.02 : 0.036, r0 = r1 - depth;
  const q = Math.max(2, seg / 4 | 0);
  b.part(P.RIM).revolve(hi ? [[0, r0], [-w * 0.55, r0 + depth * 0.28], [-w, r0 + depth * 0.7], [-w, r1], [w, r1], [w, r0 + depth * 0.7], [w * 0.55, r0 + depth * 0.28]] : [[0, r0], [-w, r1 - 0.006], [-w, r1], [w, r1], [w, r1 - 0.006]],
    seg, { closed: true, hard: true, mul: (k, j) => (j % q < (hi ? 3 : 1) ? 1.9 : 1) });
  // 허브
  const hw = 0.05;
  if (hi) b.part(P.SILVER).revolve([[-hw, 0.004], [-hw, 0.0095], [-0.036, 0.0115], [-0.0345, 0.021], [-0.0295, 0.021], [-0.028, 0.0125], [0.028, 0.0125], [0.0295, 0.021], [0.0345, 0.021], [0.036, 0.0115], [hw, 0.0095], [hw, 0.004]], 14, { hard: true });
  else b.part(P.SILVER).revolve([[-hw, 0.004], [-hw, 0.016], [hw, 0.016], [hw, 0.004]], 6, { hard: true });
  // 스포크
  const ns = hi ? (city ? 28 : 24) : 10, rr = r0 + 0.003;
  b.part(P.SILVER);
  for (let k = 0; k < ns; k++) {
    const a = k / ns * TAU, ah = a + (hi ? (k % 4 < 2 ? 0.55 : -0.55) : 0), sx = k % 2 ? 1 : -1;
    b.pipe([V(sx * 0.032, 0.02 * Math.cos(ah), 0.02 * Math.sin(ah)), V(0, rr * Math.cos(a), rr * Math.sin(a))], hi ? 0.0012 : 0.0022, 3);
  }
  return b.finish();
}

function crankGeo(d, hi, city) {
  const c = new PB(), L = d.crank, t = hi ? 8 : 5, ax = 0.072, rs = hi ? 36 : 12;
  c.part(P.DARK).pipe([V(-ax, 0, 0), V(ax, 0, 0)], 0.011, t);
  for (const sx of [1, -1]) {
    c.part(city ? P.SILVER : P.DARK).pipe([V(sx * ax, 0, 0), V(sx * (ax + 0.004), sx * L * 0.5, 0), V(sx * (ax + 0.006), sx * L, 0)], u => [0.0185 - 0.006 * u, 0.0075], t, { up: V(0, 0, 1), cap: 'ab' });
    c.part(P.SILVER).pipe([V(sx * (ax + 0.004), sx * L, 0), V(sx * (d.q - 0.03), sx * L, 0)], 0.0055, 5);
    if (!hi) c.part(P.RUBBER).pipe([V(sx * (d.q - 0.04), sx * L, 0), V(sx * (d.q + 0.04), sx * L, 0)], 0.013, 6, { cap: 'ab' });   // 저 LOD: 통짜 페달
  }
  const ring = (x, r0, r1, th) => c.revolve([[x - th, r0], [x - th, r1], [x + th, r1], [x + th, r0]], rs, { closed: true, hard: true });
  if (city) { c.part(P.SILVER); ring(0.05, 0.028, 0.079, 0.002); }
  else {
    c.part(P.DARK); ring(0.047, 0.079, 0.103, 0.002); ring(0.04, 0.056, 0.071, 0.002);
    for (let k = 0; k < 5; k++) c.obox(0.006, 0.082, 0.018, new THREE.Matrix4().makeRotationX(k * TAU / 5 + 0.35).multiply(new THREE.Matrix4().makeTranslation(0.044, 0.05, 0)));
  }
  return c.finish();
}

function pedalGeo(city) {
  const p = new PB();
  if (city) {
    p.part(P.RUBBER).box(0.098, 0.022, 0.078, 0, 0, 0);
    p.part(P.REFL).box(0.058, 0.012, 0.004, 0, 0, -0.0395); p.box(0.058, 0.012, 0.004, 0, 0, 0.0395);
  } else {
    p.part(P.DARK).box(0.064, 0.016, 0.066, 0, 0, -0.004); p.box(0.04, 0.01, 0.03, 0, -0.002, 0.038);
  }
  return p.finish();
}

function saddle(f, top, wide) {
  // [z, 반폭, 윗면 높이, 두께]
  const S = wide
    ? [[-0.135, 0.016, -0.012, 0.03], [-0.1, 0.036, -0.004, 0.045], [-0.03, 0.062, 0, 0.055], [0.04, 0.1, 0.004, 0.06], [0.1, 0.108, 0.008, 0.055], [0.135, 0.082, 0.006, 0.035]]
    : [[-0.155, 0.012, -0.005, 0.016], [-0.12, 0.021, -0.001, 0.024], [-0.05, 0.027, 0, 0.028], [0.01, 0.042, 0.001, 0.03], [0.06, 0.064, 0.005, 0.03], [0.1, 0.068, 0.009, 0.024], [0.122, 0.05, 0.01, 0.014]];
  const rings = S.map(([z, hw, y, th]) => [[0, y], [0.62 * hw, y - 0.002], [hw, y - th * 0.38], [0.8 * hw, y - th], [0, y - th * 0.92], [-0.8 * hw, y - th], [-hw, y - th * 0.38], [-0.62 * hw, y - 0.002]].map(([x, yy]) => V(top.x + x, top.y + yy, top.z + z)));
  f.part(P.SADDLE).loft(rings);
}

/** 체인: x = xc 평면의 닫힌 경로. 변속기 풀리 P1(위)·P2(아래)가 없으면 단순 고리 */
function chain(f, d, xc, rc, rg, P1, P2, rp, hi) {
  const raw = [], A = d.bbY, Rz = d.rearZ, Ry = d.R;
  const na = hi ? 14 : 5;
  for (let k = 0; k <= na; k++) { const a = k / na * Math.PI; raw.push(V(xc, A + rc * Math.cos(a), -rc * Math.sin(a))); }   // 체인링 앞 반원 (위→앞→아래)
  if (P1) {
    raw.push(V(xc, P2.y - rp, P2.z), V(xc, P2.y, P2.z + rp), V(xc, P1.y, P1.z - rp), V(xc, P1.y + rp * 0.7, P1.z + rp * 0.6));
    raw.push(V(xc, Ry - rg * 0.75, Rz + rg * 0.66), V(xc, Ry, Rz + rg), V(xc, Ry + rg * 0.71, Rz + rg * 0.71), V(xc, Ry + rg, Rz));
  } else {
    const nb = hi ? 8 : 4;
    for (let k = 0; k <= nb; k++) { const a = Math.PI + k / nb * Math.PI; raw.push(V(xc, Ry + rg * Math.cos(a), Rz - rg * Math.sin(a))); }       // 스프로킷 뒤 반원 (아래→뒤→위)
  }
  raw.push(raw[0].clone());
  let pts = raw;
  if (hi) {   // 링크 간격으로 다시 나눠 명암 띠를 준다
    pts = [raw[0]];
    for (let k = 1; k < raw.length; k++) {
      const a = raw[k - 1], b = raw[k], n = Math.max(1, Math.round(a.distanceTo(b) / 0.0127));
      for (let j = 1; j <= n; j++) pts.push(a.clone().lerp(b, j / n));
    }
  }
  f.part(P.CHAIN).pipe(pts, [0.0034, 0.0044], hi ? 4 : 3, { up: V(1, 0, 0), mul: hi ? (u, i) => (i % 2 ? 0.7 : 1.2) : null });
}

// ---------------------------------------------------------------- 로드바이크
function buildRoad(hi) {
  const d = derive({ R: 0.34, tireR: 0.0125, bbY: 0.27, rearZ: 0.404, wb: 0.99, hta: 73, rake: 0.045, fork: 0.368, ht: 0.145, sta: 73.5, st: 0.5, saddle: 0.705, crank: 0.1725, q: 0.128 });
  const T = hi ? 12 : 6, t = hi ? 8 : 5, rh = 0.066, fh = 0.05, X = V(1, 0, 0);
  const { BB, sdir, ax, saddleTop } = d;
  const f = new PB();
  const ST = BB.clone().addScaledVector(sdir, d.st), HTb = ax(d.tCrown + 0.008), HTt = ax(d.tTop);
  const TTh = ax(d.tTop - 0.032), DTh = ax(d.tCrown + 0.04), TTs = BB.clone().addScaledVector(sdir, d.st - 0.025);
  f.part(P.FRAME);
  f.pipe([HTb, HTt], 0.0245, T, { cap: 'ab' });
  f.pipe([TTh, TTs], u => [0.0175 - 0.002 * u, 0.0155 - 0.001 * u], T, { up: X });
  f.pipe([DTh, BB], u => [0.021 + 0.004 * u, 0.024 + 0.003 * u], T, { up: X });
  f.pipe([BB, BB.clone().addScaledVector(sdir, d.st + 0.012)], 0.0165, T, { cap: 'b' });
  f.pipe([V(-0.036, d.bbY, 0), V(0.036, d.bbY, 0)], 0.0235, T, { cap: 'ab' });
  const stayTop = TTs.clone().add(V(0, -0.012, 0.012)), bridge = [];
  for (const sx of [-1, 1]) {
    f.part(P.FRAME2);
    f.pipe([V(sx * 0.03, d.bbY, 0.02), V(sx * 0.053, d.bbY + 0.03, 0.2), V(sx * rh, d.R, d.rearZ)], u => [0.0085 - 0.002 * u, 0.012 - 0.003 * u], t, { up: X });
    const s0 = stayTop.clone().add(V(sx * 0.016, 0, 0)), s1 = V(sx * rh, d.R + 0.006, d.rearZ - 0.004);
    f.pipe([s0, s1], u => 0.0078 - 0.0015 * u, t);
    bridge.push(s0.clone().lerp(s1, 0.2));
    f.part(P.DARK).box(0.006, 0.034, 0.03, sx * rh, d.R, d.rearZ);
  }
  // 브레이크 브리지 + 뒤 캘리퍼, 시트포스트, 안장
  f.part(P.FRAME2).pipe([bridge[0], bridge[1]], 0.006, t);
  f.part(P.DARK).box(0.05, 0.036, 0.018, 0, bridge[0].y - 0.02, bridge[0].z - 0.016);
  f.pipe([ST, BB.clone().addScaledVector(sdir, d.st + 0.018)], 0.0195, T);
  f.pipe([ST, saddleTop.clone().add(V(0, -0.04, 0))], 0.0136, t);
  f.box(0.03, 0.018, 0.05, saddleTop.x, saddleTop.y - 0.036, saddleTop.z);
  if (hi) for (const sx of [-1, 1]) f.part(P.SILVER).pipe([V(sx * 0.022, saddleTop.y - 0.026, saddleTop.z - 0.075), V(sx * 0.022, saddleTop.y - 0.03, saddleTop.z + 0.07)], 0.0035, 4);
  saddle(f, saddleTop, false);
  // 후미등
  const tl = ST.clone().addScaledVector(sdir, 0.085).add(V(0, 0, 0.022));
  f.part(P.TAIL).box(0.022, 0.042, 0.014, tl.x, tl.y, tl.z);
  // 물통과 케이지
  const dd = DTh.clone().sub(BB).normalize(), nn = V(0, -dd.z, dd.y), b0 = BB.clone().addScaledVector(dd, 0.17).addScaledVector(nn, 0.06);
  const br = [0.028, 0.0365, 0.0365, 0.026, 0.024, 0.014];
  f.part(P.BOTTLE).pipe([0, 0.012, 0.15, 0.165, 0.185, 0.2].map(a => b0.clone().addScaledVector(dd, a)), (u, i) => br[i], hi ? 12 : 6, { cap: 'ab' });
  f.part(P.DARK);
  for (const sx of [-1, 1]) f.pipe([b0.clone().addScaledVector(dd, 0.005).add(V(sx * 0.0385, 0, 0)), b0.clone().addScaledVector(dd, 0.13).add(V(sx * 0.0385, 0, 0))], 0.0032, 4);
  f.pipe([b0.clone().addScaledVector(dd, -0.004).addScaledVector(nn, -0.036), b0.clone().addScaledVector(dd, 0.16).addScaledVector(nn, -0.036)], [0.012, 0.003], 4, { up: X });
  // 구동계: 변속기, 카세트, 체인
  const P1 = V(0.047, d.R - 0.075, d.rearZ + 0.012), P2 = V(0.047, d.R - 0.145, d.rearZ - 0.02), rp = 0.02;
  f.part(P.DARK).box(0.022, 0.05, 0.03, rh - 0.004, d.R - 0.04, d.rearZ + 0.014);
  f.pipe([P1.clone().setX(0.056), P2.clone().setX(0.056)], [0.004, 0.012], 4, { up: X });
  for (const p of [P1, P2]) f.pipe([V(p.x - 0.004, p.y, p.z), V(p.x + 0.004, p.y, p.z)], rp, hi ? 10 : 6, { cap: 'ab' });
  f.part(P.SILVER).revolve([[0.034, 0.012], [0.034, 0.057], [0.06, 0.026], [0.06, 0.012]], hi ? 20 : 8, { c: [0, d.R, d.rearZ], hard: true });
  chain(f, d, 0.047, 0.101, 0.036, P1, P2, rp, hi);

  // ---- 조향 묶음 (포크, 스템, 핸들바, 후드)
  const s = new PB(), crown = ax(d.tCrown - 0.014);
  s.part(P.FRAME2);
  for (const sx of [-1, 1]) s.pipe([crown.clone().add(V(sx * 0.046, 0, 0)), crown.clone().lerp(d.axleF, 0.55).add(V(sx * 0.049, 0, -0.004)), V(sx * fh, d.R, d.frontZ)], u => [0.011 - 0.003 * u, 0.017 - 0.007 * u], t, { up: X, cap: 'b' });
  s.pipe([crown.clone().add(V(-0.054, 0, 0)), crown.clone().add(V(0.054, 0, 0))], [0.02, 0.018], t, { cap: 'ab', up: V(0, 0, 1) });
  s.pipe([ax(d.tCrown - 0.016), ax(d.tCrown + 0.01)], 0.021, t);
  s.part(P.DARK).box(0.05, 0.04, 0.018, 0, crown.y - 0.014, crown.z - 0.03);
  s.pipe([ax(d.tTop), ax(d.tTop + 0.014)], 0.0198, t);
  s.pipe([ax(d.tTop + 0.014), ax(d.tTop + 0.06)], 0.0186, t, { cap: 'b' });
  const SC = ax(d.tTop + 0.038), BC = SC.clone().add(V(0, Math.sin(10 * RAD), -Math.cos(10 * RAD)).multiplyScalar(0.1));
  s.pipe([SC, BC], [0.0165, 0.0155], t, { up: X });
  s.pipe([BC.clone().add(V(-0.021, 0, 0)), BC.clone().add(V(0.021, 0, 0))], 0.0205, t, { cap: 'ab' });
  s.pipe([BC.clone().add(V(-0.062, 0, 0)), BC.clone().add(V(0.062, 0, 0))], 0.0125, t);
  const barPts = [[0.055, 0, 0], [0.09, 0, 0], [0.13, 0, 0], [0.166, 0, -0.002], [0.192, -0.002, -0.02], [0.204, -0.005, -0.05], [0.207, -0.009, -0.078], [0.209, -0.024, -0.097], [0.2105, -0.053, -0.1], [0.2115, -0.085, -0.085], [0.2125, -0.112, -0.055], [0.214, -0.126, -0.015], [0.216, -0.13, 0.04]];
  const at = (sx, p) => V(BC.x + sx * p[0], BC.y + p[1], BC.z + p[2]);
  // 후드 경로: [x, y, z, 반폭, 반높이]
  const HOOD = [[0.207, -0.006, -0.06, 0.0155, 0.0165], [0.207, -0.004, -0.088, 0.0165, 0.021], [0.2068, 0.002, -0.116, 0.017, 0.0235], [0.2066, 0.012, -0.14, 0.0165, 0.0235], [0.2064, 0.027, -0.157, 0.0145, 0.0195], [0.2062, 0.043, -0.165, 0.0105, 0.012]];
  const grips = [];
  for (const sx of [-1, 1]) {
    const pts = new THREE.CatmullRomCurve3(barPts.map(p => at(sx, p)), false, 'centripetal').getSpacedPoints(hi ? 42 : 12);
    s.part(P.TAPE).pipe(pts, 0.0134, t, { cap: 'ab', mul: hi ? (u, i) => (i % 2 ? 0.78 : 1.15) : null });
    // 브레이크 후드: 바가 앞으로 꺾이는 곳에서 앞·위로 솟는 몸통(뿔) + 레버
    s.part(P.RUBBER).pipe(HOOD.map(h => at(sx, h)), (u, i) => [HOOD[i][3], HOOD[i][4]], hi ? 10 : 6, { up: X, cap: 'ab' });
    s.part(P.DARK).pipe([[0.2066, 0.006, -0.158], [0.2076, -0.03, -0.166], [0.21, -0.075, -0.153], [0.2125, -0.112, -0.129]].map(p => at(sx, p)), u => [0.0078 - 0.002 * u, 0.0042], hi ? 6 : 4, { up: X, cap: 'ab' });
    grips.push(at(sx, [0.2066, 0.031, -0.128]));
  }
  // 사이클 컴퓨터, 전조등
  const rot = new THREE.Matrix4().makeRotationX(0.2);
  s.part(P.DARK).obox(0.048, 0.014, 0.078, rot.clone().setPosition(BC.x, BC.y + 0.018, BC.z - 0.06));
  s.part(P.SCREEN).obox(0.038, 0.002, 0.052, rot.clone().setPosition(BC.x, BC.y + 0.026, BC.z - 0.06));
  s.part(P.DARK).pipe([BC.clone().add(V(0.014, 0.004, -0.015)), BC.clone().add(V(0.014, 0.012, -0.05))], 0.0045, 4);
  const hl = BC.clone().add(V(-0.062, 0.031, -0.008));
  s.pipe([hl.clone().add(V(0, 0, 0.034)), hl.clone().add(V(0, 0, -0.03))], 0.0135, t, { cap: 'a' });
  s.box(0.012, 0.02, 0.016, hl.x, hl.y - 0.018, hl.z);
  s.part(P.LENS).pipe([hl.clone().add(V(0, 0, -0.03)), hl.clone().add(V(0, 0, -0.034))], 0.0125, t, { cap: 'b' });

  return pack(d, hi, false, f, s, { gripL: grips[0], gripR: grips[1], gripDirL: V(-1, 0, 0), gripDirR: V(1, 0, 0), grip: 'hood', saddle: saddleTop.clone().add(V(0, 0.004, 0.055)), headlight: hl.clone().add(V(0, 0, -0.036)), taillight: tl.clone().add(V(0, 0, 0.008)), pedalTop: 0.009 });
}

// ---------------------------------------------------------------- 생활자전거
function buildCity(hi) {
  const d = derive({ R: 0.33, tireR: 0.022, bbY: 0.285, rearZ: 0.46, wb: 1.085, hta: 69, rake: 0.055, fork: 0.395, ht: 0.2, sta: 70, st: 0.4, saddle: 0.64, crank: 0.165, q: 0.142 });
  const T = hi ? 12 : 6, t = hi ? 8 : 5, rh = 0.07, fh = 0.05, X = V(1, 0, 0);
  const { BB, sdir, ax, saddleTop } = d;
  const f = new PB();
  const ST = BB.clone().addScaledVector(sdir, d.st), HTb = ax(d.tCrown + 0.008), HTt = ax(d.tTop);
  f.part(P.FRAME);
  f.pipe([HTb, HTt], 0.026, T, { cap: 'ab' });
  // 스텝스루 메인 튜브 (굵은 한 줄)
  const main = new THREE.CatmullRomCurve3([ax(d.tCrown + 0.085), V(0, 0.53, -0.3), V(0, 0.365, -0.14), BB.clone().add(V(0, 0.03, -0.015))], false, 'centripetal').getPoints(hi ? 12 : 5);
  f.pipe(main, u => 0.03 - 0.002 * u, T);
  f.pipe([ax(d.tTop - 0.035), V(0, 0.6, -0.345)], 0.016, t);                      // 보강 튜브
  f.pipe([BB, BB.clone().addScaledVector(sdir, d.st + 0.012)], 0.0175, T, { cap: 'b' });
  f.pipe([V(-0.038, d.bbY, 0), V(0.038, d.bbY, 0)], 0.026, T, { cap: 'ab' });
  const stayTop = BB.clone().addScaledVector(sdir, d.st - 0.04).add(V(0, 0, 0.012));
  for (const sx of [-1, 1]) {
    f.part(P.FRAME);
    f.pipe([V(sx * 0.034, d.bbY, 0.02), V(sx * 0.06, d.bbY + 0.02, 0.22), V(sx * rh, d.R, d.rearZ)], 0.0105, t);
    f.pipe([stayTop.clone().add(V(sx * 0.018, 0, 0)), V(sx * rh, d.R + 0.006, d.rearZ - 0.004)], 0.0085, t);
    f.part(P.DARK).box(0.006, 0.04, 0.036, sx * rh, d.R, d.rearZ);
  }
  f.part(P.SILVER).pipe([ST, saddleTop.clone().add(V(0, -0.06, 0))], 0.0135, t);
  f.part(P.DARK).pipe([ST, BB.clone().addScaledVector(sdir, d.st + 0.022)], 0.021, T);
  f.box(0.034, 0.022, 0.06, saddleTop.x, saddleTop.y - 0.066, saddleTop.z);
  saddle(f, saddleTop, true);
  // 뒤 흙받이 + 지지대 + 후미등
  const fr0 = d.R + 0.012, fr1 = d.R + 0.022, fender = [[-0.03, fr0], [-0.017, fr1], [0.017, fr1], [0.03, fr0], [0.017, fr1 - 0.0025], [-0.017, fr1 - 0.0025]];
  f.part(P.FRAME2).revolve(fender, hi ? 20 : 8, { c: [0, d.R, d.rearZ], closed: true, arc: [-58 * RAD, 104 * RAD] });
  const fp = a => V(0, d.R + fr1 * Math.cos(a), d.rearZ + fr1 * Math.sin(a));
  if (hi) for (const sx of [-1, 1]) f.part(P.SILVER).pipe([V(sx * rh, d.R, d.rearZ), fp(88 * RAD).setX(sx * 0.03)], 0.003, 4);
  const tl = fp(96 * RAD).add(V(0, 0, 0.012));
  f.part(P.TAIL).box(0.05, 0.03, 0.012, tl.x, tl.y, tl.z);
  // 체인가드, 내장 허브, 체인, 킥스탠드
  f.part(P.FRAME2).pipe([V(0.062, d.bbY + 0.03, -0.105), V(0.062, d.bbY + 0.045, 0.08), V(0.062, d.R + 0.02, d.rearZ - 0.03)], u => [0.005, 0.058 - 0.022 * u], hi ? 8 : 5, { up: X, cap: 'ab' });
  f.part(P.SILVER).revolve([[-0.046, 0.01], [-0.04, 0.034], [0.04, 0.034], [0.046, 0.01]], hi ? 16 : 8, { c: [0, d.R, d.rearZ], hard: true });
  f.part(P.DARK).pipe([V(0.049, d.R, d.rearZ), V(0.053, d.R, d.rearZ)], 0.036, hi ? 14 : 8, { cap: 'ab' });
  chain(f, d, 0.051, 0.079, 0.037, null, null, 0, hi);
  f.part(P.DARK).pipe([V(-0.082, d.R - 0.025, d.rearZ - 0.05), V(-0.1, d.R - 0.075, d.rearZ + 0.2)], 0.0065, 5, { cap: 'b' });   // 접힌 킥스탠드

  // ---- 조향 묶음
  const s = new PB(), crown = ax(d.tCrown - 0.014);
  s.part(P.FRAME);
  for (const sx of [-1, 1]) s.pipe([crown.clone().add(V(sx * 0.05, 0, 0)), crown.clone().lerp(d.axleF, 0.6).add(V(sx * 0.05, 0, -0.008)), V(sx * fh, d.R, d.frontZ)], u => 0.014 - 0.005 * u, t, { cap: 'b' });
  s.pipe([crown.clone().add(V(-0.06, 0, 0)), crown.clone().add(V(0.06, 0, 0))], 0.019, t, { cap: 'ab' });
  s.pipe([ax(d.tCrown - 0.016), ax(d.tCrown + 0.01)], 0.022, t);
  s.part(P.FRAME2).revolve(fender, hi ? 18 : 7, { c: [0, d.R, d.frontZ], closed: true, arc: [-82 * RAD, 78 * RAD] });
  s.part(P.DARK).pipe([ax(d.tTop), ax(d.tTop + 0.02)], 0.022, t);
  const riserTop = ax(d.tTop + 0.172), BC = riserTop.clone().add(V(0, 0.012, -0.05));
  s.part(P.SILVER).pipe([ax(d.tTop + 0.02), riserTop], 0.0125, t);
  s.pipe([riserTop, BC], 0.014, t, { cap: 'a' });
  s.pipe([BC.clone().add(V(-0.022, 0, 0)), BC.clone().add(V(0.022, 0, 0))], 0.018, t, { cap: 'ab' });
  const barPts = [[0, 0, 0], [0.06, 0.008, -0.004], [0.12, 0.028, -0.002], [0.175, 0.042, 0.012], [0.235, 0.046, 0.04], [0.3, 0.044, 0.075]];
  const at = (sx, p) => V(BC.x + sx * p[0], BC.y + p[1], BC.z + p[2]);
  const grips = [], gdirs = [];
  for (const sx of [-1, 1]) {
    const curve = new THREE.CatmullRomCurve3(barPts.map(p => at(sx, p)), false, 'centripetal'), n = hi ? 22 : 9;
    s.part(P.SILVER).pipe(curve.getSpacedPoints(n), 0.011, t);
    const gp = []; for (let k = 0; k <= 5; k++) gp.push(curve.getPointAt(0.63 + 0.37 * k / 5));
    s.part(P.RUBBER).pipe(gp, 0.0168, t, { cap: 'ab' });
    grips.push(curve.getPointAt(0.82)); gdirs.push(curve.getTangentAt(0.82).normalize());
    // 브레이크 레버
    const l0 = curve.getPointAt(0.58);
    s.part(P.DARK).pipe([l0.clone().add(V(0, -0.01, -0.012)), curve.getPointAt(0.72).add(V(0, -0.02, -0.046)), curve.getPointAt(0.93).add(V(0, -0.02, -0.044))], [0.006, 0.0035], 4, { cap: 'b' });
    if (sx < 0) { const bp = curve.getPointAt(0.48); s.part(P.SILVER).sphere(0.022, bp.x, bp.y + 0.022, bp.z, null, 1, 0.62, 1, hi ? 10 : 6, hi ? 6 : 4); }   // 벨
  }
  // 앞 바구니 (살 구조) + 받침대, 전조등
  const by = d.R * 2 + 0.05, bh = 0.19, bw = 0.36, bd = 0.25, bz = -(0.5 + bd / 2);
  s.part(P.PLASTIC);
  s.box(bw, 0.006, bd, 0, by, bz);
  if (hi) {
    for (let k = 0; k < 3; k++) {
      const y = by + 0.04 + k * 0.066;
      s.box(bw, 0.028, 0.006, 0, y, bz - bd / 2); s.box(bw, 0.028, 0.006, 0, y, bz + bd / 2);
      s.box(0.006, 0.028, bd, -bw / 2, y, bz); s.box(0.006, 0.028, bd, bw / 2, y, bz);
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) s.box(0.012, bh, 0.012, sx * bw / 2, by + bh / 2, bz + sz * bd / 2);
  } else {
    s.box(bw, bh, 0.006, 0, by + bh / 2, bz - bd / 2); s.box(bw, bh, 0.006, 0, by + bh / 2, bz + bd / 2);
    s.box(0.006, bh, bd, -bw / 2, by + bh / 2, bz); s.box(0.006, bh, bd, bw / 2, by + bh / 2, bz);
  }
  s.part(P.DARK).pipe([V(0, by, bz + bd / 2 - 0.02), ax(d.tTop - 0.04).add(V(0, 0, -0.03))], 0.008, 5);
  for (const sx of [-1, 1]) s.pipe([V(sx * 0.11, by, bz), V(sx * fh, d.R, d.frontZ)], 0.004, 4);
  const hl = V(0, by - 0.035, bz - bd / 2 + 0.02);
  s.pipe([hl.clone().add(V(0, 0, 0.04)), hl.clone().add(V(0, 0, -0.012))], 0.024, t, { cap: 'a' });
  s.part(P.LENS).pipe([hl.clone().add(V(0, 0, -0.012)), hl.clone().add(V(0, 0, -0.016))], 0.022, t, { cap: 'b' });

  return pack(d, hi, true, f, s, { gripL: grips[0], gripR: grips[1], gripDirL: gdirs[0], gripDirR: gdirs[1], grip: 'bar', saddle: saddleTop.clone().add(V(0, 0.005, 0.05)), headlight: hl.clone().add(V(0, 0, -0.018)), taillight: tl.clone().add(V(0, 0, 0.008)), pedalTop: 0.012 });
}

// 부품을 모아 모델(공유 자원)로 묶는다
function pack(d, hi, city, f, s, a) {
  const pivot = d.ax(d.tCrown);
  const fwd = new THREE.Matrix4().makeRotationX(d.tilt).setPosition(pivot), inv = fwd.clone().invert();
  const M = {
    d, hi, city, pivot, tilt: d.tilt, fwd,
    frame: f.finish(), steer: s.finish(inv), wheel: wheelGeo(d, hi, city), crank: crankGeo(d, hi, city), pedal: hi ? pedalGeo(city) : null,
    axleFLocal: d.axleF.clone().applyMatrix4(inv),
    gripL: a.gripL.clone().applyMatrix4(inv), gripR: a.gripR.clone().applyMatrix4(inv), headLocal: a.headlight.clone().applyMatrix4(inv),
    gripDirL: a.gripDirL.clone().transformDirection(inv), gripDirR: a.gripDirR.clone().transformDirection(inv),
    grip: a.grip, saddle: a.saddle, taillight: a.taillight, headlight: a.headlight, pedalTop: a.pedalTop,
  };
  M.tris = { frame: M.frame.tris, steer: M.steer.tris, wheel: M.wheel.tris, crank: M.crank.tris, pedal: M.pedal ? M.pedal.tris : 0 };
  M.tris.total = M.tris.frame + M.tris.steer + 2 * M.tris.wheel + M.tris.crank + 2 * M.tris.pedal;
  return M;
}

const CACHE = new Map();
function getModel(kind, lod) {
  const k = kind + ':' + lod;
  if (!CACHE.has(k)) CACHE.set(k, kind === 'city' ? buildCity(lod === 'hi') : buildRoad(lod === 'hi'));
  return CACHE.get(k);
}

// ---------------------------------------------------------------- 색
const BOTTLES = [0xf2f2f2, 0x1e88e5, 0xe53935, 0x202326, 0xf5c400, 0x6fd0c0];
function bikePalette(kind, color, seed, over) {
  const r = rng(seed * 7 + 13), pal = [], city = kind === 'city';
  pal[P.FRAME] = sRGB(color ?? (city ? 0x86c540 : 0x1f6fd0));
  pal[P.FRAME2] = city ? sRGB(0xeeeeea) : (r() < 0.55 ? pal[P.FRAME] : sRGB(r() < 0.5 ? 0x121214 : 0xe9e9e6));
  pal[P.RUBBER] = sRGB(0x0d0d0e); pal[P.DARK] = sRGB(0x17181a); pal[P.SILVER] = sRGB(0xb8bbbf);
  pal[P.LENS] = sRGB(0xf4f4ec); pal[P.TAIL] = sRGB(0xb21414);
  pal[P.TAPE] = sRGB(r() < 0.7 ? 0x111113 : 0xe6e6e2);
  pal[P.SADDLE] = sRGB(city ? 0x1a1a1c : (r() < 0.8 ? 0x101012 : 0x6b4a2e));
  pal[P.REFL] = sRGB(0xd9700c); pal[P.PLASTIC] = sRGB(0x2a2c2f);
  pal[P.BOTTLE] = sRGB(BOTTLES[(r() * BOTTLES.length) | 0]);
  pal[P.CHAIN] = sRGB(0x55565a); pal[P.SCREEN] = sRGB(0x8f9c90);
  pal[P.RIM] = sRGB(city ? 0xb4b7bb : (r() < 0.6 ? 0x141416 : 0xb0b3b7));
  if (over) for (const k in over) if (P[k] !== undefined) pal[P[k]] = sRGB(over[k]);
  return pal;
}

// 공유 속성(position·normal·uv·index)을 참조하고 color 만 새로 만든 도형
function instGeo(part, pal) {
  const base = part.geo, g = new THREE.BufferGeometry(), n = part.pid.length, col = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) { const c = pal[part.pid[k]]; col[k * 3] = c[0] * part.mul[k * 3]; col[k * 3 + 1] = c[1] * part.mul[k * 3 + 1]; col[k * 3 + 2] = c[2] * part.mul[k * 3 + 2]; }
  g.setAttribute('position', base.attributes.position); g.setAttribute('normal', base.attributes.normal); g.setAttribute('uv', base.attributes.uv);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(base.index);
  g.boundingSphere = base.boundingSphere; g.boundingBox = base.boundingBox;
  return g;
}
// 공유 속성은 남기고 인스턴스 몫(color, VAO)만 해제
function freeGeo(g) { g.deleteAttribute('position'); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g.setIndex(null); g.dispose(); }

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1), _Y = new THREE.Vector3(0, 1, 0);

/**
 * 자전거 한 대.
 * opts = { kind: 'road'|'city', color: 0xRRGGBB(프레임색), lod: 'hi'|'lo', seed, colors: { FRAME2, TAPE, SADDLE, BOTTLE, RIM, ... } }
 */
export function makeBike(opts = {}) {
  const kind = opts.kind === 'city' ? 'city' : 'road', lod = opts.lod === 'lo' ? 'lo' : 'hi';
  const M = getModel(kind, lod), d = M.d, mat = bikeMaterial(), geos = [];
  let pal = bikePalette(kind, opts.color, opts.seed || 0, opts.colors);
  const mk = part => { const g = instGeo(part, pal); geos.push({ g, part }); const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; return m; };

  const group = new THREE.Group();
  const frame = mk(M.frame); group.add(frame);
  const pivot = new THREE.Group(); pivot.position.copy(M.pivot); pivot.rotation.x = M.tilt; group.add(pivot);
  const steerG = new THREE.Group(); pivot.add(steerG);
  steerG.add(mk(M.steer));
  const wf = mk(M.wheel), wr = new THREE.Mesh(wf.geometry, mat);
  wr.castShadow = wr.receiveShadow = true;
  wf.position.copy(M.axleFLocal); steerG.add(wf);
  wr.position.copy(d.axleR); group.add(wr);
  const crank = mk(M.crank); crank.position.copy(d.BB); group.add(crank);
  let pedals = null;
  if (M.pedal) {
    const g = instGeo(M.pedal, pal); geos.push({ g, part: M.pedal });
    pedals = new THREE.InstancedMesh(g, mat, 2);
    pedals.position.copy(d.BB); pedals.castShadow = pedals.receiveShadow = true;
    pedals.boundingSphere = new THREE.Sphere(new THREE.Vector3(), d.crank + 0.2);
    group.add(pedals);
  }

  const st = { wheelAngle: 0, crankAngle: 0, steer: 0, pitchL: 0, pitchR: 0 };
  function updatePedals() {
    if (!pedals) return;
    const c = Math.cos(st.crankAngle), s = Math.sin(st.crankAngle), L = d.crank;
    for (let k = 0; k < 2; k++) {
      const sx = k ? -1 : 1;
      _q.setFromEuler(_e.set(-(k ? st.pitchL : st.pitchR), 0, 0));
      pedals.setMatrixAt(k, _m.compose(_p.set(sx * d.q, sx * L * c, -sx * L * s), _q, _one));
    }
    pedals.instanceMatrix.needsUpdate = true;
  }
  const api = {
    group, kind, lod, wheelRadius: d.R, rearZ: d.rearZ, frontZ: d.frontZ, wheelbase: d.wb, trail: d.trail, crankLength: d.crank, saddleHeight: M.saddle.y,
    grip: M.grip, tris: M.tris,
    headlight: M.headlight.clone(), taillight: M.taillight.clone(),
    /** wheelAngle: 굴러간 각(rad, 전진 +), crankAngle: 0 = 오른쪽 크랭크가 위, 증가 = 전진 페달링, steer: + = 왼쪽 */
    set(o = {}) {
      if (o.wheelAngle !== undefined) { st.wheelAngle = o.wheelAngle; wf.rotation.x = wr.rotation.x = -o.wheelAngle; }
      if (o.steer !== undefined) { st.steer = o.steer; steerG.rotation.y = o.steer; }
      if (o.crankAngle !== undefined) { st.crankAngle = o.crankAngle; crank.rotation.x = -o.crankAngle; updatePedals(); }
      return api;
    },
    /** 페달 기울기(rad, 앞코가 내려가면 +). 라이더의 발 각도(human.footPitchL/R)를 넘기면 페달이 발을 따라간다 */
    setPedalPitch(l = 0, r = 0) { st.pitchL = l; st.pitchR = r; updatePedals(); return api; },
    /** 현재 상태 기준 접점 (group 로컬). pedalL/R 은 페달 윗면 중심, grip 은 road=후드 윗면 / city=그립 중심, gripDir 은 그립 축(바깥쪽) */
    anchors(out = {}) {
      const c = Math.cos(st.crankAngle), s = Math.sin(st.crankAngle), L = d.crank;
      (out.saddle ||= new THREE.Vector3()).copy(M.saddle);
      (out.pedalR ||= new THREE.Vector3()).set(d.q, d.bbY + L * c + M.pedalTop, -L * s);
      (out.pedalL ||= new THREE.Vector3()).set(-d.q, d.bbY - L * c + M.pedalTop, L * s);
      for (const [k, src] of [['gripL', M.gripL], ['gripR', M.gripR], ['headlight', M.headLocal]])
        (out[k] ||= new THREE.Vector3()).copy(src).applyAxisAngle(_Y, st.steer).applyMatrix4(M.fwd);
      for (const [k, src] of [['gripDirL', M.gripDirL], ['gripDirR', M.gripDirR]])
        (out[k] ||= new THREE.Vector3()).copy(src).applyAxisAngle(_Y, st.steer).transformDirection(M.fwd);
      (out.taillight ||= new THREE.Vector3()).copy(M.taillight);
      out.grip = M.grip; out.steer = st.steer;
      return out;
    },
    /** 프레임색 등을 바꾼다 (풀에서 재사용할 때). colors 는 makeBike 의 opts.colors 와 같다 */
    setColors(color, seed = 0, colors = null) {
      pal = bikePalette(kind, color, seed, colors);
      for (const { g, part } of geos) {
        const a = g.attributes.color, n = part.pid.length;
        for (let k = 0; k < n; k++) { const c = pal[part.pid[k]]; a.array[k * 3] = c[0] * part.mul[k * 3]; a.array[k * 3 + 1] = c[1] * part.mul[k * 3 + 1]; a.array[k * 3 + 2] = c[2] * part.mul[k * 3 + 2]; }
        a.needsUpdate = true;
      }
      return api;
    },
    dispose() { for (const { g } of geos) freeGeo(g); if (pedals) pedals.dispose(); group.removeFromParent(); },
  };
  api.set({ wheelAngle: 0, crankAngle: 0, steer: 0 });
  group.userData.bike = api;
  return api;
}
