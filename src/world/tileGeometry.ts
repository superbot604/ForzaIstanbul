import { ShapeUtils, Vector2 } from 'three';
import { clipPolygon, type Point } from '../map/build/geometry.ts';
import {
  CROSSING_STRIDE, PROP_STRIDE, decodeCover,
  HEIGHT_CELL, HEIGHT_CELLS, TILE_SIZE, TILE_UNIT, decodeHeights, heightSampler,
  type AreaKind, type Coords, type RoadKind, type Tile,
} from '../map/tileFormat.ts';
import { distanceToLine, heightAlongLine } from '../map/lineHeight.ts';
import { addRecoveryPoints } from './roadRecovery.ts';
import { FACADE_STYLES, UV_SHOP, UV_STYLE } from './facadeCodes.ts';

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
  /** Sokak lambaları, `LAMP_STRIDE` sayılık kayıtlar: x, y, z (direğin dibi), kolun baktığı yön (rad), zeminin eğimi (x ve z). */
  lamps: Float32Array;
  /** Sokak donanımı, `PROP_RECORD` sayılık kayıtlar: x, y, z (dibi), ön yüzün yönü (rad) ve tür (bkz. karoda `p`). */
  props: Float32Array;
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
/** Kaldırım ve bordür şeridinin yolun altına girdiği pay (m): arada boşluk kalmaz. */
const STRIP_OVERLAP = 0.4;
/** Şerit çizgisi çizilen en dar yol (m); daha darı tek şerit sayılır. */
const MARKING_MIN_WIDTH = 6;
/**
 * Başka bir yolun kenarına bundan yakın düşen çizgi çizilmez (m). Yan yana akan iki şeridin
 * (bölünmüş yolun iki yönü) kenar çizgileri birbirine girmesin diye yol kenarından biraz taşar.
 */
const MARKING_CLEARANCE = 1.4;
/** Bir şeridin yaklaşık genişliği (m). */
const LANE_WIDTH = 3.5;
/** Şerit çizgisinin eni (m). */
const LINE_WIDTH = 0.15;
/** Kesik çizginin dolu ve boş uzunluğu (m). */
const DASH_LENGTH = 3;
const DASH_GAP = 6;
/** Cephede bir pencere aralığının yaklaşık eni ve bir katın yüksekliği (m). */
export const LAMP_STRIDE = 6;
export const PROP_RECORD = 5;
/** Sokak lambası: direkler arası uzaklık, ilk direğin yol başına uzaklığı, yol kenarından pay ve lamba konan en dar yol (m). */
const LAMP = { spacing: 34, start: 11, offset: 1.05, minWidth: 5.5 } as const;

/** Yaya geçidi: çizgi eni ve aralığı (yolun eni boyunca), uzunluğu (yol boyunca), yol kenarından pay (m). */
const ZEBRA_STRIPE = 0.5;
const ZEBRA_GAP = 0.5;
const ZEBRA_LENGTH = 3;
const ZEBRA_MARGIN = 0.4;
/** Şerit çizgisi geçidin bu kadar gerisinde kesilir (m). */
const ZEBRA_CLEAR = 1.2;

/** Dükkân katının en az yüksekliği, vitrin aralığı, dükkân açılan en kısa duvar ve yola en çok uzaklık (m). */
const SHOP_MIN_HEIGHT = 3;
const SHOP_BAY = 5;
const SHOP_MIN_WALL = 5;
const SHOP_ROAD_RANGE = 7.5;
/** Düz çatının korkuluk duvarı (m). */
const PARAPET_HEIGHT = 0.45;
/** Kırma çatı: eğim (yükseklik / yarı en), saçak payı (m) ve çatının kurulduğu en büyük bina. */
const HIP_PITCH = 0.42;
const HIP_EAVE = 0.35;
const HIP_MAX_AREA = 420;
const HIP_MAX_SPAN = 16;
const HIP_MAX_HEIGHT = 19;
/** Bina izinin, kendi dikdörtgenini en az bu oranda doldurması gerekir; yoksa çatı düz kalır. */
const HIP_MIN_FILL = 0.8;
/** Cami: taş duvar ve kurşun kubbe renkleri; kubbe ve minare ölçüleri (m). */
const MOSQUE = {
  wall: hex(0xd6cfbf), lead: hex(0x7f8890), stone: hex(0xe2dccf),
  /** Kubbenin yarıçapı, bina dikdörtgeninin kısa yarı eninin bu katıdır; en çok `maxDome`. */
  domeShare: 0.82, maxDome: 11, drum: 1.6,
  minaretRadius: 0.95, minaretRise: 15, balcony: 0.72, cone: 4.5,
  /** Bu alandan (m²) büyük camiye iki minare kurulur. */
  twinArea: 420,
} as const;

/** Çatı çıkışı (merdiven evi) konan en küçük düz çatı (m²) ve kutunun ölçüleri (m). */
const ROOF_HOUSE_MIN_AREA = 140;
const ROOF_HOUSE = { long: 4.2, short: 3.2, height: 2.5, clearance: 3.4 } as const;
/** Balkon: derinlik, korkuluk yüksekliği, döşeme kalınlığı (m) ve balkon konan en kısa duvar (m). */
const BALCONY = { depth: 1, height: 0.95, slab: 0.12, minWall: 7.5 } as const;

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

