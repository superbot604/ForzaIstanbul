import { describe, expect, it } from 'vitest';
import { FrameStats, formatStats } from '../src/render/frameStats';

const load = { drawCalls: 310, triangles: 1234567, geometries: 200, textures: 40, tiles: 49 };

describe('ölçüm paneli', () => {
  it('boşken sıfır döner', () => {
    expect(new FrameStats().summary()).toMatchObject({ averageMs: 0, fps: 0, worstMs: 0 });
  });

  it('ortalama, %99 ve en uzun kareyi hesaplar', () => {
    const stats = new FrameStats(200);
    for (let i = 0; i < 198; i++) stats.add(8);
    stats.add(40);
    stats.add(60);
    const summary = stats.summary();
    expect(summary.averageMs).toBeCloseTo((198 * 8 + 100) / 200, 4);
    expect(summary.worstMs).toBe(60);
    expect(summary.p99Ms).toBe(40);
    expect(summary.overBudget).toBeCloseTo(0.01, 6);
    expect(formatStats(summary, load)).toContain('bütçe içinde');
  });

  it('pencere dolunca eski kareler düşer, geçersiz süreler sayılmaz', () => {
    const stats = new FrameStats(10);
    for (let i = 0; i < 10; i++) stats.add(50);
    for (let i = 0; i < 10; i++) stats.add(10);
    stats.add(0);
    stats.add(5000);
    stats.add(Number.NaN);
    expect(stats.summary()).toMatchObject({ averageMs: 10, worstMs: 10, overBudget: 0 });
  });

  it('yavaş karede bütçenin aşıldığını yazar', () => {
    const stats = new FrameStats(10);
    for (let i = 0; i < 10; i++) stats.add(33);
    const text = formatStats(stats.summary(), load);
    expect(text).toContain('bütçe aşılıyor');
    expect(text).toContain('1.234.567');
  });
});
