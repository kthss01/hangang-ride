// 입력: 키보드, 터치 버튼, 드래그(둘러보기), 게임패드.
// 조향 값은 +1 이 오른쪽(강 쪽)이다.
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

const KEY_ACTION = { Space: 'bell', KeyC: 'cam', KeyT: 'tod', KeyM: 'mute', KeyQ: 'quality', KeyR: 'reset', KeyP: 'pause', Escape: 'pause', KeyF: 'fps', KeyH: 'hud' };

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.btn = { l: false, r: false, b: false, s: false };
    this.touchMode = false;          // 터치 기기: 페달은 자동, 버튼으로 조향·제동
    this.steer = 0; this.pedal = 0; this.brake = 0; this.sprint = false;
    this.look = { yaw: 0, pitch: 0 };
    this._drag = null; this._lookIdle = 9; this._handlers = {}; this._pad = { bell: false, cam: false };
    this.enabled = false;

    addEventListener('keydown', e => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(Arrow|Space)/.test(e.code) && this.enabled) e.preventDefault();
      this.keys.add(e.code);
      const a = KEY_ACTION[e.code];
      if (a) this.emit(a);
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this._drag = null; for (const k in this.btn) this.btn[k] = false; });

    // 드래그로 둘러보기 (마우스·터치 공통)
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') this.setTouchMode(true);
      if (this._drag) return;
      this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* 일부 환경에서는 캡처가 거부된다 */ }
    });
    canvas.addEventListener('pointermove', e => {
      const d = this._drag; if (!d || d.id !== e.pointerId) return;
      const k = 0.0046;
      this.look.yaw = clamp(this.look.yaw - (e.clientX - d.x) * k, -2.5, 2.5);
      this.look.pitch = clamp(this.look.pitch - (e.clientY - d.y) * k, -0.75, 0.65);
      d.x = e.clientX; d.y = e.clientY; this._lookIdle = 0;
    });
    const end = e => { if (this._drag && this._drag.id === e.pointerId) this._drag = null; };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  }

  on(name, fn) { (this._handlers[name] ||= []).push(fn); return this; }
  emit(name) { for (const f of this._handlers[name] || []) f(); }

  setTouchMode(on) {
    if (this.touchMode === on) return;
    this.touchMode = on; document.body.classList.toggle('touch', on);
  }

  /** 화면 버튼을 누르고 있는 동안 this.btn[key] 가 참이 된다 */
  bindHold(el, key) {
    const set = v => e => { e.preventDefault(); this.btn[key] = v; if (v && e.pointerType === 'touch') this.setTouchMode(true); };
    el.addEventListener('pointerdown', set(true));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(t, set(false));
    el.addEventListener('contextmenu', e => e.preventDefault());
  }

  update(dt) {
    const K = this.keys, B = this.btn, has = (...c) => c.some(k => K.has(k));
    let steer = (has('KeyD', 'ArrowRight') || B.r ? 1 : 0) - (has('KeyA', 'ArrowLeft') || B.l ? 1 : 0);
    let pedal = has('KeyW', 'ArrowUp') ? 1 : 0, brake = has('KeyS', 'ArrowDown') || B.b ? 1 : 0;
    let sprint = has('ShiftLeft', 'ShiftRight') || B.s;
    if (this.touchMode && !brake) pedal = 1;
    if (sprint) pedal = 1;

    // 게임패드 (있으면)
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const ax = p.axes[0] || 0, b = i => (p.buttons[i] ? p.buttons[i].value : 0);
      if (Math.abs(ax) > 0.12) steer = clamp(steer + ax, -1, 1);
      pedal = Math.max(pedal, b(7), b(0) > 0.5 ? 1 : 0); brake = Math.max(brake, b(6));
      if (b(5) > 0.5 || b(1) > 0.5) { sprint = true; pedal = 1; }
      const rx = p.axes[2] || 0, ry = p.axes[3] || 0;
      if (Math.abs(rx) > 0.15 || Math.abs(ry) > 0.15) { this.look.yaw = clamp(-rx * 2.2, -2.5, 2.5); this.look.pitch = clamp(-ry * 0.6, -0.75, 0.65); this._lookIdle = 0.9; }
      const bell = b(2) > 0.5, cam = b(3) > 0.5;
      if (bell && !this._pad.bell) this.emit('bell');
      if (cam && !this._pad.cam) this.emit('cam');
      this._pad.bell = bell; this._pad.cam = cam;
      break;
    }

    // 키보드 조향은 서서히 꺾이고 빨리 풀린다
    const rate = steer === 0 ? 5.5 : (Math.sign(steer) !== Math.sign(this.steer) && this.steer !== 0 ? 7 : 3.2);
    this.steer += clamp(steer - this.steer, -rate * dt, rate * dt);
    this.pedal = pedal; this.brake = brake; this.sprint = !!sprint;

    // 둘러보기는 손을 떼면 잠시 뒤 정면으로 돌아온다
    if (!this._drag) {
      this._lookIdle += dt;
      if (this._lookIdle > 1.1) { const k = Math.exp(-dt * 3.2); this.look.yaw *= k; this.look.pitch *= k; }
    }
  }
}
