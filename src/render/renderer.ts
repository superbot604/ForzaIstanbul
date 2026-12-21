import * as THREE from 'three/webgpu';

export type BackendName = 'webgpu' | 'webgl2';

export interface RenderContext {
  renderer: THREE.WebGPURenderer;
  backend: BackendName;
  /**
   * WebGPU cihazı kaybolursa (sürücü çökmesi, ekran kartı değişimi) bir kez çözülür.
   * WebGL 2 yolunda hiç çözülmez.
   */
  deviceLost: Promise<string>;
  /** Tuvali pencereye sığdırır. `maxPixelRatio` verilirse piksel oranının üst sınırı değişir. */
  resize(maxPixelRatio?: number): void;
}

interface LostInfo {
  reason?: string;
  message?: string;
}

/** Adres çubuğundaki `?renderer=webgl` seçeneği WebGL 2 yolunu zorlar (test ve hata ayıklama için). */
export function wantsForcedWebGL(search: string): boolean {
  return new URLSearchParams(search).get('renderer') === 'webgl';
}

/** WebGPU'dan kendiliğinden WebGL 2'ye düşüldüyse `true` (adreste `fallback=webgpu`). */
export function cameFromWebGPUFallback(search: string): boolean {
  return new URLSearchParams(search).get('fallback') === 'webgpu';
}

/** Aynı sayfanın WebGL 2 yoluna zorlanmış adresi. */
export function webglFallbackUrl(href: string): string {
  const url = new URL(href);
  url.searchParams.set('renderer', 'webgl');
  url.searchParams.set('fallback', 'webgpu');
  return url.toString();
}

/**
 * Çizim hattını kurar. WebGPU varsa onu kullanır, yoksa Three.js kendiliğinden WebGL 2'ye düşer.
 * Materyaller ve efektler iki yolda da aynı (TSL tabanlı) koddan çalışır.
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  options: { forceWebGL?: boolean } = {},
): Promise<RenderContext> {
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    forceWebGL: options.forceWebGL ?? false,
  });
  await renderer.init();

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const backend = renderer.backend as {
    isWebGPUBackend?: boolean;
    device?: { lost?: Promise<LostInfo> } | null;
  };
  const isWebGPU = backend.isWebGPUBackend === true;
  const lost = isWebGPU ? backend.device?.lost : undefined;
  const deviceLost: Promise<string> = lost
    ? lost.then((info) => info.message || info.reason || 'bilinmeyen neden')
    : new Promise<string>(() => {});

  // Yüksek yoğunluklu ekranlarda piksel sayısı kalite ayarına göre sınırlanır.
  let pixelRatioLimit = 2;
  const resize = (maxPixelRatio?: number) => {
    if (maxPixelRatio !== undefined) pixelRatioLimit = maxPixelRatio;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatioLimit));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  };
  resize();

  return { renderer, backend: isWebGPU ? 'webgpu' : 'webgl2', deviceLost, resize };
}
