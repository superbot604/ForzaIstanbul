import type { Point, Rect } from './geometry.ts';
import { clipPolyline } from './geometry.ts';

/**
 * Kıyı çizgilerinden deniz çokgenleri üretir.
 *
 * OpenStreetMap'te kıyı çizgisi kapalı bir alan değildir: gidiş yönüne göre kara solda, deniz
 * sağdadır. Burada çizgiler bölge dikdörtgenine kırpılır ve her parça, deniz içeride kalacak
 * biçimde dikdörtgenin kenarı boyunca kapatılır.
 *
 * Koordinatlar oyun dünyasındadır (+X doğu, +Z güney).
 */
export function seaPolygons(coastlines: readonly (readonly Point[])[], rect: Rect): Point[][] {
  const pieces = coastlines.flatMap((line) => clipPolyline(line, rect)).filter((piece) => {
    // Yalnızca kenardan girip kenardan çıkan parçalar kapatılabilir.
    return onBorder(piece[0]!, rect) && onBorder(piece[piece.length - 1]!, rect);
  });
  if (pieces.length === 0) return [];

  const width = rect.maxX - rect.minX;
  const height = rect.maxZ - rect.minZ;
  const perimeter = 2 * (width + height);

  /** Kenar üzerindeki noktanın, kuzeybatı köşeden saat yönünde (kuzey üstte bakınca) uzaklığı. */
  const along = (p: Point): number => {
    if (near(p[1], rect.minZ)) return p[0] - rect.minX;
    if (near(p[0], rect.maxX)) return width + (p[1] - rect.minZ);
    if (near(p[1], rect.maxZ)) return width + height + (rect.maxX - p[0]);
    return 2 * width + height + (rect.maxZ - p[1]);
  };
  const corners: { t: number; point: Point }[] = [
    { t: 0, point: [rect.minX, rect.minZ] },
    { t: width, point: [rect.maxX, rect.minZ] },
    { t: width + height, point: [rect.maxX, rect.maxZ] },
    { t: 2 * width + height, point: [rect.minX, rect.maxZ] },
  ];

  const entries = pieces.map((piece, index) => ({ index, t: along(piece[0]!) }));
  const used = new Set<number>();
  const rings: Point[][] = [];

  for (let start = 0; start < pieces.length; start++) {
    if (used.has(start)) continue;
    const ring: Point[] = [];
    let current = start;
    // Her adımda bir parça izlenir, sonra kenar boyunca saat yönünde bir sonraki girişe gidilir.
    for (let guard = 0; guard <= pieces.length; guard++) {
      used.add(current);
      const piece = pieces[current]!;
      ring.push(...piece);
      const exit = along(piece[piece.length - 1]!);
      const forward = (t: number) => (t - exit + perimeter) % perimeter;
      const next = entries.reduce((best, entry) => (forward(entry.t) < forward(best.t) ? entry : best));
      const reach = forward(next.t);
      for (const corner of [...corners].sort((a, b) => forward(a.t) - forward(b.t))) {
        if (forward(corner.t) > 1e-9 && forward(corner.t) < reach) ring.push(corner.point);
      }
      if (next.index === start) break;
      if (used.has(next.index)) break; // bozuk veri: halkayı olduğu gibi kapat
      current = next.index;
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

function onBorder(p: Point, rect: Rect): boolean {
  return near(p[0], rect.minX) || near(p[0], rect.maxX) || near(p[1], rect.minZ) || near(p[1], rect.maxZ);
}
