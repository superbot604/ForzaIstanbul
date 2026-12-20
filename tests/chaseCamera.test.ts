import { describe, expect, it } from 'vitest';
import { damp, dampAngle } from '../src/render/chaseCamera';

describe('kamera yumuşatma', () => {
  it('hedefe yaklaşır ama aşmaz', () => {
    const next = damp(0, 10, 4, 0.1);
    expect(next).toBeGreaterThan(0);
    expect(next).toBeLessThan(10);
    expect(damp(0, 10, 4, 100)).toBeCloseTo(10);
    expect(damp(3, 10, 4, 0)).toBe(3);
  });

  it('kare hızından bağımsızdır', () => {
    let fine = 0;
    for (let i = 0; i < 10; i++) fine = damp(fine, 1, 5, 0.01);
    expect(fine).toBeCloseTo(damp(0, 1, 5, 0.1), 10);
  });

  it('açıda en kısa yolu seçer', () => {
    // 170°'den -170°'ye: 340° geri değil, 20° ileri dönmeli.
    const from = (170 * Math.PI) / 180;
    const to = (-170 * Math.PI) / 180;
    expect(dampAngle(from, to, 5, 0.05)).toBeGreaterThan(from);
    expect(dampAngle(from, to, 5, 100)).toBeCloseTo(from + (20 * Math.PI) / 180);
  });
});
