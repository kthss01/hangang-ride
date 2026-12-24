// 길가 시설물: 가로등, 벤치, 강변 난간, 피크닉 텐트, 노면 표시(자전거 그림·화살표).
// 구간(SECTION) 단위로 만들어 구간 그룹에 붙이므로 시야 밖 구간은 통째로 걸러진다.
import * as THREE from '../vendor/three.module.min.js';
import { patch } from './materials.js';
import { GeoBatch, V3 } from './geo.js';
import { LightField, LAMP } from './lights.js';
import { lampMaterial } from './city.js';
import { canvasTexture } from './texgen.js';
import {
  px, pathYaw, bankD, leftD, groundH, bridgeNear, rng,
  Z_MAX, Z_MIN, SECTION, LAMP_GAP, LAMP_D, LAMP_H, LAMP_ARM, WALK_B, CURB, CROSSINGS,
} from './world.js';

function lampGeo() {
  const b = new GeoBatch(), steel = [0.10, 0.105, 0.11], head = [3.0, 2.6, 1.9];
  b.tube(V3(0, -0.1, 0), V3(0, 0.28, 0), 0.13, 0.10, 8, steel, true);
  b.tube(V3(0, 0.28, 0), V3(0, LAMP_H - 0.25, 0), 0.075, 0.055, 8, steel);
  const pts = [V3(0, LAMP_H - 0.25, 0), V3(0.12, LAMP_H - 0.02, 0), V3(0.45, LAMP_H + 0.08, 0), V3(LAMP_ARM - 0.3, LAMP_H + 0.06, 0)];
  for (let i = 0; i < 3; i++) b.tube(pts[i], pts[i + 1], 0.05, 0.045, 6, steel);
  b.box(0.62, 0.07, 0.24, LAMP_ARM, LAMP_H + 0.03, 0, steel);
  b.box(0.50, 0.03, 0.18, LAMP_ARM, LAMP_H - 0.02, 0, head);
  return b.build();
}

// 로컬 +X 가 앉아서 바라보는 방향(강), 길이는 Z 방향
function benchGeo() {
  const b = new GeoBatch(), wood = [0.30, 0.17, 0.08], steel = [0.06, 0.06, 0.065];
  for (let k = 0; k < 4; k++) b.box(0.095, 0.035, 1.7, -0.17 + k * 0.115, 0.44, 0, wood);
  for (let k = 0; k < 3; k++) b.box(0.03, 0.095, 1.7, -0.27 - k * 0.035, 0.56 + k * 0.125, 0, wood);
  for (const z of [-0.68, 0.68]) {
    b.box(0.05, 0.44, 0.05, -0.2, 0.22, z, steel); b.box(0.05, 0.44, 0.05, 0.16, 0.22, z, steel);
    b.box(0.46, 0.04, 0.05, -0.02, 0.41, z, steel);
    b.beam(V3(-0.22, 0.42, z), V3(-0.38, 0.86, z), 0.05, 0.04, steel);
  }
  return b.build();
}

