import { tileIndex, tileKey } from '../map/tileFormat.ts';

export interface TileRef {
  key: string;
  x: number;
  z: number;
}

/**
 * Verilen dünya konumunun çevresinde, `radius` karo uzaklığa kadar olan ve verisi bulunan karolar.
 * Yakından uzağa sıralıdır; hareket yönündeki karolar öne alınır, çünkü oraya önce varılır.
 */
export function wantedTiles(
  x: number,
  z: number,
  radius: number,
  available: ReadonlySet<string>,
  heading: { x: number; z: number } = { x: 0, z: 0 },
): TileRef[] {
  const centerX = tileIndex(x);
  const centerZ = tileIndex(z);
  const speed = Math.hypot(heading.x, heading.z);
  const result: (TileRef & { score: number })[] = [];
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const key = tileKey(centerX + dx, centerZ + dz);
      if (!available.has(key)) continue;
      const distance = Math.hypot(dx, dz);
      // Hareket yönüne bakan karolar en çok bir karo boyu kadar öne alınır.
      const ahead = speed > 1 && distance > 0 ? (dx * heading.x + dz * heading.z) / (distance * speed) : 0;
      result.push({ key, x: centerX + dx, z: centerZ + dz, score: distance - ahead });
    }
  }
  return result.sort((a, b) => a.score - b.score || a.key.localeCompare(b.key)).map(({ key, x: tx, z: tz }) => ({ key, x: tx, z: tz }));
}

/** Yüklü karolardan, merkeze `radius` karodan uzak kalanlar: bellekten atılacaklar. */
export function staleTiles<T extends TileRef>(x: number, z: number, radius: number, loaded: Iterable<T>): T[] {
  const centerX = tileIndex(x);
  const centerZ = tileIndex(z);
  const stale: T[] = [];
  for (const tile of loaded) {
    if (Math.max(Math.abs(tile.x - centerX), Math.abs(tile.z - centerZ)) > radius) stale.push(tile);
  }
  return stale;
}
