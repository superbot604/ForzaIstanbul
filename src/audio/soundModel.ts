/**
 * Araç seslerinin sayıları: fizik durumundan devir, yük, lastik kayması, yol, rüzgâr ve çarpma şiddeti.
 * Ses üretmez ve tarayıcıya dokunmaz; sabit adımda ilerler ve Node'da test edilir.
 *
 * Devir, vites ve gaz sürüş fiziğinden (`SoundInput.engine`) geliyorsa yalnızca o kullanılır. Gelmiyorsa
 * model bunları hızdan kendi tahmin eder: ikisi aynı anda hesaplanmaz.
 */

/** Ses ayarları. Ses sayıları yalnızca burada durur. */
export const SOUND = {
  // --- Fizik devir vermediğinde kullanılan tahmin ---
  /** Rölanti ve kesici devri (devir/dk). */
  idleRpm: 900,
  redlineRpm: 7200,
  /** Her vitesin kesici devrinde ulaştığı hız, azami hıza oran olarak. */
  gearTops: [0.17, 0.29, 0.43, 0.59, 0.78, 1.02],
  /** Vites büyütme devri: hafif gazda erken, tam gazda geç. */
  shiftUpLight: 3800,
  shiftUpFull: 6800,
  /** Vites küçültme devri: gaza basılınca daha yüksek devirde küçültür. */
  shiftDownLight: 1900,
  shiftDownFull: 3100,
  /** Vites değişiminin süresi ve iki değişim arasındaki en kısa süre (sn). */
  shiftTime: 0.16,
  shiftGap: 0.45,
  /** Kalkışta debriyaj kayarken gazın çıkardığı devir. */
  launchRpm: 3200,
  /** Devrin vitesteyken hedefe yaklaşma hızı (1/sn). */
  revRate: 14,
  /** Boşta (havada ya da dururken) devrin en hızlı yükselişi ve düşüşü (devir/dk, saniyede). */
  freeRise: 9000,
  freeFall: 4500,

  // --- Fizikten bağımsız sayılar ---
  /** Yükün gaza yaklaşma hızı (1/sn). */
  loadRate: 16,
  /** Kayma sesinin başladığı ve doyduğu yanal hız (m/sn); fizik kayma vermediğinde kullanılır. */
  skidStart: 2.2,
  skidFull: 9,
  /** Yol uğultusunun ve rüzgârın doyduğu hız (m/sn). */
  rollFull: 45,
  windFull: 60,
  /** Çarpma sayılan en küçük hız değişimi ve sesin doyduğu değişim (m/sn, bir adımda). */
  impactStart: 1.6,
  impactFull: 10,

  // --- Karışım düzeyleri (`carGraph.ts` okur) ---
  master: 0.8,
  /** Motorun rölantideki ve kesicideki düzeyi; gazsız kayıtların gazlılara oranı. */
  engineIdleLevel: 0.5,
  engineTopLevel: 0.85,
  engineOffLevel: 0.6,
  /** İki devir döngüsü arasındaki geçişin üssü: 0,5 eşit güç, 1 doğrusal. */
  crossfadePower: 0.7,
  /** Kesici devredeyken ateşlemenin kesilme sıklığı (Hz). */
  limiterRate: 13,
  /** Motorun tiz süzgeci: gazsızken ve tam gazda kesim frekansı (Hz). */
  engineToneClosed: 2600,
  engineToneOpen: 12000,
  /** Lastik çığlığının başladığı ve doyduğu kayma (0..1). */
  squealStart: 0.12,
  squealFull: 0.75,
  skidLevel: 0.6,
  /** Sokak yankısının süresi (sn) ve düzeyi. */
  reverbSeconds: 0.9,
  reverbLevel: 0.16,
  rollLevel: 0.3,
  windLevel: 0.32,
  impactLevel: 1.4,
  /** Rakip motorları: düzey, sesin yarıya indiği uzaklık (m) ve hiç duyulmadığı uzaklık (m). */
  rivalLevel: 0.9,
  rivalNear: 9,
  rivalRange: 160,
} as const;

/** Sürüş fiziğinin motor durumu (`vehicle.engine()`). */
export interface EngineInput {
  /** Devir/dk. */
  rpm: number;
  idleRpm: number;
  redlineRpm: number;
  /** 1'den başlar; geri vites -1. */
  gear: number;
  /** Motora giden gaz, 0..1; vites değişirken kesilmiş hali. */
  throttle: number;
  shifting: boolean;
  limiter: boolean;
}

export interface SoundInput {
  /** Gövdenin baktığı yöndeki hız (m/sn). */
  forwardSpeed: number;
  /** Gövdeye dik yatay hız (m/sn). */
  lateralSpeed: number;
  /** Hız vektörü (m/sn). */
  velocity: { x: number; y: number; z: number };
  throttle: number;
  handbrake: boolean;
  grounded: boolean;
  /** Aracın azami hızı (m/sn). */
  topSpeed: number;
  /** Fizikten gelen motor durumu. Verilirse devir ve vites tahmin edilmez. */
  engine?: EngineInput;
  /** Fizikten gelen lastik kayması, 0..1. Verilirse yanal hızdan tahmin edilmez. */
  slip?: number;
}

