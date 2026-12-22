/**
 * Yol ağının boyuna kesiti. Yükseklik verisi kabadır (30 m) ve binaları da içerir: yola olduğu gibi
 * serilince eğim birden kırılır, yol yana yatar, yan yana iki şerit farklı düzeyde kalır. Burada yollar
 * tek bir ağ olarak ele alınır: her yol sık aralıklı düğümlere bölünür, kavşakta düğümler ortaktır.
 * Düğüm yükseklikleri araziye yakın kalacak ama boyuna yumuşak olacak biçimde çözülür; eğim yolun
 * sınıfına göre sınırlanır, birbirine değen yolların düzeyi eşitlenir. Arazi sonra bu kesite oturtulur.
 */
import type { RoadKind } from '../tileFormat.ts';
import type { Point } from './geometry.ts';
import type { RoadFeature } from './osm.ts';

export const ROAD_PROFILE = {
  /** Düğüm aralığı (m). */
  step: 4,
  /** Çözümün tur sayısı. */
  passes: 400,
  /** Her turda düğümün komşularının ortalamasına yaklaşma payı. */
  smoothing: 0.5,
  /** Her turda eğim sınırının uygulanma sayısı. */
  sweeps: 4,
  /** Her turda düğümün arazinin yüksekliğine geri çekilme payı: küçüldükçe yol daha düz, yarma ve dolgu daha derin olur. */
  follow: 0.005,
  /** Yan yana iki yolun düğümleri arasında, aralarındaki her metre için izin verilen düzey farkı. */
  tieSlope: 0.07,
  /** Yol kenarları birbirine bundan yakınsa (m) iki yol yan yana sayılır. */
  tieGap: 3,
} as const;

/** Yol sınıfına göre en büyük boyuna eğim. */
export const MAX_GRADE: Record<RoadKind, number> = {
  motorway: 0.07, primary: 0.09, secondary: 0.1, tertiary: 0.12, street: 0.14, service: 0.16, pedestrian: 0.16, path: 0.3,
};

interface Node {
  x: number;
  z: number;
  /** Arazinin bu noktadaki yüksekliği. */
  target: number;
  height: number;
  /** Aşılamayan üst sınır (köprü altı yarması); yoksa sonsuz. */
  cap: number;
  links: { to: number; length: number; grade: number }[];
  ties: { to: number; slack: number }[];
  halfWidth: number;
}

export interface RoadProfile {
  points: Point[];
  heights: number[];
}

export interface RoadNetwork {
  nodes: Node[];
  /** Yol kimliğinden, yol boyunca sırayla düğüm numaralarına. */
  roads: Map<number, number[]>;
}

const keyOf = (x: number, z: number) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

