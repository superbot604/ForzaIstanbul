import { describe, expect, it } from 'vitest';
import { buildTiles } from '../src/map/build/tiles';
import { bridgeDecks, lowerUnderDecks } from '../src/map/build/bridges';
import { extractFeatures, type OsmElement, type RoadFeature } from '../src/map/build/osm';
import {
  applySea, carveRoads, createHeightGrid, flatGrid, removeSpikes, sampleGrid, smoothGrid, tileHeights,
  type DemGrid, type HeightGrid,
} from '../src/map/build/terrain';
import { createProjection } from '../src/map/projection';
import {
  HEIGHT_NODES, SEA_FLOOR, TILE_SIZE, decodeHeights, encodeHeights, heightSampler,
} from '../src/map/tileFormat';

const ONE_TILE = { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };

/** Izgaranın her düğümünü dünya koordinatından hesaplanan yükseklikle doldurur. */
function shaped(grid: HeightGrid, ground: (x: number, z: number) => number): HeightGrid {
  const data = new Float32Array(grid.data.length);
  for (let j = 0; j < grid.rows; j++) {
    for (let i = 0; i < grid.cols; i++) data[j * grid.cols + i] = ground(grid.originX + i * grid.cell, grid.originZ + j * grid.cell);
  }
  return { ...grid, data };
}

describe('yükseklik kodlaması', () => {
  it('santimetre duyarlığında gidip gelir', () => {
    const heights = [0, 1.234, -2, 87.659, 87.66, 3];
    const back = decodeHeights(encodeHeights(heights));
    heights.forEach((value, i) => expect(back[i]).toBeCloseTo(value, 2));
  });

  it('örnekleyici düğümlerde tam değeri, arada ara değeri verir', () => {
    const grid = shaped(flatGrid(ONE_TILE, 0), (x, z) => 4 + 0.1 * x - 0.03 * z);
    const sample = heightSampler(0, 0, tileHeights(grid, 0, 0));
    expect(sample(0, 0)).toBeCloseTo(4, 4);
    expect(sample(100, 40)).toBeCloseTo(4 + 10 - 1.2, 4);
    expect(sample(101.5, 43)).toBeCloseTo(4 + 10.15 - 1.29, 4);
    // Komşu karoların kenar düğümleri ortaktır: sınırda aynı yükseklik okunur.
    const wide = shaped(flatGrid({ minX: 0, minZ: 0, maxX: 1, maxZ: 0 }, 0), (x, z) => 0.05 * x + 0.02 * z);
    const left = heightSampler(0, 0, tileHeights(wide, 0, 0));
    const right = heightSampler(1, 0, tileHeights(wide, 1, 0));
    for (const z of [0, 33, 255]) expect(left(TILE_SIZE, z)).toBeCloseTo(right(TILE_SIZE, z), 4);
    expect(tileHeights(wide, 1, 0)).toHaveLength(HEIGHT_NODES * HEIGHT_NODES);
  });
});

describe('ham yükseklik verisi', () => {
  const origin = { lat: 41.048, lon: 29.015 };
  const projection = createProjection(origin);
  // Doğuya doğru yükselen 9 × 9 noktalık veri; ortasında tek noktalık 40 m'lik çıkıntı (bina çatısı).
  const dem: DemGrid = { west: 29.013, east: 29.022, south: 41.043, north: 41.052, width: 9, height: 9, data: [] };
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) dem.data.push(x * 5 + (x === 4 && y === 4 ? 40 : 0));

  it('tek noktalık çıkıntı silinir, yamaç korunur', () => {
    const cleaned = removeSpikes(dem);
    expect(cleaned.data[4 * 9 + 4]).toBe(20);
    expect(cleaned.data[4 * 9 + 2]).toBe(10);
    expect(cleaned.data[4 * 9 + 6]).toBe(30);
  });

  it('dünya ızgarasına doğru yönde aktarılır', () => {
    const grid = createHeightGrid(removeSpikes(dem), projection, ONE_TILE);
    // Doğu (+X) yüksektir; kuzey-güney yönünde eğim yoktur.
    expect(sampleGrid(grid, 200, 100)).toBeGreaterThan(sampleGrid(grid, 20, 100) + 5);
    expect(sampleGrid(grid, 100, 20)).toBeCloseTo(sampleGrid(grid, 100, 200), 3);
  });

  it('yumuşatma düz yamacı değiştirmez, basamağı yayar', () => {
    const plane = shaped(flatGrid(ONE_TILE, 0), (x) => 0.1 * x);
    expect(sampleGrid(smoothGrid(plane, 18), 128, 128)).toBeCloseTo(12.8, 2);
    const step = smoothGrid(shaped(flatGrid(ONE_TILE, 0), (x) => (x < 128 ? 0 : 10)), 18);
    expect(sampleGrid(step, 128, 128)).toBeGreaterThan(3);
    expect(sampleGrid(step, 128, 128)).toBeLessThan(7);
    expect(sampleGrid(step, 40, 128)).toBeCloseTo(0, 1);
  });
});

