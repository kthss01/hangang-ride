// 한강 다리: 유형별(거더교·랭거 아치·타이드 아치·트러스 철교·V자 교각) 구조물, 다리 위 차량과 열차, 야간 조명.
// 다리는 X 방향(강을 가로질러)으로 놓이고, 자전거도로는 그 밑을 지난다.
import * as THREE from '../vendor/three.module.min.js';
import { patch, worldMat } from './materials.js';
import { GeoBatch, V3 } from './geo.js';
import { LightField, LAMP, TRAFFIC } from './lights.js';
import { southX, farX, carGeo, lampMaterial, hash, CAR_COL, BUS_COL, ROAD_W } from './city.js';
import { px, bankD, groundH, BRIDGES, WATER_Y, rng } from './world.js';

const f = n => { const s = Number(n).toString(); return /[.e]/.test(s) ? s : s + '.0'; };
const CONC = [0.78, 0.77, 0.74], CONC_D = [0.60, 0.59, 0.57], STONE = [0.62, 0.57, 0.50], STEEL_D = [0.10, 0.11, 0.13];
const STEEL = { dongjak: [0.33, 0.43, 0.52], hangang: [0.17, 0.33, 0.30], railA: [0.19, 0.25, 0.22], railC: [0.16, 0.21, 0.28], lamp: [0.20, 0.21, 0.22] };
const HEAD = [2.6, 2.1, 1.3];

// 축 정렬 상자 (최소·최대 좌표)
const slab = (b, x0, x1, y0, y1, z0, z1, c) => b.box(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, c);

// 임의 방향의 사각 단면 부재 (면마다 평평한 법선)
const _d = new THREE.Vector3(), _s = new THREE.Vector3(), _u = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0), _X = new THREE.Vector3(1, 0, 0);
function strut(b, a, c, w, h, col) {
  _d.subVectors(c, a); if (_d.lengthSq() < 1e-8) return;
  _d.normalize();
  _s.crossVectors(_d, Math.abs(_d.y) > 0.95 ? _X : _Y).normalize(); _u.crossVectors(_s, _d).normalize();
  const P = (p, i, j) => [p.x + _s.x * i * w / 2 + _u.x * j * h / 2, p.y + _s.y * i * w / 2 + _u.y * j * h / 2, p.z + _s.z * i * w / 2 + _u.z * j * h / 2];
  b.quad(P(a, 1, -1), P(a, 1, 1), P(c, 1, 1), P(c, 1, -1), [_s.x, _s.y, _s.z], col);
  b.quad(P(a, -1, -1), P(a, -1, 1), P(c, -1, 1), P(c, -1, -1), [-_s.x, -_s.y, -_s.z], col);
  b.quad(P(a, -1, 1), P(a, 1, 1), P(c, 1, 1), P(c, -1, 1), [_u.x, _u.y, _u.z], col);
  b.quad(P(a, -1, -1), P(a, 1, -1), P(c, 1, -1), P(c, -1, -1), [-_u.x, -_u.y, -_u.z], col);
}

function materials(T) {
  const conc = worldMat({ map: T.concrete.map, vertexColors: true, roughness: 0.9, metalness: 0 }, {
    scale: 0.22, bump: 0.5, key: 'bconc',
    extra: { frep: [['#include <color_fragment>', `#include <color_fragment>
{ float st = hgVn( vec2( ( vWPos.x + vWPos.z ) * 0.9, vWPos.y * 0.07 ) ), st2 = hgVn( vWPos.xz * 0.21 + vWPos.y * 0.13 );
  diffuseColor.rgb *= mix( 0.70, 1.06, st * 0.65 + st2 * 0.35 );
  diffuseColor.rgb *= mix( vec3( 0.40, 0.43, 0.36 ), vec3( 1.0 ), smoothstep( ${f(WATER_Y + 0.1)}, ${f(WATER_Y + 1.9)} + st * 1.3, vWPos.y ) ); }`]] },
  });
  const steelF = night => ['#include <color_fragment>', `#include <color_fragment>
{ float st = hgVn( vWPos.xy * 0.6 + vWPos.z * 0.37 ); diffuseColor.rgb *= 0.82 + 0.36 * st; }`];
  const steel = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 }), { key: 'bsteel', frep: [steelF()] });
  // 밤에 투광 조명을 받는 아치·트러스
  const steelLit = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 }), {
    key: 'bsteelLit', frep: [steelF(), ['#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * uNight * 1.5;']],
  });
  return { conc, steel, steelLit, lamp: lampMaterial('blamp', 'uLampOn * 6.0'), train: lampMaterial('train', 'mix( 0.0, 4.0, uNight )', 'vec3( 0.03, 0.04, 0.05 )') };
}

