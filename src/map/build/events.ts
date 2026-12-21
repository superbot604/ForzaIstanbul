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
  /**
   * Hız noktasının hedef hızları (km/sa; altın, gümüş, bronz). Hız noktasında duraklar yaklaşma yolunu
   * verir: kapı son durağa konur.
   */
  targets?: [number, number, number];
  /** Hedef hızların çarpanı: virajlı ya da yokuşlu rotada 1'den küçük verilir. */
  pace?: number;
  /** Tur yarışında tur sayısı. Tur yarışının son durağı ilk durağıyla aynı olmalıdır. */
  laps?: number;
  /** Rakipli yarışta rakip sayısı. */
  rivals?: number;
}

/** Kapılar arasındaki yaklaşık uzaklık (m). */
const GATE_SPACING = 140;
/** Kapı, yolun iki yanından bu kadar taşar (m): kaldırımdan geçen araç da sayılır. */
const GATE_MARGIN = 4;
const MIN_GATE_WIDTH = 14;
/**
 * Hedef sürelerin ortalama hızları (m/s): altın, gümüş, bronz. Gerçek sürüşle ayarlandı: Sahil Yolu'nda
 * ikinci denemede ortalama 29 m/s tutuldu; altın bunun biraz üstünü ister.
 */
const TARGET_SPEEDS = [31, 25, 18] as const;
/** Kalkış payı (s): durduğu yerden hızlanma. */
const LAUNCH_TIME = 4;
/** Rakiplerin izlediği yolun örnekleme aralığı (m). */
const PATH_STEP = 4;
const DEFAULT_RIVALS = 4;
const DEFAULT_LAPS = 3;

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

/** Rakipli yarışta kalkış dizilişinin kapladığı uzunluk (m) ve bu uzunlukta izin verilen en büyük dönüş (rad). */
const GRID_LENGTH = 48;
const GRID_MAX_TURN = (12 * Math.PI) / 180;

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

    if (plan.kind === 'speed' && !plan.targets) throw new Error(`"${plan.name}" hız noktasının hedef hızları yok.`);
    const count = plan.kind === 'speed' ? 1 : Math.max(1, Math.round(total / GATE_SPACING));
    const gates: EventGate[] = [];
    for (let i = 1; i <= count; i++) {
      const { road, ...at } = pose(route, lengths, (total * i) / count, height);
      gates.push({ ...at, w: round(Math.max(MIN_GATE_WIDTH, road.width + GATE_MARGIN * 2), 1) });
    }
    const { road: _startRoad, ...start } = pose(route, lengths, 0, height);

    const raced = plan.kind === 'sprint' || plan.kind === 'circuit';
    if (plan.kind === 'circuit' && route[0]!.point !== route[route.length - 1]!.point) {
      throw new Error(`"${plan.name}" tur yarışının rotası kapanmıyor: son durak ilk durakla aynı olmalı.`);
    }
    // Rota aynı yoldan gidip geri dönüyorsa durak yanlış yere düşmüştür.
    for (let i = 2; i < route.length; i++) {
      if (route[i]!.point === route[i - 2]!.point) throw new Error(`"${plan.name}" rotası aynı yoldan geri dönüyor (x ${Math.round(route[i - 1]!.point[0])}, z ${Math.round(route[i - 1]!.point[1])}).`);
    }
    // Kalkış dizilişi rotanın ilk metrelerine kurulur: orası virajsa araçlar üst üste biner.
    if (raced) {
      const startYaw = along(route, lengths, 1).yaw;
      for (let distance = 4; distance <= GRID_LENGTH; distance += 4) {
        let turn = Math.abs(along(route, lengths, distance).yaw - startYaw);
        if (turn > Math.PI) turn = 2 * Math.PI - turn;
        if (turn > GRID_MAX_TURN) {
          throw new Error(`"${plan.name}" yarışının ilk ${GRID_LENGTH} metresi düz değil (${distance}. metrede ${Math.round((turn * 180) / Math.PI)}° dönüyor): başlangıç durağını düz bir yere al.`);
        }
      }
    }
    const path: number[] = [];
    if (raced) {
      const pieces = Math.max(1, Math.round(total / PATH_STEP));
      for (let i = 0; i <= pieces; i++) {
        const here = along(route, lengths, (total * i) / pieces);
        path.push(
          Math.round(here.point[0] / OVERVIEW_UNIT),
          Math.round(height(here.point[0], here.point[1], here.road) / OVERVIEW_UNIT),
          Math.round(here.point[1] / OVERVIEW_UNIT),
        );
      }
    }

    const line = simplify(route.map((step) => step.point), 0.5);
    return {
      id: plan.id,
      name: plan.name,
      kind: plan.kind,
      length: Math.round(total),
      targets: raced ? [1, 2, 3] : plan.targets ?? (TARGET_SPEEDS.map((speed) => Math.round(total / (speed * (plan.pace ?? 1)) + LAUNCH_TIME)) as [number, number, number]),
      // Hız noktasının yeri kapının kendisidir.
      start: plan.kind === 'speed' ? { x: gates[0]!.x, y: gates[0]!.y, z: gates[0]!.z, yaw: gates[0]!.yaw } : start,
      gates,
      route: line.flatMap((point) => [Math.round(point[0] / OVERVIEW_UNIT), Math.round(point[1] / OVERVIEW_UNIT)]),
      ...(raced ? { path, rivals: plan.rivals ?? DEFAULT_RIVALS, laps: plan.kind === 'circuit' ? plan.laps ?? DEFAULT_LAPS : 1 } : {}),
    };
  });
}