/** Sıva renkleri: krem, sarı, somon, gri, soluk mavi ve yeşil, beyaz, tuğla. */
const WALL_COLORS: readonly Color[] = [
  0xd8cdb8, 0xcfc4b0, 0xc9b79c, 0xbfb3a4, 0xd9d2c5, 0xb8a58c, 0xc4c0b8, 0xd4bfa6, 0xa9a29a, 0xe0d8cc,
  0xd9c48f, 0xcf9f86, 0xb7c2c9, 0xb9c7b0, 0xe6e2da, 0xa8705a, 0xc8b0a0, 0x9fa9b3, 0xd6b99a, 0xbdb7a2,
].map(hex);
/** Kiremit ve düz çatı (bitümlü örtü, çakıl) renkleri. */
const TILE_ROOF_COLORS: readonly Color[] = [0x8c5a45, 0x7d4f3d, 0x94664f, 0x9a5b40, 0x86604f].map(hex);
const FLAT_ROOF_COLORS: readonly Color[] = [0x6d6a66, 0x5d5b58, 0x77736d, 0x80796f].map(hex);
const BALCONY_COLOR = hex(0xd9d5cc);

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

  position(index: number): [number, number, number] {
    return [this.positions[index * 3]!, this.positions[index * 3 + 1]!, this.positions[index * 3 + 2]!];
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

/** Araziye oturan bir daire döşer: yol uçlarını yuvarlatır. */
function fillDisc(builder: MeshBuilder, height: GroundSampler, cx: number, cz: number, radius: number, lift: number, color: Color): void {
  const center = draped(builder, height, cx, cz, lift, color);
  const SEGMENTS = 10;
  const first = builder.vertexCount;
  for (let s = 0; s < SEGMENTS; s++) {
    const angle = (s / SEGMENTS) * Math.PI * 2;
    draped(builder, height, cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius, lift, color);
  }
  for (let s = 0; s < SEGMENTS; s++) drapeTriangle(builder, height, center, first + s, first + ((s + 1) % SEGMENTS), lift, color);
}

/** Araziye oturan bir halka döşer: yol ucundaki kaldırım ve bordür yayını verir. */
function fillRing(builder: MeshBuilder, height: GroundSampler, cx: number, cz: number, inner: number, outer: number, lift: number, color: Color): void {
  const SEGMENTS = 12;
  const first = builder.vertexCount;
  for (let s = 0; s < SEGMENTS; s++) {
    const angle = (s / SEGMENTS) * Math.PI * 2;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    draped(builder, height, cx + dx * inner, cz + dz * inner, lift, color);
    draped(builder, height, cx + dx * outer, cz + dz * outer, lift, color);
  }
  for (let s = 0; s < SEGMENTS; s++) {
    const a = first + s * 2, b = first + ((s + 1) % SEGMENTS) * 2;
    drapeTriangle(builder, height, a, a + 1, b, lift, color);
    drapeTriangle(builder, height, a + 1, b + 1, b, lift, color);
  }
}

/** Arazi ağının üçgenleriyle birebir aynı yüksekliği veren örnekleyici; `exact` işareti taşır. */
type GroundSampler = Sampler & { exact?: true };

/**
 * Yükseklik ızgarasını arazi ağının üçgenlemesiyle okur (her hücre, kuzeydoğu–güneybatı köşegeniyle
 * ikiye bölünür). Araziye serilen katmanlar bunu kullanır: köşeleri tam arazi yüzeyine oturur.
 */
function meshSampler(height: Sampler): GroundSampler {
  const sampler: GroundSampler = (x, z) => {
    const i = Math.floor(x / HEIGHT_CELL), j = Math.floor(z / HEIGHT_CELL);
    const fx = x / HEIGHT_CELL - i, fz = z / HEIGHT_CELL - j;
    const x0 = i * HEIGHT_CELL, z0 = j * HEIGHT_CELL;
    const h10 = height(x0 + HEIGHT_CELL, z0), h01 = height(x0, z0 + HEIGHT_CELL);
    if (fx + fz <= 1) {
      const h00 = height(x0, z0);
      return h00 + (h10 - h00) * fx + (h01 - h00) * fz;
    }
    const h11 = height(x0 + HEIGHT_CELL, z0 + HEIGHT_CELL);
    return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fz);
  };
  sampler.exact = true;
  return sampler;
}

