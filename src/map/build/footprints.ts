/**
 * OpenStreetMap'te eksik kalan binaları açık bina izi verisinden tamamlar. İzler uydu görüntüsünden
 * çıkarıldığı için kabadır; OpenStreetMap'te çizilmiş bir binayla çakışan iz alınmaz, yani elle çizilmiş
 * veri her zaman önceliklidir.
 */
import type { AreaFeature, BuildingFeature, RoadFeature } from './osm.ts';
import { stableUnit } from './osm.ts';
import { pointInRing } from './clearance.ts';
import { centroid, signedArea, type Point } from './geometry.ts';

/** Bundan küçük izler (m²) kulübe ya da gürültüdür. */
const MIN_AREA = 28;
/** Bundan büyük izler (m²) çoğu zaman birleşmiş bir yapı adasıdır; tek blok olarak fazla kaba durur. */
const MAX_AREA = 6000;
/** Kat yüksekliği ve zemin payı, `buildingHeight` ile aynıdır. */
const FLOOR_HEIGHT = 3.2;
const CELL = 48;
/** Tamamlanan binaların kimlikleri OpenStreetMap kimlikleriyle karışmasın diye bu sayıdan başlar. */
const ID_BASE = 2 ** 40;

interface Box {
  ring: readonly Point[];
  minX: number; minZ: number; maxX: number; maxZ: number;
}

function boxOf(ring: readonly Point[]): Box {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of ring) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  return { ring, minX, minZ, maxX, maxZ };
}

function overlaps(a: Box, b: Box): boolean {
  if (a.maxX < b.minX || a.minX > b.maxX || a.maxZ < b.minZ || a.minZ > b.maxZ) return false;
  const [ax, az] = centroid(a.ring as Point[]);
  if (pointInRing(b.ring, ax, az)) return true;
  const [bx, bz] = centroid(b.ring as Point[]);
  if (pointInRing(a.ring, bx, bz)) return true;
  return a.ring.some(([x, z]) => pointInRing(b.ring, x, z)) || b.ring.some(([x, z]) => pointInRing(a.ring, x, z));
}

/** Izgarada kutuların dizini: çakışma sorgusu yalnızca komşu hücrelere bakar. */
class BoxIndex {
  private readonly cells = new Map<string, Box[]>();

  add(box: Box): void {
    for (const key of this.keys(box)) {
      const cell = this.cells.get(key);
      if (cell) cell.push(box);
      else this.cells.set(key, [box]);
    }
  }

  hits(box: Box): boolean {
    for (const key of this.keys(box)) {
      if (this.cells.get(key)?.some((other) => overlaps(box, other))) return true;
    }
    return false;
  }

  private keys(box: Box): string[] {
    const keys: string[] = [];
    for (let x = Math.floor(box.minX / CELL); x <= Math.floor(box.maxX / CELL); x++) {
      for (let z = Math.floor(box.minZ / CELL); z <= Math.floor(box.maxZ / CELL); z++) keys.push(`${x},${z}`);
    }
    return keys;
  }
}

/** Yol kenarıyla eklenen bina arasında bırakılan kaldırım payı (m). */
const ROAD_GAP = 1.5;
/** Yola taşan iz, merkezine doğru bu oranlara kadar küçültülerek denenir; sığmazsa alınmaz. */
const SHRINK_STEPS = [1, 0.9, 0.8, 0.7, 0.6];
const ROAD_STEP = 2;

interface RoadSample {
  x: number;
  z: number;
  /** Bu noktada binaya yasak yarıçap (m). */
  reach: number;
}

function distanceToRing(ring: readonly Point[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = dx * dx + dz * dz;
    const t = length > 0 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / length)) : 0;
    best = Math.min(best, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  }
  return best;
}

