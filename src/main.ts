import * as THREE from 'three/webgpu';
import { FixedStepLoop } from './core/loop';
import {
  cameFromWebGPUFallback,
  createRenderer,
  wantsForcedWebGL,
  webglFallbackUrl,
  type BackendName,
} from './render/renderer';
import { createTestScene } from './world/testScene';

/** Otomatik testlerin okuduğu durum. Oyun mantığı buna bağlı değildir. */
interface DebugState {
  ready: boolean;
  backend: BackendName | null;
  /** WebGPU çalışmadığı için WebGL 2'ye düşüldüyse `true`. */
  fellBack: boolean;
  frames: number;
  steps: number;
  error: string | null;
  /**
   * Sahneyi küçük bir ara belleğe çizer ve içindeki farklı renk sayısını döndürür.
   * Boş (tek renk) çizimi yakalamak için; ekrandaki tuvalin okunamadığı ortamlarda da çalışır.
   */
  probe: (() => Promise<number>) | null;
}

declare global {
  interface Window {
    __race: DebugState;
  }
}

const state: DebugState = {
  ready: false,
  backend: null,
  fellBack: cameFromWebGPUFallback(location.search),
  frames: 0,
  steps: 0,
  error: null,
  probe: null,
};
window.__race = state;

function showError(message: string): void {
  state.error = message;
  const box = document.getElementById('error');
  if (!box) return;
  box.textContent = message;
  box.hidden = false;
}

async function start(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement | null;
  const hud = document.getElementById('hud');
  if (!canvas) throw new Error('Oyun tuvali bulunamadı.');

  const context = await createRenderer(canvas, { forceWebGL: wantsForcedWebGL(location.search) });
  const { renderer } = context;
  const world = createTestScene();
  state.backend = context.backend;

  // WebGPU cihazı kaybolursa ekran siyah kalır ama döngü çalışmaya devam eder.
  // Bunun yerine sayfayı WebGL 2 yolunda yeniden aç. WebGL 2 yolunda cihaz olmadığı için döngüye girmez.
  void context.deviceLost.then((reason) => {
    console.warn(`WebGPU cihazı kayboldu (${reason}); WebGL 2 yoluna geçiliyor.`);
    location.replace(webglFallbackUrl(location.href));
  });

  const onResize = () => {
    context.resize();
    world.resize(window.innerWidth / Math.max(1, window.innerHeight));
  };
  window.addEventListener('resize', onResize);
  onResize();

  state.probe = async () => {
    const target = new THREE.RenderTarget(64, 36);
    try {
      renderer.setRenderTarget(target);
      renderer.render(world.scene, world.camera);
      renderer.setRenderTarget(null);
      const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height);
      const seen = new Set<number>();
      for (let i = 0; i + 2 < pixels.length; i += 4) {
        // Kanal başına 4 bit: gürültüyü değil, gerçekten farklı yüzeyleri say.
        seen.add((((pixels[i] ?? 0) >> 4) << 8) | (((pixels[i + 1] ?? 0) >> 4) << 4) | ((pixels[i + 2] ?? 0) >> 4));
      }
      return seen.size;
    } finally {
      renderer.setRenderTarget(null);
      target.dispose();
    }
  };

  let hudTimer = 0;
  let hudFrames = 0;

  const loop = new FixedStepLoop({
    update(dt) {
      world.update(dt);
      state.steps++;
    },
    render(alpha, frameDt) {
      world.interpolate(alpha);
      renderer.render(world.scene, world.camera);
      state.frames++;

      // Göstergeyi saniyede iki kez güncelle; her karede DOM'a yazmak gereksiz iş.
      hudTimer += frameDt;
      hudFrames++;
      if (hud && hudTimer >= 0.5) {
        const fps = hudFrames / hudTimer;
        const label =
          context.backend === 'webgpu' ? 'WebGPU' : state.fellBack ? 'WebGL 2 (WebGPU kullanılamadı)' : 'WebGL 2';
        hud.textContent = `${label}\n${fps.toFixed(0)} kare/sn`;
        hudTimer = 0;
        hudFrames = 0;
      }
    },
  });

  let last: number | null = null;
  await renderer.setAnimationLoop((time: number) => {
    const frameDt = last === null ? 0 : (time - last) / 1000;
    last = time;
    loop.advance(frameDt);
  });

  state.ready = true;
}

start().catch((error: unknown) => {
  console.error(error);
  const detail = error instanceof Error ? error.message : String(error);
  showError(`Oyun başlatılamadı. Tarayıcınız WebGPU ya da WebGL 2 desteklemiyor olabilir. (${detail})`);
});
