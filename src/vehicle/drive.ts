import type { VehicleTuning } from '../config/vehicle';
import type { DriveInput } from '../input/input';
import { speedGrip } from './tire';

/** Bir adımda araca uygulanacak komutlar. */
export interface DriveCommand {
  /** Motora giden gaz, 0..1. Geri viteste geri itişin gücüdür. */
  throttle: number;
  reverse: boolean;
  /** Fren, 0..1. */
  brake: number;
  /** Hedef direksiyon açısı (rad). Artı değer sağa. */
  steerTarget: number;
  /** El freni çekili mi: arka tekerlekler kilitlenir. */
  handbrake: boolean;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Hıza göre en büyük direksiyon açısı: ön lastiği tutuş tepesinin biraz ötesine götüren açı.
 * Daha fazlası lastiği yalnızca kaydırır; klavyede tam basış böylece her hızda işe yarar.
 */
export function maxSteerAngle(speed: number, tuning: VehicleTuning): number {
  const v = Math.max(Math.abs(speed), 1);
  const wheelbase = tuning.axleFrontZ - tuning.axleRearZ;
  // Dönüş geometrisi (tutuşun izin verdiği en dar yay) + lastiğin kayma açısı.
  const cornering = (wheelbase * tuning.gripFront * speedGrip(v, tuning) * 9.81) / (v * v);
  return Math.min(tuning.steerAngleLow, cornering + tuning.steerSlipMargin * tuning.slipAnglePeak);
}

/**
 * Direksiyonu hedefe doğru sınırlı hızla çevirir. Hız, o anki açı sınırına göre ölçeklenir: tam
 * basışın tam açıya ulaşması her hızda benzer sürer, yüksek hızda biraz daha uzun.
 */
export function stepSteering(current: number, target: number, dt: number, tuning: VehicleTuning, speed = 0): number {
  // Merkeze dönüş, merkezden uzaklaşmaktan hızlıdır.
  const returning = Math.abs(target) < Math.abs(current) || target * current < 0;
  const fade = clamp(Math.abs(speed) / tuning.topSpeed, 0, 1);
  const time = returning ? tuning.steerReturnTime : tuning.steerTime + (tuning.steerTimeHigh - tuning.steerTime) * fade;
  const maxDelta = (maxSteerAngle(speed, tuning) / time) * dt;
  return current + clamp(target - current, -maxDelta, maxDelta);
}

/** Karşı direksiyon yardımının devreye girdiği en düşük hız (m/s). */
const COUNTER_MIN_SPEED = 6;

/**
 * Kaymada direksiyonu aracın gittiği yöne doğru çevirir. `slipAngle` arka aksın kayma açısıdır
 * (rad, artı = arka sağa doğru kayıyor). Lastiğin tutuş tepesine kadar olan kayma olağan viraj
 * sayılır; yardım ancak ötesinde başlar.
 */
export function counterSteer(slipAngle: number, forwardSpeed: number, tuning: VehicleTuning): number {
  if (forwardSpeed < COUNTER_MIN_SPEED) return 0;
  const beyond = Math.max(0, Math.abs(slipAngle) - tuning.slipAnglePeak);
  const fade = clamp((forwardSpeed - COUNTER_MIN_SPEED) / 6, 0, 1);
  return Math.sign(slipAngle) * Math.min(tuning.counterSteerMax, beyond * tuning.counterSteer) * fade;
}

/** Aracın durmuş sayıldığı hız (m/s). Altında fren girdisi geri vitese döner. */
const STOPPED_SPEED = 0.8;
/** Bu hızın (m/s) üstünde yan kayan araç durmuş sayılmaz. */
const SLIDING_SPEED = 3;

/**
 * Sürücü girdisini, ileri yöndeki hızı (m/s, geri giderken eksi) ve gövde kayma açısını komutlara çevirir.
 */
export function computeDrive(
  input: DriveInput,
  forwardSpeed: number,
  tuning: VehicleTuning,
  slipAngle = 0,
  groundSpeed = Math.abs(forwardSpeed),
): DriveCommand {
  let throttle = 0;
  let brake = 0;
  let reverse = false;

  if (input.throttle > 0) {
    if (forwardSpeed < -STOPPED_SPEED) brake = input.throttle; // geri giderken gaz önce frenler
    else throttle = input.throttle;
  }
  if (input.brake > 0) {
    // Yan kayan araç da frenlenir: geri vitese ancak araç durunca geçilir.
    const sliding = groundSpeed > SLIDING_SPEED && forwardSpeed > -STOPPED_SPEED;
    if (forwardSpeed > STOPPED_SPEED || sliding) brake = Math.max(brake, input.brake);
    else if (input.throttle === 0) {
      reverse = true;
      throttle = input.brake;
    }
  }
  // Girdi yokken duran araç yokuşta kaymasın.
  if (throttle === 0 && brake === 0 && groundSpeed < STOPPED_SPEED) brake = 1;

  const limit = Math.min(
    tuning.steerAngleLow,
    maxSteerAngle(forwardSpeed, tuning) * (input.handbrake ? tuning.handbrakeSteerBoost : 1),
  );
  const steerTarget = clamp(
    input.steer * limit + counterSteer(slipAngle, forwardSpeed, tuning),
    -tuning.steerAngleLow,
    tuning.steerAngleLow,
  );
  return { throttle, reverse, brake, steerTarget, handbrake: input.handbrake };
}
