// 다른 이용자: 자전거(같은 방향·마주 오는 방향·뒤에서 추월해 가는 로드), 보행자와 러너, 벤치에 앉은 사람, 길을 건너는 사람.
// 위치는 길을 따라가는 좌표 (z, d) 로 다룬다. rel = 플레이어보다 얼마나 앞(+)에 있는지.
import * as THREE from '../vendor/three.module.min.js';
import { makeBike } from './bike.js';
import { makeHuman } from './human.js';
import { DynamicLights } from './lights.js';
import { px, pathYaw, groundH, clamp, rng, CROSSINGS, bridgeNear } from './world.js';

const TAU = Math.PI * 2;
const FRAME_COLS = [0xc62828, 0x1565c0, 0x202326, 0xf2f2f0, 0xf9a825, 0x2e7d32, 0x6a1b9a, 0x00838f, 0xef6c00, 0x455a64, 0x86c540, 0x86c540];
const AHEAD = 440, BEHIND = -130;          // 자전거가 존재하는 범위
const P_AHEAD = 300, P_BEHIND = -70;       // 보행자
const _v = new THREE.Vector3(), _c = new THREE.Vector3();

export class Npcs {
  constructor(scene, props) {
    this.scene = scene; this.props = props;
    this.cyc = []; this.peds = []; this.sit = [];
    this.group = new THREE.Group(); scene.add(this.group);
    this.lights = new DynamicLights(96); scene.add(this.lights.mesh);
    this.r = rng(4242);
    this.events = [];                 // { type: 'hit'|'overtake'|'pass'|'bell', ... }
    this.crossed = new Set();
    this.nearest = 99;                // 가장 가까운 사람까지 거리 (소리용)
    this._frame = 0;
  }

  /** 모델 생성 (한 번에 하나씩 만들 수 있도록 제너레이터) */
  *build(nC = 12, nP = 16, nS = 6) {
    const r = this.r;
    for (let i = 0; i < nC; i++) {
      const road = i % 5 < 2, female = r() < 0.4;
      const bike = makeBike({ kind: road ? 'road' : 'city', lod: 'lo', color: FRAME_COLS[(r() * FRAME_COLS.length) | 0], seed: i + 1 });
      const human = makeHuman({ seed: 100 + i, gender: female ? 'f' : 'm', outfit: road ? 'roadie' : 'casual', helmet: road || r() < 0.45, lod: 'lo', build: 0.9 + r() * 0.25 });
      const root = new THREE.Group(); root.rotation.order = 'YXZ'; root.add(bike.group, human.mesh); root.visible = false;
      this.group.add(root);
      this.cyc.push({ bike, human, root, an: {}, road, i, z: 0, d: 1, d0: 1, dT: 1, dir: 1, v: 5, v0: 5, crank: r() * 6, wheel: 0, lean: 0, rel: 0, passed: false, passing: null, yieldT: 0, stun: 0, belled: 0, alongside: false, ph: r() * 9 });
      yield;
    }
    for (let i = 0; i < nP; i++) {
      const runner = i % 3 === 0, female = r() < 0.5;
      const human = makeHuman({ seed: 300 + i, gender: female ? 'f' : 'm', outfit: runner ? 'runner' : (r() < 0.5 ? 'walker' : 'casual'), lod: 'lo', build: 0.85 + r() * 0.4, height: (female ? 1.6 : 1.72) + (r() - 0.5) * 0.12 });
      human.mesh.visible = false; human.mesh.rotation.order = 'YXZ';
      this.group.add(human.mesh);
      this.peds.push({ human, runner, i, z: 0, d: 4, dT: 4, dir: 1, v: 1.3, phase: r() * 6, stride: (runner ? 2.2 : 1.36) * human.height / 1.74, state: 'walk', wait: 0, rel: 0, stun: 0, ph: r() * 9 });
      yield;
    }
    for (let i = 0; i < nS; i++) {
      const human = makeHuman({ seed: 500 + i, gender: r() < 0.5 ? 'f' : 'm', outfit: r() < 0.6 ? 'casual' : 'walker', lod: 'lo', build: 0.9 + r() * 0.3 });
      human.mesh.visible = false; this.group.add(human.mesh);
      this.sit.push({ human, bench: -1, look: (r() - 0.5) * 0.9, ph: r() * 9 });
      yield;
    }
  }

