/**
 * Etkinlik ve yol özeti dosyalarının biçimi. Harita derlemesi yazar (`public/map/events.json`,
 * `public/map/roads.json`), oyun okur. Three.js içe aktarmaz.
 */
import type { RoadKind } from './tileFormat.ts';

export const EVENT_FORMAT_VERSION = 1;
/** Rota ve yol özeti koordinatlarının birimi (m): desimetre tam sayıları. */
export const OVERVIEW_UNIT = 0.1;

/** Dünyadaki bir duruş: konum (m) ve yön (rad, +Z'den +X'e doğru). */
export interface EventPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Kontrol kapısı: rotayı dik kesen bir çizgi. Sonuncusu bitiş çizgisidir. */
export interface EventGate extends EventPose {
  /** Kapının genişliği (m). */
  w: number;
}

/** `trial`: zamana karşı deneme. `speed`: hız noktası, tek kapıdan en yüksek hızla geçilir. */
export type EventKind = 'trial' | 'speed';

export interface MapEvent {
  id: string;
  name: string;
  kind: EventKind;
  /** Rota uzunluğu (m); hız noktasında yaklaşma yolunun uzunluğu. */
  length: number;
  /** Altın, gümüş ve bronz hedefleri: denemede süre (s), hız noktasında hız (km/sa). */
  targets: [number, number, number];
  start: EventPose;
  gates: EventGate[];
  /** Rota çizgisi: dünya koordinatında `x, z` çiftleri, `OVERVIEW_UNIT` biriminde. */
  route: number[];
}

export interface EventFile {
  v: number;
  events: MapEvent[];
}

/** Küçük harita için bütün araç yollarının sadeleştirilmiş çizgileri. */
export interface RoadOverview {
  v: number;
  roads: { k: RoadKind; p: number[] }[];
}
