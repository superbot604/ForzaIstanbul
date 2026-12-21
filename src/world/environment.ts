import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';

export interface Environment {
  /** Güneşi ve gökyüzünü verilen noktanın (kameranın baktığı yer) çevresine taşır. */
  followSun(target: THREE.Vector3): void;
  /**
   * Gökyüzünden ortam ışığını üretir. Çizim hattı hazır olunca bir kez çağrılır; çağrılana kadar
   * sahne yalnızca güneşle aydınlanır.
   */
  attach(renderer: THREE.WebGPURenderer): void;
}

export interface EnvironmentOptions {
  /** Gölgelerin kameradan en çok bu uzaklığa kadar çizildiği yer (m). */
  shadowDistance: number;
  fogNear: number;
  fogFar: number;
}

/** Güneşin yönü: öğleden sonra, güneybatıdan (+X doğu, +Z güney). */
const SUN_DIRECTION = new THREE.Vector3(-0.48, 0.62, 0.62).normalize();
/** Ufuk rengi: uzaktaki nesneler buna doğru solar. */
const HAZE = 0xb9cbdc;
const SKY_RADIUS = 1800;
/**
 * Gökyüzü modeli çok parlak (yüksek dinamik aralıklı) değerler üretir; ortam ışığı olarak
 * kullanılırken bu oranla kısılır, yoksa sahne beyaza boğulur.
 */
const ENVIRONMENT_INTENSITY = 0.14;

function createSky(showSun: boolean): SkyMesh {
  const sky = new SkyMesh();
  sky.turbidity.value = 3.2;
  sky.rayleigh.value = 1.4;
  sky.mieCoefficient.value = 0.004;
  sky.mieDirectionalG.value = 0.8;
  sky.cloudCoverage.value = 0.35;
  sky.cloudDensity.value = 0.35;
  sky.showSunDisc.value = showSun ? 1 : 0;
  sky.sunPosition.value.copy(SUN_DIRECTION);
  return sky;
}

/**
 * Gökyüzü, pus, gökyüzünden gelen ortam ışığı ve kademeli gölge veren güneş.
 * Bütün dünyalar aynı ortamı kullanır.
 */
export function createEnvironment(scene: THREE.Scene, options: EnvironmentOptions): Environment {
  const sky = createSky(true);
  sky.scale.setScalar(SKY_RADIUS);
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  scene.add(sky);
  scene.background = new THREE.Color(HAZE);
  scene.fog = new THREE.Fog(HAZE, options.fogNear, options.fogFar);

  // Ortam ışığı hazır olana kadar gölgeler kapkara kalmasın diye zayıf bir dolgu ışığı.
  const fill = new THREE.HemisphereLight(0xcfe0f5, 0x77705f, 0.9);
  scene.add(fill);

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
  sun.position.copy(SUN_DIRECTION).multiplyScalar(300);
  scene.add(sun, sun.target);

  return {
    followSun(target) {
      sky.position.copy(target);
      sun.target.position.copy(target);
      sun.position.copy(SUN_DIRECTION).multiplyScalar(300).add(target);
    },
    attach(renderer) {
      // Ortam haritasında güneş diski olmaz: parlak yüzeylerde yanıp sönen noktalar üretir,
      // güneşin kendisi zaten ayrı bir ışıktır.
      const probe = new THREE.Scene();
      const probeSky = createSky(false);
      probeSky.scale.setScalar(100);
      probe.add(probeSky);
      const generator = new THREE.PMREMGenerator(renderer);
      scene.environment = generator.fromScene(probe, 0, 0.1, 500).texture;
      scene.environmentIntensity = ENVIRONMENT_INTENSITY;
      generator.dispose();
      probeSky.geometry.dispose();
      (probeSky.material as THREE.Material).dispose();
      fill.intensity = 0.15;
    },
  };
}
