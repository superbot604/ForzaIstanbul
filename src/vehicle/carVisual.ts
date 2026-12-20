import * as THREE from 'three/webgpu';
import type { VehicleTuning } from '../config/vehicle';
import type { WheelState } from './vehicle';

export interface CarVisual {
  /** Gövdenin kökü; fizik gövdesinin konum ve dönüşü buna yazılır. */
  root: THREE.Group;
  setWheels(wheels: readonly WheelState[]): void;
}

/** Üst yüzü daraltılmış kutu: kabin ve burun gibi eğimli hacimler için. */
function taperedBox(width: number, height: number, length: number, topScaleX: number, topScaleZ: number, topShiftZ = 0) {
  const geometry = new THREE.BoxGeometry(width, height, length);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) > 0) {
      position.setX(i, position.getX(i) * topScaleX);
      position.setZ(i, position.getZ(i) * topScaleZ + topShiftZ);
    }
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Yer tutucu araç: bu proje için sıfırdan, yalnızca temel şekillerle kurulmuş özgün bir gövde.
 * Hiçbir gerçek araca ya da markaya benzetilmemiştir. Faz 3'te ayrıntılı modelle değişecek.
 */
export function createCarVisual(tuning: VehicleTuning): CarVisual {
  const root = new THREE.Group();
  const half = tuning.chassisHalfExtents;
  const width = half.x * 2;
  const length = half.z * 2;

  const paint = new THREE.MeshPhysicalMaterial({
    color: 0xb3121d,
    metalness: 0.1,
    roughness: 0.35,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
  });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b1118, metalness: 0.2, roughness: 0.08, clearcoat: 1 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.7 });

  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  // Alt gövde, omuz hattı ve kabin.
  add(new THREE.BoxGeometry(width, 0.3, length), paint, 0, -0.15, 0);
  add(taperedBox(width, 0.22, length, 0.94, 0.93), paint, 0, 0.11, 0);
  add(taperedBox(width * 0.88, 0.42, 2.3, 0.8, 0.62, -0.1), glass, 0, 0.43, -0.25);
  add(new THREE.BoxGeometry(width * 0.66, 0.03, 1.25), paint, 0, 0.645, -0.35);
  // Ön dudak ve arka kanat.
  add(new THREE.BoxGeometry(width * 0.96, 0.06, 0.25), trim, 0, -0.28, half.z);
  add(new THREE.BoxGeometry(width * 0.9, 0.04, 0.32), trim, 0, 0.4, -half.z + 0.2);
  for (const side of [-1, 1]) add(new THREE.BoxGeometry(0.05, 0.2, 0.2), trim, side * width * 0.36, 0.3, -half.z + 0.2);

  // Farlar ve stoplar: yön duygusu için.
  const headlight = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3d6, emissiveIntensity: 2 });
  const taillight = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1a1a, emissiveIntensity: 1.5 });
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.42, 0.09, 0.05), headlight, side * (half.x - 0.32), 0.06, half.z - 0.02).castShadow = false;
    add(new THREE.BoxGeometry(0.5, 0.07, 0.05), taillight, side * (half.x - 0.34), 0.1, -half.z + 0.02).castShadow = false;
  }

  // Tekerlekler: lastik, jant ve dönüşü belli eden kollar.
  const tireGeometry = new THREE.CylinderGeometry(tuning.wheelRadius, tuning.wheelRadius, tuning.wheelWidth, 28);
  tireGeometry.rotateZ(Math.PI / 2);
  const rimGeometry = new THREE.CylinderGeometry(tuning.wheelRadius * 0.62, tuning.wheelRadius * 0.62, tuning.wheelWidth + 0.01, 20);
  rimGeometry.rotateZ(Math.PI / 2);
  const spokeGeometry = new THREE.BoxGeometry(tuning.wheelWidth + 0.02, tuning.wheelRadius * 1.15, 0.06);
  const tire = new THREE.MeshStandardMaterial({ color: 0x101113, roughness: 0.9 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xb9bec6, metalness: 0.9, roughness: 0.3 });

  const wheels = Array.from({ length: 4 }, () => {
    const wheel = new THREE.Group();
    // Önce direksiyon (Y), sonra aks çevresinde dönüş (X).
    wheel.rotation.order = 'YXZ';
    const tireMesh = new THREE.Mesh(tireGeometry, tire);
    tireMesh.castShadow = true;
    wheel.add(tireMesh, new THREE.Mesh(rimGeometry, rim));
    for (const angle of [0, Math.PI / 2]) {
      const spoke = new THREE.Mesh(spokeGeometry, tire);
      spoke.rotation.x = angle;
      wheel.add(spoke);
    }
    root.add(wheel);
    return wheel;
  });

  return {
    root,
    setWheels(states) {
      states.forEach((state, i) => {
        const wheel = wheels[i];
        if (!wheel) return;
        wheel.position.set(state.x, state.y, state.z);
        wheel.rotation.y = state.steering;
        wheel.rotation.x = state.spin;
      });
    },
  };
}
