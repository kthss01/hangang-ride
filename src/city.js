// 도시 원경: 강 양쪽의 스카이라인, 랜드마크(63빌딩·남산타워 등), 산, 올림픽대로와 차량, 강 건너 호안.
// 건물은 단위 상자 인스턴스 + 절차적 외벽 셰이더(층·칸 격자, 유리 반사, 밤의 불 켜진 창)로 그린다.
import * as THREE from '../vendor/three.module.min.js';
import { patch } from './materials.js';
import { GeoBatch, V3 } from './geo.js';
import { LightField, LAMP, TRAFFIC, BLINK } from './lights.js';
import {
  px, bankD, leftD, groundH, groundN, rng, lerp, bridgeNear,
  ROAD_Y, EMB_W, BANK_W, FAR_BANK, WATER_Y, Z_MAX, Z_MIN,
} from './world.js';

export const ROAD_W = 32;                           // 올림픽대로 폭
const ZA = Z_MAX + 3500, ZB = Z_MIN - 5000;         // 원경을 까는 z 범위
const GY = ROAD_Y - 0.5;                            // 남쪽 시가지 지반 높이
const NY = 6;                                       // 북쪽 시가지 지반 높이
export const southX = z => px(z) - leftD(z) - EMB_W;                   // 올림픽대로의 강쪽 가장자리
export const farX = z => FAR_BANK + 40 * Math.sin(z * 0.0011 + 1.3) + 18 * Math.sin(z * 0.0037 + 0.4); // 강 건너 물가

// ---------------------------------------------------------------- 외벽 셰이더
const FACADE_F = `
{
  vec3 wall = vColor.rgb, an = abs( vLN );
  float style = vB.x, seed = vB.y, hM = vL.y * vS.y;
  float nzA = hgVn( vWPos.xz * 0.35 + vWPos.y * 0.21 ), nzB = hgVn( vec2( vWPos.x + vWPos.z, vWPos.y ) * 2.1 );
  float sxf = step( an.z, an.x );
  float faceW = mix( vS.x, vS.z, sxf ), otherW = mix( vS.z, vS.x, sxf ), u = mix( vL.x, vL.z, sxf ) + 0.5;
  float sgn = mix( sign( vLN.z ), sign( vLN.x ), sxf ), faceId = 1.0 + sxf * 2.0 + step( 0.0, sgn );
  float nF = max( 1.0, floor( vS.y / vB.z + 0.5 ) ), nB = max( 1.0, floor( faceW / vB.w + 0.5 ) );
  vec2 cell = vec2( u * nB, vL.y * nF ), id = floor( cell ), f = fract( cell );
  vec2 w = clamp( fwidth( cell ) * 0.8, vec2( 0.004 ), vec2( 0.5 ) );
  float um = u * faceW, wm = fwidth( um );
  float farK = smoothstep( 0.3, 0.9, max( w.x, w.y ) );
  vec2 hid = id + vec2( seed * 61.0 + faceId * 17.0, seed * 23.0 );
  float h1 = fh1( hid ), h2 = fh1( hid * 1.31 + 7.7 ), h3 = fh1( hid * 0.73 + 3.1 );
  vec3 col;
  if ( an.y > 0.5 ) {
    vec2 e = ( 0.5 - abs( vL.xz ) ) * vS.xz;
    float par = 1.0 - smoothstep( 0.35, 0.6, min( e.x, e.y ) );
    col = mix( vec3( 0.13, 0.135, 0.14 ) * ( 0.8 + 0.4 * nzA ), wall * 0.85, par );
  } else {
    float win = 0.0, frame = 0.0, lit = 0.0, litAvg = 0.0;
    vec3 glass = vec3( 0.045, 0.06, 0.075 ); float gRough = 0.14, gMetal = 0.35;
    vec3 base = wall * ( 0.86 + 0.28 * nzA ) * ( 0.94 + 0.12 * nzB );
    if ( style < 0.5 ) {
      // 아파트: 긴 면은 층마다 넓은 창, 짧은 면은 가운데 작은 창과 세로 띠
      vec3 acc = mix( vec3( 0.17, 0.15, 0.135 ), vec3( 0.13, 0.17, 0.21 ), step( 0.5, fract( seed * 7.13 ) ) );
      if ( faceW >= otherW ) {
        float fr = step( 0.0, sgn ), x0 = mix( 0.17, 0.045, fr ), y0 = mix( 0.40, 0.27, fr );
        win = fbox( f.x, x0, 1.0 - x0, w.x ) * fbox( f.y, y0, 0.87, w.y );
        float inner = fbox( f.x, x0 + 0.025, 1.0 - x0 - 0.025, w.x ) * fbox( f.y, y0 + 0.035, 0.835, w.y ) * smoothstep( 0.008, 0.012 + w.x * 2.0, abs( f.x - 0.5 ) );
        frame = 1.0 - inner;
        base = mix( base, base * 0.72, 1.0 - smoothstep( 0.0, 0.06 + w.y, f.y ) );
        float bayAcc = step( 0.74, fh1( vec2( id.x + faceId * 3.0, seed * 31.0 ) ) );
        base = mix( base, acc * ( 0.9 + 0.3 * nzA ), bayAcc * 0.85 );
      } else {
        float cu = abs( u - 0.5 ) * faceW;
        win = ( 1.0 - smoothstep( 0.5, 0.56 + wm, cu ) ) * fbox( f.y, 0.40, 0.80, w.y );
        base = mix( base, acc, ( 1.0 - smoothstep( 1.1, 1.2 + wm, abs( cu - faceW * 0.5 + 2.4 ) ) ) * 0.9 );
      }
      base = mix( base, acc * 1.1, step( nF - 2.5, id.y ) * 0.8 );
      base = mix( base, vec3( 0.22, 0.21, 0.20 ), ( 1.0 - step( 2.0, id.y ) ) * 0.7 );
      float curt = step( 0.70, h2 );
      glass = mix( glass, vec3( 0.42, 0.40, 0.36 ), curt * 0.8 ); gRough = mix( gRough, 0.6, curt );
      litAvg = 0.40; lit = step( h1, litAvg );
    } else if ( style < 1.5 || style > 2.5 ) {
      // 유리 커튼월 (3 = 금빛 반사 유리)
      float gold = step( 2.5, style );
      win = 1.0;
      float mv = 1.0 - smoothstep( 0.03, 0.04 + wm / 1.5, abs( fract( um / 1.5 ) - 0.5 ) );
      float sp = 1.0 - smoothstep( 0.20, 0.22 + w.y, f.y );
      frame = max( mv * ( 1.0 - gold * 0.6 ), ( 1.0 - smoothstep( 0.0, 0.03 + w.y, f.y ) ) * 0.8 );
      glass = wall * mix( 1.0, 0.72, sp ) * ( 0.85 + 0.3 * h2 * ( 1.0 - farK ) );
      gRough = mix( mix( 0.10, 0.17, gold ), 0.30, sp ); gMetal = mix( 0.86, 1.0, gold );
      litAvg = mix( 0.24, 0.10, gold ); lit = step( h1, litAvg ) * ( 1.0 - sp );
    } else if ( style < 2.5 ) {
      // 석재·콘크리트 외벽의 격자 창
      win = fbox( f.x, 0.16, 0.84, w.x ) * fbox( f.y, 0.26, 0.80, w.y );
      frame = 1.0 - fbox( f.x, 0.19, 0.81, w.x ) * fbox( f.y, 0.30, 0.77, w.y );
      litAvg = 0.26; lit = step( h1, litAvg );
    }
    lit = mix( lit, litAvg, farK );
    frame *= win;
    col = mix( base, mix( glass, vec3( 0.05 ), frame ), win );
    hgRough = mix( 0.9, mix( gRough, 0.5, frame ), win ); hgMetal = mix( 0.0, mix( gMetal, 0.3, frame ), win );
    float g = win * ( 1.0 - frame );
    hgSeedN = ( vec3( h1, h2, h3 ) - 0.5 ) * ( g * ( 1.0 - farK ) );
    vec3 lc = mix( vec3( 1.0, 0.70, 0.40 ), vec3( 0.80, 0.90, 1.0 ), step( 0.72, h3 ) );
    hgEmit = lc * ( g * lit * ( 0.35 + 0.9 * h2 ) * ( 0.75 + 0.25 * f.y ) * uNight * 1.7 );
    col *= mix( 0.62, 1.0, smoothstep( 0.0, 24.0, hM ) );
  }
  diffuseColor.rgb = col;
}`;

