// 도형 합치기 도우미: 여러 기본 도형을 변환해 하나의 BufferGeometry 로 모은다 (드로콜 절감).
import * as THREE from '../vendor/three.module.min.js';

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3(), _mid = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1);
const _bs = new THREE.Vector3(), _bu = new THREE.Vector3(), _bx = new THREE.Vector3(1, 0, 0);

export class GeoBatch {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; this.count = 0; this.extra = {}; }

  /** geo: BufferGeometry, m: Matrix4|null, color: [r,g,b] (선형) */
  add(geo, m = null, color = null, uvMul = null) {
    const P = geo.attributes.position, N = geo.attributes.normal, UV = geo.attributes.uv, C = geo.attributes.color, base = this.count;
    for (let k = 0; k < P.count; k++) {
      _v.fromBufferAttribute(P, k); if (m) _v.applyMatrix4(m);
      this.p.push(_v.x, _v.y, _v.z);
      if (N) { _n.fromBufferAttribute(N, k); if (m) _n.transformDirection(m); } else _n.set(0, 1, 0);
      this.n.push(_n.x, _n.y, _n.z);
      if (UV) this.u.push(UV.getX(k) * (uvMul ? uvMul[0] : 1), UV.getY(k) * (uvMul ? uvMul[1] : 1)); else this.u.push(0, 0);
      if (color) this.c.push(color[0], color[1], color[2]);
      else if (C) this.c.push(C.getX(k), C.getY(k), C.getZ(k));
      else this.c.push(1, 1, 1);
    }
    if (geo.index) { const I = geo.index; for (let k = 0; k < I.count; k++) this.i.push(base + I.getX(k)); }
    else for (let k = 0; k < P.count; k++) this.i.push(base + k);
    this.count += P.count;
    return this;
  }

  box(w, h, d, x, y, z, color = null, ry = 0) {
    _m.makeRotationY(ry).setPosition(x, y, z);
    return this.add(new THREE.BoxGeometry(w, h, d), _m, color);
  }

  /** a → b 로 이어지는 테이퍼 원통 */
  tube(a, b, r0, r1 = r0, seg = 8, color = null, capped = false) {
    _d.subVectors(b, a); const len = _d.length(); if (len < 1e-6) return this;
    _q.setFromUnitVectors(_up, _d.multiplyScalar(1 / len));
    _mid.addVectors(a, b).multiplyScalar(0.5);
    _m.compose(_mid, _q, _one);
    return this.add(new THREE.CylinderGeometry(r1, r0, len, seg, 1, !capped), _m, color);
  }

  sphere(r, x, y, z, color = null, sx = 1, sy = 1, sz = 1, ws = 10, hs = 8) {
    const g = new THREE.SphereGeometry(r, ws, hs); if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
    _m.makeTranslation(x, y, z);
    return this.add(g, _m, color);
  }

  /** a → c 를 잇는 사각 단면 부재 (면마다 평평한 법선). w = 가로 폭, h = 세로 높이 */
  beam(a, c, w, h, color = null) {
    _d.subVectors(c, a); if (_d.lengthSq() < 1e-8) return this;
    _d.normalize();
    _bs.crossVectors(_d, Math.abs(_d.y) > 0.95 ? _bx : _up).normalize(); _bu.crossVectors(_bs, _d).normalize();
    const P = (p, i, j) => [p.x + _bs.x * i * w / 2 + _bu.x * j * h / 2, p.y + _bs.y * i * w / 2 + _bu.y * j * h / 2, p.z + _bs.z * i * w / 2 + _bu.z * j * h / 2];
    this.quad(P(a, 1, -1), P(a, 1, 1), P(c, 1, 1), P(c, 1, -1), [_bs.x, _bs.y, _bs.z], color);
    this.quad(P(a, -1, -1), P(a, -1, 1), P(c, -1, 1), P(c, -1, -1), [-_bs.x, -_bs.y, -_bs.z], color);
    this.quad(P(a, -1, 1), P(a, 1, 1), P(c, 1, 1), P(c, -1, 1), [_bu.x, _bu.y, _bu.z], color);
    this.quad(P(a, -1, -1), P(a, 1, -1), P(c, 1, -1), P(c, -1, -1), [-_bu.x, -_bu.y, -_bu.z], color);
    return this;
  }

  /** 사각형 한 장 (a,b,c,d 반시계) */
  quad(a, b, c, d, n, color = null, uv = [0, 0, 1, 0, 1, 1, 0, 1]) {
    const base = this.count;
    for (const [k, v] of [a, b, c, d].entries()) {
      this.p.push(v[0], v[1], v[2]); this.n.push(n[0], n[1], n[2]); this.u.push(uv[k * 2], uv[k * 2 + 1]);
      if (color) this.c.push(color[0], color[1], color[2]); else this.c.push(1, 1, 1);
    }
    // 감는 방향이 법선과 반대면 뒤집는다
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const dot = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
    if (dot >= 0) this.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else this.i.push(base, base + 2, base + 1, base, base + 3, base + 2);
    this.count += 4;
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    for (const k in this.extra) g.setAttribute(k, new THREE.Float32BufferAttribute(this.extra[k].data, this.extra[k].size));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }

  get empty() { return this.count === 0; }
}

export const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
export const sRGB = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; }; // 16진 sRGB → 선형 배열