// 돔형 텐트 + 앞에 깐 돗자리
// 로컬 +X 가 입구. 색은 인스턴스 색이 곱해지므로 여기서는 밝기만 정한다.
function tentGeo() {
  const b = new GeoBatch(), A = 1.05, H = 1.18, C = 1.28, NT = 14, NP = 5;
  const pt = (t, p, k = 1) => [A * k * Math.cos(p) * Math.cos(t), H * k * Math.sin(p), C * k * Math.cos(p) * Math.sin(t)];
  const nrm = (t, p, sg) => { const x = Math.cos(p) * Math.cos(t) / A, y = Math.sin(p) / H, z = Math.cos(p) * Math.sin(t) / C, l = Math.hypot(x, y, z) * sg; return [x / l, y / l, z / l]; };
  for (let i = 0; i < NT; i++) for (let j = 0; j < NP; j++) {
    const t0 = (i / NT) * 6.2832 - 3.1416 / NT, t1 = t0 + 6.2832 / NT, p0 = (j / NP) * 1.5708, p1 = p0 + 1.5708 / NP, tm = (t0 + t1) / 2, pm = (p0 + p1) / 2;
    const open = Math.abs(Math.atan2(Math.sin(tm), Math.cos(tm))) < 0.68 && j < 3;      // 앞쪽 입구
    const shade = 0.82 + 0.18 * Math.sin(pm) + (i % 2 ? 0.05 : 0);                         // 패널마다 살짝 다른 밝기
    if (!open) b.quad(pt(t0, p0), pt(t1, p0), pt(t1, p1), pt(t0, p1), nrm(tm, pm, 1), [shade, shade, shade]);
    b.quad(pt(t0, p0, 0.975), pt(t1, p0, 0.975), pt(t1, p1, 0.975), pt(t0, p1, 0.975), nrm(tm, pm, -1), [0.22, 0.22, 0.22]);
  }
  // 폴대 두 줄 (대각선으로 교차)
  for (const t of [0.7854, 2.3562]) for (let j = 0; j < 12; j++) {
    const p0 = (j / 12) * 3.1416, p1 = ((j + 1) / 12) * 3.1416, a = pt(t, p0, 1.012), c = pt(t, p1, 1.012);
    b.tube(V3(a[0], a[1], a[2]), V3(c[0], c[1], c[2]), 0.012, 0.012, 4, [0.05, 0.05, 0.05]);
  }
  b.quad([-0.95, 0.06, -1.1], [1.0, 0.06, -1.1], [1.0, 0.06, 1.1], [-0.95, 0.06, 1.1], [0, 1, 0], [0.16, 0.16, 0.17]);   // 바닥
  { const a = pt(-0.6, 0.95, 1.02), c = pt(0.6, 0.95, 1.02); b.tube(V3(a[0], a[1], a[2]), V3(c[0], c[1], c[2]), 0.045, 0.045, 6, [0.9, 0.9, 0.9], true); }   // 말아 올린 문
  b.box(1.7, 0.03, 2.0, 2.0, 0.05, 0, [0.80, 0.82, 0.86]);            // 돗자리 (지면 굴곡에 묻히지 않게 살짝 띄운다)
  b.box(0.40, 0.25, 0.26, 1.7, 0.19, -0.66, [0.92, 0.93, 0.95]);       // 아이스박스
  b.box(0.42, 0.04, 0.28, 1.7, 0.335, -0.66, [0.42, 0.44, 0.48]);
  b.box(0.30, 0.20, 0.22, 2.3, 0.165, 0.55, [0.30, 0.28, 0.26], 0.5);  // 가방
  return b.build();
}
const TENT_COL = [[0.62, 0.58, 0.46], [0.07, 0.20, 0.38], [0.48, 0.07, 0.05], [0.14, 0.30, 0.10], [0.70, 0.70, 0.68], [0.62, 0.30, 0.03], [0.09, 0.10, 0.12], [0.66, 0.54, 0.07], [0.20, 0.44, 0.50], [0.05, 0.28, 0.30], [0.40, 0.42, 0.20]];

function decalTexture() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 512;
  const c = cv.getContext('2d');
  c.strokeStyle = c.fillStyle = '#fff'; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(128, 20); c.lineTo(180, 110); c.lineTo(146, 110); c.lineTo(146, 220); c.lineTo(110, 220); c.lineTo(110, 110); c.lineTo(76, 110); c.closePath(); c.fill();
  const y = 400;
  c.lineWidth = 13; c.beginPath(); c.arc(70, y, 44, 0, 7); c.stroke(); c.beginPath(); c.arc(186, y, 44, 0, 7); c.stroke();
  c.lineWidth = 11; c.beginPath();
  c.moveTo(70, y); c.lineTo(112, y - 66); c.lineTo(170, y - 66); c.lineTo(186, y); c.moveTo(112, y - 66); c.lineTo(128, y); c.lineTo(170, y - 66);
  c.moveTo(128, y); c.lineTo(70, y); c.moveTo(170, y - 66); c.lineTo(162, y - 92); c.lineTo(182, y - 96); c.moveTo(104, y - 84); c.lineTo(112, y - 66); c.moveTo(92, y - 86); c.lineTo(120, y - 86);
  c.stroke();
  // 닳아서 벗겨진 자국
  const img = c.getImageData(0, 0, 256, 512), d = img.data, r = rng(31);
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0) d[i + 3] = Math.max(0, d[i + 3] * (0.55 + 0.45 * r()) - (r() < 0.12 ? 160 : 0));
  c.putImageData(img, 0, 0);
  return canvasTexture(cv, { fill: [255, 255, 255], aniso: 8 });
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
function inst(geo, mat, items, shadow = true) {
  const im = new THREE.InstancedMesh(geo, mat, items.length);
  items.forEach((t, k) => {
    _q.setFromEuler(_e.set(0, t.rot, 0));
    im.setMatrixAt(k, _m.compose(_p.set(t.x, t.y, t.z), _q, _s.setScalar(t.s || 1)));
    if (t.col) im.setColorAt(k, _c.setRGB(t.col[0], t.col[1], t.col[2]));
  });
  im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.castShadow = shadow; im.receiveShadow = true; im.matrixAutoUpdate = false;
  im.computeBoundingSphere();
  return im;
}