export interface SoundState {
  /** Motor devri (devir/dk). */
  rpm: number;
  idleRpm: number;
  redlineRpm: number;
  /** Motor yükü, 0..1: gaza basılıyken yüksek. */
  load: number;
  /** Seçili vites, 1'den başlar; geri vites -1. */
  gear: number;
  shifting: boolean;
  /** Devir kesicide. */
  limiter: boolean;
  /** Lastik kayması, 0..1. */
  skid: number;
  /** Yol uğultusu, 0..1: tekerlek yerdeyken hızla artar. */
  roll: number;
  /** Rüzgâr, 0..1. */
  wind: number;
  /** Bu adımda olan çarpmanın şiddeti, 0..1. Çarpma yoksa 0. */
  impact: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export class SoundModel {
  private rpm: number = SOUND.idleRpm;
  private load = 0;
  private gear = 0;
  private shiftTimer = 0;
  private sinceShift = 1;
  private last: { x: number; y: number; z: number } | null = null;

  /** Araç başka yere konduğunda çağrılır: hız sıçraması çarpma sayılmaz. */
  reset(): void {
    this.last = null;
  }

  update(dt: number, input: SoundInput): SoundState {
    const engine = input.engine ? this.fromPhysics(dt, input.engine) : this.estimate(dt, input);

    const total = Math.hypot(input.velocity.x, input.velocity.y, input.velocity.z);
    let skid = 0;
    if (input.grounded && total > 3) {
      if (input.slip !== undefined) {
        skid = clamp01(input.slip);
      } else {
        skid = clamp01((Math.abs(input.lateralSpeed) - SOUND.skidStart) / (SOUND.skidFull - SOUND.skidStart));
        if (input.handbrake && total > 6) skid = Math.max(skid, 0.55);
      }
    }

    let impact = 0;
    if (this.last) {
      const change = Math.hypot(
        input.velocity.x - this.last.x,
        input.velocity.y - this.last.y,
        input.velocity.z - this.last.z,
      );
      impact = clamp01((change - SOUND.impactStart) / (SOUND.impactFull - SOUND.impactStart));
    }
    this.last = { x: input.velocity.x, y: input.velocity.y, z: input.velocity.z };

    const windRatio = clamp01(total / SOUND.windFull);
    return {
      ...engine,
      skid,
      roll: input.grounded ? Math.pow(clamp01(total / SOUND.rollFull), 0.8) : 0,
      wind: windRatio * windRatio,
      impact,
    };
  }

  /** Fizik motoru veriyorsa değerler olduğu gibi alınır; yalnızca yük yumuşatılır. */
  private fromPhysics(dt: number, engine: EngineInput) {
    this.rpm = engine.rpm;
    this.load += (clamp01(engine.throttle) - this.load) * (1 - Math.exp(-SOUND.loadRate * dt));
    return {
      rpm: engine.rpm,
      idleRpm: engine.idleRpm,
      redlineRpm: engine.redlineRpm,
      load: this.load,
      gear: engine.gear,
      shifting: engine.shifting,
      limiter: engine.limiter,
    };
  }

  /** Fizik motor vermiyorsa devir ve vites hızdan tahmin edilir. */
  private estimate(dt: number, input: SoundInput) {
    const speed = Math.abs(input.forwardSpeed);
    const throttle = clamp01(input.throttle);
    const tops = SOUND.gearTops;
    const wheelRpm = (gear: number) => (speed / ((tops[gear] ?? 1) * input.topSpeed)) * SOUND.redlineRpm;

    this.sinceShift += dt;
    const free = !input.grounded;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
    } else if (!free && this.sinceShift >= SOUND.shiftGap) {
      const up = mix(SOUND.shiftUpLight, SOUND.shiftUpFull, throttle);
      const down = mix(SOUND.shiftDownLight, SOUND.shiftDownFull, throttle);
      const now = wheelRpm(this.gear);
      // Küçültme ancak alt viteste büyütme devrinin altında kalınacaksa yapılır: vites oynamaz.
      if (now > up && this.gear < tops.length - 1) {
        this.shift(this.gear + 1);
      } else if (now < down && this.gear > 0) {
        // Sert frende birden çok vites atlanır; alt viteste büyütme devrine dayanılacaksa küçültülmez.
        let gear = this.gear;
        while (gear > 0 && wheelRpm(gear) < down && wheelRpm(gear - 1) < up * 0.92) gear--;
        if (gear !== this.gear) this.shift(gear);
      }
    }
    const shifting = this.shiftTimer > 0;

    let target = wheelRpm(this.gear);
    let limiter = false;
    if (free) {
      // Havada tekerlek yükü kalkar: gaz motoru boşta döndürür.
      target = Math.max(target, mix(SOUND.idleRpm, SOUND.redlineRpm, throttle));
    } else if (this.gear === 0) {
      // Kalkışta debriyaj kayar: devir tekerlek hızının üstünde tutulur.
      target = Math.max(target, mix(SOUND.idleRpm, SOUND.launchRpm, throttle));
    }
    if (target >= SOUND.redlineRpm) {
      target = SOUND.redlineRpm;
      limiter = throttle > 0.5;
    }
    target = Math.max(SOUND.idleRpm, target);

    if (free || (this.gear === 0 && target > wheelRpm(0))) {
      const step = target > this.rpm ? SOUND.freeRise : SOUND.freeFall;
      this.rpm += Math.sign(target - this.rpm) * Math.min(Math.abs(target - this.rpm), step * dt);
    } else {
      this.rpm += (target - this.rpm) * (1 - Math.exp(-SOUND.revRate * dt));
    }
    const wanted = shifting ? 0 : throttle;
    this.load += (wanted - this.load) * (1 - Math.exp(-SOUND.loadRate * dt));

    return {
      rpm: this.rpm,
      idleRpm: SOUND.idleRpm,
      redlineRpm: SOUND.redlineRpm,
      load: this.load,
      gear: input.forwardSpeed < -0.5 ? -1 : this.gear + 1,
      shifting,
      limiter,
    };
  }

  private shift(gear: number): void {
    this.gear = gear;
    this.shiftTimer = SOUND.shiftTime;
    this.sinceShift = 0;
  }
}
