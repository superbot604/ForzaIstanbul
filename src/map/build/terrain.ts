import type { Projection } from '../projection.ts';
import { HEIGHT_CELL, HEIGHT_MARGIN, HEIGHT_NODES, SEA_FLOOR, TILE_SIZE } from '../tileFormat.ts';
import type { Point } from './geometry.ts';

/** Ham yükseklik verisi: enlem-boylam ızgarası, ilk satır kuzeydedir. */
export interface DemGrid {
  west: number;
  south: number;
  east: number;
  north: number;
  width: number;
  height: number;
  /** Satır satır yükseklikler (m). */
  data: number[];
}

/** Dünya koordinatında düzgün yükseklik ızgarası. Düğüm (i, j): x = originX + i·cell, z = originZ + j·cell. */
export interface HeightGrid {
  originX: number;
  originZ: number;
  cell: number;
  cols: number;
  rows: number;
  data: Float32Array;
}

export interface CarveRoad {
  line: readonly Point[];
  width: number;
  bridge: boolean;
  tunnel: boolean;
  /** Yolun çözülmüş kesiti (`roadProfiles.ts`); yoksa kesit araziden, boyuna yumuşatılarak okunur. */
  profile?: { points: readonly Point[]; heights: readonly number[] } | null;
}

/** Karadaki en alçak zemin (m): kıyı, deniz yüzeyinin biraz üstünde kalır. */
const MIN_LAND = 1.2;

export function sampleDem(dem: DemGrid, lat: number, lon: number): number {
  const px = ((lon - dem.west) / (dem.east - dem.west)) * dem.width - 0.5;
  const py = ((dem.north - lat) / (dem.north - dem.south)) * dem.height - 0.5;
  const x = Math.min(dem.width - 1, Math.max(0, px));
  const y = Math.min(dem.height - 1, Math.max(0, py));
  const x0 = Math.min(dem.width - 2, Math.floor(x));
  const y0 = Math.min(dem.height - 2, Math.floor(y));
  const fx = x - x0;
  const fy = y - y0;
  const at = (ix: number, iy: number) => dem.data[iy * dem.width + ix]!;
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}

/**
 * Ham veriden dar tepeleri siler (önce komşuların en küçüğü, sonra en büyüğü alınır).
 * Veri bir yüzey modelidir: binaların çatıları zeminden yüksekte görünür. Bu işlem bir iki
 * noktalık çıkıntıları giderir; geniş yamaçlar ve düz eğimler değişmez.
 */
export function removeSpikes(dem: DemGrid): DemGrid {
  const pass = (source: readonly number[], pick: (a: number, b: number) => number): number[] => {
    const out = new Array<number>(source.length);
    for (let y = 0; y < dem.height; y++) {
      for (let x = 0; x < dem.width; x++) {
        let value = source[y * dem.width + x]!;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = Math.min(dem.width - 1, Math.max(0, x + dx));
            const ny = Math.min(dem.height - 1, Math.max(0, y + dy));
            value = pick(value, source[ny * dem.width + nx]!);
          }
        }
        out[y * dem.width + x] = value;
      }
    }
    return out;
  };
  return { ...dem, data: pass(pass(dem.data, Math.min), Math.max) };
}

/** Verilen karo aralığını (payıyla birlikte) kaplayan ızgarayı ham veriden örnekler. */
export function createHeightGrid(
  dem: DemGrid,
  projection: Projection,
  tiles: { minX: number; minZ: number; maxX: number; maxZ: number },
): HeightGrid {
  const cell = HEIGHT_CELL;
  const originX = tiles.minX * TILE_SIZE - HEIGHT_MARGIN * cell;
  const originZ = tiles.minZ * TILE_SIZE - HEIGHT_MARGIN * cell;
  const cols = ((tiles.maxX - tiles.minX + 1) * TILE_SIZE) / cell + 1 + HEIGHT_MARGIN * 2;
  const rows = ((tiles.maxZ - tiles.minZ + 1) * TILE_SIZE) / cell + 1 + HEIGHT_MARGIN * 2;
  const data = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const geo = projection.toGeo(originX + i * cell, originZ + j * cell);
      data[j * cols + i] = sampleDem(dem, geo.lat, geo.lon);
    }
  }
  return { originX, originZ, cell, cols, rows, data };
}

