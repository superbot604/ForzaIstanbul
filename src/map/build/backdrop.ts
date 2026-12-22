/**
 * Arka plan dosyasını üretir: geniş yükseklik verisinden kaba arazi, bina izlerinden kutular.
 * Bölgenin içinde kaba arazi ince araziden biraz aşağıda tutulur; karo yüklenince altında kalır.
 */
import { BACKDROP_FORMAT_VERSION, BOX_YAW_STEP, type BackdropFile } from '../backdropFormat.ts';
import type { Projection } from '../projection.ts';
import { TILE_SIZE, tileIndex, tileKey } from '../tileFormat.ts';
import { centroid, type Point, type Rect } from './geometry.ts';
import { encodeCover } from './groundCover.ts';
import { stableUnit, type BuildingFeature } from './osm.ts';
import { sampleDem, sampleGrid, type DemGrid, type HeightGrid } from './terrain.ts';

/** Kaba ızgaranın düğüm aralığı (m) ve merkezden her yöne uzandığı hücre sayısı. */
export const BACKDROP_CELL = 64;
const HALF_CELLS = 72;
/** Bölge içinde kaba arazi, çevresindeki en alçak ince araziden bu kadar aşağıdadır (m). */
const UNDER_TILES = 2.5;
/** Kutunun en küçük ve en büyük kenarı (m). */
const MIN_SIDE = 5;
const MAX_SIDE = 140;
const FLOOR_HEIGHT = 3.2;

export interface BackdropInput {
  /** Geniş yükseklik verisi; yoksa arka plan düz olur. */
  dem?: DemGrid;
  projection: Projection;
  /** Karoların ince yükseklik ızgarası. */
  heights: HeightGrid;
  tiles: { minX: number; minZ: number; maxX: number; maxZ: number };
  region: Rect;
  /** Bölgenin, karolara yazılan son bina listesi. */
  buildings: readonly BuildingFeature[];
  /** Bölge dışındaki bina izleri, dünya koordinatında halkalar. */
  footprints: readonly (readonly Point[])[];
  /** Köprü ekseni, dünya koordinatında. */
  bridge: readonly Point[];
  /** Bölge sınırını kesen araç yolları. */
  exits: readonly RoadExit[];
}

export interface RoadExit {
  x: number;
  z: number;
  /** Yol yüzeyinin yüksekliği (m). */
  y: number;
  /** Yolun bölgeden çıkış yönü (rad). */
  yaw: number;
  width: number;
}

/**
 * Bir yol çizgisinin bölge sınırını kestiği noktaları bulur. Aynı kenardaki çok yakın kesişimler
 * (sınır boyunca giden yol) tek çıkış sayılmaz; her kesişim ayrı döner.
 */
export function boundaryCrossings(line: readonly Point[], region: Rect): { x: number; z: number; yaw: number }[] {
  const inside = ([x, z]: Point) => x > region.minX && x < region.maxX && z > region.minZ && z < region.maxZ;
  const out: { x: number; z: number; yaw: number }[] = [];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!;
    if (inside(a) === inside(b)) continue;
    const [from, to] = inside(a) ? [a, b] : [b, a];
    // İçerideki uçtan dışarıdakine giderken sınırın ilk aşıldığı yer.
    let t = 1;
    const dx = to[0] - from[0], dz = to[1] - from[1];
    if (dx > 0) t = Math.min(t, (region.maxX - from[0]) / dx);
    if (dx < 0) t = Math.min(t, (region.minX - from[0]) / dx);
    if (dz > 0) t = Math.min(t, (region.maxZ - from[1]) / dz);
    if (dz < 0) t = Math.min(t, (region.minZ - from[1]) / dz);
    out.push({ x: from[0] + dx * t, z: from[1] + dz * t, yaw: Math.atan2(dx, dz) });
  }
  return out;
}

interface Box {
  x: number; z: number; width: number; depth: number; yaw: number; height: number;
}

