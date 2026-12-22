import * as THREE from 'three/webgpu';
import { abs, attribute, float, fract, mix, normalWorld, step, time, vec3, vertexColor } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { nightLevel } from './cityMaterials';
import { PROP_RECORD } from './tileGeometry.ts';

/** Sokak donanımının ölçüleri (m) ve trafik ışığının döngüsü (s). Işıklar görseldir; oyun kuralına girmez. */
export const STREET_PROPS = {
  signalHeight: 3.9,
  signHeight: 2.7,
  shelterWidth: 3.8,
  shelterHeight: 2.45,
  /** Işık döngüsü: yeşil, sarı ve kırmızının payları toplamı 1'dir. */
  cycle: 36,
  green: 0.42,
  yellow: 0.08,
  lampStrength: 3.2,
} as const;

const STEEL = new THREE.Color(0x4a4f55);
const HOUSING = new THREE.Color(0x1b1d20);
const GLASS = new THREE.Color(0x6f8794);
const BENCH = new THREE.Color(0x6b4f38);
const SIGN_BLUE = new THREE.Color(0x1f4f9c);
const SIGN_WHITE = new THREE.Color(0xe9e9e4);
const STOP_PLATE = new THREE.Color(0xc9a227);

/** Parçayı boyar ve ışık sırasını yazar (`lamp`: 0 gövde, 1 kırmızı, 2 sarı, 3 yeşil). */
function part(geometry: THREE.BufferGeometry, color: THREE.Color, lamp = 0): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute('uv');
  const count = flat.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  flat.setAttribute('lamp', new THREE.BufferAttribute(new Float32Array(count).fill(lamp), 1));
  return flat;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('Sokak donanımı geometrisi birleştirilemedi.');
  return merged;
}

export interface PropKit {
  /** Tür sırasıyla geometriler: trafik ışığı, otobüs durağı, yaya geçidi levhası. Ön yüz yerel +Z'ye bakar. */
  geometries: THREE.BufferGeometry[];
  material: THREE.Material;
}

/** Bütün donanımın paylaştığı geometri ve malzeme. */
export function createPropKit(): PropKit {
  const top = STREET_PROPS.signalHeight;
  const lens = (y: number, lamp: number) => part(new THREE.CircleGeometry(0.1, 10).translate(0, y, 0.151), HOUSING, lamp);
  const signal = merge([
    part(new THREE.CylinderGeometry(0.06, 0.08, top - 0.9, 6, 1, true).translate(0, (top - 0.9) / 2, 0), STEEL),
    part(new THREE.BoxGeometry(0.34, 0.98, 0.3).translate(0, top - 0.49, 0), HOUSING),
    lens(top - 0.19, 1),
    lens(top - 0.49, 2),
    lens(top - 0.79, 3),
  ]);

  const width = STREET_PROPS.shelterWidth, height = STREET_PROPS.shelterHeight;
  const post = (x: number) => part(new THREE.BoxGeometry(0.08, height, 0.08).translate(x, height / 2, -0.55), STEEL);
  const shelter = merge([
    post(-width / 2 + 0.05),
    post(width / 2 - 0.05),
    part(new THREE.BoxGeometry(width, 0.08, 1.5).translate(0, height, 0.05), STEEL),
    part(new THREE.BoxGeometry(width - 0.2, height - 0.75, 0.04).translate(0, height / 2 + 0.3, -0.56), GLASS),
    part(new THREE.BoxGeometry(width * 0.6, 0.07, 0.42).translate(0, 0.48, -0.25), BENCH),
    part(new THREE.BoxGeometry(0.06, 0.48, 0.3).translate(-width * 0.25, 0.24, -0.25), STEEL),
    part(new THREE.BoxGeometry(0.06, 0.48, 0.3).translate(width * 0.25, 0.24, -0.25), STEEL),
    // Durak direği ve tabelası.
    part(new THREE.CylinderGeometry(0.04, 0.04, 2.9, 5, 1, true).translate(width / 2 + 0.5, 1.45, 0.4), STEEL),
    part(new THREE.BoxGeometry(0.5, 0.5, 0.04).translate(width / 2 + 0.5, 2.75, 0.4), STOP_PLATE),
  ]);

  const high = STREET_PROPS.signHeight;
  const figure = new THREE.BufferGeometry();
  // Mavi kare içinde beyaz üçgen: geçit levhasının sade bir çizimi.
  figure.setAttribute('position', new THREE.Float32BufferAttribute([-0.21, high - 0.5, 0.031, 0.21, high - 0.5, 0.031, 0, high - 0.12, 0.031], 3));
  figure.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  const sign = merge([
    part(new THREE.CylinderGeometry(0.035, 0.035, high, 5, 1, true).translate(0, high / 2, -0.04), STEEL),
    part(new THREE.BoxGeometry(0.6, 0.6, 0.05).translate(0, high - 0.3, 0), SIGN_BLUE),
    part(figure, SIGN_WHITE),
  ]);

  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0.15 });
  // Işık döngüsü: doğu-batı ve kuzey-güney yönüne bakan ışıklar yarım döngü arayla çalışır.
  const lamp = attribute('lamp', 'float');
  const facing = step(abs(normalWorld.z), abs(normalWorld.x));
  const phase = fract(time.div(STREET_PROPS.cycle).add(facing.mul(0.5)));
  const green = step(phase, STREET_PROPS.green);
  const yellow = step(phase, STREET_PROPS.green + STREET_PROPS.yellow).mul(float(1).sub(green));
  const red = float(1).sub(green).sub(yellow);
  const isLamp = (index: number) => step(index - 0.5, lamp).mul(step(lamp, index + 0.5));
  const glow = vec3(1, 0.08, 0.05).mul(isLamp(1)).mul(red)
    .add(vec3(1, 0.62, 0.05).mul(isLamp(2)).mul(yellow))
    .add(vec3(0.1, 1, 0.35).mul(isLamp(3)).mul(green));
  const lit = glow.r.add(glow.g).add(glow.b).min(1);
  material.colorNode = mix(vertexColor().rgb, glow, lit);
  // Gündüz de seçilsin, gece daha parlak yansın.
  material.emissiveNode = glow.mul(mix(float(STREET_PROPS.lampStrength * 0.45), float(STREET_PROPS.lampStrength), nightLevel));
  return { geometries: [signal, shelter, sign], material };
}

/** Donanım dizisinden tür başına bir örneklenmiş ağ kurar. */
export function createPropInstances(props: Float32Array, kit: PropKit): THREE.InstancedMesh[] {
  const byKind: number[][] = kit.geometries.map(() => []);
  for (let i = 0; i + PROP_RECORD <= props.length; i += PROP_RECORD) byKind[props[i + 4]!]?.push(i);
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const position = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const meshes: THREE.InstancedMesh[] = [];
  byKind.forEach((list, kind) => {
    if (list.length === 0) return;
    const mesh = new THREE.InstancedMesh(kit.geometries[kind]!, kit.material, list.length);
    list.forEach((o, index) => {
      turn.setFromAxisAngle(up, props[o + 3]!);
      // Yamaçta havada kalmasın diye biraz gömülür.
      position.set(props[o]!, props[o + 1]! - 0.1, props[o + 2]!);
      mesh.setMatrixAt(index, matrix.compose(position, turn, one));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    meshes.push(mesh);
  });
  return meshes;
}
