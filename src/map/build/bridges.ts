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

/** Bir köprünün, zemindeki bir araç yolunun üstünden geçtiği yer. */
export interface Underpass {
  deck: BridgeDeck;
  /** Alttan geçen yol. */
  road: RoadFeature;
  x: number;
  z: number;
  /** Köprü boyunca, köprünün başından uzaklık (m). */
  along: number;
}

/**
 * Köprülerin zemindeki araç yollarını kestiği yerleri bulur. Köprünün yola bağlandığı uçlar
 * (ortak nokta) kesişme sayılmaz: orada köprü yola iner.
 */
export function findUnderpasses(decks: readonly BridgeDeck[], roads: readonly RoadFeature[]): Underpass[] {
  const JOIN = 1.5;
  const out: Underpass[] = [];
  const below = roads.filter((road) => !road.bridge && !road.tunnel && road.kind !== 'path' && road.kind !== 'pedestrian' && road.line.length >= 2);
  for (const deck of decks) {
    const line = deck.road.line;
    const along = lengths(line);
    const ends = [line[0]!, line[line.length - 1]!];
    for (const road of below) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1]!, b = line[i]!;
        for (let k = 1; k < road.line.length; k++) {
          const c = road.line[k - 1]!, d = road.line[k]!;
          const rx = b[0] - a[0], rz = b[1] - a[1];
          const sx = d[0] - c[0], sz = d[1] - c[1];
          const cross = rx * sz - rz * sx;
          if (Math.abs(cross) < 1e-9) continue;
          const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / cross;
          const u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / cross;
          if (t < 0 || t > 1 || u < 0 || u > 1) continue;
          const x = a[0] + rx * t, z = a[1] + rz * t;
          if (ends.some((end) => Math.hypot(end[0] - x, end[1] - z) < JOIN)) continue;
          out.push({ deck, road, x, z, along: along[i - 1]! + (along[i]! - along[i - 1]!) * t });
        }
      }
    }
  }
  return out;
}

/** Köprü ile altından geçen yol arasındaki ölçüler (m). */
export const UNDERPASS = {
  /** Alttaki yolun yüzeyinden tabliyenin üst yüzüne: araç payı ve tabliye kalınlığı. */
  clearance: 5.6,
  /** Denetimde kabul edilen en az pay. */
  minClearance: 5,
  /** Tabliyenin yükselirken alabildiği en büyük eğim. */
  deckSlope: 0.1,
  /** Tabliye çizgisine eklenen köşelerin aralığı. */
  deckStep: 6,
  /** Yarmanın, alttaki yol boyunca alabildiği en büyük eğim. */
  cutSlope: 0.09,
  /** Yarmanın en kısa rampası. */
  minRamp: 24,
  /** Yarmanın yanındaki şevin eğimi. */
  bank: 0.4,
  /** Yol kenarından bu kadar öteye kadar yarmanın tabanı düzdür. */
  shoulder: 6,
} as const;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Çizgi boyunca `s` uzaklığındaki yükseklik; köşeler arasında doğrusaldır. */
function heightAt(along: readonly number[], heights: readonly number[], s: number): number {
  for (let i = 1; i < along.length; i++) {
    if (s <= along[i]! || i === along.length - 1) {
      const span = Math.max(1e-6, along[i]! - along[i - 1]!);
      return mix(heights[i - 1]!, heights[i]!, Math.min(1, Math.max(0, (s - along[i - 1]!) / span)));
    }
  }
  return heights[0] ?? 0;
}

/**
 * Altından yol geçen tabliyeyi kesişmede yükseltir. Yükseklik verisi köprü ile altındaki yolu
 * ayıramaz: ikisi aynı düzeyde kalır ve tabliye yolu duvar gibi keser. Tabliye iki ucunda yerinde
 * kalır (yola ya da komşu köprüye orada bağlanır), arada en çok `deckSlope` eğimle yükselir.
 * Tabliye çizgisine kesişmelerde ve aralarda köşe eklenir; `Underpass.along` geçerli kalır.
 */
