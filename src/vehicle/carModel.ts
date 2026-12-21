import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { float, hue, texture } from 'three/tsl';
import type { VehicleTuning } from '../config/vehicle';

/** Dosyadan yüklenen araç modeli; aracın yerel eksenine (+Z ileri, +Y yukarı) oturtulmuştur. */
export interface CarModel {
  /** Tekerleksiz gövde. */
  body: THREE.Object3D;
  /** Aksı X ekseninde, merkezi başlangıç noktasında, dış yüzü +X'e bakan tek tekerlek; yoksa `null`. */
  wheel: THREE.Object3D | null;
}

/**
 * Gövde modelinin (`car-body.glb`) ölçüleri, modelin kendi biriminde: uzun ekseni X'tir, önü -X'e
 * bakar, en alt noktası y = 0'dadır. Çamurluk boşlukları x = ±1,46'da, tepeleri y = 0,71'dedir.
 */
const BODY_WHEELBASE = 2.92;
const BODY_ARCH_TOP = 0.71;
/** Lastik ile çamurluk arasındaki boşluk (m). */
const ARCH_GAP = 0.04;

/** Tekerlek modelinin (`car-wheel.glb`) aksının ekseni ve dış yüzünün yönü. */
const WHEEL_AXIS: 'x' | 'y' | 'z' = 'z';
const WHEEL_FACE_SIGN = 1;

function prepare(object: THREE.Object3D, clearcoat: number): void {
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.castShadow = true;
    child.receiveShadow = true;
    const source = child.material as THREE.MeshStandardMaterial;
    // Dosyadaki PBR dokuları korunur; üstüne boya verniği eklenir.
    const material = new THREE.MeshPhysicalMaterial({
      map: source.map,
      normalMap: source.normalMap,
      roughnessMap: source.roughnessMap,
      metalnessMap: source.metalnessMap,
      roughness: source.roughness,
      metalness: source.metalness,
      clearcoat,
      clearcoatRoughness: 0.08,
    });
    if (source.normalScale) material.normalScale.copy(source.normalScale);
    child.material = material;
    source.dispose();
  });
}

/**
 * Modelin başka renkte bir kopyasını verir: gövde dokusunun renk tonu çevrilir (rakip araçlar için).
 * Geometri ve dokular paylaşılır; yalnızca malzeme kopyalanır.
 * @param shift renk tonunun kaydırılacağı açı (rad)
 */
export function tintCarModel(model: CarModel, shift: number): CarModel {
  const body = model.body.clone();
  const tinted = new Map<THREE.Material, THREE.Material>();
  body.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const source = child.material as THREE.MeshPhysicalMaterial;
    let material = tinted.get(source);
    if (!material) {
      const copy = new THREE.MeshPhysicalNodeMaterial({
        map: source.map,
        normalMap: source.normalMap,
        roughnessMap: source.roughnessMap,
        metalnessMap: source.metalnessMap,
        roughness: source.roughness,
        metalness: source.metalness,
        clearcoat: source.clearcoat,
        clearcoatRoughness: source.clearcoatRoughness,
      });
      copy.normalScale.copy(source.normalScale);
      if (source.map) copy.colorNode = hue(texture(source.map).rgb, float(shift));
      material = copy;
      tinted.set(source, material);
    }
    child.material = material;
  });
  return { body, wheel: model.wheel };
}

/**
 * Araç modelini yükler ve fizik ayarlarındaki dingil yerlerine göre ölçekleyip oturtur: modelin
 * çamurluk boşlukları tekerleklerin tam üstüne gelir. Yüklenemezse `null` döner; araç kodla
 * modellenmiş gövdesiyle kalır.
 */
export async function loadCarModel(baseUrl: URL, tuning: VehicleTuning): Promise<CarModel | null> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  try {
    const [bodyFile, wheelFile] = await Promise.all([
      loader.loadAsync(new URL('car-body.glb', baseUrl).href),
      loader.loadAsync(new URL('car-wheel.glb', baseUrl).href).catch(() => null),
    ]);

    const scale = (tuning.axleFrontZ - tuning.axleRearZ) / BODY_WHEELBASE;
    const wheelCenterY = tuning.suspensionMountY - tuning.suspensionRestLength + 0.04;
    const shell = bodyFile.scene;
    prepare(shell, 0.6);
    // Modelin önü -X'tir; aracın önü +Z.
    shell.rotation.y = Math.PI / 2;
    shell.scale.setScalar(scale);
    shell.position.set(0, wheelCenterY + tuning.wheelRadius + ARCH_GAP - BODY_ARCH_TOP * scale, (tuning.axleFrontZ + tuning.axleRearZ) / 2);
    const body = new THREE.Group();
    body.add(shell);

    let wheel: THREE.Group | null = null;
    if (wheelFile) {
      const source = wheelFile.scene;
      prepare(source, 0);
      // Aks X eksenine, dış yüz +X'e çevrilir; merkez başlangıç noktasına taşınır ve çap lastiğe uydurulur.
      if (WHEEL_AXIS === 'z') source.rotation.y = (WHEEL_FACE_SIGN * Math.PI) / 2;
      else if (WHEEL_AXIS === 'y') source.rotation.z = (-WHEEL_FACE_SIGN * Math.PI) / 2;
      else if (WHEEL_FACE_SIGN < 0) source.rotation.y = Math.PI;
      source.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(source);
      const size = box.getSize(new THREE.Vector3());
      const fit = (tuning.wheelRadius * 2) / Math.max(size.y, size.z);
      const center = box.getCenter(new THREE.Vector3());
      source.position.sub(center);
      wheel = new THREE.Group();
      const holder = new THREE.Group();
      holder.add(source);
      holder.scale.setScalar(fit);
      wheel.add(holder);
    }
    return { body, wheel };
  } catch (error) {
    console.warn('Araç modeli yüklenemedi; kodla modellenmiş gövde kullanılacak.', error);
    return null;
  }
}
