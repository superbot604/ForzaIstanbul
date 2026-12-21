/** Kurtarma noktası başına sayı adedi: x, y, z, yönX, yönZ (yön birim uzunluktadır). */
export const RECOVERY_STRIDE = 5;

/** Suyun bu kadar yakınındaki zemine (m, deniz yüzeyinden) kurtarma noktası konmaz. */
const MIN_GROUND = 0.5;

/**
 * Bir yol orta çizgisinden (x, z çiftleri) kurtarma noktaları üretir ve `out` dizisine ekler.
 * Su seviyesindeki noktalar atlanır.
 */
export function addRecoveryPoints(out: number[], line: readonly number[], height: (x: number, z: number) => number): void {
  const count = line.length / 2;
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(count - 1, i + 1);
    const dx = line[b * 2]! - line[a * 2]!;
    const dz = line[b * 2 + 1]! - line[a * 2 + 1]!;
    const length = Math.hypot(dx, dz);
    if (length === 0) continue;
    const x = line[i * 2]!, z = line[i * 2 + 1]!;
    const y = height(x, z);
    if (y < MIN_GROUND) continue;
    out.push(x, y, z, dx / length, dz / length);
  }
}

export interface RecoveryPoint {
  x: number;
  y: number;
  z: number;
  /** Yolun bu noktadaki yönü (rad, +Z'den +X'e doğru), aracın baktığı tarafa çevrilmiş. */
  yaw: number;
  distance: number;
}

/**
 * Verilen konuma en yakın kurtarma noktasını bulur. Yol iki yöne de gider; dönen yön, aracın
 * baktığı yöne (`heading`, rad) yakın olandır.
 */
export function nearestRecoveryPoint(
  sets: Iterable<Float32Array>,
  x: number,
  z: number,
  heading: number,
): RecoveryPoint | null {
  let best: Float32Array | null = null;
  let bestIndex = 0;
  let bestDistance = Infinity;
  for (const points of sets) {
    for (let i = 0; i < points.length; i += RECOVERY_STRIDE) {
      const distance = (points[i]! - x) ** 2 + (points[i + 2]! - z) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = points;
        bestIndex = i;
      }
    }
  }
  if (!best) return null;
  let dx = best[bestIndex + 3]!;
  let dz = best[bestIndex + 4]!;
  if (dx * Math.sin(heading) + dz * Math.cos(heading) < 0) {
    dx = -dx;
    dz = -dz;
  }
  return { x: best[bestIndex]!, y: best[bestIndex + 1]!, z: best[bestIndex + 2]!, yaw: Math.atan2(dx, dz), distance: Math.sqrt(bestDistance) };
}