/**
 * Izgarayı Gauss süzgeciyle yumuşatır. Ham veri bina çatılarını da içerir (yüzey modeli);
 * yumuşatma bu tümsekleri giderir, yamaçların genel eğimini korur.
 */
export function smoothGrid(grid: HeightGrid, sigmaMeters: number): HeightGrid {
  const sigma = sigmaMeters / grid.cell;
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel: number[] = [];
  let total = 0;
  for (let k = -radius; k <= radius; k++) {
    const weight = Math.exp(-(k * k) / (2 * sigma * sigma));
    kernel.push(weight);
    total += weight;
  }
  const pass = (source: Float32Array, stepX: number, stepZ: number): Float32Array => {
    const out = new Float32Array(source.length);
    for (let j = 0; j < grid.rows; j++) {
      for (let i = 0; i < grid.cols; i++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) {
          const ii = Math.min(grid.cols - 1, Math.max(0, i + k * stepX));
          const jj = Math.min(grid.rows - 1, Math.max(0, j + k * stepZ));
          sum += source[jj * grid.cols + ii]! * kernel[k + radius]!;
        }
        out[j * grid.cols + i] = sum / total;
      }
    }
    return out;
  };
  return { ...grid, data: pass(pass(grid.data, 1, 0), 0, 1) };
}

/** Izgaradan dünya koordinatında (m) yükseklik okur; dışarısı kenara sabitlenir. */
export function sampleGrid(grid: HeightGrid, x: number, z: number): number {
  const gx = Math.min(grid.cols - 1, Math.max(0, (x - grid.originX) / grid.cell));
  const gz = Math.min(grid.rows - 1, Math.max(0, (z - grid.originZ) / grid.cell));
  const i = Math.min(grid.cols - 2, Math.floor(gx));
  const j = Math.min(grid.rows - 2, Math.floor(gz));
  const fx = gx - i;
  const fz = gz - j;
  const at = (ii: number, jj: number) => grid.data[jj * grid.cols + ii]!;
  return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fz) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fz;
}

/** Çizgiyi en çok `step` aralıklı noktalara böler; uçlar korunur. */
export function resample(line: readonly Point[], step: number): Point[] {
  const out: Point[] = [line[0]!];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const pieces = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= pieces; k++) out.push([a[0] + ((b[0] - a[0]) * k) / pieces, a[1] + ((b[1] - a[1]) * k) / pieces]);
  }
  return out;
}

/**
 * Araziyi yollara oturtur: yolun çevresindeki zemin, yolun boyuna yumuşatılmış yüksekliğine çekilir.
 * Böylece yol enine düz olur, yamaçta yana yatmaz. Köprüler ve tüneller araziye dokunmaz;
 * köprülerin tabliyesi ayrıca hesaplanır (`bridges.ts`).
 */
