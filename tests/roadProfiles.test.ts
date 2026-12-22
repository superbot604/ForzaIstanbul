import { describe, expect, it } from 'vitest';
import { buildRoadNetwork, MAX_GRADE, roadProfile, solveRoadNetwork } from '../src/map/build/roadProfiles.ts';
import type { RoadFeature } from '../src/map/build/osm.ts';

const road = (id: number, kind: RoadFeature['kind'], line: [number, number][], width = 8): RoadFeature => ({ id, kind, width, tunnel: false, bridge: false, line });

/** Kesitte ardışık iki parçanın eğimleri arasındaki en büyük fark. */
function sharpestKink(heights: readonly number[], step: number): number {
  let worst = 0;
  for (let i = 2; i < heights.length; i++) worst = Math.max(worst, Math.abs(heights[i]! - 2 * heights[i - 1]! + heights[i - 2]!) / step);
  return worst;
}

describe('yol ağının kesiti', () => {
  // Hafif yokuş üstünde, yükseklik verisindeki bina gürültüsünü andıran tümsekler.
  const bumpy = (x: number) => x * 0.04 + Math.sin(x / 5) * 1.5;

  it('tümsekli arazide yolu boyuna yumuşatır ama yokuşu izler', () => {
    const network = buildRoadNetwork([road(1, 'primary', [[0, 0], [400, 0]])], (x) => bumpy(x));
    const raw = roadProfile(network, 1)!;
    solveRoadNetwork(network);
    const solved = roadProfile(network, 1)!;
    expect(sharpestKink(solved.heights, 2)).toBeLessThan(sharpestKink(raw.heights, 2) / 5);
    expect(sharpestKink(solved.heights, 2)).toBeLessThan(0.02);
    expect(solved.heights.at(-1)! - solved.heights[0]!).toBeGreaterThan(12);
  });

  it('eğimi yolun sınıfına göre sınırlar', () => {
    // Kısa ve dik bir basamak: ana yol onu uzun bir rampaya yayar.
    const step = (x: number) => (x < 200 ? 0 : 12);
    const network = buildRoadNetwork([road(1, 'primary', [[0, 0], [400, 0]])], (x) => step(x));
    solveRoadNetwork(network);
    const { heights } = roadProfile(network, 1)!;
    let steepest = 0;
    for (let i = 1; i < heights.length; i++) steepest = Math.max(steepest, Math.abs(heights[i]! - heights[i - 1]!) / 2);
    expect(steepest).toBeLessThan(MAX_GRADE.primary * 1.15);
  });

  it('kavşakta yollar aynı düzeyde buluşur, yan yana şeritler aynı düzeyde akar', () => {
    // Yamaçta yan yana iki şerit (aralarında 10 m) ve ikisini kesen bir yol.
    const slope = (x: number, z: number) => z * 0.15 + Math.sin(x / 9);
    const roads = [
      road(1, 'primary', [[0, 0], [200, 0]]),
      road(2, 'primary', [[0, 10], [200, 10]]),
      road(3, 'street', [[100, -60], [100, 0]]),
      road(4, 'street', [[100, 0], [100, 10]]),
    ];
    const network = buildRoadNetwork(roads, slope);
    solveRoadNetwork(network);
    const a = roadProfile(network, 1)!, b = roadProfile(network, 2)!, c = roadProfile(network, 3)!;
    // Kavşak düğümü ortaktır.
    const joint = a.points.findIndex(([x]) => Math.abs(x - 100) < 0.01);
    expect(c.heights.at(-1)).toBeCloseTo(a.heights[joint]!, 6);
    // Ham arazide iki şerit arasında 1,5 m fark vardı.
    for (let i = 0; i < a.heights.length; i += 10) expect(Math.abs(a.heights[i]! - b.heights[i]!)).toBeLessThan(0.75);
  });
});
