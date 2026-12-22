/**
 * Harita karolarının biçimi. Derleme aracı bu biçimde yazar, oyun bu biçimde okur.
 * Karo içindeki bütün koordinatlar karonun kuzeybatı köşesine göre, desimetre (0,1 m) cinsinden
 * tam sayıdır: dosya küçük kalır ve aynı girdi her zaman aynı çıktıyı verir.
 */
export const TILE_SIZE = 256; // metre
/** Karo koordinatlarının birimi: 1 birim = 0,1 m. */
export const TILE_UNIT = 0.1;
export const TILE_FORMAT_VERSION = 6;

/** Yükseklik ızgarasının hücre boyu (m). */
export const HEIGHT_CELL = 4;
/** Izgaranın karo kenarından taşan hücre sayısı: kenardan taşan yol ve normaller için. */
export const HEIGHT_MARGIN = 2;
/** Karo kenarı boyunca hücre sayısı. */
export const HEIGHT_CELLS = TILE_SIZE / HEIGHT_CELL;
/** Izgaranın bir kenarındaki düğüm sayısı (pay dahil). */
export const HEIGHT_NODES = HEIGHT_CELLS + 1 + HEIGHT_MARGIN * 2;
/** Deniz tabanının yüksekliği (m); deniz yüzeyi 0'dadır. */
export const SEA_FLOOR = -2;

/** Yol sınıfları, önem sırasıyla. */
export const ROAD_KINDS = ['motorway', 'primary', 'secondary', 'tertiary', 'street', 'service', 'pedestrian', 'path'] as const;
export type RoadKind = (typeof ROAD_KINDS)[number];

/** `sea` deniz yüzeyidir (0 m'de düz); `water` karadaki havuz ve göletlerdir (araziye serilir). */
export const AREA_KINDS = ['sea', 'water', 'park', 'forest', 'plaza', 'pitch'] as const;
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
  /** Köprü tabliyesinin, orta çizginin her köşesindeki yüksekliği (cm). Yalnızca köprülerde. */
  e?: number[];
}

export interface TileBuilding {
  /** Dış sınır; kapalıdır, son nokta ilk noktayı yinelemez. Saat yönünün tersine. */
  p: Coords;
  /** Yükseklik (m). */
  h: number;
  /** Renk ve ayrıntı çeşitlemesi için sabit tohum. */
  s: number;
  /** Özel yapı türü: 1 cami (kubbe ve minare). Yoksa sıradan bina. */
  k?: 1;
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
  /**
   * Yükseklik ızgarası: `HEIGHT_NODES` × `HEIGHT_NODES` düğüm, satır satır (önce x artar),
   * santimetre cinsinden ve fark kodlamalı (ilk değer yalın, sonrakiler bir öncekine göre fark).
   * Düğüm (i, j) karo köşesine göre `(i - HEIGHT_MARGIN) * HEIGHT_CELL` metrededir.
   */
  h: number[];
  /**
   * Zemin örtüsü: karonun `(HEIGHT_CELLS + 1)²` düğümünde açıklık (0 şehir zemini, 9 boş arazi),
   * satır satır ve [değer, adet] çiftleriyle kısaltılmış. Yoksa bütün zemin şehir zeminidir.
   */
  g?: number[];
  /**
   * Yaya geçitleri, `CROSSING_STRIDE` sayılık kayıtlar: x, z (karo birimi), kavşağa bakan yön
   * (yüzde bir radyan), yol genişliği ve kavşağa uzaklık (desimetre).
   */
  c?: number[];
  /**
   * Sokak donanımı, `PROP_STRIDE` sayılık kayıtlar: x, z (karo birimi), ön yüzün yönü (yüzde bir radyan)
   * ve tür (0 trafik ışığı, 1 otobüs durağı, 2 yaya geçidi levhası).
   */
  p?: number[];
  roads: TileRoad[];
  buildings: TileBuilding[];
  areas: TileArea[];
  barriers: TileBarrier[];
}

export const CROSSING_STRIDE = 5;
export const PROP_STRIDE = 4;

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
  /** Aracın başlangıç konumu (m; `y` zemin yüksekliği) ve yönü (rad, +Z'den +X'e doğru). */
  spawn: { x: number; y: number; z: number; yaw: number };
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

/** Yükseklikleri (m) santimetreye yuvarlayıp fark kodlar. */
export function encodeHeights(heights: ArrayLike<number>): number[] {
  const out = new Array<number>(heights.length);
  let previous = 0;
  for (let i = 0; i < heights.length; i++) {
    const value = Math.round(heights[i]! * 100);
    out[i] = value - previous;
    previous = value;
  }
  return out;
}

export function decodeHeights(encoded: readonly number[]): Float32Array {
  const out = new Float32Array(encoded.length);
  let value = 0;
  for (let i = 0; i < encoded.length; i++) {
    value += encoded[i]!;
    out[i] = value / 100;
  }
  return out;
}

/** Bir karonun yükseklik ızgarasından, dünya koordinatında (m) yükseklik okuyan işlev üretir. */
export function heightSampler(tileX: number, tileZ: number, heights: Float32Array): (x: number, z: number) => number {
  const originX = tileX * TILE_SIZE - HEIGHT_MARGIN * HEIGHT_CELL;
  const originZ = tileZ * TILE_SIZE - HEIGHT_MARGIN * HEIGHT_CELL;
  const last = HEIGHT_NODES - 1;
  return (x, z) => {
    // Izgaranın dışı kenar değerine sabitlenir.
    const gx = Math.min(last, Math.max(0, (x - originX) / HEIGHT_CELL));
    const gz = Math.min(last, Math.max(0, (z - originZ) / HEIGHT_CELL));
    const i = Math.min(last - 1, Math.floor(gx));
    const j = Math.min(last - 1, Math.floor(gz));
    const fx = gx - i;
    const fz = gz - j;
    const row = j * HEIGHT_NODES + i;
    const top = heights[row]! * (1 - fx) + heights[row + 1]! * fx;
    const bottom = heights[row + HEIGHT_NODES]! * (1 - fx) + heights[row + HEIGHT_NODES + 1]! * fx;
    return top * (1 - fz) + bottom * fz;
  };
}

/** Zemin örtüsünü açar: her düğüm için 0 ile 1 arasında açıklık. */
export function decodeCover(encoded: readonly number[] | undefined): Float32Array {
  const nodes = HEIGHT_CELLS + 1;
  const out = new Float32Array(nodes * nodes);
  if (!encoded) return out;
  let at = 0;
  for (let i = 0; i + 1 < encoded.length; i += 2) {
    const value = encoded[i]! / 9;
    for (let k = 0; k < encoded[i + 1]! && at < out.length; k++) out[at++] = value;
  }
  return out;
}