describe('yolları araziye oturtma', () => {
  // Güneye doğru %20 yamaç; yol yamacı enine keser (doğu-batı).
  const hillside = shaped(flatGrid(ONE_TILE, 0), (_, z) => 0.2 * z);

  it('yol enine düzleşir, uzakta arazi değişmez', () => {
    const carved = carveRoads(hillside, [{ line: [[0, 100], [256, 100]], width: 8, bridge: false, tunnel: false }]);
    const middle = sampleGrid(carved, 128, 100);
    expect(middle).toBeCloseTo(20, 1);
    expect(sampleGrid(carved, 128, 96)).toBeCloseTo(middle, 1);
    expect(sampleGrid(carved, 128, 104)).toBeCloseTo(middle, 1);
    expect(sampleGrid(carved, 128, 140)).toBeCloseTo(28, 3);
    expect(sampleGrid(carved, 128, 60)).toBeCloseTo(12, 3);
  });

  it('tünel araziye dokunmaz', () => {
    const carved = carveRoads(hillside, [{ line: [[0, 100], [256, 100]], width: 8, bridge: false, tunnel: true }]);
    expect(Array.from(carved.data)).toEqual(Array.from(hillside.data));
  });

  it('köprü araziye dokunmaz', () => {
    const carved = carveRoads(hillside, [{ line: [[0, 100], [256, 100]], width: 8, bridge: true, tunnel: false }]);
    expect(Array.from(carved.data)).toEqual(Array.from(hillside.data));
  });
});

describe('köprü tabliyesi', () => {
  const road = (id: number, line: [number, number][], bridge = false): RoadFeature => ({ id, kind: 'street', width: 8, tunnel: false, bridge, line });
  // Ortasında 12 m derinliğinde vadi olan arazi; batıdan doğuya 4 m yükselir.
  const ground = (x: number) => 20 + x / 64 - 12 * Math.max(0, 1 - Math.abs(x - 128) / 40);
  const valley = shaped(flatGrid(ONE_TILE, 0), ground);
  const sample = (x: number, z: number) => sampleGrid(valley, x, z);

  it('zemine bağlanan iki uç arasında sabit eğimle uzanır', () => {
    const roads = [road(1, [[0, 128], [64, 128]]), road(2, [[64, 128], [128, 128], [192, 128]], true), road(3, [[192, 128], [256, 128]])];
    const [deck] = bridgeDecks(roads, sample);
    expect(deck!.anchored).toEqual([true, true]);
    expect(deck!.heights[0]).toBeCloseTo(21, 3);
    expect(deck!.heights[1]).toBeCloseTo(22, 3);
    expect(deck!.heights[2]).toBeCloseTo(23, 3);
  });

  it('art arda köprüler tek eğimle birleşir, boşta kalan uç düz devam eder', () => {
    const chained = [
      road(1, [[0, 128], [64, 128]]),
      road(2, [[64, 128], [128, 128]], true),
      road(3, [[128, 128], [192, 128]], true),
      road(4, [[192, 128], [256, 128]]),
    ];
    const decks = bridgeDecks(chained, sample);
    // Ortadaki birleşim vadinin dibinde değil, iki ucun ortalamasındadır.
    expect(decks[0]!.heights[1]).toBeCloseTo(22, 2);
    expect(decks[1]!.heights[0]).toBeCloseTo(22, 2);

    const open = bridgeDecks([road(1, [[0, 128], [64, 128]]), road(2, [[64, 128], [128, 128], [200, 128]], true)], sample);
    expect(open[0]!.anchored).toEqual([true, false]);
    expect(open[0]!.heights).toEqual([open[0]!.heights[0], open[0]!.heights[0], open[0]!.heights[0]]);
  });

  it('tabliyenin altındaki arazi tabliyeye gömülmez, uçlara dokunulmaz', () => {
    // Köprünün ortasında 6 m'lik tümsek: yükseklik verisi köprünün kendisini de ölçer.
    const bump = shaped(flatGrid(ONE_TILE, 0), (x) => 20 + 6 * Math.max(0, 1 - Math.abs(x - 128) / 30));
    const roads = [road(1, [[0, 128], [64, 128]]), road(2, [[64, 128], [192, 128]], true), road(3, [[192, 128], [256, 128]])];
    const decks = bridgeDecks(roads, (x, z) => sampleGrid(bump, x, z));
    const lowered = lowerUnderDecks(bump, decks);
    expect(sampleGrid(lowered, 128, 128)).toBeLessThanOrEqual(19.5 + 1e-4);
    expect(sampleGrid(lowered, 128, 128 + 3)).toBeLessThanOrEqual(19.5 + 1e-4);
    // Uzaktaki arazi ve köprünün uçları değişmez.
    expect(sampleGrid(lowered, 128, 128 + 30)).toBeCloseTo(26, 3);
    expect(sampleGrid(lowered, 64, 128)).toBeCloseTo(20, 3);
  });
});

