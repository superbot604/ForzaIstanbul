/** Etkinlik planlarını (adı ve durakları) yol ağında rotaya, kapılara ve hedef sürelere çevirir. */
import { OVERVIEW_UNIT, type EventGate, type EventPose, type MapEvent } from '../eventFormat.ts';
import type { RoadFeature } from './osm.ts';
import { simplify, type Point } from './geometry.ts';
import { buildRoadGraph, routeThrough, type RouteStep } from './roadGraph.ts';

export interface EventPlan {
  id: string;
  name: string;
  kind: MapEvent['kind'];
  /** Rotanın geçtiği duraklar (dünya koordinatı, m); en yakın yol düğümüne oturtulur. */
  stops: Point[];
}

/** Kapılar arasındaki yaklaşık uzaklık (m). */
const GATE_SPACING = 140;
/** Kapı, yolun iki yanından bu kadar taşar (m): kaldırımdan geçen araç da sayılır. */
const GATE_MARGIN = 4;
const MIN_GATE_WIDTH = 14;
/** Hedef sürelerin ortalama hızları (m/s): altın, gümüş, bronz. */
const TARGET_SPEEDS = [19, 15, 11] as const;
/** Kalkış payı (s): durduğu yerden hızlanma. */
const LAUNCH_TIME = 4;

export type RoadHeight = (x: number, z: number, road: RoadFeature) => number;

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** Rota üzerinde, baştan `distance` metre ilerideki nokta, yönü ve yolu. */
function along(route: readonly RouteStep[], lengths: readonly number[], distance: number): { point: Point; yaw: number; road: RoadFeature } {
  let i = 1;
  while (i < route.length - 1 && lengths[i]! < distance) i++;
  const a = route[i - 1]!.point;
  const b = route[i]!.point;
  const span = lengths[i]! - lengths[i - 1]!;
  const t = span > 0 ? Math.min(1, Math.max(0, (distance - lengths[i - 1]!) / span)) : 0;
  return {
    point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    yaw: Math.atan2(b[0] - a[0], b[1] - a[1]),
    road: route[i]!.road,
  };
}

function pose(route: readonly RouteStep[], lengths: readonly number[], distance: number, height: RoadHeight): EventPose & { road: RoadFeature } {
  const here = along(route, lengths, distance);
  // Yön, kapının iki yanındaki noktalardan alınır: viraj içindeki kısa parçalar kapıyı döndürmesin.
  const total = lengths[lengths.length - 1]!;
  const back = along(route, lengths, Math.max(0, distance - 6)).point;
  const ahead = along(route, lengths, Math.min(total, distance + 6)).point;
  const yaw = Math.hypot(ahead[0] - back[0], ahead[1] - back[1]) > 1 ? Math.atan2(ahead[0] - back[0], ahead[1] - back[1]) : here.yaw;
  return {
    x: round(here.point[0], 2),
    y: round(height(here.point[0], here.point[1], here.road), 2),
    z: round(here.point[1], 2),
    yaw: round(yaw, 3),
    road: here.road,
  };
}

/** Planları etkinliğe çevirir. Rotası bulunamayan plan hata verir: sessizce eksik harita çıkmasın. */
export function buildEvents(plans: readonly EventPlan[], roads: readonly RoadFeature[], height: RoadHeight): MapEvent[] {
  if (plans.length === 0) return [];
  const graph = buildRoadGraph(roads);
  return plans.map((plan) => {
    const route = routeThrough(graph, plan.stops);
    if (!route) throw new Error(`"${plan.name}" etkinliği için rota bulunamadı.`);
    const lengths = [0];
    for (let i = 1; i < route.length; i++) {
      lengths.push(lengths[i - 1]! + Math.hypot(route[i]!.point[0] - route[i - 1]!.point[0], route[i]!.point[1] - route[i - 1]!.point[1]));
    }
    const total = lengths[lengths.length - 1]!;

    const count = Math.max(1, Math.round(total / GATE_SPACING));
    const gates: EventGate[] = [];
    for (let i = 1; i <= count; i++) {
      const { road, ...at } = pose(route, lengths, (total * i) / count, height);
      gates.push({ ...at, w: round(Math.max(MIN_GATE_WIDTH, road.width + GATE_MARGIN * 2), 1) });
    }
    const { road: _startRoad, ...start } = pose(route, lengths, 0, height);

    const line = simplify(route.map((step) => step.point), 0.5);
    return {
      id: plan.id,
      name: plan.name,
      kind: plan.kind,
      length: Math.round(total),
      targets: TARGET_SPEEDS.map((speed) => Math.round(total / speed + LAUNCH_TIME)) as [number, number, number],
      start,
      gates,
      route: line.flatMap((point) => [Math.round(point[0] / OVERVIEW_UNIT), Math.round(point[1] / OVERVIEW_UNIT)]),
    };
  });
}
