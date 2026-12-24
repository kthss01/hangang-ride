// 플레이어: 자전거 물리(출력·공기저항·구름저항·제동), 조향과 기울기, 자동 변속, 체력, 충돌, 모델 애니메이션.
// 좌표: 진행 방향 = (-sin yaw, 0, -cos yaw). yaw 가 커지면 왼쪽(도심 쪽)으로 돈다.
import * as THREE from '../vendor/three.module.min.js';
import { makeBike } from './bike.js';
import { makeHuman, BONE } from './human.js';
import { px, pathYaw, bankD, leftD, groundH, clamp, lerp, sstep, BIKE_HALF, WALK_A, WALK_B, Z_MAX, Z_MIN } from './world.js';

const G = 9.81, MASS = 84, RHO = 1.2, WHEEL_C = 2.105, TAU = Math.PI * 2;
const GEARS = [1.45, 1.72, 2.0, 2.3, 2.62, 2.95, 3.3, 3.7, 4.15];
export const P_CRUISE = 150, P_SPRINT = 440;      // W
const RADIUS = 0.3;                                // 충돌 반지름
export const wrapPi = a => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };

export class Player {
  constructor() {
    this.bike = makeBike({ kind: 'road', color: 0x14161a, lod: 'hi', seed: 5, colors: { FRAME2: 0xd8401e, TAPE: 0x111113, SADDLE: 0x101012, BOTTLE: 0xf2f2f2, RIM: 0x141416 } });
    this.human = makeHuman({ seed: 11, gender: 'm', outfit: 'roadie', helmet: true, lod: 'hi', height: 1.76, colors: { top: 0xe9e6dc, top2: 0x1c2733, bottom: 0x15171a, helmet: 0xf1f1ee, shoes: 0xf4f4f0, gloves: 0x15171a } });
    this.root = new THREE.Group(); this.root.rotation.order = 'YXZ';
    this.root.add(this.bike.group, this.human.mesh);
    this.an = {};
    this.events = [];                 // 'bump' | 'crash' | 'edge' | 'shift'
    this.assist = 1;                  // 손을 놓으면 길을 따라가는 정도
    this.colliders = null;            // (z, cb) => 근처 장애물 순회
    this.eye = new THREE.Vector3(); this.chest = new THREE.Vector3(); this.lightPos = new THREE.Vector3(); this.fwd = new THREE.Vector3();
    this.reset(0, 1);
  }

  reset(z = 0, d = 1) {
    this.z = z; this.x = px(z) + d; this.y = groundH(this.x, z); this.yaw = pathYaw(z);
    this.v = 0; this.omega = 0; this.lean = 0; this.pitch = 0; this.steerVis = 0;
    this.crank = 1.2; this.wheel = 0; this.gear = 2; this.cadence = 0; this.power = 0;
    this.stamina = 1; this.tuck = 0.45; this.stand = 0; this.look = 0; this.effort = 0;
    this.surface = 'asphalt'; this.d = d; this.dist = 0; this.vMax = 0;
    this.coasting = false; this.braking = 0; this.sprinting = false; this.pedaling = false;
    this._edge = false; this._t = 0; this._hitT = 0; this.shake = 0;
    this.events.length = 0;
    this.pose(0, 0);
  }