describe('deniz', () => {
  it('denizdeki düğümler tabana iner, kara kıyı yüksekliğinin altına düşmez', () => {
    const land = shaped(flatGrid(ONE_TILE, 0), (x) => 0.05 * x - 2);
    const grid = applySea(land, [[[-50, 128], [300, 128], [300, 300], [-50, 300]]]);
    expect(sampleGrid(grid, 100, 200)).toBe(SEA_FLOOR);
    expect(sampleGrid(grid, 8, 60)).toBeCloseTo(1.2, 4);
    expect(sampleGrid(grid, 200, 60)).toBeCloseTo(8, 4);
  });
});

describe('yükseklikli karo üretimi', () => {
  const origin = { lat: 41.048, lon: 29.015 };
  const projection = createProjection(origin);
  const at = (x: number, z: number) => projection.toGeo(x, z);
  const node = (id: number, x: number, z: number): OsmElement => ({ type: 'node', id, ...at(x, z) });
  const elements: OsmElement[] = [
    node(1, 0, 100), node(2, 256, 100),
    { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'primary', name: 'Deneme Caddesi' } },
  ];
  // Her yerde 30 m, doğuya doğru hafif yükselen veri.
  const dem: DemGrid = { west: 29.005, east: 29.025, south: 41.04, north: 41.056, width: 5, height: 5, data: [] };
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) dem.data.push(30 + x * 4);
  const options = { name: 'Deneme', origin, region: { minX: 0, minZ: 0, maxX: 256, maxZ: 256 }, dataDate: '2026-01-01', dem };

  it('karolar yükseklik taşır ve başlangıç zemine oturur', () => {
    const { manifest, tiles } = buildTiles(extractFeatures(elements, projection), options);
    const tile = tiles.get('0_0')!;
    expect(tile.h).toHaveLength(HEIGHT_NODES * HEIGHT_NODES);
    const sample = heightSampler(0, 0, decodeHeights(tile.h));
    expect(sample(128, 100)).toBeGreaterThan(30);
    expect(sample(128, 100)).toBeLessThan(46);
    expect(sample(240, 100)).toBeGreaterThan(sample(16, 100));
    expect(manifest.spawn.y).toBeCloseTo(sample(manifest.spawn.x, manifest.spawn.z), 1);
  });

  it('yükseklik verisi yoksa zemin düz kalır', () => {
    const { tiles } = buildTiles(extractFeatures(elements, projection), { ...options, dem: undefined });
    const heights = decodeHeights(tiles.get('0_0')!.h);
    expect(new Set(heights).size).toBe(1);
  });
});
