import { ShapeUtils, Vector2 } from 'three';
import { clipPolygon, type Point } from '../map/build/geometry.ts';
import {
  CROSSING_STRIDE, decodeCover,
  HEIGHT_CELL, HEIGHT_CELLS, TILE_SIZE, TILE_UNIT, decodeHeights, heightSampler,
  type AreaKind, type Coords, type RoadKind, type Tile,
} from '../map/tileFormat.ts';
import { distanceToLine, heightAlongLine } from '../map/lineHeight.ts';
import { addRecoveryPoints } from './roadRecovery.ts';

/** Çizime hazır, birleştirilmiş üçgen verisi. Konumlar dünya koordinatındadır (m). */
export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  /**
   * Yalnızca bina ağında: cephe deseninin koordinatları. `u` duvar boyunca pencere aralığı,
   * `v` çatıdan aşağı doğru kat sayısıdır; penceresiz yüzeylerde tam sayıdır.
   */
  uvs?: Float32Array;
}

/** Çarpışma için üçgen ağı. */
export interface ColliderData {
  vertices: Float32Array;
  indices: Uint32Array;
}

/** Arazi çarpışması: karo kenarı boyunca `cells` hücreli yükseklik alanı. */
export interface TerrainCollider {
  cells: number;
  /** Fizik motorunun beklediği sırada (sütun sütun: önce z artar) yükseklikler (m). */
  heights: Float32Array;
}

export interface TileGeometry {
  key: string;
  /** Karonun dünya koordinatındaki merkezi (m). */
  centerX: number;
  centerZ: number;
  terrain: MeshData;
  terrainCollider: TerrainCollider;
  /** Deniz yüzeyi (0 m'de düz). */
  sea: MeshData | null;
  /** Araziye serilen katmanlar, alttan üste: alanlar, kaldırımlar, yollar. Sırayla üst üste boyanır. */
  areas: MeshData | null;
  pavements: MeshData | null;
  roads: MeshData | null;
  /** Binalar: pencereli cepheler ve çatılar. */
  buildings: MeshData | null;
  /** Köprü tabliyeleri, ayaklar ve rıhtım duvarları. */
  structures: MeshData | null;
  /** Köprü tabliyelerinin üstündeki şerit çizgileri; tabliyeden sonra, derinlik yazmadan boyanır. */
  deckMarks: MeshData | null;
  /** Ağaçlar: her biri için x, y, z ve ölçek. */
  trees: Float32Array;
  collider: ColliderData | null;
  /** Aracın geri konabileceği yol noktaları (`roadRecovery.ts` biçiminde). */
  recovery: Float32Array;
}

type Color = readonly [number, number, number];

const hex = (value: number): Color => {
  // sRGB'den doğrusal renge: tepe noktası renkleri doğrusal uzayda verilir.
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [channel((value >> 16) & 255), channel((value >> 8) & 255), channel(value & 255)];
};

const AREA_COLORS: Record<AreaKind, Color> = {
  sea: hex(0x2f6f9f),
  water: hex(0x3d7fae),
  forest: hex(0x3f6b3a),
  park: hex(0x6f9a4f),
  pitch: hex(0x5c9a52),
  plaza: hex(0xb9b2a2),
};
/** Alanların boyanma sırası: sonra gelen üstte kalır. */
const AREA_ORDER: readonly AreaKind[] = ['forest', 'park', 'pitch', 'plaza', 'water'];

const ROAD_COLORS: Record<RoadKind, Color> = {
  motorway: hex(0x36373b),
  primary: hex(0x393a3e),
  secondary: hex(0x3d3e42),
  tertiary: hex(0x414246),
  street: hex(0x45464a),
  service: hex(0x505156),
  pedestrian: hex(0xa39c8c),
  path: hex(0x9a9484),
};
/** Yolların boyanma sırası: önemli yol üstte kalır. */
const ROAD_ORDER: readonly RoadKind[] = ['path', 'pedestrian', 'service', 'street', 'tertiary', 'secondary', 'primary', 'motorway'];

const LAND_COLOR = hex(0x7b776f);
const SEABED_COLOR = hex(0x4a5d68);
/** Boş arazinin iki rengi: ot ve kuru toprak. */
const OPEN_GRASS = hex(0x5c8a3a);
const OPEN_EARTH = hex(0x7f8446);
/** Boş araziye serpilen ağaçların ızgara aralığı (m) ve bir hücrede ağaç çıkma olasılığı. */
const OPEN_TREE_SPACING = 13;
const OPEN_TREE_DENSITY = 0.3;
const PAVEMENT_COLOR = hex(0x8d8b86);
const TUNNEL_COLOR = hex(0x1b1c1e);
const LINE_COLOR = hex(0xd8d4c4);
const KERB_COLOR = hex(0xb5b2aa);
const QUAY_COLOR = hex(0x77756f);
const CONCRETE_COLOR = hex(0x8f8d88);
/** Köprü tabliyesinin kalınlığı (m). */
const DECK_THICKNESS = 0.9;
/** Köprü korkuluğunun tabliyeden yüksekliği (m). */
const RAILING_HEIGHT = 1;
/** Köprü ayakları arasındaki uzaklık (m). */
const PIER_SPACING = 28;
/** Tabliye zeminden en az bu kadar yüksekteyse altına ayak konur (m). */
const PIER_MIN_HEIGHT = 3.5;
/** Kaldırımın yolun her iki yanından taşma payı (m). */
const PAVEMENT_MARGIN = 1.8;
/** Bordürün yoldan taşan genişliği (m). */
const KERB_WIDTH = 0.25;
/** Şerit çizgisi çizilen en dar yol (m); daha darı tek şerit sayılır. */
const MARKING_MIN_WIDTH = 6;
/** Bir şeridin yaklaşık genişliği (m). */
const LANE_WIDTH = 3.5;
/** Şerit çizgisinin eni (m). */
const LINE_WIDTH = 0.15;
/** Kesik çizginin dolu ve boş uzunluğu (m). */
const DASH_LENGTH = 3;
const DASH_GAP = 6;
/** Cephede bir pencere aralığının yaklaşık eni ve bir katın yüksekliği (m). */
/** Yaya geçidi: çizgi eni ve aralığı (yolun eni boyunca), uzunluğu (yol boyunca), yol kenarından pay (m). */
const ZEBRA_STRIPE = 0.5;
const ZEBRA_GAP = 0.5;
const ZEBRA_LENGTH = 3;
const ZEBRA_MARGIN = 0.4;
/** Şerit çizgisi geçidin bu kadar gerisinde kesilir (m). */
const ZEBRA_CLEAR = 1.2;

