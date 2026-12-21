import type * as THREE from 'three/webgpu';
import type { Quality } from '../config/quality';
import type { DayClock, DayState } from './dayCycle';
import type { Pose } from '../vehicle/vehicle';

/** Oyunun içinde sürülen dünya: test pisti ya da şehir. */
export interface GameWorld {
  scene: THREE.Scene;
  /** Aracın başlangıç duruşu. */
  spawn: Pose;
  /** Çizim hattına bağlı kaynakları (ortam ışığı) hazırlar; çizim başlamadan bir kez çağrılır. */
  attach(renderer: THREE.WebGPURenderer): void;
  /** Kalite ayarı değişince çağrılır; ayara bağlı malzemesi olmayan dünyada yoktur. */
  setQuality?(quality: Quality): void;
  /** Her sabit adımdan sonra çağrılır. */
  afterStep(): void;
  /**
   * Her çizimden önce çağrılır.
   * @param alpha iki fizik adımı arasındaki oran
   * @param focus aracın çizimdeki konumu
   * @param velocity aracın hızı (m/s)
   */
  beforeRender(alpha: number, focus: THREE.Vector3, velocity: { x: number; z: number }): void;
  /**
   * Aracın geri konacağı duruş: verilen konuma en yakın yol, aracın baktığı yöne (`heading`, rad)
   * dönük. Yakında yol yoksa `null`.
   */
  recoveryPose(x: number, z: number, heading: number): Pose | null;
  /** Günün saati ve o saatin ışık durumu. */
  day: { clock: DayClock; state(): DayState };
  /** Harita dosyalarının adresi; etkinlikler ve yol özeti buradan okunur. Haritasız dünyada yoktur. */
  mapUrl?: URL;
  /** Göstergeye eklenecek satır; yoksa boş. */
  status(): string;
  /** Yüklü karo sayısı; karo kullanmayan dünyada 0. */
  tileCount(): number;
}
