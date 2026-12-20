import * as THREE from 'three/webgpu';

export interface Environment {
  /** Güneşi ve gölge alanını verilen noktanın üstüne taşır. */
  followSun(target: THREE.Vector3): void;
}

export interface EnvironmentOptions {
  /** Gölge alanının yarı genişliği (m). */
  shadowRange: number;
  fogNear: number;
  fogFar: number;
}

const SKY = 0x9fc4e8;

/** Gökyüzü rengi, sis, ortam ışığı ve gölge veren güneş. Bütün dünyalar aynı ortamı kullanır. */
export function createEnvironment(scene: THREE.Scene, options: EnvironmentOptions): Environment {
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, options.fogNear, options.fogFar);
  scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x6b6558, 1.7));

  const sunOffset = new THREE.Vector3(35, 120, 30);
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 300;
  sun.shadow.camera.left = sun.shadow.camera.bottom = -options.shadowRange;
  sun.shadow.camera.right = sun.shadow.camera.top = options.shadowRange;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  sun.position.copy(sunOffset);
  scene.add(sun, sun.target);

  return {
    followSun(target) {
      sun.target.position.copy(target);
      sun.position.copy(target).add(sunOffset);
    },
  };
}
