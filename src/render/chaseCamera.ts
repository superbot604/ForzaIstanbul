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
  /**
   * Hareket duygusu (0 kapalı, 1 tam): kamera kaymada aracın gittiği yöne bakar, hızlanmada geride
   * kalır, frende yaklaşır, virajda hafifçe yatar ve yüksek hızda titrer.
   */
  motion: number;
}

/** Kameranın araçtan okuduğu hareket; verilmezse kamera yalnızca yönü izler. */
export interface CameraMotion {
  /** Aracın dünya eksenlerindeki hızı (m/s). */
  velocity: { x: number; z: number };
  /** Çarpma şiddeti, 0..1: kamerayı bir an sarsar. */
  impact?: number;
}

const DEFAULTS: ChaseCameraOptions = {
  // Geniş açı ve biraz uzak kamera: araç ekranda küçülür, yol geniş görünür, hız duygusu artar.
  distance: 7.9,
  height: 2.7,
  yawOffset: 0,
  lookHeight: 1.1,
  yawRate: 4.5,
  baseFov: 63,
  speedFov: 17,
  speedForMaxFov: 65,
  motion: 1,
};

/** Kuşbakışı görünüm: sokak düzenini ve karoların yüklenmesini görmek için. */
export const OVERVIEW_CAMERA: Partial<ChaseCameraOptions> = { distance: 70, height: 85, lookHeight: 0, speedFov: 0, motion: 0 };

/** Yakın çekim: aracı ön çaprazdan gösterir. */
export const SHOWCASE_CAMERA: Partial<ChaseCameraOptions> = { distance: 5.2, height: 1.3, lookHeight: 0.1, yawOffset: Math.PI * 0.8, speedFov: 0, motion: 0 };

const forward = new THREE.Vector3();

/** Kaymada kameranın aracın gittiği yöne dönme payı (0 yalnızca gövde, 1 yalnızca hız yönü) ve sınırı (rad). */
const DRIFT_FOLLOW = 0.55;
const DRIFT_LIMIT = 0.5;
/** Hızlanma ve frende kameranın uzaklaşıp yaklaşma sınırları (m). */
const LAG_BACK = 1.1;
const LAG_FRONT = 0.7;
/** Tam yanal ivmede kameranın yatması (rad) ve dönüşün içine kayması (m). */
const TURN_ROLL = 0.035;
const TURN_SHIFT = 0.45;
/** Azami hızda titreme genliği (m). */
const SHAKE = 0.03;

/** Aracı arkadan izleyen kamera. Yalnızca aracın yönünü izler; zıplamada yalpalamaz. */
export class ChaseCamera {
  private options: ChaseCameraOptions;
  private yaw: number | null = null;
  /** Kameranın gördüğü hız: gerçek hızın gerisinden gelir, fark kamerayı ileri geri oynatır. */
  private trailingSpeed = 0;
  private turn = 0;
  private lastYaw = 0;
  private kick = 0;
  private clock = 0;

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

  update(position: THREE.Vector3, rotation: THREE.Quaternion, speed: number, frameDt: number, motion?: CameraMotion): void {
    const o = this.options;
    const feel = motion ? o.motion : 0;
    forward.set(0, 0, 1).applyQuaternion(rotation);
    // Araç dikine dönmüşse (takla) yön belirsizdir; son açı korunur.
    const flat = Math.hypot(forward.x, forward.z);
    const heading = flat > 0.2 ? Math.atan2(forward.x, forward.z) : (this.yaw ?? 0);
    let targetYaw = heading;
    if (motion && feel > 0 && speed > 6) {
      // Kaymada kamera gövdeyle hızın arasına bakar: araç ekranda yan durur, yol görünür kalır.
      const travel = Math.atan2(motion.velocity.x, motion.velocity.z);
      const drift = Math.atan2(Math.sin(travel - heading), Math.cos(travel - heading));
      const follow = Math.min(1, (speed - 6) / 8) * DRIFT_FOLLOW * feel;
      targetYaw += Math.min(DRIFT_LIMIT, Math.max(-DRIFT_LIMIT, drift)) * follow;
    }
    const first = this.yaw === null;
    this.yaw = this.yaw === null ? targetYaw : dampAngle(this.yaw, targetYaw, o.yawRate, frameDt);

    if (first) {
      this.trailingSpeed = speed;
      this.turn = 0;
      this.kick = 0;
      this.lastYaw = heading;
    }
    // Dönüş hızı × hız = yanal ivme; kamerayı yatırır ve dönüşün içine kaydırır.
    let lateral = 0;
    if (frameDt > 0) {
      const yawRate = Math.atan2(Math.sin(heading - this.lastYaw), Math.cos(heading - this.lastYaw)) / frameDt;
      lateral = Math.min(1, Math.max(-1, (yawRate * speed) / 12));
    }
    this.lastYaw = heading;
    this.turn = damp(this.turn, lateral, 3, frameDt);
    this.trailingSpeed = damp(this.trailingSpeed, speed, 2.2, frameDt);
    const lag = Math.min(LAG_BACK, Math.max(-LAG_FRONT, (speed - this.trailingSpeed) * 0.16)) * feel;
    this.kick = Math.max(damp(this.kick, 0, 7, frameDt), motion?.impact ?? 0);
    this.clock += frameDt;

    const pull = Math.min(1, Math.abs(speed) / o.speedForMaxFov);
    const distance = o.distance + pull * 1.2 + lag;
    const angle = this.yaw + o.yawOffset;
    // Titreme: hızın karesiyle büyür, çarpmada bir an artar. Birbirini tutmayan frekanslar rastgele görünür.
    const shake = (SHAKE * pull * pull + 0.09 * this.kick) * feel;
    const shakeX = shake * (Math.sin(this.clock * 31.7) + Math.sin(this.clock * 47.3 + 1.3)) * 0.5;
    const shakeY = shake * (Math.sin(this.clock * 37.9 + 0.7) + Math.sin(this.clock * 53.1)) * 0.5;
    // Dönüşün içine doğru yana kayma: sağ (-X yerel) yönü, kameranın baktığı yöne göre hesaplanır.
    const side = -this.turn * TURN_SHIFT * feel;
    const sideX = -Math.cos(angle);
    const sideZ = Math.sin(angle);
    this.camera.position.set(
      position.x - Math.sin(angle) * distance + sideX * (side + shakeX),
      position.y + o.height + shakeY,
      position.z - Math.cos(angle) * distance + sideZ * (side + shakeX),
    );
    this.camera.lookAt(position.x + sideX * side * 0.4, position.y + o.lookHeight, position.z + sideZ * side * 0.4);
    if (feel > 0) this.camera.rotateZ(this.turn * TURN_ROLL * feel);

    const fov = damp(this.camera.fov, o.baseFov + pull * o.speedFov, 3, frameDt);
    if (Math.abs(fov - this.camera.fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
