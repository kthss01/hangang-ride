// 한강 수면: 잔물결 노멀 + 프레넬 + 평면 반사(다리·건너편 스카이라인·하늘) + 태양 윤슬.
// 반사는 수면 아래로 뒤집은 가상 카메라로 레이어 1의 물체만 저해상도로 다시 그린다.
import * as THREE from '../vendor/three.module.min.js';
import { patch } from './materials.js';
import { WATER_Y } from './world.js';

const NORMAL_REP = `
{
  vec2 P = vWPos.xz;
  hgDist = length( vWPos - cameraPosition );
  float calm = hgVn( P * 0.006 + uTime * 0.004 );
  float amp = uWave * mix( 0.30, 1.35, smoothstep( 0.32, 0.72, calm ) );
  vec2 n1 = texture2D( tWaterN, P * 0.085 + uTime * vec2( 0.012, 0.019 ) ).xy * 2.0 - 1.0;
  vec2 n2 = texture2D( tWaterN, P.yx * 0.027 + uTime * vec2( -0.008, 0.006 ) ).xy * 2.0 - 1.0;
  vec2 n3 = texture2D( tWaterN, P * 0.31 + uTime * vec2( 0.035, -0.027 ) ).xy * 2.0 - 1.0;
  vec2 sl = ( n1 * 0.55 + n2 * 0.9 + n3 * 0.3 ) * amp;
  hgWn = normalize( vec3( sl.x, 1.0, sl.y ) );
  normal = normalize( ( viewMatrix * vec4( hgWn, 0.0 ) ).xyz );
}`;

const REFLECT_REP = `
{
  vec3 V = normalize( cameraPosition - vWPos );
  float F = 0.02 + 0.98 * pow( 1.0 - max( dot( hgWn, V ), 0.0 ), 5.0 );
  vec3 R = reflect( -V, hgWn );
  float spread = uWave * 1.6 * smoothstep( 15.0, 500.0, hgDist ) + 0.004;
  vec3 refl = vec3( 0.0 );
  for ( int i = 0; i < 4; i++ ) {
    vec3 Ri = R; Ri.y = max( Ri.y + ( float( i ) - 1.5 ) * spread * 0.5, 0.012 );
    vec4 rc = uReflM * vec4( vWPos + normalize( Ri ) * 700.0, 1.0 );
    refl += texture2D( tRefl, clamp( rc.xy / rc.w, 0.002, 0.998 ) ).rgb;
  }
  reflectedLight.indirectSpecular = refl * 0.25 * F;
  reflectedLight.indirectDiffuse *= 1.0 - F;
  reflectedLight.directDiffuse *= 1.0 - F;
}
#include <aomap_fragment>`;

const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _t = new THREE.Vector3();
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

export class Water {
  constructor(scene, waterNormal) {
    this.rt = new THREE.WebGLRenderTarget(512, 256, { type: THREE.HalfFloatType, depthBuffer: true });
    this.rt.texture.minFilter = this.rt.texture.magFilter = THREE.LinearFilter;
    this.vcam = new THREE.PerspectiveCamera(70, 1, 0.5, 14000);
    this.vcam.layers.set(1);
    this.uniforms = {
      tWaterN: { value: waterNormal }, tRefl: { value: this.rt.texture },
      uReflM: { value: new THREE.Matrix4() }, uWave: { value: 0.14 },
    };
    const mat = patch(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.030, 0.048, 0.040), roughness: 0.1, metalness: 0, envMapIntensity: 0 }), {
      key: 'water', lamps: false, uniforms: this.uniforms,
      fpars: 'uniform sampler2D tWaterN, tRefl; uniform mat4 uReflM; uniform float uWave; vec3 hgWn; float hgDist;\n',
      frep: [
        ['#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.075, 0.30, smoothstep( 10.0, 900.0, length( vWPos - cameraPosition ) ) );'],
        ['#include <normal_fragment_maps>', NORMAL_REP],
        ['#include <aomap_fragment>', REFLECT_REP],
      ],
    });
    const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.position.set(600, WATER_Y, -3000); this.mesh.scale.set(1800, 1, 18000);
    this.mesh.receiveShadow = true; this.mesh.renderOrder = 10;
    scene.add(this.mesh);
  }

  setSize(w, h) { this.rt.setSize(Math.max(64, Math.round(w)), Math.max(64, Math.round(h))); }

  /** 반사 타깃 갱신 (본 렌더 전에 호출) */
  render(renderer, scene, camera) {
    const v = this.vcam;
    camera.getWorldPosition(_p); camera.getWorldDirection(_d);
    v.fov = Math.min(camera.fov + 12, 120); v.aspect = camera.aspect; v.updateProjectionMatrix();
    v.position.set(_p.x, 2 * WATER_Y - _p.y, _p.z);
    v.up.set(0, 1, 0);
    v.lookAt(_t.set(v.position.x + _d.x, v.position.y - _d.y, v.position.z + _d.z));
    v.updateMatrixWorld(true);
    this.uniforms.uReflM.value.copy(BIAS).multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(scene, v);
    renderer.setRenderTarget(prev);
  }
}
