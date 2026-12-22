/**
 * Rakip araçların dünyadaki karşılığı: görünen model ve oyuncunun çarpabildiği fizik gövdesi.
 * Konumlar `rivals.ts` içindeki rota hesabından gelir; gövdeler kinematiktir, yani oyuncuyu iter
 * ama kendileri itilmez.
 */
import * as THREE from 'three/webgpu';
import type RAPIER_TYPES from '@dimforge/rapier3d-compat';
import type { VehicleTuning } from '../config/vehicle';
import { RAPIER } from '../physics/world';
import { tintCarModel, type CarModel } from '../vehicle/carModel';
import { createCarVisual, type CarVisual } from '../vehicle/carVisual';
import type { WheelState } from '../vehicle/vehicle';
import { rivalPose } from './rivals';
import type { TrialRun } from './timeTrial';

/** Aynı anda en çok bu kadar rakip gösterilir. */
export const MAX_RIVALS = 6;
/** Rakiplerin boyası (kodla modellenmiş gövde) ve modelin renk tonu kayması (rad). */
const PAINTS = [0x1f4fa8, 0xd9a514, 0x1c8a4b, 0xd8dbe0, 0x6a2fa0, 0xd0581a];
const HUE_SHIFTS = [3.9, 0.9, 2.2, 4.8, 5.4, 0.45];
/** Kullanılmayan gövdelerin bekletildiği yer. */
const PARKED = { x: 0, y: -500, z: 0 };

interface Slot {
  visual: CarVisual;
  body: RAPIER_TYPES.RigidBody;
  wheels: WheelState[];
  /** Önceki ve son fizik adımındaki duruş: çizim ikisinin arasını doldurur. */
  from: THREE.Vector3;
  to: THREE.Vector3;
  fromRotation: THREE.Quaternion;
  toRotation: THREE.Quaternion;
  active: boolean;
}

export interface RivalCars {
  /** Dosyadan yüklenen modeli rakiplere de giydirir. */
  useModel(model: CarModel): void;
  /** Her sabit adımdan sonra: gövdeleri ve duruşları yarışın durumuna taşır. */
  step(run: TrialRun | null): void;
  /** Her çizimden önce. */
  render(alpha: number): void;
}

export function createRivalCars(scene: THREE.Scene, physics: RAPIER_TYPES.World, tuning: VehicleTuning): RivalCars {
  const half = tuning.chassisHalfExtents;
  // Gövde merkezinin zeminden yüksekliği: tekerlek yere değerken, süspansiyon yük altında biraz çökmüş.
  const rideHeight = tuning.wheelRadius - (tuning.suspensionMountY - tuning.suspensionRestLength) - 0.06;
  const wheelY = tuning.suspensionMountY - tuning.suspensionRestLength + 0.06;
  const slots: Slot[] = [];
  for (let i = 0; i < MAX_RIVALS; i++) {
    const visual = createCarVisual(tuning, PAINTS[i % PAINTS.length]);
    visual.root.visible = false;
    scene.add(visual.root);
    const body = physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(PARKED.x, PARKED.y, PARKED.z));
    physics.createCollider(RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z), body);
    const wheels: WheelState[] = [];
    for (const z of [tuning.axleFrontZ, tuning.axleRearZ]) {
      for (const x of [tuning.halfTrack, -tuning.halfTrack]) wheels.push({ x, y: wheelY, z, steering: 0, spin: 0, grounded: true, slide: 0 });
    }
    visual.setWheels(wheels);
    slots.push({
      visual, body, wheels,
      from: new THREE.Vector3(), to: new THREE.Vector3(),
      fromRotation: new THREE.Quaternion(), toRotation: new THREE.Quaternion(),
      active: false,
    });
  }

  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  return {
    useModel(model) {
      slots.forEach((slot, i) => slot.visual.useModel(tintCarModel(model, HUE_SHIFTS[i % HUE_SHIFTS.length]!)));
    },
    step(run) {
      const path = run?.path ?? null;
      slots.forEach((slot, i) => {
        const rival = path ? run!.rivals[i] : undefined;
        if (!path || !rival) {
          if (slot.active) {
            slot.active = false;
            slot.visual.root.visible = false;
            slot.body.setNextKinematicTranslation(PARKED);
          }
          return;
        }
        const pose = rivalPose(path, rival);
        slot.from.copy(slot.to);
        slot.fromRotation.copy(slot.toRotation);
        slot.to.set(pose.x, pose.y + rideHeight, pose.z);
        // Burun yokuş yukarı kalkar: X ekseni çevresinde eksi dönüş.
        euler.set(-pose.pitch, pose.yaw, 0);
        slot.toRotation.setFromEuler(euler);
        if (!slot.active) {
          // Yeni başlayan araç eski yerinden kayarak gelmesin.
          slot.active = true;
          slot.from.copy(slot.to);
          slot.fromRotation.copy(slot.toRotation);
          slot.body.setTranslation(slot.to, true);
          slot.body.setRotation(slot.toRotation, true);
          slot.visual.root.visible = true;
        }
        slot.body.setNextKinematicTranslation(slot.to);
        slot.body.setNextKinematicRotation(slot.toRotation);
        const spin = rival.distance / tuning.wheelRadius;
        for (const wheel of slot.wheels) wheel.spin = spin;
      });
    },
    render(alpha) {
      for (const slot of slots) {
        if (!slot.active) continue;
        slot.visual.root.position.lerpVectors(slot.from, slot.to, alpha);
        slot.visual.root.quaternion.slerpQuaternions(slot.fromRotation, slot.toRotation, alpha);
        slot.visual.setWheels(slot.wheels);
      }
    },
  };
}