// 자전거가 부딪힐 수 있는 구조물 (길에서 가까운 것만)
export const COLLIDERS = [];
const solid = c => { const x = c.x ?? (c.x0 + c.x1) / 2, z = c.z ?? (c.z0 + c.z1) / 2; if (Math.abs(x - px(z)) < 60) COLLIDERS.push(c); };

// 교각: 기둥 2개 + 받침보. 물 위면 우물통 기초를 단다.
function pier(b, x, z0, hw, yTop, round = true, col = CONC) {
  const zs = hw > 6 ? [z0 - hw * 0.55, z0 + hw * 0.55] : [z0];
  for (const z of zs) solid(round ? { x, z, r: 1.3 } : { x0: x - 1.3, x1: x + 1.3, z0: z - Math.min(hw * 0.4, 3), z1: z + Math.min(hw * 0.4, 3) });
  slab(b, x - 1.5, x + 1.5, yTop - 1.7, yTop, z0 - hw + 0.4, z0 + hw - 0.4, col);
  for (const z of zs) {
    const g = groundH(x, z), wet = g < WATER_Y, y0 = wet ? WATER_Y : g - 0.4;
    if (round) b.tube(V3(x, y0, z), V3(x, yTop - 1.7, z), 1.35, 1.2, 14, col);
    else slab(b, x - 1.3, x + 1.3, y0, yTop - 1.7, z - Math.min(hw * 0.4, 3), z + Math.min(hw * 0.4, 3), col);
    if (wet) b.tube(V3(x, WATER_Y, z), V3(x, WATER_Y + 1.3, z), 3.1, 3.1, 16, CONC_D, true);
  }
}

// 교각을 세울 x 좌표들. 자전거도로와 보행로 위는 비운다.
function pierXs(z, xS, xN, span, first = 0) {
  const xs = [], p = px(z), bank = p + bankD(z);
  const e = southX(z);
  for (let x = p - 15; x > xS + 10; x -= Math.min(span, 42)) {
    if (x < e + 2 && x > e - ROAD_W - 2) { if (xs.at(-1) !== e - ROAD_W / 2) xs.push(e - ROAD_W / 2); x = e - ROAD_W / 2; continue; } // 올림픽대로 위는 중앙분리대에만
    xs.push(x);
  }
  xs.push(p + Math.min(13, bankD(z) - 4));
  for (let x = bank + 26 + first; x < xN - 20; x += span) xs.push(x);
  return xs.sort((a, c) => a - c);
}

// 상판: 슬래브 + 방호벽 + 세로 거더 + 가로보
function deck(b, xS, xN, z0, hw, top, depth, opt = {}) {
  slab(b, xS, xN, top - 0.45, top, z0 - hw, z0 + hw, CONC);
  for (const s of [-1, 1]) slab(b, xS, xN, top, top + 1.05, z0 + s * hw - (s > 0 ? 0.3 : 0), z0 + s * hw + (s > 0 ? 0 : 0.3), CONC);
  const n = Math.max(2, Math.round(hw * 2 / (opt.gap || 3.4)));
  for (let k = 0; k < n; k++) { const z = z0 - hw + 0.9 + (2 * hw - 1.8) * k / (n - 1); slab(b, xS, xN, top - depth, top - 0.45, z - 0.3, z + 0.3, opt.girder || CONC_D); }
  for (let x = xS + 5; x < xN; x += opt.cross || 9) slab(b, x - 0.15, x + 0.15, top - depth + 0.3, top - 0.45, z0 - hw + 0.9, z0 + hw - 0.9, opt.girder || CONC_D);
}

