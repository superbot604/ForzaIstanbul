import * as THREE from 'three/webgpu';
import { float, smoothstep, uv, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { nightLevel } from './cityMaterials';
import { LAMP_STRIDE } from './tileGeometry.ts';

/** Sokak lambasının ölçüleri (m) ve ışığı. Lambalar gerçek ışık kaynağı değildir: başlık ışır, zemine bir ışık havuzu boyanır. */
export const STREET_LAMP = {
  height: 7.6,
  arm: 1.9,
  /** Zemindeki ışık havuzunun yarıçapı (m) ve en parlak yerindeki gücü. */
  pool: 9,
  poolStrength: 0.42,
  headStrength: 5,
} as const;

const LAMP_LIGHT = vec3(1, 0.78, 0.5);
const POLE_COLOR = 0x4d5257;

export interface LampKit {
  pole: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  pool: THREE.BufferGeometry;
  poleMaterial: THREE.Material;
  headMaterial: THREE.Material;
  poolMaterial: THREE.Material;
}

/** Bütün lambaların paylaştığı geometri ve malzemeler. Kol yerel +Z yönüne uzanır. */
export function createLampKit(): LampKit {
  const mast = new THREE.CylinderGeometry(0.06, 0.1, STREET_LAMP.height, 6, 1, true).translate(0, STREET_LAMP.height / 2, 0);
  const arm = new THREE.BoxGeometry(0.08, 0.08, STREET_LAMP.arm).translate(0, STREET_LAMP.height, STREET_LAMP.arm / 2 - 0.05);
  for (const part of [mast, arm]) part.deleteAttribute('uv');
  const pole = mergeGeometries([mast.toNonIndexed(), arm.toNonIndexed()]);
  if (!pole) throw new Error('Lamba geometrisi birleştirilemedi.');
  const head = new THREE.BoxGeometry(0.26, 0.1, 0.62).translate(0, STREET_LAMP.height - 0.07, STREET_LAMP.arm - 0.3);
  // Işık havuzu: yatay bir kare; parlaklık ortadan kenara söner.
  const pool = new THREE.PlaneGeometry(STREET_LAMP.pool * 2, STREET_LAMP.pool * 2).rotateX(-Math.PI / 2).translate(0, 0, STREET_LAMP.arm - 0.3);

  const poleMaterial = new THREE.MeshStandardNodeMaterial({ color: POLE_COLOR, roughness: 0.6, metalness: 0.4 });
  const headMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xd9d4c8, roughness: 0.4, metalness: 0 });
  headMaterial.emissiveNode = LAMP_LIGHT.mul(nightLevel).mul(STREET_LAMP.headStrength);
  const poolMaterial = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12,
  });
  const fromCenter = uv().sub(0.5).length().mul(2);
  const glow = float(1).sub(smoothstep(0, 1, fromCenter));
  poolMaterial.colorNode = LAMP_LIGHT.mul(glow.mul(glow)).mul(nightLevel).mul(STREET_LAMP.poolStrength);
  return { pole, head, pool, poleMaterial, headMaterial, poolMaterial };
}

/** Lamba dizisinden örneklenmiş ağlar kurar: direkler, başlıklar ve zemindeki ışık havuzları. */
export function createLampInstances(lamps: Float32Array, kit: LampKit): THREE.InstancedMesh[] {
  const count = lamps.length / LAMP_STRIDE;
  const poles = new THREE.InstancedMesh(kit.pole, kit.poleMaterial, count);
  const heads = new THREE.InstancedMesh(kit.head, kit.headMaterial, count);
  const pools = new THREE.InstancedMesh(kit.pool, kit.poolMaterial, count);
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const tilt = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const normal = new THREE.Vector3();
  const position = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < count; i++) {
    const o = i * LAMP_STRIDE;
    turn.setFromAxisAngle(up, lamps[o + 3]!);
    // Direk yamaçta havada kalmasın diye biraz gömülür.
    position.set(lamps[o]!, lamps[o + 1]! - 0.2, lamps[o + 2]!);
    matrix.compose(position, turn, one);
    poles.setMatrixAt(i, matrix);
    heads.setMatrixAt(i, matrix);
    // Havuz zeminin eğimine yatar.
    const nx = lamps[o + 4]!, nz = lamps[o + 5]!;
    normal.set(nx, Math.sqrt(Math.max(0, 1 - nx * nx - nz * nz)), nz);
    tilt.setFromUnitVectors(up, normal).multiply(turn);
    position.set(lamps[o]!, lamps[o + 1]! + 0.12, lamps[o + 2]!);
    pools.setMatrixAt(i, matrix.compose(position, tilt, one));
  }
  for (const mesh of [poles, heads, pools]) {
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }
  // Direk incedir; gölgesi seçilmez, gölge geçişlerine yük olur.
  poles.castShadow = false;
  pools.renderOrder = 2;
  return [poles, heads, pools];
}
