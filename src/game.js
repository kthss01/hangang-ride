// 게임 진행: 상태(메뉴·주행·완주·자유 주행·둘러보기), 카메라, 체크포인트, 시간 흐름, 소리와 HUD 연결.
import * as THREE from '../vendor/three.module.min.js';
import { U } from './materials.js';
import { Player, wrapPi } from './player.js';
import { Npcs } from './npc.js';
import { Input } from './input.js';
import { Hud, TOD, QUALITY_KEYS } from './hud.js';
import { AudioEngine } from './audio.js';
import { COLLIDERS } from './bridges.js';
import { px, pathYaw, bankD, leftD, groundH, clamp, skyOcclusion, CHECKPOINTS, Z_FINISH, Z_LOOP, Z_MIN, Z_MAX, LAMP_GAP, LAMP_D, EMB_W } from './world.js';

const STEP = 1 / 120;
const TOD_RATE = 0.72 / 480;          // 주행 중 시간 흐름 (게임 시간 h / 실제 초): 골든아워에 출발하면 노을 무렵 도착
// 둘러보기 카메라 순서
const SHOTS = [['sideL', 9], ['chase', 8], ['static', 14], ['high', 8], ['front', 8], ['fp', 9], ['sideR', 8], ['wheel', 6]];
const CAMS = [['fp', '1인칭'], ['tp', '3인칭'], ['high', '높은 시점']];
const STORE = 'hangang-ride';
const _t = new THREE.Vector3(), _a = new THREE.Vector3();

