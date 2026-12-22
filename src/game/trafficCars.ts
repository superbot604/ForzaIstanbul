/**
 * Trafiğin dünyadaki karşılığı: örneklenmiş ağlarla çizim ve yakındaki araçların fizik gövdeleri.
 * Araçların nerede olduğuna `traffic.ts` karar verir; burası yalnızca gösterir ve çarpıştırır.
 */
import * as THREE from 'three/webgpu';
import type RAPIER_TYPES from '@dimforge/rapier3d-compat';
import { Traffic, type TrafficFocus, type TrafficNetwork } from './traffic';
import { TrafficBodies } from './trafficBodies';
import { createTrafficMaterial, createTrafficStyles, TRAFFIC_PAINTS } from './trafficCarMesh';
import { loadTrafficModels } from './trafficModels';

/** Kameraya bundan uzak araçlar (m) sade görünümle çizilir. */
const DETAIL_RANGE = 48;

/** Bir gövdenin örneklenmiş ağı ve örnek başına boya/fren özniteliği. */
interface Layer {
  mesh: THREE.InstancedMesh;
  tint: THREE.InstancedBufferAttribute;
  count: number;
}

export interface TrafficCars {
  /** Her sabit adımda, fizik adımından önce. `enabled` kapalıysa (etkinlik sırasında) yol boşalır. */
  step(dt: number, focus: TrafficFocus, enabled: boolean): void;
  /** Her çizimden önce. `eye` bakılan yerdir: uzak araçlar sade çizilir. */
  render(alpha: number, eye: { x: number; z: number }): void;
  /** İstenen araç sayısı (kalite ayarından). */
  setCount(count: number): void;
  /** Yoldaki araç sayısı. */
  count(): number;
  /** Oyuncuya yakın araçlar: motor sesleri için. */
  nearby(focus: TrafficFocus, range: number, limit: number): { x: number; z: number; yaw: number; speed: number }[];
}

export function createTrafficCars(
  scene: THREE.Scene,
  physics: RAPIER_TYPES.World,
  network: TrafficNetwork,
  capacity: number,
  player: () => RAPIER_TYPES.Collider | null,
  /** Araç modellerinin klasörü; modeller arkadan yüklenir, gelene kadar kodla modellenmiş gövdeler görünür. */
  modelUrl: URL,
): TrafficCars {
  const traffic = new Traffic(network, capacity, 20261222);
  const styles = createTrafficStyles();
  // Çarpışma kutuları gövdenin ölçülerinden gelir; model yüklenince onun ölçüleriyle değişir.
  const boxes = styles.map(({ halfWidth, halfLength, height }) => ({ halfWidth, halfLength, height }));
  const bodies = new TrafficBodies(physics, traffic, boxes, player);

  const layer = (geometry: THREE.BufferGeometry, material: THREE.Material): Layer => {
    const tint = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    tint.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('tint', tint);
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.visible = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Örnekler şehre dağılmıştır; tek bir sınır küresiyle ayıklamak yanlış sonuç verir.
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { mesh, tint, count: 0 };
  };
  const coded = createTrafficMaterial();
  /** Gövde türü başına yakın ve (varsa) uzak görünüm. */
  const kits: { near: Layer; far: Layer | null }[] = styles.map((style) => ({ near: layer(style.geometry, coded), far: null }));
  void loadTrafficModels(modelUrl).then((models) => {
    models.forEach((model, i) => {
      const kit = kits[i];
      if (!model || !kit) return;
      scene.remove(kit.near.mesh);
      kit.near.mesh.geometry.dispose();
      kits[i] = { near: layer(model.near, model.material), far: layer(model.far, model.material) };
      boxes[i] = { halfWidth: model.halfWidth, halfLength: model.halfLength, height: model.height };
    });
  });

  const paints = TRAFFIC_PAINTS.map((hex) => new THREE.Color(hex));
  // Önceki ve son adımdaki duruşlar: çizim ikisinin arasını doldurur.
  const poses = traffic.cars.map(() => ({
    from: new THREE.Vector3(), to: new THREE.Vector3(),
    fromRotation: new THREE.Quaternion(), toRotation: new THREE.Quaternion(),
    life: -1,
  }));
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);

  return {
    step(dt, focus, enabled) {
      if (enabled) {
        bodies.readBack();
        traffic.update(dt, focus);
        bodies.drive(dt, focus);
      } else if (traffic.count > 0) {
        traffic.clear();
        bodies.clear();
      }
      traffic.cars.forEach((car, i) => {
        if (!car.active) return;
        const pose = poses[i]!;
        pose.from.copy(pose.to);
        pose.fromRotation.copy(pose.toRotation);
        pose.to.set(car.x, car.y, car.z);
        const free = bodies.rotation(i);
        if (free) pose.toRotation.set(free.x, free.y, free.z, free.w);
        else pose.toRotation.setFromEuler(euler.set(-car.pitch, car.yaw, 0));
        if (pose.life !== car.life) {
          // Yeni doğan araç eski yerinden kayarak gelmesin.
          pose.life = car.life;
          pose.from.copy(pose.to);
          pose.fromRotation.copy(pose.toRotation);
        }
      });
    },
    render(alpha, eye) {
      for (const kit of kits) {
        kit.near.count = 0;
        if (kit.far) kit.far.count = 0;
      }
      traffic.cars.forEach((car, i) => {
        if (!car.active) return;
        const pose = poses[i]!;
        if (pose.life !== car.life) return;
        const kit = kits[car.style % kits.length]!;
        position.lerpVectors(pose.from, pose.to, alpha);
        rotation.slerpQuaternions(pose.fromRotation, pose.toRotation, alpha);
        const distant = Math.hypot(position.x - eye.x, position.z - eye.z) > DETAIL_RANGE;
        const target = distant && kit.far ? kit.far : kit.near;
        const slot = target.count++;
        target.mesh.setMatrixAt(slot, matrix.compose(position, rotation, one));
        const paint = paints[car.paint % paints.length]!;
        target.tint.setXYZW(slot, paint.r, paint.g, paint.b, car.braking ? 1 : 0);
      });
      for (const kit of kits) {
        for (const target of [kit.near, kit.far]) {
          if (!target) continue;
          target.mesh.count = target.count;
          target.mesh.visible = target.count > 0;
          if (target.count === 0) continue;
          target.mesh.instanceMatrix.needsUpdate = true;
          target.tint.needsUpdate = true;
        }
      }
    },
    setCount(count) {
      traffic.target = Math.max(0, Math.min(capacity, count));
    },
    count: () => traffic.count,
    nearby(focus, range, limit) {
      const out: { x: number; z: number; yaw: number; speed: number }[] = [];
      for (const car of traffic.cars) {
        if (out.length >= limit) break;
        if (!car.active || car.free || Math.hypot(car.x - focus.x, car.z - focus.z) > range) continue;
        out.push({ x: car.x, z: car.z, yaw: car.yaw, speed: car.speed });
      }
      return out;
    },
  };
}