/** Dışbükey çokgeni `a·x + b·z ≤ c` yarı düzlemine kırpar. */
function clipHalf(points: readonly Point[], a: number, b: number, c: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!, q = points[(i + 1) % points.length]!;
    const dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c;
    if (dp <= 0) out.push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/** Arazi, serilen üçgene bu kadar (m) yaklaşıyorsa üçgen arazi üçgenlerine bölünür; katman payından küçüktür. */
const DRAPE_MARGIN = 0.012;
/** Üçgen araziden bu kadar yukarıda asılı kalıyorsa (m) yine bölünür. */
const DRAPE_FLOAT = 0.3;
/** Üçgenin içinde arazinin yoklandığı noktalar (ağırlık merkezi koordinatları). */
const DRAPE_PROBES: readonly (readonly [number, number, number])[] = [
  [1 / 3, 1 / 3, 1 / 3], [2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6], [1 / 6, 1 / 6, 2 / 3],
  // Kenarlar sık yoklanır: komşu üçgenle ortak kenarda arazi araya girerse ince bir çizgi görünür.
  [0.75, 0.25, 0], [0.5, 0.5, 0], [0.25, 0.75, 0], [0, 0.75, 0.25], [0, 0.5, 0.5], [0, 0.25, 0.75], [0.25, 0, 0.75], [0.5, 0, 0.5], [0.75, 0, 0.25],
];

/**
 * Serilen bir katmanın üçgenini ekler. Arazi üçgenin içinde kırılıyorsa (yol kenarındaki şev, iki
 * farklı düzeydeki yolun arası) düz üçgen arazinin altında kalır ve asfaltta arazi yamaları görünür;
 * o zaman üçgen arazi ağının üçgenlerine bölünür ve her parça yüzeye tam oturur.
 */
function drapeTriangle(builder: MeshBuilder, ground: GroundSampler, a: number, b: number, c: number, lift: number, color: Color): void {
  if (!ground.exact) { builder.triangle(a, b, c, 0, 1, 0); return; }
  const [ax, ay, az] = builder.position(a), [bx, by, bz] = builder.position(b), [cx, cy, cz] = builder.position(c);
  let split = false;
  for (const [u, v, w] of DRAPE_PROBES) {
    const over = ground(ax * u + bx * v + cx * w, az * u + bz * v + cz * w) + lift - (ay * u + by * v + cy * w);
    if (over > lift - DRAPE_MARGIN || over < -DRAPE_FLOAT) { split = true; break; }
  }
  if (!split) { builder.triangle(a, b, c, 0, 1, 0); return; }
  const triangle: Point[] = [[ax, az], [bx, bz], [cx, cz]];
  // Üçgenin düzlemi: y = ay + slopeX·(x − ax) + slopeZ·(z − az).
  const det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
  if (Math.abs(det) < 1e-9) return;
  const slopeX = ((by - ay) * (cz - az) - (cy - ay) * (bz - az)) / det;
  const slopeZ = ((cy - ay) * (bx - ax) - (by - ay) * (cx - ax)) / det;
  const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx), minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);
  for (let j = Math.floor(minZ / HEIGHT_CELL); j * HEIGHT_CELL < maxZ; j++) {
    for (let i = Math.floor(minX / HEIGHT_CELL); i * HEIGHT_CELL < maxX; i++) {
      const x0 = i * HEIGHT_CELL, z0 = j * HEIGHT_CELL;
      const cell = clipPolygon(triangle, { minX: x0, maxX: x0 + HEIGHT_CELL, minZ: z0, maxZ: z0 + HEIGHT_CELL });
      if (cell.length < 3) continue;
      // Hücrenin iki arazi üçgeni: köşegenin iki yanı. Hücre düzlemse bölmeye gerek yoktur.
      const twist = ground(x0, z0) + ground(x0 + HEIGHT_CELL, z0 + HEIGHT_CELL) - ground(x0 + HEIGHT_CELL, z0) - ground(x0, z0 + HEIGHT_CELL);
      const halves = Math.abs(twist) < DRAPE_MARGIN ? [0] : [1, -1];
      for (const sign of halves) {
        const piece = sign === 0 ? cell : clipHalf(cell, sign, sign, sign * (x0 + z0 + HEIGHT_CELL));
        if (piece.length < 3) continue;
        const base = builder.vertexCount;
        // Köşegenin öbür yanına taşan yuvarlama hatası yüksekliği bozmasın diye parçanın ortasına doğru okunur.
        let mx = 0, mz = 0;
        for (const [x, z] of piece) { mx += x; mz += z; }
        mx /= piece.length; mz /= piece.length;
        const [nx, ny, nz] = terrainNormal(ground, mx, mz);
        // Parça, arazi ile üçgenin kendi düzleminden yüksek olanına oturur: arazi çukursa komşu üçgenle
        // ortak kenar yerinde kalır ve arada boşluk açılmaz.
        for (const [x, z] of piece) {
          const y = Math.max(ground(x + (mx - x) * 1e-4, z + (mz - z) * 1e-4) + lift, ay + slopeX * (x - ax) + slopeZ * (z - az));
          builder.vertex(x, y, z, nx, ny, nz, color);
        }
        for (let k = 1; k + 1 < piece.length; k++) builder.triangle(base, base + k, base + k + 1, 0, 1, 0);
      }
    }
  }
}

/**
 * Orta çizgi boyunca araziye oturan bir şerit döşer. Köşelerde kenarlar birleştirilir, uçlar
 * yuvarlatılır; böylece kavşakta buluşan yollar arasında boşluk kalmaz.
 */
function fillRibbon(builder: MeshBuilder, height: GroundSampler, source: readonly number[], width: number, lift: number, color: Color, caps = true): void {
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
  }
  // Üçgenler bütün sıralar yazıldıktan sonra eklenir: bölünen üçgen araya yeni tepe noktası koyar.
  for (let i = 1; i < count; i++) {
    for (let k = 0; k + 1 < across; k++) {
      const a = base + (i - 1) * across + k;
      drapeTriangle(builder, height, a, a + 1, a + across, lift, color);
      drapeTriangle(builder, height, a + 1, a + across + 1, a + across, lift, color);
    }
  }
  if (!caps) return;
  fillDisc(builder, height, line[0]!, line[1]!, half, lift, color);
  fillDisc(builder, height, line[count * 2 - 2]!, line[count * 2 - 1]!, half, lift, color);
}

/**
 * Çizginin her parçasına dışa bakan dik bir duvar ekler. Kapalı halka saat yönünün tersine
 * verilmelidir. `bottoms` ve `tops` her nokta için duvarın alt ve üst yüksekliğidir.
 */
function addWalls(builder: MeshBuilder, ring: readonly number[], bottoms: readonly number[], tops: readonly number[], color: Color, closed: boolean): void {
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
      // Tabliye zemindeki bir yolu hemzemin kesiyorsa korkuluk yolu kapatmaz.
      const mx = (piece[0]! + piece[2]!) / 2, mz = (piece[1]! + piece[3]!) / 2;
      if (Math.abs((tops[i]! + tops[i + 1]!) / 2 - context.ground(mx, mz)) < 1.2 && context.groundRoads.some((road) => distanceToLine(road.line, mx, mz) < road.half)) continue;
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

/** Çokgenin alanı (m²); yönü önemsizdir. */
function ringArea(ring: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    sum += ring[i]! * ring[j + 1]! - ring[j]! * ring[i + 1]!;
  }
  return Math.abs(sum) / 2;
}

interface Box { cx: number; cz: number; ax: number; az: number; halfLong: number; halfShort: number; area: number }