const FACADE_BAY = 2.7;
export const FACADE_FLOOR = 3.1;
/** Bundan kısa duvara pencere konmaz (m). */
const FACADE_MIN_WALL = 2.2;
/** Ağaçların ızgara aralığı (m): ormanda sık, parkta seyrek. */
const FOREST_SPACING = 7;
const PARK_SPACING = 13;
/** Ağaç ile yol kenarı arasındaki en az uzaklık (m). */
const TREE_ROAD_CLEARANCE = 2.5;
/** Çarpışma duvarlarının zeminden yüksekliği; araç bundan yükseğe çıkamaz. */
const COLLIDER_HEIGHT = 6;
/** Duvarların zeminin altına inen kısmı: yamaçta altlarında boşluk kalmaz. */
const FOUNDATION = 1.5;
/** Serilen katmanların araziden yüksekliği (m). Küçük tutulur; asıl ayrımı çizim sırası yapar. */
const AREA_LIFT = 0.02;
const PAVEMENT_LIFT = 0.035;
const ROAD_LIFT = 0.05;
const LINE_LIFT = 0.06;
/** Köprü çizgilerinin tabliyeden yüksekliği (m). */
const DECK_LINE_LIFT = 0.03;
/** Serilen şekillerin araziyi izlemesi için en uzun kenar (m). */
const DRAPE_STEP = HEIGHT_CELL;

type Sampler = (x: number, z: number) => number;

const WALL_COLORS: readonly Color[] = [0xd8cdb8, 0xcfc4b0, 0xc9b79c, 0xbfb3a4, 0xd9d2c5, 0xb8a58c, 0xc4c0b8, 0xd4bfa6, 0xa9a29a, 0xe0d8cc].map(hex);
const ROOF_COLORS: readonly Color[] = [0x8c5a45, 0x7d4f3d, 0x6d6a66, 0x5d5b58, 0x94664f, 0x77736d].map(hex);

/** Büyüyebilen üçgen tamponu. */
class MeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];
  private uvs: number[] | null;

  constructor(withUvs = false) {
    this.uvs = withUvs ? [] : null;
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: Color, shade = 1): number {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.colors.push(color[0] * shade, color[1] * shade, color[2] * shade);
    this.uvs?.push(0, 0);
    return this.vertexCount - 1;
  }

  /** Bir tepe noktasının cephe koordinatını yazar. */
  setUv(index: number, u: number, v: number): void {
    if (!this.uvs) return;
    this.uvs[index * 2] = u;
    this.uvs[index * 2 + 1] = v;
  }

  /** Üçgeni, yüzü verilen yöne bakacak sarımla ekler. */
  triangle(a: number, b: number, c: number, nx: number, ny: number, nz: number): void {
    const p = this.positions;
    const ux = p[b * 3]! - p[a * 3]!, uy = p[b * 3 + 1]! - p[a * 3 + 1]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[a * 3]!, vy = p[c * 3 + 1]! - p[a * 3 + 1]!, vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
    const facing = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
    if (facing >= 0) this.indices.push(a, b, c);
    else this.indices.push(a, c, b);
  }

  build(): MeshData | null {
    if (this.indices.length === 0) return null;
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colors: new Float32Array(this.colors),
      indices: new Uint32Array(this.indices),
      ...(this.uvs ? { uvs: new Float32Array(this.uvs) } : {}),
    };
  }
}

/** Karo koordinatlarını dünya metresine çevirir: [x0, z0, x1, z1, ...]. */
function toWorld(coords: Coords, originX: number, originZ: number): number[] {
  const out = new Array<number>(coords.length);
  for (let i = 0; i < coords.length; i += 2) {
    out[i] = originX + coords[i]! * TILE_UNIT;
    out[i + 1] = originZ + coords[i + 1]! * TILE_UNIT;
  }
  return out;
}

/** Arazinin bir noktadaki yüzey normali. */
function terrainNormal(height: Sampler, x: number, z: number): [number, number, number] {
  const d = HEIGHT_CELL / 2;
  const nx = height(x - d, z) - height(x + d, z);
  const nz = height(x, z - d) - height(x, z + d);
  const ny = 2 * d;
  const length = Math.hypot(nx, ny, nz);
  return [nx / length, ny / length, nz / length];
}

/** Araziye oturan bir tepe noktası ekler. */
function draped(builder: MeshBuilder, height: Sampler, x: number, z: number, lift: number, color: Color): number {
  const [nx, ny, nz] = terrainNormal(height, x, z);
  return builder.vertex(x, height(x, z) + lift, z, nx, ny, nz, color);
}

/** Düz bir çokgeni sabit yükseklikte, yukarı bakan üçgenlerle doldurur. */
function fillFlat(builder: MeshBuilder, ring: readonly number[], y: number, color: Color): void {
  const contour: Vector2[] = [];
  for (let i = 0; i < ring.length; i += 2) contour.push(new Vector2(ring[i]!, ring[i + 1]!));
  const faces = ShapeUtils.triangulateShape(contour, []);
  const base = builder.vertexCount;
  for (const point of contour) builder.vertex(point.x, y, point.y, 0, 1, 0, color);
  for (const face of faces) builder.triangle(base + face[0]!, base + face[1]!, base + face[2]!, 0, 1, 0);
}

/**
 * Bir çokgeni araziye serer. Çokgen yükseklik ızgarasının hücrelerine bölünür; her parça kendi
 * hücresinin içinde kaldığı için arazinin altına girmez ya da üstünde asılı kalmaz.
 */