export function raiseOverRoads(decks: readonly BridgeDeck[], underpasses: readonly Underpass[], ground: (x: number, z: number) => number): void {
  for (const deck of decks) {
    const mine = underpasses.filter((under) => under.deck === deck);
    if (mine.length === 0) continue;
    const line = deck.road.line;
    const along = lengths(line);
    const total = along.at(-1)!;
    // Eski köşeler yerinde kalır; kesişmeler ve aradaki adımlar onlara çok yakın değilse eklenir.
    const stops = [...along];
    const add = (s: number, room: number) => {
      if (stops.every((other) => Math.abs(other - s) > room)) stops.push(s);
    };
    for (const under of mine) add(under.along, 0.05);
    for (let s = UNDERPASS.deckStep; s < total; s += UNDERPASS.deckStep) add(s, UNDERPASS.deckStep / 3);
    const sorted = stops.sort((a, b) => a - b);
    const base = (s: number) => heightAt(along, deck.heights, s);
    const wants = mine.map((under) => ({ s: under.along, lift: Math.max(0, ground(under.x, under.z) + UNDERPASS.clearance - base(under.along)) }));
    const points: Point[] = [];
    const heights: number[] = [];
    for (const s of sorted) {
      let index = 1;
      while (index < along.length - 1 && along[index]! < s) index++;
      const t = (s - along[index - 1]!) / Math.max(1e-6, along[index]! - along[index - 1]!);
      const a = line[index - 1]!, b = line[index]!;
      const corner = along.indexOf(s);
      points.push(corner >= 0 ? line[corner]! : [mix(a[0], b[0], t), mix(a[1], b[1], t)]);
      let lift = 0;
      for (const want of wants) lift = Math.max(lift, want.lift - UNDERPASS.deckSlope * Math.abs(s - want.s));
      heights.push(base(s) + Math.min(lift, UNDERPASS.deckSlope * Math.min(s, total - s)));
    }
    deck.road.line = points;
    deck.heights = heights;
  }
}

/**
 * Tabliyenin yükselmesi yetmeyen kesişmelerde alttaki yolu yarmaya alır: yol kesişmede gereken
 * kadar iner, iki yöne yumuşak rampayla eski düzeyine çıkar. Rampa yolun bittiği yerde, en az
 * dönüşle süren zemin yolunda devam eder.
 */