function facadeMaterial() {
  return patch(new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 }), {
    key: 'facade', lamps: false,
    vpars: 'attribute vec4 aB; varying vec3 vL; varying vec3 vS; varying vec4 vB; varying vec3 vLN;\n',
    vrep: [['#include <begin_vertex>', `#include <begin_vertex>
vL = position; vLN = normal; vB = aB;
vS = vec3( length( instanceMatrix[0].xyz ), length( instanceMatrix[1].xyz ), length( instanceMatrix[2].xyz ) );`]],
    fpars: `varying vec3 vL; varying vec3 vS; varying vec4 vB; varying vec3 vLN;
float hgRough = 0.9, hgMetal = 0.0; vec3 hgEmit = vec3( 0.0 ); vec3 hgSeedN = vec3( 0.0 );
float fh1( vec2 p ){ return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float fbox( float f, float lo, float hi, float w ){ return smoothstep( lo - w, lo + w, f ) * ( 1.0 - smoothstep( hi - w, hi + w, f ) ); }
`,
    frep: [
      ['#include <color_fragment>', FACADE_F],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = hgRough;'],
      ['#include <metalnessmap_fragment>', 'float metalnessFactor = hgMetal;'],
      ['#include <normal_fragment_maps>', 'normal = normalize( normal + hgSeedN * 0.035 );'],
      ['#include <emissivemap_fragment>', 'totalEmissiveRadiance = hgEmit;'],
    ],
  });
}

// 정점색 재질 (지면·방음벽·산책로 등 단순 원경)
function vcolMaterial() {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 }), {
    key: 'vcol', lamps: false,
    frep: [['#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.78 + 0.44 * hgVn( vWPos.xz * 0.07 + vWPos.y * 0.3 );']],
  });
}

// 정점색이 1.5 를 넘는 면은 등(燈)으로 보고 발광시키는 재질 (차량 전조등·후미등, 가로등 머리)
export function lampMaterial(key, expr, day = 'vec3( 0.5 )') {
  return patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.25 }), {
    key, lamps: false,
    vpars: 'varying vec4 vLamp;\n',
    vrep: [['#include <color_vertex>', '#include <color_vertex>\nvLamp = vec4( color.rgb, step( 1.5, max( color.r, max( color.g, color.b ) ) ) );']],
    fpars: 'varying vec4 vLamp;\n',
    frep: [
      ['#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb = mix( diffuseColor.rgb, ${day}, vLamp.a );`],
      ['#include <emissivemap_fragment>', `totalEmissiveRadiance += vLamp.rgb * vLamp.a * ( ${expr} );`],
    ],
  });
}

// 숲으로 덮인 산 (가파른 곳은 바위)
function hillMaterial(rock) {
  return patch(new THREE.MeshStandardMaterial({ roughness: 0.96, metalness: 0 }), {
    key: 'hill', lamps: false, uniforms: { uRock: { value: rock } }, fpars: 'uniform float uRock;\n',
    frep: [['#include <color_fragment>', `
{ vec2 P = vWPos.xz; float n1 = hgVn( P * 0.011 ), n2 = hgVn( P * 0.047 + 9.0 ), n3 = hgVn( P * 0.19 + 3.0 );
  float steep = 1.0 - abs( normalize( cross( dFdx( vWPos ), dFdy( vWPos ) ) ).y );
  vec3 forest = mix( vec3( 0.016, 0.034, 0.011 ), vec3( 0.048, 0.082, 0.021 ), n1 * 0.55 + n2 * 0.45 ) * ( 0.72 + 0.56 * n3 );
  vec3 rockC = vec3( 0.34, 0.31, 0.27 ) * ( 0.7 + 0.5 * n2 );
  float rk = uRock * smoothstep( 0.36, 0.60, steep + ( n2 - 0.5 ) * 0.35 + vWPos.y * 0.0004 );
  diffuseColor.rgb = mix( forest, rockC, rk ); }`]],
  });
}

// ---------------------------------------------------------------- 산
function makeNoise(seed) {
  const r = rng(seed), N = 64, g = new Float32Array(N * N);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const at = (x, y) => g[(((y % N) + N) % N) * N + (((x % N) + N) % N)];
  const n = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    return lerp(lerp(at(xi, yi), at(xi + 1, yi), fx), lerp(at(xi, yi + 1), at(xi + 1, yi + 1), fx), fy);
  };
  return (x, y, oct = 4) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += a * n(x * f, y * f); a *= 0.5; f *= 2.03; } return s; };
}
const noise = makeNoise(77);

