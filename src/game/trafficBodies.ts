/**
 * Trafik araçlarının fizik gövdeleri. Yalnızca oyuncuya yakın birkaç aracın gövdesi vardır; gövdeler
 * kinematiktir ve trafik mantığının verdiği duruşu izler. Oyuncu hızla yaklaşırken gövde dinamiğe
 * çevrilir: çarpışmayı fizik motoru çözer, araç savrulur ve kazalı olarak yolda kalır. Çarpışma
 * olmazsa gövde kinematiğe döner. Three.js içe aktarmaz.
 */
import type RAPIER_TYPES from '@dimforge/rapier3d-compat';
import { RAPIER } from '../physics/world';
import type { Traffic, TrafficCar } from './traffic';

export const TRAFFIC_BODY = {
  /** Aynı anda gövdesi olan araç sayısı. */
  slots: 6,
  /** Araç bu uzaklıkta (m) gövde alır, şu uzaklıkta bırakır. */
  bindRange: 70,
  releaseRange: 95,
  mass: 1150,
  /** Kutunun altı zeminden bu kadar yüksektedir (m). */
  clearance: 0.08,
  /** Çarpışma beklentisi: yaklaşma hızı (m/s) bunu aşıyor ve araçlar şu süre (s) içinde buluşacaksa. */
  armSpeed: 3,
  armTime: 0.35,
  armReach: 5.6,
  /** Çarpışma olmadan geçen bu süreden (s) sonra gövde kinematiğe döner. */
  disarmAfter: 0.6,
  /** Kazalı araç en az bu kadar (s) yolda kalır; oyuncu şu kadar (m) uzaklaşınca ya da süre dolunca kaldırılır. */
  wreckTime: 10,
  wreckAway: 45,
  wreckLimit: 22,
} as const;

/** Bir gövde türünün çarpışma kutusu (m). */
export interface CarBox {
  halfWidth: number;
  halfLength: number;
  height: number;
}

export interface BodyFocus {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
}

type SlotState = 'kinematic' | 'armed' | 'wrecked';

interface Slot {
  body: RAPIER_TYPES.RigidBody;
  collider: RAPIER_TYPES.Collider | null;
  style: number;
  /** Bağlı aracın havuzdaki sırası ve doğum sayısı; boşsa -1. */
  car: number;
  life: number;
  state: SlotState;
  timer: number;
  rotation: { x: number; y: number; z: number; w: number };
}

const PARKED = { x: 0, y: -600, z: 0 };
const wrap = (angle: number) => angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2));

/** Yön ve eğimden dönüş: önce yön (Y), sonra burun yukarı (X ekseninde eksi). */
export function poseRotation(yaw: number, pitch: number): { x: number; y: number; z: number; w: number } {
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  const cp = Math.cos(-pitch / 2), sp = Math.sin(-pitch / 2);
  return { x: cy * sp, y: sy * cp, z: -sy * sp, w: cy * cp };
}

export class TrafficBodies {
  private readonly slots: Slot[] = [];
  /** Aracın sırasından gövdesine. */
  private readonly bySlot: Int32Array;