export class Game {
  constructor(app) {
    this.app = app;
    this.state = 'menu'; this.paused = false;
    this.player = new Player(); app.scene.add(this.player.root);
    this.npcs = new Npcs(app.scene, app.props);
    this.input = new Input(app.renderer.domElement);
    this.audio = new AudioEngine(); this.soundOn = true;
    this.stats = { time: 0, passes: 0, hits: 0, cp: 0, started: false };
    this.todKey = 'golden'; this.hour = 18.9; this.hourT = null;
    this.qKey = 'auto';
    this.camMode = 'fp'; this.camYaw = 0; this.shot = 0; this.shotT = 0; this.anchor = new THREE.Vector3(); this.orbit = 0;
    this.fp = { fwd: 0.21, up: 0.17, pitch: -0.3, fov: 78, hide: 0.33, drop: 0.05 };
    this.fov = 70; this.near = 0.25; this.fade = 1; this.fadeT = 1; this.loopPending = false;
    this.ai = { steer: 0, pedal: 0, brake: 0, sprint: false }; this.aiD = 1;
    this.fpsAvg = 16; this.fpsText = '';
    this.best = 0;
    try { const p = JSON.parse(localStorage.getItem(STORE) || '{}'); if (TOD.some(t => t.key === p.tod)) { this.todKey = p.tod; } if (QUALITY_KEYS.some(q => q[0] === p.q)) this.qKey = p.q; this.soundOn = p.sound !== false; this.best = +p.best || 0; } catch { /* 저장소를 쓸 수 없는 환경 */ }
    this.hud = new Hud(this);
    this.hud.mark(this.hud.todChips, this.todKey); this.hud.mark(this.hud.qChips, this.qKey);
    this.setTod(this.todKey, true);
    if (this.qKey !== 'auto') app.setQuality(this.qKey);
    document.getElementById('bSnd').textContent = this.soundOn ? '소리' : '소리 꺼짐';
    this.buildColliders();

    const I = this.input;
    I.on('bell', () => { if (this.state === 'ride' || this.state === 'free') { this.audio.bell(); this.npcs.ring(this.player); } });
    I.on('cam', () => this.nextCamera());
    I.on('tod', () => this.nextTod());
    I.on('mute', () => this.toggleSound());
    I.on('quality', () => this.nextQuality());
    I.on('reset', () => { if (this.state === 'ride' || this.state === 'free') { const P = this.player, z = P.z; const keep = { dist: P.dist, vMax: P.vMax, st: P.stamina }; P.reset(z, 1); P.dist = keep.dist; P.vMax = keep.vMax; P.stamina = keep.st; } });
    I.on('pause', () => this.onPause());
    I.on('fps', () => { const f = this.hud.el.fps; f.style.display = f.style.display === 'block' ? 'none' : 'block'; });
    I.on('hud', () => { this.hud.el.hud.style.visibility = this.hud.el.hud.style.visibility === 'hidden' ? '' : 'hidden'; });
    app.renderer.domElement.addEventListener('pointerdown', () => { if (this.state === 'tour') this.menu(); else this.resumeIfPaused(); });
    addEventListener('keydown', e => { if (this.paused && e.code !== 'KeyP' && e.code !== 'Escape') this.resumeIfPaused(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.audio.suspend(); else if (!this.paused) this.audio.resume(); });
  }

  // ------------------------------------------------------------ 준비
  buildColliders() {
    const cells = new Map(), CELL = 32, app = this.app;
    const add = c => {
      const z = c.z ?? (c.z0 + c.z1) / 2, half = (c.r ?? (c.z1 - c.z0) / 2) + 1;
      for (let k = Math.floor((z - half) / CELL); k <= Math.floor((z + half) / CELL); k++) { let a = cells.get(k); if (!a) cells.set(k, a = []); a.push(c); }
    };
    for (let k = Math.ceil(Z_MIN / LAMP_GAP); k * LAMP_GAP <= Z_MAX; k++) { const z = k * LAMP_GAP; add({ x: px(z) + LAMP_D, z, r: 0.1 }); }
    for (const t of app.veg.trunks || []) add(t);
    for (const b of app.props.benches) add({ x: b.x, z: b.z, r: 0.7, soft: true });
    for (const t of app.props.tents) add({ x: t.x, z: t.z, r: 1.1 * (t.s || 1), soft: true });
    for (const c of COLLIDERS) add(c);
    this.player.colliders = (z, cb) => { const a = cells.get(Math.floor(z / CELL)); if (a) for (const c of a) cb(c); };
  }

  /** 다른 이용자 모델을 만든다 (로딩 화면에서 조금씩) */
  *buildNpcs(nC, nP, nS) { yield* this.npcs.build(nC, nP, nS); this.npcs.reset(this.player); }

  savePrefs() { try { localStorage.setItem(STORE, JSON.stringify({ tod: this.todKey, q: this.qKey, sound: this.soundOn, best: this.best })); } catch { /* 무시 */ } }

  /** 새 버전이 게시되어 페이지가 다시 열릴 때 이어 달릴 수 있도록 남기는 상태 */
  snapshot() {
    const P = this.player, s = this.stats;
    return { tod: this.todKey, q: this.qKey, sound: this.soundOn, state: this.state, cam: this.camMode, hour: this.hour, z: P.z, d: P.d, dist: P.dist, vMax: P.vMax, stamina: P.stamina, time: s.time, passes: s.passes, hits: s.hits, cp: s.cp };
  }
  restore(d) {
    if (!d || (d.state !== 'ride' && d.state !== 'free')) return;
    const P = this.player;
    if (TOD.some(t => t.key === d.tod)) this.todKey = d.tod;
    this.start();
    P.reset(clamp(+d.z || 0, Z_LOOP + 20, 20), clamp(+d.d || 1, -1.8, 1.8)); this.npcs.reset(P);
    P.dist = +d.dist || 0; P.vMax = +d.vMax || 0; P.stamina = clamp(+d.stamina || 1, 0, 1);
    this.stats = { time: +d.time || 0, passes: d.passes | 0, hits: d.hits | 0, cp: clamp(d.cp | 0, 0, CHECKPOINTS.length), started: true };
    if (d.hour > 12 && d.hour < 24) { this.hour = d.hour; this.app.env.setHour(this.hour); }
    if (CAMS.some(c => c[0] === d.cam)) this.camMode = d.cam;
    if (d.state === 'free') { this.state = 'free'; this.hud.show('free'); }
    this.hud.toast('이어서 달립니다', 2);
  }

  // ------------------------------------------------------------ 상태 전환
  menu() {
    this.state = 'menu'; this.paused = false; this.hud.show('menu');
    this.player.human.setHeadVisible(true);
  }
  start() {
    const P = this.player;
    this.state = 'ride'; this.paused = false;
    P.reset(6, 1); this.npcs.reset(P);
    this.stats = { time: 0, passes: 0, hits: 0, cp: 0, started: false };
    this.setTod(this.todKey, true);
    this.camMode = 'tp'; this.camYaw = P.yaw; this.input.look.yaw = this.input.look.pitch = 0;
    this.input.enabled = true; this.app.shadowForce = 4;
    this.hud.show('ride');
    this.hud.toast(this.input.touchMode ? '페달은 자동입니다 · ◀ ▶ 로 방향, 정지로 브레이크' : 'W 또는 ↑ 키로 페달을 밟으세요', 4);
    this.audio.start().then(() => { this.audio.setEnabled(this.soundOn); this.audio.event('start'); });
  }
  tour() {
    this.state = 'tour'; this.paused = false; this.hud.show('tour');
    this.hud.toast('둘러보기 · 화면을 누르거나 Esc 를 누르면 돌아갑니다', 4);
    this.audio.start().then(() => this.audio.setEnabled(this.soundOn));
  }
  freeRide() { this.state = 'free'; this.hud.show('free'); this.hud.toast('자유 주행 · 마포대교 앞에서 반포로 돌아갑니다', 3.5); }
  onPause() {
    if (this.state === 'tour') return this.menu();
    if (this.state !== 'ride' && this.state !== 'free') return;
    this.paused = !this.paused;
    if (this.paused) { this.hud.toast('일시정지 · 아무 키나 누르면 계속합니다', 1e6); this.audio.suspend(); } else { this.hud.toast('계속합니다', 1); this.audio.resume(); }
  }
  resumeIfPaused() { if (this.paused) this.onPause(); }

  nextCamera() {
    if (this.state !== 'ride' && this.state !== 'free') return;
    const i = (CAMS.findIndex(c => c[0] === this.camMode) + 1) % CAMS.length;
    this.camMode = CAMS[i][0]; this.camYaw = this.player.yaw; this.app.shadowForce = 3;
    this.hud.toast('시점: ' + CAMS[i][1], 1.4);
  }
  setTod(key, instant = false) {
    const t = TOD.find(x => x.key === key) || TOD[1];
    this.todKey = t.key; this.hud?.mark(this.hud.todChips, t.key); if (this.hud) this.savePrefs();
    if (instant) { this.hour = t.hour; this.hourT = null; this.app.env.setHour(this.hour); } else this.hourT = t.hour;
  }
  nextTod() {
    const i = (TOD.findIndex(x => x.key === this.todKey) + 1) % TOD.length;
    this.setTod(TOD[i].key); this.hud.toast('시간대: ' + TOD[i].label, 1.6);
  }
  setQuality(key) { this.qKey = key; this.hud.mark(this.hud.qChips, key); this.app.setQuality(key); this.savePrefs(); }
  nextQuality() {
    const i = (QUALITY_KEYS.findIndex(q => q[0] === this.qKey) + 1) % QUALITY_KEYS.length;
    this.setQuality(QUALITY_KEYS[i][0]); this.hud.toast('화질: ' + QUALITY_KEYS[i][1], 1.6);
  }
  toggleSound() {
    this.soundOn = !this.soundOn; this.audio.setEnabled(this.soundOn);
    document.getElementById('bSnd').textContent = this.soundOn ? '소리' : '소리 꺼짐';
    if (this.soundOn) this.audio.start();
    this.savePrefs();
  }

  // ------------------------------------------------------------ 매 프레임
  update(dt) {
    const app = this.app, P = this.player, env = app.env, st = this.stats;
    this.input.update(dt);
    this.fpsAvg += (dt * 1000 - this.fpsAvg) * 0.05;
    const ride = this.state === 'ride' || this.state === 'free', attract = this.state === 'menu' || this.state === 'tour';

    if (!this.paused) {
      // 시간 흐름
      if (this.hourT !== null) {
        const d = this.hourT - this.hour, s = Math.sign(d) * Math.min(Math.abs(d), dt * Math.max(1.2, Math.abs(d) * 1.6));
        this.hour += s; if (Math.abs(this.hourT - this.hour) < 1e-3) { this.hour = this.hourT; this.hourT = null; }
      } else if (ride ? st.started : true) this.hour = Math.min(this.hour + dt * TOD_RATE, 23.4);
      env.setHour(this.hour);

      // 입력 → 물리
      let inp = this.input;
      if (attract) inp = this.autopilot(6.3, dt);
      else if (this.state === 'finish') { inp = this.ai; P.autopilot(1, 0, inp); inp.brake = P.v > 0.2 ? 0.35 : 0; inp.pedal = 0; }
      let left = Math.min(dt, 0.05);
      while (left > 1e-5) { const h = Math.min(STEP, left); P.step(h, inp); left -= h; }

      for (const e of P.events) {
        if (e === 'crash') { this.audio.event('bump'); if (ride) { st.hits++; this.hud.toast('쿵! 장애물에 부딪혔습니다', 1.8); } }
        else if (e === 'bump') this.audio.event('bump');
      }
      P.events.length = 0;

      if (ride) {
        if (!st.started && P.v > 0.4) st.started = true;
        if (st.started && this.state === 'ride') st.time += dt;
        // 구간 통과
        while (st.cp < CHECKPOINTS.length && P.z <= CHECKPOINTS[st.cp].z) {
          const c = CHECKPOINTS[st.cp++];
          if (c.finish) { if (this.state === 'ride') this.finish(); }
          else { this.hud.toast(`${c.name} 통과`, 2.4); this.audio.event('checkpoint'); }
        }
      }
      // 코스 끝: 화면을 어둡게 했다가 출발점으로
      if (P.z < Z_LOOP && !this.loopPending) { this.loopPending = true; this.fadeT = 0; }
      if (this.loopPending && this.fade < 0.02) {
        const keep = { dist: P.dist, vMax: P.vMax, v: P.v };
        P.reset(6, 1); P.dist = keep.dist; P.vMax = keep.vMax; P.v = Math.min(keep.v, 7);
        this.npcs.reset(P); st.cp = CHECKPOINTS.length; this.camYaw = P.yaw; app.shadowForce = 4;
        this.loopPending = false; this.fadeT = 1;
        if (ride) this.hud.toast('반포한강공원으로 돌아왔습니다', 2.6);
        if (this.hour > 21) this.setTod('golden', true);
      }
    }
    this.fade += clamp(this.fadeT - this.fade, -dt * 1.8, dt * 1.4);
    app.post.uniforms.uFade.value = this.fade;

    // 모델 자세 → 카메라 → 다른 이용자
    const fp = (ride && this.camMode === 'fp') || (attract && SHOTS[this.shot][0] === 'fp');
    const lookYaw = fp ? this.input.look.yaw * (ride ? 1 : 0) + clamp(P.omega * 0.25, -0.3, 0.3) : clamp(P.omega * 0.25, -0.3, 0.3);
    P.human.setHeadVisible(!fp, this.fp.hide, this.fp.drop);
    P.pose(lookYaw, dt);
    this.updateCamera(dt, ride, attract);
    if (!this.paused) {
      this.npcs.update(dt, P, app.time, env.night, app.camera);
      for (const e of this.npcs.events) {
        if (e.type === 'hit') { this.audio.event('bump'); if (ride) { st.hits++; this.hud.toast(e.who === 'ped' ? '보행자와 부딪혔습니다. 속도를 줄이세요' : '자전거와 부딪혔습니다', 2); } }
        else if (e.type === 'overtake') { if (this.state === 'ride') st.passes++; }
        else if (e.type === 'pass') this.audio.pass(e.side, e.rel);
        else if (e.type === 'bell') this.audio.npcBell(e.pan, e.dist);
      }
    }

    // 전조등
    const hl = env.night * 170;
    U.uHead.value.set(P.lightPos.x, P.lightPos.y, P.lightPos.z, hl);
    U.uHeadDir.value.set(P.fwd.x, -0.13, P.fwd.z).normalize();

    // 소리
    const ld = leftD(P.z), bd = bankD(P.z);
    this.audio.update(dt, {
      speed: this.paused ? 0 : P.v, cadence: P.cadence, coasting: P.coasting, braking: P.braking, effort: P.effort, steer: Math.abs(P.omega),
      surface: P.surface, underBridge: skyOcclusion(1.5, P.z), night: env.night,
      river: clamp(1.15 - (bd - P.d) / 38, 0, 1), traffic: clamp(1.3 - (P.d + ld + EMB_W) / 80, 0.15, 1),
      wind: 0.35 + 0.25 * Math.sin(app.time * 0.13) + 0.15 * Math.sin(app.time * 0.41), crowd: clamp(1 - this.npcs.nearest / 22, 0, 1) * 0.7,
      train: app.bridges.trainNear,
    });

    if (app.frameNo % 20 === 0) this.fpsText = `${(1000 / this.fpsAvg).toFixed(0)} fps · ${this.fpsAvg.toFixed(1)} ms · ${app.info || ''}`;
    this.hud.update(dt, P, st, this.hour, this.fpsText);
  }

  finish() {
    const P = this.player;
    const prev = this.best, t = this.stats.time;
    if (t > 5 && (!prev || t < prev)) { this.best = t; this.savePrefs(); }
    this.state = 'finish'; this.hud.finish(this.stats, P, prev); this.hud.show('finish');
    this.audio.event('finish'); this.orbit = 0; this.app.shadowForce = 3;
  }

  /** 자동 주행: 오른쪽 차로를 지키고, 느린 자전거는 맞은편이 비었을 때 추월, 건너는 사람 앞에서는 선다 */
  autopilot(vT, dt = 1 / 60) {
    const P = this.player, N = this.npcs;
    let dT = 1.0, lead = null, gap = 1e9, oncoming = false;
    for (const c of N.cyc) {
      if (c.dir === 1) { if (c.rel > -4.5 && c.rel < 24 && c.rel < gap && c.v < vT - 0.3 && c.d > -0.3) { gap = c.rel; lead = c; } }
      else if (c.rel > -4 && c.rel < 75) oncoming = true;
    }
    if (lead) {
      if (!oncoming || this.aiD < 0.5) dT = clamp(lead.d - 1.35, -0.8, 0.2);          // 추월 (이미 나섰으면 끝까지)
      else if (gap > 0.5) vT = Math.min(vT, Math.max(0, lead.v + clamp((gap - 7) * 0.5, -2.5, 3)));   // 맞은편에 누가 오면 7 m 뒤에서 따라간다
    }
    for (const p of N.peds) if (p.state === 'cross' && p.rel > 0 && p.rel < 17 && Math.abs(p.d) < 3.2) vT = Math.min(vT, p.rel < 7 ? 0 : 2.2);
    this.aiD += clamp(dT - this.aiD, -0.8 * dt, 0.8 * dt);
    return P.autopilot(this.aiD, vT, this.ai);
  }

  // ------------------------------------------------------------ 카메라
  updateCamera(dt, ride, attract) {
    const P = this.player, c = this.app.camera, L = this.input.look;
    const yawS = pathYaw(P.z), fx = -Math.sin(yawS), fz = -Math.cos(yawS), rx = Math.cos(yawS), rz = -Math.sin(yawS);
    const place = (fwd, right, up) => c.position.set(P.x + fx * fwd + rx * right, P.y + up, P.z + fz * fwd + rz * right);
    const aim = (fwd, up) => { _t.set(P.x + fx * fwd, P.y + up, P.z + fz * fwd); c.lookAt(_t); };
    let fov = 60, near = 0.3, mode = this.camMode;

    if (attract) {
      this.shotT += dt;
      let [k, dur] = SHOTS[this.shot];
      const done = k === 'static' ? (this.shotT > 2 && (P.x - this.anchor.x) * fx + (P.z - this.anchor.z) * fz > 11) || this.shotT > dur : this.shotT > dur;
      if (done) {
        this.shot = (this.shot + 1) % SHOTS.length; this.shotT = 0; [k, dur] = SHOTS[this.shot]; this.app.shadowForce = 3;
        if (k === 'static') { const za = P.z + fz * 34, xa = px(za) + 2.45; this.anchor.set(xa, groundH(xa, za) + 0.95, za); }
      }
      mode = k;
    } else if (this.state === 'finish') mode = 'orbit';

    switch (mode) {
      case 'fp': {
        const yaw = P.yaw + (ride ? L.yaw : 0) + clamp(P.omega * 0.25, -0.3, 0.3);
        // 가슴에 단 액션캠 위치: 눈높이에서는 핸들이 시야 아래로 벗어나므로, 손과 핸들이 화면 아래에 들어오는 이 위치를 쓴다
        const F = this.fp;
        _a.set(P.chest.x, P.chest.y + F.up, P.chest.z - F.fwd).applyMatrix4(P.root.matrixWorld);
        c.position.copy(_a);
        c.rotation.set(F.pitch + (ride ? L.pitch : 0) + P.pitch * 0.6, yaw, -P.lean * 0.6 * Math.cos(yaw - P.yaw), 'YXZ');
        fov = F.fov + Math.min(7, P.v * 0.5) + (P.sprinting ? 2.5 : 0); near = 0.1;
        break;
      }
      case 'tp': case 'high': {
        const hi = mode === 'high';
        this.camYaw += wrapPi(P.yaw - this.camYaw) * (1 - Math.exp(-dt * 3.2));
        const yaw = this.camYaw + L.yaw, dist = hi ? 12.5 : 5.2, h = clamp((hi ? 7.2 : 1.95) - L.pitch * 4, 0.6, 12);
        c.position.set(P.x + Math.sin(yaw) * dist, P.y + h, P.z + Math.cos(yaw) * dist);
        _t.set(P.x - Math.sin(yaw) * (hi ? 9 : 2.2), P.y + (hi ? 0.6 : 1.2), P.z - Math.cos(yaw) * (hi ? 9 : 2.2)); c.lookAt(_t);
        fov = (hi ? 55 : 58) + Math.min(6, P.v * 0.4);
        break;
      }
      case 'orbit': {
        this.orbit += dt * 0.22;
        const a = yawS + 2.4 + this.orbit;
        c.position.set(P.x + Math.sin(a) * 5.6, P.y + 1.5, P.z + Math.cos(a) * 5.6); _t.set(P.x, P.y + 1.05, P.z); c.lookAt(_t); fov = 46;
        break;
      }
      case 'sideL': place(-1.2 + this.shotT * 0.22, -3.6, 1.2); aim(0.9, 1.05); fov = 47; break;
      case 'sideR': place(1.5 - this.shotT * 0.2, Math.min(5.6, bankD(P.z) - P.d - 2), 1.3); aim(0.6, 1.08); fov = 44; break;
      case 'chase': place(-4.6, -1.35, 1.12); aim(8, 1.0); fov = 52; break;
      case 'front': place(8.5 - this.shotT * 0.25, 1.25, 1.28); aim(0, 1.12); fov = 34; break;
      case 'wheel': place(1.9, 0.8, 0.34); aim(-0.3, 0.98); fov = 62; break;
      case 'static': {
        c.position.copy(this.anchor); _t.set(P.x, P.y + 1.05, P.z); c.lookAt(_t);
        fov = clamp(2 * Math.atan(1.9 / Math.max(2, c.position.distanceTo(_t))) * 180 / Math.PI, 13, 56);
        break;
      }
    }
    const gy = groundH(c.position.x, c.position.z) + 0.22; if (c.position.y < gy) c.position.y = gy;
    if (Math.abs(fov - this.fov) > 0.25 || near !== this.near) {
      this.fov = fov; this.near = near; c.fov = fov; c.near = near; c.updateProjectionMatrix(); this.app.csm.updateFrustums();
      this.app.onFov?.(fov);
    }
    c.updateMatrixWorld();
  }
}
