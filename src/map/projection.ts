/**
 * Coğrafi koordinat ile oyun dünyası arasındaki dönüşüm.
 * Oyun dünyası metredir: +X doğu, +Z güney, +Y yukarı. Bölge küçük olduğu için (birkaç km)
 * başlangıç noktasına göre düz bir izdüşüm yeterlidir; hata santimetre düzeyinde kalır.
 */
const EARTH_RADIUS = 6_378_137;
const DEG = Math.PI / 180;

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface Projection {
  origin: GeoPoint;
  /** Dünya koordinatı: [x, z] metre. */
  toWorld(lat: number, lon: number): [number, number];
  toGeo(x: number, z: number): GeoPoint;
}

export function createProjection(origin: GeoPoint): Projection {
  const metersPerLat = EARTH_RADIUS * DEG;
  const metersPerLon = EARTH_RADIUS * DEG * Math.cos(origin.lat * DEG);
  return {
    origin,
    toWorld: (lat, lon) => [(lon - origin.lon) * metersPerLon, -(lat - origin.lat) * metersPerLat],
    toGeo: (x, z) => ({ lat: origin.lat - z / metersPerLat, lon: origin.lon + x / metersPerLon }),
  };
}