// [x, z, 반경x, 반경z, 높이, 뾰족함]
const HILLS = {
  namsan: { base: NY, rock: 0.0, nf: 0.0016, res: 46, d: [[FAR_BANK + 2950, -350, 840, 1500, 258, 1.2], [FAR_BANK + 2780, -1560, 560, 840, 150, 1.3], [FAR_BANK + 3120, 960, 620, 900, 172, 1.3]] },
  inner: { base: NY, rock: 0.45, nf: 0.0011, res: 90, d: [[6900, -1150, 950, 1150, 342, 1.0], [6300, -2700, 900, 1100, 338, 0.95], [5900, -4000, 800, 900, 296, 1.1], [7300, 600, 900, 1200, 250, 1.1], [6100, -5600, 900, 1100, 210, 1.2]] },
  bukhan: { base: NY, rock: 0.9, nf: 0.0008, res: 170, d: [[10600, -1400, 2300, 2700, 836, 0.85], [11300, -3600, 1900, 2300, 740, 0.85], [10200, 800, 1900, 2100, 610, 0.95], [9700, -5600, 1800, 2100, 520, 1.0], [10000, 2900, 1700, 1900, 470, 1.0], [9900, -7800, 1900, 2200, 430, 1.0]] },
  seodal: { base: GY, rock: 0.0, nf: 0.004, res: 24, d: [[-580, -1090, 350, 450, 150, 1.25], [-640, -720, 250, 300, 105, 1.3], [-330, -1900, 150, 230, 42, 1.3]] },
  gwanak: { base: GY, rock: 0.6, nf: 0.0009, res: 190, d: [[-8300, -1900, 2500, 3300, 632, 0.9], [-7700, 1700, 1900, 2300, 470, 1.0], [-4400, 700, 1300, 1700, 293, 1.1], [-7900, -5600, 2000, 2500, 380, 1.0]] },
  endW: { base: 2, rock: 0.2, nf: 0.0012, res: 150, d: [[300, ZB - 1900, 2600, 900, 210, 1.1], [2600, ZB - 2300, 2200, 1000, 260, 1.0], [-2300, ZB - 2100, 2300, 900, 230, 1.1]] },
  endE: { base: 2, rock: 0.2, nf: 0.0012, res: 150, d: [[600, ZA + 1700, 2600, 900, 230, 1.1], [3000, ZA + 2100, 2200, 1000, 300, 1.0], [-2100, ZA + 1900, 2300, 900, 200, 1.1]] },
};
function hillH(x, z, H) {
  let s = 0;
  for (const d of H.d) {
    const q = 1 - ((x - d[0]) / d[2]) ** 2 - ((z - d[1]) / d[3]) ** 2;
    if (q > 0) s += (d[4] * Math.pow(q, d[5])) ** 3;
  }
  return s <= 0 ? 0 : Math.cbrt(s) * (0.70 + 0.60 * noise(x * H.nf, z * H.nf));
}
function hillMesh(H, mat) {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const d of H.d) { x0 = Math.min(x0, d[0] - d[2]); x1 = Math.max(x1, d[0] + d[2]); z0 = Math.min(z0, d[1] - d[3]); z1 = Math.max(z1, d[1] + d[3]); }
  const nx = Math.max(4, Math.ceil((x1 - x0) / H.res)), nz = Math.max(4, Math.ceil((z1 - z0) / H.res));
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3), hs = new Float32Array((nx + 1) * (nz + 1)), idx = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + (x1 - x0) * i / nx, z = z0 + (z1 - z0) * j / nz, h = hillH(x, z, H), o = j * (nx + 1) + i;
    hs[o] = h; pos[o * 3] = x; pos[o * 3 + 1] = H.base - 0.6 + h; pos[o * 3 + 2] = z;
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    if (hs[a] + hs[b] + hs[c] + hs[d] <= 0) continue;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat); m.matrixAutoUpdate = false;
  return m;
}

// ---------------------------------------------------------------- 건물 배치
const APT_NEW = [[0.60, 0.59, 0.56], [0.52, 0.53, 0.54], [0.66, 0.63, 0.57], [0.47, 0.49, 0.52], [0.58, 0.55, 0.50]];
const APT_OLD = [[0.50, 0.45, 0.36], [0.55, 0.50, 0.42], [0.46, 0.44, 0.40], [0.52, 0.48, 0.44]];
const GLASS = [[0.10, 0.16, 0.22], [0.07, 0.13, 0.13], [0.14, 0.15, 0.17], [0.09, 0.12, 0.18], [0.16, 0.19, 0.21]];
const STONE = [[0.42, 0.40, 0.37], [0.35, 0.34, 0.33], [0.48, 0.44, 0.38], [0.30, 0.27, 0.25]];
const GOLD = [0.62, 0.42, 0.15];

