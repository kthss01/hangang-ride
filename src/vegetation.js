// 식생: 절차적 나무(가지 구조 + 잎 카드), 카메라 주변 잔디 잎, 강가 억새.
// 나무는 종마다 고/저 LOD 도형을 만들어 구간 단위 InstancedMesh 로 배치한다.
import * as THREE from '../vendor/three.module.min.js';
import { patch, U, NBR } from './materials.js';
import { canvasTexture } from './texgen.js';
import { px, bankD, leftD, groundH, bridgeNear, rng, GLSL_WORLD, GLSL_PX, SECTION, Z_MAX } from './world.js';

const TAU = Math.PI * 2, CHUNK = 80;

// ---------------------------------------------------------------- 잎 텍스처 (2D 캔버스)
function leafShape(ctx, x, y, len, wid, dirAng, fill, vein) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(dirAng + Math.PI / 2);
  ctx.beginPath(); ctx.moveTo(0, 0);
  ctx.bezierCurveTo(wid, -len * 0.22, wid * 0.85, -len * 0.72, 0, -len);
  ctx.bezierCurveTo(-wid * 0.85, -len * 0.72, -wid, -len * 0.22, 0, 0);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = vein; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * 0.9); ctx.stroke();
  ctx.restore();
}
const leafColor = (r, z) => `hsl(${82 + r() * 30},${34 + r() * 18}%,${13 + z * 15 + r() * 5}%)`;

function broadleafAtlas() {
  const S = 512, cv = document.createElement('canvas'); cv.width = cv.height = S * 2;
  const ctx = cv.getContext('2d'), r = rng(11);
  for (let cell = 0; cell < 4; cell++) {
    const ox = (cell % 2) * S, oy = (cell >> 1) * S, cx = ox + S / 2, cy = oy + S / 2, leaves = [];
    ctx.save(); ctx.beginPath(); ctx.rect(ox, oy, S, S); ctx.clip();
    const nTw = 13 + (r() * 3 | 0), long = cell === 1 || cell === 2 ? 1.2 : 1;
    for (let t = 0; t < nTw; t++) {
      const a0 = t / nTw * TAU + r() * 0.6, L = S * (0.27 + 0.17 * r()), bend = (r() - 0.5), n = 14 + (r() * 5 | 0);
      ctx.strokeStyle = 'rgb(52,40,27)'; ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(cx, cy);
      for (let k = 1; k <= n; k++) {
        const u = k / n, a = a0 + bend * u, x = cx + Math.cos(a) * L * u, y = cy + Math.sin(a) * L * u;
        ctx.lineTo(x, y);
        const len = S * (0.040 + 0.024 * r()) * long;
        leaves.push({ x, y, a: a + (k % 2 ? 1 : -1) * (0.5 + 0.6 * r()), len, wid: len * (0.36 + 0.1 * r()) / long, z: r() });
        if (k === n) leaves.push({ x, y, a, len, wid: len * 0.4 / long, z: r() });
      }
      ctx.stroke();
    }
    for (let k = 0; k < 250; k++) {
      const a = r() * TAU, d = S * 0.41 * Math.sqrt(r()), len = S * (0.038 + 0.024 * r()) * long;
      leaves.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, a: r() * TAU, len, wid: len * 0.4 / long, z: r() });
    }
    leaves.sort((p, q) => p.z - q.z);
    for (const l of leaves) leafShape(ctx, l.x, l.y, l.len, l.wid, l.a, leafColor(r, l.z), `hsla(95,30%,${30 + l.z * 12}%,0.55)`);
    ctx.restore();
  }
  return canvasTexture(cv, { fill: [52, 76, 30], aniso: 4 });
}

// 버드나무: 늘어진 가지 다발 (세로로 긴 텍스처)
function willowTexture() {
  const Wd = 256, Hd = 1024, cv = document.createElement('canvas'); cv.width = Wd; cv.height = Hd;
  const ctx = cv.getContext('2d'), r = rng(23);
  const NS = 15, order = [];
  for (let s = 0; s < NS; s++) order.push([s, r()]);
  order.sort((p, q) => p[1] - q[1]);
  for (const [s, z] of order) {
    // 가닥은 위쪽 가운데에서 부채꼴로 퍼졌다가 아래로 늘어진다 (카드 윗변이 직선으로 보이지 않게)
    const xn = (s + 0.2 + r() * 0.6) / NS, x0 = Wd * (0.05 + 0.90 * xn), len = Hd * (0.44 + 0.54 * Math.sin(Math.PI * xn)) * (0.82 + 0.18 * r()), sway = (r() - 0.5) * 26;
    ctx.strokeStyle = `hsl(70,30%,${15 + z * 8}%)`; ctx.lineWidth = 1.6; ctx.beginPath();
    const pts = [];
    for (let k = 0; k <= 48; k++) {
      const u = k / 48, sp = 1 - Math.pow(1 - Math.min(1, u / 0.2), 2);
      pts.push([Wd / 2 + (x0 - Wd / 2) * sp + Math.sin(u * 2.4 + s) * 7 * sp + sway * u * u, u * len]);
    }
    ctx.moveTo(pts[0][0], pts[0][1]); for (const p of pts) ctx.lineTo(p[0], p[1]); ctx.stroke();
    for (let k = 1; k <= 48; k++) for (const side of [-1, 1]) {
      if (r() < 0.12) continue;
      const [x, y] = pts[k], ll = 22 + r() * 14;
      leafShape(ctx, x, y, ll, 3.6 + r() * 1.6, Math.PI / 2 + side * (0.35 + r() * 0.55), `hsl(${74 + r() * 22},${36 + r() * 14}%,${14 + z * 11 + r() * 5}%)`, 'hsla(80,30%,36%,0.4)');
    }
  }
  return canvasTexture(cv, { fill: [58, 76, 30], aniso: 4 });
}

