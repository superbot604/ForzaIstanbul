/**
 * Arka plan: bölgenin çevresindeki uzak arazi, şehir silueti ve köprü. Tek dosyadır (`backdrop.json`),
 * oyun açılırken bir kez yüklenir ve hiç atılmaz. Araç buraya gidemez; yalnızca ufku doldurur.
 */
export const BACKDROP_FORMAT_VERSION = 1;
/** Bir kutunun dosyadaki sayı adedi: x, z, y, en, boy, yön, yükseklik. */
export const BOX_STRIDE = 7;
/** Kutu yönü bu adımla (derece) saklanır. */
export const BOX_YAW_STEP = 2;
export const EXIT_STRIDE = 5;

export interface BackdropFile {
  v: number;
  /** Kaba yükseklik ızgarası: düğüm (i, j) dünya konumu `originX + i·cell`, `originZ + j·cell` (m). */
  originX: number;
  originZ: number;
  cell: number;
  cols: number;
  rows: number;
  /** Düğüm yükseklikleri, satır satır, desimetre ve fark kodlamalı. Deniz 0 ya da altıdır. */
  h: number[];
  /** Düğümlerde yapılaşma yoğunluğu (0..9), [değer, adet] çiftleriyle. */
  u: number[];
  /**
   * Bina kutuları, kutu başına `BOX_STRIDE` tam sayı: merkez x, z ve taban yüksekliği y (m),
   * en ve boy (m), yön (`BOX_YAW_STEP` derecelik adım, +Z'den +X'e) ve yükseklik (m).
   * Önce bölge içindeki binalar (karo karo), sonra bölge dışındakiler gelir.
   */
  boxes: number[];
  /** Bölge içindeki kutular: karo anahtarı → [ilk kutu, adet]. O karo yüklüyken bu kutular gizlenir. */
  tiles: Record<string, [number, number]>;
  /** Asma köprünün ekseni: x0, z0, x1, z1, ... (m). Yoksa boş. */
  bridge: number[];
  /**
   * Araç yollarının bölge sınırını kestiği yerler, çıkış başına `EXIT_STRIDE` tam sayı: x, z ve yol
   * yüzeyinin yüksekliği (dm), dışarı bakan yön (santiradyan, +Z'den +X'e) ve yol genişliği (dm).
   * Buralara yol kapama bariyeri konur.
   */
  exits: number[];
  /** Aracın gidebildiği bölgenin sınırı (m). */
  region: { minX: number; minZ: number; maxX: number; maxZ: number };
}

export function decodeBackdropHeights(encoded: readonly number[]): Float32Array {
  const out = new Float32Array(encoded.length);
  let value = 0;
  for (let i = 0; i < encoded.length; i++) {
    value += encoded[i]!;
    out[i] = value / 10;
  }
  return out;
}

export function decodeRuns(encoded: readonly number[], length: number): Uint8Array {
  const out = new Uint8Array(length);
  let at = 0;
  for (let i = 0; i + 1 < encoded.length; i += 2) {
    for (let k = 0; k < encoded[i + 1]! && at < length; k++) out[at++] = encoded[i]!;
  }
  return out;
}