function layout() {
  const r = rng(4242), S = [], N = [], beacons = [];
  const pick = a => a[(r() * a.length) | 0];
  const mk = (L, x, y, z, w, h, d, rot, style, col, fh = 2.9, bw = 3.6) => { const b = { x, y, z, w, h, d, rot, style, col, seed: r(), fh, bw }; L.push(b); return b; };
  // 옥상 구조물 (기계실·물탱크)
  const roof = (L, b, k = 0.5) => {
    if (r() > k) return b;
    const n = 1 + (r() < 0.4 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const ox = (r() - 0.5) * b.w * 0.5, oz = (r() - 0.5) * b.d * 0.3, c = Math.cos(b.rot), s = Math.sin(b.rot);
      mk(L, b.x + ox * c + oz * s, b.y + b.h, b.z - ox * s + oz * c, 5 + r() * 7, 3 + r() * 4, 5 + r() * 5, b.rot, 4, b.col.map(v => v * 0.82));
    }
    return b;
  };
  const beacon = b => beacons.push([b.x, b.y + b.h + 2, b.z]);
  const R = Math.PI / 2;

  // ===== 남쪽 (올림픽대로 뒤) =====
  // 반포: 고층 신축 아파트
  for (let row = 0; row < 3; row++) {
    let z = 1900 - row * 37;
    while (z > -545) {
      const tower = r() < 0.4, w = tower ? 27 + r() * 7 : 42 + r() * 24, dp = tower ? 24 + r() * 6 : 13 + r() * 4, fl = 22 + ((r() * 15) | 0) + row * 3;
      z -= w / 2;
      if (!bridgeNear(z, 40 + w / 2)) roof(S, mk(S, southX(z) - ROAD_W - 34 - row * 88 - r() * 16 - dp / 2, GY, z, w, fl * 2.9, dp, R + (r() - 0.5) * 0.25, 0, pick(APT_NEW), 2.9, 3.4 + r() * 0.8));
      z -= w / 2 + 14 + r() * 26;
    }
  }
  // 흑석: 언덕 비탈의 아파트
  for (let row = 0; row < 3; row++) {
    let z = -1185 - row * 19;
    while (z > -1500) {
      const w = 36 + r() * 22, dp = 13 + r() * 4, fl = 14 + ((r() * 11) | 0);
      z -= w / 2;
      const x = southX(z) - ROAD_W - 40 - row * 92 - r() * 20;
      mk(S, x, GY + hillH(x, z, HILLS.seodal) * 0.9, z, w, fl * 2.9, dp, R + (r() - 0.5) * 0.5, 0, pick(r() < 0.5 ? APT_NEW : APT_OLD));
      z -= w / 2 + 16 + r() * 30;
    }
  }
  // 노량진: 저층 상가·사무실 + 뒤쪽 아파트
  for (let row = 0; row < 3; row++) {
    let z = -1510 - row * 13;
    while (z > -2290) {
      const w = 22 + r() * 26, dp = 16 + r() * 10, apt = row > 0 && r() < 0.45, fl = apt ? 18 + ((r() * 11) | 0) : 4 + ((r() * 9) | 0);
      z -= w / 2;
      const x = southX(z) - ROAD_W - 30 - row * 70 - r() * 18, y = GY + hillH(x, z, HILLS.seodal) * 0.9;
      if (!bridgeNear(z, 30 + w / 2)) roof(S, apt ? mk(S, x, y, z, w + 14, fl * 2.9, 14, R + (r() - 0.5) * 0.3, 0, pick(APT_OLD)) : mk(S, x, y, z, w, fl * 3.6, dp, R + (r() - 0.5) * 0.2, r() < 0.3 ? 1 : 2, pick(r() < 0.3 ? GLASS : STONE), 3.6, 3.2), 0.7);
      z -= w / 2 + 6 + r() * 18;
    }
  }
  // 여의도 동쪽: 63빌딩 주변
  for (let row = 0; row < 2; row++) {
    let z = -2400 - row * 17;
    while (z > -2960) {
      const w = 40 + r() * 30, fl = 12 + ((r() * 5) | 0);
      z -= w / 2;
      if (!bridgeNear(z, 34 + w / 2) && Math.abs(z + 2760) > 70 + w / 2) roof(S, mk(S, southX(z) - ROAD_W - 42 - row * 80 - r() * 12, GY, z, w, fl * 2.8, 13, R + (r() - 0.5) * 0.2, 0, pick(APT_OLD), 2.8, 3.3));
      z -= w / 2 + 14 + r() * 22;
    }
  }
  const b63 = { x: southX(-2760) - ROAD_W - 92, y: GY, z: -2760, w: 58, h: 249, d: 40, rot: R, style: 3, col: GOLD, seed: 0.37, fh: 3.95, bw: 3.0 };
  beacon(b63);
  // 여의도: 강변 구축 아파트 + 뒤쪽 금융가
  for (let row = 0; row < 2; row++) {
    let z = -2990 - row * 23;
    while (z > -5600) {
      const w = 58 + r() * 34, fl = 12 + ((r() * 4) | 0);
      z -= w / 2;
      if (!bridgeNear(z, 34 + w / 2)) roof(S, mk(S, southX(z) - ROAD_W - 40 - row * 76 - r() * 10, GY, z, w, fl * 2.8, 12.5, R + (r() - 0.5) * 0.12, 0, pick(APT_OLD), 2.8, 3.3), 0.35);
      z -= w / 2 + 12 + r() * 20;
    }
  }
  for (let k = 0; k < 44; k++) {
    const z = -3050 - r() * 2300, x = southX(z) - 250 - r() * 760, h = 70 + r() * r() * 150, w = 28 + r() * 22;
    roof(S, mk(S, x, GY, z, w, h, w * (0.7 + r() * 0.4), r() * 0.4 - 0.2 + R, r() < 0.72 ? 1 : 2, pick(r() < 0.72 ? GLASS : STONE), 3.9, 3.0), 0.6);
  }
  const lm = (L, x, z, w, h, d, col, style = 1, base = GY) => { const b = mk(L, x, base, z, w, h, d, R + 0.1, style, col, 4.0, 3.0); beacon(b); return b; };
  const sx = z => southX(z);
  lm(S, sx(-3520) - 560, -3520, 46, 284, 46, [0.09, 0.14, 0.20]); lm(S, sx(-3610) - 590, -3610, 40, 208, 40, [0.09, 0.14, 0.20]); lm(S, sx(-3450) - 640, -3450, 38, 176, 38, [0.10, 0.15, 0.20]);
  const p1 = lm(S, sx(-3770) - 650, -3770, 52, 333, 52, [0.13, 0.15, 0.17]), p2 = lm(S, sx(-3860) - 700, -3860, 48, 256, 48, [0.13, 0.15, 0.17]);
  for (const p of [p1, p2]) for (const [ax, az] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) mk(S, p.x + ax * p.w * 0.5, GY, p.z + az * p.d * 0.5, 2.6, p.h + 6, 2.6, 0.1, 4, [0.50, 0.05, 0.035]); // 붉은 모서리 기둥
  lm(S, sx(-3990) - 430, -3990, 44, 245, 40, [0.08, 0.12, 0.15]);
  lm(S, sx(-4215) - 215, -4215, 34, 134, 34, [0.40, 0.38, 0.35], 2); lm(S, sx(-4270) - 215, -4270, 34, 134, 34, [0.40, 0.38, 0.35], 2);
  // 남쪽 뒤편 채움
  for (let k = 0; k < 260; k++) {
    const z = 2600 - r() * 9400, x = southX(z) - 330 - r() * 1900;
    if (hillH(x, z, HILLS.seodal) > 4 || hillH(x, z, HILLS.gwanak) > 4) continue;
    const apt = r() < 0.5, w = 26 + r() * 34;
    mk(S, x, GY, z, w, apt ? (15 + r() * 18) * 2.9 : 14 + r() * 40, apt ? 14 : w * 0.8, R + (r() - 0.5) * 0.6, apt ? 0 : 2, pick(apt ? APT_NEW : STONE));
  }

  // ===== 북쪽 (강 건너) =====
  const zone = z => z > -250 ? [11, 17, 0.25] : z > -1520 ? [20, 36, 0.85] : z > -2420 ? [10, 22, 0.4] : z > -3050 ? [14, 26, 0.5] : [18, 38, 0.8];
  for (let row = 0; row < 3; row++) {
    let z = 3300 - row * 29;
    while (z > ZB + 1700) {
      const [f0, f1, pNew] = zone(z), isNew = r() < pNew, tower = isNew && r() < 0.35;
      const w = tower ? 27 + r() * 8 : 44 + r() * 34, dp = tower ? 25 + r() * 5 : 13 + r() * 3, fl = f0 + ((r() * (f1 - f0)) | 0) + row * 2;
      z -= w / 2;
      const skip = bridgeNear(z, 36 + w / 2) || (z < -760 && z > -1010 && row === 0) || r() < 0.08;
      if (!skip) roof(N, mk(N, farX(z) + 178 + row * 96 + r() * 22 + dp / 2, NY, z, w, fl * 2.9, dp, -R + (r() - 0.5) * 0.3, 0, pick(isNew ? APT_NEW : APT_OLD), 2.9, 3.3 + r() * 0.9), 0.45);
      z -= w / 2 + 12 + r() * 30;
    }
  }
  // 이촌 초고층 3동
  for (const z of [-800, -885, -970]) lm(N, farX(z) + 196, z, 30, 201 - Math.abs(z + 885) * 0.5, 29, [0.11, 0.15, 0.19], 1, NY);
  // 용산 고층군
  for (let k = 0; k < 13; k++) { const z = -1420 - r() * 760, w = 30 + r() * 16; const b = roof(N, mk(N, farX(z) + 640 + r() * 900, NY, z, w, 110 + r() * 125, w * (0.75 + r() * 0.3), r() * 0.6, 1, pick(GLASS), 3.9, 3.0)); if (b.h > 170) beacon(b); }
  // 마포·공덕 고층군
  for (let k = 0; k < 24; k++) { const z = -3350 - r() * 1700, w = 28 + r() * 16, apt = r() < 0.4; const b = roof(N, mk(N, farX(z) + 250 + r() * 700, NY, z, w, 95 + r() * 85, w * (0.75 + r() * 0.3), -R + r() * 0.5, apt ? 0 : 1, pick(apt ? APT_NEW : GLASS), apt ? 2.9 : 3.9, apt ? 3.5 : 3.0)); if (b.h > 165) beacon(b); }
  // 북쪽 뒤편 채움
  for (let k = 0; k < 900; k++) {
    const z = 3300 - r() * (3300 - ZB - 1700), x = farX(z) + 430 + r() * r() * 3000;
    if (hillH(x, z, HILLS.namsan) > 3 || hillH(x, z, HILLS.inner) > 3) continue;
    const apt = r() < 0.35, w = 24 + r() * 36;
    mk(N, x, NY, z, w, apt ? (14 + r() * 14) * 2.9 : 12 + r() * r() * 70, apt ? 13 : w * (0.6 + r() * 0.5), r() * 3.14, apt ? 0 : (r() < 0.25 ? 1 : 2), pick(apt ? (r() < 0.5 ? APT_NEW : APT_OLD) : (r() < 0.25 ? GLASS : STONE)));
  }
  return { S, N, b63, beacons };
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();

function facadeMesh(list, mat, baseGeo) {
  const g = baseGeo.clone(), n = list.length, im = new THREE.InstancedMesh(g, mat, n), ab = new Float32Array(n * 4);
  list.forEach((b, k) => {
    _q.setFromEuler(_e.set(0, b.rot, 0));
    im.setMatrixAt(k, _m.compose(_p.set(b.x, b.y, b.z), _q, _s.set(b.w, b.h, b.d)));
    im.setColorAt(k, _c.setRGB(b.col[0], b.col[1], b.col[2]));
    ab[k * 4] = b.style; ab[k * 4 + 1] = b.seed; ab[k * 4 + 2] = b.fh; ab[k * 4 + 3] = b.bw;
  });
  g.setAttribute('aB', new THREE.InstancedBufferAttribute(ab, 4));
  im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
  im.matrixAutoUpdate = false; im.castShadow = false; im.receiveShadow = false;
  im.computeBoundingSphere();
  return im;
}

// 63빌딩: 위로 갈수록 오목하게 좁아지는 판상형 (정규화된 상자 좌표)
function geo63() {
  const b = new GeoBatch(), n = 16, hz = t => 0.5 * (0.56 + 0.44 * Math.pow(1 - t, 2.3));
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n, a = hz(t0), c = hz(t1), sl = (a - c) / (t1 - t0);
    b.quad([-0.5, t0, a], [0.5, t0, a], [0.5, t1, c], [-0.5, t1, c], [0, sl * 0.16, 1]);
    b.quad([0.5, t0, -a], [-0.5, t0, -a], [-0.5, t1, -c], [0.5, t1, -c], [0, sl * 0.16, -1]);
    b.quad([0.5, t0, a], [0.5, t0, -a], [0.5, t1, -c], [0.5, t1, c], [1, 0, 0]);
    b.quad([-0.5, t0, -a], [-0.5, t0, a], [-0.5, t1, c], [-0.5, t1, -c], [-1, 0, 0]);
  }
  const c = hz(1);
  b.quad([-0.5, 1, c], [0.5, 1, c], [0.5, 1, -c], [-0.5, 1, -c], [0, 1, 0]);
  const g = b.build(); g.deleteAttribute('color'); g.deleteAttribute('uv');
  return g;
}