// 억새·갈대 포기
function reedTexture() {
  const Wd = 512, Hd = 1024, cv = document.createElement('canvas'); cv.width = Wd; cv.height = Hd;
  const ctx = cv.getContext('2d'), r = rng(37);
  ctx.lineCap = 'round';
  const stems = [];
  for (let s = 0; s < 46; s++) stems.push({ a: (r() - 0.5) * 0.9, h: Hd * (0.5 + 0.46 * r()), c: (r() - 0.5) * 0.5, plume: r() < 0.28, z: r(), x: Wd / 2 + (r() - 0.5) * 70 });
  stems.sort((p, q) => p.z - q.z);
  for (const s of stems) {
    const tipX = s.x + Math.sin(s.a) * s.h + s.c * s.h * 0.35, tipY = Hd - Math.cos(s.a) * s.h;
    const cxp = s.x + Math.sin(s.a) * s.h * 0.55, cyp = Hd - s.h * 0.6;
    const g = ctx.createLinearGradient(0, Hd, 0, tipY);
    g.addColorStop(0, `hsl(${80 + r() * 20},${34 + r() * 14}%,${13 + s.z * 8}%)`); g.addColorStop(1, `hsl(${62 + r() * 22},${34 + r() * 12}%,${24 + s.z * 13}%)`);
    ctx.strokeStyle = g; ctx.lineWidth = s.plume ? 2.6 : 3.4 + r() * 2.5;
    ctx.beginPath(); ctx.moveTo(s.x, Hd); ctx.quadraticCurveTo(cxp, cyp, tipX, tipY); ctx.stroke();
    if (s.plume) {
      const dirx = tipX - cxp, diry = tipY - cyp, dl = Math.hypot(dirx, diry), ux = dirx / dl, uy = diry / dl;
      for (let k = 0; k < 150; k++) {
        const u = r(), w = Math.sin(u * Math.PI) * 13 + 2, off = (r() - 0.5) * 2 * w;
        const bx = tipX - ux * u * 120 - uy * off * 0.3, by = tipY - uy * u * 120 + ux * off * 0.3;
        ctx.strokeStyle = `hsla(${40 + r() * 16},${20 + r() * 14}%,${50 + r() * 22}%,0.8)`; ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - uy * off + ux * 9, by + ux * off + uy * 9 - 5); ctx.stroke();
      }
    }
  }
  return canvasTexture(cv, { fill: [72, 88, 40], aniso: 4 });
}

// ---------------------------------------------------------------- 바람 (나무·억새 공용 정점 변위)
const WIND_GLSL = `
uniform float uTime; uniform vec4 uWind;
#ifndef HG_NO_AWIND
attribute vec4 aWind;
#endif
vec3 hgWind(vec3 p, vec4 w){
  vec3 ip = vec3(0.0);
#ifdef USE_INSTANCING
  ip = instanceMatrix[3].xyz;
#endif
  float ph = ip.x * 0.13 + ip.z * 0.17, h = max(p.y, 0.0), g = uWind.z;
  float sway = sin(uTime * 1.1 + ph) * 0.6 + sin(uTime * 2.3 + ph * 1.7) * 0.4;
  vec3 off = vec3(uWind.x, 0.0, uWind.y) * (h * h * 0.0011 * g * sway);
  float bs = sin(uTime * 1.9 + ph + p.x * 0.7 + p.z * 0.6 + p.y * 0.35);
  off += vec3(uWind.x, 0.25, uWind.y) * (bs * 0.012 * h * g);
  off += vec3(sin(uTime * 5.1 + w.x * 40.0), cos(uTime * 4.3 + w.x * 31.0), sin(uTime * 6.2 + w.x * 17.0)) * (0.03 * w.y * g);
  off += vec3(uWind.x, 0.0, uWind.y) * (sin(uTime * 1.3 + ph + w.x * 6.0) * 0.22 * w.z * g);
  return off;
}`;
const WIND_APPLY = `#include <begin_vertex>
#ifdef HG_NO_AWIND
  transformed += hgWind( transformed, vec4( 0.0 ) );
#else
  transformed += hgWind( transformed, aWind ); vTrunk = aWind.w;
#endif`;
// 멀어질수록 잎이 얇아지지 않도록 밉 단계에 따라 알파를 보정. 저 LOD 의 줄기 면은 불투명 처리.
const LEAF_MAP = `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  vec2 hgTw = vMapUv * 1024.0;
  float hgLod = max( 0.0, 0.5 * log2( max( dot( dFdx( hgTw ), dFdx( hgTw ) ), dot( dFdy( hgTw ), dFdy( hgTw ) ) ) ) );
  sampledDiffuseColor.a = mix( clamp( sampledDiffuseColor.a * ( 1.0 + min( hgLod, 4.0 ) * HG_ABOOST ), 0.0, 1.0 ), 1.0, vTrunk );
  sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, vec3( 1.0 ), vTrunk );
  diffuseColor *= sampledDiffuseColor;
#endif`;

function foliageMaterials(tex, trans, boost = 0.30) {
  const ab = boost.toFixed(3);
  const mat = patch(new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, alphaTest: 0.42, alphaToCoverage: true, roughness: 0.6, metalness: 0, vertexColors: true }), {
    key: 'leaf' + ab, foliage: true, trans, spec: 0.3, defines: { HG_ABOOST: ab },
    vpars: WIND_GLSL.replace('uniform float uTime; uniform vec4 uWind;', 'uniform float uTime; uniform vec4 uWind; varying float vTrunk;'),
    vrep: [['#include <begin_vertex>', WIND_APPLY]],
    fpars: 'varying float vTrunk;\n',
    frep: [['#include <map_fragment>', LEAF_MAP], ['#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal ); nonPerturbedNormal = normal;']],
  });
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.42, side: THREE.DoubleSide });
  depth.onBeforeCompile = s => {
    s.uniforms.uTime = U.uTime; s.uniforms.uWind = U.uWind;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vTrunk;\n' + WIND_GLSL).replace('#include <begin_vertex>', WIND_APPLY);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vTrunk;').replace('#include <map_fragment>', LEAF_MAP);
  };
  depth.defines = { HG_ABOOST: ab };
  depth.customProgramCacheKey = () => 'hg:leafdepth' + ab;
  return { mat, depth };
}

