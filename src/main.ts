import * as THREE from 'three/webgpu';
import { FixedStepLoop } from './core/loop';
import { PoseBuffer } from './core/poseBuffer';
import { InputSource } from './input/input';
import { createPhysicsWorld, initPhysics } from './physics/world';
import { ChaseCamera, OVERVIEW_CAMERA, SHOWCASE_CAMERA } from './render/chaseCamera';
import {
  cameFromWebGPUFallback,
  createRenderer,
  wantsForcedWebGL,
  webglFallbackUrl,
  type BackendName,
} from './render/renderer';
import { createFramePipeline } from './render/pipeline';
import { QUALITY, QUALITY_LEVELS, initialQuality, nextQuality, type Quality } from './config/quality';
import { loadCarModel } from './vehicle/carModel';
import { createCarVisual } from './vehicle/carVisual';
import { createTireEffects } from './vehicle/tireEffects';
import { FrameStats, formatStats } from './render/frameStats';
import { formatHour } from './world/dayCycle';
import { Vehicle } from './vehicle/vehicle';
import { createCityWorld } from './world/cityWorld';
import { createTestTrackWorld } from './world/testTrackWorld';
import { EventDirector } from './game/eventDirector';
import { Progress, parseSave } from './game/progress';
import { createEventMarkers, type EventMarkers } from './game/eventMarkers';
import { createRivalCars } from './game/rivalCars';
import { rivalPose } from './game/rivals';
import { createTrafficNetwork } from './game/traffic';
import { createTrafficCars, type TrafficCars } from './game/trafficCars';
import type { TrafficFile } from './map/trafficFormat';
import type { EventFile, RoadOverview } from './map/eventFormat';
import { createMinimap, type Minimap } from './ui/minimap';
import { createCityMap, type CityMap } from './ui/cityMap';
import { createRaceHud } from './ui/raceHud';
import { createGaragePanel } from './ui/garage';
import { applyUpgrades, PAINTS, UPGRADE_KINDS } from './game/garage';
import { DEFAULT_TUNING } from './config/vehicle';
import { tintCarModel, type CarModel } from './vehicle/carModel';
import { createCarAudio } from './audio/carAudio';
import { RivalSoundModel, type RivalSound } from './audio/rivalSound';
import { SoundModel, type SoundState } from './audio/soundModel';
import { createLoadingScreen, skipsWelcome } from './ui/loadingScreen';

/** Farların ışık şiddeti (kandela). */
const HEADLIGHT_INTENSITY = 420;

/** Araç bu yüksekliğin (m) altına inerse suya ya da boşluğa düşmüş sayılır; deniz tabanı -2 m'dedir. */
const SUNK_HEIGHT = -1;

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
  /** Seçili kalite ayarı. */
  quality: string;
  /** Aracın yüksekliği (m). */
  height: number;
  /** Yüklü harita karosu sayısı. */
  tiles: number;
  /** Son birkaç saniyedeki en uzun kare süresi (ms). */
  worstFrameMs: number;
  /** Oyundaki saat (0–24). */
  hour: number;
  /** Son karedeki çizim çağrısı ve üçgen sayısı. */
  drawCalls: number;
  triangles: number;
  /** Süren etkinliğin kimliği, aşaması ve sıradaki kapısı; serbest dolaşımda `null`. */
  event: { id: string; phase: string; gate: number; elapsed: number } | null;
  /** Haritadaki etkinlik sayısı. */
  events: number;
  /** Rakipli yarışta oyuncunun sırası ve rakip sayısı; yoksa 0. */
  position: number;
  rivals: number;
  /** Yoldaki sivil araç sayısı. */
  traffic: number;
  /** Ses modelinin seçtiği vites. */
  gear: number;
  /** Ses kayıtlarının durumu (`CarAudio.status`). */
  audio: string;
  /** Oyuncunun kredisi ve itibarı. */
  credits: number;
  reputation: number;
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
  quality: '',
  height: 0,
  tiles: 0,
  worstFrameMs: 0,
  hour: 0,
  drawCalls: 0,
  triangles: 0,
  event: null,
  events: 0,
  position: 0,
  rivals: 0,
  traffic: 0,
  gear: 1,
  audio: 'bekliyor',
  credits: 0,
  reputation: 0,
  error: null,
  probe: null,
};
window.__race = state;

