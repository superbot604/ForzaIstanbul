import { describe, expect, it } from 'vitest';
import { seaPolygons } from '../src/map/build/coastline';
import {
  clipPolygon, clipPolyline, clipSegment, signedArea, simplify, type Point, type Rect,
} from '../src/map/build/geometry';
import { buildingHeight, extractFeatures, joinDirected, joinRings, type OsmElement } from '../src/map/build/osm';
import { buildTiles } from '../src/map/build/tiles';
import { createProjection } from '../src/map/projection';
import { TILE_SIZE, TILE_UNIT, tileIndex, tileKey } from '../src/map/tileFormat';

const RECT: Rect = { minX: 0, minZ: 0, maxX: 100, maxZ: 100 };

describe('izdüşüm', () => {
  const projection = createProjection({ lat: 41.048, lon: 29.015 });

  it('başlangıç noktası sıfıra düşer; kuzey -Z, doğu +X yönündedir', () => {
    expect(projection.toWorld(41.048, 29.015)).toEqual([0, -0]);
    const [x, z] = projection.toWorld(41.049, 29.016);
    expect(x).toBeGreaterThan(0);
    expect(z).toBeLessThan(0);
    // 0,001 derece enlem yaklaşık 111 m, bu enlemde 0,001 derece boylam yaklaşık 84 m.
    expect(-z).toBeCloseTo(111.3, 0);
    expect(x).toBeCloseTo(84.0, 0);
  });

  it('gidiş-dönüş aynı noktayı verir', () => {
    const [x, z] = projection.toWorld(41.0431, 29.0217);
    const back = projection.toGeo(x, z);
    expect(back.lat).toBeCloseTo(41.0431, 9);
    expect(back.lon).toBeCloseTo(29.0217, 9);
  });

  it('karo dizini eksi koordinatlarda da doğrudur', () => {
    expect(tileIndex(0)).toBe(0);
    expect(tileIndex(TILE_SIZE - 0.01)).toBe(0);
    expect(tileIndex(TILE_SIZE)).toBe(1);
    expect(tileIndex(-0.01)).toBe(-1);
    expect(tileKey(-2, 3)).toBe('-2_3');
  });
});

describe('kırpma', () => {
  it('doğru parçasını dikdörtgene kırpar', () => {
    expect(clipSegment([-50, 50], [150, 50], RECT)).toEqual([[0, 50], [100, 50]]);
    expect(clipSegment([10, 10], [20, 20], RECT)).toEqual([[10, 10], [20, 20]]);
    expect(clipSegment([-10, -10], [-5, 200], RECT)).toBeNull();
  });

  it('dışarı çıkıp geri giren çizgiyi parçalara ayırır', () => {
    const pieces = clipPolyline([[10, 50], [150, 50], [150, 80], [10, 80]], RECT);
    expect(pieces).toEqual([
      [[10, 50], [100, 50]],
      [[100, 80], [10, 80]],
    ]);
  });

  it('içerideki çizgiyi tek parça bırakır', () => {
    const line: Point[] = [[10, 10], [20, 30], [40, 35]];
    expect(clipPolyline(line, RECT)).toEqual([line]);
  });

  it('çokgeni kırpar ve alanı korur', () => {
    const square: Point[] = [[50, 50], [150, 50], [150, 150], [50, 150]];
    const clipped = clipPolygon(square, RECT);
    expect(Math.abs(signedArea(clipped))).toBeCloseTo(2500);
    expect(clipPolygon([[200, 200], [300, 200], [300, 300]], RECT)).toEqual([]);
  });

  it('doğru üzerindeki ara noktaları atar, köşeleri korur', () => {
    const line: Point[] = [[0, 0], [5, 0.01], [10, 0], [10, 10]];
    expect(simplify(line, 0.1)).toEqual([[0, 0], [10, 0], [10, 10]]);
  });
});

