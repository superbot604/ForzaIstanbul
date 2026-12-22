import type { AreaKind, RoadKind } from '../tileFormat.ts';
import type { Projection } from '../projection.ts';
import type { Point } from './geometry.ts';

/** OpenStreetMap API'sinin JSON çıktısındaki öğeler. */
export interface OsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}
export interface OsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}
export interface OsmRelation {
  type: 'relation';
  id: number;
  members: { type: string; ref: number; role: string }[];
  tags?: Record<string, string>;
}
export type OsmElement = OsmNode | OsmWay | OsmRelation;

export interface RoadFeature {
  id: number;
  kind: RoadKind;
  width: number;
  name?: string;
  tunnel: boolean;
  bridge: boolean;
  /** Tek yönlü yol: 1 çizgi yönünde, -1 ters yönde akar. Trafik ağı bunu okur. */
  oneWay?: 1 | -1;
  line: Point[];
}
export interface BuildingFeature {
  id: number;
  height: number;
  ring: Point[];
  /** Cami: kubbe ve minareyle kurulur. */
  mosque?: boolean;
}
export interface AreaFeature {
  kind: AreaKind;
  ring: Point[];
}
export interface BarrierFeature {
  height: number;
  line: Point[];
}
/** Haritadaki tek noktalık donanım: trafik ışığı, otobüs durağı. */
export interface SpotFeature {
  id: number;
  kind: 'signal' | 'busStop';
  x: number;
  z: number;
}

export interface MapFeatures {
  /** Trafik ışıkları ve duraklar; yoksa sokak donanımı yalnızca yol ağından türetilir. */
  spots?: SpotFeature[];
  roads: RoadFeature[];
  buildings: BuildingFeature[];
  areas: AreaFeature[];
  barriers: BarrierFeature[];
  coastlines: Point[][];
}

const ROADS: Record<string, { kind: RoadKind; width: number; oneWayWidth: number }> = {
  motorway: { kind: 'motorway', width: 15, oneWayWidth: 9 },
  trunk: { kind: 'motorway', width: 15, oneWayWidth: 9 },
  motorway_link: { kind: 'motorway', width: 6, oneWayWidth: 6 },
  trunk_link: { kind: 'motorway', width: 6, oneWayWidth: 6 },
  primary: { kind: 'primary', width: 13, oneWayWidth: 9 },
  primary_link: { kind: 'primary', width: 6, oneWayWidth: 6 },
  secondary: { kind: 'secondary', width: 10.5, oneWayWidth: 8 },
  secondary_link: { kind: 'secondary', width: 6, oneWayWidth: 6 },
  tertiary: { kind: 'tertiary', width: 8.5, oneWayWidth: 7.2 },
  tertiary_link: { kind: 'tertiary', width: 5.5, oneWayWidth: 5.5 },
  unclassified: { kind: 'street', width: 7, oneWayWidth: 6.5 },
  residential: { kind: 'street', width: 7, oneWayWidth: 6.5 },
  living_street: { kind: 'street', width: 6, oneWayWidth: 5 },
  busway: { kind: 'street', width: 6, oneWayWidth: 4.5 },
  service: { kind: 'service', width: 4.5, oneWayWidth: 4 },
  pedestrian: { kind: 'pedestrian', width: 5, oneWayWidth: 5 },
  footway: { kind: 'path', width: 2.4, oneWayWidth: 2.4 },
  path: { kind: 'path', width: 2, oneWayWidth: 2 },
  cycleway: { kind: 'path', width: 2.4, oneWayWidth: 2.4 },
};

const LANE_WIDTH = 3.3;
const FLOOR_HEIGHT = 3.2;

function areaKind(tags: Record<string, string>): AreaKind | null {
  const { natural, landuse, leisure } = tags;
  if (natural === 'water' || leisure === 'swimming_pool') return 'water';
  if (natural === 'wood' || landuse === 'forest') return 'forest';
  if (leisure === 'pitch' || leisure === 'track') return 'pitch';
  if (
    leisure === 'park' || leisure === 'garden' || leisure === 'playground' ||
    landuse === 'grass' || landuse === 'meadow' || landuse === 'flowerbed' ||
    landuse === 'recreation_ground' || landuse === 'cemetery' ||
    natural === 'grassland' || natural === 'scrub'
  ) {
    return 'park';
  }
  if (tags.man_made === 'pier' || (tags.highway === 'pedestrian' && tags.area === 'yes')) return 'plaza';
  return null;
}

