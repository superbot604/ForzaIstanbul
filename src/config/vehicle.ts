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
  /** Lastiğin tepe tutuş katsayısı (yanal ivme, g cinsinden yaklaşık bu kadardır). */
  gripFront: number;
  gripRear: number;
  /** Düşük hızda tutuşa eklenen pay (0,3 = dururken %30 fazla) ve bu payın sıfıra indiği hız (m/s). */
  lowSpeedGrip: number;
  lowSpeedGripFade: number;
  /** Tutuşun tepe yaptığı kayma açısı (rad). Küçük değer keskin, büyük değer yumuşak tepki verir. */
  slipAnglePeak: number;
  /** Tepeyi çok aşan kaymada kalan tutuş (tepeye oran, 0..1). Yüksek değer kaymayı toparlanır kılar. */
  slideGrip: number;
  /** Yük arttıkça tutuş katsayısının düşme oranı. */
  loadSensitivity: number;
  /** Gazın ve frenin yanal tutuştan aldığı pay (0 hiç, 1 tam tutuş çemberi). */
  combinedDrive: number;
  combinedBrake: number;
  /** İtişin kullanabileceği tutuş payı (0..1): patinajı sınırlar. */
  tractionLimit: number;
  /** Kilitli (el frenli) arka lastiğin tutuşu, tepeye oran. */
  handbrakeGrip: number;
  /** El freni çekiliyken direksiyon açısı sınırının çarpanı. */
  handbrakeSteerBoost: number;
  /** El freni ve direksiyon birlikteyken aracı dönüşe iten ek dönme ivmesi (rad/s²). */
  handbrakeYawAssist: number;
  /** Birinci viteste, tork tepesinde tekerleklere giden itiş (N). */
  engineForce: number;
  /** İtişin arka aksa giden payı (0 = önden çekiş, 1 = arkadan itiş). */
  rearDriveShare: number;
  /** Son vitesin devir kesiciye dayandığı hız (m/s). */
  topSpeed: number;
  /** Her vitesin bittiği hız, `topSpeed` değerine oran olarak. */
  gears: readonly number[];
  /** Vites büyütme ve küçültme devri (0..1) ve vites değiştirme süresi (s). */
  shiftUpRpm: number;
  shiftDownRpm: number;
  shiftTime: number;
  /** Rölanti ve kalkış devri (0..1) ile devir kesicinin gerçek değeri (devir/dk). */
  idleRpm: number;
  launchRpm: number;
  redlineRpm: number;
  /** Devrin hedefe yaklaşma hızı (1/s). */
  revRate: number;
  reverseForce: number;
  reverseTopSpeed: number;
  /** En büyük toplam fren kuvveti (N). */
  brakeForce: number;
  /** Frenin ön aksa giden payı (0..1). */
  brakeFrontShare: number;
  /** Gaz bırakıldığında çekiş tekerleklerindeki motor freni (N, tam devirde). */
  engineBrake: number;
  /** Yuvarlanma direnci (N). */
  rollingResistance: number;
  /** En büyük direksiyon açısı (rad). */
  steerAngleLow: number;
  /** Hızda direksiyon, ön lastiği tepe kayma açısının bu katına kadar zorlar. */
  steerSlipMargin: number;
  /** Tam basışın tam açıya ulaşma süresi (s): düşük hızda, azami hızda ve merkeze dönerken. */
  steerTime: number;
  steerTimeHigh: number;
  steerReturnTime: number;
  /** Kaymada karşı direksiyon yardımı: gövde kayma açısının direksiyona eklenen oranı ve sınırı (rad). */
  counterSteer: number;
  counterSteerMax: number;
  /**
   * Dönme dengesi (1/s): araç, tutuşun taşıyabileceğinden hızlı dönmeye başlarsa fazlası bu hızla
   * sönümlenir. Direksiyona sert basışta arkanın savrulmasını önler; el freninde devre dışıdır.
   */
  yawStability: number;
  /** Hava direnci katsayısı (N / (m/s)²). */
  dragCoefficient: number;
  /** Hızla artan yere basma kuvveti katsayısı (N / (m/s)²). */
  downforceCoefficient: number;
  angularDamping: number;
  /**
   * Havada denge: tekerlekler yerden kesilince gövdeyi düzleştiren dönme ivmesi (rad/s², tam yatıkken)
   * ve yuvarlanma/yunuslama sönümü (1/s). Tümsekten sonra araç tekerleklerinin üstüne iner.
   */
  airLevel: number;
  airDamping: number;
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
  suspensionTravel: 0.22,
  suspensionStiffness: 38,
  suspensionCompression: 3.2,
  suspensionRelaxation: 4.4,
  suspensionMaxForce: 60000,
  gripFront: 1.45,
  gripRear: 1.55,
  lowSpeedGrip: 0.45,
  lowSpeedGripFade: 32,
  slipAnglePeak: 0.13,
  slideGrip: 0.86,
  loadSensitivity: 0.18,
  combinedDrive: 1,
  combinedBrake: 0.55,
  tractionLimit: 0.95,
  handbrakeGrip: 0.85,
  handbrakeSteerBoost: 1.4,
  handbrakeYawAssist: 3,
  engineForce: 17500,
  rearDriveShare: 0.84,
  topSpeed: 68,
  gears: [0.27, 0.42, 0.57, 0.72, 0.86, 1],
  shiftUpRpm: 0.94,
  shiftDownRpm: 0.6,
  shiftTime: 0.14,
  idleRpm: 0.12,
  launchRpm: 0.5,
  redlineRpm: 7500,
  revRate: 10,
  reverseForce: 5000,
  reverseTopSpeed: 14,
  brakeForce: 17000,
  brakeFrontShare: 0.62,
  engineBrake: 1400,
  rollingResistance: 160,
  steerAngleLow: 0.6,
  steerSlipMargin: 1.15,
  steerTime: 0.15,
  steerTimeHigh: 0.38,
  steerReturnTime: 0.14,
  counterSteer: 1,
  counterSteerMax: 0.6,
  yawStability: 14,
  dragCoefficient: 0.42,
  downforceCoefficient: 1.2,
  angularDamping: 0.4,
  airLevel: 14,
  airDamping: 5,
};
