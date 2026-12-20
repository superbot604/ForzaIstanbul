import { ShapeUtils, Vector2 } from 'three';
import { TILE_SIZE, TILE_UNIT, type AreaKind, type Coords, type RoadKind, type Tile } from '../map/tileFormat.ts';

/** Çizime hazır, birleştirilmiş üçgen verisi. Konumlar dünya koordinatındadır (m). */
export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

/** Çarpışma için üçgen ağı. */
export interface ColliderData {
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface TileGeometry {
  key: string;
  /** Zemin katmanları, alttan üste: alanlar, kaldırımlar, yollar. Sırayla üst üste boyanır. */
  areas: MeshData | null;
  pavements: MeshData | null;
  roads: MeshData | null;
  buildings: MeshData | null;
  collider: ColliderData | null;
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
  water: hex(0x2f6f9f),
  forest: hex(0x3f6b3a),
  park: hex(0x6f9a4f),
  pitch: hex(0x5c9a52),
  plaza: hex(0xb9b2a2),
};
/** Alanların boyanma sırası: sonra gelen üstte kalır. */
const AREA_ORDER: readonly AreaKind[] = ['water', 'forest', 'park', 'pitch', 'plaza'];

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

const PAVEMENT_COLOR = hex(0x8d8b86);
const TUNNEL_COLOR = hex(0x1b1c1e);
const LINE_COLOR = hex(0xd8d4c4);
const QUAY_COLOR = hex(0x77756f);
/** Kaldırımın yolun her iki yanından taşma payı (m). */
const PAVEMENT_MARGIN = 1.8;
/** Orta çizgi çizilen en dar yol (m). */
const CENTER_LINE_MIN_WIDTH = 9;
/** Çarpışma duvarlarının yüksekliği; araç bundan yükseğe çıkamaz. */
const COLLIDER_HEIGHT = 6;

const WALL_COLORS: readonly Color[] = [0xd8cdb8, 0xcfc4b0, 0xc9b79c, 0xbfb3a4, 0xd9d2c5, 0xb8a58c, 0xc4c0b8, 0xd4bfa6, 0xa9a29a, 0xe0d8cc].map(hex);
const ROOF_COLORS: readonly Color[] = [0x8c5a45, 0x7d4f3d, 0x6d6a66, 0x5d5b58, 0x94664f, 0x77736d].map(hex);

/** Büyüyebilen üçgen tamponu. */
class MeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: Color, shade = 1): number {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.colors.push(color[0] * shade, color[1] * shade, color[2] * shade);
    return this.vertexCount - 1;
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

/** Düz bir çokgeni yukarı bakan üçgenlerle doldurur. */
function fillPolygon(builder: MeshBuilder, ring: readonly number[], y: number, color: Color): void {
  const contour: Vector2[] = [];
  for (let i = 0; i < ring.length; i += 2) contour.push(new Vector2(ring[i]!, ring[i + 1]!));
  const faces = ShapeUtils.triangulateShape(contour, []);
  const base = builder.vertexCount;
  for (const point of contour) builder.vertex(point.x, y, point.y, 0, 1, 0, color);
  for (const face of faces) builder.triangle(base + face[0]!, base + face[1]!, base + face[2]!, 0, 1, 0);
}

/**
 * Orta çizgi boyunca düz bir şerit döşer. Köşelerde kenarlar birleştirilir, uçlar yuvarlatılır;
 * böylece kavşakta buluşan yollar arasında boşluk kalmaz.
 */
function fillRibbon(builder: MeshBuilder, line: readonly number[], width: number, y: number, color: Color, caps = true): void {
  const count = line.length / 2;
  if (count < 2) return;
  const half = width / 2;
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
    builder.vertex(x + nx * scale, y, z + nz * scale, 0, 1, 0, color);
    builder.vertex(x - nx * scale, y, z - nz * scale, 0, 1, 0, color);
    if (i > 0) {
      const a = base + (i - 1) * 2;
      builder.triangle(a, a + 1, a + 2, 0, 1, 0);
      builder.triangle(a + 1, a + 3, a + 2, 0, 1, 0);
    }
  }
  if (!caps) return;
  for (const end of [0, count - 1]) {
    const cx = line[end * 2]!, cz = line[end * 2 + 1]!;
    const center = builder.vertex(cx, y, cz, 0, 1, 0, color);
    const SEGMENTS = 10;
    const first = builder.vertexCount;
    for (let s = 0; s < SEGMENTS; s++) {
      const angle = (s / SEGMENTS) * Math.PI * 2;
      builder.vertex(cx + Math.cos(angle) * half, y, cz + Math.sin(angle) * half, 0, 1, 0, color);
    }
    for (let s = 0; s < SEGMENTS; s++) builder.triangle(center, first + s, first + ((s + 1) % SEGMENTS), 0, 1, 0);
  }
}

/** Halkanın her kenarına, dışa bakan dik bir duvar ekler. Halka saat yönünün tersine verilmelidir. */
function addWalls(builder: MeshBuilder, ring: readonly number[], bottom: number, top: number, color: Color, closed: boolean): void {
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
    const a0 = builder.vertex(ax, bottom, az, nx, 0, nz, color, 0.78);
    const b0 = builder.vertex(bx, bottom, bz, nx, 0, nz, color, 0.78);
    const b1 = builder.vertex(bx, top, bz, nx, 0, nz, color);
    const a1 = builder.vertex(ax, top, az, nx, 0, nz, color);
    builder.triangle(a0, b0, b1, nx, 0, nz);
    builder.triangle(a0, b1, a1, nx, 0, nz);
  }
}

