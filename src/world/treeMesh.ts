import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Ağacın ölçek 1'deki yüksekliği (m). */
export const TREE_HEIGHT = 6.4;

const TRUNK_COLOR = new THREE.Color(0x4b3a2b);
const CROWN_COLOR = new THREE.Color(0x3c6a34);
const CYPRESS_COLOR = new THREE.Color(0x24492c);
/** Ağaçların servi olan payı. */
const CYPRESS_SHARE = 0.16;

function paint(geometry: THREE.BufferGeometry, shade: (y: number) => THREE.Color): THREE.BufferGeometry {
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) shade(position.getY(i)).toArray(colors, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Köşeleri konumdan türetilen bir miktarla oynatır: taç düzgün bir küre gibi durmaz. */
function roughen(geometry: THREE.BufferGeometry, amount: number, salt: number): THREE.BufferGeometry {
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    // Aynı konumdaki köşeler aynı miktarda oynar; yüzeyde yırtık açılmaz.
    const noise = (Math.abs(Math.sin(x * 37.1 + y * 91.7 + z * 53.3 + salt) * 43758.5453) % 1) - 0.5;
    position.setXYZ(i, x * (1 + noise * amount), y * (1 + noise * amount * 0.6), z * (1 + noise * amount));
  }
  return geometry;
}

/** Taç parçası: merkezinden dışa bakan normaller ve alttan üste açılan renk. */
function lobe(geometry: THREE.BufferGeometry, cx: number, cy: number, cz: number, low: number, high: number, color: THREE.Color): THREE.BufferGeometry {
  geometry.translate(cx, cy, cz);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const direction = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    direction.set(position.getX(i) - cx, position.getY(i) - cy, position.getZ(i) - cz).normalize();
    normal.setXYZ(i, direction.x, direction.y, direction.z);
  }
  // Tacın altı koyu, üstü açık: gölge almadan da hacim okunur.
  const shaded = new THREE.Color();
  paint(geometry, (y) => shaded.copy(color).multiplyScalar(0.55 + 0.6 * THREE.MathUtils.clamp((y - low) / (high - low), 0, 1)));
  geometry.deleteAttribute('uv');
  return geometry;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)));
  if (!merged) throw new Error('Ağaç geometrisi birleştirilemedi.');
  return merged;
}

function trunk(height: number, radius: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius * 0.6, radius, height, 5, 1, true).translate(0, height / 2, 0).toNonIndexed();
  geometry.deleteAttribute('uv');
  return paint(geometry, () => TRUNK_COLOR);
}

/**
 * Kodla üretilen, az üçgenli ağaç türleri; bütün ağaçlar bunları paylaşır, konum, ölçek ve ton her
 * örnekte ayrıdır. İlki yayvan yapraklı (çınar, ıhlamur): üç yumrulu, düzensiz bir taç. İkincisi
 * servi: dar ve uzun.
 */
export function createTreeGeometries(): THREE.BufferGeometry[] {
  const broad = merge([
    trunk(2.9, 0.27),
    lobe(roughen(new THREE.IcosahedronGeometry(1, 1).scale(1.75, 1.7, 1.75), 0.3, 1), 0.15, 4.4, 0, 2.2, 6.4, CROWN_COLOR),
    lobe(roughen(new THREE.IcosahedronGeometry(1, 0).scale(1.25, 1.1, 1.25), 0.25, 2), -1.15, 3.5, 0.5, 2.2, 6.4, CROWN_COLOR),
    lobe(roughen(new THREE.IcosahedronGeometry(1, 0).scale(1.2, 1.05, 1.2), 0.25, 3), 0.9, 3.4, -0.85, 2.2, 6.4, CROWN_COLOR),
  ]);
  const cypress = merge([
    trunk(1.2, 0.2),
    lobe(roughen(new THREE.IcosahedronGeometry(1, 1).scale(0.8, 3.1, 0.8), 0.16, 4), 0, 3.7, 0, 0.6, 6.8, CYPRESS_COLOR),
  ]);
  return [broad, cypress];
}

/**
 * Uzak karolar için sade ağaçlar: aynı sırayla aynı türler, beşte bir üçgenle. Uzaktan yalnızca
 * siluet ve renk okunur; yumrular seçilmez.
 */
export function createFarTreeGeometries(): THREE.BufferGeometry[] {
  const stem = (height: number, radius: number) => {
    const geometry = new THREE.CylinderGeometry(radius * 0.6, radius, height, 3, 1, true).translate(0, height / 2, 0).toNonIndexed();
    geometry.deleteAttribute('uv');
    return paint(geometry, () => TRUNK_COLOR);
  };
  const broad = merge([
    stem(2.9, 0.3),
    lobe(roughen(new THREE.IcosahedronGeometry(1, 0).scale(2.15, 1.9, 2.15), 0.2, 1), 0, 4.3, 0, 2.2, 6.4, CROWN_COLOR),
  ]);
  const cypress = merge([
    stem(1.2, 0.22),
    lobe(new THREE.IcosahedronGeometry(1, 0).scale(0.85, 3.1, 0.85), 0, 3.7, 0, 0.6, 6.8, CYPRESS_COLOR),
  ]);
  return [broad, cypress];
}

/** Bir ağacın türü: konumundan türetilir, her yüklemede aynıdır. */
function treeKind(x: number, z: number): number {
  return (Math.abs(Math.sin(x * 4.137 + z * 9.731) * 15731.743) % 1) < CYPRESS_SHARE ? 1 : 0;
}

/** Ağaç dizisinden (x, y, z, ölçek) tür başına bir örneklenmiş ağ kurar. */
export function createTreeMeshes(trees: Float32Array, geometries: readonly THREE.BufferGeometry[], material: THREE.Material): THREE.InstancedMesh[] {
  const byKind: number[][] = geometries.map(() => []);
  for (let i = 0; i < trees.length; i += 4) byKind[treeKind(trees[i]!, trees[i + 2]!)]!.push(trees[i]!, trees[i + 1]!, trees[i + 2]!, trees[i + 3]!);
  return byKind.flatMap((list, kind) => (list.length ? [createTreeInstances(new Float32Array(list), geometries[kind]!, material)] : []));
}

/** Ağaç dizisinden (x, y, z, ölçek) örneklenmiş ağ kurar. */
function createTreeInstances(trees: Float32Array, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.InstancedMesh {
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