// 가로등: 기둥 + 팔 + 등 머리 (광점은 따로 등록)
function lampPosts(b, lf, xS, xN, z0, hw, top, gap = 34, hgt = 9) {
  for (let x = xS + 20; x < xN - 10; x += gap) for (const s of [-1, 1]) {
    const z = z0 + s * (hw - 0.15);
    b.tube(V3(x, top + 1.0, z), V3(x, top + hgt, z), 0.11, 0.08, 6, STEEL.lamp);
    b.tube(V3(x, top + hgt - 0.1, z), V3(x, top + hgt + 0.35, z - s * 1.8), 0.06, 0.05, 5, STEEL.lamp);
    b.box(0.34, 0.13, 0.85, x, top + hgt + 0.33, z - s * 2.1, HEAD);
    lf.add(x, top + hgt + 0.2, z - s * 2.1, [1, 0.72, 0.42], 13, 0.7, LAMP);
  }
}

// 포물선 아치 리브 + 수직 행어
function arch(b, x0, x1, z, yDeck, rise, col, hangers = 8, w = 0.9, h = 1.1) {
  const n = 14, pts = [];
  for (let i = 0; i <= n; i++) { const t = i / n; pts.push(V3(x0 + (x1 - x0) * t, yDeck + rise * 4 * t * (1 - t), z)); }
  for (let i = 0; i < n; i++) strut(b, pts[i], pts[i + 1], w, h, col);
  for (let k = 1; k < hangers; k++) { const t = k / hangers, x = x0 + (x1 - x0) * t; strut(b, V3(x, yDeck, z), V3(x, yDeck + rise * 4 * t * (1 - t), z), 0.22, 0.22, col); }
  return pts;
}

// 와렌 트러스 한 경간 (양쪽 트러스면 + 상부 가로재)
function truss(b, x0, x1, z0, hw, yB, hgt, col) {
  const n = Math.max(4, Math.round((x1 - x0) / 7.6)), dx = (x1 - x0) / n;
  for (const s of [-1, 1]) {
    const z = z0 + s * hw;
    strut(b, V3(x0, yB, z), V3(x1, yB, z), 0.5, 0.7, col);
    strut(b, V3(x0 + dx, yB + hgt, z), V3(x1 - dx, yB + hgt, z), 0.5, 0.6, col);
    for (let i = 0; i < n; i++) {
      const xa = x0 + i * dx, xb = xa + dx, up = i % 2 === 0;
      if (i === 0) strut(b, V3(xa, yB, z), V3(xb, yB + hgt, z), 0.5, 0.5, col);
      else if (i === n - 1) strut(b, V3(xa, yB + hgt, z), V3(xb, yB, z), 0.5, 0.5, col);
      else strut(b, V3(xa, up ? yB : yB + hgt, z), V3(xb, up ? yB + hgt : yB, z), 0.36, 0.36, col);
      if (i > 0) strut(b, V3(xa, yB, z), V3(xa, yB + hgt, z), 0.26, 0.26, col);
    }
  }
  for (let i = 1; i < n; i++) strut(b, V3(x0 + i * dx, yB + hgt, z0 - hw), V3(x0 + i * dx, yB + hgt, z0 + hw), 0.3, 0.3, col);
  for (let i = 1; i < n - 1; i += 2) strut(b, V3(x0 + i * dx, yB + hgt, z0 - hw), V3(x0 + (i + 1) * dx, yB + hgt, z0 + hw), 0.2, 0.2, col);
}