// ---------------------------------------------------------------- 나무 생성
const SPECIES = {
  zelkova: { tex: 'leaf', R: 0.27, depth: 3, segs: [4, 4, 3, 3], len: [2.8, 4.6, 2.7, 1.4], kids: [5, 4, 3], from: [0.68, 0.35, 0.3], spread: [0.62, 0.7, 0.8], taper: [0.8, 0.5, 0.5, 0.4], kr: [0.6, 0.6, 0.6], wob: [0.06, 0.2, 0.3, 0.4], lift: [0, 0.05, 0.02, 0], leafN: 9, leafS: [1.0, 1.55], leafR: 0.6, tint: [0.95, 1.0, 0.82] },
  cherry: { tex: 'leaf', R: 0.21, depth: 3, segs: [3, 4, 3, 3], len: [1.9, 3.7, 2.3, 1.2], kids: [4, 4, 3], from: [0.7, 0.3, 0.3], spread: [0.95, 0.75, 0.85], taper: [0.85, 0.5, 0.5, 0.4], kr: [0.62, 0.6, 0.6], wob: [0.1, 0.25, 0.3, 0.4], lift: [0, 0.03, 0.0, -0.03], leafN: 9, leafS: [0.95, 1.4], leafR: 0.55, tint: [0.80, 0.92, 0.80] },
  poplar: { tex: 'leaf', R: 0.3, depth: 2, segs: [9, 3, 2], len: [15.5, 2.9, 1.1], kids: [30, 3], from: [0.15, 0.3], spread: [0.8, 0.6], taper: [0.2, 0.5, 0.4], kr: [0.3, 0.6], wob: [0.03, 0.2, 0.3], lift: [0, 0.14, 0.05], lenFall: 0.78, leafN: 6, leafS: [1.0, 1.5], leafR: 0.45, leafOn2: true, tint: [0.86, 1.02, 0.70] },
  willow: { tex: 'willow', R: 0.3, depth: 3, segs: [3, 4, 4, 3], len: [2.4, 4.3, 2.9, 1.7], kids: [4, 4, 3], from: [0.7, 0.35, 0.3], spread: [0.8, 0.75, 0.9], taper: [0.85, 0.5, 0.5, 0.4], kr: [0.62, 0.6, 0.6], wob: [0.12, 0.25, 0.3, 0.3], lift: [0, 0.03, -0.10, -0.28], leafN: 8, leafS: [0.9, 1.3], leafR: 0.42, strands: true, tint: [1.0, 1.0, 0.85] },
  bush: { tex: 'leaf', bush: true, leafS: [0.9, 1.4], tint: [0.78, 0.9, 0.7] },
};
// 같은 수종이라도 모양이 다른 개체를 섞는다 [수종, 시드]
const VARIANTS = [['zelkova', 3], ['zelkova', 14], ['cherry', 8], ['cherry', 21], ['poplar', 5], ['willow', 9], ['willow', 17], ['bush', 4]];
const BARK_LIN = [0.078, 0.068, 0.058];

function genTree(seed, P) {
  const r = rng(seed), branches = [], cards = [];
  if (P.bush) {
    for (let k = 0; k < 34; k++) {
      const a = r() * TAU, e = Math.acos(r()), rr = 0.95 * Math.cbrt(0.3 + 0.7 * r());
      cards.push({ c: new THREE.Vector3(Math.cos(a) * Math.sin(e) * rr * 1.15, 0.25 + Math.cos(e) * rr * 0.95, Math.sin(a) * Math.sin(e) * rr * 1.15), s: P.leafS[0] + (P.leafS[1] - P.leafS[0]) * r(), seed: r() });
    }
    return { branches, cards };
  }
  const up = new THREE.Vector3(0, 1, 0), xx = new THREE.Vector3(1, 0, 0);
  function deflect(tan, ang, az) {
    const u = new THREE.Vector3().crossVectors(Math.abs(tan.y) < 0.95 ? up : xx, tan).normalize(), v = new THREE.Vector3().crossVectors(tan, u);
    return tan.clone().multiplyScalar(Math.cos(ang)).addScaledVector(u, Math.cos(az) * Math.sin(ang)).addScaledVector(v, Math.sin(az) * Math.sin(ang)).normalize();
  }
  function grow(p0, dir, len, r0, depth) {
    const n = P.segs[depth], pts = [p0.clone()], rads = [r0], d = dir.clone(); let p = p0.clone();
    const r1 = Math.max(0.012, r0 * P.taper[depth]), w = P.wob[depth];
    for (let i = 1; i <= n; i++) {
      d.x += (r() - 0.5) * w; d.z += (r() - 0.5) * w; d.y += (r() - 0.5) * w * 0.5 + P.lift[depth]; d.normalize();
      p = p.clone().addScaledVector(d, len / n);
      if (depth > 0 && p.y < 1.4) p.y = 1.4 + r() * 0.3;
      pts.push(p); rads.push(r0 + (r1 - r0) * i / n);
    }
    branches.push({ pts, rads, depth });
    if (depth < P.depth) {
      const nk = P.kids[depth]; let az = r() * TAU;
      for (let c = 0; c < nk; c++) {
        const t = P.from[depth] + (1 - P.from[depth]) * (c + 0.2 + 0.6 * r()) / nk;
        const f = Math.min(n - 0.001, t * n), i0 = f | 0, ft = f - i0;
        const pos = pts[i0].clone().lerp(pts[i0 + 1], ft), tan = pts[i0 + 1].clone().sub(pts[i0]).normalize();
        const rr = rads[i0] + (rads[i0 + 1] - rads[i0]) * ft;
        az += 2.399 + (r() - 0.5) * 0.9;
        const fall = P.lenFall && depth === 0 ? 1 - P.lenFall * (t - P.from[0]) / (1 - P.from[0]) : 1;
        grow(pos, deflect(tan, P.spread[depth] * (0.75 + 0.5 * r()), az), P.len[depth + 1] * (0.75 + 0.5 * r()) * fall, Math.min(rr * 0.9, r0 * P.kr[depth]), depth + 1);
      }
    }
    if (depth >= P.depth - (P.leafOn2 ? 1 : 0) && depth > 0) {
      const nL = depth === P.depth ? P.leafN : Math.ceil(P.leafN * 0.45);
      for (let k = 0; k < nL; k++) {
        const t = 0.22 + 0.82 * (k + r()) / nL, f = Math.min(n - 0.001, t * n), i0 = f | 0;
        const c = pts[i0].clone().lerp(pts[i0 + 1], f - i0);
        c.x += (r() - 0.5) * 2 * P.leafR; c.y += (r() - 0.5) * 1.6 * P.leafR; c.z += (r() - 0.5) * 2 * P.leafR;
        cards.push({ c, s: P.leafS[0] + (P.leafS[1] - P.leafS[0]) * r(), seed: r() });
      }
    }
  }
  grow(new THREE.Vector3(0, -0.2, 0), new THREE.Vector3((r() - 0.5) * 0.08, 1, (r() - 0.5) * 0.08).normalize(), P.len[0] + 0.2, P.R, 0);
  if (P.lenFall) { // 원추형 수관의 꼭대기 채우기
    const top = branches[0].pts.at(-1);
    for (let k = 0; k < 8; k++) cards.push({ c: top.clone().add(new THREE.Vector3((r() - 0.5) * 0.8, -r() * 1.6, (r() - 0.5) * 0.8)), s: 1.1, seed: r() });
  }
  return { branches, cards };
}

