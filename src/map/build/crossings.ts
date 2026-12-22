/**
 * Yaya geçitleri: kavşağa giren her ana yol kolunun üstüne, kavşaktan biraz geride bir geçit konur.
 * Yerler derlemede yol ağından bulunur; oyun yalnızca çizer.
 */
import type { Point } from './geometry.ts';
import type { RoadFeature } from './osm.ts';

export interface Crossing {
  x: number;
  z: number;
  /** Kavşağa bakan yön (rad, +Z'den +X'e doğru). */
  yaw: number;
  /** Yolun genişliği (m). */
  width: number;
  /** Geçidin ortasından kavşak noktasına uzaklık (m); şerit çizgileri bu aralıkta kesilir. */
  setback: number;
}

export const CROSSING = {
  /** Geçit çizilen en dar yol (m). */
  minWidth: 6,
  /** Kol sayılan en dar yol (m): daha dar ara sokak kavşak oluşturmaz. */
  minArmWidth: 4.5,
  /** Geçidin yol boyunca uzunluğu (m). */
  length: 3,
  /** Kesişen yolun kenarı ile geçit arasındaki boşluk (m). */
  gap: 1.4,
  /** Bu açıdan (derece) dar ayrılan kollar birleşme şerididir; geçit konmaz. */
  mergeAngle: 40,
  /** İki geçit birbirine bundan yakın olamaz (m). */
  spacing: 9,
} as const;

interface Arm {
  road: RoadFeature;
  index: number;
  step: 1 | -1;
  dx: number;
  dz: number;
}

function key(point: Point): string {
  return `${Math.round(point[0] * 100)},${Math.round(point[1] * 100)}`;
}

function isArmRoad(road: RoadFeature): boolean {
  return road.kind !== 'path' && road.kind !== 'pedestrian' && road.kind !== 'service' && !road.tunnel && road.width >= CROSSING.minArmWidth;
}

/** Kol boyunca kavşaktan `distance` metre uzaktaki nokta ve oradaki yön (kavşaktan dışarı). */
function walk(arm: Arm, distance: number): { x: number; z: number; dx: number; dz: number } | null {
  const { line } = arm.road;
  let left = distance;
  for (let i = arm.index; i + arm.step >= 0 && i + arm.step < line.length; i += arm.step) {
    const a = line[i]!, b = line[i + arm.step]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-6) continue;
    if (left <= length) {
      const t = left / length;
      return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, dx: (b[0] - a[0]) / length, dz: (b[1] - a[1]) / length };
    }
    left -= length;
  }
  return null;
}

function distanceToLine(line: readonly Point[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!;
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq)) : 0;
    best = Math.min(best, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  }
  return best;
}

export function findCrossings(roads: readonly RoadFeature[]): Crossing[] {
  const carRoads = roads.filter(isArmRoad);
  const nodes = new Map<string, Arm[]>();
  for (const road of [...carRoads].sort((a, b) => a.id - b.id)) {
    for (let i = 0; i < road.line.length; i++) {
      for (const step of [1, -1] as const) {
        const next = road.line[i + step];
        if (!next) continue;
        const here = road.line[i]!;
        const length = Math.hypot(next[0] - here[0], next[1] - here[1]);
        if (length < 1e-6) continue;
        const arms = nodes.get(key(here)) ?? [];
        arms.push({ road, index: i, step, dx: (next[0] - here[0]) / length, dz: (next[1] - here[1]) / length });
        nodes.set(key(here), arms);
      }
    }
  }
  const boxes = carRoads.map((road) => {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const [x, z] of road.line) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    return { road, minX, minZ, maxX, maxZ };
  });
  const mergeCos = Math.cos((CROSSING.mergeAngle * Math.PI) / 180);
  const out: Crossing[] = [];
  for (const arms of nodes.values()) {
    if (arms.length < 3) continue;
    for (const arm of arms) {
      const { road } = arm;
      if (road.width < CROSSING.minWidth || road.kind === 'motorway' || road.bridge) continue;
      let merging = false;
      let reach = 0;
      for (const other of arms) {
        if (other === arm) continue;
        const cos = arm.dx * other.dx + arm.dz * other.dz;
        if (cos > mergeCos) { merging = true; break; }
        // Karşıdan devam eden kol kavşağı genişletmez; yandan gelen kol genişliği kadar yer tutar.
        const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
        if (sin > 0.35) reach = Math.max(reach, (other.road.width / 2) / Math.max(sin, 0.6));
      }
      if (merging || reach === 0) continue;
      const setback = reach + CROSSING.gap + CROSSING.length / 2;
      const at = walk(arm, setback);
      // Geçidin arkasında da biraz yol kalmalı: kısa bağlantı parçasına geçit sığmaz.
      if (!at || !walk(arm, setback + CROSSING.length)) continue;
      // Başka bir yolun içine düşen geçit çizilmez (yakın ikinci kavşak, yan yol).
      const covered = boxes.some(({ road: other, minX, minZ, maxX, maxZ }) => {
        if (other === road || other.bridge !== road.bridge) return false;
        const margin = other.width / 2 + CROSSING.length / 2;
        if (at.x < minX - margin || at.x > maxX + margin || at.z < minZ - margin || at.z > maxZ + margin) return false;
        return distanceToLine(other.line, at.x, at.z) < margin;
      });
      if (covered) continue;
      if (out.some((other) => Math.hypot(other.x - at.x, other.z - at.z) < CROSSING.spacing)) continue;
      out.push({ x: at.x, z: at.z, yaw: Math.atan2(-at.dx, -at.dz), width: road.width, setback });
    }
  }
  return out;
}
