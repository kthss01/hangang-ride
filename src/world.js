// 코스 정의: 자전거도로 곡선, 지형 높이, 다리 목록.
// 같은 식을 JS(배치·물리)와 GLSL(잔디·지형 셰이더)에서 함께 쓰므로 계수는 여기 한 곳에만 둔다.
//
// 좌표계: 라이더는 -Z(서쪽)로 달린다. +X가 강(북쪽), -X가 도심(남쪽). Y가 위.
// 가로 위치는 d = x - px(z) 로 잰다 (d > 0 이면 강 쪽).

export const WATER_Y = -3.4;
export const BED_Y = WATER_Y - 1.3;
export const BIKE_HALF = 2.0;          // 자전거도로 반폭
export const WALK_A = 2.9, WALK_B = 5.9; // 보행로 범위
export const CURB = 0.14;              // 경계석 폭
export const ROAD_Y = 5.5;             // 올림픽대로 높이
export const EMB_W = 11;               // 왼쪽 제방 사면 폭
export const BANK_W = 10;              // 강쪽 호안 사면 폭
export const Z_MAX = 720, Z_MIN = -4720;
export const Z_START = 0, Z_FINISH = -3450, Z_LOOP = -4060;
export const SECTION = 160;
export const N_SECTIONS = Math.ceil((Z_MAX - Z_MIN) / SECTION);
export const LAMP_GAP = 28, LAMP_D = -3.05, LAMP_H = 5.4, LAMP_ARM = 1.0;
export const FAR_BANK = 960;           // 경로에서 강 건너 호안까지 거리

const PX = [[26, 0.0023, 0.6], [10, 0.0061, 2.0], [4.5, 0.017, 4.0]];
const BK = { base: 30, w: [[12, 0.0019, 1.0], [5, 0.0057, 3.0]] };
const LF = { base: 46, w: [[20, 0.0015, 4.2], [8, 0.0049, 0.7]] };

const sum = (w, z) => { let s = 0; for (const [a, k, p] of w) s += a * Math.sin(z * k + p); return s; };
export const px = z => sum(PX, z);
export const pxd = z => { let s = 0; for (const [a, k, p] of PX) s += a * k * Math.cos(z * k + p); return s; };
export const bankD = z => BK.base + sum(BK.w, z);
export const leftD = z => LF.base + sum(LF.w, z);
export const pathYaw = z => Math.atan(pxd(z));

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export function sstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

export function groundH(x, z) {
  const d = x - px(z), bd = bankD(z), ld = leftD(z);
  const away = Math.max(-2.3 - d, d - 6.2, 0);
  const flat = sstep(0.3, 5.0, away);
  let h = (0.24 * Math.sin(x * 0.071 + z * 0.043) * Math.sin(z * 0.057 - x * 0.031)
    + 0.09 * Math.sin(x * 0.19 + 1.3) * Math.sin(z * 0.23 + 0.4)) * flat;
  h = lerp(h, BED_Y, sstep(bd, bd + BANK_W, d));
  h = lerp(h, ROAD_Y, 1 - sstep(-ld - EMB_W, -ld, d));
  return h;
}

export function groundN(x, z, out) {
  const e = 0.3;
  const hx = groundH(x + e, z) - groundH(x - e, z), hz = groundH(x, z + e) - groundH(x, z - e);
  const nx = -hx, ny = 2 * e, nz = -hz, l = Math.hypot(nx, ny, nz);
  out[0] = nx / l; out[1] = ny / l; out[2] = nz / l;
  return out;
}

// 호 길이 s(z): z=0 에서 0, 서쪽(-Z)으로 갈수록 증가
const S_N = Z_MAX - Z_MIN + 1;
const sTab = new Float32Array(S_N);
for (let i = 1; i < S_N; i++) sTab[i] = sTab[i - 1] + Math.hypot(1, pxd(Z_MAX - i + 0.5));
{ const s0 = sTab[Z_MAX]; for (let i = 0; i < S_N; i++) sTab[i] -= s0; }
export function sOf(z) {
  const f = clamp(Z_MAX - z, 0, S_N - 1.001), i = f | 0;
  return sTab[i] + (sTab[i + 1] - sTab[i]) * (f - i);
}

