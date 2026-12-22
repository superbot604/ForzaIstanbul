import {
  HEIGHT_CELL, TILE_FORMAT_VERSION, TILE_SIZE, TILE_UNIT, encodeHeights, tileIndex, tileKey,
  type Coords, type MapManifest, type Tile,
} from '../tileFormat.ts';
import { bridgeDecks, deckHeightAt, findUnderpasses, lowerUnderDecks, raiseOverRoads, underpassFaults, UNDERPASS, type BridgeDeck } from './bridges.ts';
import { buildRoadNetwork, lowerNetworkAt, roadProfile, solveRoadNetwork } from './roadProfiles.ts';
import { smoothRoads } from './smoothRoads.ts';
import { findCrossings } from './crossings.ts';
import { placeProps, PROP_KINDS } from './props.ts';
import { fitRoadsToBuildings } from './clearance.ts';
import { addFootprints } from './footprints.ts';
import { buildCoverGrid, encodeCover } from './groundCover.ts';
import { boundaryCrossings, buildBackdrop, footprintsOverTiles, type RoadExit } from './backdrop.ts';
import type { BackdropFile } from '../backdropFormat.ts';
import { buildEvents, type EventPlan } from './events.ts';
import { EVENT_FORMAT_VERSION, OVERVIEW_UNIT, type EventFile, type RoadOverview } from '../eventFormat.ts';
import { seaPolygons } from './coastline.ts';
import { buildTraffic } from './traffic.ts';
import type { TrafficFile } from '../trafficFormat.ts';
import {
  centroid, clipPolygon, clipPolyline, polylineLength, signedArea, simplify,
  type Point, type Rect,
} from './geometry.ts';
import { stableUnit, type MapFeatures, type RoadFeature } from './osm.ts';
import {
  applySea, carveRoads, pinRoads, createHeightGrid, flatGrid, removeSpikes, sampleDem, sampleGrid, sinkOutside, smoothGrid, tileHeights,
  type DemGrid, type HeightGrid,
} from './terrain.ts';
import { heightAlongLine } from '../lineHeight.ts';
import { createProjection } from '../projection.ts';

export interface BuildOptions {
  name: string;
  origin: { lat: number; lon: number };
  /** Bölgenin dünya koordinatlarındaki sınırı (m). */
  region: Rect;
  dataDate: string;
  /** Arka plan için geniş yükseklik verisi, bölge dışı bina izleri ve köprü ekseni (dünya koordinatında). */
  backdrop?: { dem?: DemGrid; footprints: readonly (readonly Point[])[]; bridge: readonly Point[] };
  /** OpenStreetMap'te eksik binaları tamamlayan izler, dünya koordinatında halkalar. */
  footprints?: readonly (readonly Point[])[];
  /** Başlangıç için tercih edilen cadde adı. */
  spawnRoad?: string;
  /** Ham yükseklik verisi. Verilmezse zemin düz kalır. */
  dem?: DemGrid;
  /** Etkinlik planları; rotaları yol ağında bulunur. */
  events?: EventPlan[];
}

export interface BuiltMap {
  manifest: MapManifest;
  tiles: Map<string, Tile>;
  /** Etkinlikler: rota, kapılar ve hedef süreler. */
  events: EventFile;
  /** Küçük harita için bütün araç yolları. */
  overview: RoadOverview;
  /** Uzak arazi, şehir silueti ve köprü. */
  backdrop: BackdropFile;
  /** Sivil araçların gittiği yol ağı. */
  traffic: TrafficFile;
}

const QUAY_HEIGHT = 0.9;

/** Dünya noktalarını karo köşesine göre desimetre tam sayılarına çevirir. */
function encode(points: readonly Point[], originX: number, originZ: number): Coords {
  const coords: Coords = [];
  for (const [x, z] of points) {
    const qx = Math.round((x - originX) / TILE_UNIT);
    const qz = Math.round((z - originZ) / TILE_UNIT);
    // Yuvarlama sonrası üst üste binen noktaları at.
    if (coords.length >= 2 && coords[coords.length - 2] === qx && coords[coords.length - 1] === qz) continue;
    coords.push(qx, qz);
  }
  return coords;
}