export function cutUnderpasses(grid: HeightGrid, underpasses: readonly Underpass[], roads: readonly RoadFeature[]): HeightGrid {
  const STEP = 2;
  const drivable = roads.filter((road) => !road.bridge && !road.tunnel && road.kind !== 'path' && road.kind !== 'pedestrian' && road.line.length >= 2);
  const ends = new Map<string, RoadFeature[]>();
  for (const road of drivable) {
    for (const point of [road.line[0]!, road.line[road.line.length - 1]!]) {
      const key = nodeKey(point);
      ends.set(key, [...(ends.get(key) ?? []), road]);
    }
  }
  const sample = (x: number, z: number): number => {
    const fx = Math.min(grid.cols - 1.001, Math.max(0, (x - grid.originX) / grid.cell));
    const fz = Math.min(grid.rows - 1.001, Math.max(0, (z - grid.originZ) / grid.cell));
    const i = Math.floor(fx), j = Math.floor(fz);
    const at = (c: number, r: number) => grid.data[r * grid.cols + c]!;
    return mix(mix(at(i, j), at(i + 1, j), fx - i), mix(at(i, j + 1), at(i + 1, j + 1), fx - i), fz - j);
  };
  const data = new Float32Array(grid.data);
  for (const under of underpasses) {
    const deckAlong = lengths(under.deck.road.line);
    const depth = sample(under.x, under.z) + UNDERPASS.clearance - heightAt(deckAlong, under.deck.heights, under.along);
    if (depth <= 0.05) continue;
    const level = under.deck.road.width / 2 + 4;
    const ramp = Math.max(UNDERPASS.minRamp, (depth * Math.PI) / (2 * UNDERPASS.cutSlope));
    const flat = under.road.width / 2 + UNDERPASS.shoulder;
    const reach = flat + depth / UNDERPASS.bank;
    const span = Math.ceil(reach / grid.cell);
    const lower = (x: number, z: number, travelled: number) => {
      const t = Math.min(1, Math.max(0, (travelled - level) / ramp));
      const floor = sample(x, z) - depth * (0.5 + 0.5 * Math.cos(Math.PI * t));
      const ci = Math.round((x - grid.originX) / grid.cell);
      const cj = Math.round((z - grid.originZ) / grid.cell);
      for (let j = Math.max(0, cj - span); j <= Math.min(grid.rows - 1, cj + span); j++) {
        for (let i = Math.max(0, ci - span); i <= Math.min(grid.cols - 1, ci + span); i++) {
          const distance = Math.hypot(grid.originX + i * grid.cell - x, grid.originZ + j * grid.cell - z);
          const limit = floor + Math.max(0, distance - flat) * UNDERPASS.bank;
          const node = j * grid.cols + i;
          if (data[node]! > limit) data[node] = limit;
        }
      }
    };
    // Kesişmenin düştüğü parçayı bul, iki yöne yürü.
    let segment = 1;
    let best = Infinity;
    for (let k = 1; k < under.road.line.length; k++) {
      const a = under.road.line[k - 1]!, b = under.road.line[k]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const t = Math.min(1, Math.max(0, ((under.x - a[0]) * (b[0] - a[0]) + (under.z - a[1]) * (b[1] - a[1])) / (length * length)));
      const distance = Math.hypot(mix(a[0], b[0], t) - under.x, mix(a[1], b[1], t) - under.z);
      if (distance < best) { best = distance; segment = k; }
    }
    lower(under.x, under.z, 0);
    for (const direction of [1, -1] as const) {
      let road = under.road;
      let forward = direction === 1;
      let index = forward ? segment : segment - 1;
      let from: Point = [under.x, under.z];
      let travelled = 0;
      const seen = new Set<RoadFeature>([road]);
      while (travelled < level + ramp) {
        const to = road.line[index];
        if (!to) {
          // Yol bitti: aynı noktadan en az dönüşle süren yola geç.
          const last = road.line[forward ? road.line.length - 1 : 0]!;
          const before = road.line[forward ? road.line.length - 2 : 1]!;
          const heading = Math.atan2(last[1] - before[1], last[0] - before[0]);
          let next: { road: RoadFeature; forward: boolean; turn: number } | null = null;
          for (const other of ends.get(nodeKey(last)) ?? []) {
            if (seen.has(other)) continue;
            const starts = nodeKey(other.line[0]!) === nodeKey(last);
            const ahead = other.line[starts ? 1 : other.line.length - 2]!;
            let turn = Math.abs(Math.atan2(ahead[1] - last[1], ahead[0] - last[0]) - heading);
            if (turn > Math.PI) turn = Math.PI * 2 - turn;
            if (turn < Math.PI / 3 && (!next || turn < next.turn)) next = { road: other, forward: starts, turn };
          }
          if (!next) break;
          road = next.road;
          forward = next.forward;
          seen.add(road);
          index = forward ? 1 : road.line.length - 2;
          from = last;
          continue;
        }
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        for (let s = STEP; s < length + STEP; s += STEP) {
          const t = Math.min(1, s / Math.max(1e-6, length));
          lower(mix(from[0], to[0], t), mix(from[1], to[1], t), travelled + Math.min(s, length));
        }
        travelled += length;
        from = to;
        index += forward ? 1 : -1;
      }
    }
  }
  return { ...grid, data };
}

/** Payı yetmeyen kesişmeler: tabliyenin üst yüzü ile alttaki yolun arasındaki açıklık (m). */
export function underpassFaults(underpasses: readonly Underpass[], ground: (x: number, z: number) => number): { under: Underpass; gap: number }[] {
  const out: { under: Underpass; gap: number }[] = [];
  for (const under of underpasses) {
    const gap = heightAt(lengths(under.deck.road.line), under.deck.heights, under.along) - ground(under.x, under.z);
    if (gap < UNDERPASS.minClearance) out.push({ under, gap });
  }
  return out;
}