describe('kıyı çizgisi', () => {
  it('deniz, gidiş yönünün sağında kalır', () => {
    // Batıdan doğuya giden kıyı: kara solda (kuzeyde), deniz sağda (güneyde, +Z).
    const [sea] = seaPolygons([[[-10, 40], [110, 40]]], RECT);
    expect(sea).toBeDefined();
    expect(Math.abs(signedArea(sea!))).toBeCloseTo(100 * 60);
    expect(sea!.every((point) => point[1] >= 40 - 1e-6)).toBe(true);
  });

  it('ters yönde giden kıyıda deniz öbür tarafta kalır', () => {
    const [sea] = seaPolygons([[[110, 40], [-10, 40]]], RECT);
    expect(Math.abs(signedArea(sea!))).toBeCloseTo(100 * 40);
    expect(sea!.every((point) => point[1] <= 40 + 1e-6)).toBe(true);
  });

  it('köşeyi kesen kıyıda yalnızca köşe deniz olur', () => {
    // Güney kenarından girip doğu kenarından çıkar; sağında güneydoğu köşesi kalır.
    const [sea] = seaPolygons([[[60, 110], [60, 60], [110, 60]]], RECT);
    expect(Math.abs(signedArea(sea!))).toBeCloseTo(40 * 40);
  });

  it('kıyı yoksa deniz üretmez', () => {
    expect(seaPolygons([], RECT)).toEqual([]);
    expect(seaPolygons([[[10, 10], [20, 20]]], RECT)).toEqual([]);
  });
});