/** Halkayı en uzun kenarına hizalı bir dikdörtgene çevirir. */
export function orientedBox(ring: readonly Point[], height: number): Box | null {
  let ax = 0, az = 1, longest = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length > longest) {
      longest = length;
      ax = (b[0] - a[0]) / length;
      az = (b[1] - a[1]) / length;
    }
  }
  if (longest < 1) return null;
  // (ax, az) kutunun "boy" ekseni, (az, -ax) "en" ekseni.
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [x, z] of ring) {
    const u = x * ax + z * az;
    const v = x * az - z * ax;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u);
    minV = Math.min(minV, v); maxV = Math.max(maxV, v);
  }
  const u = (minU + maxU) / 2;
  const v = (minV + maxV) / 2;
  const depth = maxU - minU;
  const width = maxV - minV;
  if (Math.min(width, depth) < MIN_SIDE || Math.max(width, depth) > MAX_SIDE) return null;
  // Dikdörtgen 180° dönünce aynıdır; yön 0..180 aralığına indirilir.
  let yaw = (Math.atan2(ax, az) * 180) / Math.PI;
  yaw = ((yaw % 180) + 180) % 180;
  return { x: u * ax + v * az, z: u * az - v * ax, width, depth, yaw, height };
}

export function buildBackdrop(input: BackdropInput): BackdropFile {
  const { region, heights } = input;
  const cell = BACKDROP_CELL;
  const cols = HALF_CELLS * 2 + 1;
  const rows = cols;
  const originX = -HALF_CELLS * cell;
  const originZ = -HALF_CELLS * cell;
  const fineMinX = heights.originX, fineMaxX = heights.originX + (heights.cols - 1) * heights.cell;
  const fineMinZ = heights.originZ, fineMaxZ = heights.originZ + (heights.rows - 1) * heights.cell;
  const overFine = (x: number, z: number) => x > fineMinX && x < fineMaxX && z > fineMinZ && z < fineMaxZ;

  const nodes = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = originX + i * cell;
      const z = originZ + j * cell;
      let value = 0;
      if (input.dem) {
        const geo = input.projection.toGeo(x, z);
        value = sampleDem(input.dem, geo.lat, geo.lon);
      }
      if (overFine(x, z)) {
        // Karoların altında: çevredeki en alçak ince arazinin biraz altı, karonun içinden görünmesin.
        let low = Infinity;
        for (let dz = -cell; dz <= cell; dz += 16) {
          for (let dx = -cell; dx <= cell; dx += 16) {
            if (overFine(x + dx, z + dz)) low = Math.min(low, sampleGrid(heights, x + dx, z + dz));
          }
        }
        value = low - UNDER_TILES;
      }
      nodes[j * cols + i] = value;
    }
  }
  const coarse = (x: number, z: number): number => {
    const fx = Math.min(cols - 1.001, Math.max(0, (x - originX) / cell));
    const fz = Math.min(rows - 1.001, Math.max(0, (z - originZ) / cell));
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j;
    const a = nodes[j * cols + i]!, b = nodes[j * cols + i + 1]!;
    const c = nodes[(j + 1) * cols + i]!, d = nodes[(j + 1) * cols + i + 1]!;
    return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
  };

  const urban = new Float32Array(cols * rows);
  const boxes: number[] = [];
  const push = (box: Box, y: number) => {
    boxes.push(
      Math.round(box.x), Math.round(box.z), Math.round(y), Math.round(box.width), Math.round(box.depth),
      Math.round(box.yaw / BOX_YAW_STEP) % (180 / BOX_YAW_STEP), Math.round(box.height),
    );
    const i = Math.round((box.x - originX) / cell);
    const j = Math.round((box.z - originZ) / cell);
    if (i >= 0 && i < cols && j >= 0 && j < rows) urban[j * cols + i]! += box.width * box.depth;
  };

  // Bölge içi: son bina listesinden, karo karo. Karo yüklenince bu kutular gizlenir.
  const byTile = new Map<string, Box[]>();
  for (const building of input.buildings) {
    const [cx, cz] = centroid(building.ring);
    if (cx < region.minX || cx >= region.maxX || cz < region.minZ || cz >= region.maxZ) continue;
    const box = orientedBox(building.ring, building.height);
    if (!box) continue;
    const key = tileKey(tileIndex(cx), tileIndex(cz));
    const list = byTile.get(key);
    if (list) list.push(box);
    else byTile.set(key, [box]);
  }
  const tiles: BackdropFile['tiles'] = {};
  for (const key of [...byTile.keys()].sort()) {
    const list = byTile.get(key)!;
    tiles[key] = [boxes.length / 7, list.length];
    for (const box of list) push(box, sampleGrid(heights, box.x, box.z));
  }

  // Bölge dışı: izlerden. Konumdan türetilen sabit sayı yüksekliği belirler.
  const limit = HALF_CELLS * cell;
  for (const ring of input.footprints) {
    const [cx, cz] = centroid(ring as Point[]);
    if (cx >= region.minX && cx < region.maxX && cz >= region.minZ && cz < region.maxZ) continue;
    if (Math.abs(cx) > limit || Math.abs(cz) > limit) continue;
    const seed = stableUnit(((Math.round(cx) * 73856093) ^ (Math.round(cz) * 19349663)) >>> 0);
    const box = orientedBox(ring, (3 + Math.floor(seed * 4)) * FLOOR_HEIGHT + 1);
    if (!box) continue;
    const ground = overFine(cx, cz) ? sampleGrid(heights, cx, cz) : coarse(cx, cz);
    // Denizin ortasında görünen izler (gemi, iskele) alınmaz.
    if (ground < 0.6) continue;
    push(box, ground);
  }

  // Yapılaşma: hücredeki bina tabanlarının hücre alanına oranı, komşularla yumuşatılmış.
  const density = new Array<number>(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      let sum = 0, count = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || ni >= cols || nj < 0 || nj >= rows) continue;
          sum += urban[nj * cols + ni]!;
          count++;
        }
      }
      // Seyreltilmiş uzak izler az görünür; %12 doluluk tam şehir sayılır.
      density[j * cols + i] = Math.round(Math.min(1, sum / count / (cell * cell) / 0.12) * 9);
    }
  }

  const h: number[] = [];
  let previous = 0;
  for (let i = 0; i < nodes.length; i++) {
    const value = Math.round(nodes[i]! * 10);
    h.push(value - previous);
    previous = value;
  }
  return {
    v: BACKDROP_FORMAT_VERSION,
    originX, originZ, cell, cols, rows,
    h,
    u: encodeCover(density),
    boxes,
    tiles,
    bridge: input.bridge.flatMap(([x, z]) => [Math.round(x), Math.round(z)]),
    exits: input.exits.flatMap((exit) => [
      Math.round(exit.x * 10), Math.round(exit.z * 10), Math.round(exit.y * 10), Math.round(exit.yaw * 100), Math.round(exit.width * 10),
    ]),
    region: { minX: region.minX, minZ: region.minZ, maxX: region.maxX, maxZ: region.maxZ },
  };
}

/** Karo ızgarasının içine düşen bölge dışı izler: zemin örtüsü buralarda şehir zemini olmalı. */
export function footprintsOverTiles(footprints: readonly (readonly Point[])[], tiles: { minX: number; minZ: number; maxX: number; maxZ: number }): BuildingFeature[] {
  const minX = tiles.minX * TILE_SIZE, maxX = (tiles.maxX + 1) * TILE_SIZE;
  const minZ = tiles.minZ * TILE_SIZE, maxZ = (tiles.maxZ + 1) * TILE_SIZE;
  const out: BuildingFeature[] = [];
  for (const ring of footprints) {
    const [cx, cz] = centroid(ring as Point[]);
    if (cx < minX || cx > maxX || cz < minZ || cz > maxZ) continue;
    out.push({ id: out.length, height: 0, ring: ring as Point[] });
  }
  return out;
}