const loading = createLoadingScreen();

function showError(message: string): void {
  state.error = message;
  loading.remove();
  const box = document.getElementById('error');
  if (!box) return;
  box.textContent = message;
  box.hidden = false;
}

/** İlerleme tarayıcıda saklanır; saklama kapalıysa yalnızca oturum boyunca tutulur. */
function loadProgress(): Progress {
  const KEY = 'istanbul-yaris.kayit';
  let save = parseSave(null);
  try {
    save = parseSave(localStorage.getItem(KEY));
    // Kredi ve itibardan önceki sürümün en iyi süreleri taşınır.
    const legacy = parseSave(JSON.stringify({ bests: JSON.parse(localStorage.getItem('istanbul-yaris.sureler') ?? '{}') as unknown }));
    for (const [id, seconds] of Object.entries(legacy.bests)) save.bests[id] ??= seconds;
  } catch {
    // Saklama kapalı ya da okunamıyor: boş kayıtla başlanır.
  }
  return new Progress(save, (text) => {
    try {
      localStorage.setItem(KEY, text);
    } catch {
      // Saklama kapalı: ilerleme bu oturumda kalır.
    }
  });
}

/** Haritanın etkinliklerini ve yol özetini okur; dosyalar yoksa oyun etkinliksiz açılır. */
async function loadEvents(mapUrl: URL | undefined): Promise<{ events: EventFile; overview: RoadOverview } | null> {
  if (!mapUrl) return null;
  try {
    const [events, overview] = await Promise.all(
      ['events.json', 'roads.json'].map(async (file) => {
        const response = await fetch(new URL(file, mapUrl));
        if (!response.ok) throw new Error(`${file}: ${response.status}`);
        return response.json() as Promise<unknown>;
      }),
    );
    return { events: events as EventFile, overview: overview as RoadOverview };
  } catch (error) {
    console.warn('Etkinlikler yüklenemedi; serbest dolaşım açık.', error);
    return null;
  }
}

/** Trafik ağını okur; dosya yoksa şehir trafiksiz açılır. */
async function loadTraffic(mapUrl: URL | undefined): Promise<TrafficFile | null> {
  if (!mapUrl) return null;
  try {
    const response = await fetch(new URL('traffic.json', mapUrl));
    if (!response.ok) throw new Error(`traffic.json: ${response.status}`);
    return (await response.json()) as TrafficFile;
  } catch (error) {
    console.warn('Trafik ağı yüklenemedi; yollar boş.', error);
    return null;
  }
}

/** Yakındaki trafik araçlarının motoru bu uzaklığa kadar (m) duyulur; en çok şu kadar araç seslendirilir. */
const TRAFFIC_SOUND_RANGE = 55;
const TRAFFIC_SOUND_VOICES = 3;

/** Bir m/s² ivmenin gövdeyi yatırdığı açı (rad). */
const BODY_ROLL = 0.0042;
const BODY_PITCH = 0.0026;

