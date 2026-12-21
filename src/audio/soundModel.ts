/**
 * Araç seslerinin sayıları: fizik durumundan devir, yük, lastik kayması, rüzgâr ve çarpma şiddeti.
 * Ses üretmez ve tarayıcıya dokunmaz; sabit adımda ilerler ve Node'da test edilir.
 */

/** Ses modelinin ayarları. Ses sayıları yalnızca burada durur. */
export const SOUND = {
  /** Her vitesin bittiği hız, azami hıza oran olarak. */
  gearTops: [0.16, 0.3, 0.46, 0.63, 0.81, 1.02],
  /** Rölanti devri (0..1). */
  idle: 0.14,
  /** Vites değiştirme devri (0..1): üstünde vites büyür, altında küçülür. */
  shiftUp: 0.92,
  shiftDown: 0.45,
  /** Devrin hedefe yaklaşma hızı (1/sn). */
  revRate: 9,
  /** Dururken gaza basınca çıkılan devir. */
  freeRev: 0.62,
  /** Kayma sesinin başladığı ve doyduğu yanal hız (m/sn). */
  skidStart: 2.2,
  skidFull: 9,
  /** Rüzgâr sesinin doyduğu hız (m/sn). */
  windFull: 60,
  /** Çarpma sayılan en küçük hız değişimi ve sesin doyduğu değişim (m/sn, bir adımda). */
  impactStart: 1.6,
  impactFull: 10,
} as const;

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
}

export interface SoundState {
  /** Motor devri, 0..1. */
  rpm: number;
  /** Motor yükü, 0..1: gaza basılıyken yüksek. */
  load: number;
  /** Seçili vites, 1'den başlar. */
  gear: number;
  /** Lastik kayması, 0..1. */
  skid: number;
  /** Rüzgâr, 0..1. */
  wind: number;
  /** Bu adımda olan çarpmanın şiddeti, 0..1. Çarpma yoksa 0. */
  impact: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

export class SoundModel {
  private rpm: number = SOUND.idle;
  private load = 0;
  private gear = 0;
  private last: { x: number; y: number; z: number } | null = null;

  /** Araç başka yere konduğunda çağrılır: hız sıçraması çarpma sayılmaz. */
  reset(): void {
    this.last = null;
  }

  update(dt: number, input: SoundInput): SoundState {
    const speed = Math.abs(input.forwardSpeed);
    const tops = SOUND.gearTops;

    // Vites: devir eşiği aşılınca büyür, düşünce küçülür. Arada kalan bant vitesin oynamasını önler.
    const ratioIn = (gear: number) => speed / ((tops[gear] ?? 1) * input.topSpeed);
    let ratio = ratioIn(this.gear);
    while (ratio > SOUND.shiftUp && this.gear < tops.length - 1) ratio = ratioIn(++this.gear);
    while (ratio < SOUND.shiftDown && this.gear > 0) ratio = ratioIn(--this.gear);

    let target = Math.max(SOUND.idle, Math.min(1, ratio));
    // Dururken ya da havadayken gaz motoru boşta döndürür.
    if (input.throttle > 0 && (speed < 1.5 || !input.grounded)) {
      target = Math.max(target, SOUND.idle + (SOUND.freeRev - SOUND.idle) * input.throttle);
    }
    const blend = 1 - Math.exp(-SOUND.revRate * dt);
    this.rpm += (target - this.rpm) * blend;
    this.load += (clamp01(input.throttle) - this.load) * blend;

    const total = Math.hypot(input.velocity.x, input.velocity.y, input.velocity.z);
    let skid = 0;
    if (input.grounded && total > 3) {
      skid = clamp01((Math.abs(input.lateralSpeed) - SOUND.skidStart) / (SOUND.skidFull - SOUND.skidStart));
      if (input.handbrake && total > 6) skid = Math.max(skid, 0.55);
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
      rpm: this.rpm,
      load: this.load,
      gear: this.gear + 1,
      skid,
      wind: windRatio * windRatio,
      impact,
    };
  }
}
