/**
 * Motor döngülerinin tablosu. Bu dosya `tools/audio/build_engine.py` ile üretilir; elle düzenlenmez.
 * `rpm` döngünün kaydedildiği devir, `firings` döngüdeki ateşleme sayısıdır.
 */
export interface EngineLoop {
  file: string;
  /** Gaz altında (true) ya da gazsız (false) kayıt. */
  load: boolean;
  rpm: number;
  firings: number;
}

export const ENGINE_LOOPS: readonly EngineLoop[] = [
  { file: 'on-1.flac', load: true, rpm: 1293.0, firings: 64 },
  { file: 'on-2.flac', load: true, rpm: 2556.0, firings: 128 },
  { file: 'on-3.flac', load: true, rpm: 3200.0, firings: 192 },
  { file: 'on-4.flac', load: true, rpm: 3900.0, firings: 192 },
  { file: 'on-5.flac', load: true, rpm: 4600.0, firings: 256 },
  { file: 'on-6.flac', load: true, rpm: 5300.0, firings: 256 },
  { file: 'on-7.flac', load: true, rpm: 6206.8, firings: 256 },
  { file: 'off-1.flac', load: false, rpm: 1037.9, firings: 64 },
  { file: 'off-2.flac', load: false, rpm: 2426.9, firings: 128 },
  { file: 'off-3.flac', load: false, rpm: 3200.0, firings: 192 },
  { file: 'off-4.flac', load: false, rpm: 4000.0, firings: 192 },
  { file: 'off-5.flac', load: false, rpm: 4800.0, firings: 256 },
  { file: 'off-6.flac', load: false, rpm: 5600.0, firings: 320 },
  { file: 'off-7.flac', load: false, rpm: 6297.0, firings: 256 },
];