// 가지 폴리라인을 따라 링을 이어 붙인 관. straight 면 양 끝점만 쓴다 (잔가지).
function addTube(o, br, seg, wind, straight) {
  const pts = straight ? [br.pts[0], br.pts.at(-1)] : br.pts, rads = straight ? [br.rads[0], br.rads.at(-1)] : br.rads;
  const n = pts.length, base = o.p.length / 3;
  const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), tmp = new THREE.Vector3();
  T.subVectors(pts[1], pts[0]).normalize();
  N.set(1, 0, 0); if (Math.abs(T.x) > 0.9) N.set(0, 0, 1);
  N.addScaledVector(T, -N.dot(T)).normalize();
  const uRep = Math.max(1, Math.round(TAU * rads[0]));
  let acc = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) { tmp.subVectors(pts[i], pts[i - 1]); acc += tmp.length(); }
    T.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    N.addScaledVector(T, -N.dot(T)).normalize(); B.crossVectors(T, N);
    for (let j = 0; j <= seg; j++) {
      const a = j / seg * TAU, cx = Math.cos(a), sx = Math.sin(a);
      tmp.copy(N).multiplyScalar(cx).addScaledVector(B, sx);
      o.n.push(tmp.x, tmp.y, tmp.z);
      o.p.push(pts[i].x + tmp.x * rads[i], pts[i].y + tmp.y * rads[i], pts[i].z + tmp.z * rads[i]);
      o.u.push(j / seg * uRep, acc);
      if (wind) { o.c.push(BARK_LIN[0], BARK_LIN[1], BARK_LIN[2]); o.w.push(0, 0, 0, 1); }
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
    const a = base + i * (seg + 1) + j, b = a + seg + 1;
    o.i.push(a, a + 1, b + 1, a, b + 1, b);
  }
}