function drapePolygon(builder: MeshBuilder, height: Sampler, ring: readonly number[], lift: number, color: Color): void {
  const points: Point[] = [];
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const x = ring[i]!, z = ring[i + 1]!;
    points.push([x, z]);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  const firstI = Math.floor(minX / HEIGHT_CELL), lastI = Math.ceil(maxX / HEIGHT_CELL);
  const firstJ = Math.floor(minZ / HEIGHT_CELL), lastJ = Math.ceil(maxZ / HEIGHT_CELL);
  for (let j = firstJ; j < lastJ; j++) {
    // Önce satıra kırpmak, her hücrede bütün çokgeni yeniden dolaşmayı önler.
    const row = clipPolygon(points, { minX, maxX, minZ: j * HEIGHT_CELL, maxZ: (j + 1) * HEIGHT_CELL });
    if (row.length < 3) continue;
    for (let i = firstI; i < lastI; i++) {
      const piece = clipPolygon(row, { minX: i * HEIGHT_CELL, maxX: (i + 1) * HEIGHT_CELL, minZ: -Infinity, maxZ: Infinity });
      if (piece.length < 3) continue;
      const base = builder.vertexCount;
      for (const [x, z] of piece) draped(builder, height, x, z, lift, color);
      if (piece.length <= 4) {
        // Hücreye kırpılmış parça çoğu zaman dışbükeydir: yelpaze yeter.
        for (let k = 1; k + 1 < piece.length; k++) builder.triangle(base, base + k, base + k + 1, 0, 1, 0);
      } else {
        const faces = ShapeUtils.triangulateShape(piece.map(([x, z]) => new Vector2(x, z)), []);
        for (const face of faces) builder.triangle(base + face[0]!, base + face[1]!, base + face[2]!, 0, 1, 0);
      }
    }
  }
}

/** Çizgiyi en çok `step` aralıklı noktalara böler. */
function densify(line: readonly number[], step: number): number[] {
  const out: number[] = [line[0]!, line[1]!];
  for (let i = 2; i < line.length; i += 2) {
    const ax = line[i - 2]!, az = line[i - 1]!, bx = line[i]!, bz = line[i + 1]!;
    const pieces = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 1; k <= pieces; k++) out.push(ax + ((bx - ax) * k) / pieces, az + ((bz - az) * k) / pieces);
  }
  return out;
}

/**
 * Orta çizgi boyunca araziye oturan bir şerit döşer. Köşelerde kenarlar birleştirilir, uçlar
 * yuvarlatılır; böylece kavşakta buluşan yollar arasında boşluk kalmaz.
 */
function fillRibbon(builder: MeshBuilder, height: Sampler, source: readonly number[], width: number, lift: number, color: Color, caps = true): void {
  const line = densify(source, DRAPE_STEP);
  const count = line.length / 2;
  if (count < 2) return;
  const half = width / 2;
  // Geniş yollarda ortaya da nokta konur; şerit enine de araziyi izler.
  const across = width > DRAPE_STEP ? 3 : 2;
  const base = builder.vertexCount;
  for (let i = 0; i < count; i++) {
    const x = line[i * 2]!, z = line[i * 2 + 1]!;
    // Önceki ve sonraki parçanın yönleri; uçlarda tek parça kullanılır.
    let ax = 0, az = 0, bx = 0, bz = 0;
    if (i > 0) {
      ax = x - line[i * 2 - 2]!; az = z - line[i * 2 - 1]!;
      const length = Math.hypot(ax, az) || 1; ax /= length; az /= length;
    }
    if (i < count - 1) {
      bx = line[i * 2 + 2]! - x; bz = line[i * 2 + 3]! - z;
      const length = Math.hypot(bx, bz) || 1; bx /= length; bz /= length;
    }
    if (i === 0) { ax = bx; az = bz; }
    if (i === count - 1) { bx = ax; bz = az; }
    // İki yönün açıortayına dik: köşede şerit genişliğini korumak için uzatılır (en çok 2 kat).
    let nx = -(az + bz), nz = ax + bx;
    const length = Math.hypot(nx, nz);
    if (length < 1e-6) { nx = -az; nz = ax; } else { nx /= length; nz /= length; }
    const cos = nx * -az + nz * ax;
    const scale = half / Math.max(0.5, cos);
    for (let k = 0; k < across; k++) {
      const side = 1 - (2 * k) / (across - 1);
      draped(builder, height, x + nx * scale * side, z + nz * scale * side, lift, color);
    }
    if (i > 0) {
      for (let k = 0; k + 1 < across; k++) {
        const a = base + (i - 1) * across + k;
        builder.triangle(a, a + 1, a + across, 0, 1, 0);
        builder.triangle(a + 1, a + across + 1, a + across, 0, 1, 0);
      }
    }
  }
  if (!caps) return;
  for (const end of [0, count - 1]) {
    const cx = line[end * 2]!, cz = line[end * 2 + 1]!;
    const center = draped(builder, height, cx, cz, lift, color);
    const SEGMENTS = 10;
    const first = builder.vertexCount;
    for (let s = 0; s < SEGMENTS; s++) {
      const angle = (s / SEGMENTS) * Math.PI * 2;
      draped(builder, height, cx + Math.cos(angle) * half, cz + Math.sin(angle) * half, lift, color);
    }
    for (let s = 0; s < SEGMENTS; s++) builder.triangle(center, first + s, first + ((s + 1) % SEGMENTS), 0, 1, 0);
  }
}

/**
 * Çizginin her parçasına dışa bakan dik bir duvar ekler. Kapalı halka saat yönünün tersine
 * verilmelidir. `bottoms` ve `tops` her nokta için duvarın alt ve üst yüksekliğidir.
 */
function addWalls(builder: MeshBuilder, ring: readonly number[], bottoms: readonly number[], tops: readonly number[], color: Color, closed: boolean, facade = false): void {
  const count = ring.length / 2;
  const edges = closed ? count : count - 1;
  for (let i = 0; i < edges; i++) {
    const j = (i + 1) % count;
    const ax = ring[i * 2]!, az = ring[i * 2 + 1]!;
    const bx = ring[j * 2]!, bz = ring[j * 2 + 1]!;
    const dx = bx - ax, dz = bz - az;
    const length = Math.hypot(dx, dz);
    if (length < 1e-4) continue;
    const nx = dz / length, nz = -dx / length;
    // Alt kenar hafif koyu: zemine yakın yüzeylere ucuz bir gölge hissi verir.
    const a0 = builder.vertex(ax, bottoms[i]!, az, nx, 0, nz, color, 0.78);
    const b0 = builder.vertex(bx, bottoms[j]!, bz, nx, 0, nz, color, 0.78);
    const b1 = builder.vertex(bx, tops[j]!, bz, nx, 0, nz, color);
    const a1 = builder.vertex(ax, tops[i]!, az, nx, 0, nz, color);
    builder.triangle(a0, b0, b1, nx, 0, nz);
    builder.triangle(a0, b1, a1, nx, 0, nz);
    if (!facade) continue;
    // Pencere aralıkları duvara tam sığar; kısa duvarda `u` sabit kalır ve pencere çıkmaz.
    const bays = length < FACADE_MIN_WALL ? 0 : Math.max(1, Math.round(length / FACADE_BAY));
    const va = (bottoms[i]! - tops[i]!) / FACADE_FLOOR, vb = (bottoms[j]! - tops[j]!) / FACADE_FLOOR;
    builder.setUv(a0, 0, va);
    builder.setUv(b0, bays, vb);
    builder.setUv(b1, bays, 0);
    builder.setUv(a1, 0, 0);
  }
}

