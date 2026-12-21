import type { Point } from './geometry.ts';
import type { RoadFeature } from './osm.ts';
import type { HeightGrid } from './terrain.ts';

/** Bir köprünün tabliyesi: orta çizgisinin her köşesindeki yükseklik (m). */
export interface BridgeDeck {
  road: RoadFeature;
  heights: number[];
  /** Ucun zemindeki bir yola bağlanıp bağlanmadığı: [baş, son]. */
  anchored: [boolean, boolean];
}

const nodeKey = ([x, z]: Point) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

function lengths(line: readonly Point[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  return out;
}

/**
 * Köprülerin tabliye yüksekliklerini hesaplar. Zemindeki bir yola bağlanan uç, oradaki zemin
 * yüksekliğini alır. Yalnızca başka bir köprüye bağlanan ya da boşta kalan uçlar (bölge sınırında
 * kesilen viyadük gibi) komşularından hesaplanır: zincir boyunca eğim sabit kalır, boştaki uç düz
 * devam eder. Tabliye, uçları arasında sabit eğimle uzanır.
 */
export function bridgeDecks(roads: readonly RoadFeature[], ground: (x: number, z: number) => number): BridgeDeck[] {
  const bridges = roads.filter((road) => road.bridge && road.line.length >= 2).sort((a, b) => a.id - b.id);
  const onGround = new Set<string>();
  for (const road of roads) {
    if (!road.bridge && !road.tunnel) for (const point of road.line) onGround.add(nodeKey(point));
  }

  interface Node { height: number; fixed: boolean; links: { key: string; length: number }[] }
  const nodes = new Map<string, Node>();
  const node = (point: Point): Node => {
    const key = nodeKey(point);
    let found = nodes.get(key);
    if (!found) {
      found = { height: ground(point[0], point[1]), fixed: onGround.has(key), links: [] };
      nodes.set(key, found);
    }
    return found;
  };
  for (const bridge of bridges) {
    const first = bridge.line[0]!;
    const last = bridge.line[bridge.line.length - 1]!;
    const length = Math.max(0.1, lengths(bridge.line).at(-1)!);
    node(first).links.push({ key: nodeKey(last), length });
    node(last).links.push({ key: nodeKey(first), length });
  }

  // Serbest uçlar, bağlı oldukları uçların uzunlukla ağırlıklı ortalamasına yaklaştırılır.
  // Sabit uçlardan başlayarak yayılsın diye, önce hiç sabit komşusu olmayanlar bilinmiyor sayılır.
  const known = new Set<string>();
  for (const [key, value] of nodes) if (value.fixed) known.add(key);
  for (let pass = 0; pass < 400; pass++) {
    let change = 0;
    for (const [key, value] of nodes) {
      if (value.fixed) continue;
      let total = 0;
      let weight = 0;
      for (const link of value.links) {
        if (!known.has(link.key)) continue;
        total += nodes.get(link.key)!.height / link.length;
        weight += 1 / link.length;
      }
      if (weight === 0) continue;
      const next = total / weight;
      change = Math.max(change, known.has(key) ? Math.abs(next - value.height) : 1);
      value.height = next;
      known.add(key);
    }
    if (change < 1e-4) break;
  }

  return bridges.map((road) => {
    const first = nodes.get(nodeKey(road.line[0]!))!;
    const last = nodes.get(nodeKey(road.line[road.line.length - 1]!))!;
    const along = lengths(road.line);
    const total = Math.max(1e-6, along.at(-1)!);
    return {
      road,
      heights: along.map((s) => first.height + ((last.height - first.height) * s) / total),
      anchored: [first.fixed, last.fixed],
    };
  });
}

/**
 * Tabliyenin altında kalan araziyi tabliyenin altına indirir; köprü toprağa gömülmez.
 * Zemine bağlanan uçların yakınına dokunulmaz, orada yol zaten zemindedir.
 */
export function lowerUnderDecks(grid: HeightGrid, decks: readonly BridgeDeck[]): HeightGrid {
  /** Tabliyenin üst yüzü ile altındaki arazi arasında bırakılan en az pay (m). */
  const CLEARANCE = 0.5;
  /** Zemine bağlanan uçtan bu kadar içeride başlanır (m). */
  const END_MARGIN = 6;
  /** Tabliyenin yanında arazi bu eğimle yükselebilir; kesik testere dişi gibi değil, şev gibi görünür. */
  const SIDE_SLOPE = 0.6;
  /** Şevin tabliye kenarından en çok uzandığı yer (m). */
  const SIDE_REACH = 16;
  const STEP = 2;
  const data = new Float32Array(grid.data);
  for (const deck of decks) {
    const { line } = deck.road;
    const along = lengths(line);
    const total = along.at(-1)!;
    const flat = deck.road.width / 2 + 1;
    const reach = flat + SIDE_REACH;
    const span = Math.ceil(reach / grid.cell);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!;
      const b = line[i]!;
      const pieces = Math.max(1, Math.ceil((along[i]! - along[i - 1]!) / STEP));
      for (let k = 0; k <= pieces; k++) {
        const t = k / pieces;
        const s = along[i - 1]! + (along[i]! - along[i - 1]!) * t;
        if ((deck.anchored[0] && s < END_MARGIN) || (deck.anchored[1] && total - s < END_MARGIN)) continue;
        const x = a[0] + (b[0] - a[0]) * t;
        const z = a[1] + (b[1] - a[1]) * t;
        const under = deck.heights[i - 1]! * (1 - t) + deck.heights[i]! * t - CLEARANCE;
        const ci = Math.round((x - grid.originX) / grid.cell);
        const cj = Math.round((z - grid.originZ) / grid.cell);
        for (let j = Math.max(0, cj - span); j <= Math.min(grid.rows - 1, cj + span); j++) {
          for (let c = Math.max(0, ci - span); c <= Math.min(grid.cols - 1, ci + span); c++) {
            const distance = Math.hypot(grid.originX + c * grid.cell - x, grid.originZ + j * grid.cell - z);
            if (distance > reach) continue;
            const limit = under + Math.max(0, distance - flat) * SIDE_SLOPE;
            const index = j * grid.cols + c;
            if (data[index]! > limit) data[index] = limit;
          }
        }
      }
    }
  }
  return { ...grid, data };
}
