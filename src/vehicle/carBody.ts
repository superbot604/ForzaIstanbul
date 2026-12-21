import type { VehicleTuning } from '../config/vehicle';

/**
 * Araç gövdesinin geometrisi. Bu proje için sıfırdan tasarlanmış özgün bir kupedir; hiçbir gerçek
 * araçtan ya da başka bir oyundan alınmamıştır. Gövde, boyuna dizilmiş kesitlerin birleştirilmesiyle
 * kurulur. Three.js içe aktarmaz; ham üçgen verisi döndürür.
 *
 * Araç yerel ekseni: +Z ileri, +Y yukarı. Kesitler sağ-sol simetriktir.
 */
export interface ShellData {
  positions: number[];
  indices: number[];
}

export interface CarBodyData {
  /** Boyalı gövde: alt kabuk, çamurluklar, kaput ve bagaj. */
  body: ShellData;
  /** Camlar: ön cam, yan camlar, arka cam. */
  glass: ShellData;
  /** Boyalı tavan. */
  roof: ShellData;
  /** Tekerlek merkezinin gövdeye göre durduğu yaklaşık yükseklik (m). */
  wheelCenterY: number;
}

type Point = readonly [number, number];

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Sıralı (z, değer) düğümleri arasında yumuşak geçişli okuma. */
function curve(knots: readonly Point[], z: number): number {
  if (z <= knots[0]![0]) return knots[0]![1];
  for (let i = 1; i < knots.length; i++) {
    const [z1, v1] = knots[i]!;
    if (z <= z1) {
      const [z0, v0] = knots[i - 1]!;
      return mix(v0, v1, smooth((z - z0) / (z1 - z0)));
    }
  }
  return knots[knots.length - 1]![1];
}

/**
 * Kesitleri birleştirerek kabuk kurar. Her kesit, aynı sayıda parçadan oluşur; her parça bir nokta
 * dizisidir (x, y). Parçalar uç noktalarını paylaşır ama köşelerini paylaşmaz, böylece parça
 * sınırları keskin kenar olarak kalır. `capEnds` uçları yelpaze üçgenlerle kapatır.
 */
function loft(stations: readonly { z: number; parts: readonly (readonly Point[])[] }[], capEnds: boolean): ShellData {
  const positions: number[] = [];
  const indices: number[] = [];
  const partCount = stations[0]!.parts.length;
  for (let part = 0; part < partCount; part++) {
    const size = stations[0]!.parts[part]!.length;
    const base = positions.length / 3;
    for (const station of stations) {
      for (const [x, y] of station.parts[part]!) positions.push(x, y, station.z);
    }
    for (let s = 0; s + 1 < stations.length; s++) {
      for (let i = 0; i + 1 < size; i++) {
        const a = base + s * size + i;
        const b = a + 1;
        const c = a + size;
        const d = c + 1;
        // Kesit halkası +X tarafından yukarı doğru döner, kesitler +Z yönünde sıralıdır:
        // bu sarım yüzleri dışa baktırır.
        indices.push(a, b, c, b, d, c);
      }
    }
  }
  if (capEnds) {
    for (const [station, front] of [[stations[0]!, false], [stations[stations.length - 1]!, true]] as const) {
      const ring = station.parts.flat();
      const base = positions.length / 3;
      let cy = 0;
      for (const [, y] of ring) cy += y / ring.length;
      positions.push(0, cy, station.z);
      for (const [x, y] of ring) positions.push(x, y, station.z);
      for (let i = 0; i < ring.length; i++) {
        const a = base + 1 + i;
        const b = base + 1 + ((i + 1) % ring.length);
        if (front) indices.push(base, a, b);
        else indices.push(base, b, a);
      }
    }
  }
  return { positions, indices };
}

/** Yarım kesiti (+X tarafı, alttan üste) tam halkaya çevirir: sağ yarı, sonra aynalanmış sol yarı. */
function mirrored(half: readonly (readonly Point[])[]): Point[][] {
  const left = [...half].reverse().map((part) => [...part].reverse().map(([x, y]) => [-x, y] as const));
  return [...half.map((part) => [...part]), ...left];
}

