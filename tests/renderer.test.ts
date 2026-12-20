import { describe, expect, it } from 'vitest';
import { cameFromWebGPUFallback, wantsForcedWebGL, webglFallbackUrl } from '../src/render/renderer';

describe('çizim yolu seçimi', () => {
  it('yalnızca renderer=webgl WebGL 2 yolunu zorlar', () => {
    expect(wantsForcedWebGL('?renderer=webgl')).toBe(true);
    expect(wantsForcedWebGL('?renderer=webgpu')).toBe(false);
    expect(wantsForcedWebGL('')).toBe(false);
  });

  it('yedek adres WebGL 2 yolunu zorlar ve nedenini taşır', () => {
    const url = webglFallbackUrl('https://ornek.test/oyun/?bolge=pilot#harita');
    const parsed = new URL(url);
    expect(parsed.pathname).toBe('/oyun/');
    expect(parsed.searchParams.get('bolge')).toBe('pilot');
    expect(parsed.hash).toBe('#harita');
    expect(wantsForcedWebGL(parsed.search)).toBe(true);
    expect(cameFromWebGPUFallback(parsed.search)).toBe(true);
  });

  it('yedek adres tekrar uygulanınca değişmez', () => {
    const once = webglFallbackUrl('https://ornek.test/');
    expect(webglFallbackUrl(once)).toBe(once);
  });

  it('elle zorlanan WebGL 2 yolu yedeğe düşme sayılmaz', () => {
    expect(cameFromWebGPUFallback('?renderer=webgl')).toBe(false);
  });
});