  reset(P) {
    this.crossed.clear(); this.events.length = 0;
    for (const c of this.cyc) this.spawnCyclist(c, P, true);
    for (const p of this.peds) this.spawnPed(p, P, true);
    for (const s of this.sit) { s.bench = -1; s.human.mesh.visible = false; }
  }

  spawnCyclist(c, P, initial = false) {
    const r = this.r, t = r();
    let rel;
    if (c.road && t < 0.3 && !initial) { c.dir = 1; rel = -(60 + r() * 60); c.v0 = Math.max(P.v, 7.2) + 1.5 + r() * 2.0; }          // 뒤에서 추월해 오는 로드
    else if (t < 0.62) { c.dir = 1; rel = initial ? 25 + r() * 400 : 230 + r() * 190; c.v0 = c.road ? 6.4 + r() * 2.0 : 3.6 + r() * 2.2; }
    else { c.dir = -1; rel = initial ? 45 + r() * 380 : 250 + r() * 180; c.v0 = c.road ? 6.5 + r() * 3 : 3.8 + r() * 2.4; }
    c.z = P.z - rel; c.rel = rel; c.d0 = c.dir * (0.78 + r() * 0.62); c.d = c.dT = c.d0; c.v = c.v0;
    c.passed = rel < 0; c.passing = null; c.yieldT = 0; c.stun = 0; c.belled = 0; c.alongside = false;
    if (!initial) { c.bike.setColors(FRAME_COLS[(r() * FRAME_COLS.length) | 0], (r() * 999) | 0); c.human.setColors({}, (r() * 9999) | 0); }
  }

  spawnPed(p, P, initial = false) {
    const r = this.r;
    const rel = initial ? -40 + r() * 320 : 170 + r() * 120;
    p.z = P.z - rel; p.rel = rel; p.dir = r() < 0.5 ? 1 : -1; p.state = 'walk'; p.stun = 0; p.wait = 0; p.dodge = 0;
    p.d = p.dT = 3.35 + r() * 2.1; p.v = p.runner ? 2.6 + r() * 0.9 : 1.05 + r() * 0.5;
    if (!initial) p.human.setColors({}, (r() * 9999) | 0);
  }

  /** 플레이어가 벨을 울렸다: 앞의 자전거는 오른쪽으로 비키고, 건너던 사람은 서두른다 */
  ring(P) {
    for (const c of this.cyc) if (c.dir === 1 && c.rel > 0 && c.rel < 32) c.yieldT = 6;
    for (const p of this.peds) if (p.state === 'cross' && p.rel > 0 && p.rel < 30) { if (Math.abs(p.d) > 2.3 && Math.sign(p.dT - p.d) === Math.sign(-p.d)) p.wait = 1.6; else p.v = 2.7; }
  }