function addCards(o, cards, P, order, scale, r) {
  const center = new THREE.Vector3(); let n = 0;
  for (const c of cards) { center.add(c.c); n++; }
  center.multiplyScalar(1 / Math.max(1, n));
  let rad = 0; for (const c of cards) rad = Math.max(rad, c.c.distanceTo(center));
  const out = new THREE.Vector3(), q = new THREE.Vector3(), nr = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), v = new THREE.Vector3(), vn = new THREE.Vector3();
  for (const k of order) {
    const cd = cards[k], base = o.p.length / 3;
    out.subVectors(cd.c, center); const dIn = out.length() / (rad + 1e-4); out.normalize();
    let ao = 0.36 + 0.64 * Math.min(1, Math.max(0, (dIn - 0.2) / 0.75));
    ao *= 0.78 + 0.22 * Math.min(1, Math.max(0, ((cd.c.y - center.y) / (rad + 1e-4) + 1) / 1.5));
    const tr = 0.9 + 0.2 * r(), tg = 0.92 + 0.16 * r(), tb = 0.85 + 0.3 * r();
    const col = [ao * tr * P.tint[0], ao * tg * P.tint[1], ao * tb * P.tint[2]];
    if (P.strands) {
      const a = r() * TAU, w = cd.s * scale * (0.62 + 0.5 * r()), h = Math.min((1.5 + 2.6 * r() * r() + 1.0 * r()) * Math.sqrt(scale), cd.c.y - 0.7 - 0.6 * r());
      if (h < 0.8) continue;
      t.set(Math.cos(a) * w / 2, 0, Math.sin(a) * w / 2);
      const flip = r() < 0.5, u0 = flip ? 1 : 0, u1 = flip ? 0 : 1;
      const corners = [[-1, 0, u0, 1], [1, 0, u1, 1], [1, -h, u1, 1 - Math.min(1, h / 3.9)], [-1, -h, u0, 1 - Math.min(1, h / 3.9)]];
      vn.copy(out).multiplyScalar(0.7).add(q.set(0, 0.55, 0)).normalize();
      for (const [sx, dy, uu, vv] of corners) {
        o.p.push(cd.c.x + t.x * sx, cd.c.y + dy, cd.c.z + t.z * sx); o.n.push(vn.x, vn.y, vn.z); o.u.push(uu, vv);
        const dk = dy < 0 ? 0.8 : 1; o.c.push(col[0] * dk, col[1] * dk, col[2] * dk); o.w.push(cd.seed, dy < 0 ? 1 : 0.25, dy < 0 ? 1 : 0, 0);
      }
    } else {
      q.set(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
      nr.copy(out).multiplyScalar(0.55).addScaledVector(q, 0.45).normalize();
      q.set(r() - 0.5, r() - 0.5, r() - 0.5); t.crossVectors(nr, q).normalize(); b.crossVectors(nr, t);
      const s = cd.s * scale / 2, cell = (cd.seed * 4) | 0, u0 = (cell % 2) * 0.5 + 0.004, v0 = (cell >> 1) * 0.5 + 0.004, du = 0.492;
      const corners = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
      for (const [sx, sy, uu, vv] of corners) {
        v.copy(cd.c).addScaledVector(t, sx * s).addScaledVector(b, sy * s);
        vn.copy(out).multiplyScalar(0.8).addScaledVector(t, sx * 0.22).addScaledVector(b, sy * 0.22); vn.y += 0.2; vn.normalize();
        o.p.push(v.x, v.y, v.z); o.n.push(vn.x, vn.y, vn.z); o.u.push(u0 + uu * du, v0 + vv * du);
        o.c.push(col[0], col[1], col[2]); o.w.push(cd.seed, 1, 0, 0);
      }
    }
    o.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

function toGeometry(o, withWind) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(o.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(o.n, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(o.u, 2));
  if (withWind) { g.setAttribute('color', new THREE.Float32BufferAttribute(o.c, 3)); g.setAttribute('aWind', new THREE.Float32BufferAttribute(o.w, 4)); }
  g.setIndex(o.i); g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

/**
 * 개체 도형: hi = {bark, leaves}, lo = 잎+줄기 한 덩어리.
 * hi 도형의 인덱스는 "그림자에 필요한 부분"이 앞에 오도록 정렬해, 그림자 패스에서는 앞부분만 그린다.
 */
function buildSpecies(name, seed) {
  const P = SPECIES[name], tree = genTree(seed, P), r = rng(seed + 77);
  const bark = { p: [], n: [], u: [], i: [] }, hi = { p: [], n: [], u: [], c: [], w: [], i: [] }, lo = { p: [], n: [], u: [], c: [], w: [], i: [] };
  const brs = tree.branches.slice().sort((a, b) => a.depth - b.depth);
  let barkShadow = 0;
  for (const br of brs) {
    const twig = br.depth === P.depth;
    if (twig && !barkShadow) barkShadow = bark.i.length;
    addTube(bark, br, [10, 6, 4, 3][br.depth], false, twig);
    if (br.depth === 0 || (br.depth === 1 && !P.lenFall)) addTube(lo, br, br.depth === 0 ? 6 : 4, true, false);
  }
  const n = tree.cards.length, first = [], rest = [], third = [];
  for (let k = 0; k < n; k++) { (k % 5 < 3 ? first : rest).push(k); if (k % 3 === 0) third.push(k); }
  addCards(hi, tree.cards, P, first, 1, r);
  const leafShadow = hi.i.length;
  addCards(hi, tree.cards, P, rest, 1, r);
  addCards(lo, tree.cards, P, third, 1.75, r);
  const out = { name, P, bark: brs.length ? toGeometry(bark, false) : null, leaves: toGeometry(hi, true), lo: toGeometry(lo, true) };
  if (out.bark && barkShadow) out.bark.userData.shadowCount = barkShadow;
  if (leafShadow) out.leaves.userData.shadowCount = leafShadow;
  return out;
}

// 그림자 패스에서는 도형의 앞부분(굵은 가지, 잎의 60%)만 그린다
function shadowLOD(mesh) {
  const g = mesh.geometry, n = g.userData.shadowCount;
  if (!n) return mesh;
  mesh.onBeforeShadow = () => { g.setDrawRange(0, n); };
  mesh.onAfterShadow = () => { g.setDrawRange(0, Infinity); };
  return mesh;
}

// ---------------------------------------------------------------- 원경 임포스터
// 실제 hi 도형을 옆에서 찍어 아틀라스로 굽고, 먼 구간은 카메라를 향하는 판 한 장으로 그린다.
function bakeImpostors(renderer, variants, tex, barkMap) {
  const CW = 256, CH = 512, n = variants.length, Wd = CW * n;
  const rt = new THREE.WebGLRenderTarget(Wd, CH, { samples: 4, depthBuffer: true });
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const vs = `varying vec2 vUv; varying vec3 vC;
void main(){ vUv = uv; vC = vec3( 1.0 );
#ifdef USE_COLOR
  vC = color;
#endif
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`;
  const leafFs = 'uniform sampler2D map; varying vec2 vUv; varying vec3 vC; void main(){ vec4 t = texture2D( map, vUv ); if ( t.a < 0.42 ) discard; gl_FragColor = vec4( sqrt( t.rgb * vC ), 1.0 ); }';
  const barkFs = 'uniform sampler2D map; varying vec2 vUv; varying vec3 vC; void main(){ gl_FragColor = vec4( sqrt( texture2D( map, vUv ).rgb * 0.75 ), 1.0 ); }';
  const mk = (map, fs, vc) => new THREE.ShaderMaterial({ uniforms: { map: { value: map } }, vertexShader: vs, fragmentShader: fs, vertexColors: vc, side: THREE.DoubleSide });
  const mats = { leaf: mk(tex.leaf, leafFs, true), willow: mk(tex.willow, leafFs, true), bark: mk(barkMap, barkFs, false) };
  const prevRT = renderer.getRenderTarget(), prevAuto = renderer.autoClear, cc = new THREE.Color(), ca = renderer.getClearAlpha();
  renderer.getClearColor(cc);
  renderer.autoClear = false; renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(rt); renderer.clear();
  const cells = [], box = new THREE.Box3();
  variants.forEach((v, k) => {
    box.copy(v.leaves.boundingBox); if (v.bark) box.union(v.bark.boundingBox);
    const R = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z) * 1.03, y0 = Math.min(0, box.min.y), y1 = box.max.y * 1.02;
    cam.left = -R; cam.right = R; cam.bottom = y0; cam.top = y1; cam.position.set(0, 0, 200); cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const meshes = [new THREE.Mesh(v.leaves, mats[v.P.tex])]; if (v.bark) meshes.push(new THREE.Mesh(v.bark, mats.bark));
    for (const m of meshes) { m.frustumCulled = false; scene.add(m); }
    rt.viewport.set(k * CW, 0, CW, CH); rt.scissor.set(k * CW, 0, CW, CH); rt.scissorTest = true;
    renderer.setRenderTarget(rt); renderer.render(scene, cam);
    for (const m of meshes) scene.remove(m);
    cells.push({ u0: k / n, u1: (k + 1) / n, halfW: R, h: y1 - y0, y0 });
  });
  const buf = new Uint8Array(Wd * CH * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, Wd, CH, buf);
  renderer.setRenderTarget(prevRT); renderer.autoClear = prevAuto; renderer.setClearColor(cc, ca);
  // MSAA 로 섞인 가장자리 색을 되돌리고, 투명 화소는 셀 평균색으로 채운다 (밉맵의 어두운 테두리 방지)
  for (let k = 0; k < n; k++) {
    let sr = 0, sg = 0, sb = 0, sa = 0;
    for (let y = 0; y < CH; y++) for (let x = k * CW; x < (k + 1) * CW; x++) { const o = (y * Wd + x) * 4, a = buf[o + 3]; sr += buf[o]; sg += buf[o + 1]; sb += buf[o + 2]; sa += a; }
    if (!sa) continue;
    sr = sr / sa * 255; sg = sg / sa * 255; sb = sb / sa * 255;
    for (let y = 0; y < CH; y++) for (let x = k * CW; x < (k + 1) * CW; x++) {
      const o = (y * Wd + x) * 4, a = buf[o + 3];
      if (a === 0) { buf[o] = sr; buf[o + 1] = sg; buf[o + 2] = sb; }
      else if (a < 255) { const f = 255 / a; buf[o] = Math.min(255, buf[o] * f); buf[o + 1] = Math.min(255, buf[o + 1] * f); buf[o + 2] = Math.min(255, buf[o + 2] * f); }
    }
  }
  const t = new THREE.DataTexture(buf, Wd, CH, THREE.RGBAFormat);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true;
  rt.dispose(); for (const k in mats) mats[k].dispose();
  return { tex: t, cells };
}

const IMP_MAP = `
#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  sampledDiffuseColor.rgb *= sampledDiffuseColor.rgb;
  vec2 hgTw = vMapUv * vec2( 2048.0, 512.0 );
  float hgLod = max( 0.0, 0.5 * log2( max( dot( dFdx( hgTw ), dFdx( hgTw ) ), dot( dFdy( hgTw ), dFdy( hgTw ) ) ) ) );
  sampledDiffuseColor.a = clamp( sampledDiffuseColor.a * ( 1.0 + min( hgLod, 3.0 ) * 0.2 ), 0.0, 1.0 );
  diffuseColor *= sampledDiffuseColor;
#endif`;

function impostorMaterial(tex) {
  return patch(new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, alphaTest: 0.4, alphaToCoverage: true, roughness: 0.7, metalness: 0, vertexColors: true }), {
    key: 'imp', foliage: true, spec: 0.25,
    vpars: 'attribute vec4 aCard;\n',
    vrep: [
      ['#include <beginnormal_vertex>', `
vec2 hgF = normalize( cameraPosition.xz - position.xz + vec2( 1e-4 ) ); vec2 hgR = vec2( hgF.y, -hgF.x );
vec3 objectNormal = normalize( vec3( hgR.x, 0.0, hgR.y ) * ( aCard.x * 0.85 ) + vec3( 0.0, aCard.y * 1.5 - 0.55, 0.0 ) + vec3( hgF.x, 0.0, hgF.y ) * 0.55 );`],
      ['#include <begin_vertex>', 'vec3 transformed = position + vec3( hgR.x, 0.0, hgR.y ) * ( aCard.x * aCard.z ) + vec3( 0.0, aCard.y * aCard.w, 0.0 );'],
    ],
    frep: [['#include <map_fragment>', IMP_MAP], ['#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal ); nonPerturbedNormal = normal;']],
  });
}

