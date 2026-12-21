/** Düz koordinat dizisi (x0, z0, x1, z1, ...) üzerinde, bir noktaya en yakın yeri bulur. */
function nearestOnLine(line: ArrayLike<number>, x: number, z: number): { segment: number; t: number; distance: number } {
  let segment = 0;
  let t = 0;
  let best = Infinity;
  const count = line.length / 2;
  for (let i = 0; i + 1 < count; i++) {
    const ax = line[i * 2]!, az = line[i * 2 + 1]!;
    const dx = line[i * 2 + 2]! - ax, dz = line[i * 2 + 3]! - az;
    const lengthSq = dx * dx + dz * dz;
    const u = lengthSq > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
    const distance = (ax + dx * u - x) ** 2 + (az + dz * u - z) ** 2;
    if (distance < best) {
      best = distance;
      segment = i;
      t = u;
    }
  }
  return { segment, t, distance: Math.sqrt(best) };
}

/** Noktanın çizgiye uzaklığı (m). */
export function distanceToLine(line: ArrayLike<number>, x: number, z: number): number {
  return nearestOnLine(line, x, z).distance;
}

/**
 * Köşelerinde yüksekliği bilinen bir çizginin, verilen noktaya en yakın yerindeki yüksekliği.
 * Köprü tabliyesi gibi araziden bağımsız yüzeyler için kullanılır.
 */
export function heightAlongLine(line: ArrayLike<number>, heights: ArrayLike<number>, x: number, z: number): number {
  const { segment, t } = nearestOnLine(line, x, z);
  return heights[segment]! * (1 - t) + heights[segment + 1]! * t;
}
