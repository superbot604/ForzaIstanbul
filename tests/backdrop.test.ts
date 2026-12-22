import { describe, expect, it } from 'vitest';
import { boundaryCrossings, buildBackdrop, orientedBox, BACKDROP_CELL } from '../src/map/build/backdrop';
import { BOX_STRIDE, EXIT_STRIDE, decodeBackdropHeights, decodeRuns } from '../src/map/backdropFormat';
import { createProjection } from '../src/map/projection';
import { flatGrid } from '../src/map/build/terrain';
import type { Point } from '../src/map/build/geometry';

const region = { minX: -200, minZ: -200, maxX: 200, maxZ: 200 };
const rect = (x: number, z: number, w: number, d: number): Point[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];

describe('arka plan', () => {
  it('halkayı en uzun kenarına hizalı kutuya çevirir', () => {
    const box = orientedBox(rect(10, 20, 30, 12), 15)!;
    expect(box.x).toBeCloseTo(25);
    expect(box.z).toBeCloseTo(26);
    expect(box.depth).toBeCloseTo(30);
    expect(box.width).toBeCloseTo(12);
    expect(box.yaw).toBeCloseTo(90);
    // 45° dönük kare.
    const turned = orientedBox([[0, -10], [10, 0], [0, 10], [-10, 0]], 9)!;
    expect(turned.width).toBeCloseTo(Math.SQRT2 * 10);
    expect([45, 135]).toContain(Math.round(turned.yaw));
    expect(orientedBox(rect(0, 0, 2, 2), 9)).toBeNull();
    expect(orientedBox(rect(0, 0, 400, 30), 9)).toBeNull();
  });

  it('yolun bölge sınırını kestiği yeri ve dışarı bakan yönü bulur', () => {
    const out = boundaryCrossings([[0, 0], [150, 0], [260, 0]], region);
    expect(out).toHaveLength(1);
    expect(out[0]!.x).toBeCloseTo(200);
    expect(out[0]!.z).toBeCloseTo(0);
    expect(out[0]!.yaw).toBeCloseTo(Math.PI / 2);
    // Dışarıdan içeri gelen yol da dışarı bakar.
    const inbound = boundaryCrossings([[0, -300], [0, -100]], region);
    expect(inbound[0]!.z).toBeCloseTo(-200);
    expect(Math.abs(inbound[0]!.yaw)).toBeCloseTo(Math.PI);
    expect(boundaryCrossings([[0, 0], [100, 100]], region)).toHaveLength(0);
    // Çıkıp geri giren yol iki kez keser.
    expect(boundaryCrossings([[150, 0], [250, 50], [150, 100]], region)).toHaveLength(2);
  });

  it('kutuları, karo dizinini ve çıkışları dosyaya yazar', () => {
    const tiles = { minX: -1, minZ: -1, maxX: 0, maxZ: 0 };
    const heights = flatGrid(tiles, 12);
    const file = buildBackdrop({
      projection: createProjection({ lat: 41, lon: 29 }),
      heights,
      tiles,
      region,
      buildings: [
        { id: 1, height: 14, ring: rect(-150, -150, 20, 10) },
        { id: 2, height: 10, ring: rect(50, 60, 12, 12) },
        { id: 3, height: 10, ring: rect(60, 100, 12, 12) },
      ],
      footprints: [rect(600, 600, 20, 14), rect(10, 10, 20, 14), rect(99999, 0, 20, 20)],
      bridge: [[1000, 0], [2000, 500]],
      exits: [{ x: 200, z: 0, y: 12, yaw: Math.PI / 2, width: 8 }],
    });
    expect(file.cell).toBe(BACKDROP_CELL);
    expect(file.h).toHaveLength(file.cols * file.rows);
    expect(decodeRuns(file.u, file.cols * file.rows)).toHaveLength(file.cols * file.rows);
    // Bölge içindeki üç bina iki karoya düşer; bölge dışındaki izlerden yalnızca biri geçerlidir
    // (biri bölgenin içinde, biri ızgaranın dışında). Veri olmadığında arka plan düzdür (deniz), o iz de düşer.
    expect(file.tiles).toEqual({ '-1_-1': [0, 1], '0_0': [1, 2] });
    expect(file.boxes.length / BOX_STRIDE).toBe(3);
    expect(file.boxes.slice(0, BOX_STRIDE)).toEqual([-140, -145, 12, 10, 20, 45, 14]);
    expect(file.exits).toHaveLength(EXIT_STRIDE);
    expect(file.exits).toEqual([2000, 0, 120, 157, 80]);
    expect(file.bridge).toEqual([1000, 0, 2000, 500]);
    // Karoların altındaki düğümler ince arazinin altında kalır.
    const nodes = decodeBackdropHeights(file.h);
    const center = Math.floor(file.rows / 2) * file.cols + Math.floor(file.cols / 2);
    expect(nodes[center - 1]).toBeLessThan(12);
    expect(nodes[center - 1]).toBeGreaterThan(8);
  });
});
