/**
 * Zemin örtüsü: binalardan ve yollardan uzak kalan boş arazi beton değil toprak ve ottur.
 * Bütün bölge için 4 m'lik düğümlerde "açıklık" hesaplanır (0 şehir zemini, 1 boş arazi) ve karolara yazılır.
 */
import { HEIGHT_CELL, HEIGHT_CELLS, TILE_SIZE } from '../tileFormat.ts';
import type { BuildingFeature, RoadFeature } from './osm.ts';
import type { Point } from './geometry.ts';

/** Bir yapıya bu kadar yakın zemin şehir zeminidir; ikinci uzaklıktan sonra tümüyle boş arazidir (m). */
const BUILDING_RANGE = [9, 22] as const;
/** Yol kenarı için aynı aralık: kaldırımın hemen ötesinde ot başlar. */
const ROAD_RANGE = [3.5, 9] as const;
/** Karoya yazılan açıklık düzeyi sayısı: 0..COVER_LEVELS. */
export const COVER_LEVELS = 9;

export interface CoverGrid {
  /** Bir karonun düğümlerindeki açıklık, satır satır, 0..COVER_LEVELS. */
  tile(tileX: number, tileZ: number): number[];
}

function distanceToSegment(x: number, z: number, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = dx * dx + dz * dz;
  const t = length > 0 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / length)) : 0;
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

export function buildCoverGrid(
  roads: readonly RoadFeature[],
  buildings: readonly BuildingFeature[],
  range: { minX: number; minZ: number; maxX: number; maxZ: number },
): CoverGrid {
  const originX = range.minX * TILE_SIZE;
  const originZ = range.minZ * TILE_SIZE;
  const width = (range.maxX - range.minX + 1) * HEIGHT_CELLS + 1;
  const depth = (range.maxZ - range.minZ + 1) * HEIGHT_CELLS + 1;
  // Her düğümde açıklık: yakınındaki yapı ve yollar düşürür, hiçbirine yakın olmayan düğüm 1 kalır.
  const openness = new Float32Array(width * depth).fill(1);

  /** Bir parçanın çevresindeki düğümleri, parçaya uzaklıklarıyla günceller. */
  const stamp = (a: Point, b: Point, radius: number, [urban, open]: readonly [number, number]) => {
    const reach = open + radius;
    const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - originX) / HEIGHT_CELL));
    const i1 = Math.min(width - 1, Math.ceil((Math.max(a[0], b[0]) + reach - originX) / HEIGHT_CELL));
    const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - originZ) / HEIGHT_CELL));
    const j1 = Math.min(depth - 1, Math.ceil((Math.max(a[1], b[1]) + reach - originZ) / HEIGHT_CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = distanceToSegment(originX + i * HEIGHT_CELL, originZ + j * HEIGHT_CELL, a, b) - radius;
        const at = j * width + i;
        const value = Math.min(1, Math.max(0, (d - urban) / (open - urban)));
        if (value < openness[at]!) openness[at] = value;
      }
    }
  };

  for (const road of roads) {
    // Parktaki patika araziyi şehir zeminine çevirmez; köprünün altı da boş kalabilir.
    if (road.kind === 'path' || road.bridge) continue;
    for (let i = 1; i < road.line.length; i++) stamp(road.line[i - 1]!, road.line[i]!, road.width / 2, ROAD_RANGE);
  }
  for (const building of buildings) {
    const ring = building.ring;
    for (let i = 0; i < ring.length; i++) stamp(ring[i]!, ring[(i + 1) % ring.length]!, 0, BUILDING_RANGE);
  }

  return {
    tile(tileX, tileZ) {
      const nodes = HEIGHT_CELLS + 1;
      const out = new Array<number>(nodes * nodes);
      const baseI = (tileX - range.minX) * HEIGHT_CELLS;
      const baseJ = (tileZ - range.minZ) * HEIGHT_CELLS;
      for (let j = 0; j < nodes; j++) {
        for (let i = 0; i < nodes; i++) {
          out[j * nodes + i] = Math.round(openness[(baseJ + j) * width + baseI + i]! * COVER_LEVELS);
        }
      }
      return out;
    },
  };
}

/** Uzun tekrarları kısaltır: [değer, adet, değer, adet, ...]. */
export function encodeCover(values: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; ) {
    let run = 1;
    while (i + run < values.length && values[i + run] === values[i]) run++;
    out.push(values[i]!, run);
    i += run;
  }
  return out;
}
