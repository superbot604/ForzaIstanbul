/**
 * Trafik ağı: araç yollarını kavşaklarda bölerek düğümler ve bağlar çıkarır. Sivil araçlar oyunda bu
 * ağın üstünde gider; oyun yol aramaz, yükseklik sormaz. Bağlar bölge sınırının biraz içinde biter:
 * trafik, oyuncunun da geçemediği sınıra dayanmaz.
 */
import { TRAFFIC_FORMAT_VERSION, TRAFFIC_UNIT, type TrafficFile, type TrafficLink } from '../trafficFormat.ts';
import { clipPolyline, type Point, type Rect } from './geometry.ts';
import type { RoadFeature } from './osm.ts';

/** Trafiğin girdiği yol türleri: servis yolları, yaya yolları ve patikalar girmez. */
const TRAFFIC_KINDS: ReadonlySet<RoadFeature['kind']> = new Set(['motorway', 'primary', 'secondary', 'tertiary', 'street']);
/** Bağlar bölge sınırından bu kadar içeride biter (m). */
const EDGE_INSET = 30;
/** Yükseklik bu aralıkla örneklenir (m); sonra doğrusal sayılabilecek noktalar atılır. */
const SAMPLE_STEP = 6;
const TOLERANCE = 0.12;
/** Bundan dar yola trafik girmez (m): araç sığmaz. */
const MIN_WIDTH = 3.2;
/** Bundan kısa çıkmaz sokaklar ağa alınmaz (m): araç girip kaybolmasın. */
const MIN_DEAD_END = 90;

export type TrafficHeight = (x: number, z: number, road: RoadFeature) => number;

type Point3 = [number, number, number];

const keyOf = (point: Point) => `${Math.round(point[0] * 100)},${Math.round(point[1] * 100)}`;

/** Üç boyutta doğrusal sayılabilecek ara noktaları atar (Douglas–Peucker). Uçlar korunur. */
function simplify3(line: readonly Point3[], tolerance: number): Point3[] {
  if (line.length <= 2) return [...line];
  const keep = new Array<boolean>(line.length).fill(false);
  keep[0] = keep[line.length - 1] = true;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const a = line[first]!, b = line[last]!;
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const lengthSq = dx * dx + dy * dy + dz * dz;
    let worst = -1;
    let worstDistance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const p = line[i]!;
      const t = lengthSq > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / lengthSq)) : 0;
      const distance = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t, p[2] - a[2] - dz * t);
      if (distance > worstDistance) {
        worst = i;
        worstDistance = distance;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([first, worst], [worst, last]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

interface Piece {
  road: RoadFeature;
  line: Point[];
}

/** Yollardan trafik ağını kurar. Aynı girdi her zaman aynı çıktıyı verir. */
export function buildTraffic(roads: readonly RoadFeature[], region: Rect, height: TrafficHeight): TrafficFile {
  const inner: Rect = {
    minX: region.minX + EDGE_INSET, minZ: region.minZ + EDGE_INSET,
    maxX: region.maxX - EDGE_INSET, maxZ: region.maxZ - EDGE_INSET,
  };
  let pieces: Piece[] = [];
  for (const road of [...roads].sort((a, b) => a.id - b.id)) {
    if (!TRAFFIC_KINDS.has(road.kind) || road.width < MIN_WIDTH) continue;
    for (const line of clipPolyline(road.line, inner)) {
      // Tek yönlü yol hep gidiş yönünde saklanır.
      pieces.push({ road, line: road.oneWay === -1 ? [...line].reverse() : line });
    }
  }

  // Kavşaklarda böl: bir parçanın ucu olan ya da birden çok parçanın geçtiği her nokta düğümdür.
  const split = (source: readonly Piece[]): Piece[] => {
    const uses = new Map<string, number>();
    for (const piece of source) {
      const seen = new Set<string>();
      piece.line.forEach((point, i) => {
        const key = keyOf(point);
        const end = i === 0 || i === piece.line.length - 1;
        // Uç noktalar tek başına düğüm sayılır; ara noktalar başka bir parçayla paylaşılıyorsa.
        if (end) uses.set(key, (uses.get(key) ?? 0) + 2);
        else if (!seen.has(key)) uses.set(key, (uses.get(key) ?? 0) + 1);
        seen.add(key);
      });
    }
    const out: Piece[] = [];
    for (const piece of source) {
      let current: Point[] = [piece.line[0]!];
      for (let i = 1; i < piece.line.length; i++) {
        current.push(piece.line[i]!);
        if (i === piece.line.length - 1 || (uses.get(keyOf(piece.line[i]!)) ?? 0) > 1) {
          out.push({ road: piece.road, line: current });
          current = [piece.line[i]!];
        }
      }
    }
    return out;
  };
  const lengthOf = (line: readonly Point[]) => {
    let total = 0;
    for (let i = 1; i < line.length; i++) total += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
    return total;
  };
  const nearEdge = (point: Point) =>
    point[0] - inner.minX < 1 || inner.maxX - point[0] < 1 || point[1] - inner.minZ < 1 || inner.maxZ - point[1] < 1;

  pieces = split(pieces).filter((piece) => lengthOf(piece.line) > 0.5);
  // Kısa çıkmazları ayıkla; ayıklanınca ortaya çıkan yeni çıkmazlar için yinele. Bölge kenarındaki
  // uçlar çıkmaz değildir: araç oradan şehirden çıkar.
  for (let pass = 0; pass < 8; pass++) {
    const degree = new Map<string, number>();
    for (const piece of pieces) {
      for (const point of [piece.line[0]!, piece.line[piece.line.length - 1]!]) degree.set(keyOf(point), (degree.get(keyOf(point)) ?? 0) + 1);
    }
    const kept = pieces.filter((piece) => {
      const ends = [piece.line[0]!, piece.line[piece.line.length - 1]!];
      const dead = ends.some((point) => degree.get(keyOf(point)) === 1 && !nearEdge(point));
      return !dead || lengthOf(piece.line) >= MIN_DEAD_END;
    });
    if (kept.length === pieces.length) break;
    pieces = kept;
  }

  const ids = new Map<string, number>();
  const nodeOf = (point: Point): number => {
    const key = keyOf(point);
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    return id;
  };
  const links: TrafficLink[] = [];
  for (const { road, line } of pieces) {
    // Yükseklik sık örneklenir: iki köşe arasında arazi doğrusal değildir.
    const dense: Point3[] = [];
    for (let i = 0; i < line.length; i++) {
      const [x, z] = line[i]!;
      if (i > 0) {
        const [px, pz] = line[i - 1]!;
        const steps = Math.ceil(Math.hypot(x - px, z - pz) / SAMPLE_STEP);
        for (let k = 1; k < steps; k++) {
          const t = k / steps;
          const sx = px + (x - px) * t, sz = pz + (z - pz) * t;
          dense.push([sx, height(sx, sz, road), sz]);
        }
      }
      dense.push([x, height(x, z, road), z]);
    }
    links.push({
      a: nodeOf(line[0]!),
      b: nodeOf(line[line.length - 1]!),
      k: road.kind,
      w: Math.round(road.width * 10) / 10,
      ...(road.oneWay ? { o: 1 as const } : {}),
      p: simplify3(dense, TOLERANCE).flatMap((point) => point.map((value) => Math.round(value / TRAFFIC_UNIT))),
    });
  }
  return { v: TRAFFIC_FORMAT_VERSION, nodes: ids.size, links };
}
