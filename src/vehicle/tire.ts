/**
 * Lastik modeli: bir tekerleğin yere uyguladığı ileri-geri ve yanal kuvvet. Three.js ve fizik motoru
 * içe aktarmaz; sayılar `VehicleTuning` içinden gelir.
 *
 * Yanal kuvvet kayma açısıyla büyür, bir tepeye ulaşır ve sonra biraz düşer: araç sınırda birden
 * bırakmaz, kayarak uyarır. İleri-geri kuvvet (itiş, fren) aynı tutuşu paylaşır; gaz ve fren yanal
 * tutuşu azaltır.
 */
import type { VehicleTuning } from '../config/vehicle';

export interface TireInput {
  /** Temas noktasının tekerlek yönündeki ve yanındaki hızı (m/s). */
  vLong: number;
  vLat: number;
  /** Tekerleğe binen yük (N). */
  load: number;
  /** Tepe tutuş katsayısı. */
  grip: number;
  /** İstenen itiş kuvveti (N); eksi değer geri iter. */
  drive: number;
  /** Fren kuvvetinin üst sınırı (N, artı). */
  brake: number;
  /** Tekerlek kilitli mi (el freni). */
  locked: boolean;
  /** Bu adımda temas noktasını durduracak kuvvet (N), iki eksende. Düşük hızda tutunma bununla kurulur. */
  holdLong: number;
  holdLat: number;
}

export interface TireOutput {
  fLong: number;
  fLat: number;
  /** Kayma, 0..1: 0 tutunuyor, 1 tümüyle kayıyor. Ses ve iz için. */
  slide: number;
  /** Tekerleğin dönüşü: -1 kilitli, 0 yuvarlanıyor, artı değer patinaj. */
  spin: number;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Tutuş eğrisi: `x` kayma açısının tepe açısına oranıdır. 1'de tepe (1) yapar, sonra `tail`
 * değerine doğru yavaşça düşer.
 */
export function slipCurve(x: number, tail: number): number {
  const a = Math.abs(x);
  if (a <= 1) return 1.5 * a - 0.5 * a * a * a;
  return 1 - (1 - tail) * Math.min(1, (a - 1) / 3);
}

/** Yüke göre tutuş: çok yüklenen lastik yükün tamamı kadar fazla tutmaz. Viraj dengesini bu kurar. */
export function loadedGrip(grip: number, load: number, tuning: VehicleTuning): number {
  const nominal = (tuning.mass * 9.81) / 4;
  return grip * clamp(1 - tuning.loadSensitivity * (load / nominal - 1), 0.75, 1.1);
}

/**
 * Hıza göre tutuş çarpanı: şehir içi hızlarda lastik daha çok tutar, araç dar sokak virajına girer;
 * hız arttıkça çarpan 1'e iner ve yüksek hız virajı tutuş sınırında kalır.
 */
export function speedGrip(speed: number, tuning: VehicleTuning): number {
  return 1 + tuning.lowSpeedGrip * clamp(1 - Math.abs(speed) / tuning.lowSpeedGripFade, 0, 1);
}

/** Düşük hızda eğri yerine doğrudan tutunma kullanılır: araç dururken kaymaz ve titremez. */
const STICK_SPEED = 1.5;
const CURVE_SPEED = 5;

export function tireForce(input: TireInput, tuning: VehicleTuning): TireOutput {
  if (!(input.load > 0)) return { fLong: 0, fLat: 0, slide: 0, spin: input.locked ? -1 : 0 };
  const limit = loadedGrip(input.grip, input.load, tuning) * input.load;
  const speed = Math.hypot(input.vLong, input.vLat);

  if (input.locked) {
    // Kilitli tekerlek yönünü umursamaz: kayma yönünün tersine, sürtünme kadar kuvvet verir.
    const kinetic = limit * tuning.handbrakeGrip;
    const wanted = Math.hypot(input.holdLong, input.holdLat);
    const scale = wanted > kinetic ? kinetic / wanted : 1;
    return {
      fLong: input.holdLong * scale,
      fLat: input.holdLat * scale,
      slide: clamp((speed - 1) / 4, 0, 1),
      spin: -1,
    };
  }

  // İleri-geri: itiş ve fren. Fren hareketi durdurmaya yetecek kadar uygulanır, tersine itmez.
  const braking = clamp(input.holdLong, -input.brake, input.brake);
  const wantedLong = input.drive + braking;
  const driveLimit = limit * (input.brake > 0 ? 1 : tuning.tractionLimit);
  const fLong = clamp(wantedLong, -driveLimit, driveLimit);
  const excess = Math.abs(wantedLong) / limit;

  // Yanal: kayma açısına göre eğri; düşük hızda doğrudan tutunma.
  const angle = Math.atan2(Math.abs(input.vLat), Math.max(Math.abs(input.vLong), STICK_SPEED));
  const ratio = angle / tuning.slipAnglePeak;
  const curved = -Math.sign(input.vLat) * limit * slipCurve(ratio, tuning.slideGrip);
  const stuck = clamp(input.holdLat, -limit, limit);
  const blend = clamp((speed - STICK_SPEED) / (CURVE_SPEED - STICK_SPEED), 0, 1);
  const lateral = stuck + (curved - stuck) * blend;

  // Tutuş paylaşımı: ileri-geri kuvvet arttıkça yanal tutuş düşer.
  const used = Math.min(1, Math.abs(fLong) / limit);
  const share = braking !== 0 && Math.abs(braking) >= Math.abs(input.drive) ? tuning.combinedBrake : tuning.combinedDrive;
  const fLat = lateral * Math.sqrt(Math.max(0, 1 - share * used * used));

  const lateralSlide = clamp((ratio - 0.9) / 1.6, 0, 1) * blend;
  const spinning = input.drive !== 0 && excess > tuning.tractionLimit ? excess - tuning.tractionLimit : 0;
  return {
    fLong,
    fLat,
    slide: Math.max(lateralSlide, clamp(spinning * 1.5, 0, 1)),
    spin: Math.min(2, spinning * Math.sign(input.drive)),
  };
}