/** Çarpışma ağına, bir çizginin her parçası için dik bir dörtgen ekler. */
function addColliderWalls(vertices: number[], indices: number[], line: readonly number[], bottoms: readonly number[], tops: readonly number[], closed: boolean): void {
  const count = line.length / 2;
  const edges = closed ? count : count - 1;
  for (let i = 0; i < edges; i++) {
    const j = (i + 1) % count;
    const base = vertices.length / 3;
    vertices.push(
      line[i * 2]!, bottoms[i]!, line[i * 2 + 1]!,
      line[j * 2]!, bottoms[j]!, line[j * 2 + 1]!,
      line[j * 2]!, tops[j]!, line[j * 2 + 1]!,
      line[i * 2]!, tops[i]!, line[i * 2 + 1]!,
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

interface DeckContext {
  /** Arazi yüksekliği. */
  ground: Sampler;
  /** Karodaki diğer köprüler: birleştikleri yerde korkuluk konmaz. */
  otherDecks: readonly { line: readonly number[]; half: number }[];
  /** Zemindeki yollar: üstlerine ayak konmaz. */
  groundRoads: readonly { line: readonly number[]; half: number }[];
  colliderVertices: number[];
  colliderIndices: number[];
}

/**
 * Köprü tabliyesini kurar: üst ve alt yüz, yan yüzler, korkuluklar ve ayaklar. Tabliye araziden
 * bağımsızdır; yüksekliği orta çizginin köşelerindeki değerlerden (`elevations`, m) okunur.
 * Üst yüz ve korkuluklar çarpışma ağına da eklenir.
 */
function addDeck(builder: MeshBuilder, source: readonly number[], elevations: readonly number[], width: number, surface: Color, context: DeckContext): void {
  const line = densify(source, 6);
  const count = line.length / 2;
  if (count < 2) return;
  const half = width / 2;
  const left: number[] = [];
  const right: number[] = [];
  const tops: number[] = [];
  for (let i = 0; i < count; i++) {
    const x = line[i * 2]!, z = line[i * 2 + 1]!;
    const a = Math.max(0, i - 1), b = Math.min(count - 1, i + 1);
    let dx = line[b * 2]! - line[a * 2]!, dz = line[b * 2 + 1]! - line[a * 2 + 1]!;
    const length = Math.hypot(dx, dz) || 1;
    dx /= length; dz /= length;
    left.push(x - dz * half, z + dx * half);
    right.push(x + dz * half, z - dx * half);
    tops.push(heightAlongLine(source, elevations, x, z));
  }
  const bottoms = tops.map((top) => top - DECK_THICKNESS);

  // Üst ve alt yüz.
  const base = builder.vertexCount;
  for (let i = 0; i < count; i++) {
    builder.vertex(left[i * 2]!, tops[i]!, left[i * 2 + 1]!, 0, 1, 0, surface);
    builder.vertex(right[i * 2]!, tops[i]!, right[i * 2 + 1]!, 0, 1, 0, surface);
    builder.vertex(left[i * 2]!, bottoms[i]!, left[i * 2 + 1]!, 0, -1, 0, CONCRETE_COLOR, 0.6);
    builder.vertex(right[i * 2]!, bottoms[i]!, right[i * 2 + 1]!, 0, -1, 0, CONCRETE_COLOR, 0.6);
  }
  for (let i = 0; i + 1 < count; i++) {
    const a = base + i * 4, b = a + 4;
    builder.triangle(a, a + 1, b, 0, 1, 0);
    builder.triangle(a + 1, b + 1, b, 0, 1, 0);
    builder.triangle(a + 2, a + 3, b + 2, 0, -1, 0);
    builder.triangle(a + 3, b + 3, b + 2, 0, -1, 0);
    const first = context.colliderVertices.length / 3;
    context.colliderVertices.push(
      left[i * 2]!, tops[i]!, left[i * 2 + 1]!, right[i * 2]!, tops[i]!, right[i * 2 + 1]!,
      right[i * 2 + 2]!, tops[i + 1]!, right[i * 2 + 3]!, left[i * 2 + 2]!, tops[i + 1]!, left[i * 2 + 3]!,
    );
    context.colliderIndices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  // Yan yüzler ve korkuluklar, parça parça: başka bir köprünün birleştiği yerde açık bırakılır.
  const joins = (x: number, z: number) => context.otherDecks.some((other) => distanceToLine(other.line, x, z) < other.half - 0.3);
  for (const edge of [left, right]) {
    for (let i = 0; i + 1 < count; i++) {
      const piece = [edge[i * 2]!, edge[i * 2 + 1]!, edge[i * 2 + 2]!, edge[i * 2 + 3]!];
      if (joins((piece[0]! + piece[2]!) / 2, (piece[1]! + piece[3]!) / 2)) continue;
      const low = [bottoms[i]!, bottoms[i + 1]!];
      const high = [tops[i]! + RAILING_HEIGHT, tops[i + 1]! + RAILING_HEIGHT];
      const back = [piece[2]!, piece[3]!, piece[0]!, piece[1]!];
      addWalls(builder, piece, low, high, CONCRETE_COLOR, false);
      addWalls(builder, back, [low[1]!, low[0]!], [high[1]!, high[0]!], CONCRETE_COLOR, false);
      addColliderWalls(context.colliderVertices, context.colliderIndices, piece, low, [high[0]! + 0.5, high[1]! + 0.5], false);
    }
  }

  // Ayaklar: tabliye zeminden yeterince yüksekteyse ve altında yol yoksa.
  const size = Math.min(1.4, width * 0.35) / 2;
  let travelled = PIER_SPACING / 2;
  for (let i = 1; i < count; i++) {
    travelled += Math.hypot(line[i * 2]! - line[i * 2 - 2]!, line[i * 2 + 1]! - line[i * 2 - 1]!);
    if (travelled < PIER_SPACING) continue;
    const x = line[i * 2]!, z = line[i * 2 + 1]!;
    const foot = context.ground(x, z);
    if (bottoms[i]! - foot < PIER_MIN_HEIGHT - DECK_THICKNESS) continue;
    if (context.groundRoads.some((road) => distanceToLine(road.line, x, z) < road.half + size + 1)) continue;
    travelled = 0;
    const ring = [x - size, z - size, x + size, z - size, x + size, z + size, x - size, z + size];
    const low = new Array<number>(4).fill(foot - FOUNDATION);
    const high = new Array<number>(4).fill(bottoms[i]!);
    addWalls(builder, ring, low, high, CONCRETE_COLOR, true);
    addColliderWalls(context.colliderVertices, context.colliderIndices, ring, low, high, true);
  }
}

/** Çizgiyi yana kaydırır; köşelerde iki parçanın açıortayı kullanılır. */
export function offsetLine(line: readonly number[], offset: number): number[] {
  const count = line.length / 2;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1), b = Math.min(count - 1, i + 1);
    let ax = line[i * 2]! - line[a * 2]!, az = line[i * 2 + 1]! - line[a * 2 + 1]!;
    let bx = line[b * 2]! - line[i * 2]!, bz = line[b * 2 + 1]! - line[i * 2 + 1]!;
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la > 1e-6) { ax /= la; az /= la; } else { ax = bx / (lb || 1); az = bz / (lb || 1); }
    if (lb > 1e-6) { bx /= lb; bz /= lb; } else { bx = ax; bz = az; }
    let nx = -(az + bz), nz = ax + bx;
    const length = Math.hypot(nx, nz);
    if (length < 1e-6) { nx = -az; nz = ax; } else { nx /= length; nz /= length; }
    const scale = offset / Math.max(0.5, nx * -az + nz * ax);
    out.push(line[i * 2]! + nx * scale, line[i * 2 + 1]! + nz * scale);
  }
  return out;
}

/**
 * Çizgiyi boyunca `length` uzunluğunda parçalara ayırır, parçalar arasında `gap` kadar boşluk
 * bırakır. Parçalar ara köşeleri korur.
 */
export function splitLine(line: readonly number[], length: number, gap: number): number[][] {
  const pieces: number[][] = [];
  let current: number[] | null = null;
  // Döngünün başı çizginin ortasına göre değil başına göre hizalanır: yarım boşlukla başlar.
  let position = -gap / 2;
  const period = length + gap;
  for (let i = 0; i + 2 < line.length; i += 2) {
    const ax = line[i]!, az = line[i + 1]!, bx = line[i + 2]!, bz = line[i + 3]!;
    const segment = Math.hypot(bx - ax, bz - az);
    if (segment < 1e-6) continue;
    let done = 0;
    while (done < segment - 1e-9) {
      const phase = ((position % period) + period) % period;
      const drawing = phase < length - 1e-9;
      const step = Math.min(segment - done, (drawing ? length : period) - phase);
      const t0 = done / segment, t1 = (done + step) / segment;
      if (drawing) {
        if (!current) current = [ax + (bx - ax) * t0, az + (bz - az) * t0];
        current.push(ax + (bx - ax) * t1, az + (bz - az) * t1);
        if (phase + step >= length - 1e-9) { pieces.push(current); current = null; }
      }
      done += step;
      position += step;
    }
  }
  if (current && current.length >= 4) pieces.push(current);
  return pieces;
}

/** Yolun şerit sayısı: genişliğinden kestirilir. */
export function laneCount(width: number): number {
  return width < MARKING_MIN_WIDTH ? 1 : Math.max(2, Math.round(width / LANE_WIDTH));
}

/**
 * Yolun şerit çizgilerini döşer: şeritler arasında kesik çizgi, dört ve daha çok şeritli yolun
 * ortasında ve ana yolların kenarında düz çizgi. `blocked` başka bir yolun içinde kalan yerleri
 * bildirir; kavşakta çizgi kesilir.
 */
function addMarkings(
  builder: MeshBuilder, surface: Sampler, line: readonly number[], kind: RoadKind, width: number, lift: number,
  blocked: (x: number, z: number) => boolean,
): void {
  const lanes = laneCount(width);
  const lines: { offset: number; solid: boolean }[] = [];
  const lane = (width - 0.6) / lanes;
  for (let k = 1; k < lanes; k++) {
    const offset = (k - lanes / 2) * lane;
    lines.push({ offset, solid: lanes >= 4 && Math.abs(offset) < 0.01 });
  }
  if (kind === 'motorway' || kind === 'primary') lines.push({ offset: width / 2 - 0.3, solid: true }, { offset: -(width / 2 - 0.3), solid: true });
  for (const { offset, solid } of lines) {
    const shifted = Math.abs(offset) < 0.01 ? line : offsetLine(line, offset);
    const pieces = solid ? splitLine(shifted, DRAPE_STEP, 0) : splitLine(shifted, DASH_LENGTH, DASH_GAP);
    for (const piece of pieces) {
      const last = piece.length - 2;
      if (blocked((piece[0]! + piece[last]!) / 2, (piece[1]! + piece[last + 1]!) / 2)) continue;
      fillRibbon(builder, surface, piece, LINE_WIDTH, lift, LINE_COLOR, false);
    }
  }
}

/** Noktanın çokgenin içinde olup olmadığı. */
function insideRing(ring: readonly number[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const az = ring[i + 1]!, bz = ring[j + 1]!;
    if (az > z !== bz > z && x < ((ring[j]! - ring[i]!) * (z - az)) / (bz - az) + ring[i]!) inside = !inside;
  }
  return inside;
}

interface Bounded {
  ring: readonly number[];
  minX: number; minZ: number; maxX: number; maxZ: number;
}

function bounded(ring: readonly number[], margin = 0): Bounded {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    minX = Math.min(minX, ring[i]!); maxX = Math.max(maxX, ring[i]!);
    minZ = Math.min(minZ, ring[i + 1]!); maxZ = Math.max(maxZ, ring[i + 1]!);
  }
  return { ring, minX: minX - margin, minZ: minZ - margin, maxX: maxX + margin, maxZ: maxZ + margin };
}