async function start(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement | null;
  const hud = document.getElementById('hud');
  if (!canvas) throw new Error('Oyun tuvali bulunamadı.');

  // Yükleme ekranının payları: çizim ve fizik %12, dokular %30, karolar %38, etkinlikler %8, ilk kareler %12.
  loading.progress(0.02, 'Çizim ve fizik hazırlanıyor…');

  const [context] = await Promise.all([
    createRenderer(canvas, { forceWebGL: wantsForcedWebGL(location.search) }),
    initPhysics(),
  ]);
  const { renderer } = context;
  state.backend = context.backend;

  const loop = new FixedStepLoop({ update, render });
  const physics = createPhysicsWorld(loop.step);
  // `?world=test` sürüş hissini ayarlamak için Faz 1 test pistini açar; varsayılan şehirdir.
  const useTestTrack = new URLSearchParams(location.search).get('world') === 'test';
  loading.progress(0.12, useTestTrack ? 'Test pisti kuruluyor…' : 'Şehir yükleniyor…');
  const world = useTestTrack
    ? createTestTrackWorld(physics)
    : await createCityWorld(physics, (stage, done, total) => {
        const part = total > 0 ? done / total : 1;
        if (stage === 'textures') loading.progress(0.12 + 0.3 * part, `Yüzey dokuları yükleniyor… ${done}/${total}`);
        else loading.progress(0.42 + 0.38 * part, `Beşiktaş sokakları kuruluyor… ${done}/${total}`);
      });
  world.attach(renderer);
  const vehicle = new Vehicle(physics, world.spawn);

  const car = createCarVisual(vehicle.tuning);
  world.scene.add(car.root);
  // Gerçekçi model arkadan yüklenir; gelene kadar (ya da gelmezse) kodla modellenmiş araç görünür.
  // Rakip araçlar: yalnızca rakipli yarışta görünür.
  const rivalCars = createRivalCars(world.scene, physics, vehicle.tuning);
  let carModel: CarModel | null = null;
  /** Seçili boyayı oyuncunun aracına uygular; özgün renk modelin kendisidir. */
  const paintCar = (index: number) => {
    if (!carModel) return;
    const hue = PAINTS[index]?.hue ?? 0;
    car.useModel(hue === 0 ? carModel : tintCarModel(carModel, hue));
  };
  void loadCarModel(new URL('assets/models/', document.baseURI), vehicle.tuning).then((model) => {
    if (!model) return;
    carModel = model;
    paintCar(director.progress.paint);
    rivalCars.useModel(model);
  });
  const carPose = new PoseBuffer(vehicle.body);

  // Etkinlikler: haritayla gelir. Test pistinde ya da dosyalar yoksa yalnızca serbest sürüş vardır.
  loading.progress(0.8, 'Etkinlikler yükleniyor…');
  const [eventData, trafficFile] = await Promise.all([loadEvents(world.mapUrl), loadTraffic(world.mapUrl)]);
  // Trafik: `?traffic=sayı` araç sayısını sabitler (0 kapatır); yoksa sayı kalite ayarından gelir.
  const trafficParam = new URLSearchParams(location.search).get('traffic');
  const trafficFixed = trafficParam !== null && Number.isFinite(Number(trafficParam)) ? Math.max(0, Math.round(Number(trafficParam))) : null;
  const trafficCapacity = Math.max(trafficFixed ?? 0, ...QUALITY_LEVELS.map((level) => QUALITY[level].traffic));
  const trafficCars: TrafficCars | null = trafficFile
    ? createTrafficCars(world.scene, physics, createTrafficNetwork(trafficFile), trafficCapacity, () => vehicle.body.collider(0), new URL('assets/models/', document.baseURI))
    : null;
  const director = new EventDirector(eventData?.events.events ?? [], loadProgress());
  state.events = director.events.length;
  let markers: EventMarkers | null = null;
  let minimap: Minimap | null = null;
  const minimapCanvas = document.getElementById('minimap') as HTMLCanvasElement | null;
  if (eventData) {
    markers = createEventMarkers(world.scene, director.events);
    if (minimapCanvas) {
      minimapCanvas.hidden = false;
      minimap = createMinimap(minimapCanvas, eventData.overview, director.events);
    }
  }
  // Tam ekran harita: H tuşu açar; açıkken 1–9 o etkinliğin başlangıcına götürür. Yarış sırasında açılmaz.
  const cityMap: CityMap | null = eventData
    ? createCityMap(document.getElementById('city-map'), eventData.overview, director.events)
    : null;
  const raceHud = createRaceHud();

  // Garaj: G tuşu açar; 1–3 parça alır, 4 boya seçeneğini değiştirir, 5 boyayı alır ve uygular.
  // Yarış sırasında açılmaz.
  const { progress } = director;
  vehicle.retune(applyUpgrades(DEFAULT_TUNING, progress.upgrades));
  const garage = createGaragePanel(document.getElementById('garage'));
  window.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    if (event.code === 'KeyG') {
      garage.toggle(director.run ? false : undefined);
      cityMap?.toggle(false);
    } else if (event.code === 'KeyH' && cityMap) {
      cityMap.toggle(director.run ? false : undefined);
      garage.toggle(false);
    } else if (cityMap?.open && /^Digit[1-9]$/.test(event.code)) {
      const target = director.run ? null : cityMap.eventAt(Number(event.code.slice(5)));
      if (target) {
        warp = { x: target.start.x, z: target.start.z, yaw: target.start.yaw };
        cityMap.toggle(false);
      }
    } else if (garage.open && /^Digit[1-5]$/.test(event.code)) {
      const choice = Number(event.code.slice(5)) - 1;
      const kind = UPGRADE_KINDS[choice];
      if (kind) {
        if (progress.buyUpgrade(kind)) vehicle.retune(applyUpgrades(DEFAULT_TUNING, progress.upgrades));
      } else if (choice === 3) {
        garage.nextPaint();
      } else if (progress.selectPaint(garage.paintChoice)) {
        paintCar(progress.paint);
      }
    }
    garage.refresh(progress);
  });

  // Ses: tarayıcı ancak ilk tuştan sonra izin verir. M tuşu sesi kapatır ve açar.
  const audio = createCarAudio();
  const soundModel = new SoundModel();
  let sound: SoundState | null = null;
  let pendingImpact = 0;
  const rivalSoundModel = new RivalSoundModel();
  let rivalSounds: RivalSound[] = [];
  window.addEventListener('keydown', (event) => {
    audio.unlock();
    if (event.code === 'KeyM' && !event.repeat) audio.toggleMute();
  });
  window.addEventListener('pointerdown', () => audio.unlock());

  const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 9000);
  const chase = new ChaseCamera(camera);
  const input = new InputSource();
  const speedValue = document.getElementById('speed-value');

  // WebGPU cihazı kaybolursa ekran siyah kalır ama döngü çalışmaya devam eder.
  // Bunun yerine sayfayı WebGL 2 yolunda yeniden aç. WebGL 2 yolunda cihaz olmadığı için döngüye girmez.
  void context.deviceLost.then((reason) => {
    console.warn(`WebGPU cihazı kayboldu (${reason}); WebGL 2 yoluna geçiliyor.`);
    location.replace(webglFallbackUrl(location.href));
  });

  // C tuşu kamera görünümleri arasında geçer: takip, yakın çekim (aracı önden ve yandan gösterir), kuşbakışı.
  const views = [{}, SHOWCASE_CAMERA, OVERVIEW_CAMERA];
  let view = 0;
  // `?cam=açı,uzaklık,yükseklik` (derece, metre): ekran görüntüsü için sabit bir bakış açısı verir.
  const cam = new URLSearchParams(location.search).get('cam')?.split(',').map(Number) ?? [];
  if (cam.length === 3 && cam.every(Number.isFinite)) {
    chase.configure({ yawOffset: (cam[0]! * Math.PI) / 180, distance: cam[1]!, height: cam[2]!, lookHeight: 0.1, speedFov: 0 });
  }
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyC' || event.repeat) return;
    view = (view + 1) % views.length;
    chase.configure(views[view]);
  });

  // Kalite: K tuşu Düşük, Orta, Yüksek arasında geçer; seçim tarayıcıda saklanır.
  const QUALITY_KEY = 'istanbul-yaris.kalite';
  const readStored = () => {
    try {
      return localStorage.getItem(QUALITY_KEY);
    } catch {
      return null;
    }
  };
  let quality: Quality = initialQuality(location.search, readStored(), context.backend);
  let pipeline = createFramePipeline(renderer, world.scene, camera, quality);
  state.quality = quality;
  world.setQuality?.(quality);
  trafficCars?.setCount(trafficFixed ?? QUALITY[quality].traffic);
  const tireEffects = createTireEffects(world.scene);
  tireEffects.setEnabled(QUALITY[quality].tireEffects);
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyK' || event.repeat) return;
    quality = nextQuality(quality);
    state.quality = quality;
    try {
      localStorage.setItem(QUALITY_KEY, quality);
    } catch {
      // Saklama kapalıysa seçim yalnızca bu oturumda geçerlidir.
    }
    pipeline.dispose();
    pipeline = createFramePipeline(renderer, world.scene, camera, quality);
    world.setQuality?.(quality);
    trafficCars?.setCount(trafficFixed ?? QUALITY[quality].traffic);
    tireEffects.setEnabled(QUALITY[quality].tireEffects);
    context.resize(QUALITY[quality].maxPixelRatio);
  });

  const onResize = () => {
    context.resize(QUALITY[quality].maxPixelRatio);
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', onResize);
  onResize();

  state.probe = async () => {
    const target = new THREE.RenderTarget(64, 36);
    try {
      renderer.setRenderTarget(target);
      renderer.render(world.scene, camera);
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

  // Farlar: gece yolu aydınlatan tek bir ışık konisi. Gündüz kapalıdır.
  const headlights = new THREE.SpotLight(0xfff2d6, 0, 80, 0.62, 1, 1.5);
  headlights.position.set(0, 0.1, vehicle.tuning.chassisHalfExtents.z);
  headlights.target.position.set(0, -2.2, vehicle.tuning.chassisHalfExtents.z + 14);
  car.root.add(headlights, headlights.target);

  // T tuşu saati iki saat ileri alır: günün farklı saatlerini hemen görmek için.
  window.addEventListener('keydown', (event) => {
    if (event.code === 'KeyT' && !event.repeat) world.day.clock.skip(2);
  });

  // P tuşu ölçüm panelini açar: kare süresi ve çizim yükü, kalite bütçesini denetlemek için.
  const statsBox = document.getElementById('stats');
  let statsOpen = new URLSearchParams(location.search).has('stats');
  if (statsBox) statsBox.hidden = !statsOpen;
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyP' || event.repeat || !statsBox) return;
    statsOpen = !statsOpen;
    statsBox.hidden = !statsOpen;
  });
  const frameStats = new FrameStats();

  let hudTimer = 0;
  let hudFrames = 0;
  let resetHeld = false;
  // Gövdenin görünen yatması ve kamera sarsıntısı için: aracın kendi eksenlerindeki ivmesi.
  const feel = { last: null as { x: number; y: number; z: number } | null, forward: 0, left: 0, roll: 0, pitch: 0, impact: 0 };
  const gearValue = document.getElementById('gear-value');
  const revFill = document.getElementById('rev-fill');
  let worstFrame = 0;
  let worstTimer = 0;

  /** Aracı ışınladıktan sonra çizimin araya kayma çizmesini önler. */
  function teleported(): void {
    carPose.snap();
    chase.snap();
    feel.last = null;
    tireEffects.breakTrails();
    soundModel.reset();
  }

  /**
   * Aracı en yakın yola, baktığı yöne dönük koyar. Yakında yol yoksa (test pisti) elle istenen
   * kurtarma aracı olduğu yerde düzeltir, düşen araç başlangıca döner.
   */
  function returnToRoad(fallen: boolean): void {
    const position = vehicle.body.translation();
    const pose = world.recoveryPose(position.x, position.z, vehicle.heading());
    if (pose) vehicle.place(pose);
    else if (fallen) vehicle.place(world.spawn);
    else vehicle.recover();
    teleported();
  }

  // `?at=x,z`: araç verilen dünya koordinatına (m) en yakın yolda başlar. Deneme ve hata ayıklama içindir.
  const at = new URLSearchParams(location.search).get('at')?.split(',').map(Number) ?? [];
  let warp: { x: number; z: number; yaw?: number } | null =
    at.length === 2 && at.every(Number.isFinite) ? { x: at[0]!, z: at[1]! } : null;
  // `?event=kimlik`: oyun o etkinliğin başlangıcında, geri sayımla açılır. Deneme içindir.
  let autoEvent = director.events.find((event) => event.id === new URLSearchParams(location.search).get('event')) ?? null;
  if (autoEvent) warp = { x: autoEvent.start.x, z: autoEvent.start.z };
  let confirmHeld = false;
  let cancelHeld = false;
  let minimapTimer = 0;

  /** Etkinlik yöneticisinin komutlarını dünyaya uygular. */
  function apply(commands: ReturnType<EventDirector['update']>): void {
    for (const command of commands) {
      if (command.type !== 'place') continue;
      const { x, y, z, yaw } = command.pose;
      vehicle.place({
        position: { x, y: y + 1, z },
        rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
      });
      teleported();
    }
  }

  function update(dt: number): void {
    if (warp) {
      // Hedefin çevresindeki karolar yüklenene kadar araç hedefin üstünde bekletilir.
      const pose = world.recoveryPose(warp.x, warp.z, warp.yaw ?? 0);
      if (pose && Math.hypot(pose.position.x - warp.x, pose.position.z - warp.z) < 80) {
        vehicle.place(pose);
        warp = null;
      } else {
        vehicle.place({ position: { x: warp.x, y: 500, z: warp.z }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
      }
      teleported();
    }
    let drive = input.read();
    const rawThrottle = drive.throttle;
    // Tuş basılı tutulurken her adımda yeniden düzeltme yapılmasın.
    if (drive.reset && !resetHeld) {
      returnToRoad(false);
    }
    resetHeld = drive.reset;

    if (autoEvent && !warp) {
      apply(director.begin(autoEvent.id));
      autoEvent = null;
    }
    const position = vehicle.body.translation();
    apply(director.update(dt, {
      position,
      speedKmh: vehicle.speedKmh(),
      confirm: drive.confirm && !confirmHeld,
      cancel: drive.cancel && !cancelHeld,
    }));
    confirmHeld = drive.confirm;
    cancelHeld = drive.cancel;
    if (director.holding) {
      // Geri sayımda araç yerinde bekler: girdi alınmaz, yokuşta kaymasın diye yatay hızı sıfırlanır.
      drive = { ...drive, throttle: 0, brake: 0, steer: 0, handbrake: true };
      const velocity = vehicle.body.linvel();
      vehicle.body.setLinvel({ x: 0, y: Math.min(0, velocity.y), z: 0 }, true);
    }

    rivalCars.step(director.run);
    // Trafik: etkinlik sırasında ve araç ışınlanırken yollar boşalır.
    const before = vehicle.body.linvel();
    const trafficFocus = { x: position.x, y: position.y, z: position.z, vx: before.x, vz: before.z };
    trafficCars?.step(dt, trafficFocus, !director.run && !warp);
    vehicle.update(drive, dt);
    physics.step();

    // Araç suya ya da dünyanın dışına düşerse yola geri konur.
    if (vehicle.body.translation().y < SUNK_HEIGHT) {
      returnToRoad(true);
    } else {
      carPose.capture();
    }
    world.afterStep();

    const velocity = vehicle.body.linvel();
    const yaw = vehicle.heading();
    if (feel.last) {
      const ax = (velocity.x - feel.last.x) / dt;
      const az = (velocity.z - feel.last.z) / dt;
      const jolt = Math.hypot(ax, (velocity.y - feel.last.y) / dt, az) * dt;
      // Çarpma: bir adımda lastiklerin veremeyeceği kadar büyük hız değişimi.
      feel.impact = Math.max(feel.impact, Math.min(1, Math.max(0, (jolt - 1.2) / 7)));
      const blend = 1 - Math.exp(-7 * dt);
      feel.forward += (Math.max(-14, Math.min(14, ax * Math.sin(yaw) + az * Math.cos(yaw))) - feel.forward) * blend;
      feel.left += (Math.max(-14, Math.min(14, ax * Math.cos(yaw) - az * Math.sin(yaw))) - feel.left) * blend;
    }
    feel.last = { x: velocity.x, y: velocity.y, z: velocity.z };
    sound = soundModel.update(dt, {
      engine: vehicle.engine(),
      slip: vehicle.slip(),
      forwardSpeed: vehicle.forwardSpeed(),
      lateralSpeed: velocity.x * Math.cos(yaw) - velocity.z * Math.sin(yaw),
      velocity,
      throttle: rawThrottle,
      handbrake: drive.handbrake && !director.holding,
      grounded: vehicle.grounded(),
      topSpeed: vehicle.tuning.topSpeed,
    });
    pendingImpact = Math.max(pendingImpact, sound.impact);
    // Rakiplerin motor sesi: dinleyici oyuncunun aracıdır.
    const racePath = director.run?.path;
    if (racePath) {
      const here = vehicle.body.translation();
      const sources = director.run!.rivals.map((rival) => {
        const pose = rivalPose(racePath, rival);
        return { x: pose.x, z: pose.z, yaw: pose.yaw, speed: rival.speed };
      });
      rivalSounds = rivalSoundModel.update(dt, { x: here.x, z: here.z, yaw, speed: vehicle.forwardSpeed() }, sources, vehicle.tuning.topSpeed);
    } else {
      // Serbest dolaşımda yakındaki trafik duyulur.
      const sources = trafficCars?.nearby(trafficFocus, TRAFFIC_SOUND_RANGE, TRAFFIC_SOUND_VOICES) ?? [];
      if (sources.length > 0) {
        rivalSounds = rivalSoundModel.update(dt, { x: trafficFocus.x, z: trafficFocus.z, yaw, speed: vehicle.forwardSpeed() }, sources, vehicle.tuning.topSpeed);
      } else if (rivalSounds.length > 0) {
        rivalSounds = [];
        rivalSoundModel.reset();
      }
    }
    state.gear = sound.gear;
    state.steps++;
    const run = director.run;
    state.credits = director.progress.credits;
    state.reputation = director.progress.reputation;
    state.position = run?.raced ? run.position : 0;
    state.rivals = run?.rivals.length ?? 0;
    state.traffic = trafficCars?.count() ?? 0;
    state.event = run ? { id: run.event.id, phase: run.phase, gate: run.nextGate, elapsed: run.elapsed } : null;
  }

  function render(alpha: number, frameDt: number): void {
    carPose.apply(car.root, alpha);
    car.setWheels(vehicle.wheelStates());
    // Gövde virajda dışa yatar, frende öne, gazda arkaya eğilir (süspansiyonun üstüne, yalnızca görünüş).
    const settle = 1 - Math.exp(-10 * frameDt);
    feel.roll += (feel.left * BODY_ROLL - feel.roll) * settle;
    feel.pitch += (-feel.forward * BODY_PITCH - feel.pitch) * settle;
    car.setLean(feel.roll, feel.pitch);
    tireEffects.update(frameDt, car.root, vehicle.wheelStates(), vehicle.tuning.wheelRadius);
    rivalCars.render(alpha);

    chase.update(car.root.position, car.root.quaternion, vehicle.forwardSpeed(), frameDt, {
      velocity: vehicle.body.linvel(),
      impact: feel.impact,
    });
    feel.impact = 0;
    trafficCars?.render(alpha, car.root.position);
    world.beforeRender(alpha, car.root.position, vehicle.body.linvel());
    const day = world.day.state();
    headlights.intensity = day.night > 0.4 ? HEADLIGHT_INTENSITY : 0;
    markers?.update(director, performance.now() / 1000);
    raceHud.update(director);
    if (garage.open) {
      if (director.run) garage.toggle(false);
      else garage.refresh(progress);
    }
    if (cityMap?.open) {
      if (director.run) cityMap.toggle(false);
      else cityMap.draw(car.root.position.x, car.root.position.z, vehicle.heading(), progress);
    }
    // Küçük harita saniyede 30 kez çizilir; daha sık çizmek fark edilmez.
    minimapTimer += frameDt;
    if (minimap && minimapTimer >= 1 / 30) {
      minimapTimer = 0;
      minimap.draw(car.root.position.x, car.root.position.z, vehicle.heading(), director);
    }
    if (sound) audio.update(sound, pendingImpact, rivalSounds);
    state.audio = audio.status;
    pendingImpact = 0;
    pipeline.render();
    state.hour = day.hour;
    state.drawCalls = renderer.info.render.drawCalls;
    state.triangles = renderer.info.render.triangles;
    frameStats.add(frameDt * 1000);
    state.frames++;
    state.speedKmh = vehicle.speedKmh();
    state.height = vehicle.body.translation().y;

    // Devir çubuğu her karede yenilenir: vites geçişleri gözle izlenir.
    const engine = vehicle.engine();
    if (revFill) {
      const rev = Math.min(1, engine.rpm / engine.redlineRpm);
      revFill.style.transform = `scaleX(${rev.toFixed(3)})`;
      revFill.classList.toggle('high', rev > 0.88);
    }

    // Göstergeleri saniyede birkaç kez güncelle; her karede DOM'a yazmak gereksiz iş.
    hudTimer += frameDt;
    hudFrames++;
    // En uzun kare: akış sırasındaki takılmaları görmek için 5 saniyelik pencerede tutulur.
    worstFrame = Math.max(worstFrame, frameDt * 1000);
    worstTimer += frameDt;
    if (worstTimer >= 5) {
      state.worstFrameMs = worstFrame;
      worstFrame = 0;
      worstTimer = 0;
    }
    state.tiles = world.tileCount();
    if (hudTimer >= 0.25) {
      if (speedValue) speedValue.textContent = state.speedKmh.toFixed(0);
      if (gearValue) gearValue.textContent = engine.gear < 0 ? 'R' : String(engine.gear);
      if (hud) {
        const fps = hudFrames / hudTimer;
        const label =
          context.backend === 'webgpu' ? 'WebGPU' : state.fellBack ? 'WebGL 2 (WebGPU kullanılamadı)' : 'WebGL 2';
        const extra = world.status();
        hud.textContent =
          `${label} · ${QUALITY[quality].label} · ${formatHour(day.hour)}\n${fps.toFixed(0)} kare/sn · en uzun kare ${state.worstFrameMs.toFixed(0)} ms` + (extra ? `\n${extra}` : '');
      }
      if (statsOpen && statsBox) {
        statsBox.textContent = formatStats(frameStats.summary(), {
          drawCalls: state.drawCalls,
          triangles: state.triangles,
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
          tiles: state.tiles,
        });
      }
      hudTimer = 0;
      hudFrames = 0;
    }
  }

  // İlk kareler gölgelendiricileri derler ve uzun sürer: yükleme ekranı onlar çizilene kadar kalır.
  const WARM_FRAMES = 4;
  const skipWelcome = skipsWelcome(location.search);
  loading.progress(0.88, 'Sahne hazırlanıyor…');
  let last: number | null = null;
  await renderer.setAnimationLoop((time: number) => {
    const frameDt = last === null ? 0 : (time - last) / 1000;
    last = time;
    loop.advance(frameDt);
    if (state.frames === WARM_FRAMES) loading.ready(skipWelcome);
  });

  state.ready = true;
}

start().catch((error: unknown) => {
  console.error(error);
  const detail = error instanceof Error ? error.message : String(error);
  showError(`Oyun başlatılamadı. Tarayıcınız WebGPU ya da WebGL 2 desteklemiyor olabilir. (${detail})`);
});
