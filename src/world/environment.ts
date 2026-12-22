import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { DayClock, dayState, parseHour, type DayState } from './dayCycle';

export interface Environment {
  /** Güneşi ve gökyüzünü verilen noktanın (kameranın baktığı yer) çevresine taşır. */
  followSun(target: THREE.Vector3): void;
  /**
   * Gökyüzünden ortam ışığını üretir. Çizim hattı hazır olunca bir kez çağrılır; çağrılana kadar
   * sahne yalnızca güneşle aydınlanır.
   */
  attach(renderer: THREE.WebGPURenderer): void;
  /** Günün saati; dünya her sabit adımda ilerletir. */
  clock: DayClock;
  /** Son uygulanan saatin ışık durumu. */
  state(): DayState;
}

export interface EnvironmentOptions {
  /** Gölgelerin kameradan en çok bu uzaklığa kadar çizildiği yer (m). */
  shadowDistance: number;
  fogNear: number;
  fogFar: number;
}

const SKY_RADIUS = 1800;
/**
 * Gökyüzü modeli çok parlak (yüksek dinamik aralıklı) değerler üretir; ortam ışığı olarak
 * kullanılırken bu oranla kısılır, yoksa sahne beyaza boğulur.
 */
const ENVIRONMENT_INTENSITY = 0.14;
/**
 * Ortam haritası hazırken dolgu ışığının gücü. Gölgeyi yalnızca gökyüzü aydınlatırsa gölgedeki
 * asfalt lacivert bir çukur gibi görünür; gerçekte zemin ve duvarlardan seken ışık gölgeyi açar
 * ve rengini griye çeker. Dolgu ışığı bu sekmenin yerini tutar.
 */
const SHADE_FILL = 1.3;

function createSky(showSun: boolean): SkyMesh {
  const sky = new SkyMesh();
  sky.turbidity.value = 3.2;
  sky.rayleigh.value = 1.4;
  sky.mieCoefficient.value = 0.004;
  sky.mieDirectionalG.value = 0.8;
  sky.cloudCoverage.value = 0.35;
  sky.cloudDensity.value = 0.35;
  sky.showSunDisc.value = showSun ? 1 : 0;
  return sky;
}

/**
 * Gökyüzü, pus, gökyüzünden gelen ortam ışığı ve kademeli gölge veren güneş.
 * Bütün dünyalar aynı ortamı kullanır.
 */
/** Ortam ışığı, saat bu kadar (saat) ilerleyince gökyüzünden yeniden üretilir. */
const ENVIRONMENT_REFRESH_HOURS = 0.2;
/** Gece dolgu ışığının şiddeti: şehrin kendi ışığının gökyüzüne vuran parıltısı. */
const NIGHT_FILL = 0.5;
/** Güneşin ışığının sahneye uzaklığı (m). */
const SUN_DISTANCE = 300;

export function createEnvironment(scene: THREE.Scene, options: EnvironmentOptions): Environment {
  // `?time=18:30` başlangıç saatini verir; verilince saat kendiliğinden ilerlemez (deneme ve görüntü için).
  const fixed = parseHour(new URLSearchParams(globalThis.location?.search ?? '').get('time'));
  const clock = new DayClock(fixed ?? undefined);
  if (fixed !== null) clock.running = false;
  let current = dayState(clock.hour);

  const sky = createSky(true);
  sky.scale.setScalar(SKY_RADIUS);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  scene.add(sky);
  const background = new THREE.Color();
  scene.background = background;
  const fog = new THREE.Fog(0, options.fogNear, options.fogFar);
  scene.fog = fog;

  // Ortam ışığı hazır olana kadar gölgeler kapkara kalmasın diye zayıf bir dolgu ışığı.
  const fill = new THREE.HemisphereLight(0xe6e2da, 0x8a8377, 0.9);
  scene.add(fill);
  let fillBase = 0.9;

  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 900;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;
  // Kademeli gölge: yakında keskin, uzakta geniş alanı kaplayan üç gölge haritası.
  const cascades = new CSMShadowNode(sun, { cascades: 3, maxFar: options.shadowDistance, mode: 'practical', lightMargin: 260 });
  cascades.fade = true;
  sun.shadow.shadowNode = cascades;
  scene.add(sun, sun.target);

  // Ortam haritasında güneş diski olmaz: parlak yüzeylerde yanıp sönen noktalar üretir,
  // güneşin kendisi zaten ayrı bir ışıktır.
  const probe = new THREE.Scene();
  const probeSky = createSky(false);
  probeSky.scale.setScalar(100);
  probe.add(probeSky);
  let generator: THREE.PMREMGenerator | null = null;
  let environmentTarget: THREE.RenderTarget | null = null;
  let environmentHour = Number.NaN;

  /** Saatin ışık durumunu gökyüzüne, pusa ve ışıklara yazar. */
  function apply(state: DayState): void {
    sky.sunPosition.value.set(state.sun.x, state.sun.y, state.sun.z);
    background.setRGB(...state.haze);
    fog.color.setRGB(...state.haze);
    sun.color.setRGB(...state.lightColor);
    sun.intensity = state.lightIntensity;
    // Alacakaranlıkta ve gece, ışığın ulaşmadığı yerler zifiri kalmasın diye dolgu ışığı biraz açılır.
    fill.intensity = fillBase * (0.25 + 0.75 * state.ambient) + state.glow * NIGHT_FILL;

    if (!generator) return;
    const elapsed = Math.abs(state.hour - environmentHour);
    if (Number.isNaN(environmentHour) || Math.min(elapsed, 24 - elapsed) >= ENVIRONMENT_REFRESH_HOURS) {
      probeSky.sunPosition.value.copy(sky.sunPosition.value);
      const next = generator.fromScene(probe, 0, 0.1, 500);
      scene.environment = next.texture;
      environmentTarget?.dispose();
      environmentTarget = next;
      environmentHour = state.hour;
    }
  }
  apply(current);

  return {
    clock,
    state: () => current,
    followSun(target) {
      if (clock.hour !== current.hour) current = dayState(clock.hour);
      apply(current);
      sky.position.copy(target);
      sun.target.position.copy(target);
      sun.position.set(current.light.x, current.light.y, current.light.z).multiplyScalar(SUN_DISTANCE).add(target);
    },
    attach(renderer) {
      generator = new THREE.PMREMGenerator(renderer);
      scene.environmentIntensity = ENVIRONMENT_INTENSITY;
      fillBase = SHADE_FILL;
      apply(current);
    },
  };
}
