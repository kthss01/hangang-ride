// 진입점: 렌더러·장면 구성, 로딩 순서, 메인 루프.
import * as THREE from '../vendor/three.module.min.js';
import { CSM } from '../vendor/csm/CSM.js';
import { U, setCSM } from './materials.js';
import { Baker, TEXTURE_NAMES, makeNoiseTexture } from './texgen.js';
import { Environment } from './env.js';
import { Post } from './post.js';
import { makeGroundMaterials, buildGround } from './terrain.js';
import { Water } from './water.js';
import { Vegetation } from './vegetation.js';
import { City } from './city.js';
import { Bridges } from './bridges.js';
import { Props } from './props.js';
import { Game } from './game.js';
import * as W from './world.js';

const $ = id => document.getElementById(id);
const canvas = $('view');
// rAF 가 멈춘 탭(백그라운드)에서도 로딩이 진행되도록 타이머와 경쟁시킨다
const tick = () => new Promise(r => { let done = false; const f = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(f); setTimeout(f, 80); });

// px = 내부 렌더 해상도의 화소 수 상한 (화면이 커도 이만큼만 그린다), dpr = 기기 화소비 상한, hi/far/sh = 식생 LOD·그림자 거리
export const QUALITY = {
  low: { label: '낮음', px: 0.42e6, msaa: 2, shadow: 1024, refl: 0.3, dpr: 1.5, grass: 0.5, hi: 70, far: 380, sh: 230 },
  mid: { label: '보통', px: 0.95e6, msaa: 4, shadow: 1024, refl: 0.45, dpr: 2, grass: 1, hi: 95, far: 470, sh: 400 },
  high: { label: '높음', px: 2.1e6, msaa: 4, shadow: 2048, refl: 0.5, dpr: 2, grass: 1, hi: 120, far: 560, sh: 400 },
};

// auto = 프레임 시간을 보고 해상도(drs)와 단계를 스스로 조절
const app = { quality: 'mid', auto: true, drs: 1, ft: 16, time: 0, sections: [], running: false, frameNo: 0, shadowForce: 4, dbg: {} };
window.__hg = app;

function progress(p, msg) { $('lfill').style.width = (p * 100).toFixed(0) + '%'; if (msg) $('lmsg').textContent = msg; }
function fail(e) { console.error(e); const el = $('err'); el.hidden = false; el.textContent = '장면을 만드는 중 오류가 났습니다.\n' + (e && e.stack || e); }

