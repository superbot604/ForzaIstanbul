/**
 * Garaj: satın alınan parçaların aracın ayarlarına etkisi ve boya seçenekleri. Sayılar yalnızca
 * buradadır. Three.js içe aktarmaz.
 */
import type { VehicleTuning } from '../config/vehicle';

export type UpgradeKind = 'engine' | 'tires' | 'brakes';
export const UPGRADE_KINDS: readonly UpgradeKind[] = ['engine', 'tires', 'brakes'];

export interface UpgradeSpec {
  label: string;
  /** Her seviyenin ne kazandırdığı, arayüzde gösterilir. */
  effect: string;
  /** Seviye başına fiyat (kredi); dizinin uzunluğu en yüksek seviyedir. */
  costs: readonly number[];
}

export const UPGRADES: Record<UpgradeKind, UpgradeSpec> = {
  engine: { label: 'Motor', effect: 'itiş +%8, son hız +%4', costs: [1200, 2600, 4800] },
  tires: { label: 'Lastik', effect: 'tutuş +%6', costs: [900, 2000, 3800] },
  brakes: { label: 'Fren', effect: 'fren gücü +%12', costs: [700, 1500, 2800] },
};

export type UpgradeLevels = Record<UpgradeKind, number>;

export function noUpgrades(): UpgradeLevels {
  return { engine: 0, tires: 0, brakes: 0 };
}

/** Sıradaki seviyenin fiyatı; en yüksek seviyedeyse `null`. */
export function upgradeCost(kind: UpgradeKind, level: number): number | null {
  return UPGRADES[kind].costs[level] ?? null;
}

/** Temel ayarlara parçaların etkisini uygular; temel ayar değişmez. */
export function applyUpgrades(base: VehicleTuning, levels: UpgradeLevels): VehicleTuning {
  const grip = 1 + 0.06 * levels.tires;
  return {
    ...base,
    engineForce: base.engineForce * (1 + 0.08 * levels.engine),
    topSpeed: base.topSpeed * (1 + 0.04 * levels.engine),
    frictionSlipFront: base.frictionSlipFront * grip,
    frictionSlipRear: base.frictionSlipRear * grip,
    brakeForce: base.brakeForce * (1 + 0.12 * levels.brakes),
  };
}

export interface PaintSpec {
  name: string;
  /** Modelin renk tonunun kaydırılacağı açı (rad); 0 özgün kırmızıdır. */
  hue: number;
  cost: number;
}

export const PAINTS: readonly PaintSpec[] = [
  { name: 'Kırmızı', hue: 0, cost: 0 },
  { name: 'Turuncu', hue: 0.45, cost: 400 },
  { name: 'Sarı', hue: 0.9, cost: 400 },
  { name: 'Yeşil', hue: 2.2, cost: 400 },
  { name: 'Mavi', hue: 3.9, cost: 400 },
  { name: 'Mor', hue: 5.4, cost: 400 },
];
