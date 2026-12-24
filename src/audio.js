// 소리 엔진: 음원 파일 없이 Web Audio API 로 전부 합성한다.
//  - 자전거: 귀 옆 바람, 타이어(노면별), 체인, 프리허브 래칫, 제동, 숨
//  - 환경: 도시 소음, 새, 풀벌레, 강물, 인파, 올림픽대로, 다리 밑 울림, 철교 열차
//  - 효과음: 벨, 스쳐 지나가는 자전거, 체크포인트·완주·충돌·출발
// AudioContext 는 start() (사용자 제스처 안)에서만 만든다. 만들 수 없으면 모든 메서드가 아무 일도 하지 않는다.
//
// 구조: 연속음은 늘 돌아가는 소음 버퍼 몇 개를 필터로 깎아 쓰고, update() 가 게인·주파수만 움직인다.
// 프리허브는 톱니파 발진기(주파수 = 초당 클릭 수)가, 보도블록 이음매는 임펄스 열 버퍼가 고정된 공진 필터를 때리는 방식이다.
// 들리지 않는 층은 출력단을 끊어 두어 처리 비용을 아낀다.
// 음량은 마스터의 DynamicsCompressor 를 거친 최종 출력 기준으로 맞췄다 (이 노드는 설정값에 따라 약 +7 dB 의 보정 이득을 더한다).

const TAU = Math.PI * 2;
const WHEEL_C = 2.105;   // 바퀴 둘레 (m)
const HUB_TICKS = 24;    // 프리허브 한 바퀴의 클릭 수
const HUB_VREF = 9;      // 다른 자전거용 클릭 버퍼를 원래 속도로 재생할 때의 주행 속도 (m/s)
const JOINT_VREF = 8;    // 보도블록 이음매 버퍼의 기준 속도 (m/s)
const JOINT_GAP = 0.2;   // 이음매 간격 (m)
const CAR_TIME = 1.11;   // 열차 한 량이 지나가는 시간 (s)

/** 층별 음량 배율. 인스턴스의 engine.mix 를 고치면 다음 프레임부터 반영된다. */
export const AUDIO_MIX = {
  master: 0.9, wind: 1, gust: 1, tire: 1, hub: 1, chain: 1, brake: 1, breath: 1,
  city: 1, birds: 1, crickets: 1, river: 1, crowd: 1, traffic: 1, train: 1, reverb: 1, bell: 1, ui: 1,
};

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const num = (x, d) => (typeof x === 'number' && x === x && x !== Infinity && x !== -Infinity ? x : d);
const c01 = x => clamp(num(x, 0), 0, 1);

// 버퍼 합성용 결정적 난수
function makeRand(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}
// 프레임마다 쓰는 부드러운 1차원 노이즈 (0..1, 할당 없음)
function hash1(n) {
  n = Math.imul(n | 0, 0x27d4eb2d) ^ 0x165667b1;
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}
function sn(x, seed) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f), k = i + seed * 1013;
  return hash1(k) * (1 - u) + hash1(k + 1) * u;
}
// 버퍼를 만드는 사이사이 화면이 멈추지 않도록 양보 (백그라운드 탭에서도 지연되지 않는 방식)
const idle = () => new Promise(res => {
  if (typeof MessageChannel === 'function') {
    const c = new MessageChannel();
    c.port1.onmessage = () => { c.port1.close(); res(); };
    c.port2.postMessage(0);
  } else setTimeout(res, 0);
});

// ---------------------------------------------------------------- 버퍼 합성
// 배열을 [-1, 1) 백색 소음으로 채운다 (난수 상태를 지역 변수에 두어야 빠르다)
function fillWhite(a, seed) {
  let s = Math.imul(seed | 0, 0x9e3779b1) || 1;
  for (let i = 0; i < a.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; a[i] = s * 4.656612873077393e-10; }
}
// kind 0 = 백색, 1 = 분홍(-3 dB/oct), 2 = 저역 럼블(갈색 계열). 끝을 처음에 겹쳐 이음매 없이 반복된다.
function noiseBuffer(ctx, sr, seconds, kind, seed) {
  const n = Math.floor(sr * seconds), F = Math.floor(sr * 0.2), pre = 4096, len = pre + n + F, tmp = new Float32Array(len);
  fillWhite(tmp, seed);
  if (kind === 1) {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = tmp[i];
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      tmp[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
    }
  } else if (kind === 2) {
    let y = 0, dc = 0;
    for (let i = 0; i < len; i++) {
      y = 0.99 * y + tmp[i] * 0.1; // 누설 적분기 (약 75 Hz 위로 -6 dB/oct)
      dc += (y - dc) * 0.003;      // 약 25 Hz 아래 제거 (스피커가 못 내는 대역에 여유를 쓰지 않는다)
      tmp[i] = y - dc;
    }
  }
  const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0), hp = Math.PI * 0.5 / F;
  let peak = 1e-9;
  for (let i = 0; i < n; i++) {
    let x = tmp[pre + i];
    if (i < F) x = x * Math.sin(i * hp) + tmp[pre + n + i] * Math.cos(i * hp);
    d[i] = x; const a = x < 0 ? -x : x; if (a > peak) peak = a;
  }
  const k = 0.95 / peak;
  for (let i = 0; i < n; i++) d[i] *= k;
  return buf;
}

// 다른 자전거의 프리허브 (스쳐 지나갈 때만 쓴다): 바퀴 두 바퀴 분량의 클릭 열. 폴 두 개가 살짝 어긋나 닿는 겹클릭.
function hubBuffer(ctx, sr) {
  const revs = 2, total = revs * HUB_TICKS, n = Math.round(sr * revs * WHEEL_C / HUB_VREF), step = n / total;
  const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0), rnd = makeRand(71);
  const shape = [0.3, 1, -0.9, -0.5, 0.35, 0.12], amp = [], gap2 = Math.round(sr * 0.0011);
  for (let k = 0; k < HUB_TICKS; k++) amp.push(0.72 + 0.28 * rnd());
  for (let k = 0; k < total; k++) {
    const a = amp[k % HUB_TICKS] * (0.94 + 0.12 * rnd());
    const p = Math.round(k * step + (rnd() - 0.5) * step * 0.07 + step * 0.25);
    for (let j = 0; j < shape.length; j++) { d[(p + j) % n] += shape[j] * a; d[(p + gap2 + j) % n] += shape[j] * a * 0.36; }
  }
  return buf;
}

// 보도블록 이음매: 기준 속도로 1초 동안 밟는 이음매 임펄스 (간격·세기가 조금씩 다르다)
function jointBuffer(ctx, sr) {
  const count = Math.round(JOINT_VREF / JOINT_GAP), n = Math.floor(sr), step = n / count;
  const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0), rnd = makeRand(83), w = Math.max(4, Math.round(sr * 0.00025));
  for (let k = 0; k < count; k++) {
    const a = (0.45 + 0.55 * rnd()) * (k % 7 === 3 ? 1.5 : 1);
    const p = Math.round(k * step + (rnd() - 0.5) * step * 0.24 + step * 0.5);
    for (let j = 0; j < w; j++) d[(p + j) % n] += Math.sin(Math.PI * j / w) * a;
  }
  return buf;
}

