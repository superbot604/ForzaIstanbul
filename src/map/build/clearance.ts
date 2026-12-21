/**
 * Yollarla binaların çakışmasını giderir. OpenStreetMap'te yol yalnızca bir eksen çizgisidir; genişliği
 * yol türünden tahmin edilir. İstanbul'un dar sokaklarında bu tahmin bina duvarlarının içine taşar,
 * yolun üstünden geçen yapılar (geçit, kapı binası) da zeminden yükselen dolu blok olarak yolu kapatır.
 */
import type { BuildingFeature, RoadFeature } from './osm.ts';
import type { Point } from './geometry.ts';

/** Yol ekseni bir binanın içinde bu kadar ilerliyorsa bina yolun üstündedir ve alınmaz (m). */
const CROSSING_LENGTH = 3;
/** Daraltılan bir sokağın inebileceği en küçük genişlik (m): bir araç rahat geçer. */
export const MIN_STREET_WIDTH = 3.4;
/** Ana yollar tahmin edilen genişliğinin en çok bu oranına kadar daralır; gerisinde bina ayıklanır. */
const MAIN_ROAD_KEEP = 0.75;
/** Duvarın yola bu kadar taşması hoş görülür (m); daha fazlası yolu tıkar. */
const INTRUSION_TOLERANCE = 0.5;
/** Yol kenarıyla duvar arasında bırakılan boşluk (m). */
const WALL_GAP = 0.3;
/** Eksen bu aralıkla örneklenir (m). */
const SAMPLE_STEP = 1;
/**
 * Yolun iki ucundaki bu kadarlık kısım genişlik hesabına girmez (m): garaj girişi ya da çıkmaz sokak
 * çoğu zaman tam bina duvarında biter, bu binanın yolun üstünde olduğu anlamına gelmez.
 */
const END_MARGIN = 4;
const CELL = 32;

interface Indexed {
  building: BuildingFeature;
  minX: number; minZ: number; maxX: number; maxZ: number;
}

function isCarRoad(road: RoadFeature): boolean {
  // Köprü zeminin üstündedir; yaya yolları binaların arasından ve içinden geçebilir.
  return road.kind !== 'path' && road.kind !== 'pedestrian' && !road.bridge;
}