function nTowerGeo(x, y, z) {
  const b = new GeoBatch(), conc = [0.50, 0.50, 0.48], dark = [0.05, 0.06, 0.07], white = [0.72, 0.72, 0.72], red = [0.55, 0.06, 0.04];
  const P = h => V3(x, y + h, z);
  b.tube(P(-4), P(15), 21, 18, 18, conc, true);
  b.tube(P(15), P(118), 6.2, 4.7, 14, conc);
  b.tube(P(118), P(122), 9, 14.5, 18, conc, true);
  b.tube(P(122), P(127), 14.5, 15.5, 18, dark, true);
  b.tube(P(127), P(131), 15.5, 14.5, 18, conc, true);
  b.tube(P(131), P(135), 14.5, 12.5, 18, dark, true);
  b.tube(P(135), P(140), 12.5, 7, 18, conc, true);
  for (let k = 0; k < 6; k++) b.tube(P(140 + k * 16), P(156 + k * 16), 2.6 - k * 0.36, 2.24 - k * 0.36, 8, k % 2 ? white : red, true);
  return b.build();
}

// ---------------------------------------------------------------- 차량
export const hash = (a, b) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

export function carGeo(type) {
  const b = new GeoBatch(), body = [1, 1, 1], glass = [0.035, 0.045, 0.055], dark = [0.02, 0.02, 0.022], hl = [3.4, 3.2, 2.6], tl = [3.2, 0.12, 0.08];
  const D = { sedan: [4.6, 1.84, 1.44], suv: [4.75, 1.94, 1.74], van: [5.2, 1.96, 2.02], bus: [11.2, 2.5, 3.25], truck: [8.2, 2.45, 3.3] }[type], [L, W, H] = D;
  const wheel = (z, r, t = 0.24) => { for (const s of [-1, 1]) b.tube(V3(s * (W / 2 - t), r, z), V3(s * W / 2, r, z), r, r, 10, dark, true); };
  // 위가 좁은 사각뿔대
  const prism = (z0, z1, y0, y1, w0, w1, zin0, zin1, side, top) => {
    const A = [[-w0 / 2, y0, z0], [w0 / 2, y0, z0], [w0 / 2, y0, z1], [-w0 / 2, y0, z1]], T = [[-w1 / 2, y1, z0 + zin0], [w1 / 2, y1, z0 + zin0], [w1 / 2, y1, z1 - zin1], [-w1 / 2, y1, z1 - zin1]];
    b.quad(A[0], A[1], T[1], T[0], [0, 0.4, -1], side); b.quad(A[2], A[3], T[3], T[2], [0, 0.4, 1], side);
    b.quad(A[1], A[2], T[2], T[1], [1, 0.2, 0], side); b.quad(A[3], A[0], T[0], T[3], [-1, 0.2, 0], side);
    b.quad(T[0], T[1], T[2], T[3], [0, 1, 0], top);
  };
  if (type === 'bus') {
    b.box(W, H - 0.35, L, 0, 0.35 + (H - 0.35) / 2, 0, body);
    for (const s of [-1, 1]) b.box(0.04, 0.95, L - 1.2, s * (W / 2 + 0.01), 2.25, 0.1, glass);
    b.box(W - 0.2, 1.25, 0.04, 0, 2.1, -L / 2 - 0.01, glass);
    wheel(-L / 2 + 2.3, 0.5, 0.3); wheel(L / 2 - 2.9, 0.5, 0.3);
  } else if (type === 'truck') {
    b.box(W - 0.1, 2.2, 2.2, 0, 0.5 + 1.1, -L / 2 + 1.1, body);
    b.box(W - 0.3, 0.8, 0.04, 0, 2.0, -L / 2 - 0.01, glass);
    b.box(W, 2.65, L - 2.5, 0, 0.75 + 1.325, 1.2, [0.82, 0.82, 0.80]);
    wheel(-L / 2 + 1.3, 0.5, 0.3); wheel(L / 2 - 1.7, 0.5, 0.3); wheel(L / 2 - 2.9, 0.5, 0.3);
  } else {
    const hb = type === 'sedan' ? 0.62 : 0.78, y0 = 0.26;
    prism(-L / 2, L / 2, y0, y0 + hb, W, W * 0.96, 0.05, 0.05, body, body);
    const c0 = type === 'sedan' ? -L * 0.13 : -L * 0.2, c1 = type === 'sedan' ? L * 0.32 : L * 0.47;
    prism(c0, c1, y0 + hb, H, W * 0.94, W * 0.80, type === 'van' ? 0.35 : 0.62, type === 'sedan' ? 0.7 : 0.22, glass, body);
    wheel(-L / 2 + 0.95, 0.33); wheel(L / 2 - 0.95, 0.33);
  }
  const ly = type === 'bus' || type === 'truck' ? 0.85 : 0.66;
  for (const s of [-1, 1]) {
    b.box(0.34, 0.16, 0.06, s * (W / 2 - 0.3), ly, -L / 2 - 0.02, hl);
    b.box(0.34, 0.16, 0.06, s * (W / 2 - 0.3), ly + 0.12, L / 2 + 0.02, tl);
  }
  return b.build();
}
export const CAR_COL = [[0.80, 0.80, 0.80], [0.80, 0.80, 0.80], [0.42, 0.43, 0.45], [0.42, 0.43, 0.45], [0.03, 0.03, 0.035], [0.03, 0.03, 0.035], [0.10, 0.11, 0.13], [0.05, 0.09, 0.22], [0.30, 0.02, 0.02], [0.62, 0.30, 0.04]];
export const BUS_COL = [[0.03, 0.11, 0.36], [0.05, 0.30, 0.10], [0.45, 0.04, 0.03], [0.60, 0.60, 0.58]];
const LANES = [[-3.25, -20], [-6.75, -22.5], [-10.25, -25], [-13.75, -27], [-18.25, 27], [-21.75, 25], [-25.25, 22.5], [-28.75, 20]]; // [도로 가장자리에서의 거리, 속도(-: 서쪽으로)]

