import { describe, expect, it } from 'vitest';
import { bridgeDecks, deckHeightAt, findUnderpasses, raiseOverRoads, underpassFaults, UNDERPASS } from '../src/map/build/bridges.ts';
import { buildRoadNetwork, lowerNetworkAt, roadProfile, solveRoadNetwork } from '../src/map/build/roadProfiles.ts';
import { carveRoads } from '../src/map/build/terrain.ts';
import type { RoadFeature } from '../src/map/build/osm.ts';
import { flatGrid, sampleGrid } from '../src/map/build/terrain.ts';

const road = (id: number, line: [number, number][], bridge = false): RoadFeature => ({ id, kind: 'primary', width: 8, tunnel: false, bridge, line });

describe('köprünün altından geçen yol', () => {
  // Düz zeminde kısa bir köprü, altından geçen bir yolu ortasında keser: yükseklik verisi ikisini ayıramaz.
  const roads = [
    road(1, [[-100, 0], [-20, 0]]),
    road(2, [[-20, 0], [20, 0]], true),
    road(3, [[20, 0], [100, 0]]),
    road(4, [[0, -120], [0, -40]]),
    road(5, [[0, -40], [0, 120]]),
  ];
  const grid = flatGrid({ minX: -1, minZ: -1, maxX: 0, maxZ: 0 }, 10);
  const decks = bridgeDecks(roads, (x, z) => sampleGrid(grid, x, z));
  const underpasses = findUnderpasses(decks, roads);
  raiseOverRoads(decks, underpasses, (x, z) => sampleGrid(grid, x, z));
  // Kalan pay için alttaki yol, yol ağı boyunca yarmaya alınır.
  const surfaced = roads.filter((item) => !item.bridge);
  const network = buildRoadNetwork(surfaced, (x, z) => sampleGrid(grid, x, z));
  solveRoadNetwork(network);
  for (const under of underpasses) {
    const depth = sampleGrid(grid, under.x, under.z) + UNDERPASS.clearance - deckHeightAt(under);
    lowerNetworkAt(network, under.road.id, under.x, under.z, depth, under.deck.road.width / 2 + 4, Math.max(UNDERPASS.minRamp, (depth * Math.PI) / (2 * UNDERPASS.cutSlope)));
  }
  solveRoadNetwork(network);
  const cut = carveRoads(grid, roads.map((item) => ({ line: item.line, width: item.width, bridge: item.bridge, tunnel: false, profile: item.bridge ? null : roadProfile(network, item.id) })));

  it('kesişmeyi bulur, köprünün yola bağlandığı uçları saymaz', () => {
    expect(underpasses).toHaveLength(1);
    expect(underpasses[0]!.along).toBeCloseTo(20, 3);
  });

  it('tabliye uçlarında yerinde kalır, ortada yükselir', () => {
    const { heights } = decks[0]!;
    expect(heights[0]).toBeCloseTo(10, 3);
    expect(heights.at(-1)).toBeCloseTo(10, 3);
    expect(Math.max(...heights)).toBeCloseTo(10 + UNDERPASS.deckSlope * 20, 1);
  });

  it('kalan pay için alttaki yol yarmaya alınır ve araç geçecek açıklık kalır', () => {
    expect(underpassFaults(underpasses, (x, z) => sampleGrid(cut, x, z))).toHaveLength(0);
    expect(sampleGrid(cut, 0, 0)).toBeLessThan(9);
    // Rampa komşu yola da sürer; uzakta yol eski düzeyindedir.
    expect(sampleGrid(cut, 0, -60)).toBeLessThan(10);
    expect(sampleGrid(cut, 0, 118)).toBeGreaterThan(9.5);
    // Köprünün yola indiği uç yarmaya girmez.
    expect(sampleGrid(cut, -20, 0)).toBeGreaterThan(9.5);
  });

  it('yarma olmadan denetim hatayı yakalar', () => {
    expect(underpassFaults(underpasses, (x, z) => sampleGrid(grid, x, z))).toHaveLength(1);
  });
});