// 다리: decks 는 그림자(하늘 가림) 계산에도 쓰인다. top = 상판 윗면 높이.
export const BRIDGES = [
  { id: 'banpo', name: '반포대교', z: 600, type: 'girder', decks: [{ dz: 0, hw: 13, top: 18.5, depth: 2.6 }] },
  { id: 'dongjak', name: '동작대교', z: -640, type: 'langer', decks: [{ dz: 0, hw: 15, top: 17.0, depth: 2.8 }] },
  { id: 'hangang', name: '한강대교', z: -1560, type: 'arch', decks: [{ dz: -11.5, hw: 9.5, top: 12.8, depth: 1.9 }, { dz: 11.5, hw: 9.5, top: 12.8, depth: 1.9 }] },
  { id: 'rail', name: '한강철교', z: -2330, type: 'truss', decks: [
    { dz: -28, hw: 3.6, top: 12.4, depth: 1.5 }, { dz: -10, hw: 3.6, top: 12.4, depth: 1.5 },
    { dz: 9, hw: 5.4, top: 12.4, depth: 1.5 }, { dz: 28, hw: 5.4, top: 12.4, depth: 1.5 }] },
  { id: 'wonhyo', name: '원효대교', z: -2900, type: 'vpier', decks: [{ dz: 0, hw: 10, top: 16.5, depth: 2.4 }] },
  { id: 'mapo', name: '마포대교', z: -4300, type: 'girder', decks: [{ dz: 0, hw: 12.5, top: 16.5, depth: 2.6 }] },
];
export const OCCLUDERS = BRIDGES.flatMap(b => b.decks.map(d => ({ z: b.z + d.dz, hw: d.hw, bottom: d.top - d.depth })));

export const CHECKPOINTS = [
  { name: '동작대교', z: -640 }, { name: '한강대교', z: -1560 }, { name: '한강철교', z: -2330 },
  { name: '원효대교', z: -2900 }, { name: '여의도한강공원', z: Z_FINISH, finish: true },
];

// 보행자 횡단 구간 (유색 포장 + 횡단보도)
export const CROSSINGS = [300, -150, -430, -980, -1290, -1880, -2110, -2640, -3160, -3390, -3720, -4010];

// 다리 밑인지 (식재·가로등 배치에서 제외할 때 사용)
export function bridgeNear(z, margin = 0) {
  for (const o of OCCLUDERS) if (Math.abs(z - o.z) < o.hw + margin) return true;
  return false;
}
// 하늘 가림 정도 0..1 (셰이더 hgSkyVis 와 같은 식)
export function skyOcclusion(y, z) {
  let o = 0;
  for (const b of OCCLUDERS) {
    const H = b.bottom - y; if (H <= 0) continue;
    const dz = Math.max(Math.abs(z - b.z) - b.hw, 0);
    o = Math.max(o, 1 - clamp(dz / (H * 1.15 + 0.6), 0, 1));
  }
  return o * o * (3 - 2 * o);
}

// 결정적 난수
export function rng(seed) {
  let a = (seed * 2654435761) >>> 0;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// ---------- GLSL 미러 ----------
const f = n => { const s = Number(n).toString(); return /[.e]/.test(s) ? s : s + '.0'; };
const gsum = w => w.map(([a, k, p]) => `${f(a)}*sin(z*${f(k)}+${f(p)})`).join('+');

export const GLSL_PX = `float wPx(float z){ return ${gsum(PX)}; }\n`;

// uBridges[NBR] (z, 반폭, 상판 밑면 높이, 0) 유니폼과 NBR 정의가 먼저 선언되어 있어야 한다.
export const GLSL_WORLD = `
float wBank(float z){ return ${f(BK.base)}+${gsum(BK.w)}; }
float wLeft(float z){ return ${f(LF.base)}+${gsum(LF.w)}; }
float wGround(vec2 p){
  float z = p.y; float d = p.x - wPx(z); float bd = wBank(z), ld = wLeft(z);
  float away = max(max(-2.3 - d, d - 6.2), 0.0);
  float flat_ = smoothstep(0.3, 5.0, away);
  float h = (0.24*sin(p.x*0.071+z*0.043)*sin(z*0.057-p.x*0.031) + 0.09*sin(p.x*0.19+1.3)*sin(z*0.23+0.4)) * flat_;
  h = mix(h, ${f(BED_Y)}, smoothstep(bd, bd + ${f(BANK_W)}, d));
  h = mix(h, ${f(ROAD_Y)}, 1.0 - smoothstep(-ld - ${f(EMB_W)}, -ld, d));
  return h;
}
float wUnder(float z){
  float m = 0.0;
  for (int i = 0; i < NBR; i++){ vec4 b = uBridges[i]; m = max(m, 1.0 - smoothstep(b.y + 1.5, b.y + 6.0, abs(z - b.x))); }
  return m;
}
float wGrass(vec2 p){
  float z = p.y; float d = p.x - wPx(z); float bd = wBank(z), ld = wLeft(z);
  float m = smoothstep(${f(BIKE_HALF + CURB)}, ${f(BIKE_HALF + CURB + 0.22)}, abs(d));
  m *= 1.0 - smoothstep(${f(WALK_A - CURB - 0.22)}, ${f(WALK_A - CURB)}, d) * (1.0 - smoothstep(${f(WALK_B + CURB)}, ${f(WALK_B + CURB + 0.22)}, d));
  m *= 1.0 - smoothstep(bd + 0.2, bd + 1.6, d);
  m *= smoothstep(-ld - ${f(EMB_W - 0.3)}, -ld - ${f(EMB_W - 1.3)}, d);
  m *= 1.0 - wUnder(z);
  return m;
}
`;