  constructor(
    private readonly physics: RAPIER_TYPES.World,
    private readonly traffic: Traffic,
    private readonly boxes: readonly CarBox[],
    /** Oyuncunun gövde çarpıştırıcısı: trafiğe değdi mi diye bakılır. */
    private readonly player: () => RAPIER_TYPES.Collider | null,
  ) {
    this.bySlot = new Int32Array(traffic.cars.length).fill(-1);
    for (let i = 0; i < TRAFFIC_BODY.slots; i++) {
      const body = physics.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(PARKED.x, PARKED.y, PARKED.z).setLinearDamping(0.25).setAngularDamping(0.9),
      );
      this.slots.push({ body, collider: null, style: -1, car: -1, life: 0, state: 'kinematic', timer: 0, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    }
  }

  /** Kazalı aracın fizikten gelen dönüşü; araç trafik mantığıyla sürülüyorsa `null`. */
  rotation(car: number): { x: number; y: number; z: number; w: number } | null {
    const slot = this.slots[this.bySlot[car]!];
    return slot && slot.state === 'wrecked' ? slot.rotation : null;
  }

  /** Kazalı araç sayısı. */
  get wrecks(): number {
    return this.slots.filter((slot) => slot.state === 'wrecked').length;
  }

  private release(slot: Slot): void {
    if (slot.car >= 0) this.bySlot[slot.car] = -1;
    slot.car = -1;
    slot.state = 'kinematic';
    slot.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
    slot.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    slot.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    slot.body.setTranslation(PARKED, false);
  }

  private bind(slot: Slot, index: number, car: TrafficCar): void {
    if (slot.style !== car.style || !slot.collider) {
      if (slot.collider) this.physics.removeCollider(slot.collider, false);
      const box = this.boxes[car.style % this.boxes.length]!;
      const halfHeight = (box.height - TRAFFIC_BODY.clearance) / 2;
      slot.collider = this.physics.createCollider(
        RAPIER.ColliderDesc.cuboid(box.halfWidth, halfHeight, box.halfLength)
          .setTranslation(0, TRAFFIC_BODY.clearance + halfHeight, 0)
          .setMass(TRAFFIC_BODY.mass)
          .setFriction(0.75)
          .setRestitution(0.1),
        slot.body,
      );
      slot.style = car.style;
    }
    slot.car = index;
    slot.life = car.life;
    slot.state = 'kinematic';
    this.bySlot[index] = this.slots.indexOf(slot);
    slot.body.setTranslation({ x: car.x, y: car.y, z: car.z }, true);
    slot.body.setRotation(poseRotation(car.yaw, car.pitch), true);
  }

  /** Oyuncu bu araca çarpmak üzere mi: hızla yaklaşıyor ve yolları kesişiyor. */
  private imminent(car: TrafficCar, focus: BodyFocus): boolean {
    if (Math.abs(car.y - focus.y) > 3.5) return false;
    const px = car.x - focus.x, pz = car.z - focus.z;
    const vx = Math.sin(car.yaw) * car.speed - focus.vx, vz = Math.cos(car.yaw) * car.speed - focus.vz;
    const distance = Math.hypot(px, pz);
    const closing = -(px * vx + pz * vz) / Math.max(distance, 0.01);
    if (closing < TRAFFIC_BODY.armSpeed || distance > TRAFFIC_BODY.armReach + closing * TRAFFIC_BODY.armTime) return false;
    const when = -(px * vx + pz * vz) / (vx * vx + vz * vz);
    return Math.hypot(px + vx * when, pz + vz * when) < 3;
  }

  /**
   * Trafik adımından önce: fiziğe bırakılmış gövdelerin duruşu araçlara yazılır, oyuncunun değdiği
   * araç kazalı sayılır.
   */
  readBack(): void {
    const player = this.player();
    for (const slot of this.slots) {
      if (slot.car < 0 || slot.state === 'kinematic') continue;
      const car = this.traffic.cars[slot.car]!;
      if (!car.active || car.life !== slot.life) continue;
      const t = slot.body.translation();
      const q = slot.body.rotation();
      car.x = t.x;
      car.z = t.z;
      // Gövdenin ileri ekseni (+Z) dünyada.
      car.yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
      if (slot.state === 'armed' && player && slot.collider) {
        let touched = false;
        this.physics.contactPair(slot.collider, player, (manifold) => {
          if (manifold.numContacts() > 0) touched = true;
        });
        if (touched) {
          slot.state = 'wrecked';
          slot.timer = 0;
          car.free = true;
          car.braking = true;
        }
      }
      if (slot.state === 'wrecked') {
        const v = slot.body.linvel();
        car.y = t.y;
        car.speed = Math.hypot(v.x, v.z);
        slot.rotation = q;
      }
    }
  }

  /** Trafik adımından sonra, fizik adımından önce: gövdeleri araçlara bağlar ve hedeflerini yazar. */
  drive(dt: number, focus: BodyFocus): void {
    const { cars } = this.traffic;
    for (const slot of this.slots) {
      if (slot.car < 0) continue;
      const car = cars[slot.car]!;
      if (!car.active || car.life !== slot.life) {
        this.release(slot);
        continue;
      }
      const distance = Math.hypot(car.x - focus.x, car.z - focus.z);
      if (slot.state === 'wrecked') {
        slot.timer += dt;
        const done = slot.timer > TRAFFIC_BODY.wreckLimit || (slot.timer > TRAFFIC_BODY.wreckTime && distance > TRAFFIC_BODY.wreckAway);
        if (done || car.y < focus.y - 40) {
          car.active = false;
          car.free = false;
          this.release(slot);
        }
      } else if (slot.state === 'kinematic' && distance > TRAFFIC_BODY.releaseRange) {
        this.release(slot);
      }
    }

    // Boş gövdeler en yakın gövdesiz araçlara verilir.
    for (const slot of this.slots) {
      if (slot.car >= 0) continue;
      let best = -1;
      let bestDistance: number = TRAFFIC_BODY.bindRange;
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i]!;
        if (!car.active || this.bySlot[i]! >= 0) continue;
        const distance = Math.hypot(car.x - focus.x, car.z - focus.z);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
      if (best < 0) break;
      this.bind(slot, best, cars[best]!);
    }

    for (const slot of this.slots) {
      if (slot.car < 0 || slot.state === 'wrecked') continue;
      const car = cars[slot.car]!;
      if (slot.state === 'kinematic') {
        if (this.imminent(car, focus)) {
          slot.state = 'armed';
          slot.timer = 0;
          slot.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
        } else {
          slot.body.setNextKinematicTranslation({ x: car.x, y: car.y, z: car.z });
          slot.body.setNextKinematicRotation(poseRotation(car.yaw, car.pitch));
          continue;
        }
      }
      // Tetikte: gövde dinamiktir ama trafik mantığının istediği hızla sürülür; çarpışmayı fizik çözer.
      slot.timer += dt;
      if (slot.timer > TRAFFIC_BODY.disarmAfter && !this.imminent(car, focus)) {
        slot.state = 'kinematic';
        slot.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
        slot.body.setNextKinematicTranslation({ x: car.x, y: car.y, z: car.z });
        slot.body.setNextKinematicRotation(poseRotation(car.yaw, car.pitch));
        continue;
      }
      const t = slot.body.translation();
      const q = slot.body.rotation();
      const bodyYaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
      const fall = slot.body.linvel().y;
      slot.body.setLinvel({ x: (car.x - t.x) / dt, y: fall, z: (car.z - t.z) / dt }, true);
      const spin = slot.body.angvel();
      slot.body.setAngvel({ x: spin.x, y: wrap(car.yaw - bodyYaw) / dt, z: spin.z }, true);
    }
  }

  /** Bütün gövdeleri bekleme yerine çeker (etkinlik başlarken). */
  clear(): void {
    for (const slot of this.slots) if (slot.car >= 0) this.release(slot);
  }
}