const tintRGB = t => [0.86 + 0.28 * t.tint, 0.9 + 0.2 * ((t.tint * 7.3) % 1), 0.8 + 0.3 * ((t.tint * 3.7) % 1)];

function impostorMesh(trees, cells, mat) {
  const n = trees.length, pos = new Float32Array(n * 12), card = new Float32Array(n * 16), uv = new Float32Array(n * 8), col = new Float32Array(n * 12), idx = [];
  trees.forEach((t, k) => {
    const c = cells[t.v.vi], hw = c.halfW * t.s, sy = t.s * (0.92 + 0.16 * t.tint), h = c.h * sy, y = t.y + c.y0 * sy, tc = tintRGB(t);
    const flip = (t.tint * 13.7) % 1 > 0.5, pad = 0.5 / (256 * cells.length);
    for (let v = 0; v < 4; v++) {
      const cx = v === 0 || v === 3 ? -1 : 1, cy = v < 2 ? 0 : 1, o = k * 4 + v;
      pos[o * 3] = t.x; pos[o * 3 + 1] = y; pos[o * 3 + 2] = t.z;
      card[o * 4] = cx; card[o * 4 + 1] = cy; card[o * 4 + 2] = hw; card[o * 4 + 3] = h;
      uv[o * 2] = (cx < 0) !== flip ? c.u0 + pad : c.u1 - pad; uv[o * 2 + 1] = cy;
      col[o * 3] = tc[0]; col[o * 3 + 1] = tc[1]; col[o * 3 + 2] = tc[2];
    }
    idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCard', new THREE.BufferAttribute(card, 4));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx); g.computeBoundingSphere(); g.boundingSphere.radius += 26;
  const m = new THREE.Mesh(g, mat);
  m.matrixAutoUpdate = false; m.castShadow = false; m.receiveShadow = false; m.visible = false;
  return m;
}

// ---------------------------------------------------------------- 잔디
// 풀이 나지 않는 원 (텐트·돗자리 자리). 카메라에 가까운 것부터 NGX 개만 셰이더로 보낸다.
const NGX = 14, GRASS_X = Array.from({ length: NGX }, () => new THREE.Vector3(0, 0, 0));
const GRASS_V = `
vec2 hgRel = mod( aOff.xy - uGrassC + uGrassP.x, uGrassP.x * 2.0 ) - uGrassP.x;
vec2 hgXZ = uGrassC + hgRel;
float hgFade = 1.0 - smoothstep( 0.70, 0.98, length( hgRel ) / uGrassP.x );
float hgH = uGrassP.y * ( 0.55 + 0.9 * aOff.z ) * wGrass( hgXZ ) * hgFade;
for ( int i = 0; i < NGX; i++ ) { vec2 hgE = hgXZ - uGrassX[i].xy; hgH *= step( uGrassX[i].z * uGrassX[i].z, dot( hgE, hgE ) ); }
float hgVis = step( 0.012, hgH );
float hgA = aOff.w * 6.2831853 + position.z;
vec2 hgD = vec2( cos( hgA ), sin( hgA ) );
float hgT = position.y;
float hgLean = ( 0.15 + 0.55 * fract( aOff.w * 7.31 ) ) * hgT * hgT;
float hgPh = uTime * 1.6 + hgXZ.x * 0.35 + hgXZ.y * 0.27;
float hgWv = ( sin( hgPh ) * 0.6 + sin( hgPh * 2.3 + 1.7 ) * 0.4 ) * 0.2 + 0.12;
vec3 transformed = vec3( hgXZ.x, wGround( hgXZ ), hgXZ.y );
transformed.xz += vec2( -hgD.y, hgD.x ) * ( position.x * uGrassP.z * ( 1.0 - hgT * 0.82 ) * ( 0.6 + 0.8 * aOff.z ) * hgVis )
  + ( hgD * hgLean + uWind.xy * ( hgWv * uWind.z * hgT * hgT ) ) * hgH;
transformed.y += hgT * hgH * ( 1.0 - 0.25 * hgLean ) - ( 1.0 - hgVis ) * 2.0;
vGrass = vec2( hgT, aOff.z );`;
const GRASS_F = `
{
  float gm = hgVn( vWPos.xz * 0.045 ), gn = hgVn( vWPos.xz * 0.19 + 31.7 );
  vec3 gcol = mix( vec3( 0.018, 0.036, 0.008 ), vec3( 0.082, 0.140, 0.030 ), vGrass.x * vGrass.x * 0.6 + vGrass.x * 0.4 );
  gcol *= mix( vec3( 0.72, 0.80, 0.62 ), vec3( 1.22, 1.14, 0.80 ), gm ) * mix( 0.85, 1.12, gn ) * ( 0.80 + 0.40 * vGrass.y );
  gcol = mix( gcol, vec3( 0.15, 0.13, 0.055 ), step( 0.93, vGrass.y ) * 0.6 * vGrass.x );
  diffuseColor.rgb = gcol;
}`;

function grassGeometry(count, half, seed, fine) {
  const pos = [], idx = [];
  const prof = fine ? [[-0.5, 0], [0.5, 0], [-0.42, 0.38], [0.42, 0.38], [-0.26, 0.74], [0.26, 0.74], [0, 1]] : [[-0.5, 0], [0.5, 0], [-0.36, 0.52], [0.36, 0.52], [0, 1]];
  for (let b = 0; b < 3; b++) {
    const base = pos.length / 3, a = b * 2.094 + 0.4;
    for (const [x, y] of prof) pos.push(x, y, a);
    for (let k = 0; k + 3 < prof.length; k += 2) idx.push(base + k, base + k + 1, base + k + 3, base + k, base + k + 3, base + k + 2);
    idx.push(base + prof.length - 3, base + prof.length - 2, base + prof.length - 1);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const off = new Float32Array(count * 4), r = rng(seed);
  for (let i = 0; i < count; i++) { off[i * 4] = r() * half * 2; off[i * 4 + 1] = r() * half * 2; off[i * 4 + 2] = r(); off[i * 4 + 3] = r(); }
  g.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4));
  g.instanceCount = count;
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

function grassLayer(count, half, height, width, seed, fine) {
  const uni = { uGrassC: { value: new THREE.Vector2() }, uGrassP: { value: new THREE.Vector3(half, height, width) }, uGrassX: { value: GRASS_X } };
  const mat = patch(new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, side: THREE.DoubleSide }), {
    key: 'grass', foliage: true, trans: 'vec3(0.95,1.15,0.32)', spec: 0.22, uniforms: uni,
    vpars: `#define NGX ${NGX}\nattribute vec4 aOff; uniform vec2 uGrassC; uniform vec3 uGrassP; uniform vec3 uGrassX[NGX]; uniform float uTime; uniform vec4 uWind; uniform vec4 uBridges[${NBR}]; varying vec2 vGrass;\n#define NBR ${NBR}\n${GLSL_PX}${GLSL_WORLD}`,
    vrep: [
      ['#include <beginnormal_vertex>', 'vec3 objectNormal = normalize( vec3( ( aOff.z - 0.5 ) * 0.5, 1.0, ( aOff.w - 0.5 ) * 0.5 ) );'],
      ['#include <begin_vertex>', GRASS_V],
    ],
    fpars: 'varying vec2 vGrass;\n',
    frep: [['#include <map_fragment>', GRASS_F], ['#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal ); nonPerturbedNormal = normal;']],
  });
  const mesh = new THREE.Mesh(grassGeometry(count, half, seed, fine), mat);
  mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
  return { mesh, uni, max: count, half };
}

