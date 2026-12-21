import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Ağacın ölçek 1'deki yüksekliği (m). */
export const TREE_HEIGHT = 6.4;

const TRUNK_COLOR = new THREE.Color(0x4b3a2b);
const CROWN_COLOR = new THREE.Color(0x3c6a34);

function paint(geometry: THREE.BufferGeometry, shade: (y: number) => THREE.Color): THREE.BufferGeometry {
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) shade(position.getY(i)).toArray(colors, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Kodla üretilen, az üçgenli tek ağaç: beş kenarlı gövde ve yumru bir taç. Bütün ağaçlar bu
 * geometriyi paylaşır; konum, ölçek ve ton her örnekte ayrıdır.
 */
export function createTreeGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.16, 0.26, 2.6, 5, 1, true).translate(0, 1.3, 0).toNonIndexed();
  paint(trunk, () => TRUNK_COLOR);

  const centerY = 4.2;
  const crown = new THREE.IcosahedronGeometry(1, 1).scale(1.9, 2.2, 1.9).translate(0, centerY, 0);
  // Yumuşak gölgelenme için normaller taç merkezinden dışa bakar.
  const position = crown.getAttribute('position');
  const normal = crown.getAttribute('normal');
  const direction = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    direction.set(position.getX(i), position.getY(i) - centerY, position.getZ(i)).normalize();
    normal.setXYZ(i, direction.x, direction.y, direction.z);
  }
  // Tacın altı koyu, üstü açık: gölge almadan da hacim okunur.
  const shaded = new THREE.Color();
  paint(crown, (y) => shaded.copy(CROWN_COLOR).multiplyScalar(0.62 + 0.5 * THREE.MathUtils.clamp((y - (centerY - 2.2)) / 4.4, 0, 1)));

  for (const part of [trunk, crown]) part.deleteAttribute('uv');
  const merged = mergeGeometries([trunk, crown]);
  if (!merged) throw new Error('Ağaç geometrisi birleştirilemedi.');
  return merged;
}

/** Ağaç dizisinden (x, y, z, ölçek) örneklenmiş ağ kurar. */
export function createTreeInstances(trees: Float32Array, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.InstancedMesh {
  const count = trees.length / 4;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const tint = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const x = trees[i * 4]!, y = trees[i * 4 + 1]!, z = trees[i * 4 + 2]!, size = trees[i * 4 + 3]!;
    // Dönüş ve ton konumdan türetilir: aynı ağaç her yüklemede aynı görünür.
    const seed = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
    rotation.setFromAxisAngle(up, seed * Math.PI * 2);
    // Gövde yamaçta havada kalmasın diye biraz gömülür.
    position.set(x, y - 0.3, z);
    scale.set(size * (0.85 + 0.3 * seed), size, size * (0.85 + 0.3 * seed));
    mesh.setMatrixAt(i, matrix.compose(position, rotation, scale));
    mesh.setColorAt(i, tint.setRGB(0.8 + 0.35 * seed, 0.85 + 0.25 * ((seed * 7) % 1), 0.75 + 0.3 * ((seed * 13) % 1)));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
