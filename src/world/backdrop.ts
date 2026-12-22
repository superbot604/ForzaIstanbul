import * as THREE from 'three/webgpu';
import { float, floor, fract, hash, mix, normalWorldGeometry, attribute, positionWorld, smoothstep, step, vec2, vec3 } from 'three/tsl';
import { BOX_STRIDE, BOX_YAW_STEP, EXIT_STRIDE, decodeBackdropHeights, decodeRuns, type BackdropFile } from '../map/backdropFormat.ts';
import { nightLevel } from './cityMaterials';

/**
 * Arka plan: bölgenin dışındaki uzak arazi, deniz, kutulardan şehir silueti ve asma köprü.
 * Çarpışması yoktur ve gölge düşürmez; yalnızca ufku doldurur.
 */
export interface Backdrop {
  /** Karo yüklenince o karonun kutuları gizlenir (gerçek binalar gelir), atılınca geri gelir. */
  setTileLoaded(key: string, loaded: boolean): void;
  /** Kalite değişince deniz malzemesi yenilenir. */
  setSeaMaterial(material: THREE.Material): void;
}

/** Bu yükseklikten alçak düğümler denizdir (m). */
const SEA_LEVEL = 0.6;
/** Uzak deniz düzlemi, karoların deniz yüzeyinin biraz altındadır (m). */
const SEA_PLANE_Y = -0.35;
const SEA_PLANE_SIZE = 40_000;
/** Kutular zemine bu kadar gömülür: yamaçta altları açıkta kalmaz (m). */
const BOX_FOUNDATION = 14;
/** Kutular bu kenarlı parçalara bölünür (m); görüş alanı dışındaki parçalar çizilmez. */
const CHUNK = 1536;

const HILL = new THREE.Color(0x56713f);
const HILL_DRY = new THREE.Color(0x77794a);
const TOWN = new THREE.Color(0x8b867d);
/** Cephe renkleri: İstanbul'un krem, bej ve açık gri sıvaları. */
const FACADES = [0xd8d2c4, 0xc9c2b4, 0xe0d6bf, 0xcfc4b8, 0xbfb9ae, 0xd9cfc9, 0xc4b7a2, 0xe3ddd0, 0xb9ada0, 0xd6c8b0];
const ROOF = vec3(0.62, 0.47, 0.4);
const WINDOW_LIGHT = vec3(1, 0.62, 0.27);

/** Köprünün ölçüleri (m): 15 Temmuz Şehitler Köprüsü'nün kaba oranları. */
const BRIDGE = {
  mainSpan: 1074,
  towerHeight: 165,
  deckWidth: 33,
  deckThickness: 3,
  deckEnds: 50,
  deckCenter: 64,
  hangerSpacing: 18,
} as const;

