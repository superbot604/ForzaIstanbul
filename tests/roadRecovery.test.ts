import { describe, expect, it } from 'vitest';
import { TILE_FORMAT_VERSION, HEIGHT_NODES, encodeHeights, type Tile } from '../src/map/tileFormat';
import { RECOVERY_STRIDE, addRecoveryPoints, nearestRecoveryPoint } from '../src/world/roadRecovery';
import { buildTileGeometry } from '../src/world/tileGeometry';

describe('araç kurtarma noktaları', () => {
  // Doğuya giden düz yol (z = 10) ve güneye giden ikinci yol (x = 100).
  const points: number[] = [];
  addRecoveryPoints(points, [0, 10, 20, 10, 40, 10], () => 5);
  addRecoveryPoints(points, [100, 0, 100, 20, 100, 40], () => 7);
  const sets = [new Float32Array(points)];

  it('en yakın yol noktasını ve yüksekliğini bulur', () => {
    const point = nearestRecoveryPoint(sets, 22, 30, 0)!;
    expect([point.x, point.y, point.z]).toEqual([20, 5, 10]);
    expect(point.distance).toBeCloseTo(Math.hypot(2, 20), 4);
    expect(nearestRecoveryPoint(sets, 90, 25, 0)!.y).toBe(7);
  });

  it('yol yönlerinden aracın baktığı tarafa yakın olanı seçer', () => {
    // Doğuya bakan araç doğuya (+X: yön π/2), batıya bakan araç batıya döner.
    expect(nearestRecoveryPoint(sets, 20, 12, Math.PI / 2 - 0.4)!.yaw).toBeCloseTo(Math.PI / 2, 5);
    expect(nearestRecoveryPoint(sets, 20, 12, -Math.PI / 2 + 0.4)!.yaw).toBeCloseTo(-Math.PI / 2, 5);
    // Güneye giden yolda kuzeye bakan araç kuzeye döner.
    expect(Math.abs(nearestRecoveryPoint(sets, 100, 20, Math.PI)!.yaw)).toBeCloseTo(Math.PI, 5);
  });

  it('su seviyesindeki noktaları almaz, nokta yoksa null döner', () => {
    const wet: number[] = [];
    addRecoveryPoints(wet, [0, 0, 10, 0, 20, 0], (x) => (x < 15 ? -2 : 3));
    expect(wet.length).toBe(RECOVERY_STRIDE);
    expect(wet[0]).toBe(20);
    expect(nearestRecoveryPoint([new Float32Array(0)], 0, 0, 0)).toBeNull();
  });

  it('karo geometrisi araç yollarından nokta üretir; yaya yolu ve tünel hariç', () => {
    const base: Tile = {
      v: TILE_FORMAT_VERSION, x: 0, z: 0, h: encodeHeights(new Float32Array(HEIGHT_NODES * HEIGHT_NODES).fill(4)),
      roads: [], buildings: [], areas: [], barriers: [],
    };
    const count = (roads: Tile['roads']) => buildTileGeometry({ ...base, roads }, '0_0').recovery.length / RECOVERY_STRIDE;
    expect(count([{ k: 'street', w: 6, p: [0, 500, 400, 500] }])).toBe(11);
    expect(count([{ k: 'path', w: 2, p: [0, 500, 400, 500] }])).toBe(0);
    expect(count([{ k: 'street', w: 6, t: 1, p: [0, 500, 400, 500] }])).toBe(0);
    const recovery = buildTileGeometry({ ...base, roads: [{ k: 'street', w: 6, p: [0, 500, 400, 500] }] }, '0_0').recovery;
    expect(recovery[1]).toBeCloseTo(4, 3);
  });
});