/** Çokgeni saran en küçük dikdörtgen; eksenleri kenarlardan biriyle hizalıdır. `a` uzun eksendir. */
function boundingBox(ring: readonly number[]): Box | null {
  let best: Box | null = null;
  const count = ring.length / 2;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    let ax = ring[j * 2]! - ring[i * 2]!, az = ring[j * 2 + 1]! - ring[i * 2 + 1]!;
    const length = Math.hypot(ax, az);
    if (length < 0.5) continue;
    ax /= length; az /= length;
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (let k = 0; k < count; k++) {
      const a = ring[k * 2]! * ax + ring[k * 2 + 1]! * az;
      const b = ring[k * 2]! * -az + ring[k * 2 + 1]! * ax;
      minA = Math.min(minA, a); maxA = Math.max(maxA, a);
      minB = Math.min(minB, b); maxB = Math.max(maxB, b);
    }
    const area = (maxA - minA) * (maxB - minB);
    if (best && area >= best.area) continue;
    const ca = (minA + maxA) / 2, cb = (minB + maxB) / 2;
    const cx = ca * ax - cb * az, cz = ca * az + cb * ax;
    const halfA = (maxA - minA) / 2, halfB = (maxB - minB) / 2;
    best = halfA >= halfB
      ? { cx, cz, ax, az, halfLong: halfA, halfShort: halfB, area }
      : { cx, cz, ax: -az, az: ax, halfLong: halfB, halfShort: halfA, area };
  }
  return best;
}

/** Dört köşeli, eğik bir yüz ekler; normali yukarı bakan yandan hesaplanır. */
function addSlope(builder: MeshBuilder, points: readonly (readonly [number, number, number])[], color: Color, shade = 1): void {
  const [a, b, c] = [points[0]!, points[1]!, points[2]!];
  let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
  let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-9) return;
  const sign = ny < 0 ? -1 : 1;
  nx = (nx / length) * sign; ny = (ny / length) * sign; nz = (nz / length) * sign;
  const base = builder.vertexCount;
  for (const [x, y, z] of points) builder.vertex(x, y, z, nx, ny, nz, color, shade);
  for (let i = 1; i + 1 < points.length; i++) builder.triangle(base, base + i, base + i + 1, nx, ny, nz);
}

/** Yatay ya da dik, dört köşeli düz bir yüz ekler; normali verilir. */
function addQuad(builder: MeshBuilder, points: readonly (readonly [number, number, number])[], nx: number, ny: number, nz: number, color: Color, shade = 1): void {
  const base = builder.vertexCount;
  for (const [x, y, z] of points) builder.vertex(x, y, z, nx, ny, nz, color, shade);
  builder.triangle(base, base + 1, base + 2, nx, ny, nz);
  builder.triangle(base, base + 2, base + 3, nx, ny, nz);
}

/** Eksenleri verilen bir kutu: dört yan yüz ve üst yüz. */
function addBox(builder: MeshBuilder, cx: number, cz: number, ax: number, az: number, halfA: number, halfB: number, y0: number, y1: number, side: Color, cap: Color): void {
  const bx = -az, bz = ax;
  const corner = (sa: number, sb: number): [number, number] => [cx + ax * halfA * sa + bx * halfB * sb, cz + az * halfA * sa + bz * halfB * sb];
  const corners = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  for (let i = 0; i < 4; i++) {
    const p = corners[i]!, q = corners[(i + 1) % 4]!;
    const mx = (p[0] + q[0]) / 2 - cx, mz = (p[1] + q[1]) / 2 - cz;
    const length = Math.hypot(mx, mz) || 1;
    addQuad(builder, [[p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]]], mx / length, 0, mz / length, side);
  }
  addQuad(builder, corners.map(([x, z]) => [x, y1, z] as const), 0, 1, 0, cap);
}

/** Kırma çatı: uzun eksen boyunca mahya, dört yana eğimli yüzler. Saçak duvardan biraz taşar. */
function addHipRoof(builder: MeshBuilder, box: Box, y: number, color: Color): void {
  const halfLong = box.halfLong + HIP_EAVE, halfShort = box.halfShort + HIP_EAVE;
  const { cx, cz, ax, az } = box;
  const bx = -az, bz = ax;
  const at = (a: number, b: number, lift: number): [number, number, number] => [cx + ax * a + bx * b, y + lift, cz + az * a + bz * b];
  const ridge = halfLong - halfShort;
  const rise = halfShort * HIP_PITCH;
  const p0 = at(-halfLong, -halfShort, 0), p1 = at(halfLong, -halfShort, 0), p2 = at(halfLong, halfShort, 0), p3 = at(-halfLong, halfShort, 0);
  const r0 = at(-ridge, 0, rise), r1 = at(ridge, 0, rise);
  // Yüzler hafif farklı tonda: güneş yokken de çatının biçimi okunur.
  addSlope(builder, [p0, p1, r1, r0], color);
  addSlope(builder, [p2, p3, r0, r1], color, 0.9);
  addSlope(builder, [p1, p2, r1], color, 0.95);
  addSlope(builder, [p3, p0, r0], color, 0.85);
}

/** Dik eksenli, kesik koni biçiminde bir halka: yan yüzler dışa bakar. */
function addRound(builder: MeshBuilder, cx: number, cz: number, r0: number, y0: number, r1: number, y1: number, segments: number, color: Color): void {
  const slope = (r0 - r1) / Math.max(1e-6, y1 - y0);
  for (let s = 0; s < segments; s++) {
    const a0 = (s / segments) * Math.PI * 2, a1 = ((s + 1) / segments) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    const length = Math.hypot(1, slope);
    const nx = Math.cos(mid) / length, ny = slope / length, nz = Math.sin(mid) / length;
    // Yüzler arasında hafif ton farkı: yuvarlaklık güneş yokken de okunur.
    const shade = 0.82 + 0.18 * Math.max(0, Math.cos(mid - 0.9));
    addQuad(builder, [
      [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0], [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0],
      [cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1], [cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1],
    ], nx, ny, nz, color, shade);
  }
}