class Traffic {
  constructor(group) {
    this.mat = lampMaterial('car', 'mix( 0.35, 9.0, uNight )');
    this.types = ['sedan', 'suv', 'van', 'bus', 'truck'].map(t => {
      const im = new THREE.InstancedMesh(carGeo(t), this.mat, 110);
      im.frustumCulled = false; im.count = 0; im.castShadow = false; im.receiveShadow = false; im.matrixAutoUpdate = false;
      im.setColorAt(0, _c.setRGB(1, 1, 1));
      group.add(im);
      return im;
    });
  }

  update(time, camZ) {
    const R = 640, S = 44, n = [0, 0, 0, 0, 0];
    for (let li = 0; li < LANES.length; li++) {
      const [ld, v] = LANES[li], shift = v * time;
      const k0 = Math.floor((camZ - R - shift) / S) - 1, k1 = Math.ceil((camZ + R - shift) / S);
      for (let k = k0; k <= k1; k++) {
        const h = hash(k, li * 7 + 1);
        if (h < 0.24) continue;
        const z = k * S + hash(k, li * 7 + 2) * S * 0.55 + shift;
        if (Math.abs(z - camZ) > R) continue;
        const slow = li === 0 || li === 7, t = hash(k, li * 7 + 3), ti = slow ? (t < 0.2 ? 3 : t < 0.42 ? 4 : t < 0.6 ? 2 : t < 0.8 ? 1 : 0) : (t < 0.05 ? 3 : t < 0.14 ? 2 : t < 0.45 ? 1 : 0);
        const im = this.types[ti], i = n[ti];
        if (i >= 110) continue;
        const x0 = southX(z), yaw = Math.atan2(x0 - southX(z - 1), 1) + (v > 0 ? Math.PI : 0);
        _q.setFromEuler(_e.set(0, yaw, 0));
        im.setMatrixAt(i, _m.compose(_p.set(x0 + ld, ROAD_Y, z), _q, _s.set(1, 1, 1)));
        const c = ti === 3 ? BUS_COL[(hash(k, li + 40) * BUS_COL.length) | 0] : CAR_COL[(hash(k, li + 50) * CAR_COL.length) | 0];
        im.setColorAt(i, _c.setRGB(c[0], c[1], c[2]));
        n[ti] = i + 1;
      }
    }
    this.types.forEach((im, i) => { im.count = n[i]; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; });
  }
}