const within = (box: Bounded, x: number, z: number) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ;

/** Izgara hücresine bağlı, 0 ile 1 arasında sabit bir sayı: aynı hücre her zaman aynı ağacı verir. */
function cellRandom(i: number, j: number, salt: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(salt, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Bir yeşil alana ağaç serper: dünya ızgarasının her hücresine, hücre içinde kaydırılmış en çok
 * bir ağaç. Izgara dünyaya bağlı olduğu için komşu karolarda ağaçlar üst üste gelmez.
 */
function scatterTrees(out: number[], height: Sampler, area: Bounded, spacing: number, density: number, free: (x: number, z: number) => boolean): void {
  const firstI = Math.floor(area.minX / spacing), lastI = Math.floor(area.maxX / spacing);
  const firstJ = Math.floor(area.minZ / spacing), lastJ = Math.floor(area.maxZ / spacing);
  for (let j = firstJ; j <= lastJ; j++) {
    for (let i = firstI; i <= lastI; i++) {
      if (cellRandom(i, j, spacing) >= density) continue;
      const x = (i + 0.15 + 0.7 * cellRandom(i, j, spacing + 1)) * spacing;
      const z = (j + 0.15 + 0.7 * cellRandom(i, j, spacing + 2)) * spacing;
      if (!insideRing(area.ring, x, z) || !free(x, z)) continue;
      const y = height(x, z);
      // Deniz kıyısındaki ıslak zemine ağaç konmaz.
      if (y < 0.5) continue;
      out.push(x, y, z, 0.75 + 0.6 * cellRandom(i, j, spacing + 3));
    }
  }
}

/** Karonun arazi yüzeyi: her hücre iki üçgen. Deniz tabanı koyu renklidir. */
function buildTerrain(builder: MeshBuilder, height: Sampler, cover: Float32Array, originX: number, originZ: number): void {
  const nodes = HEIGHT_CELLS + 1;
  for (let j = 0; j < nodes; j++) {
    for (let i = 0; i < nodes; i++) {
      const x = originX + i * HEIGHT_CELL;
      const z = originZ + j * HEIGHT_CELL;
      if (height(x, z) < 0) {
        draped(builder, height, x, z, 0, SEABED_COLOR);
        continue;
      }
      // Boş arazi: ot ve kuru toprak, iri lekeler hâlinde. Şehir zeminine yaklaştıkça betona döner.
      const open = cover[j * nodes + i]!;
      const patch = 0.5 + 0.5 * Math.sin(x * 0.031 + Math.sin(z * 0.027) * 2.1) * Math.cos(z * 0.036 + Math.sin(x * 0.022) * 1.7);
      const dry = Math.min(1, Math.max(0, patch * 0.8 + 0.4 * (cellRandom(Math.round(x / HEIGHT_CELL), Math.round(z / HEIGHT_CELL), 17) - 0.5)));
      const wild: Color = [
        OPEN_GRASS[0] + (OPEN_EARTH[0] - OPEN_GRASS[0]) * dry,
        OPEN_GRASS[1] + (OPEN_EARTH[1] - OPEN_GRASS[1]) * dry,
        OPEN_GRASS[2] + (OPEN_EARTH[2] - OPEN_GRASS[2]) * dry,
      ];
      draped(builder, height, x, z, 0, [
        LAND_COLOR[0] + (wild[0] - LAND_COLOR[0]) * open,
        LAND_COLOR[1] + (wild[1] - LAND_COLOR[1]) * open,
        LAND_COLOR[2] + (wild[2] - LAND_COLOR[2]) * open,
      ]);
    }
  }
  for (let j = 0; j < HEIGHT_CELLS; j++) {
    for (let i = 0; i < HEIGHT_CELLS; i++) {
      const a = j * nodes + i;
      builder.triangle(a, a + nodes, a + 1, 0, 1, 0);
      builder.triangle(a + 1, a + nodes, a + nodes + 1, 0, 1, 0);
    }
  }
}

/** Köprü yolunun tabliye yükseklikleri (m); köprü değilse `null`. */
function deckElevations(road: Tile['roads'][number]): number[] | null {
  return road.e && road.e.length === road.p.length / 2 ? road.e.map((value) => value / 100) : null;
}

/**
 * Bir karonun verisinden çizim ve çarpışma geometrisini üretir.
 * Arazi yükseklik ızgarasından kurulur; alanlar, kaldırımlar ve yollar araziye serilir. Serilen
 * katmanlar çizimde derinlik yazmadan sırayla boyanır, bu yüzden üst üste binince titreşmez.
 */
interface Zebra { x: number; z: number; fx: number; fz: number; width: number; setback: number }

function decodeCrossings(tile: Tile, originX: number, originZ: number): Zebra[] {
  const out: Zebra[] = [];
  const c = tile.c ?? [];
  for (let i = 0; i + CROSSING_STRIDE <= c.length; i += CROSSING_STRIDE) {
    const yaw = c[i + 2]! / 100;
    out.push({
      x: originX + c[i]! * TILE_UNIT, z: originZ + c[i + 1]! * TILE_UNIT,
      fx: Math.sin(yaw), fz: Math.cos(yaw), width: c[i + 3]! / 10, setback: c[i + 4]! / 10,
    });
  }
  return out;
}

/** Nokta bir geçidin üstünde ya da geçitle kavşak arasında mı: orada şerit çizgisi çizilmez. */
function onCrossing(zebras: readonly Zebra[], x: number, z: number): boolean {
  for (const zebra of zebras) {
    const dx = x - zebra.x, dz = z - zebra.z;
    const along = dx * zebra.fx + dz * zebra.fz;
    if (along < -(ZEBRA_LENGTH / 2 + ZEBRA_CLEAR) || along > zebra.setback) continue;
    if (Math.abs(dx * zebra.fz - dz * zebra.fx) < zebra.width / 2 + 0.2) return true;
  }
  return false;
}

/** Yaya geçidinin çizgilerini döşer: yolun eni boyunca dizilmiş, yol yönünde uzanan şeritler. */
function addZebra(builder: MeshBuilder, height: Sampler, zebra: Zebra): void {
  const span = zebra.width - ZEBRA_MARGIN * 2;
  const count = Math.max(2, Math.floor((span + ZEBRA_GAP) / (ZEBRA_STRIPE + ZEBRA_GAP)));
  const used = count * ZEBRA_STRIPE + (count - 1) * ZEBRA_GAP;
  // Yola dik eksen.
  const sx = zebra.fz, sz = -zebra.fx;
  for (let k = 0; k < count; k++) {
    const side = -used / 2 + ZEBRA_STRIPE / 2 + k * (ZEBRA_STRIPE + ZEBRA_GAP);
    const cx = zebra.x + sx * side, cz = zebra.z + sz * side;
    const half = ZEBRA_LENGTH / 2;
    fillRibbon(builder, height, [cx - zebra.fx * half, cz - zebra.fz * half, cx + zebra.fx * half, cz + zebra.fz * half], ZEBRA_STRIPE, LINE_LIFT, LINE_COLOR, false);
  }
}

export function buildTileGeometry(tile: Tile, key: string): TileGeometry {
  const originX = tile.x * TILE_SIZE;
  const originZ = tile.z * TILE_SIZE;
  const height = heightSampler(tile.x, tile.z, decodeHeights(tile.h));

  const terrain = new MeshBuilder();
  const cover = decodeCover(tile.g);
  buildTerrain(terrain, height, cover, originX, originZ);

  // Fizik motoru yükseklikleri sütun sütun bekler: dizin = sütun (x) · (hücre + 1) + satır (z).
  const nodes = HEIGHT_CELLS + 1;
  const colliderHeights = new Float32Array(nodes * nodes);
  for (let i = 0; i < nodes; i++) {
    for (let j = 0; j < nodes; j++) {
      colliderHeights[i * nodes + j] = height(originX + i * HEIGHT_CELL, originZ + j * HEIGHT_CELL);
    }
  }

  const sea = new MeshBuilder();
  const areas = new MeshBuilder();
  for (const area of tile.areas) {
    if (area.k === 'sea') fillFlat(sea, toWorld(area.p, originX, originZ), 0, AREA_COLORS.sea);
  }
  for (const kind of AREA_ORDER) {
    for (const area of tile.areas) {
      if (area.k === kind) drapePolygon(areas, height, toWorld(area.p, originX, originZ), AREA_LIFT, AREA_COLORS[kind]);
    }
  }

  const roadLines = tile.roads.map((road) => ({ road, line: toWorld(road.p, originX, originZ) }));
  // Araç kurtarılırken konacağı noktalar: araç yolları, tüneller hariç.
  const recovery: number[] = [];
  for (const { road, line } of roadLines) {
    if (road.k === 'pedestrian' || road.k === 'path' || road.t) continue;
    const elevations = deckElevations(road);
    const surface: Sampler = elevations ? (x, z) => heightAlongLine(line, elevations, x, z) : height;
    addRecoveryPoints(recovery, densify(line, DRAPE_STEP), surface);
  }

  const pavements = new MeshBuilder();
  for (const { road, line } of roadLines) {
    const drivable = road.k !== 'pedestrian' && road.k !== 'path' && road.k !== 'motorway' && road.k !== 'service';
    if (drivable && !road.t && !road.e) fillRibbon(pavements, height, line, road.w + PAVEMENT_MARGIN * 2, PAVEMENT_LIFT, PAVEMENT_COLOR);
  }
  // Bordür: yolun iki yanında açık renkli ince kenar. Ortası yol katmanının altında kalır.
  for (const { road, line } of roadLines) {
    const drivable = road.k !== 'pedestrian' && road.k !== 'path' && road.k !== 'motorway' && road.k !== 'service';
    if (drivable && !road.t && !road.e) fillRibbon(pavements, height, line, road.w + KERB_WIDTH * 2, PAVEMENT_LIFT, KERB_COLOR);
  }

  const roads = new MeshBuilder();
  for (const kind of ROAD_ORDER) {
    for (const { road, line } of roadLines) {
      if (road.k === kind && !road.e) fillRibbon(roads, height, line, road.w, ROAD_LIFT, road.t ? TUNNEL_COLOR : ROAD_COLORS[kind]);
    }
  }
  // Şerit çizgileri: zemindeki yollarda yol katmanına, köprülerde ayrı bir ağa.
  const deckMarks = new MeshBuilder();
  const zebras = decodeCrossings(tile, originX, originZ);
  for (const zebra of zebras) addZebra(roads, height, zebra);
  const carRoads = roadLines
    .filter(({ road }) => road.k !== 'pedestrian' && road.k !== 'path' && !road.t)
    .map((entry) => ({ ...entry, box: bounded(entry.line, entry.road.w / 2 + 0.3) }));
  for (const entry of carRoads) {
    const { road, line } = entry;
    if (road.k === 'service' || road.w < MARKING_MIN_WIDTH) continue;
    // Aynı düzeydeki başka bir yolun içinde kalan çizgi çizilmez.
    const blocked = (x: number, z: number) =>
      (!road.e && onCrossing(zebras, x, z)) || carRoads.some((other) => other !== entry && !other.road.e === !road.e && within(other.box, x, z) && distanceToLine(other.line, x, z) < other.road.w / 2 + 0.3);
    const elevations = deckElevations(road);
    if (elevations) addMarkings(deckMarks, (x, z) => heightAlongLine(line, elevations, x, z), line, road.k, road.w, DECK_LINE_LIFT, blocked);
    else addMarkings(roads, height, line, road.k, road.w, LINE_LIFT, blocked);
  }

  const buildings = new MeshBuilder(true);
  const structures = new MeshBuilder();
  const colliderVertices: number[] = [];
  const colliderIndices: number[] = [];
  for (const building of tile.buildings) {
    const ring = toWorld(building.p, originX, originZ);
    const count = ring.length / 2;
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < count; i++) {
      const ground = height(ring[i * 2]!, ring[i * 2 + 1]!);
      low = Math.min(low, ground);
      high = Math.max(high, ground);
    }
    // Yamaçtaki bina, en alçak köşesinin altından başlar; çatısı düzdür.
    const top = Math.max((low + high) / 2 + building.h, high + 2.5);
    const wall = WALL_COLORS[building.s % WALL_COLORS.length]!;
    const roof = ROOF_COLORS[Math.floor(building.s / 10) % ROOF_COLORS.length]!;
    const bottoms = new Array<number>(count).fill(low - FOUNDATION);
    addWalls(buildings, ring, bottoms, new Array<number>(count).fill(top), wall, true, true);
    fillFlat(buildings, ring, top, roof);
    addColliderWalls(colliderVertices, colliderIndices, ring, bottoms, new Array<number>(count).fill(Math.min(top, high + COLLIDER_HEIGHT)), true);
  }
  // Köprüler: tabliye araziden bağımsız kurulur, üstünde sürülür.
  const deckRoads = roadLines.filter(({ road }) => road.e);
  const groundRoads = roadLines.filter(({ road }) => !road.e && !road.t && road.k !== 'path').map(({ road, line }) => ({ line, half: road.w / 2 }));
  for (const { road, line } of deckRoads) {
    addDeck(structures, line, deckElevations(road)!, road.w, ROAD_COLORS[road.k], {
      ground: height,
      otherDecks: deckRoads.filter((other) => other.road !== road).map((other) => ({ line: other.line, half: other.road.w / 2 })),
      groundRoads,
      colliderVertices,
      colliderIndices,
    });
  }
  for (const barrier of tile.barriers) {
    const line = densify(toWorld(barrier.p, originX, originZ), DRAPE_STEP);
    const grounds: number[] = [];
    // Rıhtım duvarı deniz tabanına değil, kıyı yüksekliğine göre durur.
    for (let i = 0; i < line.length; i += 2) grounds.push(Math.max(0, height(line[i]!, line[i + 1]!)));
    const bottoms = grounds.map((ground) => ground - FOUNDATION - 1);
    const tops = grounds.map((ground) => ground + barrier.h);
    // Görünür duvar: iki yüzü de çizilsin diye çizgi iki yönde eklenir.
    addWalls(structures, line, bottoms, tops, QUAY_COLOR, false);
    const reversed: number[] = [];
    for (let i = line.length - 2; i >= 0; i -= 2) reversed.push(line[i]!, line[i + 1]!);
    addWalls(structures, reversed, [...bottoms].reverse(), [...tops].reverse(), QUAY_COLOR, false);
    addColliderWalls(colliderVertices, colliderIndices, line, bottoms, grounds.map((ground) => ground + Math.max(barrier.h, 1.5)), false);
  }

  // Ağaçlar: orman ve parklara, yol, bina ve başka alanların dışına.
  const trees: number[] = [];
  const treeRoads = roadLines.map(({ road, line }) => ({ line, reach: road.w / 2 + TREE_ROAD_CLEARANCE, box: bounded(line, road.w / 2 + TREE_ROAD_CLEARANCE) }));
  const solids = [
    ...tile.buildings.map((building) => bounded(toWorld(building.p, originX, originZ), 1.5)),
    ...tile.areas.filter((area) => area.k === 'pitch' || area.k === 'plaza' || area.k === 'water' || area.k === 'sea').map((area) => bounded(toWorld(area.p, originX, originZ))),
  ];
  const free = (x: number, z: number) =>
    !treeRoads.some((road) => within(road.box, x, z) && distanceToLine(road.line, x, z) < road.reach) &&
    !solids.some((solid) => within(solid, x, z) && insideRing(solid.ring, x, z));
  for (const area of tile.areas) {
    if (area.k === 'forest') scatterTrees(trees, height, bounded(toWorld(area.p, originX, originZ)), FOREST_SPACING, 0.85, free);
    else if (area.k === 'park') scatterTrees(trees, height, bounded(toWorld(area.p, originX, originZ)), PARK_SPACING, 0.6, free);
  }

  // Boş arazide seyrek ağaçlar: yalnızca tümüyle açık zeminde ve yeşil alanların dışında (orada zaten var).
  const greens = tile.areas.filter((area) => area.k === 'forest' || area.k === 'park').map((area) => bounded(toWorld(area.p, originX, originZ)));
  const coverAt = (x: number, z: number) => {
    const i = Math.min(HEIGHT_CELLS, Math.max(0, Math.round((x - originX) / HEIGHT_CELL)));
    const j = Math.min(HEIGHT_CELLS, Math.max(0, Math.round((z - originZ) / HEIGHT_CELL)));
    return cover[j * (HEIGHT_CELLS + 1) + i]!;
  };
  const wholeTile = bounded([originX, originZ, originX + TILE_SIZE, originZ, originX + TILE_SIZE, originZ + TILE_SIZE, originX, originZ + TILE_SIZE]);
  scatterTrees(trees, height, wholeTile, OPEN_TREE_SPACING, OPEN_TREE_DENSITY, (x, z) =>
    coverAt(x, z) > 0.8 && free(x, z) && !greens.some((green) => within(green, x, z) && insideRing(green.ring, x, z)));

  return {
    key,
    centerX: originX + TILE_SIZE / 2,
    centerZ: originZ + TILE_SIZE / 2,
    terrain: terrain.build()!,
    terrainCollider: { cells: HEIGHT_CELLS, heights: colliderHeights },
    sea: sea.build(),
    areas: areas.build(),
    pavements: pavements.build(),
    roads: roads.build(),
    buildings: buildings.build(),
    structures: structures.build(),
    deckMarks: deckMarks.build(),
    trees: new Float32Array(trees),
    collider: colliderIndices.length
      ? { vertices: new Float32Array(colliderVertices), indices: new Uint32Array(colliderIndices) }
      : null,
    recovery: new Float32Array(recovery),
  };
}

/** Bir karo geometrisindeki, iş parçacıkları arasında kopyalanmadan taşınabilen tamponlar. */
export function transferables(geometry: TileGeometry): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [geometry.terrainCollider.heights.buffer as ArrayBuffer, geometry.recovery.buffer as ArrayBuffer, geometry.trees.buffer as ArrayBuffer];
  for (const mesh of [geometry.terrain, geometry.sea, geometry.areas, geometry.pavements, geometry.roads, geometry.buildings, geometry.structures, geometry.deckMarks]) {
    if (mesh?.uvs) buffers.push(mesh.uvs.buffer as ArrayBuffer);
    if (mesh) buffers.push(mesh.positions.buffer as ArrayBuffer, mesh.normals.buffer as ArrayBuffer, mesh.colors.buffer as ArrayBuffer, mesh.indices.buffer as ArrayBuffer);
  }
  if (geometry.collider) buffers.push(geometry.collider.vertices.buffer as ArrayBuffer, geometry.collider.indices.buffer as ArrayBuffer);
  return buffers;
}