function buildBridge(B, M, lf) {
  const g = new THREE.Group(), conc = new GeoBatch(), steel = new GeoBatch(), lit = new GeoBatch(), lamps = new GeoBatch();
  const z = B.z, xS = southX(z) - ROAD_W - 150, xN = farX(z) + 165, xBank = px(z) + bankD(z) + 6, xFar = farX(z);
  const info = { id: B.id, z, xS, xN, lanes: [], tracks: [] };

  if (B.type === 'girder') {
    const d = B.decks[0], xs = pierXs(z, xS, xN, 58);
    deck(conc, xS, xN, z, d.hw, d.top, d.depth, { girder: STEEL_D });
    for (const x of xs) pier(conc, x, z, d.hw, d.top - d.depth);
    lampPosts(lamps, lf, xS, xN, z, d.hw, d.top);
    if (B.id === 'banpo') { // 아래층 잠수교
      const x0 = px(z) + bankD(z) - 6;
      slab(conc, x0, xFar + 12, 1.5, 2.3, z - 9, z + 9, CONC); for (const s of [-1, 1]) slab(conc, x0, xFar + 12, 2.3, 3.2, z + s * 9 - 0.12, z + s * 9 + 0.12, CONC_D);
      for (let x = x0 + 8; x < xFar; x += 17) for (const s of [-1, 1]) slab(conc, x - 0.7, x + 0.7, WATER_Y, 1.5, z + s * 5 - 1, z + s * 5 + 1, CONC_D);
    }
  } else if (B.type === 'langer') {
    const d = B.decks[0], span = 82, xs = pierXs(z, xS, xN, span);
    deck(conc, xS, xN, z, d.hw, d.top, d.depth, { girder: STEEL.dongjak });
    for (const x of xs) pier(conc, x, z, d.hw, d.top - d.depth, false);
    const rs = xs.filter(x => x > xBank + 10);
    for (let k = 0; k < rs.length - 1; k++) {
      if (rs[k + 1] > xFar - 8) break;
      const a = arch(lit, rs[k], rs[k + 1], z - 5.2, d.top + 0.3, 14.5, STEEL.dongjak, 10), c = arch(lit, rs[k], rs[k + 1], z + 5.2, d.top + 0.3, 14.5, STEEL.dongjak, 10);
      for (let i = 3; i <= 11; i += 2) strut(lit, a[i], c[i], 0.35, 0.35, STEEL.dongjak);
    }
    // 남쪽 끝 전망 카페 탑
    for (const s of [-1, 1]) { solid({ x0: px(z) - 22, x1: px(z) - 12, z0: z + s * (d.hw + 3.5) - 3.5, z1: z + s * (d.hw + 3.5) + 3.5 }); slab(conc, px(z) - 22, px(z) - 12, 0, d.top + 9, z + s * (d.hw + 3.5) - 3.5, z + s * (d.hw + 3.5) + 3.5, CONC); slab(lit, px(z) - 23, px(z) - 11, d.top + 3, d.top + 8.4, z + s * (d.hw + 3.5) - 4, z + s * (d.hw + 3.5) + 4, [0.10, 0.16, 0.20]); }
    lampPosts(lamps, lf, xS, xN, z, d.hw, d.top);
  } else if (B.type === 'arch') {
    for (const d of B.decks) {
      const z0 = z + d.dz, span = 64, xs = pierXs(z0, xS, xN, span, 4);
      deck(conc, xS, xN, z0, d.hw, d.top, d.depth, { girder: STEEL.hangang, gap: 2.6 });
      for (const x of xs) pier(conc, x, z0, d.hw, d.top - d.depth, false, STONE);
      const rs = xs.filter(x => x > xBank + 10);
      for (let k = 0; k < rs.length - 1; k++) {
        const mid = (rs[k] + rs[k + 1]) / 2;
        if (rs[k + 1] > xFar - 8 || Math.abs(mid - 410) < 120) continue; // 노들섬 위는 아치 없이
        const a = arch(lit, rs[k], rs[k + 1], z0 - d.hw + 0.5, d.top + 0.2, 11.5, STEEL.hangang, 10, 0.8, 1.0), c = arch(lit, rs[k], rs[k + 1], z0 + d.hw - 0.5, d.top + 0.2, 11.5, STEEL.hangang, 10, 0.8, 1.0);
        for (let i = 4; i <= 10; i += 2) strut(lit, a[i], c[i], 0.3, 0.3, STEEL.hangang);
        for (let i = 4; i < 10; i += 2) { strut(lit, a[i], c[i + 2], 0.18, 0.18, STEEL.hangang); strut(lit, c[i], a[i + 2], 0.18, 0.18, STEEL.hangang); }
      }
      lampPosts(lamps, lf, xS, xN, z0, d.hw, d.top, 34, 8);
    }
  } else if (B.type === 'truss') {
    B.decks.forEach((d, k) => {
      const z0 = z + d.dz, span = 61, xs = pierXs(z0, xS, xN, span, k * 3), col = k < 2 ? STEEL.railA : STEEL.railC;
      slab(conc, xS, xN, d.top - 0.5, d.top, z0 - d.hw + 0.4, z0 + d.hw - 0.4, CONC_D);
      for (const zz of [z0 - d.hw * 0.5, z0 + d.hw * 0.5]) slab(steel, xS, xN, d.top - d.depth, d.top - 0.5, zz - 0.25, zz + 0.25, col);
      for (let x = xS + 4; x < xN; x += 7.6) slab(steel, x - 0.14, x + 0.14, d.top - d.depth + 0.2, d.top - 0.5, z0 - d.hw, z0 + d.hw, col);
      for (const x of xs) {  // 화강석 교각 (물가름 모양)
        const gy = groundH(x, z0), y0 = gy < WATER_Y ? WATER_Y : gy - 0.4, yT = d.top - d.depth;
        solid({ x0: x - 1.4, x1: x + 1.4, z0: z0 - d.hw - 0.6, z1: z0 + d.hw + 0.6 });
        slab(conc, x - 1.4, x + 1.4, y0, yT - 0.8, z0 - d.hw - 0.6, z0 + d.hw + 0.6, STONE); slab(conc, x - 1.9, x + 1.9, yT - 0.8, yT, z0 - d.hw - 1.0, z0 + d.hw + 1.0, STONE);
        if (gy < WATER_Y) slab(conc, x - 2.3, x + 2.3, WATER_Y, WATER_Y + 1.6, z0 - d.hw - 1.6, z0 + d.hw + 1.6, CONC_D);
      }
      const rs = xs.filter(x => x > xBank + 8 && x < xFar - 4);
      for (let i = 0; i < rs.length - 1; i++) truss(steel, rs[i] + 0.6, rs[i + 1] - 0.6, z0, d.hw, d.top - 0.9, k < 2 ? 8.2 : 10.4, col);
      info.tracks.push({ z: z0, y: d.top + 0.1, n: d.hw > 4 ? 2 : 1, hw: d.hw });
    });
  } else if (B.type === 'vpier') {
    const d = B.decks[0], span = 100;
    deck(conc, xS, xN, z, d.hw, d.top, d.depth, { gap: 5.2, cross: 12 });
    const xs = pierXs(z, xS, xN, span, 20), yT = d.top - d.depth;
    for (const x of xs) {
      const gy = groundH(x, z), wet = gy < WATER_Y, y0 = wet ? WATER_Y : gy - 0.4;
      if (!wet) { pier(conc, x, z, d.hw, yT, false); continue; }
      // V자 다리와 헌치
      for (const s of [-1, 1]) {
        strut(conc, V3(x + s * 1.2, y0 + 1.2, z), V3(x + s * 17, yT - 0.2, z), 2 * d.hw - 3.5, 1.9, CONC);
        strut(conc, V3(x + s * 17, yT - 1.3, z), V3(x + s * 34, yT - 0.1, z), 2 * d.hw - 2.5, 0.7, CONC_D);
        strut(conc, V3(x + s * 17, yT - 1.3, z), V3(x, yT - 0.1, z), 2 * d.hw - 2.5, 0.7, CONC_D);
      }
      slab(conc, x - 4.2, x + 4.2, WATER_Y, y0 + 2.0, z - d.hw + 0.5, z + d.hw - 0.5, CONC_D);
    }
    lampPosts(lamps, lf, xS, xN, z, d.hw, d.top);
  }
  if (B.type !== 'truss') for (const d of B.decks) {
    const z0 = z + d.dz, hw = d.hw, single = B.decks.length > 1;
    // 우측통행: +X(북행)는 +Z 쪽 차로
    if (single) { const s = d.dz > 0 ? 1 : -1; info.lanes.push([z0 - hw * 0.4, s * 16.5, d.top], [z0 + hw * 0.4, s * 15, d.top]); }
    else info.lanes.push([z0 + hw * 0.28, 16.5, d.top], [z0 + hw * 0.68, 14.5, d.top], [z0 - hw * 0.28, -16.5, d.top], [z0 - hw * 0.68, -14.5, d.top]);
  }

  const add = (batch, mat, shadow) => { if (batch.empty) return; const m = new THREE.Mesh(batch.build(), mat); m.castShadow = shadow; m.receiveShadow = true; m.matrixAutoUpdate = false; m.layers.enable(1); g.add(m); };
  add(conc, M.conc, true); add(steel, M.steel, true); add(lit, M.steelLit, true); add(lamps, M.lamp, false);
  return { group: g, info };
}

