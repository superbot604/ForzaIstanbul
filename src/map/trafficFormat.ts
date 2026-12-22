/**
 * Trafik ağı dosyasının biçimi. Harita derlemesi yazar (`public/map/traffic.json`), oyun okur.
 * Ağ, kavşaktan kavşağa uzanan bağlardan oluşur; sivil araçlar bu bağların üstünde gider.
 * Three.js içe aktarmaz.
 */
import type { RoadKind } from './tileFormat.ts';

export const TRAFFIC_FORMAT_VERSION = 1;
/** Bağ koordinatlarının birimi (m): desimetre tam sayıları. */
export const TRAFFIC_UNIT = 0.1;

/** İki düğüm arasındaki yol parçası. */
export interface TrafficLink {
  /** Başlangıç ve bitiş düğümü. */
  a: number;
  b: number;
  k: RoadKind;
  /** Yolun genişliği (m). */
  w: number;
  /** Tek yönlüyse 1: yalnızca `a`dan `b`ye gidilir. */
  o?: 1;
  /** Orta çizgi: `x, y, z` üçlüleri, `TRAFFIC_UNIT` biriminde. Yükseklik yol yüzeyidir (köprüde tabliye). */
  p: number[];
}

export interface TrafficFile {
  v: number;
  /** Düğüm sayısı; düğümler 0'dan başlayarak numaralanır. */
  nodes: number;
  links: TrafficLink[];
}