export class Props {
  constructor() {
    this.mat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05 }), { key: 'prop' });
    this.metal = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.7 }), { key: 'prop' });
    this.lampMat = lampMaterial('plamp', 'uLampOn * 8.0');
    this.decalMat = patch(new THREE.MeshStandardMaterial({ map: decalTexture(), color: 0xc4c4be, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, roughness: 0.55, metalness: 0 }), { key: 'decal' });
    this.geo = { lamp: lampGeo(), bench: benchGeo(), tent: tentGeo() };
    this.lights = new LightField();
    this.benches = [];   // 보행자 배치에 쓴다: { x, y, z, rot }
    this.tents = [];
  }

  buildSection(i, group) {
    const zA = Z_MAX - i * SECTION, zB = zA - SECTION, r = rng(7000 + i);
    // --- 가로등: 셰이더의 가로등 조명 식과 같은 자리 (z 가 LAMP_GAP 의 배수)
    const lamps = [];
    for (let k = Math.ceil(zB / LAMP_GAP); k * LAMP_GAP < zA; k++) {
      const z = k * LAMP_GAP, yaw = pathYaw(z), x = px(z) + LAMP_D;
      lamps.push({ x, y: groundH(x, z), z, rot: yaw });
      this.lights.add(x + Math.cos(yaw) * LAMP_ARM, LAMP_H - 0.06, z - Math.sin(yaw) * LAMP_ARM, [1, 0.80, 0.55], 10, 0.42, LAMP);
    }
    if (lamps.length) group.add(inst(this.geo.lamp, this.lampMat, lamps));

    // --- 벤치: 보행로 강쪽
    const benches = [];
    for (let z = zA - 12 - r() * 40; z > zB + 4; z -= 44 + r() * 70) {
      if (bankD(z) < 11.5) continue;
      const d = WALK_B + CURB + 0.95, x = px(z) + d;
      benches.push({ x, y: groundH(x, z) - 0.02, z, rot: pathYaw(z) });
    }
    if (benches.length) { group.add(inst(this.geo.bench, this.mat, benches)); this.benches.push(...benches); }

    // --- 텐트: 공원 구간(반포·여의도)에 많이
    const tents = [], park = zA > -420 || zA < -2950 ? 1 : 0.3, nT = Math.round(park * (3 + r() * 8));
    for (let k = 0; k < nT; k++) {
      const z = zA - r() * SECTION, bd = bankD(z), ld = leftD(z);
      if (bridgeNear(z, 5)) continue;
      let d;
      if (r() < 0.68 && bd - WALK_B > 9) d = WALK_B + 3 + r() * (bd - WALK_B - 6.5);
      else if (ld > 16) d = -(7.5 + r() * (ld - 12));
      else continue;
      const x = px(z) + d;
      tents.push({ x, y: groundH(x, z) - 0.02, z, rot: r() * 6.283, s: 0.85 + r() * 0.4, col: TENT_COL[(r() * TENT_COL.length) | 0] });
    }
    if (tents.length) { group.add(inst(this.geo.tent, this.mat, tents)); this.tents.push(...tents); }

    // --- 강변 난간: 호안이 보행로에 가까운 곳
    const rb = new GeoBatch(), steel = [0.42, 0.44, 0.46];
    let prev = null;
    for (let z = zA; z >= zB - 0.01; z -= 2) {
      const bd = bankD(z);
      if (bd > 24 || bridgeNear(z, -1)) { prev = null; continue; }
      const x = px(z) + bd - 0.5, y = groundH(x, z) - 0.05, p = V3(x, y, z);
      rb.box(0.06, 1.12, 0.06, x, y + 0.56, z, steel);
      if (prev) for (const h of [1.1, 0.72, 0.34]) rb.beam(V3(prev.x, prev.y + h, prev.z), V3(p.x, p.y + h, p.z), 0.045, 0.045, steel);
      prev = p;
    }
    if (!rb.empty) { const m = new THREE.Mesh(rb.build(), this.metal); m.castShadow = true; m.receiveShadow = true; m.matrixAutoUpdate = false; group.add(m); }

    // --- 노면 표시
    const db = new GeoBatch();
    for (let z = Math.floor(zA / 140) * 140 - 60; z > zB; z -= 140) {
      if (z > zA || CROSSINGS.some(c => Math.abs(c - z) < 15)) continue;
      const yaw = pathYaw(z), fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
      for (const s of [1, -1]) {
        const cx = px(z) + s * 0.95 * rx, cz = z + s * 0.95 * rz, tx = fx * s, tz = fz * s, ux = rx * s, uz = rz * s, w = 0.5, l = 1.25, y = 0.006;
        db.quad([cx - ux * w - tx * l, y, cz - uz * w - tz * l], [cx + ux * w - tx * l, y, cz + uz * w - tz * l], [cx + ux * w + tx * l, y, cz + uz * w + tz * l], [cx - ux * w + tx * l, y, cz - uz * w + tz * l], [0, 1, 0]);
      }
    }
    if (!db.empty) { const m = new THREE.Mesh(db.build(), this.decalMat); m.receiveShadow = true; m.matrixAutoUpdate = false; m.renderOrder = 5; group.add(m); }
  }

  /** 모든 구간을 만든 뒤 호출: 가로등 광점 메시를 만든다 */
  finish(scene) { scene.add(this.lights.build(false)); }

  setViewport(h, fov) { this.lights.setViewport(h, fov); }
}
