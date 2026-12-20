import * as THREE from 'three/webgpu';

export interface TestScene {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Sabit adımda çağrılır. */
  update(dt: number): void;
  /** Çizimden önce çağrılır; iki adım arasını yumuşatır. */
  interpolate(alpha: number): void;
  resize(aspect: number): void;
}

const GROUND_SIZE = 1200; // metre
const GRID_CELL = 10; // metre

/** Bir ızgara hücresini çizen, zemine döşenen doku. */
function createGridTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2B tuval bağlamı alınamadı.');
  context.fillStyle = '#3a3d42';
  context.fillRect(0, 0, size, size);
  context.strokeStyle = '#7d848d';
  context.lineWidth = 4;
  context.strokeRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(GROUND_SIZE / GRID_CELL, GROUND_SIZE / GRID_CELL);
  texture.anisotropy = 8;
  return texture;
}

/**
 * Faz 0 yer tutucu sahnesi: zemin, güneş, gölge ve araç yerine dönen bir kutu.
 * Tek amacı çizim hattının ve oyun döngüsünün iki çizim yolunda da çalıştığını göstermek.
 * Faz 1'de test pisti ve araçla değiştirilir.
 */
export function createTestScene(): TestScene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fc4e8);
  scene.fog = new THREE.Fog(0x9fc4e8, 120, 600);

  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 2000);
  camera.position.set(7, 3.2, 9);
  camera.lookAt(0, 0.8, 0);

  scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x5a5346, 1.1));

  const sun = new THREE.DirectionalLight(0xfff2dd, 3);
  sun.position.set(30, 45, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 150;
  sun.shadow.camera.left = sun.shadow.camera.bottom = -20;
  sun.shadow.camera.right = sun.shadow.camera.top = 20;
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  // 10 m aralıklı ızgara dokusu: ölçek ve hareket hissi için.
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
    new THREE.MeshStandardMaterial({ map: createGridTexture(), roughness: 0.92, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Araç yer tutucusu: yaklaşık bir otomobil boyutunda (4,4 × 1,3 × 1,8 m) kutu.
  const car = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 1.3, 4.4),
    new THREE.MeshPhysicalMaterial({
      color: 0xb3121d,
      metalness: 0,
      roughness: 0.4,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    }),
  );
  car.position.y = 0.65;
  car.castShadow = true;
  scene.add(car);

  // Yumuşatma için önceki ve şimdiki açı ayrı tutulur.
  let previousYaw = 0;
  let currentYaw = 0;
  const turnRate = 0.6; // rad/s

  return {
    scene,
    camera,
    update(dt) {
      previousYaw = currentYaw;
      currentYaw += turnRate * dt;
    },
    interpolate(alpha) {
      car.rotation.y = previousYaw + (currentYaw - previousYaw) * alpha;
    },
    resize(aspect) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    },
  };
}