// 벨: 타격 임펄스로 비조화 공진기 묶음을 울린다. strikes = [[시각(s), 세기], ...] (시각 오름차순)
function bellBuffer(ctx, sr, f0, strikes, seconds) {
  const n = Math.floor(sr * seconds), buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
  const modes = [[1, 1, 1.0], [1.0042, 0.6, 0.95], [2.71, 0.55, 0.45], [2.757, 0.3, 0.4], [5.18, 0.28, 0.2], [8.3, 0.12, 0.1]]; // 배율, 세기, T60
  for (const [ratio, amp, t60] of modes) {
    const f = f0 * ratio; if (f > sr * 0.45) continue;
    const w = TAU * f / sr, r = Math.pow(0.001, 1 / (t60 * sr)), c1 = 2 * r * Math.cos(w), c2 = -r * r, g = amp * Math.sin(w);
    let y1 = 0, y2 = 0, si = 0, next = Math.floor(strikes[0][0] * sr);
    for (let i = 0; i < n; i++) {
      let x = 0;
      while (i === next) { x += strikes[si][1]; si++; next = si < strikes.length ? Math.max(i + 1, Math.floor(strikes[si][0] * sr)) : -1; }
      const y = c1 * y1 + c2 * y2 + g * x; y2 = y1; y1 = y; d[i] += y;
    }
  }
  const rnd = makeRand(97), tick = Math.floor(sr * 0.004), fade = Math.floor(sr * 0.05);
  for (const [t, a] of strikes) { // 망치가 닿는 순간의 짧은 틱
    const i0 = Math.floor(t * sr);
    for (let j = 0; j < tick && i0 + j < n; j++) { const e = 1 - j / tick; d[i0 + j] += (rnd() * 2 - 1) * a * 0.5 * e * e; }
  }
  let peak = 1e-9;
  for (let i = 0; i < n; i++) { if (i > n - fade) d[i] *= (n - i) / fade; const a = d[i] < 0 ? -d[i] : d[i]; if (a > peak) peak = a; }
  const k = 0.9 / peak;
  for (let i = 0; i < n; i++) d[i] *= k;
  return buf;
}

// 풀벌레: mode 0 = 세 번 끊어 우는 귀뚜라미, 1 = 길게 떠는 소리, 2 = 두 번씩 우는 소리. 처음과 끝이 무음이라 그대로 반복된다.
function cricketBuffer(ctx, seconds, carrier, mode, seed) {
  const sr = 22050, n = Math.floor(sr * seconds), buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0), rnd = makeRand(seed);
  const pulse = (t0, len, f, a) => {
    const i0 = Math.floor(t0 * sr), m = Math.floor(len * sr); if (i0 < 0 || i0 + m >= n) return;
    for (let i = 0; i < m; i++) { const u = i / m, e = Math.sin(Math.PI * u); d[i0 + i] += Math.sin(TAU * f * (1 - 0.025 * u) * i / sr) * e * e * a; }
  };
  let t = 0.08 + 0.1 * rnd();
  if (mode === 0) {
    while (t < seconds - 0.15) {
      const a = 0.65 + 0.35 * rnd(), f = carrier * (0.992 + 0.016 * rnd());
      for (let k = 0; k < 3; k++) pulse(t + k * 0.0215, 0.015, f, a * (k ? 1 : 0.7));
      t += 0.4 + 0.17 * rnd();
    }
  } else if (mode === 1) {
    while (t < seconds - 0.4) {
      const len = Math.min(0.9 + 1.5 * rnd(), seconds - 0.2 - t), f = carrier * (0.992 + 0.016 * rnd());
      for (let u = 0; u < len; u += 0.0235) pulse(t + u, 0.016, f, 0.5 + 0.5 * Math.sin(Math.PI * u / len));
      t += len + 0.5 + 1.2 * rnd();
    }
  } else {
    while (t < seconds - 0.2) {
      const a = 0.6 + 0.4 * rnd(), f = carrier * (0.99 + 0.02 * rnd());
      pulse(t, 0.032, f, a); pulse(t + 0.058, 0.03, f, a * 0.85);
      t += 0.75 + 0.55 * rnd();
    }
  }
  return buf;
}

// 다리 밑 잔향: 상판과 바닥 사이를 오가는 반사(왕복 약 61 ms)와 교각 반사, 뒤로 갈수록 어두워지는 꼬리
function tap(d, sr, t, a, w) {
  const i0 = Math.floor(t * sr), k = a / Math.sqrt(w);
  for (let j = -w; j <= w; j++) { const i = i0 + j; if (i >= 0 && i < d.length) d[i] += k * (1 - Math.abs(j) / (w + 1)); }
}
function bridgeIR(ctx) {
  const sr = ctx.sampleRate, n = Math.floor(sr * 1.5), buf = ctx.createBuffer(2, n, sr), fade = Math.floor(sr * 0.1);
  const k1 = Math.exp(-5 / sr), k2 = Math.exp(-1 / (0.045 * sr)), k3 = Math.exp(-1 / (0.24 * sr));
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    fillWhite(d, 977 + ch * 131);
    let lp = 0, e1 = 1, e2 = 1, e3 = 1;
    for (let i = 0; i < n; i++) {
      lp += (d[i] - lp) * (0.18 + 0.5 * e1);   // 뒤로 갈수록 어두워진다
      d[i] = lp * 0.16 * (1 - e2) * e3;          // 서서히 차올랐다가 감쇠하는 꼬리
      e1 *= k1; e2 *= k2; e3 *= k3;
    }
    const off = ch ? 0.0017 : 0;
    for (let k = 0; k < 9; k++) tap(d, sr, (0.061 + off) * (k + 1), 0.95 * Math.pow(0.6, k), 2 + k);
    tap(d, sr, ch ? 0.049 : 0.043, 0.45, 3); tap(d, sr, ch ? 0.089 : 0.097, 0.32, 4); tap(d, sr, ch ? 0.137 : 0.149, 0.2, 5);
    for (let i = n - fade; i < n; i++) d[i] *= (n - i) / fade;
  }
  return buf;
}

// ---------------------------------------------------------------- 엔진
export class AudioEngine {
  /** opts.context: 테스트용으로 외부(오프라인) 컨텍스트를 넣을 때만 쓴다 */
  constructor(opts = {}) {
    this.ctx = null;
    this.mix = { ...AUDIO_MIX };
    this._ext = (opts && opts.context) || null;
    this._ok = false; this._starting = null; this._disposed = false;
    this._enabled = true; this._hidden = false; this._susT = 0; this._unlock = null;
    this._src = []; this._p = []; this._last = null; this._I = null; this._L = null; this._buf = null;
    this.master = null; this.selfBus = null; this.nearBus = null; this.ambBus = null; this.uiBus = null;
    this._now = 0; this._dt = 0; this._t = 0; this._dist = 0; this._woke = false;
    this._pav = 0; this._grs = 0; this._ped = 0; this._coast = 0; this._crank = 0; this._breath = 0;
    this._tBird = 3; this._tCar = 2; this._tThump = 1; this._clackT = 0;
    this._lastBell = -9; this._lastNpcBell = -9; this._lastPass = -9; this._lastBump = -9;
  }

  /** start() 가 끝나 소리를 낼 수 있는 상태인지 */
  get ready() { return this._ok; }

  /** 사용자 제스처(클릭·키 입력) 안에서 호출한다. 실패해도 예외를 던지지 않는다. */
  start() {
    if (!this._starting) this._starting = this._start().catch(e => { this._fail(e); });
    return this._starting;
  }