/** Yolları aralıklı noktalara çevirip ızgaraya dizer. Köprüler zeminin üstündedir, altına bina sığar. */
function sampleRoads(roads: readonly RoadFeature[]): Map<string, RoadSample[]> {
  const cells = new Map<string, RoadSample[]>();
  for (const road of roads) {
    if (road.bridge || road.tunnel) continue;
    const walk = road.kind === 'path' || road.kind === 'pedestrian';
    const reach = road.width / 2 + (walk ? 0.3 : ROAD_GAP);
    for (let i = 1; i < road.line.length; i++) {
      const a = road.line[i - 1]!;
      const b = road.line[i]!;
      const pieces = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / ROAD_STEP));
      for (let k = 0; k <= pieces; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / pieces;
        const z = a[1] + ((b[1] - a[1]) * k) / pieces;
        const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
        const cell = cells.get(key);
        if (cell) cell.push({ x, z, reach });
        else cells.set(key, [{ x, z, reach }]);
      }
    }
  }
  return cells;
}

function clearOfRoads(box: Box, roads: Map<string, RoadSample[]>): boolean {
  const pad = 12;
  for (let cx = Math.floor((box.minX - pad) / CELL); cx <= Math.floor((box.maxX + pad) / CELL); cx++) {
    for (let cz = Math.floor((box.minZ - pad) / CELL); cz <= Math.floor((box.maxZ + pad) / CELL); cz++) {
      for (const sample of roads.get(`${cx},${cz}`) ?? []) {
        if (sample.x < box.minX - sample.reach || sample.x > box.maxX + sample.reach) continue;
        if (sample.z < box.minZ - sample.reach || sample.z > box.maxZ + sample.reach) continue;
        if (pointInRing(box.ring, sample.x, sample.z) || distanceToRing(box.ring, sample.x, sample.z) < sample.reach) return false;
      }
    }
  }
  return true;
}

export interface FootprintResult {
  buildings: BuildingFeature[];
  /** Eklenen bina sayısı. */
  added: number;
}

/**
 * Var olan binalarla, suyla ve birbirleriyle çakışmayan izleri bina olarak ekler.
 * @param footprints dünya koordinatında halkalar (ilk nokta sonda yinelenmez)
 */
export function addFootprints(
  buildings: readonly BuildingFeature[],
  footprints: readonly (readonly Point[])[],
  areas: readonly AreaFeature[],
  roads: readonly RoadFeature[] = [],
): FootprintResult {
  const roadSamples = sampleRoads(roads);
  const index = new BoxIndex();
  for (const building of buildings) index.add(boxOf(building.ring));
  const water = areas.filter((area) => area.kind === 'water' || area.kind === 'sea').map((area) => boxOf(area.ring));

  const result = [...buildings];
  let added = 0;
  // Büyük izler önce yerleşir: küçük bir iz büyük bir binanın yerini kapmasın.
  const sorted = footprints
    .map((ring) => ({ ring, area: Math.abs(signedArea(ring)) }))
    .filter((entry) => entry.ring.length >= 3 && entry.area >= MIN_AREA && entry.area <= MAX_AREA)
    .sort((a, b) => b.area - a.area);
  for (const entry of sorted) {
    const [cx, cz] = centroid(entry.ring as Point[]);
    // Yol her zaman önceliklidir: iz yola taşıyorsa küçültülür, yine sığmıyorsa alınmaz.
    let box: Box | null = null;
    for (const scale of SHRINK_STEPS) {
      if (entry.area * scale * scale < MIN_AREA) break;
      const candidate = boxOf(entry.ring.map(([x, z]) => [cx + (x - cx) * scale, cz + (z - cz) * scale] as Point));
      if (clearOfRoads(candidate, roadSamples)) {
        box = candidate;
        break;
      }
    }
    if (!box) continue;
    const ring = box.ring;
    if (water.some((area) => cx >= area.minX && cx <= area.maxX && cz >= area.minZ && cz <= area.maxZ && pointInRing(area.ring, cx, cz))) continue;
    if (index.hits(box)) continue;
    index.add(box);
    // Kimlik konumdan türetilir: veri yeniden indirilse de aynı bina aynı yüksekliği ve cepheyi alır.
    const id = ID_BASE + ((Math.round(cx * 2) * 73856093) ^ (Math.round(cz * 2) * 19349663)) % 2 ** 30 + 2 ** 30;
    result.push({
      id,
      height: (3 + Math.floor(stableUnit(id % 2 ** 31) * 4)) * FLOOR_HEIGHT + 1,
      ring: ring.map(([x, z]) => [x, z] as Point),
    });
    added++;
  }
  return { buildings: result, added };
}