// 전동차 한 량 (앞 = -Z). 창은 밤에 불이 켜진다.
function trainCarGeo() {
  const b = new GeoBatch(), body = [1, 1, 1], roof = [0.45, 0.46, 0.47], dark = [0.05, 0.05, 0.055], win = [2.6, 2.4, 1.9], L = 19.5;
  b.box(2.9, 2.75, L, 0, 0.95 + 1.375, 0, body);
  b.box(2.6, 0.3, L - 0.4, 0, 3.85, 0, roof);
  b.box(2.5, 0.75, L - 1.5, 0, 0.6, 0, dark);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) b.box(0.05, 0.95, 3.1, s * 1.46, 2.55, -L / 2 + 2.8 + k * 4.65, win);
    b.box(0.05, 0.28, L, s * 1.46, 1.55, 0, [0.4, 0.4, 0.4]);
  }
  return b.build();
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _sc = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3(), _c = new THREE.Color();

export class Bridges {
  constructor(T) {
    this.group = new THREE.Group();
    const M = materials(T), lf = this.lights = new LightField();
    this.list = BRIDGES.map(B => { const o = buildBridge(B, M, lf); this.group.add(o.group); return o.info; });

    // 다리 위 차량의 원경 불빛 (밤)
    const r = rng(77);
    for (const b of this.list) for (const [z, v, y] of b.lanes) {
      const len = b.xN - b.xS, col = v > 0 ? [1.0, 0.10, 0.06] : [1.0, 0.95, 0.80];
      for (let p = r() * 40; p < len; p += 26 + r() * 60) lf.addMover(v > 0 ? b.xS : b.xN, y + 0.8, z, [Math.sign(v), 0, 0], Math.abs(v), len, p, col, v > 0 ? 6 : 13, 0.4, false, TRAFFIC);
    }
    this.group.add(lf.build());

    // 차량 풀 (가까운 다리에만 배치)
    this.carMat = lampMaterial('car', 'mix( 0.35, 9.0, uNight )');
    this.cars = ['sedan', 'suv', 'bus'].map(t => {
      const im = new THREE.InstancedMesh(carGeo(t), this.carMat, 130);
      im.frustumCulled = false; im.count = 0; im.castShadow = false; im.receiveShadow = false; im.matrixAutoUpdate = false; im.layers.enable(1);
      im.setColorAt(0, _c.setRGB(1, 1, 1)); this.group.add(im);
      return im;
    });

    // 열차
    const rail = this.list.find(b => b.tracks.length);
    this.rail = rail; this.trains = [];
    if (rail) {
      const liv = [[0.62, 0.64, 0.66], [0.70, 0.71, 0.72], [0.55, 0.60, 0.68], [0.74, 0.74, 0.72]];
      let k = 0;
      for (const t of rail.tracks) for (let s = 0; s < t.n; s++) {
        const dir = (k % 2) ? -1 : 1, cars = [10, 8, 10, 6, 8, 10][k % 6];
        this.trains.push({ z: t.z + (t.n > 1 ? (s ? 2.1 : -2.1) : 0), y: t.y, dir, cars, v: 17 + (k % 3) * 3, period: 46 + k * 11.3, phase: k * 17.7, col: liv[k % liv.length] });
        k++;
      }
      const total = this.trains.reduce((a, t) => a + t.cars, 0);
      this.trainMesh = new THREE.InstancedMesh(trainCarGeo(), M.train, total);
      this.trainMesh.frustumCulled = false; this.trainMesh.castShadow = false; this.trainMesh.receiveShadow = false; this.trainMesh.matrixAutoUpdate = false; this.trainMesh.layers.enable(1);
      this.trainMesh.setColorAt(0, _c.setRGB(1, 1, 1));
      this.group.add(this.trainMesh);
    }
    this.trainNear = 0;
  }