// ---------------------------------------------------------------- 도시 전체
export class City {
  constructor({ veg, terrainMat }) {
    const group = this.group = new THREE.Group();
    const vcol = vcolMaterial();
    const reflect = o => { o.layers.enable(1); return o; };

    // --- 산
    this.hills = {};
    for (const k in HILLS) {
      const m = hillMesh(HILLS[k], hillMaterial(HILLS[k].rock));
      if (k !== 'seodal' && k !== 'gwanak') reflect(m);
      group.add(m); this.hills[k] = m;
    }

    // --- 건물
    const L = layout(), fmat = facadeMaterial();
    const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0); box.deleteAttribute('uv');
    const bands = [[1e9, -700], [-700, -2000], [-2000, -3300], [-3300, -1e9]];
    for (const [a, b] of bands) {
      const s = L.S.filter(o => o.z <= a && o.z > b), n = L.N.filter(o => o.z <= a && o.z > b);
      if (s.length) group.add(facadeMesh(s, fmat, box));
      if (n.length) group.add(reflect(facadeMesh(n, fmat, box)));
    }
    group.add(facadeMesh([L.b63], fmat, geo63()));
    this.counts = { south: L.S.length, north: L.N.length };

    // --- 남산타워
    const tx = FAR_BANK + 2950, tz = -350, ty = NY + hillH(tx, tz, HILLS.namsan);
    this.towerMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, emissive: new THREE.Color(0.10, 0.24, 0.60), emissiveIntensity: 0 }), { key: 'tower', lamps: false });
    const tower = reflect(new THREE.Mesh(nTowerGeo(tx, ty, tz), this.towerMat)); tower.matrixAutoUpdate = false;
    group.add(tower);
    L.beacons.push([tx, ty + 238, tz]);

    // --- 남쪽: 올림픽대로 노면, 방호벽, 방음벽, 시가지 지반
    const sb = new GeoBatch(), road = [0.045, 0.045, 0.05], gnd = [0.085, 0.085, 0.08], conc = [0.36, 0.36, 0.35], wallLo = [0.25, 0.26, 0.26], wallHi = [0.20, 0.29, 0.34];
    for (let z = ZA; z > ZB; z -= 40) {
      const x0 = southX(z), x1 = southX(z - 40), za = z, zb = z - 40;
      sb.quad([x0, ROAD_Y, za], [x1, ROAD_Y, zb], [x1 - ROAD_W, ROAD_Y, zb], [x0 - ROAD_W, ROAD_Y, za], [0, 1, 0], road);
      sb.quad([x0 - ROAD_W, GY, za], [x1 - ROAD_W, GY, zb], [x1 - 9000, GY, zb], [x0 - 9000, GY, za], [0, 1, 0], gnd);
    }
    for (let z = Z_MAX + 600; z > Z_MIN - 600; z -= 16) {
      const x0 = southX(z), x1 = southX(z - 16), za = z, zb = z - 16;
      sb.quad([x0 + 0.3, ROAD_Y - 0.3, za], [x1 + 0.3, ROAD_Y - 0.3, zb], [x1 + 0.3, ROAD_Y + 1.05, zb], [x0 + 0.3, ROAD_Y + 1.05, za], [1, 0, 0], conc);
      sb.quad([x0 + 0.3, ROAD_Y + 1.05, za], [x1 + 0.3, ROAD_Y + 1.05, zb], [x1, ROAD_Y + 1.05, zb], [x0, ROAD_Y + 1.05, za], [0, 1, 0], conc);
      sb.quad([x0 - ROAD_W - 1, GY, za], [x1 - ROAD_W - 1, GY, zb], [x1 - ROAD_W - 1, ROAD_Y + 2.4, zb], [x0 - ROAD_W - 1, ROAD_Y + 2.4, za], [1, 0, 0], wallLo);
      sb.quad([x0 - ROAD_W - 1, ROAD_Y + 2.4, za], [x1 - ROAD_W - 1, ROAD_Y + 2.4, zb], [x1 - ROAD_W - 1.6, ROAD_Y + 7.2, zb], [x0 - ROAD_W - 1.6, ROAD_Y + 7.2, za], [1, 0.12, 0], wallHi);
    }
    const south = new THREE.Mesh(sb.build(), vcol); south.matrixAutoUpdate = false; group.add(south);

    // --- 북쪽: 호안, 둔치 공원, 강변북로, 시가지 지반
    const nb = new GeoBatch(), rip = [0.17, 0.165, 0.16], grass = [0.045, 0.08, 0.028], ngnd = [0.08, 0.08, 0.075];
    const prof = [[0, WATER_Y + 0.03, rip], [9, 2.6, rip], [13, 3.0, grass], [96, 3.3, grass], [108, 8.4, conc], [142, 8.4, road], [152, NY, ngnd], [9000, NY, ngnd]];
    for (let z = ZA; z > ZB; z -= 60) {
      const x0 = farX(z), x1 = farX(z - 60);
      for (let k = 0; k < prof.length - 1; k++) {
        const [d0, y0, c0] = prof[k], [d1, y1] = prof[k + 1], sl = (y1 - y0) / (d1 - d0);
        nb.quad([x0 + d0, y0, z], [x0 + d1, y1, z], [x1 + d1, y1, z - 60], [x1 + d0, y0, z - 60], [-sl, 1, 0], c0);
      }
    }
    // 강변북로 방호벽 (물 쪽에서 보이는 띠)
    for (let z = ZA; z > ZB; z -= 60) {
      const x0 = farX(z) + 108, x1 = farX(z - 60) + 108;
      nb.quad([x0, 8.4, z], [x1, 8.4, z - 60], [x1, 9.6, z - 60], [x0, 9.6, z], [-1, 0, 0], conc);
    }
    // 섬: 노들섬, 밤섬
    const islands = [{ x: 410, z: -1560, rx: 75, rz: 330, h: 5.5 }, { x: 560, z: -4960, rx: 90, rz: 300, h: 3.2 }];
    for (const I of islands) {
      const n = 28, rings = [[1, WATER_Y + 0.03, rip], [0.93, WATER_Y + 1.5, rip], [0.86, I.h - 0.6, grass], [0.5, I.h, grass], [0, I.h + 0.3, grass]];
      for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) {
        const a0 = i / n * 6.2832, a1 = (i + 1) / n * 6.2832, [r0, y0, c0] = rings[k], [r1, y1] = rings[k + 1];
        const P = (a, rr, y) => [I.x + Math.cos(a) * I.rx * rr, y, I.z + Math.sin(a) * I.rz * rr];
        nb.quad(P(a0, r0, y0), P(a1, r0, y0), P(a1, r1, y1), P(a0, r1, y1), [Math.cos(a0) * 0.5, 1, Math.sin(a0) * 0.5], c0);
      }
    }
    const north = reflect(new THREE.Mesh(nb.build(), vcol)); north.matrixAutoUpdate = false; group.add(north);

    // --- 원경 나무 (강 건너 둔치, 섬)
    const r = rng(909), trees = [];
    for (let z = ZA - 200; z > ZB + 200; z -= 9 + r() * 16) {
      const k = r();
      trees.push({ sp: k < 0.5 ? 'zelkova' : k < 0.7 ? 'poplar' : k < 0.88 ? 'willow' : 'cherry', x: farX(z) + 16 + r() * 76, y: 3.0, z, s: 0.95 + r() * 0.5, tint: r() });
    }
    for (const I of islands) for (let k = 0; k < 150; k++) {
      const a = r() * 6.2832, q = Math.sqrt(r()) * 0.84;
      trees.push({ sp: r() < 0.6 ? 'willow' : 'zelkova', x: I.x + Math.cos(a) * I.rx * q, y: I.h - 0.3, z: I.z + Math.sin(a) * I.rz * q, s: 0.8 + r() * 0.5, tint: r() });
    }
    const far = reflect(veg.makeImpostors(trees)); far.frustumCulled = false; group.add(far);

    // --- 코스 밖으로 이어지는 이쪽 강변 (성긴 지형)
    for (const [za, zb] of [[ZA, Z_MAX], [Z_MIN, ZB]]) group.add(outerGround(za, zb, terrainMat));

    // --- 올림픽대로 가로등
    const lg = new GeoBatch(), steel = [0.22, 0.23, 0.24], head = [2.6, 2.1, 1.3];
    lg.tube(V3(0, 0, 0), V3(0, 11.5, 0), 0.16, 0.10, 6, steel);
    for (const s of [-1, 1]) { lg.tube(V3(0, 11.3, 0), V3(s * 2.6, 12.0, 0), 0.07, 0.06, 5, steel); lg.box(0.9, 0.14, 0.34, s * 2.9, 11.98, 0, head); }
    const poles = [];
    for (let z = Z_MAX + 580; z > Z_MIN - 580; z -= 42) poles.push(z);
    const pim = new THREE.InstancedMesh(lg.build(), lampMaterial('slamp', 'uLampOn * 6.0'), poles.length);
    poles.forEach((z, k) => { _q.setFromEuler(_e.set(0, Math.atan2(southX(z) - southX(z - 1), 1), 0)); pim.setMatrixAt(k, _m.compose(_p.set(southX(z) - ROAD_W / 2, ROAD_Y, z), _q, _s.set(1, 1, 1))); });
    pim.matrixAutoUpdate = false; pim.castShadow = false; pim.receiveShadow = false; pim.computeBoundingSphere();
    group.add(pim);

    // --- 광점: 가로등, 항공장애등, 강 건너 도로의 차량 흐름
    const lf = this.lights = new LightField(), warm = [1, 0.70, 0.40], cool = [0.85, 0.92, 1.0];
    for (const z of poles) for (const s of [-1, 1]) lf.add(southX(z) - ROAD_W / 2 + s * 2.9, ROAD_Y + 11.9, z, warm, 13, 0.7, LAMP);
    for (let z = ZA - 300; z > ZB + 300; z -= 38) lf.add(farX(z) + 125, 19.5, z, warm, 16, 0.8, LAMP);
    for (let z = ZA - 300; z > ZB + 300; z -= 52) lf.add(farX(z) + 30 + (hash(z | 0, 3) * 40), 7.5, z, cool, 7, 0.5, LAMP);
    for (const b of L.beacons) lf.add(b[0], b[1], b[2], [1, 0.06, 0.04], 42, 1.6, BLINK);
    const segN = 10, span = (ZA - ZB - 600) / segN, phases = [];
    for (let p = 0; p < span - 10; p += 22 + r() * 50) phases.push(p);
    for (let s = 0; s < segN; s++) {
      const za = ZA - 300 - s * span, zb = za - span;
      for (const [off, sgn, col] of [[117, -1, [1.0, 0.95, 0.80]], [122, -1, [1.0, 0.95, 0.80]], [129, 1, [1.0, 0.10, 0.06]], [134, 1, [1.0, 0.10, 0.06]]]) {
        const a = sgn < 0 ? [farX(za) + off, 9.2, za] : [farX(zb) + off, 9.2, zb], e = sgn < 0 ? [farX(zb) + off, 9.2, zb] : [farX(za) + off, 9.2, za];
        const dx = e[0] - a[0], dz = e[2] - a[2], len = Math.hypot(dx, dz), v = 19 + (off % 7);
        for (const p of phases) lf.addMover(a[0], a[1], a[2], [dx / len, 0, dz / len], v, len, (p * (0.6 + 0.07 * (off % 5))) % len, col, sgn < 0 ? 15 : 7, 0.4, false, TRAFFIC);
      }
    }
    group.add(lf.build());

    this.traffic = new Traffic(group);
    this.tris = 0;
    group.traverse(o => { if (o.isMesh && o.geometry.index) this.tris += o.geometry.index.count / 3 * (o.isInstancedMesh ? o.count : 1); });
  }

  update(time, camera, night) {
    this.traffic.update(time, camera.position.z);
    this.towerMat.emissiveIntensity = night * 1.3;
  }

  setViewport(h, fov) { this.lights.setViewport(h, fov); }
}

