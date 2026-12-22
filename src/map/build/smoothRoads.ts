/**
 * Yol çizgilerini yumuşatır. OpenStreetMap'te viraj birkaç düz parçadan oluşur; araç her köşede
 * yön değiştirir ve yol köşeli görünür. Burada her köşe, iki komşu parçaya teğet bir yayla
 * değiştirilir. Başka bir yolla paylaşılan noktalar (kavşaklar) ve yolun uçları yerinde kalır:
 * yol ağı kopmaz, rota bulma aynı düğümleri görür.
 */
import type { Point } from './geometry.ts';
import type { RoadFeature } from './osm.ts';

export const SMOOTHING = {
  /** Bundan küçük dönüşler (derece) olduğu gibi bırakılır. */
  minTurn: 4,
  /** Yayın köşeden iki yana en çok uzanacağı mesafe (m). */
  maxReach: 22,
  /** Yay, komşu parçanın en çok bu kadarını kullanır; ardışık köşelerin yayları çakışmaz. */
  share: 0.5,
  /** Yay üstünde iki nokta arasındaki en büyük yön değişimi (derece). */
  step: 5,
} as const;

function key(point: Point): string {
  return `${Math.round(point[0] * 100)},${Math.round(point[1] * 100)}`;
}

/** Tek bir çizgiyi yumuşatır; `fixed` yerinde kalması gereken noktaları bildirir. */
export function smoothLine(line: readonly Point[], fixed: (point: Point, index: number) => boolean): Point[] {
  if (line.length < 3) return line.map((point) => [point[0], point[1]]);
  const out: Point[] = [[line[0]![0], line[0]![1]]];
  for (let i = 1; i < line.length - 1; i++) {
    const p = line[i]!;
    const a = line[i - 1]!;
    const b = line[i + 1]!;
    const inLength = Math.hypot(p[0] - a[0], p[1] - a[1]);
    const outLength = Math.hypot(b[0] - p[0], b[1] - p[1]);
    if (fixed(p, i) || inLength < 1e-6 || outLength < 1e-6) { out.push([p[0], p[1]]); continue; }
    const ux = (p[0] - a[0]) / inLength, uz = (p[1] - a[1]) / inLength;
    const vx = (b[0] - p[0]) / outLength, vz = (b[1] - p[1]) / outLength;
    const turn = (Math.acos(Math.max(-1, Math.min(1, ux * vx + uz * vz))) * 180) / Math.PI;
    // Geri dönen çizgi (U dönüşü) veri hatasıdır; dokunulmaz.
    if (turn < SMOOTHING.minTurn || turn > 150) { out.push([p[0], p[1]]); continue; }
    const reach = Math.min(SMOOTHING.maxReach, inLength * SMOOTHING.share, outLength * SMOOTHING.share);
    const startX = p[0] - ux * reach, startZ = p[1] - uz * reach;
    const endX = p[0] + vx * reach, endZ = p[1] + vz * reach;
    const pieces = Math.max(2, Math.ceil(turn / SMOOTHING.step));
    // İkinci derece eğri: uçlarda komşu parçalara teğettir.
    for (let k = 0; k <= pieces; k++) {
      const t = k / pieces;
      const s = 1 - t;
      out.push([s * s * startX + 2 * s * t * p[0] + t * t * endX, s * s * startZ + 2 * s * t * p[1] + t * t * endZ]);
    }
  }
  const last = line[line.length - 1]!;
  out.push([last[0], last[1]]);
  return out;
}

/** Bütün yolları yumuşatır; birden çok yolun (ya da aynı yolun iki kez) geçtiği noktalar sabittir. */
export function smoothRoads(roads: readonly RoadFeature[]): RoadFeature[] {
  const uses = new Map<string, number>();
  for (const road of roads) {
    for (const point of road.line) uses.set(key(point), (uses.get(key(point)) ?? 0) + 1);
  }
  return roads.map((road) => ({ ...road, line: smoothLine(road.line, (point) => (uses.get(key(point)) ?? 0) > 1) }));
}