/** Ağı kurar: köşeler ve uçlar korunur, parçalar `step` aralıkla bölünür, aynı noktadaki düğümler birleşir. */
export function buildRoadNetwork(roads: readonly RoadFeature[], ground: (x: number, z: number) => number): RoadNetwork {
  const nodes: Node[] = [];
  const byKey = new Map<string, number>();
  const network: RoadNetwork = { nodes, roads: new Map() };
  const nodeAt = (x: number, z: number, halfWidth: number): number => {
    const key = keyOf(x, z);
    let index = byKey.get(key);
    if (index === undefined) {
      index = nodes.length;
      const height = ground(x, z);
      nodes.push({ x, z, target: height, height, cap: Infinity, links: [], ties: [], halfWidth });
      byKey.set(key, index);
    } else {
      nodes[index]!.halfWidth = Math.max(nodes[index]!.halfWidth, halfWidth);
    }
    return index;
  };
  for (const road of [...roads].sort((a, b) => a.id - b.id)) {
    if (road.line.length < 2) continue;
    const grade = MAX_GRADE[road.kind];
    const list: number[] = [nodeAt(road.line[0]![0], road.line[0]![1], road.width / 2)];
    for (let i = 1; i < road.line.length; i++) {
      const a = road.line[i - 1]!, b = road.line[i]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.05) continue;
      const pieces = Math.max(1, Math.ceil(length / ROAD_PROFILE.step));
      for (let k = 1; k <= pieces; k++) {
        const index = nodeAt(a[0] + ((b[0] - a[0]) * k) / pieces, a[1] + ((b[1] - a[1]) * k) / pieces, road.width / 2);
        const previous = list[list.length - 1]!;
        if (index === previous) continue;
        const span = Math.hypot(nodes[index]!.x - nodes[previous]!.x, nodes[index]!.z - nodes[previous]!.z);
        nodes[previous]!.links.push({ to: index, length: span, grade });
        nodes[index]!.links.push({ to: previous, length: span, grade });
        list.push(index);
      }
    }
    network.roads.set(road.id, list);
  }

  // Yan yana yollar: kenarları birbirine yakın, ama ağda komşu olmayan düğümler düzeyce bağlanır.
  const CELL = 16;
  const buckets = new Map<string, number[]>();
  nodes.forEach((node, index) => {
    const key = `${Math.floor(node.x / CELL)},${Math.floor(node.z / CELL)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), index]);
  });
  nodes.forEach((node, index) => {
    const cx = Math.floor(node.x / CELL), cz = Math.floor(node.z / CELL);
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        for (const other of buckets.get(`${cx + dx},${cz + dz}`) ?? []) {
          if (other <= index) continue;
          const peer = nodes[other]!;
          const distance = Math.hypot(peer.x - node.x, peer.z - node.z);
          if (distance > node.halfWidth + peer.halfWidth + ROAD_PROFILE.tieGap) continue;
          if (node.links.some((link) => link.to === other)) continue;
          const slack = distance * ROAD_PROFILE.tieSlope;
          node.ties.push({ to: other, slack });
          peer.ties.push({ to: index, slack });
        }
      }
    }
  });
  return network;
}

/** Düğüm yüksekliklerini çözer: araziye yakın, boyuna yumuşak, eğimi sınırlı, yan yana yollarda eşit düzeyli. */
export function solveRoadNetwork(network: RoadNetwork): void {
  const { nodes } = network;
  for (let pass = 0; pass < ROAD_PROFILE.passes; pass++) {
    for (const node of nodes) {
      if (node.links.length === 0) continue;
      let total = 0, weight = 0;
      for (const link of node.links) {
        total += nodes[link.to]!.height / link.length;
        weight += 1 / link.length;
      }
      // Ucu açık yolda tek komşuya yaklaşmak yolu düzleştirir; orada yalnızca araziye bakılır.
      const pull = node.links.length > 1 ? ROAD_PROFILE.smoothing : ROAD_PROFILE.smoothing * 0.25;
      let height = node.height + (total / weight - node.height) * pull;
      height += (Math.min(node.target, node.cap) - height) * ROAD_PROFILE.follow;
      node.height = Math.min(height, node.cap);
    }
    // Eğim sınırı ve yan yana yolların düzeyi: fazlalık iki uca paylaştırılır. Sınır, araziye geri
    // çekilmeden baskın çıksın diye her turda birkaç kez uygulanır.
    for (let sweep = 0; sweep < ROAD_PROFILE.sweeps; sweep++) nodes.forEach((node, index) => {
      for (const link of node.links) {
        if (link.to < index) continue;
        const other = nodes[link.to]!;
        const excess = Math.abs(other.height - node.height) - link.grade * link.length;
        if (excess <= 0) continue;
        const shift = (Math.sign(other.height - node.height) * excess) / 2;
        node.height = Math.min(node.cap, node.height + shift);
        other.height = Math.min(other.cap, other.height - shift);
      }
      for (const tie of node.ties) {
        if (tie.to < index) continue;
        const other = nodes[tie.to]!;
        const excess = Math.abs(other.height - node.height) - tie.slack;
        if (excess <= 0) continue;
        const shift = (Math.sign(other.height - node.height) * excess) / 2;
        node.height = Math.min(node.cap, node.height + shift);
        other.height = Math.min(other.cap, other.height - shift);
      }
    });
  }
}

/**
 * Bir noktada yolu indirir (köprü altı yarması): nokta çevresinde `level` metre boyunca tam derinlik,
 * sonra `ramp` metrede yumuşak rampayla eski düzey. Rampa ağ boyunca, kavşaklardan geçerek yayılır.
 * İndirme üst sınır olarak yazılır; ardından ağ yeniden çözülmelidir.
 */
export function lowerNetworkAt(network: RoadNetwork, roadId: number, x: number, z: number, depth: number, level: number, ramp: number): void {
  const list = network.roads.get(roadId);
  if (!list || depth <= 0) return;
  const { nodes } = network;
  let start = list[0]!;
  for (const index of list) {
    if (Math.hypot(nodes[index]!.x - x, nodes[index]!.z - z) < Math.hypot(nodes[start]!.x - x, nodes[start]!.z - z)) start = index;
  }
  // Ağ boyunca en kısa uzaklık (düğüm sayısı az; basit kuyruk yeter).
  const distance = new Map<number, number>([[start, 0]]);
  const queue = [start];
  while (queue.length) {
    queue.sort((a, b) => distance.get(a)! - distance.get(b)!);
    const index = queue.shift()!;
    const travelled = distance.get(index)!;
    for (const link of nodes[index]!.links) {
      const next = travelled + link.length;
      if (next > level + ramp || next >= (distance.get(link.to) ?? Infinity)) continue;
      distance.set(link.to, next);
      queue.push(link.to);
    }
  }
  const floor = nodes[start]!.height - depth;
  for (const [index, travelled] of distance) {
    const t = Math.min(1, Math.max(0, (travelled - level) / ramp));
    const node = nodes[index]!;
    // Rampa, çukurun tabanından düğümün kendi düzeyine yumuşakça çıkar.
    const lowered = Math.min(node.height, floor + (node.height - floor) * (0.5 - 0.5 * Math.cos(Math.PI * t)));
    node.cap = Math.min(node.cap, lowered);
  }
}

/** Yolun kesiti: `step / 2` aralıklı noktalar ve yükseklikleri. */
export function roadProfile(network: RoadNetwork, roadId: number): RoadProfile | null {
  const list = network.roads.get(roadId);
  if (!list || list.length < 2) return null;
  const points: Point[] = [];
  const heights: number[] = [];
  for (let i = 0; i < list.length; i++) {
    const node = network.nodes[list[i]!]!;
    if (i > 0) {
      const before = network.nodes[list[i - 1]!]!;
      points.push([(before.x + node.x) / 2, (before.z + node.z) / 2]);
      heights.push((before.height + node.height) / 2);
    }
    points.push([node.x, node.z]);
    heights.push(node.height);
  }
  return { points, heights };
}