describe('OpenStreetMap çıkarımı', () => {
  it('parçaları halkalara ve yönlü zincirlere birleştirir', () => {
    expect(joinRings([[1, 2, 3], [3, 4, 1]])).toEqual([[3, 4, 1, 2, 3]]);
    expect(joinRings([[1, 2, 3], [1, 4, 3]])).toHaveLength(1);
    expect(joinRings([[1, 2, 3]])).toEqual([]);
    expect(joinDirected([[3, 4], [1, 2, 3]])).toEqual([[1, 2, 3, 4]]);
  });

  it('bina yüksekliğini etiketten, yoksa kimliğe bağlı sabit bir değerden alır', () => {
    expect(buildingHeight({ building: 'yes', height: '21.5' }, 1)).toBe(21.5);
    expect(buildingHeight({ building: 'yes', 'building:levels': '5' }, 1)).toBeCloseTo(17);
    const guessed = buildingHeight({ building: 'yes' }, 42);
    expect(guessed).toBe(buildingHeight({ building: 'yes' }, 42));
    expect(guessed).toBeGreaterThanOrEqual(10);
    expect(guessed).toBeLessThanOrEqual(21);
  });

  const origin = { lat: 41, lon: 29 };
  const projection = createProjection(origin);
  /** Dünya metresinden düğüm üretir. */
  const node = (id: number, x: number, z: number): OsmElement => {
    const geo = projection.toGeo(x, z);
    return { type: 'node', id, lat: geo.lat, lon: geo.lon };
  };
  const elements: OsmElement[] = [
    node(1, 10, 10), node(2, 300, 10),
    node(3, 20, 40), node(4, 40, 40), node(5, 40, 60), node(6, 20, 60),
    node(7, -50, 200), node(8, 600, 200),
    node(9, 100, 100), node(10, 120, 100), node(11, 120, 120),
    { type: 'way', id: 100, nodes: [1, 2], tags: { highway: 'primary', name: 'Deneme Caddesi', lanes: '4' } },
    { type: 'way', id: 101, nodes: [3, 6, 5, 4, 3], tags: { building: 'yes', 'building:levels': '3' } },
    { type: 'way', id: 102, nodes: [7, 8], tags: { natural: 'coastline' } },
    { type: 'way', id: 103, nodes: [9, 10, 11, 9], tags: { leisure: 'park' } },
    { type: 'way', id: 104, nodes: [1, 3], tags: { highway: 'steps' } },
    { type: 'way', id: 105, nodes: [1, 4], tags: { highway: 'residential', tunnel: 'yes', oneway: 'yes' } },
  ];
  const features = extractFeatures(elements, projection);
  const options = { name: 'Deneme', origin, region: { minX: 0, minZ: 0, maxX: 512, maxZ: 256 }, dataDate: '2026-01-01' };

  it('yol, bina, alan ve kıyıyı ayırır', () => {
    expect(features.roads.map((road) => road.kind)).toEqual(['primary', 'street']);
    expect(features.roads[0]!.width).toBeCloseTo(4 * 3.3 + 1);
    expect(features.roads[1]).toMatchObject({ tunnel: true, width: 6.5 });
    expect(features.buildings).toHaveLength(1);
    expect(features.areas).toEqual([expect.objectContaining({ kind: 'park' })]);
    expect(features.coastlines).toHaveLength(1);
  });

  it('zeminde durmayan yapıları bina olarak almaz', () => {
    const building = (id: number, tags: Record<string, string>): OsmElement => ({ type: 'way', id, nodes: [3, 6, 5, 4, 3], tags });
    const extra = [
      building(201, { building: 'roof' }),
      building(202, { building: 'yes', layer: '1' }),
      building(203, { building: 'train_station', location: 'underground' }),
      building(204, { building: 'yes', layer: '-2', tunnel: 'yes' }),
      building(205, { building: 'yes', layer: '0' }),
    ];
    const ids = extractFeatures([...elements, ...extra], projection).buildings.map((item) => item.id);
    expect(ids).toEqual([101, 205]);
  });

  it('özellikleri karolara böler', () => {
    const { manifest, tiles } = buildTiles(features, options);
    expect(manifest.tiles).toEqual(['0_0', '1_0']);
    const first = tiles.get('0_0')!;
    const second = tiles.get('1_0')!;

    // Cadde iki karoya kırpılır; parçalar karo sınırında buluşur.
    const road = first.roads.find((r) => r.k === 'primary')!;
    expect(road.p.at(-2)! * TILE_UNIT).toBeCloseTo(TILE_SIZE);
    expect(second.roads[0]!.p[0]).toBe(0);
    expect(second.roads[0]!.p.at(-2)! * TILE_UNIT).toBeCloseTo(300 - TILE_SIZE, 1);
    // Kısa araç tüneli zemindeki yol gibi işlenir.
    expect(first.roads.find((r) => r.k === 'street')!.t).toBeUndefined();

    // Bina tek karoda, saat yönünün tersine ve doğru yükseklikte.
    expect(first.buildings).toHaveLength(1);
    expect(second.buildings).toHaveLength(0);
    const ring: Point[] = [];
    for (let i = 0; i < first.buildings[0]!.p.length; i += 2) ring.push([first.buildings[0]!.p[i]!, first.buildings[0]!.p[i + 1]!]);
    expect(signedArea(ring)).toBeGreaterThan(0);
    expect(first.buildings[0]!.h).toBeCloseTo(10.6);

    // Kıyının güneyi deniz: iki karoda da su alanı ve rıhtım bariyeri var.
    for (const tile of [first, second]) {
      expect(tile.areas.some((area) => area.k === 'sea')).toBe(true);
      expect(tile.barriers).toHaveLength(1);
    }
    expect(first.areas.some((area) => area.k === 'park')).toBe(true);
  });

  it('başlangıcı caddenin üstüne, cadde yönünde koyar', () => {
    // Başlangıç bölge kenarına 50 m'den yakın olamaz; cadde içeride kalsın diye bölge genişletilir.
    const region = { minX: -200, minZ: -200, maxX: 512, maxZ: 256 };
    const { manifest } = buildTiles(features, { ...options, region });
    expect(manifest.spawn.z).toBeCloseTo(10, 1);
    expect(manifest.spawn.x).toBeGreaterThan(50);
    // Cadde +X yönünde uzanır: yön +Z'den +X'e çeyrek tur.
    expect(Math.abs(manifest.spawn.yaw)).toBeCloseTo(Math.PI / 2, 2);
  });

  it('aynı girdi, sırası değişse de aynı çıktıyı verir', () => {
    const once = buildTiles(features, options);
    const again = buildTiles(extractFeatures([...elements].reverse(), projection), options);
    expect(JSON.stringify([...again.tiles])).toBe(JSON.stringify([...once.tiles]));
    expect(again.manifest).toEqual(once.manifest);
  });
});
