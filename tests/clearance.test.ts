import { describe, expect, it } from 'vitest';
import { distanceToRing, fitRoadsToBuildings, MIN_STREET_WIDTH, pointInRing } from '../src/map/build/clearance';
import type { BuildingFeature, RoadFeature } from '../src/map/build/osm';
import type { Point } from '../src/map/build/geometry';

const box = (minX: number, minZ: number, maxX: number, maxZ: number): Point[] => [
  [minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ],
];
const building = (id: number, ring: Point[]): BuildingFeature => ({ id, height: 12, ring });
const road = (id: number, kind: RoadFeature['kind'], width: number, line: Point[], extra: Partial<RoadFeature> = {}): RoadFeature => ({
  id, kind, width, tunnel: false, bridge: false, line, ...extra,
});

describe('yol ile bina çakışması', () => {
  it('noktanın binaya uzaklığını ölçer; içerideyse sıfırdır', () => {
    const ring = box(0, 0, 10, 10);
    expect(pointInRing(ring, 5, 5)).toBe(true);
    expect(pointInRing(ring, 12, 5)).toBe(false);
    expect(distanceToRing(ring, 5, 5)).toBe(0);
    expect(distanceToRing(ring, 13, 5)).toBeCloseTo(3);
    expect(distanceToRing(ring, 13, 14)).toBeCloseTo(5);
  });

  it('yolun üstünde duran binayı ayıklar, yanındakini bırakır', () => {
    const roads = [road(1, 'primary', 10, [[-50, 0], [50, 0]])];
    const over = building(10, box(-8, -10, 8, 10));
    const beside = building(11, box(20, 8, 40, 30));
    const result = fitRoadsToBuildings(roads, [over, beside]);
    expect(result.buildings.map((b) => b.id)).toEqual([11]);
    expect(result.removed).toBe(1);
    expect(result.roads[0]!.width).toBe(10);
  });

  it('dar sokağı iki yanındaki duvarlara sığdırır', () => {
    const roads = [road(1, 'street', 7, [[-50, 0], [50, 0]])];
    // Duvarlar eksenden 2,5 m uzakta: 7 m'lik tahmin sığmaz.
    const result = fitRoadsToBuildings(roads, [building(10, box(-20, 2.5, 20, 15)), building(11, box(-20, -15, 20, -2.5))]);
    expect(result.buildings).toHaveLength(2);
    expect(result.narrowed).toBe(1);
    expect(result.roads[0]!.width).toBeCloseTo(4.4);
  });

  it('sokak en küçük genişliğin altına inmez; içinde kalan bina ayıklanır', () => {
    const roads = [road(1, 'street', 7, [[-50, 0], [50, 0]])];
    const result = fitRoadsToBuildings(roads, [building(10, box(-5, 0.5, 5, 12)), building(11, box(-20, -15, 20, -3))]);
    expect(result.roads[0]!.width).toBe(MIN_STREET_WIDTH);
    expect(result.buildings.map((b) => b.id)).toEqual([11]);
  });

  it('ana yol fazla daralmaz; yola taşan bina ayıklanır', () => {
    const roads = [road(1, 'primary', 12, [[-50, 0], [50, 0]])];
    const result = fitRoadsToBuildings(roads, [building(10, box(-5, 2, 5, 12)), building(11, box(-20, -25, 20, -5.5))]);
    expect(result.roads[0]!.width).toBe(9);
    expect(result.buildings.map((b) => b.id)).toEqual([11]);
  });

  it('köprü ve yaya yolu binalara dokunmaz', () => {
    const roads = [
      road(1, 'motorway', 15, [[-50, 0], [50, 0]], { bridge: true }),
      road(2, 'path', 2, [[0, -50], [0, 50]]),
    ];
    const result = fitRoadsToBuildings(roads, [building(10, box(-8, -10, 8, 10))]);
    expect(result.buildings).toHaveLength(1);
    expect(result.roads.map((r) => r.width)).toEqual([15, 2]);
  });
});