/** Çarpışma ağına, bir çizginin her parçası için dik bir dörtgen ekler. */
function addColliderWalls(vertices: number[], indices: number[], line: readonly number[], height: number, closed: boolean): void {
  const count = line.length / 2;
  const edges = closed ? count : count - 1;
  for (let i = 0; i < edges; i++) {
    const j = (i + 1) % count;
    const base = vertices.length / 3;
    vertices.push(
      line[i * 2]!, 0, line[i * 2 + 1]!,
      line[j * 2]!, 0, line[j * 2 + 1]!,
      line[j * 2]!, height, line[j * 2 + 1]!,
      line[i * 2]!, height, line[i * 2 + 1]!,
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/**
 * Bir karonun verisinden çizim ve çarpışma geometrisini üretir.
 * Zemin katmanlarının yüksekliği yoktur (y = 0); çizimde derinlik sınaması yapılmadan sırayla
 * boyanırlar, bu yüzden üst üste binen katmanlar titreşmez.
 */
export function buildTileGeometry(tile: Tile, key: string): TileGeometry {
  const originX = tile.x * TILE_SIZE;
  const originZ = tile.z * TILE_SIZE;

  const areas = new MeshBuilder();
  for (const kind of AREA_ORDER) {
    for (const area of tile.areas) {
      if (area.k === kind) fillPolygon(areas, toWorld(area.p, originX, originZ), 0, AREA_COLORS[kind]);
    }
  }

  const roadLines = tile.roads.map((road) => ({ road, line: toWorld(road.p, originX, originZ) }));
  const pavements = new MeshBuilder();
  for (const { road, line } of roadLines) {
    const drivable = road.k !== 'pedestrian' && road.k !== 'path' && road.k !== 'motorway' && road.k !== 'service';
    if (drivable && !road.t) fillRibbon(pavements, line, road.w + PAVEMENT_MARGIN * 2, 0, PAVEMENT_COLOR);
  }

  const roads = new MeshBuilder();
  for (const kind of ROAD_ORDER) {
    for (const { road, line } of roadLines) {
      if (road.k === kind) fillRibbon(roads, line, road.w, 0, road.t ? TUNNEL_COLOR : ROAD_COLORS[kind]);
    }
  }
  for (const { road, line } of roadLines) {
    const marked = road.k === 'primary' || road.k === 'secondary' || road.k === 'tertiary' || road.k === 'motorway';
    if (marked && road.w >= CENTER_LINE_MIN_WIDTH) fillRibbon(roads, line, 0.18, 0, LINE_COLOR, false);
  }

  const buildings = new MeshBuilder();
  const colliderVertices: number[] = [];
  const colliderIndices: number[] = [];
  for (const building of tile.buildings) {
    const ring = toWorld(building.p, originX, originZ);
    const wall = WALL_COLORS[building.s % WALL_COLORS.length]!;
    const roof = ROOF_COLORS[Math.floor(building.s / 10) % ROOF_COLORS.length]!;
    addWalls(buildings, ring, 0, building.h, wall, true);
    fillPolygon(buildings, ring, building.h, roof);
    addColliderWalls(colliderVertices, colliderIndices, ring, Math.min(building.h, COLLIDER_HEIGHT), true);
  }
  for (const barrier of tile.barriers) {
    const line = toWorld(barrier.p, originX, originZ);
    // Görünür duvar: iki yüzü de çizilsin diye çizgi iki yönde eklenir.
    addWalls(buildings, line, 0, barrier.h, QUAY_COLOR, false);
    const reversed: number[] = [];
    for (let i = line.length - 2; i >= 0; i -= 2) reversed.push(line[i]!, line[i + 1]!);
    addWalls(buildings, reversed, 0, barrier.h, QUAY_COLOR, false);
    addColliderWalls(colliderVertices, colliderIndices, line, Math.max(barrier.h, 1.5), false);
  }

  return {
    key,
    areas: areas.build(),
    pavements: pavements.build(),
    roads: roads.build(),
    buildings: buildings.build(),
    collider: colliderIndices.length
      ? { vertices: new Float32Array(colliderVertices), indices: new Uint32Array(colliderIndices) }
      : null,
  };
}

/** Bir karo geometrisindeki, iş parçacıkları arasında kopyalanmadan taşınabilen tamponlar. */
export function transferables(geometry: TileGeometry): ArrayBuffer[] {
  const buffers: ArrayBuffer[] = [];
  for (const mesh of [geometry.areas, geometry.pavements, geometry.roads, geometry.buildings]) {
    if (mesh) buffers.push(mesh.positions.buffer as ArrayBuffer, mesh.normals.buffer as ArrayBuffer, mesh.colors.buffer as ArrayBuffer, mesh.indices.buffer as ArrayBuffer);
  }
  if (geometry.collider) buffers.push(geometry.collider.vertices.buffer as ArrayBuffer, geometry.collider.indices.buffer as ArrayBuffer);
  return buffers;
}
