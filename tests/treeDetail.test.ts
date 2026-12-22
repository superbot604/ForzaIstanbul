import { describe, expect, it } from 'vitest';
import { createFarTreeGeometries, createTreeGeometries, TREE_HEIGHT } from '../src/world/treeMesh';

describe('uzak ağaçlar', () => {
  const near = createTreeGeometries();
  const far = createFarTreeGeometries();

  it('aynı türleri aynı sırayla, en çok üçte bir üçgenle verir', () => {
    expect(far).toHaveLength(near.length);
    far.forEach((geometry, kind) => {
      expect(geometry.getAttribute('position').count).toBeLessThanOrEqual(near[kind]!.getAttribute('position').count / 3);
    });
  });

  it('silueti yakın ağaçla aynı boydadır: geçişte ağaç zıplamaz', () => {
    far.forEach((geometry, kind) => {
      geometry.computeBoundingBox();
      near[kind]!.computeBoundingBox();
      expect(geometry.boundingBox!.max.y).toBeGreaterThan(TREE_HEIGHT * 0.85);
      expect(Math.abs(geometry.boundingBox!.max.y - near[kind]!.boundingBox!.max.y)).toBeLessThan(0.9);
    });
  });
});