/** Minare: gövde, şerefe, üst gövde ve külah. */
function addMinaret(builder: MeshBuilder, x: number, z: number, bottom: number, top: number): void {
  const r = MOSQUE.minaretRadius;
  const peak = top + MOSQUE.minaretRise;
  const balcony = bottom + (peak - bottom) * MOSQUE.balcony;
  addRound(builder, x, z, r * 1.25, bottom, r, bottom + 3, 8, MOSQUE.stone);
  addRound(builder, x, z, r, bottom + 3, r * 0.86, balcony, 8, MOSQUE.stone);
  addRound(builder, x, z, r * 0.86, balcony, r * 1.55, balcony + 0.5, 8, MOSQUE.stone);
  addRound(builder, x, z, r * 1.55, balcony + 0.5, r * 1.55, balcony + 1.4, 8, MOSQUE.stone);
  addRound(builder, x, z, r * 1.55, balcony + 1.4, r * 0.8, balcony + 1.4, 8, MOSQUE.stone);
  addRound(builder, x, z, r * 0.8, balcony + 1.4, r * 0.74, peak, 8, MOSQUE.stone);
  addRound(builder, x, z, r * 0.95, peak, 0.02, peak + MOSQUE.cone, 8, MOSQUE.lead);
}

/** Cami: taş duvarlar, düz çatının üstünde kasnaklı kubbe ve köşelerde minare. */
function addMosque(builder: MeshBuilder, ring: readonly number[], bottom: number, top: number): void {
  const count = ring.length / 2;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const ax = ring[i * 2]!, az = ring[i * 2 + 1]!, bx = ring[j * 2]!, bz = ring[j * 2 + 1]!;
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 1e-4) continue;
    const nx = (bz - az) / length, nz = -(bx - ax) / length;
    const a0 = builder.vertex(ax, bottom, az, nx, 0, nz, MOSQUE.wall, 0.78);
    const b0 = builder.vertex(bx, bottom, bz, nx, 0, nz, MOSQUE.wall, 0.78);
    const b1 = builder.vertex(bx, top, bz, nx, 0, nz, MOSQUE.wall);
    const a1 = builder.vertex(ax, top, az, nx, 0, nz, MOSQUE.wall);
    builder.triangle(a0, b0, b1, nx, 0, nz);
    builder.triangle(a0, b1, a1, nx, 0, nz);
    // Uzun, dar pencereler: cephe üslubu 1, iki katta bir sıra.
    const bays = length < FACADE_MIN_WALL ? 0 : Math.min(60, Math.max(1, Math.round(length / (FACADE_BAY * 1.4))));
    const v = (bottom - top) / (FACADE_FLOOR * 1.6);
    builder.setUv(a0, UV_STYLE, v);
    builder.setUv(b0, UV_STYLE + bays, v);
    builder.setUv(b1, UV_STYLE + bays, 0);
    builder.setUv(a1, UV_STYLE, 0);
  }
  fillFlat(builder, ring, top, MOSQUE.lead);
  const box = boundingBox(ring);
  if (!box) return;
  const radius = Math.min(MOSQUE.maxDome, box.halfShort * MOSQUE.domeShare);
  if (radius >= 2.5) {
    addRound(builder, box.cx, box.cz, radius, top, radius, top + MOSQUE.drum, 16, MOSQUE.wall);
    // Yarım küre: enlem halkaları.
    const RINGS = 5;
    for (let k = 0; k < RINGS; k++) {
      const t0 = (k / RINGS) * (Math.PI / 2), t1 = ((k + 1) / RINGS) * (Math.PI / 2);
      addRound(builder, box.cx, box.cz, Math.cos(t0) * radius, top + MOSQUE.drum + Math.sin(t0) * radius, Math.max(0.02, Math.cos(t1) * radius), top + MOSQUE.drum + Math.sin(t1) * radius, 16, MOSQUE.lead);
    }
  }
  // Minareler dikdörtgenin köşelerinde, duvarın hemen içinde durur.
  const inset = MOSQUE.minaretRadius * 1.3;
  const corner = (sa: number, sb: number): [number, number] => [
    box.cx + box.ax * (box.halfLong - inset) * sa - box.az * (box.halfShort - inset) * sb,
    box.cz + box.az * (box.halfLong - inset) * sa + box.ax * (box.halfShort - inset) * sb,
  ];
  const first = corner(1, 1);
  addMinaret(builder, first[0], first[1], bottom, top);
  if (ringArea(ring) >= MOSQUE.twinArea) {
    const second = corner(-1, 1);
    addMinaret(builder, second[0], second[1], bottom, top);
  }
}

/** Bir duvarın önüne, kat hizasında balkon ekler: döşeme, ön korkuluk ve iki yan. */
function addBalcony(builder: MeshBuilder, ax: number, az: number, bx: number, bz: number, nx: number, nz: number, y: number, color: Color): void {
  const ox = nx * BALCONY.depth, oz = nz * BALCONY.depth;
  const y1 = y + BALCONY.height;
  // Alt yüz ve döşemenin üstü.
  addQuad(builder, [[ax, y, az], [bx, y, bz], [bx + ox, y, bz + oz], [ax + ox, y, az + oz]], 0, -1, 0, color, 0.62);
  addQuad(builder, [[ax, y + BALCONY.slab, az], [bx, y + BALCONY.slab, bz], [bx + ox, y + BALCONY.slab, bz + oz], [ax + ox, y + BALCONY.slab, az + oz]], 0, 1, 0, color, 0.8);
  // Ön korkuluk: dışı ve içi.
  addQuad(builder, [[ax + ox, y, az + oz], [bx + ox, y, bz + oz], [bx + ox, y1, bz + oz], [ax + ox, y1, az + oz]], nx, 0, nz, color);
  addQuad(builder, [[ax + ox, y, az + oz], [bx + ox, y, bz + oz], [bx + ox, y1, bz + oz], [ax + ox, y1, az + oz]], -nx, 0, -nz, color, 0.72);
  // Yanlar: dışı ve içi.
  const length = Math.hypot(bx - ax, bz - az) || 1;
  const tx = (bx - ax) / length, tz = (bz - az) / length;
  addQuad(builder, [[ax, y, az], [ax + ox, y, az + oz], [ax + ox, y1, az + oz], [ax, y1, az]], -tx, 0, -tz, color, 0.88);
  addQuad(builder, [[ax, y, az], [ax + ox, y, az + oz], [ax + ox, y1, az + oz], [ax, y1, az]], tx, 0, tz, color, 0.72);
  addQuad(builder, [[bx, y, bz], [bx + ox, y, bz + oz], [bx + ox, y1, bz + oz], [bx, y1, bz]], tx, 0, tz, color, 0.88);
  addQuad(builder, [[bx, y, bz], [bx + ox, y, bz + oz], [bx + ox, y1, bz + oz], [bx, y1, bz]], -tx, 0, -tz, color, 0.72);
}