  update(time, camera) {
    const cz = camera.position.z, cx = camera.position.x, n = [0, 0, 0], S = 46;
    for (const b of this.list) {
      if (Math.abs(b.z - cz) > 1150) continue;
      b.lanes.forEach(([z, v, y], li) => {
        const shift = v * time, k0 = Math.floor((b.xS - shift) / S), k1 = Math.ceil((b.xN - shift) / S);
        for (let k = k0; k <= k1; k++) {
          const h = hash(k, li * 5 + b.z);
          if (h < 0.3) continue;
          const x = k * S + hash(k, li * 5 + 2) * S * 0.5 + shift;
          if (x < b.xS + 4 || x > b.xN - 4) continue;
          const t = hash(k, li * 5 + 3), ti = t < 0.08 ? 2 : t < 0.42 ? 1 : 0, im = this.cars[ti], i = n[ti];
          if (i >= 130) continue;
          _q.setFromEuler(_e.set(0, v > 0 ? -Math.PI / 2 : Math.PI / 2, 0));
          im.setMatrixAt(i, _m.compose(_p.set(x, y, z), _q, _sc));
          const c = ti === 2 ? BUS_COL[(hash(k, li + 40) * BUS_COL.length) | 0] : CAR_COL[(hash(k, li + 50) * CAR_COL.length) | 0];
          im.setColorAt(i, _c.setRGB(c[0], c[1], c[2]));
          n[ti] = i + 1;
        }
      });
    }
    this.cars.forEach((im, i) => { im.count = n[i]; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; });

    // 열차: 주기적으로 다리를 건넌다
    let near = 0;
    if (this.rail && Math.abs(this.rail.z - cz) < 2600) {
      let i = 0; const b = this.rail, L = 19.9;
      for (const t of this.trains) {
        const len = t.cars * L, run = b.xN - b.xS + len + 200, T = Math.max(t.period, run / t.v + 6), u = ((time + t.phase) % T) * t.v;
        const head = t.dir > 0 ? b.xS - 100 + u : b.xN + 100 - u;
        for (let c = 0; c < t.cars; c++) {
          const x = head - t.dir * (c * L + L / 2), on = u < run && x > b.xS - 60 && x < b.xN + 60;
          _q.setFromEuler(_e.set(0, t.dir > 0 ? -Math.PI / 2 : Math.PI / 2, 0));
          this.trainMesh.setMatrixAt(i, _m.compose(_p.set(x, on ? t.y : -500, t.z), _q, _sc));
          this.trainMesh.setColorAt(i, _c.setRGB(t.col[0], t.col[1], t.col[2]));
          if (on) near = Math.max(near, 1 - Math.hypot(x - cx, t.z - cz) / 260);
          i++;
        }
      }
      this.trainMesh.count = i; this.trainMesh.instanceMatrix.needsUpdate = true; this.trainMesh.instanceColor.needsUpdate = true;
    }
    this.trainNear = Math.max(0, near);
  }

  setViewport(h, fov) { this.lights.setViewport(h, fov); }
}