// ---------------------------------------------------------------- 배치
function placeSection(i) {
  const r = rng(1000 + i), zA = Z_MAX - i * SECTION, trees = [], reeds = [];
  const add = (sp, d, z, s = 1) => {
    if (bridgeNear(z, sp === 'bush' ? 3 : 8)) return;
    const x = px(z) + d;
    trees.push({ sp, x, y: groundH(x, z) - 0.04, z, rot: r() * TAU, s: s * (0.85 + 0.3 * r()), tint: r() });
  };
  // 왼쪽 가로수 열 (구간에 따라 수종이 바뀌고, 일부 구간은 비워 시야를 튼다)
  const block = Math.floor((zA + 8000) / 480), rowSp = ['zelkova', 'cherry', 'zelkova', 'poplar', 'cherry'][block % 5], rowOn = block % 7 !== 3;
  if (rowOn) for (let z = zA - 3 - r() * 3; z > zA - SECTION; z -= (rowSp === 'poplar' ? 7 : 10) + r() * 1.5) if (leftD(z) > 10) add(rowSp, -5.6 + (r() - 0.5) * 0.5, z);
  // 왼쪽 잔디밭의 나무 무리
  for (let k = 0; k < 4; k++) {
    const z0 = zA - r() * SECTION, ld = leftD(z0);
    if (ld < 26) continue;
    const d0 = -(13 + r() * (ld - 18)), n = 2 + (r() * 4 | 0), sp = ['zelkova', 'cherry', 'zelkova', 'willow'][(r() * 4) | 0];
    for (let j = 0; j < n; j++) add(sp, d0 + (r() - 0.5) * 12, z0 + (r() - 0.5) * 16);
  }
  // 제방 사면: 올림픽대로를 가리는 나무와 덤불
  for (let z = zA - r() * 4; z > zA - SECTION; z -= 6.5 + r() * 4) {
    const ld = leftD(z);
    add(r() < 0.7 ? 'zelkova' : 'cherry', -ld - 2.5 - r() * 5, z, 0.75);
    add('bush', -ld + 0.5 - r() * 3, z + r() * 3, 1.1);
    if (r() < 0.5) add('bush', -ld - 6 - r() * 3, z - r() * 3, 1.2);
  }
  // 강쪽: 호안 가까이 버드나무, 가끔 벚나무
  for (let z = zA - r() * 30; z > zA - SECTION; z -= 34 + r() * 40) {
    const bd = bankD(z);
    if (bd > 15) add('willow', bd - 2.2 - r() * 2, z, 1.05);
    if (bd > 24 && r() < 0.5) add('cherry', 9 + r() * (bd - 16), z + 8 + r() * 10);
  }
  // 호안의 억새
  for (let z = zA; z > zA - SECTION; z -= 0.8 + r() * 1.5) {
    if (bridgeNear(z, 2)) continue;
    const dens = Math.sin(z * 0.045) + Math.sin(z * 0.013 + 2) + (r() - 0.5) * 0.8;
    if (dens < -0.1) continue;
    const n = dens > 0.7 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      const d = bankD(z) + 0.2 + r() * r() * 5.2, x = px(z) + d, zz = z + (r() - 0.5) * 1.4;
      reeds.push({ x, y: groundH(x, zz) - 0.1, z: zz, rot: r() * TAU, s: 0.55 + 1.15 * r() * r() + 0.25 * Math.max(0, dens), tint: r() });
    }
  }
  // 제방 아래 키 큰 풀
  for (let z = zA; z > zA - SECTION; z -= 3 + r() * 5) {
    if (bridgeNear(z, 2)) continue;
    const x = px(z) - leftD(z) - r() * 9;
    reeds.push({ x, y: groundH(x, z) - 0.1, z, rot: r() * TAU, s: 0.55 + 0.4 * r(), tint: r() });
  }
  return { trees, reeds };
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
function instanced(geo, mat, depth, items, tintFn) {
  const im = new THREE.InstancedMesh(geo, mat, items.length);
  items.forEach((t, k) => {
    _q.setFromEuler(_e.set(0, t.rot, 0));
    im.setMatrixAt(k, _m.compose(_p.set(t.x, t.y, t.z), _q, _s.set(t.s, t.s * (0.92 + 0.16 * t.tint), t.s)));
    if (tintFn) im.setColorAt(k, tintFn(t));
  });
  im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
  if (depth) im.customDepthMaterial = depth;
  im.castShadow = true; im.receiveShadow = true; im.matrixAutoUpdate = false; im.visible = false;
  return im;
}
const treeTint = t => { const c = tintRGB(t); return _c.setRGB(c[0], c[1], c[2]); };