  async _start() {
    if (this._disposed) return;
    let ctx = this._ext;
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { ctx = new AC(); }
      this._resumeCtx(ctx); // 제스처가 살아 있는 동안 바로 깨운다
    }
    this.ctx = ctx;
    const sr = Math.min(ctx.sampleRate, 48000), B = this._buf = {};
    B.white = noiseBuffer(ctx, sr, 2.0, 0, 11);
    B.pink = noiseBuffer(ctx, sr, 3.7, 1, 23); await idle();
    B.brown = noiseBuffer(ctx, sr, 4.1, 2, 37); await idle();
    B.hub = hubBuffer(ctx, sr); B.joint = jointBuffer(ctx, sr);
    const ring = t0 => [0, 0.034, 0.066, 0.097, 0.127, 0.157, 0.188, 0.22].map((t, k) => [t0 + t, [0.6, 0.8, 0.92, 1, 1, 0.95, 0.9, 0.82][k]]);
    B.bell = bellBuffer(ctx, sr, 2350, [...ring(0), ...ring(0.47)], 2.1); // 따르릉 두 번
    B.ding = bellBuffer(ctx, sr, 2900, [[0, 1]], 1.3);                    // 띵 한 번
    await idle();
    B.crk = [cricketBuffer(ctx, 4.37, 4400, 0, 301), cricketBuffer(ctx, 6.13, 3150, 1, 302), cricketBuffer(ctx, 5.29, 5500, 2, 303)];
    await idle();
    B.ir = bridgeIR(ctx); await idle();
    if (this._disposed) return;
    this._graph();
    if (typeof addEventListener === 'function' && !this._ext) {
      this._unlock = () => { if (this.ctx && this._enabled && !this._hidden) this._resumeCtx(this.ctx); };
      addEventListener('pointerdown', this._unlock, { passive: true });
      addEventListener('keydown', this._unlock);
    }
    this._ok = true;
    this._applyRun(); this._fadeMaster();
  }

  _fail(e) {
    this._ok = false;
    const ctx = this.ctx; this.ctx = null;
    if (ctx && !this._ext && ctx.close) { try { const p = ctx.close(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* 무시 */ } }
    if (typeof console !== 'undefined') console.warn('[audio] 소리를 사용할 수 없어 끕니다:', e && e.message || e);
  }

  _resumeCtx(ctx) {
    if (ctx.state === 'running' || ctx.state === 'closed') return;
    try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* 무시 */ }
  }

  _panner(v) {
    const ctx = this.ctx;
    if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = clamp(v, -1, 1); return p; }
    return ctx.createGain(); // 패너가 없는 브라우저: 가운데로
  }

  // ------------------------------------------------------------ 그래프
  _graph() {
    const ctx = this.ctx, B = this._buf, I = this._I = {}, L = this._L = {}, last = [];
    const G = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const F = (type, f, q) => this._filter(type, f, q);
    const P = v => this._panner(v);
    const loop = (buf, rate, off) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.start(0, off); this._src.push(s); return s; };
    const wire = (...n) => { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; };
    const reg = (name, param, v) => { param.value = v; I[name] = this._p.length; this._p.push(param); last.push(v); };
    const layer = (name, node, dest, hold) => { L[name] = { node, dest, hold, on: false, idle: 0 }; };

    // 버스: self(귀에서 나는 소리) / near(자전거와 가까운 효과음) / amb(환경) / ui → 마스터 → 리미터
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 8; comp.ratio.value = 10; comp.attack.value = 0.004; comp.release.value = 0.2;
    const master = this.master = G(0); wire(master, comp, ctx.destination); reg('master', master.gain, 0);
    const self = this.selfBus = G(1), near = this.nearBus = G(1), amb = this.ambBus = G(1), ui = this.uiBus = G(1);
    const damp = F('lowpass', 19000, 0.5); reg('damp', damp.frequency, 19000); // 다리 밑에서 환경음의 고역을 깎는다
    self.connect(master); near.connect(master); wire(amb, damp, master); ui.connect(master);
    try {
      const send = G(0), conv = ctx.createConvolver(), ret = G(1.4);
      conv.buffer = B.ir; near.connect(send); damp.connect(send); wire(send, conv, ret);
      reg('rev', send.gain, 0); layer('rev', ret, master, 3.5);
    } catch (e) { I.rev = -1; L.rev = null; }

    // 공용 소음원 (재생 위치와 속도를 달리해 서로 닮지 않게)
    const white = loop(B.white, 1, 0), pinkA = loop(B.pink, 1, 0.31), pinkB = loop(B.pink, 0.91, 1.93);
    const brownA = loop(B.brown, 1, 0.47), brownB = loop(B.brown, 0.87, 2.3);

    { // 귀 옆 바람: 좌우 귀가 따로 펄럭인다
      const o = G(1), bl = F('bandpass', 300, 0.45), br = F('bandpass', 300, 0.45), gl = G(0), gr = G(0), hs = F('highpass', 2600, 0.5), hg = G(0);
      wire(pinkA, bl, gl, P(-0.7), o); wire(pinkB, br, gr, P(0.7), o); wire(pinkA, hs, hg, o);
      reg('wGl', gl.gain, 0); reg('wGr', gr.gain, 0); reg('wFl', bl.frequency, 300); reg('wFr', br.frequency, 300); reg('wHs', hg.gain, 0);
      layer('wind', o, self, 1);
    }
    { // 기상 바람: 느린 돌풍과 잎 스치는 소리
      const o = G(1), b = F('bandpass', 520, 0.5), g = G(0), h = F('highpass', 3800, 0.4), hg = G(0);
      wire(pinkB, b, g, o); wire(white, h, hg, o);
      reg('gG', g.gain, 0); reg('gF', b.frequency, 520); reg('lfG', hg.gain, 0);
      layer('gust', o, amb, 2);
    }
    { // 타이어: 구름 소리 + 노면 결 + 저역 울림 + 보도블록 이음매
      const o = G(1), b = F('bandpass', 700, 0.7), g = G(0), h = F('highpass', 3000, 0.5), hg = G(0), rl = F('bandpass', 110, 0.6), rg = G(0);
      wire(white, b, g, o); wire(white, h, hg, o); wire(brownA, rl, rg, o);
      reg('tG', g.gain, 0); reg('tF', b.frequency, 700); reg('tHG', hg.gain, 0); reg('rG', rg.gain, 0); reg('rF', rl.frequency, 110);
      const js = loop(B.joint, 0.02, 0), j1 = F('bandpass', 175, 2.2), j2 = F('bandpass', 540, 1.5), jg2 = G(0.5), jg = G(0);
      wire(js, j1, jg, o); wire(js, j2, jg2, jg);
      reg('jR', js.playbackRate, 0.02); reg('jG', jg.gain, 0);
      layer('tire', o, near, 1);
    }
    { // 제동: 패드가 림을 쓸어내는 소리
      const g = G(0), b1 = F('bandpass', 2300, 2.2), b2 = F('bandpass', 4100, 3.5), g2 = G(0.6);
      wire(white, b1, g); wire(white, b2, g2, g);
      reg('bG', g.gain, 0); reg('bF', b1.frequency, 2300);
      layer('brake', g, near, 1);
    }
    { // 체인: 링크가 톱니에 물리는 주파수의 윙윙거림
      const o = G(1), osc = ctx.createOscillator(), tb = F('bandpass', 950, 0.9), tg = G(0), nb = F('bandpass', 3300, 1.4), ng = G(0), am = G(0);
      osc.type = 'sawtooth'; osc.frequency.value = 40; osc.start(0); this._src.push(osc);
      wire(osc, tb, tg, o); wire(white, nb, ng, o); osc.connect(am); am.connect(ng.gain);
      reg('cF', osc.frequency, 40); reg('cTG', tg.gain, 0); reg('cNG', ng.gain, 0); reg('cAM', am.gain, 0);
      layer('chain', o, near, 1);
    }
    { // 프리허브 래칫: 톱니파의 불연속 하나하나가 클릭이 되어 허브 몸통의 공진을 때린다 (클릭당 에너지가 속도와 무관)
      const osc = ctx.createOscillator(), x = G(1), g = G(0);
      osc.type = 'sawtooth'; osc.frequency.value = 20; osc.start(0); this._src.push(osc); osc.connect(x);
      try { const dl = ctx.createDelay(0.01), dg = G(0.36); dl.delayTime.value = 0.0011; wire(osc, dl, dg, x); } catch (e) { /* 지연 노드 없음: 겹클릭 생략 */ } // 두 번째 폴
      const h1 = F('bandpass', 3400, 5), h2 = F('bandpass', 5600, 6), h3 = F('bandpass', 1900, 3), h4 = F('bandpass', 8300, 6), hp = F('highpass', 3000, 0.7);
      wire(x, h1, g); wire(x, h2, G(0.9), g); wire(x, h3, G(0.45), g); wire(x, h4, G(0.9), g); wire(x, hp, G(0.2), g);
      // 바퀴 한 바퀴마다 되풀이되는 세기 무늬와 미세한 간격 흔들림
      const pat = ctx.createOscillator(), pg = G(0), jit = G(0);
      try {
        const re = new Float32Array(13), im = new Float32Array(13), r = makeRand(71);
        for (let k = 1; k < 13; k++) { re[k] = (r() - 0.5) / Math.sqrt(k); im[k] = (r() - 0.5) / Math.sqrt(k); }
        pat.setPeriodicWave(ctx.createPeriodicWave(re, im));
      } catch (e) { pat.type = 'triangle'; }
      pat.frequency.value = 1; pat.start(0); this._src.push(pat);
      wire(pat, pg); pg.connect(g.gain); wire(brownA, jit); jit.connect(osc.frequency);
      reg('hF', osc.frequency, 20); reg('hPF', pat.frequency, 1); reg('hG', g.gain, 0); reg('hPG', pg.gain, 0); reg('hJ', jit.gain, 0);
      layer('hub', g, near, 1);
    }
    { // 숨
      const b = F('bandpass', 1000, 1.1), g = G(0);
      wire(pinkB, b, g);
      reg('brG', g.gain, 0); reg('brF', b.frequency, 1000);
      layer('breath', g, self, 1);
    }
    { // 멀리 도시의 웅웅거림 (항상 켜 둔다)
      const lp = F('bandpass', 150, 0.6), g = G(0), bp = F('bandpass', 480, 0.35), ag = G(0);
      wire(brownA, lp, g, amb); wire(pinkA, bp, ag, amb);
      reg('cG', g.gain, 0); reg('cAG', ag.gain, 0);
    }
    { // 강물 찰랑임
      const o = G(1), b1 = F('bandpass', 900, 1.2), g1 = G(0), b2 = F('bandpass', 1500, 1.5), g2 = G(0);
      wire(pinkA, b1, g1, P(0.35), o); wire(pinkB, b2, g2, P(0.85), o);
      reg('rG1', g1.gain, 0); reg('rG2', g2.gain, 0); reg('rF1', b1.frequency, 900); reg('rF2', b2.frequency, 1500);
      layer('river', o, amb, 1.5);
    }
    { // 풀벌레
      const o = G(1), pans = [-0.55, 0.3, 0.75];
      for (let k = 0; k < 3; k++) { const g = G(0); wire(loop(B.crk[k], 1, 0), g, P(pans[k]), o); reg('kr' + k, g.gain, 0); }
      layer('crk', o, amb, 3);
    }
    { // 공원 인파의 웅성거림
      const o = G(1), b1 = F('bandpass', 520, 2.2), g1 = G(0), b2 = F('bandpass', 1650, 2.6), g2 = G(0);
      wire(pinkB, b1, g1, o); wire(pinkA, b2, g2, o);
      reg('kG1', g1.gain, 0); reg('kG2', g2.gain, 0); reg('kF1', b1.frequency, 520); reg('kF2', b2.frequency, 1650);
      layer('crowd', wire(o, P(-0.25)), amb, 1.5);
    }
    { // 올림픽대로·다리 위 차량
      const o = G(1), lp = F('lowpass', 260, 0.5), g = G(0), bp = F('bandpass', 800, 0.5), mg = G(0);
      wire(brownB, lp, g, o); wire(pinkA, bp, mg, o);
      reg('trG', g.gain, 0); reg('trF', lp.frequency, 260); reg('trMG', mg.gain, 0);
      layer('traf', wire(o, P(-0.3)), amb, 2);
    }
    { // 철교 위 열차: 저역 럼블 + 철골이 울리는 소리 + 바퀴 마찰
      const o = G(1), lp = F('lowpass', 120, 0.7), g = G(0), bp = F('bandpass', 420, 0.6), rg = G(0), hp = F('highpass', 5000, 0.5), hg = G(0);
      wire(brownB, lp, g, o); wire(pinkB, bp, rg, o); wire(white, hp, hg, o);
      reg('tnG', g.gain, 0); reg('tnRG', rg.gain, 0); reg('tnHG', hg.gain, 0);
      layer('train', o, amb, 2);
    }
    this._last = Float64Array.from(last);
  }

  // 값이 눈에 띄게 달라졌을 때만 오디오 파라미터를 움직인다 (자동화 이벤트를 쌓지 않으려고)
  _set(i, v, tau) {
    if (!(i >= 0) || !(v > -1e9 && v < 1e9)) return; // 없는 파라미터(잔향 미지원 등)와 NaN·무한대는 무시
    const last = this._last[i], d = v > last ? v - last : last - v;
    if (d <= 0.004 * ((v < 0 ? -v : v) + (last < 0 ? -last : last)) + 1e-6) return;
    this._last[i] = v;
    this._p[i].setTargetAtTime(v, this._now, tau);
  }

  // 들리지 않는 층은 출력을 끊어 처리하지 않게 한다.
  // 끊긴 층의 파라미터는 건드리지 않는다 (처리되지 않는 노드에 자동화 이벤트가 쌓이지 않게): 켜져 있으면 true
  _gate(l, level) {
    this._woke = false;
    if (!l) return false;
    if (level > 0.002) { l.idle = 0; if (!l.on) { l.node.connect(l.dest); l.on = true; this._woke = true; } }
    else if (l.on) { l.idle += this._dt; if (l.idle > l.hold) { l.node.disconnect(); l.on = false; } }
    return l.on;
  }
  // 주파수·재생 속도용: 층이 막 깨어난 프레임에는 오래된 값에서 미끄러지지 않고 바로 맞춘다 (게인은 _set 으로 서서히)
  _setF(i, v, tau) { this._set(i, v, this._woke ? 0 : tau); }

  // ------------------------------------------------------------ 켜고 끄기
  /** 마스터 음소거 토글 (약 0.15초 페이드) */
  setEnabled(on) {
    this._enabled = !!on;
    if (!this._ok) return;
    this._applyRun(); this._fadeMaster();
  }
  /** 탭이 가려질 때 */
  suspend() { this._hidden = true; if (this._ok) { this._applyRun(); this._fadeMaster(); } }
  /** 탭으로 돌아올 때 */
  resume() { this._hidden = false; if (this._ok) { this._applyRun(); this._fadeMaster(); } }

  _fadeMaster() {
    const i = this._I.master, v = this._enabled && !this._hidden ? this.mix.master : 0;
    this._last[i] = v; this._p[i].setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }
  _applyRun() {
    const ctx = this.ctx; if (!ctx || this._ext) return;
    clearTimeout(this._susT);
    if (this._enabled && !this._hidden) { this._resumeCtx(ctx); return; }
    this._susT = setTimeout(() => { // 페이드가 끝난 뒤 컨텍스트를 재워 배터리를 아낀다
      const c = this.ctx;
      if (!c || (this._enabled && !this._hidden) || c.state !== 'running') return;
      try { const p = c.suspend(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* 무시 */ }
    }, 350);
  }
  _live() { return this._ok && this._enabled && !this._hidden && (this._ext !== null || this.ctx.state === 'running'); }

  // ------------------------------------------------------------ 매 프레임
  /**
   * @param {number} dt 프레임 시간 (s)
   * @param {object} s  주행·환경 상태. 모든 필드는 생략 가능하고 범위를 벗어나면 잘라 쓴다.
   *   speed (m/s), cadence (rev/s), coasting (bool), braking 0..1, effort 0..1, steer (rad),
   *   surface 'asphalt'|'paver'|'grass', underBridge, night, river, traffic, wind, crowd, train (각 0..1)
   */
  update(dt, s) {
    if (!this._ok || !s || !this._enabled || this._hidden) return;
    const ctx = this.ctx;
    if (this._ext === null && ctx.state !== 'running') return;
    dt = this._dt = clamp(num(dt, 0.016), 0, 0.1);
    this._now = ctx.currentTime;
    const now = this._now, I = this._I, L = this._L, m = this.mix, t = (this._t += dt);

    const v = clamp(Math.abs(num(s.speed, 0)), 0, 30), cad = clamp(num(s.cadence, 0), 0, 3.5);
    const braking = c01(s.braking), effort = c01(s.effort), steer = clamp(Math.abs(num(s.steer, 0)), 0, 1);
    const ub = c01(s.underBridge), night = c01(s.night), river = c01(s.river), traffic = c01(s.traffic);
    const wx = c01(s.wind), crowd = c01(s.crowd), train = c01(s.train);
    const surf = s.surface === 'paver' ? 1 : s.surface === 'grass' ? 2 : 0, coasting = !!s.coasting;
    const day = 1 - night, open = 1 - ub;
    this._dist += v * dt;

    this._set(I.master, m.master, 0.05);

    // 귀 옆 바람: 풍압은 속도 제곱에 비례하고, 좌우 귀가 따로 펄럭인다
    const gust = sn(t * 0.13, 1) * 0.6 + sn(t * 0.41, 2) * 0.4;
    const va = v + wx * 3.2 * gust, wl = Math.min(2.2, va * va * 0.01);
    if (this._gate(L.wind, wl)) {
      const buffet = 0.85 + 0.3 * sn(t * 9.1, 6), wf = 160 + 32 * va;
      const fL = (0.7 + 0.6 * sn(t * 2.9, 3)) * buffet, fR = (0.7 + 0.6 * sn(t * 3.4 + 7.7, 4)) * buffet;
      this._set(I.wGl, 0.4 * wl * fL * m.wind, 0.05);
      this._set(I.wGr, 0.4 * wl * fR * m.wind, 0.05);
      this._setF(I.wFl, wf * (0.8 + 0.2 * fL), 0.08);
      this._setF(I.wFr, wf * (0.8 + 0.2 * fR), 0.08);
      this._set(I.wHs, 0.035 * Math.min(3, va * va * va * 0.001) * m.wind, 0.08);
    }

    // 기상 바람: 느린 돌풍
    if (this._gate(L.gust, wx)) {
      this._set(I.gG, 0.3 * wx * gust * gust * (0.35 + 0.65 * open) * m.gust, 0.25);
      this._setF(I.gF, 380 + 420 * gust, 0.4);
      this._set(I.lfG, 0.012 * wx * gust * (0.5 + 0.5 * sn(t * 1.7, 8)) * open * m.gust, 0.2);
    }

    // 타이어 (노면이 바뀌면 0.1초쯤에 걸쳐 섞인다)
    const kS = 1 - Math.exp(-dt / 0.1);
    this._pav += ((surf === 1 ? 1 : 0) - this._pav) * kS; this._grs += ((surf === 2 ? 1 : 0) - this._grs) * kS;
    if (this._gate(L.tire, v > 0.15 ? 1 : 0)) {
      const pav = this._pav, grs = this._grs, asp = Math.max(0, 1 - pav - grs);
      const vr = v / 8, roll = Math.pow(vr, 1.3), scrub = 1 + 1.8 * steer * Math.min(1, v / 5);
      this._set(I.tG, 0.15 * roll * (asp + 0.8 * pav + 1.3 * grs) * scrub * m.tire, 0.06);
      this._setF(I.tF, (420 + 85 * v) * (asp + 0.85 * pav + 0.6 * grs), 0.08);
      // 고역 결: 아스팔트의 쉬익 소리, 잔디에서는 풀이 타이어를 스치는 소리가 불규칙하게
      this._set(I.tHG, (0.008 * vr * Math.sqrt(vr) * (asp + 0.6 * pav) + 0.02 * grs * vr * (0.4 + 0.9 * sn(t * 7, 25))) * m.tire, 0.08);
      this._set(I.rG, (0.06 * asp + 0.1 * pav + 0.16 * grs * (0.6 + 0.8 * sn(t * 6, 9))) * Math.min(1.6, vr) * m.tire, 0.07);
      this._setF(I.rF, 110 + 8 * v + 40 * pav, 0.1);
      // 이음매: 버퍼를 느리게 돌리면 임펄스가 넓어져 세지므로 속도에 맞춰 보정한다
      const jr = clamp(v / JOINT_VREF, 0.02, 2.4);
      this._setF(I.jR, jr, 0.05);
      this._set(I.jG, 0.42 * pav * jr * Math.sqrt(jr) * m.tire, 0.05);
    }

    // 제동
    const bl = braking * Math.min(1, v / 2.5);
    if (this._gate(L.brake, bl)) {
      this._set(I.bG, 0.16 * Math.pow(bl, 1.2) * (0.8 + 0.4 * sn(t * 11, 10)) * m.brake, 0.03);
      this._setF(I.bF, 2000 + 60 * v, 0.1);
    }

    // 체인: 페달을 밟는 동안만
    this._ped += ((!coasting && cad > 0.15 && v > 0.3 ? 1 : 0) - this._ped) * (1 - Math.exp(-dt / 0.08));
    this._crank += cad * dt; if (this._crank > 1024) this._crank -= 1024;
    if (this._gate(L.chain, this._ped)) {
      const cl = this._ped * (0.55 + 0.45 * effort) * (0.82 + 0.18 * Math.sin(this._crank * TAU * 2));
      this._setF(I.cF, clamp(cad * 46, 8, 200), 0.05);
      this._set(I.cTG, 0.09 * cl * m.chain, 0.04);
      this._set(I.cNG, 0.04 * cl * m.chain, 0.04);
      this._set(I.cAM, 0.024 * cl * m.chain, 0.04);
    }

    // 프리허브: 클릭 빈도는 바퀴 회전수 그대로, 멈추면 사라진다
    this._coast += ((coasting && v > 0.25 ? 1 : 0) - this._coast) * (1 - Math.exp(-dt / 0.03));
    if (this._gate(L.hub, this._coast)) {
      const hf = clamp(v * (HUB_TICKS / WHEEL_C), 1, 400), hl = 0.2 * this._coast * Math.min(1, v / 0.8) * m.hub; // 8 m/s 에서 초당 91번
      this._setF(I.hF, hf, 0.04);
      this._setF(I.hPF, hf / HUB_TICKS, 0.04);
      this._set(I.hG, hl, 0.015);
      this._set(I.hPG, hl * 0.22, 0.05);
      this._setF(I.hJ, hf * 0.02, 0.1);
    }

    // 숨: 들숨은 짧고 높게, 날숨은 길고 낮게
    const be = Math.max(0, effort - 0.5) * 2;
    if (this._gate(L.breath, be)) {
      this._breath += (0.45 + 0.55 * effort) * dt; if (this._breath > 1024) this._breath -= 1024;
      const ph = this._breath - Math.floor(this._breath);
      let env = 0, bf = 1200;
      if (ph < 0.38) { env = Math.sin(Math.PI * ph / 0.38); env *= env * 0.55; bf = 1600; }
      else if (ph > 0.44) { env = Math.sin(Math.PI * (ph - 0.44) / 0.56); bf = 900; }
      this._set(I.brG, 0.17 * be * env * m.breath, 0.04);
      this._setF(I.brF, bf, 0.08);
    }

    // 도시 (항상)
    this._woke = false;
    this._set(I.cG, 0.06 * (1 - 0.45 * night) * (0.85 + 0.3 * sn(t * 0.07, 11)) * m.city, 0.5);
    this._set(I.cAG, 0.025 * (1 - 0.5 * night) * open * m.city, 0.5);

    // 강물: 불규칙하게 찰랑인다
    if (this._gate(L.river, river)) {
      const l1 = sn(t * 0.52, 12), l2 = sn(t * 0.71 + 3.3, 13);
      this._set(I.rG1, 0.3 * river * (0.22 + l1 * l1) * m.river, 0.12);
      this._set(I.rG2, 0.24 * river * (0.18 + l2 * l2) * m.river, 0.12);
      this._setF(I.rF1, 700 + 500 * sn(t * 0.33, 14), 0.3);
      this._setF(I.rF2, 1200 + 800 * sn(t * 0.27, 15), 0.3);
    }

    // 풀벌레: 달리며 지나치는 만큼 개체별 소리가 커졌다 작아진다
    const cr = night * night * (0.3 + 0.7 * open);
    if (this._gate(L.crk, cr)) {
      const ds = this._dist * 0.035;
      this._set(I.kr0, 0.06 * cr * (0.35 + 0.65 * sn(ds, 16)) * m.crickets, 0.4);
      this._set(I.kr1, 0.04 * cr * (0.25 + 0.75 * sn(ds * 0.7 + 5.1, 17)) * m.crickets, 0.4);
      this._set(I.kr2, 0.05 * cr * (0.3 + 0.7 * sn(ds * 1.3 + 2.4, 18)) * m.crickets, 0.4);
    }

    // 인파: 말소리 음절처럼 출렁이는 두 대역
    if (this._gate(L.crowd, crowd)) {
      const a1 = sn(t * 4.3, 19), a2 = sn(t * 5.1 + 9, 20);
      this._set(I.kG1, 0.22 * crowd * (0.3 + 0.7 * a1 * a1) * m.crowd, 0.05);
      this._set(I.kG2, 0.14 * crowd * (0.25 + 0.75 * a2 * a2) * m.crowd, 0.05);
      this._setF(I.kF1, 380 + 300 * sn(t * 1.3, 21), 0.1);
      this._setF(I.kF2, 1200 + 900 * sn(t * 1.1, 22), 0.1);
    }

    // 차량: 다리 밑에서는 상판을 타고 내려오는 럼블이 더해진다
    if (this._gate(L.traf, traffic > ub ? traffic : ub)) {
      const tr = traffic * (1 - 0.35 * night), swell = 0.75 + 0.5 * sn(t * 0.19, 23);
      this._set(I.trG, (0.16 * tr * swell + 0.11 * ub) * m.traffic, 0.3);
      this._setF(I.trF, 240 + 160 * traffic + 120 * ub, 0.4);
      this._set(I.trMG, 0.08 * tr * swell * (1 - 0.5 * ub) * m.traffic, 0.3);
    }

    // 열차
    if (this._gate(L.train, train)) {
      this._set(I.tnG, 0.22 * train * m.train, 0.25);
      this._set(I.tnRG, 0.24 * train * (0.85 + 0.3 * sn(t * 2.1, 24)) * m.train, 0.2);
      this._set(I.tnHG, 0.006 * train * m.train, 0.3);
    }
    if (train > 0.03) { // 레일 이음매 소리는 리듬이 생명이라 오디오 시계 기준으로 미리 예약한다
      if (this._clackT < now) this._clackT = now + 0.05;
      while (this._clackT < now + 0.3) { this._clack(this._clackT, train); this._clackT += CAR_TIME; }
    }

    // 다리 밑: 환경음 고역 감쇠 + 잔향
    this._set(I.damp, 19000 * Math.pow(0.24, ub), 0.25);
    if (this._gate(L.rev, ub)) this._set(I.rev, ub * m.reverb, 0.25);

    // 간헐적인 소리들
    if (day > 0.55 && ub < 0.5) {
      this._tBird -= dt * (0.4 + 0.6 * day);
      if (this._tBird <= 0) { this._bird(now + 0.03, day * open); this._tBird = 2.5 + 7.5 * Math.random(); }
    }
    if (traffic > 0.05) {
      this._tCar -= dt * (0.35 + traffic) * (1 - 0.55 * night);
      if (this._tCar <= 0) { this._car(now + 0.03, traffic); this._tCar = 1.6 + 3.6 * Math.random(); }
    }
    if (ub > 0.25) {
      this._tThump -= dt * (1 - 0.5 * night);
      if (this._tThump <= 0) { this._thump(now + 0.03, ub); this._tThump = 0.5 + 1.9 * Math.random(); }
    }
  }

  // ------------------------------------------------------------ 한 번 울리는 소리 (공용 도우미)
  // 0 → peak → 0 봉투를 예약하고 끝나는 시각을 돌려준다
  _env(param, t, peak, attack, decay) {
    const e = t + attack + decay;
    param.setValueAtTime(0, t);
    if (peak > 2e-5) {
      param.linearRampToValueAtTime(peak, t + attack);
      param.exponentialRampToValueAtTime(peak * 0.002 + 1e-6, e);
      param.setValueAtTime(0, e + 0.002);
    }
    return e + 0.002;
  }
  _noise(buf, t, dur) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.start(t, Math.random() * (buf.duration - 0.05)); s.stop(t + dur);
    return s;
  }
  // 필터 주파수는 k-rate 로 움직인다 (a-rate 면 계수를 샘플마다 다시 계산해 비싸다)
  _filter(type, f, q) {
    const b = this.ctx.createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q;
    if ('automationRate' in b.frequency) { try { b.frequency.automationRate = 'k-rate'; } catch (e) { /* 구형 브라우저 */ } }
    return b;
  }
  _gainNode(v) { const g = this.ctx.createGain(); g.gain.value = v; return g; }
  _osc(type, f) { const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = f; return o; }
  _play(buf, t, gain, pan, rate, dest, lowpass) {
    const s = this.ctx.createBufferSource(), g = this._gainNode(gain), p = this._panner(pan);
    s.buffer = buf; s.playbackRate.value = rate;
    if (lowpass) { const f = this._filter('lowpass', lowpass, 0.5); s.connect(f); f.connect(g); } else s.connect(g);
    g.connect(p); p.connect(dest);
    s.start(t); s.stop(t + buf.duration / rate + 0.05);
  }

  // ------------------------------------------------------------ 공개 효과음
  /** 내 자전거 벨 (따르릉 두 번) */
  bell() {
    if (!this._live()) return;
    const now = this.ctx.currentTime; if (now - this._lastBell < 0.3) return; this._lastBell = now;
    this._play(this._buf.bell, now + 0.01, 0.4 * this.mix.bell, (Math.random() - 0.5) * 0.1, 1, this.nearBus, 0);
  }

  /** 다른 자전거의 벨. pan -1(왼쪽)..1(오른쪽), dist 거리(m) */
  npcBell(pan, dist) {
    if (!this._live()) return;
    const now = this.ctx.currentTime; if (now - this._lastNpcBell < 0.2) return; this._lastNpcBell = now;
    const d = clamp(num(dist, 12), 1, 90), trill = Math.random() < 0.5;
    this._play(trill ? this._buf.bell : this._buf.ding, now + 0.01, 0.42 / (1 + d * 0.11) * this.mix.bell,
      clamp(num(pan, 0), -1, 1), (trill ? 1.04 : 0.9) + 0.2 * Math.random(), this.nearBus, 14000 / (1 + d * 0.03));
  }

  /** 다른 자전거가 스쳐 지나갈 때. side -1 왼쪽 / +1 오른쪽, relSpeed 상대 속도 (m/s) */
  pass(side, relSpeed) {
    if (!this._live()) return;
    const ctx = this.ctx, now = ctx.currentTime; if (now - this._lastPass < 0.12) return; this._lastPass = now;
    const sd = num(side, 1) < 0 ? -1 : 1, rs = clamp(Math.abs(num(relSpeed, 5)), 1, 25);
    const dur = clamp(2.6 / rs, 0.25, 1), t = now + 0.01, mid = t + dur * 0.45, end = t + dur;
    const peak = (0.13 + 0.014 * rs) * this.mix.tire;
    const src = this._noise(this._buf.white, t, dur + 0.1), bp = this._filter('bandpass', 500, 0.9), g = this._gainNode(0), p = this._panner(sd * 0.25);
    bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(1500 + 40 * rs, mid); bp.frequency.exponentialRampToValueAtTime(600, end);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, mid); g.gain.exponentialRampToValueAtTime(peak * 0.002 + 1e-6, end); g.gain.setValueAtTime(0, end + 0.002);
    if (p.pan) { p.pan.setValueAtTime(sd * 0.25, t); p.pan.linearRampToValueAtTime(sd * 0.95, end); }
    src.connect(bp); bp.connect(g); g.connect(p); p.connect(this.nearBus);
    if (Math.random() < 0.55) { // 지나가는 자전거의 프리허브 소리
      const hs = ctx.createBufferSource(), hb = this._filter('bandpass', 3000 + 1200 * Math.random(), 4), hg = this._gainNode(0);
      hs.buffer = this._buf.hub; hs.loop = true; hs.playbackRate.value = 0.5 + 0.5 * Math.random();
      hg.gain.setValueAtTime(0, t); hg.gain.linearRampToValueAtTime(0.16 * this.mix.hub, mid); hg.gain.exponentialRampToValueAtTime(1e-4, end); hg.gain.setValueAtTime(0, end + 0.002);
      hs.connect(hb); hb.connect(hg); hg.connect(p); hs.start(t); hs.stop(end + 0.05);
    }
  }

  /** 'checkpoint' | 'finish' | 'bump' | 'start' */
  event(name) {
    if (!this._live()) return;
    const now = this.ctx.currentTime, t = now + 0.02, m = this.mix;
    if (name === 'checkpoint') {
      this._chime(t, 783.99, 0.15 * m.ui, 0.9); this._chime(t + 0.16, 1046.5, 0.15 * m.ui, 1.1);
    } else if (name === 'finish') {
      const up = [523.25, 659.25, 783.99, 1046.5];
      for (let k = 0; k < 4; k++) this._chime(t + k * 0.11, up[k], 0.12 * m.ui, 0.4);
      const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      for (let k = 0; k < 5; k++) this._chime(t + 0.47 + k * 0.012, chord[k], 0.06 * m.ui, 1.7);
    } else if (name === 'bump') {
      if (now - this._lastBump < 0.15) return; this._lastBump = now;
      const o = this._osc('sine', 120), og = this._gainNode(0);
      o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.16);
      const e = this._env(og.gain, t, 0.35 * m.ui, 0.004, 0.22);
      o.connect(og); og.connect(this.nearBus); o.start(t); o.stop(e + 0.05);
      const n1 = this._noise(this._buf.white, t, 0.3), lp = this._filter('lowpass', 900, 0.6), g1 = this._gainNode(0);
      this._env(g1.gain, t, 0.16 * m.ui, 0.002, 0.07);
      n1.connect(lp); lp.connect(g1); g1.connect(this.nearBus);
      const bp = this._filter('bandpass', 2600, 3), g2 = this._gainNode(0); // 차체가 덜그럭거리는 소리
      this._env(g2.gain, t + 0.02, 0.08 * m.ui, 0.002, 0.12);
      n1.connect(bp); bp.connect(g2); g2.connect(this.nearBus);
    } else if (name === 'start') {
      const g = this._gainNode(0), end = t + 2.3;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06 * m.ui, t + 0.7); g.gain.exponentialRampToValueAtTime(1e-4, end); g.gain.setValueAtTime(0, end + 0.002);
      g.connect(this.uiBus);
      const fs = [261.63, 392, 659.25, 262.6];
      for (let k = 0; k < 4; k++) { const o = this._osc(k === 3 ? 'triangle' : 'sine', fs[k]); o.connect(g); o.start(t); o.stop(end + 0.05); }
      const ns = this._noise(this._buf.pink, t, 1.5), bp = this._filter('bandpass', 500, 0.8), ng = this._gainNode(0);
      bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(2600, t + 1.0);
      ng.gain.setValueAtTime(0, t); ng.gain.linearRampToValueAtTime(0.09 * m.ui, t + 0.75); ng.gain.exponentialRampToValueAtTime(1e-4, t + 1.35); ng.gain.setValueAtTime(0, t + 1.352);
      ns.connect(bp); bp.connect(ng); ng.connect(this.uiBus);
    }
  }

  // 맑은 차임 한 음: 기음 + 살짝 어긋난 배음
  _chime(t, f, peak, decay) {
    const g = this._gainNode(0); g.connect(this.uiBus);
    const end = this._env(g.gain, t, peak, 0.006, decay);
    for (let k = 0; k < 3; k++) {
      const o = this._osc('sine', f * (k === 0 ? 1 : k === 1 ? 2.004 : 3.01)), og = this._gainNode(k === 0 ? 1 : k === 1 ? 0.28 : 0.09);
      o.connect(og); og.connect(g); o.start(t); o.stop(end + 0.05);
    }
  }

  // ------------------------------------------------------------ 환경의 간헐음
  // 새: 참새의 짧은 지저귐 / 박새의 두 음 휘파람 / 까치의 거친 소리
  _bird(t, amt) {
    const pan = (Math.random() * 2 - 1) * 0.9, near = 0.35 + 0.65 * Math.random(), g0 = 0.08 * near * near * amt * this.mix.birds, r = Math.random();
    if (!(g0 > 2e-5)) return;
    const p = this._panner(pan), g = this._gainNode(0); g.connect(p); p.connect(this.ambBus);
    let tk = t;
    if (r < 0.5) {
      const o = this._osc('sine', 5000), base = 4300 + 1800 * Math.random(), n = 2 + (Math.random() * 4 | 0);
      for (let k = 0; k < n; k++) {
        const d = 0.05 + 0.04 * Math.random();
        o.frequency.setValueAtTime(base * (1.15 + 0.2 * Math.random()), tk);
        o.frequency.exponentialRampToValueAtTime(base * (0.62 + 0.15 * Math.random()), tk + d);
        tk = this._env(g.gain, tk, g0 * (0.6 + 0.4 * Math.random()), 0.006, d) + 0.03 + 0.07 * Math.random();
      }
      o.connect(g); o.start(t); o.stop(tk + 0.05);
    } else if (r < 0.78) {
      const o = this._osc('sine', 4000), hi = 3900 + 700 * Math.random(), lo = hi * 0.76, n = 2 + (Math.random() * 3 | 0);
      for (let k = 0; k < n; k++) {
        o.frequency.setValueAtTime(hi, tk); tk = this._env(g.gain, tk, g0 * 0.8, 0.012, 0.085) + 0.015;
        o.frequency.setValueAtTime(lo, tk); tk = this._env(g.gain, tk, g0 * 0.7, 0.012, 0.11) + 0.05;
      }
      o.connect(g); o.start(t); o.stop(tk + 0.05);
    } else {
      const n = 4 + (Math.random() * 5 | 0), o = this._osc('sawtooth', 190 + 40 * Math.random()), og = this._gainNode(0.5);
      const bp = this._filter('bandpass', 2100 + 500 * Math.random(), 2.2), ns = this._noise(this._buf.white, t, n * 0.13 + 0.2);
      for (let k = 0; k < n; k++) tk = this._env(g.gain, tk, g0 * 1.7 * (0.7 + 0.3 * Math.random()), 0.008, 0.055) + 0.04 + 0.02 * Math.random();
      o.connect(og); og.connect(bp); ns.connect(bp); bp.connect(g); o.start(t); o.stop(tk + 0.05);
    }
  }

  // 도로를 지나가는 차 한 대: 다가오며 밝아졌다가 멀어지며 낮아진다
  _car(t, traffic) {
    const dur = 3.2 + 2.2 * Math.random(), mid = t + dur * 0.45, end = t + dur, peak = (0.035 + 0.05 * Math.random()) * traffic * this.mix.traffic;
    const src = this._noise(this._buf.pink, t, dur + 0.1), bp = this._filter('bandpass', 520, 0.8), g = this._gainNode(0);
    const a = -0.15 - 0.3 * Math.random(), b = -0.85, fwd = Math.random() < 0.5, p = this._panner(fwd ? a : b);
    bp.frequency.setValueAtTime(520, t); bp.frequency.exponentialRampToValueAtTime(950 + 300 * Math.random(), mid); bp.frequency.exponentialRampToValueAtTime(380, end);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, mid); g.gain.exponentialRampToValueAtTime(peak * 0.002 + 1e-6, end); g.gain.setValueAtTime(0, end + 0.002);
    if (p.pan) { p.pan.setValueAtTime(fwd ? a : b, t); p.pan.linearRampToValueAtTime(fwd ? b : a, end); }
    src.connect(bp); bp.connect(g); g.connect(p); p.connect(this.ambBus);
  }

  // 다리 위 차가 신축이음을 넘는 소리 (앞바퀴·뒷바퀴 두 번)
  _thump(t, ub) {
    const o = this._osc('sine', 78), g = this._gainNode(0), p = this._panner((Math.random() - 0.5) * 0.9), k = ub * this.mix.traffic;
    const t2 = t + 0.1 + 0.07 * Math.random();
    o.frequency.setValueAtTime(78, t); o.frequency.exponentialRampToValueAtTime(46, t + 0.085);
    this._env(g.gain, t, 0.11 * k * (0.6 + 0.4 * Math.random()), 0.004, 0.085);
    o.frequency.setValueAtTime(74, t2); o.frequency.exponentialRampToValueAtTime(44, t2 + 0.11);
    const e = this._env(g.gain, t2, 0.095 * k * (0.6 + 0.4 * Math.random()), 0.004, 0.12);
    o.connect(g); g.connect(p); p.connect(this.ambBus); o.start(t); o.stop(e + 0.05);
    const ns = this._noise(this._buf.brown, t, t2 - t + 0.2), lp = this._filter('lowpass', 420, 0.6), ng = this._gainNode(0);
    this._env(ng.gain, t, 0.06 * k, 0.003, 0.05); this._env(ng.gain, t2, 0.05 * k, 0.003, 0.06);
    ns.connect(lp); lp.connect(ng); ng.connect(p);
  }

  // 열차 한 량 분량의 덜컹-덜컹 (대차 두 개 × 차축 두 개)
  _clack(t, train) {
    const k = train * this.mix.train, o = this._osc('sine', 100), og = this._gainNode(0);
    const ns = this._noise(this._buf.white, t, 0.6), bp = this._filter('bandpass', 950, 1.4), ng = this._gainNode(0);
    for (let j = 0; j < 4; j++) {
      const tj = t + (j === 0 ? 0 : j === 1 ? 0.117 : j === 2 ? 0.3 : 0.417), a = 0.7 + 0.3 * Math.random();
      o.frequency.setValueAtTime(100, tj); o.frequency.exponentialRampToValueAtTime(62, tj + 0.06);
      this._env(og.gain, tj, 0.17 * k * a, 0.003, 0.07);
      this._env(ng.gain, tj, 0.13 * k * a, 0.002, 0.05);
    }
    o.connect(og); og.connect(this.ambBus); o.start(t); o.stop(t + 0.6);
    ns.connect(bp); bp.connect(ng); ng.connect(this.ambBus);
  }

  /** 모든 소리를 멈추고 컨텍스트를 닫는다 */
  dispose() {
    this._disposed = true; this._ok = false;
    clearTimeout(this._susT);
    if (this._unlock && typeof removeEventListener === 'function') { removeEventListener('pointerdown', this._unlock); removeEventListener('keydown', this._unlock); }
    this._unlock = null;
    for (const s of this._src) { try { s.stop(); } catch (e) { /* 이미 멈춤 */ } try { s.disconnect(); } catch (e) { /* 무시 */ } }
    this._src.length = 0;
    try { if (this.master) this.master.disconnect(); } catch (e) { /* 무시 */ }
    const ctx = this.ctx; this.ctx = null;
    if (ctx && !this._ext && ctx.close) { try { const p = ctx.close(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* 무시 */ } }
  }
}