/** Halkanın ilk ve son noktası yuvarlamadan sonra aynıysa sondakini atar. */
function encodeRing(points: readonly Point[], originX: number, originZ: number): Coords {
  const coords = encode(points, originX, originZ);
  const n = coords.length;
  if (n >= 4 && coords[0] === coords[n - 2] && coords[1] === coords[n - 1]) coords.length = n - 2;
  return coords;
}

function pickSpawn(roads: readonly RoadFeature[], region: Rect, preferred?: string): Omit<MapManifest['spawn'], 'y'> {
  const inside = (p: Point) => p[0] > region.minX + 50 && p[0] < region.maxX - 50 && p[1] > region.minZ + 50 && p[1] < region.maxZ - 50;
  const rank = (road: RoadFeature) =>
    (road.name === preferred ? 1e6 : 0) +
    (road.kind === 'primary' ? 1e4 : road.kind === 'secondary' ? 5e3 : 0) +
    polylineLength(road.line);
  const candidates = roads
    .filter((road) => !road.tunnel && !road.bridge && road.kind !== 'pedestrian' && road.kind !== 'path')
    .filter((road) => inside(road.line[Math.floor(road.line.length / 2)]!))
    .sort((a, b) => rank(b) - rank(a) || a.id - b.id);
  const road = candidates[0];
  if (!road) return { x: (region.minX + region.maxX) / 2, z: (region.minZ + region.maxZ) / 2, yaw: 0 };
  // Yolun ortasındaki en uzun parçanın ortası: araç şeride paralel başlar.
  let best = 1;
  for (let i = 1; i < road.line.length; i++) {
    const length = (k: number) => Math.hypot(road.line[k]![0] - road.line[k - 1]![0], road.line[k]![1] - road.line[k - 1]![1]);
    if (length(i) > length(best)) best = i;
  }
  const a = road.line[best - 1]!;
  const b = road.line[best]!;
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    x: round((a[0] + b[0]) / 2),
    z: round((a[1] + b[1]) / 2),
    yaw: Math.round(Math.atan2(b[0] - a[0], b[1] - a[1]) * 1000) / 1000,
  };
}

/** Özellikleri 256 m'lik karolara böler. Aynı girdi her zaman aynı çıktıyı verir. */
/** Bölgenin dışındaki düğümlerde zemin örtüsünü sıfırlar: orada ot ve ağaç bitmez. */
function insideOnly<T extends { [index: number]: number; length: number }>(cover: T, originX: number, originZ: number, region: Rect): T {
  const nodes = Math.round(Math.sqrt(cover.length));
  for (let j = 0; j < nodes; j++) {
    for (let i = 0; i < nodes; i++) {
      const x = originX + i * HEIGHT_CELL, z = originZ + j * HEIGHT_CELL;
      if (x < region.minX || x > region.maxX || z < region.minZ || z > region.maxZ) cover[j * nodes + i] = 0;
    }
  }
  return cover;
}

