import { describe, expect, it } from 'vitest';
import { smoothLine, smoothRoads, SMOOTHING } from '../src/map/build/smoothRoads.ts';
import { findCrossings, CROSSING } from '../src/map/build/crossings.ts';
import type { RoadFeature } from '../src/map/build/osm.ts';
import type { Point } from '../src/map/build/geometry.ts';

function road(id: number, line: Point[], width = 8, kind: RoadFeature['kind'] = 'secondary'): RoadFeature {
  return { id, kind, width, tunnel: false, bridge: false, line };
}

/** Çizgideki en büyük yön değişimi (derece). */
function sharpestTurn(line: readonly Point[]): number {
  let worst = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const a = Math.atan2(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
    const b = Math.atan2(line[i + 1]![0] - line[i]![0], line[i + 1]![1] - line[i]![1]);
    let turn = Math.abs(b - a);
    if (turn > Math.PI) turn = Math.PI * 2 - turn;
    worst = Math.max(worst, (turn * 180) / Math.PI);
  }
  return worst;
}

describe('yol yumuşatma', () => {
  it('dik köşeyi küçük adımlı bir yaya çevirir, uçları yerinde bırakır', () => {
    const line: Point[] = [[0, 0], [0, 60], [60, 60]];
    const smooth = smoothLine(line, () => false);
    expect(smooth[0]).toEqual([0, 0]);
    expect(smooth[smooth.length - 1]).toEqual([60, 60]);
    expect(sharpestTurn(line)).toBeCloseTo(90);
    expect(sharpestTurn(smooth)).toBeLessThan(SMOOTHING.step * 2 + 1);
    // Yay köşenin iç yanında kalır, yoldan uzaklaşmaz.
    for (const [x, z] of smooth) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(z).toBeLessThanOrEqual(60);
    }
  });

  it('kavşak noktasına dokunmaz', () => {
    const through = road(1, [[0, 0], [0, 50], [40, 80]]);
    const side = road(2, [[0, 50], [-40, 50]]);
    const [smoothed] = smoothRoads([through, side]);
    expect(smoothed!.line).toEqual(through.line);
  });

  it('küçük dönüşleri olduğu gibi bırakır', () => {
    const line: Point[] = [[0, 0], [0, 50], [1, 100]];
    expect(smoothLine(line, () => false)).toEqual(line);
  });
});

describe('yaya geçitleri', () => {
  const main = road(1, [[0, -80], [0, 0], [0, 80]], 10);
  const cross = road(2, [[-80, 0], [0, 0], [80, 0]], 8);

  it('dört kollu kavşağın her koluna, kesişen yolun dışına bir geçit koyar', () => {
    const crossings = findCrossings([main, cross]);
    expect(crossings).toHaveLength(4);
    for (const crossing of crossings) {
      const distance = Math.hypot(crossing.x, crossing.z);
      expect(distance).toBeCloseTo(crossing.setback);
      // Geçidin kavşağa bakan kenarı kesişen yolun kenarının dışındadır.
      const other = Math.abs(crossing.x) > 1 ? main : cross;
      expect(distance - CROSSING.length / 2).toBeGreaterThan(other.width / 2);
      // Yön kavşağa bakar.
      expect(crossing.x + Math.sin(crossing.yaw) * distance).toBeCloseTo(0);
      expect(crossing.z + Math.cos(crossing.yaw) * distance).toBeCloseTo(0);
    }
  });

  it('otoyola, dar sokağa ve birleşme şeridine geçit koymaz', () => {
    const motorway = road(1, [[0, -80], [0, 0], [0, 80]], 15, 'motorway');
    expect(findCrossings([motorway, cross]).every((c) => Math.abs(c.z) < 1)).toBe(true);
    const lane = road(3, [[-80, 0], [0, 0], [80, 0]], 5, 'street');
    expect(findCrossings([main, lane]).every((c) => Math.abs(c.x) < 1)).toBe(true);
    const slip = road(4, [[0, 0], [30, 80]], 8);
    const merged = findCrossings([main, slip]);
    expect(merged.some((c) => c.z > 1)).toBe(false);
  });

  it('yolun kesintisiz sürdüğü yere geçit koymaz', () => {
    expect(findCrossings([road(1, [[0, 0], [0, 50]]), road(2, [[0, 50], [0, 100]])])).toHaveLength(0);
  });
});