/**
 * Bir binayı kurar: cepheler (üslup ve varsa dükkân katı `uv` içine yazılır), balkonlar ve çatı.
 * `ring` saat yönünün tersinedir, `grounds` köşelerdeki zemin yüksekliğidir. `seed` binanın
 * değişmez sayısıdır: renk, üslup, çatı türü ve balkon ondan türetilir.
 */
function addBuilding(
  builder: MeshBuilder, ring: readonly number[], grounds: readonly number[], bottom: number, top: number, tall: number, seed: number,
  nearStreet: (x: number, z: number) => boolean,
): void {
  const count = ring.length / 2;
  const tone = 0.9 + 0.18 * ((seed * 0.618034) % 1);
  const base = WALL_COLORS[seed % WALL_COLORS.length]!;
  const wall: Color = [base[0] * tone, base[1] * tone, base[2] * tone];
  const style = Math.floor(seed / 7) % FACADE_STYLES;
  const shops = (seed * 7) % 10 < 7;
  const balconies = (seed * 3) % 10 < 4;
  const uBase = style * UV_STYLE;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const ax = ring[i * 2]!, az = ring[i * 2 + 1]!;
    const bx = ring[j * 2]!, bz = ring[j * 2 + 1]!;
    const dx = bx - ax, dz = bz - az;
    const length = Math.hypot(dx, dz);
    if (length < 1e-4) continue;
    const nx = dz / length, nz = -dx / length;
    const bays = length < FACADE_MIN_WALL ? 0 : Math.min(60, Math.max(1, Math.round(length / FACADE_BAY)));
    const ground = Math.max(grounds[i]!, grounds[j]!);
    // Dükkân katının üstünde kalan tam kat sayısı.
    const floors = Math.floor((top - ground - SHOP_MIN_HEIGHT) / FACADE_FLOOR);
    const street = bays > 0 && floors >= 1 && nearStreet((ax + bx) / 2, (az + bz) / 2);
    const shopTop = top - floors * FACADE_FLOOR;
    if (street && shops && length >= SHOP_MIN_WALL) {
      const shopBays = Math.max(1, Math.round(length / SHOP_BAY));
      // Dükkân katı: `v` kat tavanında 0, kaldırımda −1; yamaçta daha aşağı iner.
      const depth = (bottom - shopTop) / (shopTop - ground);
      const a0 = builder.vertex(ax, bottom, az, nx, 0, nz, wall, 0.78);
      const b0 = builder.vertex(bx, bottom, bz, nx, 0, nz, wall, 0.78);
      const b1 = builder.vertex(bx, shopTop, bz, nx, 0, nz, wall);
      const a1 = builder.vertex(ax, shopTop, az, nx, 0, nz, wall);
      builder.triangle(a0, b0, b1, nx, 0, nz);
      builder.triangle(a0, b1, a1, nx, 0, nz);
      builder.setUv(a0, UV_SHOP + uBase, depth);
      builder.setUv(b0, UV_SHOP + uBase + shopBays, depth);
      builder.setUv(b1, UV_SHOP + uBase + shopBays, 0);
      builder.setUv(a1, UV_SHOP + uBase, 0);
      const c0 = builder.vertex(ax, shopTop, az, nx, 0, nz, wall);
      const d0 = builder.vertex(bx, shopTop, bz, nx, 0, nz, wall);
      const d1 = builder.vertex(bx, top, bz, nx, 0, nz, wall);
      const c1 = builder.vertex(ax, top, az, nx, 0, nz, wall);
      builder.triangle(c0, d0, d1, nx, 0, nz);
      builder.triangle(c0, d1, c1, nx, 0, nz);
      builder.setUv(c0, uBase, -floors);
      builder.setUv(d0, uBase + bays, -floors);
      builder.setUv(d1, uBase + bays, 0);
      builder.setUv(c1, uBase, 0);
    } else {
      // Alt kenar hafif koyu: zemine yakın yüzeylere ucuz bir gölge hissi verir.
      const a0 = builder.vertex(ax, bottom, az, nx, 0, nz, wall, 0.78);
      const b0 = builder.vertex(bx, bottom, bz, nx, 0, nz, wall, 0.78);
      const b1 = builder.vertex(bx, top, bz, nx, 0, nz, wall);
      const a1 = builder.vertex(ax, top, az, nx, 0, nz, wall);
      builder.triangle(a0, b0, b1, nx, 0, nz);
      builder.triangle(a0, b1, a1, nx, 0, nz);
      // Pencere aralıkları duvara tam sığar; kısa duvarda `u` tam sayıdır ve pencere çıkmaz.
      const v = (bottom - top) / FACADE_FLOOR;
      builder.setUv(a0, uBase, v);
      builder.setUv(b0, uBase + bays, v);
      builder.setUv(b1, uBase + bays, 0);
      builder.setUv(a1, uBase, 0);
    }
    // Balkonlar: sokağa bakan uzun duvarda, zemin katın üstündeki her katta, uçlardaki aralıklar boş.
    if (street && balconies && bays >= 3 && length >= BALCONY.minWall) {
      const from = 1 / bays, to = 1 - 1 / bays;
      for (let floor = 1; floor <= floors; floor++) {
        const y = top - floor * FACADE_FLOOR;
        addBalcony(builder, ax + dx * from, az + dz * from, ax + dx * to, az + dz * to, nx, nz, y, BALCONY_COLOR);
      }
    }
  }

  const area = ringArea(ring);
  const box = boundingBox(ring);
  const hipped = box !== null && tall <= HIP_MAX_HEIGHT && area <= HIP_MAX_AREA && box.halfShort * 2 <= HIP_MAX_SPAN &&
    area / box.area >= HIP_MIN_FILL && (seed * 9) % 20 < 15;
  if (hipped) {
    // Saçağın altı görünmesin diye duvarların üstü de kapatılır.
    fillFlat(builder, ring, top, FLAT_ROOF_COLORS[0]!);
    addHipRoof(builder, box, top, TILE_ROOF_COLORS[Math.floor(seed / 10) % TILE_ROOF_COLORS.length]!);
    return;
  }
  const roof = FLAT_ROOF_COLORS[Math.floor(seed / 10) % FLAT_ROOF_COLORS.length]!;
  fillFlat(builder, ring, top, roof);
  // Korkuluk duvarı: dışı ve içi.
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const ax = ring[i * 2]!, az = ring[i * 2 + 1]!, bx = ring[j * 2]!, bz = ring[j * 2 + 1]!;
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 1e-4) continue;
    const nx = (bz - az) / length, nz = -(bx - ax) / length;
    const quad = [[ax, top, az], [bx, top, bz], [bx, top + PARAPET_HEIGHT, bz], [ax, top + PARAPET_HEIGHT, az]] as const;
    addQuad(builder, quad, nx, 0, nz, wall);
    addQuad(builder, quad, -nx, 0, -nz, wall, 0.7);
  }
  // Çatı çıkışı: büyük düz çatının ortasında, kenarlardan uzakta küçük bir kutu.
  if (box && area >= ROOF_HOUSE_MIN_AREA) {
    const closed = [...ring, ring[0]!, ring[1]!];
    if (insideRing(ring, box.cx, box.cz) && distanceToLine(closed, box.cx, box.cz) >= ROOF_HOUSE.clearance) {
      addBox(builder, box.cx, box.cz, box.ax, box.az, ROOF_HOUSE.long / 2, ROOF_HOUSE.short / 2, top, top + ROOF_HOUSE.height, [wall[0] * 0.92, wall[1] * 0.92, wall[2] * 0.92], roof);
    }
  }
}

