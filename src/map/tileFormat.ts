/**
 * Harita karolarının biçimi. Derleme aracı bu biçimde yazar, oyun bu biçimde okur.
 * Karo içindeki bütün koordinatlar karonun kuzeybatı köşesine göre, desimetre (0,1 m) cinsinden
 * tam sayıdır: dosya küçük kalır ve aynı girdi her zaman aynı çıktıyı verir.
 */
export const TILE_SIZE = 256; // metre
/** Karo koordinatlarının birimi: 1 birim = 0,1 m. */
export const TILE_UNIT = 0.1;
export const TILE_FORMAT_VERSION = 1;

/** Yol sınıfları, önem sırasıyla. */
export const ROAD_KINDS = ['motorway', 'primary', 'secondary', 'tertiary', 'street', 'service', 'pedestrian', 'path'] as const;
export type RoadKind = (typeof ROAD_KINDS)[number];

export const AREA_KINDS = ['water', 'park', 'forest', 'plaza', 'pitch'] as const;
export type AreaKind = (typeof AREA_KINDS)[number];

/** Düz koordinat dizisi: x0, z0, x1, z1, ... */
export type Coords = number[];

export interface TileRoad {
  k: RoadKind;
  /** Genişlik (m). */
  w: number;
  /** Karoya kırpılmış orta çizgi. */
  p: Coords;
  /** Tünel içindeyse 1. */
  t?: 1;
  /** Köprü üstündeyse 1. */
  b?: 1;
}

export interface TileBuilding {
  /** Dış sınır; kapalıdır, son nokta ilk noktayı yinelemez. Saat yönünün tersine. */
  p: Coords;
  /** Yükseklik (m). */
  h: number;
  /** Renk ve ayrıntı çeşitlemesi için sabit tohum. */
  s: number;
}

export interface TileArea {
  k: AreaKind;
  /** Karoya kırpılmış çokgen. */
  p: Coords;
}

/** Aracın geçemediği kenar çizgisi (rıhtım, duvar). */
export interface TileBarrier {
  p: Coords;
  /** Yükseklik (m). */
  h: number;
}

export interface Tile {
  v: number;
  /** Karo sütunu ve satırı; dünya konumu `x * TILE_SIZE`, `z * TILE_SIZE`. */
  x: number;
  z: number;
  roads: TileRoad[];
  buildings: TileBuilding[];
  areas: TileArea[];
  barriers: TileBarrier[];
}

export interface MapManifest {
  v: number;
  /** Bölgenin adı. */
  name: string;
  /** Dünya koordinatlarının başlangıç noktası. */
  origin: { lat: number; lon: number };
  tileSize: number;
  /** Karo ızgarasının sınırları (uçlar dahil). */
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  /** Verisi olan karoların anahtarları (`tileKey`). */
  tiles: string[];
  /** Aracın başlangıç konumu (m) ve yönü (rad, +Z'den +X'e doğru). */
  spawn: { x: number; z: number; yaw: number };
  /** Kaynak verinin alındığı gün (YYYY-AA-GG). */
  dataDate: string;
  attribution: string;
}

export function tileKey(x: number, z: number): string {
  return `${x}_${z}`;
}

/** Dünya koordinatının (m) düştüğü karo. */
export function tileIndex(world: number): number {
  return Math.floor(world / TILE_SIZE);
}