export function buildTiles(source: MapFeatures, options: BuildOptions): BuiltMap {
  const { region } = options;
  // Yollar duvarlara sığdırılır, yolun üstünde duran binalar ayıklanır; sonraki her adım bunu kullanır.
  const fitted = fitRoadsToBuildings(smoothRoads(source.roads), source.buildings);
  // Eksik binalar yollar sığdırıldıktan sonra eklenir: kaba izler yolu daraltamaz, yola taşan iz alınmaz.
  const seaAreas = seaPolygons(source.coastlines, region).map((ring) => ({ kind: 'sea' as const, ring }));
  const filled = addFootprints(fitted.buildings, options.footprints ?? [], [...source.areas, ...seaAreas], fitted.roads);
  const features: MapFeatures = { ...source, roads: fitted.roads, buildings: filled.buildings };
  const minX = tileIndex(region.minX);
  const minZ = tileIndex(region.minZ);
  const maxX = tileIndex(region.maxX - 1e-6);
  const maxZ = tileIndex(region.maxZ - 1e-6);

  const sea = seaPolygons(features.coastlines, region);
  const tileRange = { minX, minZ, maxX, maxZ };
  // Bölge dışında kalan ama karoların üstüne düşen izler de şehir zeminidir: altlarında ot bitmez.
  const outside = footprintsOverTiles(options.backdrop?.footprints ?? [], tileRange);
  const cover = buildCoverGrid(features.roads, [...features.buildings, ...outside], tileRange);
  // Yükseklik: ham veri yumuşatılır, yollara oturtulur, deniz ve kıyı düzeltilir.
  const DEM_SMOOTHING = 18;
  let heights: HeightGrid = options.dem
    ? smoothGrid(createHeightGrid(removeSpikes(options.dem), createProjection(options.origin), tileRange), DEM_SMOOTHING)
    : flatGrid(tileRange, 2);
  // Yollar önce ağ olarak çözülür: boyuna yumuşak, eğimi sınırlı, yan yana şeritlerde eşit düzeyli bir kesit.
  const natural = heights;
  const surfaced = features.roads.filter((road) => road.kind !== 'path' && !road.bridge && !(road.tunnel && road.kind === 'pedestrian'));
  const network = buildRoadNetwork(surfaced, (x, z) => sampleGrid(natural, x, z));
  solveRoadNetwork(network);
  const carve = () =>
    features.roads
      .filter((road) => road.kind !== 'path' && !(road.tunnel && road.kind === 'pedestrian'))
      .map((road) => ({ line: road.line, width: road.width, bridge: road.bridge, tunnel: false, profile: road.bridge ? null : roadProfile(network, road.id) }));
  // Köprüler araziden bağımsızdır: tabliye yükseklikleri yollara oturmuş zeminden hesaplanır.
  const ground = carveRoads(natural, carve());
  const groundAt = (x: number, z: number) => sampleGrid(ground, x, z);
  // Köprünün altından geçen yollar: tabliye yükseltilir, yetmediği yerde alttaki yol yarmaya alınır.
  {
    const first = bridgeDecks(features.roads, groundAt);
    const crossings = findUnderpasses(first, features.roads);
    raiseOverRoads(first, crossings, groundAt);
    for (const under of crossings) {
      const depth = groundAt(under.x, under.z) + UNDERPASS.clearance - deckHeightAt(under);
      if (depth <= 0.05) continue;
      const ramp = Math.max(UNDERPASS.minRamp, (depth * Math.PI) / (2 * UNDERPASS.cutSlope));
      lowerNetworkAt(network, under.road.id, under.x, under.z, depth, under.deck.road.width / 2 + 4, ramp);
    }
    solveRoadNetwork(network);
  }
  const roadSurfaces = carve();
  heights = carveRoads(natural, roadSurfaces);
  // Yarma köprünün bağlandığı uçları da indirmiş olabilir: tabliyeler son zeminden yeniden kurulur.
  const settled = heights;
  const decks = new Map<number, BridgeDeck>();
  for (const deck of bridgeDecks(features.roads, (x, z) => sampleGrid(settled, x, z))) decks.set(deck.road.id, deck);
  const underpasses = findUnderpasses([...decks.values()], features.roads);
  raiseOverRoads([...decks.values()], underpasses, groundAt);
  heights = applySea(lowerUnderDecks(heights, [...decks.values()]), sea);
  const wideDem = options.backdrop?.dem;
  if (wideDem) {
    const projection = createProjection(options.origin);
    /** Geniş yükseklik verisinde deniz yüzeyi sıfıra yakındır. */
    const SEA_LEVEL = 0.6;
    heights = sinkOutside(heights, region, (x, z) => {
      const geo = projection.toGeo(x, z);
      return sampleDem(wideDem, geo.lat, geo.lon) < SEA_LEVEL;
    });
  }

  heights = pinRoads(heights, roadSurfaces);

  const areas = [
    ...sea.map((ring) => ({ kind: 'sea' as const, ring })),
    ...features.areas,
  ];
  const barriers = [
    ...features.coastlines.map((line) => ({ height: QUAY_HEIGHT, line })),
    ...features.barriers,
  ];

  const crossings = findCrossings(features.roads).filter((c) => c.x >= region.minX && c.x < region.maxX && c.z >= region.minZ && c.z < region.maxZ);
  const inRegion = (x: number, z: number) => x >= region.minX && x < region.maxX && z >= region.minZ && z < region.maxZ;
  const props = placeProps(features.spots ?? [], crossings, features.roads, features.buildings).filter((prop) => inRegion(prop.x, prop.z));
  const tiles = new Map<string, Tile>();
  for (let tz = minZ; tz <= maxZ; tz++) {
    for (let tx = minX; tx <= maxX; tx++) {
      const originX = tx * TILE_SIZE;
      const originZ = tz * TILE_SIZE;
      // Karo, bölge sınırının dışına taşmaz.
      const rect: Rect = {
        minX: Math.max(originX, region.minX),
        minZ: Math.max(originZ, region.minZ),
        maxX: Math.min(originX + TILE_SIZE, region.maxX),
        maxZ: Math.min(originZ + TILE_SIZE, region.maxZ),
      };
      const tile: Tile = {
        v: TILE_FORMAT_VERSION, x: tx, z: tz,
        h: encodeHeights(tileHeights(heights, tx, tz)),
        g: encodeCover(insideOnly(cover.tile(tx, tz), originX, originZ, region)),
        roads: [], buildings: [], areas: [], barriers: [],
      };

      for (const road of features.roads) {
        // Yaya alt geçitleri yeraltındadır, yüzeyde çizilmez. Araç tünelleri şimdilik zemindeki yol
        // gibi işlenir; pilot bölgede yalnızca birkaç metrelik iki geçit var.
        if (road.tunnel && (road.kind === 'path' || road.kind === 'pedestrian')) continue;
        const deck = decks.get(road.id);
        const flatLine = deck ? road.line.flat() : null;
        for (const piece of clipPolyline(road.line, rect)) {
          const p = encode(simplify(piece, 0.25), originX, originZ);
          if (p.length < 4) continue;
          const e: number[] = [];
          if (deck && flatLine) {
            for (let i = 0; i < p.length; i += 2) {
              e.push(Math.round(heightAlongLine(flatLine, deck.heights, originX + p[i]! * TILE_UNIT, originZ + p[i + 1]! * TILE_UNIT) * 100));
            }
          }
          tile.roads.push({
            k: road.kind,
            w: Math.round(road.width * 10) / 10,
            p,
            ...(road.bridge ? { b: 1 as const } : {}),
            ...(deck ? { e } : {}),
          });
        }
      }

      const marks: number[] = [];
      for (const crossing of crossings) {
        if (tileIndex(crossing.x) !== tx || tileIndex(crossing.z) !== tz) continue;
        marks.push(
          Math.round((crossing.x - originX) / TILE_UNIT), Math.round((crossing.z - originZ) / TILE_UNIT),
          Math.round(crossing.yaw * 100), Math.round(crossing.width * 10), Math.round(crossing.setback * 10),
        );
      }
      if (marks.length) tile.c = marks;

      const furniture: number[] = [];
      for (const prop of props) {
        if (tileIndex(prop.x) !== tx || tileIndex(prop.z) !== tz) continue;
        furniture.push(Math.round((prop.x - originX) / TILE_UNIT), Math.round((prop.z - originZ) / TILE_UNIT), Math.round(prop.yaw * 100), PROP_KINDS.indexOf(prop.kind));
      }
      if (furniture.length) tile.p = furniture;

      for (const building of features.buildings) {
        const [cx, cz] = centroid(building.ring);
        if (cx < rect.minX || cx >= rect.maxX || cz < rect.minZ || cz >= rect.maxZ) continue;
        // Halka yönü saat yönünün tersine sabitlenir; duvar yüzleri hep dışa bakar.
        const oriented = signedArea(building.ring) < 0 ? [...building.ring].reverse() : building.ring;
        const p = encodeRing(oriented, originX, originZ);
        if (p.length < 6) continue;
        tile.buildings.push({ p, h: Math.round(building.height * 10) / 10, s: Math.floor(stableUnit(building.id) * 1000), ...(building.mosque ? { k: 1 as const } : {}) });
      }

      for (const area of areas) {
        const clipped = clipPolygon(area.ring, rect);
        if (clipped.length < 3) continue;
        const p = encodeRing(clipped, originX, originZ);
        if (p.length >= 6) tile.areas.push({ k: area.kind, p });
      }

      for (const barrier of barriers) {
        for (const piece of clipPolyline(barrier.line, rect)) {
          const p = encode(simplify(piece, 0.25), originX, originZ);
          if (p.length >= 4) tile.barriers.push({ p, h: barrier.height });
        }
      }

      if (tile.roads.length || tile.buildings.length || tile.areas.length || tile.barriers.length) {
        tiles.set(tileKey(tx, tz), tile);
      }
    }
  }

  const spawn = pickSpawn(features.roads, region, options.spawnRoad);
  const manifest: MapManifest = {
    v: TILE_FORMAT_VERSION,
    name: options.name,
    origin: options.origin,
    tileSize: TILE_SIZE,
    minX,
    minZ,
    maxX,
    maxZ,
    tiles: [...tiles.keys()],
    spawn: { x: spawn.x, y: Math.round(sampleGrid(heights, spawn.x, spawn.z) * 100) / 100, z: spawn.z, yaw: spawn.yaw },
    dataDate: options.dataDate,
    attribution: options.dem
      ? '© OpenStreetMap katkıda bulunanlar (ODbL) · Copernicus WorldDEM-30 © DLR e.V. 2010-2014, © Airbus Defence and Space GmbH 2014-2018'
      : '© OpenStreetMap katkıda bulunanlar (ODbL)',
  };

  const events = buildEvents(options.events ?? [], features.roads, (x, z, road) => {
    const deck = decks.get(road.id);
    return deck ? heightAlongLine(road.line.flat(), deck.heights, x, z) : sampleGrid(heights, x, z);
  });
  // Köprünün altında payı kalmayan yol: tabliye yolu duvar gibi keser. Etkinlik rotasındaysa derleme durur.
  for (const { under, gap } of underpassFaults(underpasses, (x, z) => sampleGrid(heights, x, z))) {
    const where = `x ${under.x.toFixed(0)}, z ${under.z.toFixed(0)}: köprü ${under.deck.road.id}, alttaki yol ${under.road.id}, açıklık ${gap.toFixed(1)} m`;
    const near = (ax: number, az: number, bx: number, bz: number) => {
      const dx = bx - ax, dz = bz - az;
      const t = Math.min(1, Math.max(0, ((under.x - ax) * dx + (under.z - az) * dz) / Math.max(1e-9, dx * dx + dz * dz)));
      return Math.hypot(ax + dx * t - under.x, az + dz * t - under.z) < under.road.width / 2 + 4;
    };
    const blocked = events.find((event) => {
      const line: number[] = [];
      for (let i = 0; i + 1 < event.route.length; i += 2) line.push(event.route[i]! * OVERVIEW_UNIT, event.route[i + 1]! * OVERVIEW_UNIT);
      for (let i = 0; i + 2 < (event.path?.length ?? 0); i += 3) line.push(event.path![i]! * OVERVIEW_UNIT, event.path![i + 2]! * OVERVIEW_UNIT);
      for (let i = 0; i + 3 < line.length; i += 2) if (near(line[i]!, line[i + 1]!, line[i + 2]!, line[i + 3]!)) return true;
      return false;
    });
    if (blocked) throw new Error(`"${blocked.name}" rotasını köprü kesiyor (${where})`);
    console.warn(`uyarı: köprünün altında pay yok (${where})`);
  }
  const overview: RoadOverview = {
    v: EVENT_FORMAT_VERSION,
    roads: features.roads
      .filter((road) => road.kind !== 'path' && road.kind !== 'pedestrian')
      .map((road) => ({
        k: road.kind,
        p: simplify(road.line, 1).flatMap((point) => [Math.round(point[0] / OVERVIEW_UNIT), Math.round(point[1] / OVERVIEW_UNIT)]),
      })),
  };
  // Araç yollarının bölgeden çıktığı yerler: oraya bariyer konur.
  const exits: RoadExit[] = [];
  for (const road of features.roads) {
    if (road.kind === 'path' || road.kind === 'pedestrian' || road.tunnel) continue;
    const deck = decks.get(road.id);
    for (const crossing of boundaryCrossings(road.line, region)) {
      const y = deck ? heightAlongLine(road.line.flat(), deck.heights, crossing.x, crossing.z) : sampleGrid(heights, crossing.x, crossing.z);
      exits.push({ ...crossing, y, width: road.width });
    }
  }
  const backdrop = buildBackdrop({
    exits,
    dem: options.backdrop?.dem,
    projection: createProjection(options.origin),
    heights,
    tiles: tileRange,
    region,
    buildings: features.buildings,
    footprints: options.backdrop?.footprints ?? [],
    bridge: options.backdrop?.bridge ?? [],
  });
  const traffic = buildTraffic(features.roads, region, (x, z, road) => {
    const deck = decks.get(road.id);
    return deck ? heightAlongLine(road.line.flat(), deck.heights, x, z) : sampleGrid(heights, x, z);
  });
  return { manifest, tiles, events: { v: EVENT_FORMAT_VERSION, events }, overview, backdrop, traffic };
}