export function buildCarBody(tuning: VehicleTuning): CarBodyData {
  const halfLength = tuning.chassisHalfExtents.z;
  const halfWidth = tuning.chassisHalfExtents.x;
  const wheelCenterY = tuning.suspensionMountY - tuning.suspensionRestLength + 0.04;
  const archRadius = tuning.wheelRadius + 0.075;
  const wellHalfWidth = tuning.halfTrack - tuning.wheelWidth / 2 - 0.05;
  const axles = [tuning.axleRearZ, tuning.axleFrontZ];

  // Gövdenin boyuna çizgileri (z, değer): genişlik, alt kenar, omuz hattı.
  const width = (z: number) =>
    halfWidth * curve([[-halfLength, 0.86], [-halfLength + 0.5, 0.97], [-0.6, 1], [0.9, 1], [halfLength - 0.55, 0.95], [halfLength, 0.74]], z);
  const bottom = (z: number) => curve([[-halfLength, -0.3], [-halfLength + 0.45, -0.44], [halfLength - 0.5, -0.46], [halfLength, -0.4]], z);
  const belt = (z: number) =>
    curve([[-halfLength, 0.25], [-halfLength + 0.25, 0.29], [-1.3, 0.25], [0.2, 0.23], [0.95, 0.21], [halfLength - 0.5, 0.14], [halfLength, -0.04]], z);
  const crown = (z: number) => curve([[-halfLength, 0.01], [-1.5, 0.03], [0.9, 0.05], [halfLength, 0.02]], z);

  // Kesit konumları: düzenli aralıklar ve tekerlek yuvalarının yuvarlak görünmesi için sık kesitler.
  const zs = new Set<number>();
  for (let i = 0; i <= 26; i++) zs.add(Math.round((-halfLength + (i / 26) * halfLength * 2) * 1000) / 1000);
  for (const axle of axles) {
    for (let k = 0; k <= 10; k++) zs.add(Math.round((axle - archRadius * Math.cos((k / 10) * Math.PI)) * 1000) / 1000);
    zs.add(Math.round((axle - archRadius - 0.02) * 1000) / 1000);
    zs.add(Math.round((axle + archRadius + 0.02) * 1000) / 1000);
  }
  const stationZ = [...zs].filter((z) => z >= -halfLength && z <= halfLength).sort((a, b) => a - b);

  const bodyStations = stationZ.map((z) => {
    const w = width(z);
    const low = bottom(z);
    const shoulder = belt(z);
    // Tekerlek yuvası: aksın çevresinde gövdenin alt kısmı içeri çekilir, üstü yarım daire olur.
    let inner = w * 0.97;
    let arch = low + 0.07;
    for (const axle of axles) {
      const offset = Math.abs(z - axle);
      if (offset <= archRadius + 1e-6) {
        inner = Math.min(inner, wellHalfWidth);
        arch = Math.max(arch, wheelCenterY + Math.sqrt(Math.max(0, archRadius * archRadius - offset * offset)));
      }
    }
    const lip = Math.min(arch + 0.035, shoulder - 0.08);
    const side = Math.min(Math.max(lip + 0.04, shoulder - 0.2), shoulder - 0.05);
    const half: Point[][] = [
      [[0, low], [inner * 0.86, low], [inner, low + 0.05], [inner, Math.min(arch, lip - 0.01)]],
      [[inner, Math.min(arch, lip - 0.01)], [w, lip]],
      [[w, lip], [w * 1.005, side], [w * 0.985, shoulder - 0.025], [w * 0.9, shoulder], [w * 0.5, shoulder + crown(z) * 0.8], [0, shoulder + crown(z)]],
    ];
    return { z, parts: mirrored(half) };
  });

  // Kabin: ön camın tabanından arka camın tabanına. Tavan çizgisi öne ve arkaya doğru omuza iner.
  const cabinFront = 1.0;
  const cabinRear = -1.62;
  const roofFront = 0.22;
  const roofRear = -0.62;
  const roofHeight = (z: number) =>
    curve([[cabinRear, 0], [roofRear, 0.375], [-0.1, 0.4], [roofFront, 0.385], [cabinFront, 0]], z);
  const cabinZ = stationZ.filter((z) => z > cabinRear && z < cabinFront);
  const cabinStations = [cabinRear, ...cabinZ, roofRear, roofFront, cabinFront]
    .filter((z, i, all) => all.indexOf(z) === i)
    .sort((a, b) => a - b)
    .map((z) => {
      const base = belt(z) - 0.015;
      const top = base + roofHeight(z) + 0.015;
      const wide = width(z) * 0.88;
      const narrow = wide * mix(1, 0.74, clamp01(roofHeight(z) / 0.38));
      return { z, base, top, wide, narrow };
    });
  const sideStations = cabinStations.map(({ z, base, top, wide, narrow }) => ({
    z,
    parts: [
      [[wide, base], [narrow, top - 0.03]] as Point[],
      [[-narrow, top - 0.03], [-wide, base]] as Point[],
    ],
  }));
  const topPart = ({ z, top, narrow }: (typeof cabinStations)[number]) => ({
    z,
    parts: [[[narrow, top - 0.03], [narrow * 0.62, top], [0, top + 0.012], [-narrow * 0.62, top], [-narrow, top - 0.03]] as Point[]],
  });
  const glassSides = loft(sideStations, false);
  const windshield = loft(cabinStations.filter(({ z }) => z >= roofFront).map(topPart), false);
  const rearWindow = loft(cabinStations.filter(({ z }) => z <= roofRear).map(topPart), false);
  const roof = loft(cabinStations.filter(({ z }) => z >= roofRear && z <= roofFront).map(topPart), false);

  const glass: ShellData = { positions: [], indices: [] };
  for (const piece of [glassSides, windshield, rearWindow]) {
    const offset = glass.positions.length / 3;
    glass.positions.push(...piece.positions);
    for (const index of piece.indices) glass.indices.push(index + offset);
  }

  return { body: loft(bodyStations, true), glass, roof, wheelCenterY };
}