async function init() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = false;
  app.renderer = renderer;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.2, 14000);
  app.scene = scene; app.camera = camera;

  const csm = new CSM({
    camera, parent: scene, cascades: 3, maxFar: 340, mode: 'custom', shadowMapSize: QUALITY[app.quality].shadow,
    customSplitsCallback: (n, near, far, out) => { out.push(22 / far, 85 / far, 1); },
    lightDirection: new THREE.Vector3(-0.5, -0.3, 0.8).normalize(), lightMargin: 260, lightFar: 1400, lightIntensity: 1,
  });
  csm.fade = true;
  csm.lights.forEach((l, i) => { l.shadow.bias = [-0.00006, -0.00014, -0.0004][i]; l.shadow.normalBias = [0.02, 0.05, 0.18][i]; l.shadow.autoUpdate = false; l.layers.enable(1); });
  setCSM(csm); app.csm = csm;

  progress(0.04, '텍스처 굽는 중');
  await tick();
  U.tNoise.value = makeNoiseTexture();
  const baker = new Baker(renderer), T = {};
  for (let i = 0; i < TEXTURE_NAMES.length; i++) {
    T[TEXTURE_NAMES[i]] = baker.bake(TEXTURE_NAMES[i]);
    progress(0.04 + 0.2 * (i + 1) / TEXTURE_NAMES.length); await tick();
  }
  app.T = T;

  progress(0.26, '하늘과 조명');
  const env = new Environment(renderer, scene, U.tNoise.value);
  app.env = env;
  const post = new Post(renderer); app.post = post;
  const water = new Water(scene, T.water.normal); app.water = water;
  await tick();

  progress(0.3, '지형과 도로');
  const gm = makeGroundMaterials(T);
  for (let i = 0; i < W.N_SECTIONS; i++) {
    const g = new THREE.Group(), o = buildGround(i, gm);
    g.add(o.terrain, o.path, o.curb);
    scene.add(g);
    app.sections.push({ i, zA: W.Z_MAX - i * W.SECTION, group: g });
    if (i % 6 === 5) { progress(0.3 + 0.12 * i / W.N_SECTIONS); await tick(); }
  }

  progress(0.42, '나무와 잔디');
  await tick();
  const veg = new Vegetation(T, renderer); app.veg = veg;
  for (const g of veg.grass) scene.add(g.mesh);
  for (const s of app.sections) {
    veg.buildSection(s.i, s.group);
    if (s.i % 6 === 5) { progress(0.42 + 0.14 * s.i / W.N_SECTIONS); await tick(); }
  }

  progress(0.58, '도시와 스카이라인');
  await tick();
  const city = new City({ veg, terrainMat: gm.terrain }); scene.add(city.group); app.city = city;
  await tick();

  progress(0.66, '다리');
  await tick();
  const bridges = new Bridges(T); scene.add(bridges.group); app.bridges = bridges;
  progress(0.72, '길가 시설물');
  await tick();
  const props = new Props(); app.props = props;
  for (const s of app.sections) props.buildSection(s.i, s.group);
  props.finish(scene);
  // 텐트와 돗자리 자리에는 풀잎을 그리지 않는다
  for (const t of props.tents) {
    veg.bare.push({ x: t.x, z: t.z, r: 1.34 * t.s });
    veg.bare.push({ x: t.x + Math.cos(t.rot) * 2.0 * t.s, z: t.z - Math.sin(t.rot) * 2.0 * t.s, r: 1.22 * t.s });
  }
  await tick();

  progress(0.76, '자전거와 사람들');
  await tick();
  app.cam = { x: W.px(0) + 1, y: 1.6, z: 0, yaw: W.pathYaw(0), pitch: -0.06 };   // 디버그용 자유 카메라
  const game = new Game(app); app.game = game;
  { let k = 0; for (const _ of game.buildNpcs(12, 16, 6)) { if (++k % 4 === 0) { progress(0.76 + 0.14 * k / 34); await tick(); } } }

  resize();
  addEventListener('resize', resize);
  progress(0.92, '셰이더 준비');
  await tick();
  // 로딩 화면 뒤에서 몇 프레임을 미리 그려 셰이더를 컴파일하고, 걸린 시간으로 화질 단계를 고른다
  const gl = renderer.getContext(), px1 = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  for (let i = 0; i < 3; i++) { frame(0.016); sync(); await tick(); }
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) frame(0.016);
  sync();
  const ms = (performance.now() - t0) / 5;
  app.benchMs = ms;
  // 초당 30프레임 안팎을 지키는 선에서 해상도를 먼저 살린다
  if (app.auto) { const q = ms > 48 ? 'low' : ms < 10 ? 'high' : 'mid'; if (q !== app.quality) { app.quality = q; applyQuality(); } if (ms > 30) { app.drs = W.clamp(Math.sqrt(26 / ms), 0.62, 1); resize(); } }

  progress(1, '완료');
  await tick();
  game.menu();
  // 새 버전 게시로 페이지가 다시 열리면 달리던 자리에서 이어 간다
  const hot = window.claude?.hot;
  try {
    hot?.snapshot?.(() => game.snapshot());
    if (hot?.ready) hot.ready(d => { try { game.restore(d); } catch (e) { console.warn(e); } }); else game.restore(hot?.data ?? {});
  } catch (e) { console.warn(e); }
  $('loading').classList.add('out');
  setTimeout(() => { $('loading').hidden = true; }, 700);
  app.running = true; app.last = performance.now();
  requestAnimationFrame(loop);
}

/** 화질 단계 적용: 그림자 해상도, 잔디 밀도, 렌더 타깃 크기 */
function applyQuality() {
  const q = QUALITY[app.quality];
  for (const l of app.csm.lights) {
    if (l.shadow.mapSize.x !== q.shadow) { l.shadow.mapSize.set(q.shadow, q.shadow); if (l.shadow.map) { l.shadow.map.dispose(); l.shadow.map = null; } }
  }
  app.veg.setGrassDensity(q.grass);
  app.shadowForce = 4;
  resize();
}
app.setQuality = key => {
  app.auto = key === 'auto';
  if (!app.auto) { app.quality = key; app.drs = 1; }
  applyQuality();
};

function resize() {
  const q = QUALITY[app.quality];
  const dpr = Math.min(devicePixelRatio || 1, q.dpr);
  const w = Math.max(320, Math.round(canvas.clientWidth * dpr)), h = Math.max(240, Math.round(canvas.clientHeight * dpr));
  app.renderer.setSize(w, h, false);
  app.camera.aspect = w / h; app.camera.updateProjectionMatrix();
  const k = Math.min(1, Math.sqrt(q.px / (w * h))) * app.drs;
  app.post.setSize(w * k, h * k, q.msaa);
  app.water.setSize(w * k * q.refl, h * k * q.refl);
  app.post.uniforms.uSharp.value = W.clamp(0.12 + (1 / k - 1) * 0.55, 0.12, 0.7);
  app.csm.updateFrustums();
  app.viewH = h * k;
  app.onFov(app.camera.fov);
  app.info = `${Math.round(w * k)}×${Math.round(h * k)} ${q.label}${app.auto ? '(자동)' : ''}`;
}
// 광점 크기는 화면 높이와 시야각에 맞춘다
app.onFov = fov => { for (const o of [app.city, app.bridges, app.props, app.game && app.game.npcs]) if (o) o.setViewport(app.viewH, fov); };