/** Kimliğe bağlı, her çalıştırmada aynı çıkan 0..1 arası sayı. */
export function stableUnit(id: number): number {
  let h = (id ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 0xffffffff;
}

/**
 * Zeminde durmayan yapılar: çatı örtüleri, yolun üstünden geçen yapılar (üst geçit, durak örtüsü) ve
 * yeraltındaki yapılar (metro istasyonu, alt geçit). Zeminden yükselen dolu bir blok olarak çizilirlerse
 * üstlerindeki ya da altlarındaki yolu kapatırlar; bu yüzden alınmazlar.
 */
function isOffGround(tags: Record<string, string>): boolean {
  const layer = Number.parseFloat(tags.layer ?? '0');
  return (
    tags.building === 'roof' || tags.bridge !== undefined || tags.tunnel !== undefined ||
    tags.location === 'underground' || (Number.isFinite(layer) && layer !== 0)
  );
}

/** Cami binası mı: ibadethane olarak işaretlenmiş, Müslümanlara ait ya da türü cami olan bina. */
export function isMosque(tags: Record<string, string>): boolean {
  return tags.building === 'mosque' || (tags.amenity === 'place_of_worship' && tags.religion === 'muslim');
}

export function buildingHeight(tags: Record<string, string>, id: number): number {
  const height = Number.parseFloat(tags.height ?? '');
  if (Number.isFinite(height) && height > 1) return Math.min(height, 250);
  const levels = Number.parseFloat(tags['building:levels'] ?? '');
  if (Number.isFinite(levels) && levels > 0) return Math.min(levels, 70) * FLOOR_HEIGHT + 1;
  const kind = tags.building;
  if (kind === 'roof' || kind === 'shed' || kind === 'garage' || kind === 'kiosk' || kind === 'hut') return 3.5;
  if (kind === 'mosque' || kind === 'church' || kind === 'palace') return 16;
  // Etiket yoksa semtin tipik yapısı: 3 ila 6 kat.
  return (3 + Math.floor(stableUnit(id) * 4)) * FLOOR_HEIGHT + 1;
}

/** Uçları birbirine değen yolları halkalara birleştirir. Kapanmayan zincirler atılır. */
export function joinRings(ways: readonly (readonly number[])[]): number[][] {
  const rings: number[][] = [];
  const open = ways.map((way) => [...way]);
  while (open.length) {
    let chain = open.pop()!;
    let grew = true;
    while (chain[0] !== chain[chain.length - 1] && grew) {
      grew = false;
      for (let i = 0; i < open.length; i++) {
        const other = open[i]!;
        const tail = chain[chain.length - 1]!;
        if (other[0] === tail) chain = chain.concat(other.slice(1));
        else if (other[other.length - 1] === tail) chain = chain.concat([...other].reverse().slice(1));
        else continue;
        open.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (chain.length >= 4 && chain[0] === chain[chain.length - 1]) rings.push(chain);
  }
  return rings;
}

/** Ucu uca eklenen yönlü çizgileri zincirlere birleştirir (yön korunur). */
export function joinDirected(ways: readonly (readonly number[])[]): number[][] {
  const byStart = new Map<number, number[]>();
  for (const way of ways) byStart.set(way[0]!, [...way]);
  const ends = new Set(ways.map((way) => way[way.length - 1]!));
  const chains: number[][] = [];
  const taken = new Set<number[]>();
  const follow = (first: number[]) => {
    let chain = first;
    taken.add(first);
    for (;;) {
      const next = byStart.get(chain[chain.length - 1]!);
      if (!next || taken.has(next)) break;
      taken.add(next);
      chain = chain.concat(next.slice(1));
    }
    chains.push(chain);
  };
  // Önce başka hiçbir çizginin bitmediği yerden başlayanlar, sonra kalan (kapalı) halkalar.
  for (const way of byStart.values()) if (!ends.has(way[0]!)) follow(way);
  for (const way of byStart.values()) if (!taken.has(way)) follow(way);
  return chains;
}

/** Ham OpenStreetMap öğelerini oyunun kullandığı özelliklere çevirir. Koordinatlar dünya metresidir. */
export function extractFeatures(elements: readonly OsmElement[], projection: Projection): MapFeatures {
  const nodes = new Map<number, Point>();
  const ways = new Map<number, OsmWay>();
  const relations = new Map<number, OsmRelation>();
  for (const element of elements) {
    if (element.type === 'node') nodes.set(element.id, projection.toWorld(element.lat, element.lon));
    else if (element.type === 'way') ways.set(element.id, element);
    else relations.set(element.id, element);
  }

  const points = (ids: readonly number[]): Point[] => {
    const result: Point[] = [];
    for (const id of ids) {
      const point = nodes.get(id);
      if (point) result.push(point);
    }
    return result;
  };
  /** Kapalı bir düğüm halkasını, son noktası yinelenmeyen çokgene çevirir. */
  const ring = (ids: readonly number[]): Point[] | null => {
    if (ids.length < 4 || ids[0] !== ids[ids.length - 1]) return null;
    const result = points(ids.slice(0, -1));
    return result.length >= 3 ? result : null;
  };

  const features: MapFeatures = { roads: [], buildings: [], areas: [], barriers: [], coastlines: [], spots: [] };
  for (const element of [...elements].sort((a, b) => a.id - b.id)) {
    if (element.type !== 'node' || !element.tags) continue;
    const kind = element.tags.highway === 'traffic_signals' ? 'signal' : element.tags.highway === 'bus_stop' ? 'busStop' : null;
    if (!kind) continue;
    const [x, z] = projection.toWorld(element.lat, element.lon);
    features.spots!.push({ id: element.id, kind, x, z });
  }
  const coast: number[][] = [];
  // Kimlik sırasıyla işlemek çıktıyı girdinin sırasından bağımsız kılar.
  const sortedWays = [...ways.values()].sort((a, b) => a.id - b.id);

  for (const way of sortedWays) {
    const tags = way.tags;
    if (!tags) continue;

    if (tags.natural === 'coastline') {
      coast.push(way.nodes);
      continue;
    }

    if (tags.building && tags.building !== 'no') {
      const outline = isOffGround(tags) ? null : ring(way.nodes);
      if (outline) features.buildings.push({ id: way.id, height: buildingHeight(tags, way.id), ring: outline, ...(isMosque(tags) ? { mosque: true } : {}) });
      continue;
    }

    const area = areaKind(tags);
    if (area) {
      const outline = ring(way.nodes);
      if (outline) features.areas.push({ kind: area, ring: outline });
      continue;
    }

    const road = tags.highway ? ROADS[tags.highway] : undefined;
    if (road && tags.area !== 'yes') {
      const line = points(way.nodes);
      if (line.length < 2) continue;
      const oneWay = tags.oneway === 'yes' || tags.oneway === '-1' || tags.junction === 'roundabout';
      const lanes = Number.parseInt(tags.lanes ?? '', 10);
      const drivable = road.kind !== 'pedestrian' && road.kind !== 'path';
      const width =
        drivable && Number.isFinite(lanes) && lanes > 0
          ? Math.max(lanes * LANE_WIDTH + 1, road.oneWayWidth)
          : oneWay ? road.oneWayWidth : road.width;
      features.roads.push({
        id: way.id,
        kind: road.kind,
        width,
        ...(tags.name ? { name: tags.name } : {}),
        tunnel: tags.tunnel !== undefined && tags.tunnel !== 'no',
        bridge: tags.bridge !== undefined && tags.bridge !== 'no',
        ...(oneWay ? { oneWay: tags.oneway === '-1' ? (-1 as const) : (1 as const) } : {}),
        line,
      });
      continue;
    }

    if (tags.barrier === 'wall' || tags.barrier === 'retaining_wall' || tags.barrier === 'city_wall') {
      const line = points(way.nodes);
      if (line.length >= 2) features.barriers.push({ height: 2.2, line });
    }
  }

  // Çok parçalı alanlar: yalnızca bina ve yeşil alan/su; dış halkaları kullanılır.
  for (const relation of [...relations.values()].sort((a, b) => a.id - b.id)) {
    const tags = relation.tags;
    if (!tags || tags.type !== 'multipolygon') continue;
    const isBuilding = tags.building !== undefined && tags.building !== 'no';
    const area = isBuilding ? null : areaKind(tags);
    if (!isBuilding && !area) continue;
    const outers = relation.members
      .filter((member) => member.type === 'way' && member.role !== 'inner')
      .map((member) => ways.get(member.ref)?.nodes)
      .filter((list): list is number[] => list !== undefined);
    for (const ids of joinRings(outers)) {
      const outline = ring(ids);
      if (!outline) continue;
      if (isBuilding && isOffGround(tags)) continue;
      if (isBuilding) features.buildings.push({ id: relation.id, height: buildingHeight(tags, relation.id), ring: outline, ...(isMosque(tags) ? { mosque: true } : {}) });
      else if (area) features.areas.push({ kind: area, ring: outline });
    }
  }

  features.coastlines = joinDirected(coast).map(points).filter((line) => line.length >= 2);
  return features;
}