  update(dt, P, time, night, camera) {
    const ev = this.events; ev.length = 0;
    const cyc = this.cyc, cp = camera.position;
    camera.getWorldDirection(_c);
    let nearest = 99;
    this.lights.begin();

    // ---------------- 자전거
    for (const c of cyc) {
      c.rel = P.z - c.z;
      if (c.rel > AHEAD || c.rel < BEHIND) { this.spawnCyclist(c, P); }
    }
    for (const c of cyc) {
      let vT = c.v0, dT = c.d0 + 0.16 * Math.sin(time * 0.31 + c.ph);
      c.stun = Math.max(0, c.stun - dt); c.yieldT = Math.max(0, c.yieldT - dt); c.belled = Math.max(0, c.belled - dt);
      if (c.dir === 1) {
        // 앞의 느린 탑승자(다른 NPC 또는 플레이어)를 찾는다
        let lead = null, gap = 1e9;
        for (const o of cyc) { if (o === c || o.dir !== 1) continue; const g = c.z - o.z; if (g > 0 && g < gap && Math.abs(o.d - c.d) < 0.95) { gap = g; lead = o; } }
        { const g = c.z - P.z; if (g > 0 && g < gap && Math.abs(P.d - c.d) < 0.95) { gap = g; lead = P; } }
        if (c.passing) {
          const e = c.passing, g = c.z - e.z;
          if (g < -5.5 || g > 30) c.passing = null;
          else {
            dT = clamp(e.d - 1.25, -0.9, 0.9);
            if (e === P) {
              const along = Math.abs(g) < 1.4;
              if (along && !c.alongside) ev.push({ type: 'pass', side: Math.sign(c.d - P.d) || -1, rel: c.v - P.v });
              c.alongside = along;
            }
          }
        } else if (lead && gap < 8 + c.v * 0.9 && c.v0 > lead.v + 0.5) {
          // 맞은편이 비었으면 추월, 아니면 뒤따른다
          let clear = true;
          for (const o of cyc) if (o.dir === -1 && o.z < c.z + 6 && o.z > c.z - 60) { clear = false; break; }
          if (clear && P.d < 0 && P.z < c.z + 4 && P.z > c.z - 30) clear = false;
          if (clear) {
            c.passing = lead;
            if (lead === P && c.belled <= 0) { ev.push({ type: 'bell', pan: clamp((c.d - P.d) * 0.5, -1, 1), dist: gap }); c.belled = 12; }
          } else vT = Math.min(vT, lead.v - (gap < 4.5 ? 0.8 : 0));
        }
        if (c.yieldT > 0 && !c.passing) dT = 1.58;
      } else {
        // 마주 오는 쪽: 앞사람 속도에 맞추고, 플레이어가 중앙선을 넘어오면 비킨다
        for (const o of cyc) { if (o === c || o.dir !== -1) continue; const g = o.z - c.z; if (g > 0 && g < 7 && Math.abs(o.d - c.d) < 0.9) vT = Math.min(vT, o.v - (g < 4 ? 0.6 : 0)); }
        if (c.rel > 0 && c.rel < 42 && P.d < 0.15 && Math.abs(P.d - c.d) < 1.15) {
          dT = P.d > c.d ? Math.max(-1.82, c.d0 - 0.75) : Math.min(-0.2, P.d + 1.3);
          vT *= 0.6;
          if (c.belled <= 0 && c.rel < 30) { ev.push({ type: 'bell', pan: clamp((c.d - P.d) * 0.5, -1, 1), dist: c.rel }); c.belled = 8; }
        }
      }
      if (c.stun > 2.6) vT = Math.min(vT, 2.5);       // 부딪힌 직후 잠깐 휘청인다
      c.v += clamp(vT - c.v, -3.2 * dt, 1.1 * dt);
      const dd = clamp(dT - c.d, -0.95 * dt, 0.95 * dt);
      c.dT = dT; c.d += dd;
      const yawP = pathYaw(c.z), cs = Math.cos(yawP);
      c.z -= c.dir * c.v * cs * dt;
      c.rel = P.z - c.z;
      if (c.dir === 1 && !c.passed && c.rel < -2) { c.passed = true; ev.push({ type: 'overtake' }); }
      if (c.dir === 1 && c.passed && c.rel > 2 && c.v < P.v) c.passed = false;

      // 플레이어와 충돌
      const x = px(c.z) + c.d, dx = P.x - x, dz = P.z - c.z, d2 = dx * dx + dz * dz;
      if (d2 < 60 * 60) nearest = Math.min(nearest, Math.sqrt(d2));
      if (d2 < 0.6 * 0.6 && c.stun <= 0) {
        const dist = Math.sqrt(d2) || 1e-3;
        P.knock(dx / dist, dz / dist, 0.62 - dist, 0.35); c.stun = 3.5;
        c.d0 = clamp(c.d0 + (c.d >= P.d ? 0.45 : -0.45), c.dir === 1 ? 0.5 : -1.75, c.dir === 1 ? 1.75 : -0.5);   // 부딪힌 반대쪽으로 비킨다
        ev.push({ type: 'hit', who: 'cyclist' });
      }

      // 화면 반영
      _v.set(x - cp.x, 0, c.z - cp.z);
      const camDist = _v.length(), front = (_v.x * _c.x + _v.z * _c.z) / (camDist || 1);
      const vis = camDist < 430 && (front > -0.25 || camDist < 14);
      c.root.visible = vis;
      if (!vis) continue;
      const drift = Math.atan2(dd / Math.max(dt, 1e-4), Math.max(c.v, 1.5)) * c.dir;       // 차로를 바꿀 때 몸을 트는 각 (+ = 탑승자 기준 오른쪽)
      c.root.position.set(x, groundH(x, c.z), c.z);
      c.lean += (clamp(drift * 0.5, -0.2, 0.2) - c.lean) * Math.min(1, dt * 4);
      c.root.rotation.set(0, yawP + (c.dir === 1 ? 0 : Math.PI) - drift, -c.lean);
      const cad = c.v / (2.105 * (c.road ? 2.7 : 2.0));
      c.crank += cad * TAU * dt; c.wheel += c.v / c.bike.wheelRadius * dt;
      if (camDist < 190) {
        c.bike.set({ wheelAngle: c.wheel, crankAngle: c.crank, steer: -drift * 0.6 });
        c.bike.anchors(c.an);
        c.human.poseRide(c.an, { crank: c.crank, tuck: c.road ? 0.5 : 0.2, look: c.belled > 10 ? 0 : 0.12 * Math.sin(time * 0.4 + c.ph), lean: c.lean * 0.3, effort: 0.3 });
      }
      const sh = camDist < 75;
      if (c.shadow !== sh) { c.shadow = sh; c.root.traverse(o => { if (o.isMesh) o.castShadow = sh; }); }
      if (night > 0.05) {
        c.root.updateMatrixWorld(true);
        const k = night * 9;
        _v.copy(c.bike.headlight).applyMatrix4(c.root.matrixWorld); this.lights.push(_v, 1.0 * k, 0.97 * k, 0.88 * k, 0.16);
        _v.copy(c.bike.taillight).applyMatrix4(c.root.matrixWorld); this.lights.push(_v, 1.0 * k * 0.6, 0.05 * k, 0.03 * k, 0.12);
      }
    }

    // ---------------- 길을 건너는 사람 예약
    for (let k = 0; k < CROSSINGS.length; k++) {
      const zc = CROSSINGS[k], rel = P.z - zc;
      if (rel > 52 && rel < 78 && !this.crossed.has(k)) {
        this.crossed.add(k);
        if (this.r() < 0.62 && !bridgeNear(zc, 6)) {
          let best = null;
          for (const p of this.peds) if (p.state === 'walk' && !p.runner && (!best || Math.abs(p.rel - 120) > Math.abs(best.rel - 120))) best = p;
          if (best) {
            const from = this.r() < 0.6 ? 1 : -1, eta = rel / Math.max(P.v, 3.5);
            best.state = 'cross'; best.z = zc + (this.r() - 0.5) * 2.2; best.d = from > 0 ? 3.15 : -3.3; best.dT = from > 0 ? -4.6 - this.r() * 3 : 4.3;
            best.v = 1.25 + this.r() * 0.3; best.wait = Math.max(0, eta - 3.6 - this.r() * 1.2);
          }
        }
      }
    }

    // ---------------- 보행자·러너
    for (const p of this.peds) {
      p.rel = P.z - p.z;
      if (p.rel > P_AHEAD || p.rel < P_BEHIND) this.spawnPed(p, P);
      p.stun = Math.max(0, p.stun - dt);
      let yaw, moving = p.stun <= 1.6;
      const yawP = pathYaw(p.z);
      if (p.state === 'cross') {
        if (p.wait > 0) { p.wait -= dt; moving = false; }
        const s = Math.sign(p.dT - p.d);
        if (moving) p.d += s * p.v * dt;
        yaw = yawP + (s < 0 ? Math.PI / 2 : -Math.PI / 2);
        if (Math.abs(p.dT - p.d) < 0.1) { p.state = 'walk'; p.dir = this.r() < 0.5 ? 1 : -1; p.v = 1.1 + this.r() * 0.4; }
      } else {
        if (moving) p.z -= p.dir * p.v * Math.cos(yawP) * dt;
        yaw = yawP + (p.dir === 1 ? 0 : Math.PI);
      }
      if (moving) p.phase += TAU * p.v * dt / p.stride;
      const x = px(p.z) + p.d, dx = P.x - x, dz = P.z - p.z, d2 = dx * dx + dz * dz;
      if (d2 < 60 * 60) nearest = Math.min(nearest, Math.sqrt(d2));
      if (d2 < 0.52 * 0.52 && p.stun <= 0 && P.v > 0.8) {
        const dist = Math.sqrt(d2) || 1e-3;
        P.knock(dx / dist, dz / dist, 0.54 - dist, 0.25); p.stun = 3.2; p.dodge = (p.d >= P.d ? 1 : -1) * 1.1;
        ev.push({ type: 'hit', who: 'ped' });
      }
      if (p.dodge) { const s = Math.sign(p.dodge) * Math.min(Math.abs(p.dodge), 2.2 * dt); p.d += s; p.dodge -= s; if (p.state === 'walk') p.dT = p.d; }
      _v.set(x - cp.x, 0, p.z - cp.z);
      const camDist = _v.length(), front = (_v.x * _c.x + _v.z * _c.z) / (camDist || 1), m = p.human.mesh;
      const vis = camDist < 300 && (front > -0.25 || camDist < 12);
      m.visible = vis;
      if (!vis) continue;
      m.position.set(x, groundH(x, p.z), p.z); m.rotation.set(0, yaw, 0);
      if (camDist < 170) {
        if (!moving) p.human.poseStand({ t: time + p.ph });
        else if (p.runner && p.state === 'walk') p.human.poseRun(p.phase, { stride: p.stride });
        else p.human.poseWalk(p.phase, { stride: p.stride });
      }
      const sh = camDist < 70; if (m.castShadow !== sh) m.castShadow = sh;
    }

    // ---------------- 벤치에 앉은 사람 (가까운 벤치에만 배치)
    if (this._frame++ % 20 === 0) this.assignSitters(P);
    for (const s of this.sit) if (s.human.mesh.visible) {
      const b = this.props.benches[s.bench]; _v.set(b.x - cp.x, 0, b.z - cp.z);
      if (_v.length() < 90) s.human.poseSit({ seatH: 0.45, look: s.look + 0.2 * Math.sin(time * 0.23 + s.ph), t: time + s.ph });
    }

    // 플레이어 자전거의 등
    if (night > 0.05) {
      const k = night * 10;
      this.lights.push(P.lightPos, k, 0.97 * k, 0.9 * k, 0.18);
      _v.copy(P.bike.taillight).applyMatrix4(P.root.matrixWorld); this.lights.push(_v, 0.7 * k, 0.05 * k, 0.03 * k, 0.12);
    }
    this.lights.end();
    this.nearest = nearest;
  }

