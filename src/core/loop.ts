/**
 * Sabit adımlı oyun döngüsü.
 *
 * Fizik ve oyun kuralları her zaman aynı `step` süresiyle ilerler; çizim ise iki adım
 * arasındaki `alpha` oranıyla yumuşatılır. Böylece kare hızı düşse de davranış değişmez.
 */
/** Oyun mantığının sabit adımı (s). */
export const FIXED_STEP = 1 / 60;

export interface LoopHandlers {
  /** Sabit adım. `dt` saniye cinsinden ve her çağrıda aynıdır. */
  update(dt: number): void;
  /** Çizim. `alpha`, son adımdan bir sonrakine 0..1 arası ilerleme oranıdır. */
  render(alpha: number, frameDt: number): void;
}

export interface LoopOptions {
  /** Sabit adım süresi (saniye). Varsayılan 1/60. */
  step?: number;
  /** Tek karede en fazla kaç adım atılır. Sekme arka plandan dönünce "ölüm sarmalını" önler. */
  maxSteps?: number;
}

export class FixedStepLoop {
  readonly step: number;
  readonly maxSteps: number;
  private accumulator = 0;

  constructor(private readonly handlers: LoopHandlers, options: LoopOptions = {}) {
    this.step = options.step ?? FIXED_STEP;
    this.maxSteps = options.maxSteps ?? 5;
    if (!(this.step > 0)) throw new RangeError('step pozitif olmalı');
  }

  /**
   * Geçen gerçek süreyi (saniye) işler: gereken sayıda sabit adım atar, sonra bir kez çizer.
   * Atılan adım sayısını döndürür.
   */
  advance(frameDt: number): number {
    const dt = Number.isFinite(frameDt) && frameDt > 0 ? frameDt : 0;
    this.accumulator += dt;

    // Biriken süre sınırı aşarsa fazlasını at: oyun yavaşlar ama kilitlenmez.
    const limit = this.step * this.maxSteps;
    if (this.accumulator > limit) this.accumulator = limit;

    let steps = 0;
    // Küçük tolerans, 1/60'ın kayan nokta toplamında bir adımın kaçmasını önler.
    while (this.accumulator >= this.step - 1e-9 && steps < this.maxSteps) {
      this.handlers.update(this.step);
      this.accumulator = Math.max(0, this.accumulator - this.step);
      steps++;
    }

    this.handlers.render(this.accumulator / this.step, dt);
    return steps;
  }
}
