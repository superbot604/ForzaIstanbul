/** Kalite ayarları. Oyuncu K tuşuyla ya da adresteki `?quality=` ile seçer. */
export const QUALITY_LEVELS = ['low', 'medium', 'high'] as const;
export type Quality = (typeof QUALITY_LEVELS)[number];

export interface QualitySettings {
  label: string;
  /** Ekran piksel oranının üst sınırı. */
  maxPixelRatio: number;
  /** Parlak yüzeylerin çevresine taşan ışık. */
  bloom: boolean;
  /** Köşe ve aralıkları karartan ortam gölgelemesi. */
  ambientOcclusion: boolean;
  /** Yüzey ayrıntısı: fotoğraf dokuları (sıva, asfalt, zemin). Pencere deseni her ayarda çizilir. */
  surfaceDetail: boolean;
  /** Dalgalı, yansımalı deniz. */
  water: boolean;
  /** Kayan lastiğin izi ve dumanı. */
  tireEffects: boolean;
  /** Şehirde aynı anda dolaşan sivil araç sayısı. */
  traffic: number;
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { label: 'Düşük', maxPixelRatio: 1, bloom: false, ambientOcclusion: false, surfaceDetail: false, water: false, tireEffects: false, traffic: 8 },
  medium: { label: 'Orta', maxPixelRatio: 1.5, bloom: true, ambientOcclusion: false, surfaceDetail: true, water: true, tireEffects: true, traffic: 14 },
  high: { label: 'Yüksek', maxPixelRatio: 2, bloom: true, ambientOcclusion: true, surfaceDetail: true, water: true, tireEffects: true, traffic: 18 },
};

export function isQuality(value: unknown): value is Quality {
  return typeof value === 'string' && (QUALITY_LEVELS as readonly string[]).includes(value);
}

/**
 * Başlangıç kalitesi: önce adresteki `?quality=`, sonra oyuncunun kayıtlı seçimi, yoksa çizim
 * yoluna göre varsayılan (WebGPU'da Yüksek, WebGL 2 yedeğinde Orta).
 */
export function initialQuality(search: string, stored: string | null, backend: 'webgpu' | 'webgl2'): Quality {
  const fromUrl = new URLSearchParams(search).get('quality');
  if (isQuality(fromUrl)) return fromUrl;
  if (isQuality(stored)) return stored;
  return backend === 'webgpu' ? 'high' : 'medium';
}

export function nextQuality(current: Quality): Quality {
  return QUALITY_LEVELS[(QUALITY_LEVELS.indexOf(current) + 1) % QUALITY_LEVELS.length]!;
}