export function carveRoads(grid: HeightGrid, roads: readonly CarveRoad[]): HeightGrid {
  const STEP = 2;
  /** Yol kenarından bu kadar ötede arazi kendi yüksekliğine döner (m). */
  const BLEND = 10;
  /** Boyuna yumuşatmanın yarı penceresi (m). */
  const PROFILE_WINDOW = 24;
  /** Yol kenarından bu kadar öteye kadar zemin yolun düzeyindedir (m): kaldırım (1,8) ve bir hücre. */
  const FLAT_MARGIN = 6;

  const sum = new Float32Array(grid.data.length);
  const weightSum = new Float32Array(grid.data.length);
  const strongest = new Float32Array(grid.data.length);
  // Yolun düz bölümüne düşen düğümler ayrı toplanır: orada komşu yolun yüksekliği karışmaz, yoksa
  // farklı düzeydeki iki şeridin arasında yolun kenarı eğilir ve arazi asfaltın üstüne çıkar.
  const flatSum = new Float32Array(grid.data.length);
  const flatCount = new Float32Array(grid.data.length);

  for (const road of roads) {
    if (road.tunnel || road.bridge || road.line.length < 2) continue;
    const points = road.profile ? road.profile.points : resample(road.line, STEP);
    const raw = points.map(([x, z]) => sampleGrid(grid, x, z));
    const window = Math.round(PROFILE_WINDOW / STEP);
    const profile = road.profile ? road.profile.heights : raw.map((_, i) => {
      let total = 0;
      let count = 0;
      for (let k = Math.max(0, i - window); k <= Math.min(raw.length - 1, i + window); k++) {
        total += raw[k]!;
        count++;
      }
      return total / count;
    });

    // Düz bölüm kaldırımı ve bir ızgara hücresini de kapsar: kaldırımın altında arazi kırılmaz.
    const flat = road.width / 2 + FLAT_MARGIN;
    const reach = flat + BLEND;
    const span = Math.ceil(reach / grid.cell);
    points.forEach(([x, z], index) => {
      const ci = Math.round((x - grid.originX) / grid.cell);
      const cj = Math.round((z - grid.originZ) / grid.cell);
      for (let j = Math.max(0, cj - span); j <= Math.min(grid.rows - 1, cj + span); j++) {
        for (let i = Math.max(0, ci - span); i <= Math.min(grid.cols - 1, ci + span); i++) {
          const distance = Math.hypot(grid.originX + i * grid.cell - x, grid.originZ + j * grid.cell - z);
          if (distance >= reach) continue;
          const t = distance <= flat ? 1 : 1 - (distance - flat) / BLEND;
          const weight = t * t * (3 - 2 * t);
          const node = j * grid.cols + i;
          if (distance <= flat) {
            flatSum[node] = flatSum[node]! + profile[index]!;
            flatCount[node] = flatCount[node]! + 1;
          }
          sum[node] = sum[node]! + weight * profile[index]!;
          weightSum[node] = weightSum[node]! + weight;
          if (weight > strongest[node]!) strongest[node] = weight;
        }
      }
    });
  }

  const data = new Float32Array(grid.data);
  for (let node = 0; node < data.length; node++) {
    if (flatCount[node]! > 0) {
      data[node] = flatSum[node]! / flatCount[node]!;
    } else if (weightSum[node]! > 0) {
      const target = sum[node]! / weightSum[node]!;
      data[node] = data[node]! + (target - data[node]!) * strongest[node]!;
    }
  }
  return { ...grid, data };
}

/**
 * Yol yüzeyini son kez kesite oturtur. Köprü altının indirilmesi, kıyı ve bölge sınırı düzeltmeleri
 * yolun bir yanını bozabilir (yol yana yatar ya da kenarında basamak açılır); sürülen yüzey her
 * durumda kesitin düzeyinde kalır. Deniz tabanına inmiş düğümlere dokunulmaz.
 */
export function pinRoads(grid: HeightGrid, roads: readonly CarveRoad[]): HeightGrid {
  /** Yol kenarından bu kadar öteye kadar zemin sabitlenir (m). */
  const MARGIN = 2.5;
  const sum = new Float32Array(grid.data.length);
  const count = new Float32Array(grid.data.length);
  for (const road of roads) {
    if (road.tunnel || road.bridge || !road.profile) continue;
    const reach = road.width / 2 + MARGIN;
    const span = Math.ceil(reach / grid.cell);
    road.profile.points.forEach(([x, z], index) => {
      const ci = Math.round((x - grid.originX) / grid.cell);
      const cj = Math.round((z - grid.originZ) / grid.cell);
      for (let j = Math.max(0, cj - span); j <= Math.min(grid.rows - 1, cj + span); j++) {
        for (let i = Math.max(0, ci - span); i <= Math.min(grid.cols - 1, ci + span); i++) {
          if (Math.hypot(grid.originX + i * grid.cell - x, grid.originZ + j * grid.cell - z) > reach) continue;
          sum[j * grid.cols + i] = sum[j * grid.cols + i]! + road.profile!.heights[index]!;
          count[j * grid.cols + i] = count[j * grid.cols + i]! + 1;
        }
      }
    });
  }
  const data = new Float32Array(grid.data);
  for (let node = 0; node < data.length; node++) {
    if (count[node]! > 0 && data[node]! >= MIN_LAND - 0.01) data[node] = Math.max(MIN_LAND, sum[node]! / count[node]!);
  }
  return { ...grid, data };
}

/**
 * Deniz çokgenlerinin içindeki düğümleri deniz tabanına indirir, karadakileri en az kıyı
 * yüksekliğine çıkarır. Çokgenler satır satır taranır.
 */