export class Vegetation {
  constructor(T, renderer) {
    this.tex = { leaf: broadleafAtlas(), willow: willowTexture(), reed: reedTexture() };
    this.fol = {
      leaf: foliageMaterials(this.tex.leaf),
      willow: foliageMaterials(this.tex.willow, 'vec3(1.25,1.40,0.50)', 0.06),
      reed: foliageMaterials(this.tex.reed, 'vec3(1.10,1.25,0.50)', 0.16),
    };
    this.fol.reed.mat.roughness = 0.75;
    this.barkMat = patch(new THREE.MeshStandardMaterial({ map: T.bark.map, normalMap: T.bark.normal, normalScale: new THREE.Vector2(1.4, 1.4), roughness: 0.92, metalness: 0 }), {
      key: 'bark', defines: { HG_NO_AWIND: '' },
      vpars: WIND_GLSL, vrep: [['#include <begin_vertex>', WIND_APPLY]],
    });
    this.barkDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.barkDepth.defines = { HG_NO_AWIND: '' };
    this.barkDepth.onBeforeCompile = s => {
      s.uniforms.uTime = U.uTime; s.uniforms.uWind = U.uWind;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + WIND_GLSL).replace('#include <begin_vertex>', WIND_APPLY);
    };
    this.barkDepth.customProgramCacheKey = () => 'hg:barkdepth';
    this.variants = VARIANTS.map(([n, s], vi) => Object.assign(buildSpecies(n, s), { vi }));
    this.byName = {};
    for (const v of this.variants) (this.byName[v.name] ||= []).push(v);
    const imp = bakeImpostors(renderer, this.variants, this.tex, T.bark.map);
    this.cells = imp.cells; this.impTex = imp.tex; this.impMat = impostorMaterial(imp.tex);
    // 억새 포기: 엇갈린 카드 3장
    const o = { p: [], n: [], u: [], c: [], w: [], i: [] };
    for (let k = 0; k < 3; k++) {
      const a = k * 1.047 + 0.3, cx = Math.cos(a) * 0.85, cz = Math.sin(a) * 0.85, base = o.p.length / 3;
      for (const [sx, y, uu, vv] of [[-1, 0, 0, 0], [1, 0, 1, 0], [1, 2.5, 1, 1], [-1, 2.5, 0, 1]]) {
        o.p.push(cx * sx, y, cz * sx); o.n.push(cz * 0.25, 0.95, -cx * 0.25); o.u.push(uu, vv);
        const sh = y > 0 ? 1 : 0.62; o.c.push(sh, sh, sh); o.w.push(k * 0.31, y > 0 ? 1.5 : 0, y > 0 ? 0.55 : 0, 0);
      }
      o.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    this.reedGeo = toGeometry(o, true);
    this.grass = [grassLayer(16000, 6.5, 0.10, 0.011, 5, true), grassLayer(16000, 18, 0.13, 0.022, 6, false)];
    this.secs = [];
    this.bare = []; this.bareTick = 0;      // { x, z, r }: 풀을 그리지 않는 자리
  }

  /** 구간 i 의 나무·억새를 만들어 group 에 붙인다 (hi/lo 는 80 m 단위, 임포스터와 억새는 구간 단위) */
  buildSection(i, group) {
    const { trees, reeds } = placeSection(i), zA = Z_MAX - i * SECTION, nCh = SECTION / CHUNK;
    const sec = { zA, chunks: [], far: null, reeds: null };
    for (const t of trees) { const vs = this.byName[t.sp]; t.v = vs[((t.tint * 977) | 0) % vs.length]; if (t.sp !== 'bush') (this.trunks ||= []).push({ x: t.x, z: t.z, r: 0.1 + 0.16 * t.s }); }
    for (let c = 0; c < nCh; c++) {
      const ch = { zA: zA - c * CHUNK, hi: [], lo: [] }, by = new Map();
      for (const t of trees) {
        if (Math.min(nCh - 1, Math.max(0, Math.floor((zA - t.z) / CHUNK))) !== c) continue;
        if (!by.has(t.v)) by.set(t.v, []);
        by.get(t.v).push(t);
      }
      for (const [v, list] of by) {
        const f = this.fol[v.P.tex];
        const l = shadowLOD(instanced(v.leaves, f.mat, f.depth, list, treeTint)); ch.hi.push(l); group.add(l);
        if (v.bark) { const b = shadowLOD(instanced(v.bark, this.barkMat, this.barkDepth, list, null)); ch.hi.push(b); group.add(b); }
        const m = instanced(v.lo, f.mat, f.depth, list, treeTint); ch.lo.push(m); group.add(m);
      }
      sec.chunks.push(ch);
    }
    if (trees.length) { sec.far = impostorMesh(trees, this.cells, this.impMat); group.add(sec.far); }
    if (reeds.length) {
      const m = instanced(this.reedGeo, this.fol.reed.mat, this.fol.reed.depth, reeds, t => _c.setRGB(0.8 + 0.4 * t.tint, 0.85 + 0.3 * t.tint, 0.75 + 0.4 * ((t.tint * 5.1) % 1)));
      m.castShadow = false; sec.reeds = m; group.add(m);
    }
    this.secs[i] = sec;
  }

  /** LOD 전환과 잔디 중심 갱신. hiDist 안은 정밀 도형, farDist 밖은 임포스터 */
  update(camera, hiDist = 95, farDist = 470, shadowDist = 400) {
    const cz = camera.position.z;
    for (const s of this.secs) {
      if (!s) continue;
      const dS = Math.max(0, cz - s.zA, s.zA - SECTION - cz), far = dS >= farDist;
      if (s.far) s.far.visible = far;
      if (s.reeds) s.reeds.visible = dS < 520;
      for (const ch of s.chunks) {
        const d = Math.max(0, cz - ch.zA, ch.zA - CHUNK - cz), hi = !far && d < hiDist;
        for (const m of ch.hi) m.visible = hi;
        for (const m of ch.lo) { m.visible = !far && !hi; m.castShadow = d < shadowDist; }
      }
    }
    if (this.bare.length && (this.bareTick++ % 20) === 0) {
      const cx = camera.position.x, near = [];
      for (const b of this.bare) { const dx = b.x - cx, dz = b.z - cz, d2 = dx * dx + dz * dz; if (d2 < 900) near.push([d2, b]); }
      near.sort((p, q) => p[0] - q[0]);
      for (let k = 0; k < NGX; k++) { const b = near[k]?.[1]; if (b) GRASS_X[k].set(b.x, b.z, b.r); else GRASS_X[k].set(0, 0, 0); }
    }
    // 잔디 패치는 시선 방향으로 밀어 화면 안쪽에 더 많이 오게 한다
    camera.getWorldDirection(_p);
    const l = Math.hypot(_p.x, _p.z) || 1;
    for (const g of this.grass) g.uni.uGrassC.value.set(camera.position.x + _p.x / l * g.half * 0.55, camera.position.z + _p.z / l * g.half * 0.55);
  }

  /** 원경용 나무 판 (강 건너 둔치·섬). trees: [{ sp, x, y, z, s, tint }] */
  makeImpostors(trees) {
    for (const t of trees) { const vs = this.byName[t.sp]; t.v = vs[((t.tint * 977) | 0) % vs.length]; }
    const m = impostorMesh(trees, this.cells, this.impMat);
    m.visible = true;
    return m;
  }

  setGrassDensity(k) { for (const g of this.grass) g.mesh.geometry.instanceCount = Math.round(g.max * k); }
}