  assignSitters(P) {
    const B = this.props.benches, used = new Set();
    for (const s of this.sit) {
      if (s.bench >= 0) { const rel = P.z - B[s.bench].z; if (rel > 230 || rel < -45) { s.bench = -1; s.human.mesh.visible = false; } else used.add(s.bench); }
    }
    for (const s of this.sit) {
      if (s.bench >= 0) continue;
      let best = -1, bd = 1e9;
      for (let i = 0; i < B.length; i++) {
        if (used.has(i) || (i * 7 + 3) % 5 > 1) continue;                  // 벤치 다섯 중 둘에만 사람이 있다
        const rel = P.z - B[i].z;
        if (rel < 60 || rel > 230) continue;
        if (rel < bd) { bd = rel; best = i; }
      }
      if (best < 0) continue;
      used.add(best); s.bench = best;
      const b = B[best], m = s.human.mesh, yaw = b.rot - Math.PI / 2;
      m.position.set(b.x + Math.cos(b.rot) * 0.02, b.y + 0.02, b.z - Math.sin(b.rot) * 0.02 + ((best % 3) - 1) * 0.0);
      m.rotation.set(0, yaw, 0); m.visible = true; m.castShadow = true;
      s.human.setColors({}, best * 13 + 5);
      s.human.poseSit({ seatH: 0.45, look: s.look });
    }
  }

  setViewport(h, fov) { this.lights.setViewport(h, fov); }
}