// 자동 화질: 느리면 해상도를 낮추고, 그래도 느리면 단계를 내린다. 여유가 있으면 되돌린다.
function autoTune() {
  if (!app.auto || app.frameNo % 50 !== 0 || app.frameNo < 100) return;
  const ft = app.ft, order = ['low', 'mid', 'high'], i = order.indexOf(app.quality);
  if (ft > 31) {
    if (app.drs > 0.62) { app.drs = Math.max(0.62, app.drs - 0.08); resize(); }
    else if (i > 0 && ft > 37) { app.quality = order[i - 1]; app.drs = 0.85; applyQuality(); }
  } else if (ft < 21 && app.frameNo % 150 === 0) {
    if (app.drs < 1) { app.drs = Math.min(1, app.drs + 0.06); resize(); }
    else if (i < 2 && ft < 12.5) { app.quality = order[i + 1]; app.drs = 0.8; applyQuality(); }
  }
}

function frame(dt) {
  const { renderer, scene, camera, csm, env, post, water } = app;
  app.time += dt;
  U.uTime.value = app.time;
  if (app.game && !app.dbg.freeCam) app.game.update(dt);
  else {
    const c = app.cam;
    camera.position.set(c.x, c.y, c.z);
    camera.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
  }
  env.update(dt, csm);
  const q = QUALITY[app.quality];
  app.veg.update(camera, q.hi, q.far, q.sh);
  app.city.update(app.time, camera, env.night);
  app.bridges.update(app.time, camera);
  csm.update();
  renderer.info.reset();
  if (!app.dbg.noWater) water.render(renderer, scene, camera);
  // 그림자: 가까운 단계는 매 프레임, 먼 단계는 2·3 프레임에 한 번만 다시 그린다
  const n = app.frameNo++, L = csm.lights, all = app.shadowForce > 0;
  if (all) app.shadowForce--;
  L[0].shadow.needsUpdate = !app.dbg.noShadow; L[1].shadow.needsUpdate = !app.dbg.noShadow && (all || n % 2 === 0); L[2].shadow.needsUpdate = !app.dbg.noShadow && (all || n % 3 === 1);
  renderer.shadowMap.needsUpdate = true;
  post.uniforms.uExposure.value = env.exposure;
  post.render(scene, camera, app.time);
}
app.frame = frame;
// 디버그: 카메라를 옮기고 n 프레임을 직접 그린다 (백그라운드 탭에서는 rAF 가 돌지 않는다)
function timed(n, dt) {
  const gl = app.renderer.getContext(), px1 = new Uint8Array(4);
  frame(dt); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1); // 셰이더 컴파일·그림자 갱신을 측정에서 뺀다
  const t0 = performance.now();
  for (let i = 0; i < n; i++) frame(dt);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  const r = app.renderer.info.render;
  return { ms: +((performance.now() - t0) / n).toFixed(1), calls: r.calls, tris: r.triangles, programs: app.renderer.info.programs.length };
}
app.view = (o = {}, n = 2) => {
  Object.assign(app.cam, o);
  if (o.z !== undefined && o.x === undefined) { app.cam.x = W.px(o.z) + (o.d ?? 1); if (o.yaw === undefined) app.cam.yaw = W.pathYaw(o.z); }
  app.shadowForce = 3; app.dbg.freeCam = true;      // app.run() 을 부를 때까지 자유 카메라 유지
  return timed(n, 0.016);
};
// 디버그: 게임을 n 프레임 진행시킨다 (게임 카메라 사용)
app.run = (n = 2, dt = 1 / 60) => { app.dbg.freeCam = false; return timed(n, dt); };

function loop(now) {
  if (!app.running) return;
  const raw = (now - app.last) / 1000, dt = Math.min(0.05, raw); app.last = now;
  if (raw < 0.1) app.ft += (raw * 1000 - app.ft) * 0.06;      // 탭이 가려져 프레임이 드문드문 올 때는 성능 측정에서 뺀다
  try { frame(dt); autoTune(); } catch (e) { app.running = false; fail(e); return; }
  requestAnimationFrame(loop);
}

init().catch(fail);
