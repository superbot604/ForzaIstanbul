import * as THREE from 'three/webgpu';
import { FixedStepLoop } from './core/loop';
import { PoseBuffer } from './core/poseBuffer';
import { InputSource } from './input/input';
import { createPhysicsWorld, initPhysics } from './physics/world';
import { ChaseCamera } from './render/chaseCamera';
import {
  cameFromWebGPUFallback,
  createRenderer,
  wantsForcedWebGL,
  webglFallbackUrl,
  type BackendName,
} from './render/renderer';
import { createCarVisual } from './vehicle/carVisual';
import { Vehicle } from './vehicle/vehicle';
import { createTrackVisual } from './world/testTrack';
import { SPAWN } from './world/trackLayout';
import { createTrackPhysics } from './world/trackPhysics';

/** Otomatik testlerin okuduğu durum. Oyun mantığı buna bağlı değildir. */
interface DebugState {
  ready: boolean;
  backend: BackendName | null;
  /** WebGPU çalışmadığı için WebGL 2'ye düşüldüyse `true`. */
  fellBack: boolean;
  frames: number;
  steps: number;
  /** Aracın hızı (km/sa). */
  speedKmh: number;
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
  speedKmh: 0,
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

  const [context] = await Promise.all([
    createRenderer(canvas, { forceWebGL: wantsForcedWebGL(location.search) }),
    initPhysics(),
  ]);
  const { renderer } = context;
  state.backend = context.backend;

  const loop = new FixedStepLoop({ update, render });
  const physics = createPhysicsWorld(loop.step);
  const propBodies = createTrackPhysics(physics);
  const vehicle = new Vehicle(physics, SPAWN);

  const track = createTrackVisual();
  const car = createCarVisual(vehicle.tuning);
  track.scene.add(car.root);

  const carPose = new PoseBuffer(vehicle.body);
  const propPoses = propBodies.map((body) => new PoseBuffer(body));

  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 2000);
  const chase = new ChaseCamera(camera);
  const input = new InputSource();
  const speedValue = document.getElementById('speed-value');

  // WebGPU cihazı kaybolursa ekran siyah kalır ama döngü çalışmaya devam eder.
  // Bunun yerine sayfayı WebGL 2 yolunda yeniden aç. WebGL 2 yolunda cihaz olmadığı için döngüye girmez.
  void context.deviceLost.then((reason) => {
    console.warn(`WebGPU cihazı kayboldu (${reason}); WebGL 2 yoluna geçiliyor.`);
    location.replace(webglFallbackUrl(location.href));
  });

  const onResize = () => {
    context.resize();
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', onResize);
  onResize();

  state.probe = async () => {
    const target = new THREE.RenderTarget(64, 36);
    try {
      renderer.setRenderTarget(target);
      renderer.render(track.scene, camera);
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
  let resetHeld = false;

  /** Aracı ışınladıktan sonra çizimin araya kayma çizmesini önler. */
  function teleported(): void {
    carPose.snap();
    chase.snap();
  }

  function update(dt: number): void {
    const drive = input.read();
    // Tuş basılı tutulurken her adımda yeniden düzeltme yapılmasın.
    if (drive.reset && !resetHeld) {
      vehicle.recover();
      teleported();
    }
    resetHeld = drive.reset;

    vehicle.update(drive, dt);
    physics.step();

    // Araç pistten düşerse başlangıca döner.
    if (vehicle.body.translation().y < -20) {
      vehicle.place(SPAWN);
      teleported();
    } else {
      carPose.capture();
    }
    for (const pose of propPoses) pose.capture();
    state.steps++;
  }

  function render(alpha: number, frameDt: number): void {
    carPose.apply(car.root, alpha);
    car.setWheels(vehicle.wheelStates());
    propPoses.forEach((pose, i) => {
      const mesh = track.props[i];
      if (mesh) pose.apply(mesh, alpha);
    });

    chase.update(car.root.position, car.root.quaternion, vehicle.forwardSpeed(), frameDt);
    track.followSun(car.root.position);
    renderer.render(track.scene, camera);
    state.frames++;
    state.speedKmh = vehicle.speedKmh();

    // Göstergeleri saniyede birkaç kez güncelle; her karede DOM'a yazmak gereksiz iş.
    hudTimer += frameDt;
    hudFrames++;
    if (hudTimer >= 0.25) {
      if (speedValue) speedValue.textContent = state.speedKmh.toFixed(0);
      if (hud) {
        const fps = hudFrames / hudTimer;
        const label =
          context.backend === 'webgpu' ? 'WebGPU' : state.fellBack ? 'WebGL 2 (WebGPU kullanılamadı)' : 'WebGL 2';
        hud.textContent = `${label}\n${fps.toFixed(0)} kare/sn`;
      }
      hudTimer = 0;
      hudFrames = 0;
    }
  }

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
