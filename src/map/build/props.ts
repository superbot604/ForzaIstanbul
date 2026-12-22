/**
 * Sokak donanımı: trafik ışıkları, otobüs durakları ve yaya geçidi levhaları. Işıkların ve durakların
 * yeri OpenStreetMap noktalarından gelir, levhalar yaya geçitlerinden türetilir. Hepsi yolun kenarına,
 * kaldırıma oturtulur; oyun yalnızca çizer.
 */
import { pointInRing } from './clearance.ts';
import type { Crossing } from './crossings.ts';
import type { BuildingFeature, RoadFeature, SpotFeature } from './osm.ts';

/** Donanım türleri; karoda sayı olarak yazılır. */
export const PROP_KINDS = ['signal', 'busStop', 'crossingSign'] as const;
export type PropKind = (typeof PROP_KINDS)[number];

export interface Prop {
  kind: PropKind;
  x: number;
  z: number;
  /** Ön yüzün baktığı yön (rad, +Z'den +X'e doğru). */
  yaw: number;
}

export const PROPS = {
  /** Trafik ışığı konan en dar yol (m) ve ışık noktasının yola en büyük uzaklığı (m). */
  signalMinWidth: 5.5,
  signalSnap: 8,
  /** Direğin yol kenarından uzaklığı (m). */
  poleOffset: 0.9,
  /** Durağın bağlandığı yola en büyük uzaklığı ve yol kenarından uzaklığı (m). */
  stopSnap: 30,
  stopOffset: 1.5,
  /** Levhanın geçidin ortasından geriye uzaklığı (m) ve levha konan en dar yol (m). */
  signBack: 4.5,
  signMinWidth: 7,
  /** Aynı türden iki donanım birbirine bundan yakın olamaz (m). */
  spacing: 7,
} as const;

interface Nearest {
  road: RoadFeature;
  x: number;
  z: number;
  dx: number;
  dz: number;
  distance: number;
}

const drivable = (road: RoadFeature) => road.kind !== 'path' && road.kind !== 'pedestrian' && !road.tunnel && !road.bridge && road.line.length >= 2;

/** Noktaya en yakın araç yolu: yol üstündeki en yakın nokta ve oradaki yön. */
function nearestRoad(roads: readonly RoadFeature[], x: number, z: number, reach: number, accept: (road: RoadFeature) => boolean = () => true): Nearest | null {
  let best: Nearest | null = null;
  for (const road of roads) {
    if (!accept(road)) continue;
    for (let i = 1; i < road.line.length; i++) {
      const a = road.line[i - 1]!, b = road.line[i]!;
      const sx = b[0] - a[0], sz = b[1] - a[1];
      const length = Math.hypot(sx, sz);
      if (length < 1e-6) continue;
      const t = Math.min(1, Math.max(0, ((x - a[0]) * sx + (z - a[1]) * sz) / (length * length)));
      const px = a[0] + sx * t, pz = a[1] + sz * t;
      const distance = Math.hypot(px - x, pz - z);
      if (distance <= reach && (!best || distance < best.distance)) best = { road, x: px, z: pz, dx: sx / length, dz: sz / length, distance };
    }
  }
  return best;
}

/** Sokak donanımının yerlerini bulur. Binanın içine ya da başka bir yolun üstüne düşen donanım konmaz. */
export function placeProps(
  spots: readonly SpotFeature[],
  crossings: readonly Crossing[],
  roads: readonly RoadFeature[],
  buildings: readonly BuildingFeature[],
): Prop[] {
  const car = roads.filter(drivable);
  const props: Prop[] = [];
  const free = (x: number, z: number, margin: number) =>
    !car.some((road) => {
      const near = nearestRoad([road], x, z, road.width / 2 + margin);
      return near !== null;
    }) && !buildings.some((building) => pointInRing(building.ring, x, z));
  const add = (kind: PropKind, x: number, z: number, yaw: number, margin: number) => {
    if (!free(x, z, margin)) return;
    if (props.some((other) => other.kind === kind && Math.hypot(other.x - x, other.z - z) < PROPS.spacing)) return;
    props.push({ kind, x, z, yaw });
  };
  /** `(dx, dz)` yönünde giden sürücünün sağı. */
  const right = (dx: number, dz: number) => ({ x: -dz, z: dx });

  for (const spot of [...spots].sort((a, b) => a.id - b.id)) {
    if (spot.kind === 'signal') {
      const near = nearestRoad(car, spot.x, spot.z, PROPS.signalSnap, (road) => road.width >= PROPS.signalMinWidth && road.kind !== 'service');
      if (!near) continue;
      // Her iki yöne birer direk: sürücünün sağında durur, ona bakar.
      for (const sign of [1, -1]) {
        const dx = near.dx * sign, dz = near.dz * sign;
        const side = right(dx, dz);
        const reach = near.road.width / 2 + PROPS.poleOffset;
        add('signal', near.x + side.x * reach, near.z + side.z * reach, Math.atan2(-dx, -dz), 0.3);
      }
    } else {
      const near = nearestRoad(car, spot.x, spot.z, PROPS.stopSnap, (road) => road.kind !== 'service' && road.kind !== 'motorway');
      if (!near || near.distance < 0.5) continue;
      // Durak, noktanın düştüğü yanda kaldırıma oturur ve yola bakar.
      const ox = (spot.x - near.x) / near.distance, oz = (spot.z - near.z) / near.distance;
      const along = ox * near.dx + oz * near.dz;
      let nx = ox - near.dx * along, nz = oz - near.dz * along;
      const length = Math.hypot(nx, nz);
      if (length < 0.2) continue;
      nx /= length; nz /= length;
      const reach = near.road.width / 2 + PROPS.stopOffset;
      add('busStop', near.x + nx * reach, near.z + nz * reach, Math.atan2(-nx, -nz), 0.6);
    }
  }

  for (const crossing of crossings) {
    if (crossing.width < PROPS.signMinWidth) continue;
    // Kavşağa yaklaşan sürücü geçide `yaw` yönünde gelir; levha geçitten önce, sağındadır.
    const dx = Math.sin(crossing.yaw), dz = Math.cos(crossing.yaw);
    const side = right(dx, dz);
    const reach = crossing.width / 2 + PROPS.poleOffset;
    add('crossingSign', crossing.x - dx * PROPS.signBack + side.x * reach, crossing.z - dz * PROPS.signBack + side.z * reach, Math.atan2(-dx, -dz), 0.3);
  }
  return props;
}
