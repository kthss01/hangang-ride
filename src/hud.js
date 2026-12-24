// 화면 표시: 속도·체력·거리·시간, 다음 구간, 시작·완주 화면, 버튼.
import { CHECKPOINTS, Z_FINISH, sOf } from './world.js';

const $ = id => document.getElementById(id);
const mmss = t => { t = Math.max(0, t); const m = Math.floor(t / 60), s = Math.floor(t % 60); return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0'); };

export const TOD = [
  { key: 'day', label: '낮', hour: 15.0 },
  { key: 'golden', label: '골든아워', hour: 18.9 },
  { key: 'sunset', label: '노을', hour: 19.62 },
  { key: 'night', label: '밤', hour: 21.5 },
];
export const todLabel = h => (h < 17.9 ? '낮' : h < 19.35 ? '골든아워' : h < 19.95 ? '노을' : h < 20.5 ? '해 질 녘' : '밤');
export const QUALITY_KEYS = [['auto', '자동'], ['low', '낮음'], ['mid', '보통'], ['high', '높음']];

export class Hud {
  constructor(game) {
    this.g = game;
    this.el = { hud: $('hud'), speed: $('hSpeed'), sta: $('hSta'), dist: $('hDist'), time: $('hTime'), next: $('hNext'), nextD: $('hNextD'), prog: $('hProg'), bar: $('bar'), clock: $('hClock'), tod: $('hTod'), toast: $('toast'), fps: $('fps'), start: $('start'), finish: $('finish'), keys: $('keys'), nextBox: $('next'), speedBox: $('speed') };
    this._t = 0; this._toastT = 0; this._last = {};
    this.total = sOf(Z_FINISH);

    // 진행 막대의 구간 눈금
    for (const c of CHECKPOINTS) if (!c.finish) { const s = document.createElement('s'); s.style.left = (sOf(c.z) / this.total * 100).toFixed(2) + '%'; this.el.bar.appendChild(s); }

    // 시작 화면의 선택지
    this.todChips = this.chips($('oTod'), TOD.map(t => [t.key, t.label]), k => game.setTod(k, true));
    this.qChips = this.chips($('oQ'), QUALITY_KEYS, k => game.setQuality(k));

    const click = (id, fn) => $(id).addEventListener('click', e => { e.currentTarget.blur(); fn(); });
    click('bStart', () => game.start());
    click('bTour', () => game.tour());
    click('bAgain', () => game.start());
    click('bFree', () => game.freeRide());
    click('bCam', () => game.nextCamera());
    click('bTod', () => game.nextTod());
    click('bSnd', () => game.toggleSound());
    click('bQ', () => game.nextQuality());
    for (const [id, key] of [['tL', 'l'], ['tR', 'r'], ['tB', 'b'], ['tS', 's']]) game.input.bindHold($(id), key);
    if (matchMedia('(pointer: coarse)').matches) game.input.setTouchMode(true);
  }

  chips(host, items, onPick) {
    const map = {};
    for (const [key, label] of items) {
      const b = document.createElement('button');
      b.className = 'chip'; b.type = 'button'; b.textContent = label; b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => onPick(key));
      host.appendChild(b); map[key] = b;
    }
    return map;
  }
  mark(map, key) { for (const k in map) map[k].setAttribute('aria-pressed', k === key ? 'true' : 'false'); }

  set(id, text) { if (this._last[id] !== text) { this._last[id] = text; this.el[id].textContent = text; } }

  /** 상태에 맞춰 겹침 화면과 HUD 를 보이거나 숨긴다 */
  show(state) {
    const e = this.el, ride = state === 'ride' || state === 'free', tour = state === 'tour';
    e.start.hidden = state !== 'menu'; e.finish.hidden = state !== 'finish';
    e.hud.classList.toggle('on', ride || tour || state === 'finish');
    for (const k of ['speedBox', 'nextBox', 'keys']) e[k].style.display = ride ? '' : 'none';
    $('touch').style.visibility = ride ? '' : 'hidden';
    $('bCam').style.display = ride ? '' : 'none';
  }

  toast(msg, sec = 2.6) { const t = this.el.toast; t.textContent = msg; t.classList.add('on'); this._toastT = sec; }

  finish(st, P, best = 0) {
    $('fTime').textContent = mmss(st.time);
    $('fAvg').textContent = (st.time > 0 ? this.total / st.time * 3.6 : 0).toFixed(1);
    $('fMax').textContent = (P.vMax * 3.6).toFixed(1);
    $('fPass').textContent = st.passes; $('fHit').textContent = st.hits;
    const km = (this.total / 1000).toFixed(2);
    $('fSub').textContent = best && st.time < best ? `새 최고 기록입니다 · 이전 ${mmss(best)}` : best ? `반포에서 여의도까지 ${km} km · 최고 기록 ${mmss(best)}` : `반포에서 여의도까지 ${km} km`;
  }

  update(dt, P, st, hour, fps) {
    if (this._toastT > 0) { this._toastT -= dt; if (this._toastT <= 0) this.el.toast.classList.remove('on'); }
    this._t += dt; if (this._t < 0.1) return; this._t = 0;
    this.set('speed', String(Math.round(P.v * 3.6)));
    const sta = this.el.sta, k = P.stamina.toFixed(2);
    if (this._last.sta !== k) { this._last.sta = k; sta.style.transform = `scaleX(${k})`; sta.style.background = P.stamina < 0.2 ? '#e2553f' : P.sprinting ? '#f0b323' : ''; }
    this.set('dist', (P.dist / 1000).toFixed(2));
    this.set('time', mmss(st.time));
    const s = sOf(P.z), cp = CHECKPOINTS[Math.min(st.cp, CHECKPOINTS.length - 1)];
    if (st.cp < CHECKPOINTS.length) {
      const left = Math.max(0, sOf(cp.z) - s);
      this.set('next', cp.name); this.set('nextD', left >= 1000 ? (left / 1000).toFixed(2) + ' km' : Math.round(left / 10) * 10 + ' m');
    } else { this.set('next', '자유 주행'); this.set('nextD', ''); }
    const pr = (Math.min(1, Math.max(0, s / this.total)) * 100).toFixed(1) + '%';
    if (this._last.prog !== pr) { this._last.prog = pr; this.el.prog.style.width = pr; }
    const h = ((hour % 24) + 24) % 24, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    this.set('clock', String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0')); this.set('tod', todLabel(h));
    if (this.el.fps.style.display === 'block') this.set('fps', fps);
  }
}
