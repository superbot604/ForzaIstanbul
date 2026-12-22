import { describe, expect, it } from 'vitest';
import { addFootprints } from '../src/map/build/footprints';
import { buildCoverGrid, encodeCover, COVER_LEVELS } from '../src/map/build/groundCover';
import { decodeCover, HEIGHT_CELL, HEIGHT_CELLS } from '../src/map/tileFormat';
import type { BuildingFeature, RoadFeature } from '../src/map/build/osm';
import type { Point } from '../src/map/build/geometry';

const square = (x: number, z: number, size: number): Point[] => [[x, z], [x + size, z], [x + size, z + size], [x, z + size]];
const road = (line: Point[], width = 8): RoadFeature => ({ id: 1, kind: 'street', width, tunnel: false, bridge: false, line });

describe('bina izleri', () => {
  const existing: BuildingFeature[] = [{ id: 7, height: 12, ring: square(0, 0, 20) }];

  it('var olan binayla çakışmayan izi ekler, çakışanı almaz', () => {
    const result = addFootprints(existing, [square(5, 5, 12), square(40, 0, 12)], []);
    expect(result.added).toBe(1);
    expect(result.buildings).toHaveLength(2);
    expect(result.buildings[0]).toBe(existing[0]);
    expect(result.buildings[1]!.ring[0]).toEqual([40, 0]);
    expect(result.buildings[1]!.height).toBeGreaterThan(9);
  });

  it('birbiriyle çakışan izlerden büyüğünü tutar', () => {
    const result = addFootprints([], [square(100, 100, 8), square(98, 98, 20)], []);
    expect(result.added).toBe(1);
    expect(result.buildings[0]!.ring[0]).toEqual([98, 98]);
  });

  it('çok küçük izi, sudaki izi ve aynı girdide değişmeyen kimliği doğru işler', () => {
    const water = [{ kind: 'water' as const, ring: square(200, 200, 100) }];
    const result = addFootprints([], [square(60, 60, 3), square(220, 220, 12), square(60, 100, 12)], water);
    expect(result.added).toBe(1);
    const again = addFootprints([], [square(60, 100, 12)], []);
    expect(again.buildings[0]!.id).toBe(result.buildings[0]!.id);
    expect(again.buildings[0]!.height).toBe(result.buildings[0]!.height);
  });

  it('yola taşan izi küçültür, yolun üstündekini almaz', () => {
    const street = road([[0, 50], [200, 50]]);
    // Yol kenarı z = 54; kaldırım payıyla bina 55,5'ten önce başlayamaz.
    const touching = addFootprints([], [square(20, 54, 20)], [], [street]);
    expect(touching.added).toBe(1);
    const nearest = Math.min(...touching.buildings[0]!.ring.map((point) => point[1]));
    expect(nearest).toBeGreaterThanOrEqual(55.5);
    const across = addFootprints([], [square(100, 40, 20)], [], [street]);
    expect(across.added).toBe(0);
  });
});

describe('zemin örtüsü', () => {
  const range = { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };
  const nodes = HEIGHT_CELLS + 1;
  const at = (cover: ArrayLike<number>, x: number, z: number) => cover[Math.round(z / HEIGHT_CELL) * nodes + Math.round(x / HEIGHT_CELL)]!;

  it('yapıya ve yola yakın zemin şehir zeminidir, uzağı boş arazidir', () => {
    const grid = buildCoverGrid([road([[0, 200], [256, 200]])], [{ id: 1, height: 10, ring: square(40, 40, 20) }], range);
    const cover = grid.tile(0, 0);
    expect(cover).toHaveLength(nodes * nodes);
    expect(at(cover, 64, 48)).toBe(0); // binanın 4 m yanı
    expect(at(cover, 120, 204)).toBe(0); // yolun üstü
    expect(at(cover, 120, 216)).toBe(COVER_LEVELS); // yol kenarından 12 m
    expect(at(cover, 160, 100)).toBe(COVER_LEVELS);
    const middle = at(cover, 76, 48); // binadan 16 m: geçiş
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(COVER_LEVELS);
  });

  it('kısaltılıp açılınca aynı değerleri verir', () => {
    const grid = buildCoverGrid([], [{ id: 1, height: 10, ring: square(100, 100, 30) }], range);
    const cover = grid.tile(0, 0);
    const encoded = encodeCover(cover);
    expect(encoded.length).toBeLessThan(cover.length / 4);
    const decoded = decodeCover(encoded);
    for (let i = 0; i < cover.length; i += 97) expect(decoded[i]).toBeCloseTo(cover[i]! / COVER_LEVELS, 5);
    expect(decodeCover(undefined).every((value) => value === 0)).toBe(true);
  });
});
