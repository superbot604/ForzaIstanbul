/** Araç yollarından yönlendirme çizgesi: etkinlik rotaları derleme sırasında bunun üstünde bulunur. */
import type { RoadFeature } from './osm.ts';
import type { Point } from './geometry.ts';

interface Edge {
  to: number;
  length: number;
  cost: number;
  road: RoadFeature;
}

export interface RoadGraph {
  points: Point[];
  edges: Edge[][];
}

/** Rota bulurken yol türünün maliyet çarpanı: ana yollar yeğlenir. */
const KIND_COST: Partial<Record<RoadFeature['kind'], number>> = {
  motorway: 1,
  primary: 1,
  secondary: 1.1,
  tertiary: 1.25,
  street: 1.9,
};

export interface RouteStep {
  point: Point;
  /** Bu noktaya gelinen yol; ilk noktada sonraki yoldur. */
  road: RoadFeature;
}

/** Aynı koordinattaki düğümleri birleştirerek çizge kurar. Servis ve yaya yolları girmez. */
export function buildRoadGraph(roads: readonly RoadFeature[]): RoadGraph {
  const ids = new Map<string, number>();
  const graph: RoadGraph = { points: [], edges: [] };
  const nodeOf = (point: Point): number => {
    const key = `${Math.round(point[0] * 100)},${Math.round(point[1] * 100)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = graph.points.length;
      ids.set(key, id);
      graph.points.push(point);
      graph.edges.push([]);
    }
    return id;
  };
  for (const road of [...roads].sort((a, b) => a.id - b.id)) {
    const factor = KIND_COST[road.kind];
    if (factor === undefined) continue;
    for (let i = 1; i < road.line.length; i++) {
      const a = nodeOf(road.line[i - 1]!);
      const b = nodeOf(road.line[i]!);
      if (a === b) continue;
      const length = Math.hypot(road.line[i]![0] - road.line[i - 1]![0], road.line[i]![1] - road.line[i - 1]![1]);
      graph.edges[a]!.push({ to: b, length, cost: length * factor, road });
      graph.edges[b]!.push({ to: a, length, cost: length * factor, road });
    }
  }
  return graph;
}

/** Verilen noktaya en yakın düğüm; çizge boşsa -1. */
export function nearestNode(graph: RoadGraph, point: Point): number {
  let best = -1;
  let bestDistance = Infinity;
  for (let i = 0; i < graph.points.length; i++) {
    if (graph.edges[i]!.length === 0) continue;
    const distance = Math.hypot(graph.points[i]![0] - point[0], graph.points[i]![1] - point[1]);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

/** İki düğüm arasındaki en ucuz yol (Dijkstra). Bağlantı yoksa `null`. */
export function shortestPath(graph: RoadGraph, from: number, to: number): RouteStep[] | null {
  const count = graph.points.length;
  const cost = new Float64Array(count).fill(Infinity);
  const previous = new Int32Array(count).fill(-1);
  const via: (RoadFeature | undefined)[] = new Array(count);
  const done = new Uint8Array(count);
  cost[from] = 0;
  // Çizge küçük (birkaç bin düğüm); ikili yığın yerine sıralı dizi yeter.
  const queue: number[] = [from];
  while (queue.length > 0) {
    let pick = 0;
    for (let i = 1; i < queue.length; i++) if (cost[queue[i]!]! < cost[queue[pick]!]!) pick = i;
    const node = queue[pick]!;
    queue[pick] = queue[queue.length - 1]!;
    queue.pop();
    if (done[node]) continue;
    done[node] = 1;
    if (node === to) break;
    for (const edge of graph.edges[node]!) {
      const next = cost[node]! + edge.cost;
      if (next < cost[edge.to]!) {
        cost[edge.to] = next;
        previous[edge.to] = node;
        via[edge.to] = edge.road;
        queue.push(edge.to);
      }
    }
  }
  if (from !== to && previous[to] === -1) return null;
  const steps: RouteStep[] = [];
  for (let node = to; node !== -1; node = previous[node]!) {
    steps.push({ point: graph.points[node]!, road: via[node]! });
    if (node === from) break;
  }
  steps.reverse();
  // İlk noktanın yolu, çıkılan yoldur.
  if (steps.length > 1) steps[0]!.road = steps[1]!.road;
  return steps.length > 1 ? steps : null;
}

/** Duraklardan sırayla geçen rota. Duraklar en yakın düğüme oturtulur. */
export function routeThrough(graph: RoadGraph, stops: readonly Point[]): RouteStep[] | null {
  const route: RouteStep[] = [];
  for (let i = 1; i < stops.length; i++) {
    const leg = shortestPath(graph, nearestNode(graph, stops[i - 1]!), nearestNode(graph, stops[i]!));
    if (!leg) return null;
    route.push(...(route.length ? leg.slice(1) : leg));
  }
  return route.length > 1 ? route : null;
}