export function pointInRing(ring: readonly Point[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function distanceToSegment(x: number, z: number, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
}

/** Noktanın bina duvarına uzaklığı; nokta binanın içindeyse 0. */
export function distanceToRing(ring: readonly Point[], x: number, z: number): number {
  if (pointInRing(ring, x, z)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    best = Math.min(best, distanceToSegment(x, z, ring[i]!, ring[(i + 1) % ring.length]!));
  }
  return best;
}

/** Binaları kaba bir ızgaraya dizer; bir noktanın yakınındaki binalar hızlı bulunur. */
class BuildingIndex {
  private readonly cells = new Map<string, Indexed[]>();
  private readonly margin: number;

  constructor(buildings: readonly BuildingFeature[], margin: number) {
    this.margin = margin;
    for (const building of buildings) {
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (const [x, z] of building.ring) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
      const entry: Indexed = { building, minX, minZ, maxX, maxZ };
      for (let cz = Math.floor((minZ - margin) / CELL); cz <= Math.floor((maxZ + margin) / CELL); cz++) {
        for (let cx = Math.floor((minX - margin) / CELL); cx <= Math.floor((maxX + margin) / CELL); cx++) {
          const key = `${cx},${cz}`;
          const cell = this.cells.get(key);
          if (cell) cell.push(entry);
          else this.cells.set(key, [entry]);
        }
      }
    }
  }

  near(x: number, z: number): readonly Indexed[] {
    const cell = this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (!cell) return [];
    const { margin } = this;
    return cell.filter((b) => x >= b.minX - margin && x <= b.maxX + margin && z >= b.minZ - margin && z <= b.maxZ + margin);
  }
}

interface Sample {
  x: number;
  z: number;
  /** Örneğin temsil ettiği uzunluk. */
  step: number;
  /** Yolun uçlarından uzakta mı? */
  inner: boolean;
}

function samples(line: readonly Point[]): Sample[] {
  const out: Sample[] = [];
  let total = 0;
  for (let i = 1; i < line.length; i++) total += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
  let travelled = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.max(1, Math.ceil(length / SAMPLE_STEP));
    for (let s = 0; s < count; s++) {
      const t = (s + 0.5) / count;
      const along = travelled + length * t;
      out.push({
        x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, step: length / count,
        inner: along >= END_MARGIN && along <= total - END_MARGIN,
      });
    }
    travelled += length;
  }
  return out;
}

export interface FittedMap {
  roads: RoadFeature[];
  buildings: BuildingFeature[];
  /** Yolun üstünde durduğu için alınmayan binalar. */
  removed: number;
  /** Duvarlara sığması için daraltılan yollar. */
  narrowed: number;
}

/**
 * Önce araç yolunun üstünde duran binaları ayıklar, sonra her yolu iki yanındaki duvarlara sığacak
 * kadar daraltır. Daraltmaya rağmen yolun içinde kalan binalar da ayıklanır: yol her zaman açıktır.
 */
export function fitRoadsToBuildings(roads: readonly RoadFeature[], buildings: readonly BuildingFeature[]): FittedMap {
  const carRoads = roads.filter(isCarRoad);
  const sampled = new Map<number, Sample[]>();
  for (const road of carRoads) sampled.set(road.id, samples(road.line));

  // 1. Ekseni binanın içinden geçen yollar: bina yolun üstündedir.
  const blocked = new Set<number>();
  let index = new BuildingIndex(buildings, 0);
  for (const road of carRoads) {
    const inside = new Map<number, number>();
    for (const sample of sampled.get(road.id)!) {
      for (const { building } of index.near(sample.x, sample.z)) {
        if (pointInRing(building.ring, sample.x, sample.z)) inside.set(building.id, (inside.get(building.id) ?? 0) + sample.step);
      }
    }
    for (const [id, length] of inside) if (length >= CROSSING_LENGTH) blocked.add(id);
  }
  let kept = buildings.filter((building) => !blocked.has(building.id));

  // 2. Yol, ekseniyle en yakın duvar arasındaki boşluğa sığdırılır.
  const widest = carRoads.reduce((max, road) => Math.max(max, road.width), 0);
  index = new BuildingIndex(kept, widest / 2);
  let narrowed = 0;
  const fitted = roads.map((road) => {
    const points = sampled.get(road.id);
    if (!points) return road;
    let clearance = Infinity;
    for (const sample of points) {
      if (!sample.inner) continue;
      for (const { building } of index.near(sample.x, sample.z)) {
        clearance = Math.min(clearance, distanceToRing(building.ring, sample.x, sample.z));
      }
    }
    const floor = road.kind === 'street' || road.kind === 'service'
      ? Math.min(road.width, MIN_STREET_WIDTH)
      : Math.round(road.width * MAIN_ROAD_KEEP * 10) / 10;
    const width = Math.max(floor, Math.round((clearance - WALL_GAP) * 20) / 10);
    if (width >= road.width) return road;
    narrowed++;
    return { ...road, width };
  });

  // 3. En dar yola bile sığmayan binalar.
  for (const road of fitted) {
    const points = sampled.get(road.id);
    if (!points) continue;
    for (const sample of points) {
      if (!sample.inner) continue;
      for (const { building } of index.near(sample.x, sample.z)) {
        if (!blocked.has(building.id) && distanceToRing(building.ring, sample.x, sample.z) < road.width / 2 - INTRUSION_TOLERANCE) blocked.add(building.id);
      }
    }
  }
  kept = kept.filter((building) => !blocked.has(building.id));

  return { roads: fitted, buildings: kept, removed: buildings.length - kept.length, narrowed };
}