export function buildTileGeometry(tile: Tile, key: string): TileGeometry {
  const originX = tile.x * TILE_SIZE;
  const originZ = tile.z * TILE_SIZE;
  const height = heightSampler(tile.x, tile.z, decodeHeights(tile.h));

  // Araziye serilen katmanlar arazi ağının üçgenleriyle aynı yüzeyi okur.
  const ground = meshSampler(height);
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
      if (area.k === kind) drapePolygon(areas, ground, toWorld(area.p, originX, originZ), AREA_LIFT, AREA_COLORS[kind]);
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

  // Kaldırım ve bordür yolun iki yanında birer şerittir (yolun altına biraz girer); uçlar halkayla kapanır.
  const pavements = new MeshBuilder();
  const kerbed = roadLines.filter(({ road }) =>
    road.k !== 'pedestrian' && road.k !== 'path' && road.k !== 'motorway' && road.k !== 'service' && !road.t && !road.e);
  const sideStrips = (line: readonly number[], inner: number, outer: number, color: Color) => {
    for (const side of [1, -1]) {
      fillRibbon(pavements, ground, offsetLine(line, side * (inner + outer) / 2), outer - inner, PAVEMENT_LIFT, color, false);
    }
    for (const end of [0, line.length - 2]) {
      const x = line[end]!, z = line[end + 1]!;
      // Karo sınırında kesilmiş uç gerçek bir uç değildir; yol komşu karoda sürer.
      const cut = Math.min(x - originX, originX + TILE_SIZE - x, z - originZ, originZ + TILE_SIZE - z) < 0.06;
      if (!cut) fillRing(pavements, ground, x, z, inner, outer, PAVEMENT_LIFT, color);
    }
  };
  for (const { road, line } of kerbed) sideStrips(line, road.w / 2 - STRIP_OVERLAP, road.w / 2 + PAVEMENT_MARGIN, PAVEMENT_COLOR);
  // Bordür: yolun kenarında açık renkli ince şerit.
  for (const { road, line } of kerbed) sideStrips(line, road.w / 2 - STRIP_OVERLAP, road.w / 2 + KERB_WIDTH, KERB_COLOR);

  const roads = new MeshBuilder();
  for (const kind of ROAD_ORDER) {
    for (const { road, line } of roadLines) {
      if (road.k === kind && !road.e) fillRibbon(roads, ground, line, road.w, ROAD_LIFT, road.t ? TUNNEL_COLOR : ROAD_COLORS[kind]);
    }
  }
  // Şerit çizgileri: zemindeki yollarda yol katmanına, köprülerde ayrı bir ağa.
  const deckMarks = new MeshBuilder();
  const zebras = decodeCrossings(tile, originX, originZ);
  for (const zebra of zebras) addZebra(roads, ground, zebra);
  const carRoads = roadLines
    .filter(({ road }) => road.k !== 'pedestrian' && road.k !== 'path' && !road.t)
    .map((entry) => ({ ...entry, box: bounded(entry.line, entry.road.w / 2 + MARKING_CLEARANCE) }));
  for (const entry of carRoads) {
    const { road, line } = entry;
    if (road.k === 'service' || road.w < MARKING_MIN_WIDTH) continue;
    // Aynı düzeydeki başka bir yolun içinde kalan çizgi çizilmez.
    const blocked = (x: number, z: number) =>
      (!road.e && onCrossing(zebras, x, z)) || carRoads.some((other) => other !== entry && !other.road.e === !road.e && within(other.box, x, z) && distanceToLine(other.line, x, z) < other.road.w / 2 + MARKING_CLEARANCE);
    const elevations = deckElevations(road);
    if (elevations) addMarkings(deckMarks, (x, z) => heightAlongLine(line, elevations, x, z), line, road.k, road.w, DECK_LINE_LIFT, blocked);
    else addMarkings(roads, ground, line, road.k, road.w, LINE_LIFT, blocked);
  }

  const buildings = new MeshBuilder(true);
  const structures = new MeshBuilder();
  const colliderVertices: number[] = [];
  const colliderIndices: number[] = [];
  const shopRoads = roadLines
    .filter(({ road }) => road.k !== 'path' && road.k !== 'service' && road.k !== 'motorway' && !road.t && !road.e)
    .map(({ road, line }) => ({ line, reach: road.w / 2 + PAVEMENT_MARGIN + SHOP_ROAD_RANGE, box: bounded(line, road.w / 2 + PAVEMENT_MARGIN + SHOP_ROAD_RANGE) }));
  const nearStreet = (x: number, z: number) => shopRoads.some((road) => within(road.box, x, z) && distanceToLine(road.line, x, z) < road.reach);
  for (const building of tile.buildings) {
    const ring = toWorld(building.p, originX, originZ);
    const count = ring.length / 2;
    const grounds: number[] = [];
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < count; i++) {
      const ground = height(ring[i * 2]!, ring[i * 2 + 1]!);
      grounds.push(ground);
      low = Math.min(low, ground);
      high = Math.max(high, ground);
    }
    // Yamaçtaki bina, en alçak köşesinin altından başlar.
    const top = Math.max((low + high) / 2 + building.h, high + 2.5);
    const bottoms = new Array<number>(count).fill(low - FOUNDATION);
    if (building.k === 1) addMosque(buildings, ring, low - FOUNDATION, top);
    else addBuilding(buildings, ring, grounds, low - FOUNDATION, top, building.h, building.s, nearStreet);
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

  // Sokak lambaları: araç yollarının kaldırımında, iki yana sırayla; kavşağın içine ve binaya konmaz.
  const lamps: number[] = [];
  for (const entry of carRoads) {
    const { road, line } = entry;
    if (road.e || road.k === 'service' || road.k === 'motorway' || road.w < LAMP.minWidth) continue;
    let travelled = 0;
    let next: number = LAMP.start;
    let index = 0;
    for (let i = 0; i + 2 < line.length; i += 2) {
      const ax = line[i]!, az = line[i + 1]!, bx = line[i + 2]!, bz = line[i + 3]!;
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 1e-6) continue;
      const dx = (bx - ax) / length, dz = (bz - az) / length;
      for (; next <= travelled + length; next += LAMP.spacing, index++) {
        const t = next - travelled;
        const side = index % 2 === 0 ? 1 : -1;
        const reach = road.w / 2 + LAMP.offset;
        const x = ax + dx * t - dz * side * reach, z = az + dz * t + dx * side * reach;
        if (x < originX || x >= originX + TILE_SIZE || z < originZ || z >= originZ + TILE_SIZE) continue;
        if (carRoads.some((other) => other !== entry && within(other.box, x, z) && distanceToLine(other.line, x, z) < other.road.w / 2 + 0.6)) continue;
        if (solids.some((solid) => within(solid, x, z) && insideRing(solid.ring, x, z))) continue;
        const [nx, , nz] = terrainNormal(height, x, z);
        // Kol yola bakar.
        lamps.push(x, height(x, z), z, Math.atan2(dz * side, -dx * side), nx, nz);
      }
      travelled += length;
    }
  }

  // Sokak donanımı: yeri derlemede bulunur, burada yalnızca zemine oturtulur.
  const props: number[] = [];
  const placed = tile.p ?? [];
  for (let i = 0; i + PROP_STRIDE <= placed.length; i += PROP_STRIDE) {
    const x = originX + placed[i]! * TILE_UNIT, z = originZ + placed[i + 1]! * TILE_UNIT;
    props.push(x, height(x, z), z, placed[i + 2]! / 100, placed[i + 3]!);
  }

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
    lamps: new Float32Array(lamps),
    props: new Float32Array(props),
    collider: colliderIndices.length
      ? { vertices: new Float32Array(colliderVertices), indices: new Uint32Array(colliderIndices) }
      : null,
    recovery: new Float32Array(recovery),
  };
}

/** Bir karo geometrisindeki, iş parçacıkları arasında kopyalanmadan taşınabilen tamponlar. */
export function transferables(geometry: TileGeometry): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [geometry.terrainCollider.heights.buffer as ArrayBuffer, geometry.recovery.buffer as ArrayBuffer, geometry.trees.buffer as ArrayBuffer, geometry.lamps.buffer as ArrayBuffer, geometry.props.buffer as ArrayBuffer];
  for (const mesh of [geometry.terrain, geometry.sea, geometry.areas, geometry.pavements, geometry.roads, geometry.buildings, geometry.structures, geometry.deckMarks]) {
    if (mesh?.uvs) buffers.push(mesh.uvs.buffer as ArrayBuffer);
    if (mesh) buffers.push(mesh.positions.buffer as ArrayBuffer, mesh.normals.buffer as ArrayBuffer, mesh.colors.buffer as ArrayBuffer, mesh.indices.buffer as ArrayBuffer);
  }
  if (geometry.collider) buffers.push(geometry.collider.vertices.buffer as ArrayBuffer, geometry.collider.indices.buffer as ArrayBuffer);
  return buffers;
}
