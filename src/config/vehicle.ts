/**
 * Araç ayarları. Sürüş hissi buradan değiştirilir; birimler SI'dır (metre, kilogram, saniye, newton).
 * Araç yerel ekseni: +Z ileri, +Y yukarı, -X sağ.
 */
export interface VehicleTuning {
  /** Gövde kütlesi (kg). */
  mass: number;
  /** Gövde çarpışma kutusunun yarı ölçüleri: genişlik, yükseklik, uzunluk (m). */
  chassisHalfExtents: { x: number; y: number; z: number };
  /** Ağırlık merkezinin gövde merkezine göre yüksekliği (m). Eksi değer devrilmeyi azaltır. */
  centerOfMassY: number;
  /** Ön ve arka aksın gövde merkezine uzaklığı (m). */
  axleFrontZ: number;
  axleRearZ: number;
  /** Tekerleklerin merkezden yana uzaklığı (m). */
  halfTrack: number;
  /** Süspansiyonun gövdeye bağlandığı yükseklik (gövde merkezine göre, m). */
  suspensionMountY: number;
  wheelRadius: number;
  wheelWidth: number;
  suspensionRestLength: number;
  suspensionTravel: number;
  /** Yay sertliği (gövde kütlesiyle çarpılır). */
  suspensionStiffness: number;
  /** Sıkışma ve geri açılma sönümü. */
  suspensionCompression: number;
  suspensionRelaxation: number;
  suspensionMaxForce: number;
  /** Lastik tutuşu: ileri-geri yönde kayma sınırı (süspansiyon yüküyle çarpılır). */
  frictionSlipFront: number;
  frictionSlipRear: number;
  /** El freni çekiliyken arka lastiğin ileri-geri tutuşu: düz gidişte ne kadar sert durdurduğunu belirler. */
  frictionSlipHandbrake: number;
  /** El freni çekiliyken arka lastiğin yanal tutuşu (0..1). Küçük değer arkayı daha kolay savurur. */
  handbrakeSideGrip: number;
  /** El freni çekiliyken direksiyon açısı sınırının çarpanı: yüksek hızda dönüşe girişi keskinleştirir. */
  handbrakeSteerBoost: number;
  /** El freni ve direksiyon birlikteyken aracı dönüşe iten ek dönme ivmesi (rad/s²). */
  handbrakeYawAssist: number;
  /** El freni bırakıldıktan sonra arka tutuşun geri gelme süresi (s). */
  handbrakeRecovery: number;
  /** Yanal tutuş sertliği (0..1). */
  sideFrictionStiffness: number;
  /** Tekerleklere verilen en büyük itiş kuvveti (N). */
  engineForce: number;
  /** İtişin arka aksa giden payı (0 = önden çekiş, 1 = arkadan itiş). */
  rearDriveShare: number;
  /** İtişin sıfıra indiği hız (m/s). */
  topSpeed: number;
  reverseForce: number;
  reverseTopSpeed: number;
  /** Fren gücü (adım başına itki). */
  brakeForce: number;
  /** Frenin ön aksa giden payı (0..1). */
  brakeFrontShare: number;
  handbrakeForce: number;
  /** Gaz bırakıldığında motor freni. */
  engineBrake: number;
  /** Dururken ve yüksek hızda en büyük direksiyon açısı (rad). */
  steerAngleLow: number;
  steerAngleHigh: number;
  /** Direksiyon açısının `steerAngleHigh` değerine indiği hız (m/s). */
  steerFadeSpeed: number;
  /** Direksiyonun dönme ve merkeze dönme hızı (rad/s). */
  steerRate: number;
  steerReturnRate: number;
  /** Hava direnci katsayısı (N / (m/s)²). */
  dragCoefficient: number;
  /** Hızla artan yere basma kuvveti katsayısı (N / (m/s)²). */
  downforceCoefficient: number;
  angularDamping: number;
}

export const DEFAULT_TUNING: VehicleTuning = {
  mass: 1350,
  chassisHalfExtents: { x: 0.9, y: 0.32, z: 2.15 },
  centerOfMassY: -0.35,
  axleFrontZ: 1.35,
  axleRearZ: -1.3,
  halfTrack: 0.82,
  suspensionMountY: -0.1,
  wheelRadius: 0.34,
  wheelWidth: 0.26,
  suspensionRestLength: 0.3,
  suspensionTravel: 0.18,
  suspensionStiffness: 38,
  suspensionCompression: 3.2,
  suspensionRelaxation: 4.4,
  suspensionMaxForce: 60000,
  frictionSlipFront: 1.6,
  frictionSlipRear: 1.5,
  frictionSlipHandbrake: 1.2,
  handbrakeSideGrip: 0.3,
  handbrakeSteerBoost: 1.8,
  handbrakeYawAssist: 4,
  handbrakeRecovery: 0.35,
  sideFrictionStiffness: 1,
  engineForce: 9500,
  rearDriveShare: 0.7,
  topSpeed: 68,
  reverseForce: 5000,
  reverseTopSpeed: 14,
  brakeForce: 120,
  brakeFrontShare: 0.62,
  handbrakeForce: 400,
  engineBrake: 4,
  steerAngleLow: 0.58,
  steerAngleHigh: 0.1,
  steerFadeSpeed: 50,
  steerRate: 2.6,
  steerReturnRate: 4.5,
  dragCoefficient: 0.42,
  downforceCoefficient: 1.2,
  angularDamping: 0.4,
};
