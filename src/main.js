// 진입점: 렌더러·장면 구성, 로딩 순서, 메인 루프.
import * as THREE from '../vendor/three.module.min.js';
import { CSM } from '../vendor/csm/CSM.js';
import { U, setCSM } from './materials.js';
import { Baker, TEXTURE_NAMES, makeNoiseTexture } from './texgen.js';
import { Environment } from './env.js';
import { Post } from './post.js';
import { makeGroundMaterials, buildGround } from './terrain.js';
import { Water } from './water.js';
import * as W from './world.js';

const $ = id => document.getElementById(id);
const canvas = $('view');
// rAF 가 멈춘 탭(백그라운드)에서도 로딩이 진행되도록 타이머와 경쟁시킨다
const tick = () => new Promise(r => { let done = false; const f = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(f); setTimeout(f, 80); });

export const QUALITY = {
  low: { label: '낮음', scale: 0.66, msaa: 0, shadow: 1024, refl: 0.3, dpr: 1 },
  mid: { label: '보통', scale: 0.85, msaa: 4, shadow: 2048, refl: 0.45, dpr: 1.25 },
  high: { label: '높음', scale: 1.0, msaa: 4, shadow: 2048, refl: 0.5, dpr: 1.5 },
};

const app = { quality: 'mid', time: 0, sections: [], running: false };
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
    camera, parent: scene, cascades: 3, maxFar: 340, mode: 'custom', shadowMapSize: 2048,
    customSplitsCallback: (n, near, far, out) => { out.push(22 / far, 85 / far, 1); },
    lightDirection: new THREE.Vector3(-0.5, -0.3, 0.8).normalize(), lightMargin: 260, lightFar: 1400, lightIntensity: 1,
  });
  csm.fade = true;
  csm.lights.forEach((l, i) => { l.shadow.bias = [-0.00006, -0.00014, -0.0004][i]; l.shadow.normalBias = [0.02, 0.05, 0.18][i]; l.layers.enable(1); });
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
    if (i % 6 === 5) { progress(0.3 + 0.2 * i / W.N_SECTIONS); await tick(); }
  }

  // 임시 카메라 (플레이어 모듈 연결 전)
  app.cam = { x: W.px(0) + 1, y: 1.6, z: 0, yaw: W.pathYaw(0), pitch: -0.06 };

  resize();
  addEventListener('resize', resize);
  progress(1, '완료');
  await tick();
  $('loading').classList.add('out');
  setTimeout(() => { $('loading').hidden = true; }, 700);
  app.running = true; app.last = performance.now();
  requestAnimationFrame(loop);
}

function resize() {
  const q = QUALITY[app.quality];
  const dpr = Math.min(devicePixelRatio || 1, q.dpr);
  const w = Math.max(320, Math.round(canvas.clientWidth * dpr)), h = Math.max(240, Math.round(canvas.clientHeight * dpr));
  app.renderer.setSize(w, h, false);
  app.camera.aspect = w / h; app.camera.updateProjectionMatrix();
  app.post.setSize(w * q.scale, h * q.scale, q.msaa);
  app.water.setSize(w * q.scale * q.refl, h * q.scale * q.refl);
  app.csm.updateFrustums();
}

function frame(dt) {
  const { renderer, scene, camera, csm, env, post, water } = app;
  app.time += dt;
  U.uTime.value = app.time;
  env.update(dt, csm);
  const c = app.cam;
  camera.position.set(c.x, c.y, c.z);
  camera.rotation.set(c.pitch, c.yaw, 0, 'YXZ');
  camera.updateMatrixWorld();
  csm.update();
  renderer.info.reset();
  water.render(renderer, scene, camera);
  renderer.shadowMap.needsUpdate = true;
  post.uniforms.uExposure.value = env.exposure;
  post.render(scene, camera, app.time);
}
app.frame = frame;

function loop(now) {
  if (!app.running) return;
  const dt = Math.min(0.05, (now - app.last) / 1000); app.last = now;
  try { frame(dt); } catch (e) { app.running = false; fail(e); return; }
  requestAnimationFrame(loop);
}

init().catch(fail);