  /** 물리 한 스텝. inp = { steer(+오른쪽), pedal, brake, sprint } */
  step(dt, inp) {
    const p = this;
    p._t += dt; p._hitT = Math.max(0, p._hitT - dt);
    const d0 = p.x - px(p.z), ad = Math.abs(d0);
    const surf = ad <= BIKE_HALF + 0.06 ? 'asphalt' : (d0 >= WALK_A - 0.06 && d0 <= WALK_B + 0.06) ? 'paver' : 'grass';
    if (surf !== p.surface) { if (p.v > 2.5) p.events.push('edge'); p.surface = surf; }
    const crr = surf === 'asphalt' ? 0.0055 : surf === 'paver' ? 0.0105 : 0.05;

    // --- 구동·저항
    const pedal = inp.brake > 0.3 ? 0 : inp.pedal;
    const sprint = !!inp.sprint && p.stamina > 0.03 && pedal > 0;
    // 출발할 때는 순항 출력보다 훨씬 세게 밟는다 (정지 상태에서 2.6배, 25 km/h 부근에서 순항 출력)
    const launch = 1 + 1.6 * (1 - sstep(2.0, 7.0, p.v));
    const want = pedal * (sprint ? P_SPRINT : P_CRUISE * launch * (0.78 + 0.22 * p.stamina));
    p.power += (want - p.power) * Math.min(1, dt / (want > p.power ? 0.4 : 0.12));
    let F = Math.min(p.power / Math.max(p.v, 1.6), sprint ? 215 : 150);
    if (surf === 'grass') F = Math.min(F, 115);
    const cda = lerp(0.37, 0.30, p.tuck);
    const drag = 0.5 * RHO * cda * p.v * p.v, roll = p.v > 0.02 ? MASS * G * crr : 0;
    const brake = inp.brake * (surf === 'grass' ? 4.0 : 6.4);
    p.v = Math.max(0, p.v + ((F - drag - roll) / MASS - brake - G * Math.sin(p.pitch)) * dt);
    if (p.v < 0.06 && pedal < 0.05) p.v = 0;
    p.vMax = Math.max(p.vMax, p.v);
    p.sprinting = sprint; p.braking = p.v > 0.3 ? inp.brake : 0;
    p.stamina = sprint ? Math.max(0, p.stamina - dt / 15) : Math.min(1, p.stamina + dt / (pedal > 0.05 ? 30 : 15));
    p.effort = clamp(p.power / P_SPRINT * 0.75 + (1 - p.stamina) * 0.55, 0, 1);

    // --- 조향: 입력은 목표 선회율, 손을 놓으면 길의 방향을 따라간다
    const aLat = surf === 'grass' ? 3.4 : 4.4;
    const wMax = Math.min(p.v / 2.6, aLat / Math.max(p.v, 0.6));
    const yawPath = pathYaw(p.z), err = wrapPi(yawPath - p.yaw);
    const ff = p.v > 0.5 ? wrapPi(pathYaw(p.z - Math.cos(p.yaw) * p.v * 0.35) - yawPath) / 0.35 : 0;
    const free = 1 - Math.min(1, Math.abs(inp.steer) * 1.6);
    // 키를 누르고 있어도 길 방향에서 벗어나는 각은 속도에 맞춰 제한한다 (옆으로 초속 1.7 m 정도) — 좁은 길에서 다루기 쉽게
    const off = -err, maxA = clamp(1.7 / Math.max(p.v, 0.5), 0.16, 0.6);
    let us = -inp.steer;
    if (us * off > 0) us *= clamp((maxA - Math.abs(off)) / 0.12, 0, 1);
    let wT = us * wMax * 0.85 + free * p.assist * (ff + clamp(err * 2.4, -0.7 * wMax, 0.7 * wMax));
    if (Math.abs(off) > maxA) wT += Math.sign(err) * Math.min(Math.abs(off) - maxA, 0.3) * 2.0;
    if (err > 1.1) wT = Math.max(wT, wMax * 0.6); else if (err < -1.1) wT = Math.min(wT, -wMax * 0.6);   // 역주행 방지
    p.omega += (wT - p.omega) * Math.min(1, dt / 0.14);
    p.yaw = wrapPi(p.yaw + p.omega * dt);
    p.x -= Math.sin(p.yaw) * p.v * dt; p.z -= Math.cos(p.yaw) * p.v * dt;
    p.dist += p.v * dt;

    // --- 경계: 왼쪽 제방, 오른쪽 호안(난간 또는 사면)
    p.z = clamp(p.z, Z_MIN + 80, Z_MAX - 60);
    const bd = bankD(p.z), ld = leftD(p.z), dMax = bd <= 24 ? bd - 0.95 : bd + 1.0, dMin = -(ld + 2.2);
    let d = p.x - px(p.z);
    if (d > dMax || d < dMin) {
      d = clamp(d, dMin, dMax); p.x = px(p.z) + d;
      p.v *= Math.exp(-dt * 2.2);
      p.yaw += clamp(err, -1, 1) * Math.min(1, dt * 3);
      if (!p._edge && p.v > 2.5) p.events.push('bump');
      p._edge = true;
    } else p._edge = false;

    // --- 고정 장애물 (가로등, 나무, 교각, 벤치, 텐트)
    if (p.colliders) p.colliders(p.z, c => p.collide(c));
    p.d = p.x - px(p.z);

    // --- 자세
    const R = p.bike.wheelRadius, wb = p.bike.wheelbase, sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
    const yF = groundH(p.x - sy * -p.bike.frontZ, p.z - cy * -p.bike.frontZ), yR = groundH(p.x + sy * p.bike.rearZ, p.z + cy * p.bike.rearZ);
    const rough = surf === 'asphalt' ? 0.0025 : surf === 'paver' ? 0.006 : 0.022;
    p.shake = rough * Math.min(1, p.v / 6) * (Math.sin(p.dist * 31.4) * 0.6 + Math.sin(p.dist * 12.7 + 1.3) * 0.4 + (surf === 'paver' ? Math.sin(p.dist * TAU / 0.2) * 0.5 : 0));
    p.y += (yR + (yF - yR) * p.bike.rearZ / wb - p.y) * Math.min(1, dt * 30);
    p.pitch += (Math.atan2(yF - yR, wb) - p.pitch) * Math.min(1, dt * 16);
    p.lean += (Math.atan(p.v * -p.omega / G) - p.lean) * Math.min(1, dt / 0.11);
    const wob = 0.05 * Math.sin(p._t * 2.3) * (1 - sstep(0.8, 3.5, p.v)) * (p.v > 0.05 ? 1 : 0);
    p.steerVis += (clamp(Math.atan(wb * p.omega / Math.max(p.v, 1.2)) * 1.25 + wob, -0.7, 0.7) - p.steerVis) * Math.min(1, dt * 14);

    // --- 변속·페달
    let cad = p.v / (WHEEL_C * GEARS[p.gear]);
    if (cad > 1.72 && p.gear < GEARS.length - 1) { p.gear++; p.events.push('shift'); } else if (cad < 1.16 && p.gear > 0) { p.gear--; p.events.push('shift'); }
    cad = p.v / (WHEEL_C * GEARS[p.gear]);
    p.pedaling = pedal > 0.05;
    p.coasting = !p.pedaling && p.v > 0.25;
    p.cadence += ((p.pedaling ? Math.max(cad, 0.4) : 0) - p.cadence) * Math.min(1, dt / (p.pedaling ? 0.22 : 0.3));
    p.crank += p.cadence * TAU * dt;
    if (!p.pedaling && p.cadence < 0.3) {       // 발을 멈추면 크랭크를 수평으로
      const t = Math.ceil((p.crank - Math.PI / 2) / Math.PI - 0.15) * Math.PI + Math.PI / 2;
      p.crank += (t - p.crank) * Math.min(1, dt * 5);
    }
    p.wheel += p.v / R * dt;
    p.tuck += ((sprint ? 0.9 : p.pedaling ? 0.5 : 0.36) - p.tuck) * Math.min(1, dt * 2.5);
    p.stand += ((sprint && p.v < 8.2 ? 1 : 0) - p.stand) * Math.min(1, dt * 4);
  }