// 코스 범위 밖의 이쪽 강변: 같은 높이 함수·같은 재질을 성긴 격자로 깐다
function outerGround(za, zb, mat) {
  const step = 40, rows = Math.round((za - zb) / step) + 1, nc = 12, pos = new Float32Array(rows * nc * 3), nor = new Float32Array(rows * nc * 3), idx = [], n = [0, 0, 0];
  for (let r = 0; r < rows; r++) {
    const z = za - r * step, bd = bankD(z), ld = leftD(z);
    const cols = [-ld - EMB_W, -ld - EMB_W * 0.5, -ld, -ld * 0.6, -ld * 0.25, -2.3, 6.3, 6.3 + (bd - 6.3) * 0.5, bd, bd + BANK_W * 0.35, bd + BANK_W * 0.7, bd + BANK_W + 2.5];
    for (let c = 0; c < nc; c++) {
      const x = px(z) + cols[c], o = (r * nc + c) * 3;
      pos[o] = x; pos[o + 1] = groundH(x, z); pos[o + 2] = z;
      groundN(x, z, n); nor[o] = n[0]; nor[o + 1] = n[1]; nor[o + 2] = n[2];
    }
  }
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < nc - 1; c++) { const a = r * nc + c, b = a + 1, d = a + nc, e = d + 1; idx.push(a, b, e, a, e, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(idx); g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat); m.receiveShadow = false; m.matrixAutoUpdate = false;
  return m;
}