export function applySea(grid: HeightGrid, sea: readonly (readonly Point[])[]): HeightGrid {
  const data = new Float32Array(grid.data);
  const wet = new Uint8Array(data.length);
  for (const ring of sea) {
    for (let j = 0; j < grid.rows; j++) {
      const z = grid.originZ + j * grid.cell;
      const crossings: number[] = [];
      for (let k = 0; k < ring.length; k++) {
        const a = ring[k]!;
        const b = ring[(k + 1) % ring.length]!;
        if (a[1] > z !== b[1] > z) crossings.push(a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      crossings.sort((p, q) => p - q);
      for (let c = 0; c + 1 < crossings.length; c += 2) {
        const from = Math.max(0, Math.ceil((crossings[c]! - grid.originX) / grid.cell));
        const to = Math.min(grid.cols - 1, Math.floor((crossings[c + 1]! - grid.originX) / grid.cell));
        for (let i = from; i <= to; i++) wet[j * grid.cols + i] = 1;
      }
    }
  }
  for (let node = 0; node < data.length; node++) {
    data[node] = wet[node] ? SEA_FLOOR : Math.max(MIN_LAND, data[node]!);
  }
  return { ...grid, data };
}

/** Bir karonun payıyla birlikte yükseklik düğümleri (m), satır satır. */
export function tileHeights(grid: HeightGrid, tileX: number, tileZ: number): Float32Array {
  const startI = Math.round((tileX * TILE_SIZE - HEIGHT_MARGIN * HEIGHT_CELL - grid.originX) / grid.cell);
  const startJ = Math.round((tileZ * TILE_SIZE - HEIGHT_MARGIN * HEIGHT_CELL - grid.originZ) / grid.cell);
  const out = new Float32Array(HEIGHT_NODES * HEIGHT_NODES);
  for (let j = 0; j < HEIGHT_NODES; j++) {
    for (let i = 0; i < HEIGHT_NODES; i++) {
      const gi = Math.min(grid.cols - 1, Math.max(0, startI + i));
      const gj = Math.min(grid.rows - 1, Math.max(0, startJ + j));
      out[j * HEIGHT_NODES + i] = grid.data[gj * grid.cols + gi]!;
    }
  }
  return out;
}

/** Düz bir ızgara: yükseklik verisi yokken ya da testlerde kullanılır. */
export function flatGrid(tiles: { minX: number; minZ: number; maxX: number; maxZ: number }, height: number): HeightGrid {
  const cell = HEIGHT_CELL;
  const cols = ((tiles.maxX - tiles.minX + 1) * TILE_SIZE) / cell + 1 + HEIGHT_MARGIN * 2;
  const rows = ((tiles.maxZ - tiles.minZ + 1) * TILE_SIZE) / cell + 1 + HEIGHT_MARGIN * 2;
  return {
    originX: tiles.minX * TILE_SIZE - HEIGHT_MARGIN * cell,
    originZ: tiles.minZ * TILE_SIZE - HEIGHT_MARGIN * cell,
    cell,
    cols,
    rows,
    data: new Float32Array(cols * rows).fill(height),
  };
}

/**
 * Bölgenin dışında kalan düğümleri düzeltir. Karolar bölgeden biraz taşar ama kıyı çizgisi yalnızca
 * bölgenin içinde bilinir; dışarıda deniz olan yer kara sanılıp ot ve ağaçla kaplanıyordu. `wet`
 * bir noktanın denizde olup olmadığını geniş yükseklik verisinden bildirir.
 */
export function sinkOutside(grid: HeightGrid, region: { minX: number; minZ: number; maxX: number; maxZ: number }, wet: (x: number, z: number) => boolean): HeightGrid {
  const data = new Float32Array(grid.data);
  for (let j = 0; j < grid.rows; j++) {
    for (let i = 0; i < grid.cols; i++) {
      const x = grid.originX + i * grid.cell, z = grid.originZ + j * grid.cell;
      if (x >= region.minX && x <= region.maxX && z >= region.minZ && z <= region.maxZ) continue;
      if (wet(x, z)) data[j * grid.cols + i] = SEA_FLOOR;
    }
  }
  return { ...grid, data };
}