function cellNoise(i: number, j: number, salt: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(salt, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function createTerrain(file: BackdropFile): THREE.Mesh {
  const heights = decodeBackdropHeights(file.h);
  const urban = decodeRuns(file.u, file.cols * file.rows);
  const positions = new Float32Array(file.cols * file.rows * 3);
  const colors = new Float32Array(file.cols * file.rows * 3);
  const color = new THREE.Color();
  for (let j = 0; j < file.rows; j++) {
    for (let i = 0; i < file.cols; i++) {
      const at = j * file.cols + i;
      const y = heights[at]!;
      positions[at * 3] = file.originX + i * file.cell;
      positions[at * 3 + 1] = y < SEA_LEVEL ? -3 : y;
      positions[at * 3 + 2] = file.originZ + j * file.cell;
      color.copy(HILL).lerp(HILL_DRY, cellNoise(i >> 1, j >> 1, 5)).lerp(TOWN, urban[at]! / 9);
      color.multiplyScalar(0.9 + 0.2 * cellNoise(i, j, 9));
      colors[at * 3] = color.r;
      colors[at * 3 + 1] = color.g;
      colors[at * 3 + 2] = color.b;
    }
  }
  const indices: number[] = [];
  for (let j = 0; j + 1 < file.rows; j++) {
    for (let i = 0; i + 1 < file.cols; i++) {
      const a = j * file.cols + i, b = a + 1, c = a + file.cols, d = c + 1;
      // Dört köşesi de deniz olan hücre çizilmez; orayı deniz düzlemi kaplar.
      if (heights[a]! < SEA_LEVEL && heights[b]! < SEA_LEVEL && heights[c]! < SEA_LEVEL && heights[d]! < SEA_LEVEL) continue;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
  mesh.renderOrder = -60;
  return mesh;
}

/** Kutuların malzemesi: düz renk cephe, kiremit tonunda çatı, uzaktan pencere sırası gibi okunan desen. */
function createBoxMaterial(): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  const n = normalWorldGeometry;
  const roof = step(0.5, n.y);
  const along = positionWorld.x.mul(n.z).sub(positionWorld.z.mul(n.x));
  const grid = vec2(along.div(3.4), positionWorld.y.div(3.2));
  const cell = floor(grid);
  const inside = fract(grid);
  const pane = smoothstep(0.18, 0.26, inside.x).mul(smoothstep(0.82, 0.74, inside.x))
    .mul(smoothstep(0.25, 0.33, inside.y)).mul(smoothstep(0.8, 0.72, inside.y)).mul(float(1).sub(roof));
  material.colorNode = mix(mix(vec3(1), vec3(0.55, 0.6, 0.66), pane), ROOF, roof);
  const lit = step(0.7, hash(cell.x.mul(57).add(cell.y.mul(131))));
  material.emissiveNode = WINDOW_LIGHT.mul(pane).mul(lit).mul(nightLevel).mul(0.85);
  return material;
}

interface BoxSet {
  mesh: THREE.InstancedMesh;
  /** Kutunun dosyadaki sırası → bu ağdaki sırası. */
  matrices: Float32Array;
}

function createBoxes(file: BackdropFile, first: number, count: number, geometry: THREE.BufferGeometry, material: THREE.Material): BoxSet {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  for (let k = 0; k < count; k++) {
    const at = (first + k) * BOX_STRIDE;
    const x = file.boxes[at]!, z = file.boxes[at + 1]!, y = file.boxes[at + 2]!;
    const height = file.boxes[at + 6]!;
    position.set(x, y + (height - BOX_FOUNDATION) / 2, z);
    rotation.setFromAxisAngle(up, (file.boxes[at + 5]! * BOX_YAW_STEP * Math.PI) / 180);
    scale.set(file.boxes[at + 3]!, height + BOX_FOUNDATION, file.boxes[at + 4]!);
    mesh.setMatrixAt(k, matrix.compose(position, rotation, scale));
    const pick = cellNoise(x, z, 3);
    color.setHex(FACADES[Math.floor(pick * FACADES.length)]!).multiplyScalar(0.86 + 0.2 * cellNoise(z, x, 4));
    mesh.setColorAt(k, color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return { mesh, matrices: new Float32Array(mesh.instanceMatrix.array) };
}

/** İki nokta arasına ince bir kutu koyar (halat, askı). */
function strut(out: THREE.BufferGeometry[], a: THREE.Vector3, b: THREE.Vector3, thickness: number): void {
  const length = a.distanceTo(b);
  if (length < 0.01) return;
  const geometry = new THREE.BoxGeometry(thickness, thickness, length);
  const matrix = new THREE.Matrix4().lookAt(a, b, new THREE.Vector3(0, 1, 0));
  matrix.setPosition(a.clone().add(b).multiplyScalar(0.5));
  geometry.applyMatrix4(matrix);
  out.push(geometry);
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  for (const part of parts) {
    const flat = part.index ? part.toNonIndexed() : part;
    positions.push(...(flat.getAttribute('position').array as Float32Array));
    normals.push(...(flat.getAttribute('normal').array as Float32Array));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

/** Asma köprü: tabliye, iki kule, ana halatlar ve askılar. Eksen dosyadan gelir, ölçüler `BRIDGE` tablosundan. */
function createBridge(line: readonly number[]): THREE.Object3D | null {
  if (line.length < 4) return null;
  const points: THREE.Vector2[] = [];
  for (let i = 0; i < line.length; i += 2) points.push(new THREE.Vector2(line[i]!, line[i + 1]!));
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1]! + points[i]!.distanceTo(points[i - 1]!));
  const total = lengths[lengths.length - 1]!;
  if (total < BRIDGE.mainSpan * 0.8) return null;
  const at = (distance: number): THREE.Vector2 => {
    const d = Math.min(total, Math.max(0, distance));
    let i = 1;
    while (i < lengths.length - 1 && lengths[i]! < d) i++;
    const t = (d - lengths[i - 1]!) / Math.max(1e-6, lengths[i]! - lengths[i - 1]!);
    return points[i - 1]!.clone().lerp(points[i]!, t);
  };
  const deckY = (distance: number) => BRIDGE.deckEnds + (BRIDGE.deckCenter - BRIDGE.deckEnds) * (1 - (2 * distance / total - 1) ** 2);
  const towers = [total / 2 - BRIDGE.mainSpan / 2, total / 2 + BRIDGE.mainSpan / 2];
  const half = BRIDGE.deckWidth / 2;
  const side = (distance: number, offset: number, y: number): THREE.Vector3 => {
    const here = at(distance);
    const ahead = at(distance + 1).sub(at(distance - 1)).normalize();
    return new THREE.Vector3(here.x + ahead.y * offset, y, here.y - ahead.x * offset);
  };

  const steel: THREE.BufferGeometry[] = [];
  const cables: THREE.BufferGeometry[] = [];
  // Tabliye: kısa parçalar hâlinde, eksenin eğrisini izler.
  const pieces = Math.ceil(total / 30);
  for (let i = 0; i < pieces; i++) {
    const a = (total * i) / pieces, b = (total * (i + 1)) / pieces;
    const from = side(a, 0, deckY(a) - BRIDGE.deckThickness / 2);
    const to = side(b, 0, deckY(b) - BRIDGE.deckThickness / 2);
    const geometry = new THREE.BoxGeometry(BRIDGE.deckWidth, BRIDGE.deckThickness, from.distanceTo(to) + 0.5);
    const matrix = new THREE.Matrix4().lookAt(from, to, new THREE.Vector3(0, 1, 0));
    matrix.setPosition(from.clone().add(to).multiplyScalar(0.5));
    geometry.applyMatrix4(matrix);
    steel.push(geometry);
  }
  // Kuleler: iki bacak ve üç kiriş.
  for (const distance of towers) {
    for (const offset of [-half, half]) {
      const foot = side(distance, offset, -6);
      const leg = new THREE.BoxGeometry(6, BRIDGE.towerHeight + 6, 7);
      leg.translate(foot.x, (BRIDGE.towerHeight - 6) / 2, foot.z);
      steel.push(leg);
    }
    for (const y of [deckY(distance) - 8, (deckY(distance) + BRIDGE.towerHeight) / 2, BRIDGE.towerHeight - 5]) {
      strut(steel, side(distance, -half, y), side(distance, half, y), 5);
    }
  }
  // Ana halatlar: orta açıklıkta parabol, yan açıklıklarda kule tepesinden uca düz.
  const cableY = (distance: number): number => {
    const [first, second] = towers as [number, number];
    if (distance < first) return deckY(0) + 2 + (BRIDGE.towerHeight - deckY(0) - 2) * (distance / first);
    if (distance > second) return deckY(total) + 2 + (BRIDGE.towerHeight - deckY(total) - 2) * ((total - distance) / (total - second));
    const t = (distance - first) / (second - first);
    const low = deckY(total / 2) + 4;
    return low + (BRIDGE.towerHeight - low) * (2 * t - 1) ** 2;
  };
  const steps = Math.ceil(total / BRIDGE.hangerSpacing);
  for (const offset of [-half, half]) {
    for (let i = 0; i < steps; i++) {
      const a = (total * i) / steps, b = (total * (i + 1)) / steps;
      strut(cables, side(a, offset, cableY(a)), side(b, offset, cableY(b)), 0.9);
      // Askılar yalnızca orta açıklıkta, halat tabliyeden yeterince yüksekteyken.
      if (a > towers[0]! && a < towers[1]! && cableY(a) - deckY(a) > 3) strut(cables, side(a, offset, cableY(a)), side(a, offset, deckY(a)), 0.35);
    }
  }

  const group = new THREE.Group();
  group.add(new THREE.Mesh(merge(steel), new THREE.MeshStandardNodeMaterial({ color: 0x8f979e, roughness: 0.65, metalness: 0.2 })));
  // Köprü gece ışıklandırılır: halatlar ve askılar renkli parlar.
  const cableMaterial = new THREE.MeshStandardNodeMaterial({ color: 0xa9b0b6, roughness: 0.6, metalness: 0.2 });
  cableMaterial.emissiveNode = vec3(0.35, 0.5, 1).mul(nightLevel).mul(1.6);
  group.add(new THREE.Mesh(merge(cables), cableMaterial));
  return group;
}

/** Yol kapama bariyerinin ölçüleri (m) ve bölge sınırından içeri çekildiği uzaklık. */
export const ROAD_BARRIER = { height: 1.1, thickness: 0.7, margin: 2.5, inset: 5 } as const;

export interface RoadBarrier {
  x: number; y: number; z: number;
  yaw: number;
  /** Bariyerin yol boyunca değil, yola dik uzunluğu (m). */
  length: number;
}

/** Çıkışları bariyerlere çevirir: her bariyer sınırdan biraz içeride, yola dik durur. */
export function roadBarriers(file: BackdropFile): RoadBarrier[] {
  const out: RoadBarrier[] = [];
  const exits = file.exits ?? [];
  for (let i = 0; i + EXIT_STRIDE <= exits.length; i += EXIT_STRIDE) {
    const yaw = exits[i + 3]! / 100;
    out.push({
      x: exits[i]! / 10 - Math.sin(yaw) * ROAD_BARRIER.inset,
      y: exits[i + 2]! / 10,
      z: exits[i + 1]! / 10 - Math.cos(yaw) * ROAD_BARRIER.inset,
      yaw,
      length: exits[i + 4]! / 10 + ROAD_BARRIER.margin * 2,
    });
  }
  return out;
}

/** Kırmızı beyaz şeritli beton bariyerler; tek ağda çizilir. */
function createBarriers(barriers: readonly RoadBarrier[]): THREE.Mesh | null {
  if (barriers.length === 0) return null;
  const parts: THREE.BufferGeometry[] = [];
  const stripes: number[] = [];
  for (const barrier of barriers) {
    const geometry = new THREE.BoxGeometry(barrier.length, ROAD_BARRIER.height, ROAD_BARRIER.thickness).toNonIndexed();
    // Şerit deseni bariyerin kendi ekseninde ilerler; dönmeden önceki konum ayrı öznitelikte saklanır.
    const local = geometry.getAttribute('position');
    for (let k = 0; k < local.count; k++) stripes.push(local.getX(k) + local.getY(k));
    geometry.rotateY(barrier.yaw);
    geometry.translate(barrier.x, barrier.y + ROAD_BARRIER.height / 2, barrier.z);
    parts.push(geometry);
  }
  const geometry = merge(parts);
  geometry.setAttribute('stripe', new THREE.Float32BufferAttribute(stripes, 1));
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
  const band = step(0.5, fract(attribute('stripe', 'float').div(1.4)));
  material.colorNode = mix(vec3(0.72, 0.05, 0.04), vec3(0.9, 0.9, 0.88), band);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createBackdrop(scene: THREE.Scene, file: BackdropFile, seaMaterial: THREE.Material): Backdrop {
  const group = new THREE.Group();
  group.name = 'backdrop';
  group.add(createTerrain(file));

  const seaGeometry = new THREE.PlaneGeometry(SEA_PLANE_SIZE, SEA_PLANE_SIZE);
  seaGeometry.rotateX(-Math.PI / 2);
  // Yalın ayarda deniz rengini tepe noktasından okur; düzlem karolardaki denizle aynı renktedir.
  const seaColor = new THREE.Color(0x2f6f9f);
  seaGeometry.setAttribute('color', new THREE.Float32BufferAttribute(new Array(4).fill([seaColor.r, seaColor.g, seaColor.b]).flat(), 3));
  const sea = new THREE.Mesh(seaGeometry, seaMaterial);
  sea.position.y = SEA_PLANE_Y;
  sea.renderOrder = -61;
  group.add(sea);

  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const boxMaterial = createBoxMaterial();
  const total = file.boxes.length / BOX_STRIDE;
  const regionCount = Object.values(file.tiles).reduce((sum, [, count]) => sum + count, 0);
  const region = regionCount > 0 ? createBoxes(file, 0, regionCount, boxGeometry, boxMaterial) : null;
  if (region) group.add(region.mesh);

  // Bölge dışındaki kutular konumlarına göre parçalara ayrılır.
  const chunks = new Map<string, number[]>();
  for (let k = regionCount; k < total; k++) {
    const key = `${Math.floor(file.boxes[k * BOX_STRIDE]! / CHUNK)},${Math.floor(file.boxes[k * BOX_STRIDE + 1]! / CHUNK)}`;
    const list = chunks.get(key);
    if (list) list.push(k);
    else chunks.set(key, [k]);
  }
  for (const list of chunks.values()) {
    // Parçanın kutuları dosyada art arda değildir; geçici bir dosya görünümüyle aynı kurucu kullanılır.
    const boxes: number[] = [];
    for (const k of list) for (let f = 0; f < BOX_STRIDE; f++) boxes.push(file.boxes[k * BOX_STRIDE + f]!);
    group.add(createBoxes({ ...file, boxes }, 0, list.length, boxGeometry, boxMaterial).mesh);
  }

  const barriers = createBarriers(roadBarriers(file));
  if (barriers) group.add(barriers);
  const bridge = createBridge(file.bridge);
  if (bridge) group.add(bridge);
  scene.add(group);

  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  return {
    setTileLoaded(key, loaded) {
      const range = file.tiles[key];
      if (!range || !region) return;
      const [first, count] = range;
      const target = region.mesh.instanceMatrix.array as Float32Array;
      for (let k = first; k < first + count; k++) {
        if (loaded) target.set(hidden.elements, k * 16);
        else target.set(region.matrices.subarray(k * 16, k * 16 + 16), k * 16);
      }
      region.mesh.instanceMatrix.needsUpdate = true;
    },
    setSeaMaterial(material) {
      sea.material = material;
    },
  };
}
