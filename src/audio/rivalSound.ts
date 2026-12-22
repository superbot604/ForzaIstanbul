import { SOUND, SoundModel } from './soundModel';

/**
 * Rakip araçların sesi: her rakip için devir ve dinleyiciye göre düzey, yön, perde kayması ve boğukluk.
 * Ses üretmez; tarayıcıya dokunmaz, sabit adımda ilerler ve Node'da test edilir.
 *
 * Rakipler fizik motorunda sürülmez, bu yüzden devirleri hızlarından tahmin edilir (`SoundModel`).
 * Dinleyici oyuncunun aracıdır: takip kamerası aracın hemen arkasında durur.
 */

/** Yatay düzlemde bir aracın yeri ve hızı. `yaw` +Z'den başlar; ileri yön (sin, cos)'tur. */
export interface SoundSource {
  x: number;
  z: number;
  yaw: number;
  /** İleri yöndeki hız (m/sn). */
  speed: number;
}

export interface RivalSound {
  /** Motor devri (devir/dk) ve rölantiden kesiciye oranı (0..1). */
  rpm: number;
  revs: number;
  /** Düzey, 0..1: uzaklıkla azalır. */
  gain: number;
  /** Yön: -1 sol, +1 sağ. */
  pan: number;
  /** Perde çarpanı: yaklaşan araç tiz, uzaklaşan pes duyulur. */
  pitch: number;
  /** Tiz süzgecinin kesim frekansı (Hz): uzaktaki araç boğuk duyulur. */
  tone: number;
}

const SOUND_SPEED = 343;

export class RivalSoundModel {
  private readonly engines: SoundModel[] = [];
  private readonly lastSpeed: number[] = [];

  /** Yarış bittiğinde ya da yeniden başladığında çağrılır. */
  reset(): void {
    this.engines.length = 0;
    this.lastSpeed.length = 0;
  }

  update(dt: number, listener: SoundSource, rivals: readonly SoundSource[], topSpeed: number): RivalSound[] {
    return rivals.map((rival, i) => {
      const engine = (this.engines[i] ??= new SoundModel());
      const accel = (rival.speed - (this.lastSpeed[i] ?? rival.speed)) / dt;
      this.lastSpeed[i] = rival.speed;
      // Hızlanan ya da hızını koruyan sürücü gazdadır; yavaşlayan ve kalkışı bekleyen gazı bırakmıştır.
      const state = engine.update(dt, {
        forwardSpeed: rival.speed,
        lateralSpeed: 0,
        velocity: { x: 0, y: 0, z: rival.speed },
        throttle: accel > -0.5 && (rival.speed > 1 || accel > 0.5) ? 1 : 0,
        handbrake: false,
        grounded: true,
        topSpeed,
      });

      const dx = rival.x - listener.x;
      const dz = rival.z - listener.z;
      const distance = Math.hypot(dx, dz);
      // Aracın yerel +X ekseni soldur.
      const left = dx * Math.cos(listener.yaw) - dz * Math.sin(listener.yaw);
      // Yaklaşma hızı: iki aracın hız farkının aradaki doğru üzerindeki payı.
      const reach = Math.max(distance, 0.5);
      const closing =
        ((listener.speed * Math.sin(listener.yaw) - rival.speed * Math.sin(rival.yaw)) * dx +
          (listener.speed * Math.cos(listener.yaw) - rival.speed * Math.cos(rival.yaw)) * dz) /
        reach;
      const fade = Math.min(1, Math.max(0, (SOUND.rivalRange - distance) / (SOUND.rivalRange * 0.25)));
      const revs = (state.rpm - state.idleRpm) / (state.redlineRpm - state.idleRpm);
      return {
        rpm: state.rpm,
        revs: Math.min(1, Math.max(0, revs)),
        gain: (SOUND.rivalNear / (SOUND.rivalNear + Math.max(0, distance - 2))) * fade * (0.55 + 0.45 * state.load),
        pan: Math.max(-1, Math.min(1, -left / Math.max(distance, 4))) * 0.85,
        pitch: Math.max(0.85, Math.min(1.15, 1 + closing / SOUND_SPEED)),
        tone: 700 + 9000 / (1 + distance / 25),
      };
    });
  }
}
