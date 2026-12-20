import type { VehicleTuning } from '../config/vehicle';
import type { DriveInput } from '../input/input';

/** Bir adımda tekerleklere uygulanacak komutlar. */
export interface DriveCommand {
  /** Aks başına tekerlek itiş kuvveti (N). Eksi değer geri vites. */
  engineFront: number;
  engineRear: number;
  brakeFront: number;
  brakeRear: number;
  /** Hedef direksiyon açısı (rad). Artı değer sağa. */
  steerTarget: number;
  /** El freni çekili mi: arka tutuşu araç sınıfı yumuşatarak uygular. */
  handbrake: boolean;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, Math.max(0, t));

/** Hıza göre en büyük direksiyon açısı: hız arttıkça daralır. */
export function maxSteerAngle(speed: number, tuning: VehicleTuning): number {
  return lerp(tuning.steerAngleLow, tuning.steerAngleHigh, Math.abs(speed) / tuning.steerFadeSpeed);
}

/** İtiş kuvveti azami hıza yaklaştıkça sıfıra iner. */
export function engineForceAt(speed: number, maxForce: number, topSpeed: number): number {
  const ratio = Math.min(1, Math.max(0, speed / topSpeed));
  return maxForce * (1 - ratio * ratio);
}

/** Direksiyonu hedefe doğru sınırlı hızla çevirir. */
export function stepSteering(current: number, target: number, dt: number, tuning: VehicleTuning): number {
  // Merkeze dönüş, merkezden uzaklaşmaktan hızlıdır.
  const returning = Math.abs(target) < Math.abs(current) || target * current < 0;
  const maxDelta = (returning ? tuning.steerReturnRate : tuning.steerRate) * dt;
  return current + Math.min(maxDelta, Math.max(-maxDelta, target - current));
}

/** Aracın durmuş sayıldığı hız (m/s). Altında fren girdisi geri vitese döner. */
const STOPPED_SPEED = 0.8;

/**
 * Sürücü girdisini ve ileri yöndeki hızı (m/s, geri giderken eksi) tekerlek komutlarına çevirir.
 */
export function computeDrive(input: DriveInput, forwardSpeed: number, tuning: VehicleTuning): DriveCommand {
  let engine = 0;
  let brake = 0;

  if (input.throttle > 0) {
    if (forwardSpeed < -STOPPED_SPEED) brake = input.throttle; // geri giderken gaz önce frenler
    else engine = input.throttle * engineForceAt(forwardSpeed, tuning.engineForce, tuning.topSpeed);
  }
  if (input.brake > 0) {
    if (forwardSpeed > STOPPED_SPEED) brake = Math.max(brake, input.brake);
    else if (input.throttle === 0) {
      engine = -input.brake * engineForceAt(-forwardSpeed, tuning.reverseForce, tuning.reverseTopSpeed);
    }
  }

  const coasting = engine === 0 && brake === 0 ? tuning.engineBrake : 0;
  const brakeTotal = brake * tuning.brakeForce;
  const handbrake = input.handbrake ? tuning.handbrakeForce : 0;
  // El freni çekiliyken arka aksa itiş gitmez; yoksa gaz, kilitlenen tekerleği yeniden döndürür.
  const rearShare = input.handbrake ? 0 : tuning.rearDriveShare;
  const steerLimit = Math.min(
    tuning.steerAngleLow,
    maxSteerAngle(forwardSpeed, tuning) * (input.handbrake ? tuning.handbrakeSteerBoost : 1),
  );

  return {
    engineFront: (engine * (1 - tuning.rearDriveShare)) / 2,
    engineRear: (engine * rearShare) / 2,
    brakeFront: brakeTotal * tuning.brakeFrontShare + coasting,
    brakeRear: brakeTotal * (1 - tuning.brakeFrontShare) + coasting + handbrake,
    steerTarget: input.steer * steerLimit,
    handbrake: input.handbrake,
  };
}
