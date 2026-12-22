import { describe, expect, it } from 'vitest';
import { QUALITY, QUALITY_LEVELS, initialQuality, isQuality, nextQuality } from '../src/config/quality';

describe('kalite ayarları', () => {
  it('adresteki seçim, kayıtlı seçimden ve varsayılandan önce gelir', () => {
    expect(initialQuality('?quality=low', 'high', 'webgpu')).toBe('low');
    expect(initialQuality('?renderer=webgl', 'medium', 'webgpu')).toBe('medium');
    expect(initialQuality('?quality=ultra', 'bozuk', 'webgpu')).toBe('high');
  });

  it('varsayılan çizim yoluna göre seçilir', () => {
    expect(initialQuality('', null, 'webgpu')).toBe('high');
    expect(initialQuality('', null, 'webgl2')).toBe('medium');
  });

  it('K tuşu ayarlar arasında sırayla döner', () => {
    expect(nextQuality('low')).toBe('medium');
    expect(nextQuality('medium')).toBe('high');
    expect(nextQuality('high')).toBe('low');
  });

  it('ayarlar düşükten yükseğe ağırlaşır', () => {
    expect(isQuality('medium')).toBe(true);
    expect(isQuality('Orta')).toBe(false);
    const ratios = QUALITY_LEVELS.map((level) => QUALITY[level].maxPixelRatio);
    expect(ratios).toEqual([...ratios].sort((a, b) => a - b));
    expect(QUALITY.low).toMatchObject({ bloom: false, ambientOcclusion: false, surfaceDetail: false, water: false, tireEffects: false });
    expect(QUALITY.high).toMatchObject({ bloom: true, ambientOcclusion: true });
  });
});
