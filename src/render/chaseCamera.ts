import * as THREE from 'three/webgpu';

/** Açıyı hedefe en kısa yoldan, kare hızından bağımsız biçimde yaklaştırır. */
export function dampAngle(current: number, target: number, rate: number, dt: number): number {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + delta * (1 - Math.exp(-rate * dt));
}

/** Değeri hedefe kare hızından bağımsız biçimde yaklaştırır. */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export interface ChaseCameraOptions {
  distance: number;
  height: number;
  /** Kameranın aracın arkasından yana kayma açısı (rad): 0 tam arka, π tam ön. */
  yawOffset: number;
  /** Kameranın baktığı noktanın araç merkezinden yüksekliği. */
  lookHeight: number;
  /** Aracın yönünü izleme hızı (1/s). Küçük değer kaymada aracın yanını gösterir. */
  yawRate: number;
  baseFov: number;
  /** Azami hızda görüş açısına eklenen derece. */
  speedFov: number;
  /** Görüş açısının en geniş haline ulaştığı hız (m/s). */
  speedForMaxFov: number;
}

const DEFAULTS: ChaseCameraOptions = {
  distance: 7.2,
  height: 2.5,
  yawOffset: 0,
  lookHeight: 1,
  yawRate: 4.5,
  baseFov: 55,
  speedFov: 14,
  speedForMaxFov: 65,
};

/** Kuşbakışı görünüm: sokak düzenini ve karoların yüklenmesini görmek için. */
export const OVERVIEW_CAMERA: Partial<ChaseCameraOptions> = { distance: 70, height: 85, lookHeight: 0, speedFov: 0 };

/** Yakın çekim: aracı ön çaprazdan gösterir. */
export const SHOWCASE_CAMERA: Partial<ChaseCameraOptions> = { distance: 5.2, height: 1.3, lookHeight: 0.1, yawOffset: Math.PI * 0.8, speedFov: 0 };

const forward = new THREE.Vector3();

/** Aracı arkadan izleyen kamera. Yalnızca aracın yönünü izler; zıplamada yalpalamaz. */
export class ChaseCamera {
  private options: ChaseCameraOptions;
  private yaw: number | null = null;

  constructor(readonly camera: THREE.PerspectiveCamera, options: Partial<ChaseCameraOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  /** Kamera ayarlarını değiştirir; verilmeyenler varsayılana döner. */
  configure(options: Partial<ChaseCameraOptions> = {}): void {
    this.options = { ...DEFAULTS, ...options };
  }

  /** Kamerayı bir sonraki güncellemede aracın tam arkasına oturtur. */
  snap(): void {
    this.yaw = null;
  }

  update(position: THREE.Vector3, rotation: THREE.Quaternion, speed: number, frameDt: number): void {
    const o = this.options;
    forward.set(0, 0, 1).applyQuaternion(rotation);
    // Araç dikine dönmüşse (takla) yön belirsizdir; son açı korunur.
    const flat = Math.hypot(forward.x, forward.z);
    const targetYaw = flat > 0.2 ? Math.atan2(forward.x, forward.z) : (this.yaw ?? 0);
    this.yaw = this.yaw === null ? targetYaw : dampAngle(this.yaw, targetYaw, o.yawRate, frameDt);

    const pull = Math.min(1, Math.abs(speed) / o.speedForMaxFov);
    const distance = o.distance + pull * 1.2;
    const angle = this.yaw + o.yawOffset;
    this.camera.position.set(
      position.x - Math.sin(angle) * distance,
      position.y + o.height,
      position.z - Math.cos(angle) * distance,
    );
    this.camera.lookAt(position.x, position.y + o.lookHeight, position.z);

    const fov = damp(this.camera.fov, o.baseFov + pull * o.speedFov, 3, frameDt);
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