  collide(c) {
    const p = this;
    let nx, nz, pen;
    if (c.r !== undefined) {
      const dx = p.x - c.x, dz = p.z - c.z, rr = c.r + RADIUS, d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr) return;
      const dist = Math.sqrt(d2) || 1e-4; nx = dx / dist; nz = dz / dist; pen = rr - dist;
    } else {
      const qx = clamp(p.x, c.x0, c.x1), qz = clamp(p.z, c.z0, c.z1), dx = p.x - qx, dz = p.z - qz, d2 = dx * dx + dz * dz;
      if (d2 >= RADIUS * RADIUS) return;
      if (d2 < 1e-8) {   // 상자 안: 가장 가까운 면으로 밀어낸다
        const ex = Math.min(p.x - c.x0, c.x1 - p.x), ez = Math.min(p.z - c.z0, c.z1 - p.z);
        if (ex < ez) { nx = p.x - c.x0 < c.x1 - p.x ? -1 : 1; nz = 0; pen = ex + RADIUS; } else { nz = p.z - c.z0 < c.z1 - p.z ? -1 : 1; nx = 0; pen = ez + RADIUS; }
      } else { const dist = Math.sqrt(d2); nx = dx / dist; nz = dz / dist; pen = RADIUS - dist; }
    }
    p.x += nx * pen; p.z += nz * pen;
    const vn = (Math.sin(p.yaw) * nx + Math.cos(p.yaw) * nz) * p.v;      // 장애물 쪽으로 향하는 속도 성분
    if (vn > 0.3) {
      p.v = Math.max(0, p.v - vn * 0.92);
      if (vn > 1.6 && p._hitT <= 0) { p.events.push(c.soft ? 'bump' : 'crash'); p._hitT = 1.0; }
      else if (p._hitT <= 0) { p.events.push('bump'); p._hitT = 0.5; }
    }
  }

  /** 다른 탑승자·보행자와 부딪혔을 때: 밀려나고 속도를 잃는다 */
  knock(nx, nz, pen, keep = 0.3) {
    this.x += nx * pen; this.z += nz * pen;
    this.v *= keep; this._hitT = 1.0;
  }

  /** 모델을 현재 상태로 갱신. look = 머리를 돌린 각(+왼쪽) */
  pose(look = 0, dt = 0.016) {
    const p = this;
    p.look += (clamp(look, -1.25, 1.25) - p.look) * Math.min(1, dt * 12);
    p.root.position.set(p.x, p.y + p.shake, p.z);
    p.root.rotation.set(p.pitch, p.yaw, -p.lean);
    p.bike.set({ wheelAngle: p.wheel, crankAngle: p.crank, steer: p.steerVis });
    p.bike.anchors(p.an);
    p.human.poseRide(p.an, { crank: p.crank, tuck: p.tuck, look: p.look, lean: p.lean * 0.3, effort: p.effort * (p.pedaling ? 1 : 0), stand: p.stand });
    p.bike.setPedalPitch(p.human.footPitchL, p.human.footPitchR);
    p.root.updateMatrixWorld(true);
    p.eye.copy(p.human.eye).applyMatrix4(p.root.matrixWorld);
    p.chest.setFromMatrixPosition(p.human.bones[BONE.CHEST].matrix);          // 가슴뼈 위치 (root 로컬) → 1인칭 카메라 기준점
    p.lightPos.copy(p.an.headlight).applyMatrix4(p.root.matrixWorld);
    p.fwd.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
  }

  /** 자동 주행 입력: 차로(dT)를 지키며 vT 로 달린다 */
  autopilot(dT, vT, out) {
    const p = this, dDot = p.v * Math.sin(wrapPi(pathYaw(p.z) - p.yaw));
    out.steer = clamp((dT - p.d) * 0.55 - dDot / Math.max(p.v, 1.5) * 2.2, -0.55, 0.55);
    out.pedal = p.v < vT ? 1 : 0; out.brake = p.v > vT + 0.5 ? clamp((p.v - vT - 0.5) * 0.7, 0, 1) : 0; out.sprint = false;
    return out;
  }
}
