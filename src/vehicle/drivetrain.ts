/**
 * Motor ve vites kutusu: gaz ve tekerlek hızından itiş kuvveti, devir ve vites çıkarır.
 * Three.js ve fizik motoru içe aktarmaz; sabit adımda ilerler.
 */
import type { VehicleTuning } from '../config/vehicle';

export interface DrivetrainState {
  /** Devir, 0..1 (1 devir kesici). */
  rpm: number;
  /** Seçili vites: 1'den başlar, geri viteste -1. */
  gear: number;
  /** Vites değişirken `true`: itiş kısa süre kesilir. */
  shifting: boolean;
  /** Bu adımda tekerleklere giden toplam kuvvet (N). Gaz bırakıldığında motor freni olarak eksidir. */
  force: number;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Tork eğrisi: orta-üst devirde tepe yapar, iki uca doğru düşer. */
export function torqueAt(rpm: number): number {
  const r = clamp01(rpm);
  return Math.max(0.5, 1 - 1.5 * (r - 0.7) * (r - 0.7));
}

export class Drivetrain {
  private gearIndex = 0;
  private rpm: number;
  private shiftTimer = 0;

  constructor(private readonly tuning: VehicleTuning) {
    this.rpm = tuning.idleRpm;
  }

  reset(): void {
    this.gearIndex = 0;
    this.rpm = this.tuning.idleRpm;
    this.shiftTimer = 0;
  }

  /**
   * @param throttle gaz, 0..1
   * @param reverse geri vites isteniyor mu (o zaman `throttle` geri itişin gücüdür)
   * @param speed ileri yöndeki hız (m/s)
   * @param spin çekiş tekerleklerinin patinajı (0 yok); devri yükseltir
   * @param coupled tekerlekler yere basıyor mu; havada motor boşta döner
   */
  update(dt: number, throttle: number, reverse: boolean, speed: number, spin: number, coupled: boolean): DrivetrainState {
    const t = this.tuning;
    const blend = 1 - Math.exp(-t.revRate * dt);

    if (reverse) {
      this.gearIndex = 0;
      this.shiftTimer = 0;
      const ratio = clamp01(-speed / t.reverseTopSpeed);
      const target = Math.max(t.idleRpm, ratio * 0.7, t.idleRpm + 0.25 * throttle);
      this.rpm += (target - this.rpm) * blend;
      return { rpm: this.rpm, gear: -1, shifting: false, force: -throttle * t.reverseForce * (1 - ratio * ratio) };
    }

    const forward = Math.max(0, speed);
    const top = (index: number) => t.topSpeed * t.gears[index]!;
    let ratio = forward / top(this.gearIndex);

    // Vites: devir kesiciye yaklaşınca büyür; alt viteste yeterince devir kalacaksa küçülür.
    // Gaza basılıyken daha erken küçülür (araç güç bandında kalır).
    const before = this.gearIndex;
    if (this.shiftTimer <= 0) {
      if (ratio > t.shiftUpRpm && this.gearIndex < t.gears.length - 1) this.gearIndex++;
      else {
        const downAt = throttle > 0.5 ? t.shiftDownRpm + 0.12 : t.shiftDownRpm;
        while (this.gearIndex > 0 && forward / top(this.gearIndex - 1) < downAt) this.gearIndex--;
      }
      if (this.gearIndex !== before) {
        this.shiftTimer = this.gearIndex > before ? t.shiftTime : t.shiftTime * 0.6;
        ratio = forward / top(this.gearIndex);
      }
    }
    const shifting = this.shiftTimer > 0;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);

    // Devir tekerlek hızından gelir. Kalkışta debriyaj kaçırır, patinajda ve havada motor yükselir.
    let target = Math.max(t.idleRpm, ratio);
    if (throttle > 0) {
      target = Math.max(target, t.idleRpm + (t.launchRpm - t.idleRpm) * throttle);
      if (!coupled) target = Math.max(target, 0.9 * throttle);
      else if (spin > 0) target = Math.min(1, target + 0.25 * Math.min(1, spin));
    }
    this.rpm += (Math.min(1, target) - this.rpm) * blend;

    let force = 0;
    if (!shifting && coupled) {
      const gearing = t.gears[0]! / t.gears[this.gearIndex]!;
      if (throttle > 0 && ratio < 1) force = throttle * t.engineForce * gearing * torqueAt(Math.max(ratio, t.launchRpm));
      else if (throttle === 0 && forward > 1) force = -t.engineBrake * clamp01(ratio) * Math.sqrt(gearing);
    }
    return { rpm: this.rpm, gear: this.gearIndex + 1, shifting, force };
  }
}
