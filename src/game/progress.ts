/**
 * Oyuncunun ilerlemesi: kredi, itibar, seviye, en iyi sonuçlar ve madalyalar. Ödül kuralları buradadır.
 * Three.js ve tarayıcı içe aktarmaz; kayıt metni dışarıdan verilir ve dışarıya yazdırılır.
 */
import type { MapEvent } from '../map/eventFormat';
import { noUpgrades, PAINTS, UPGRADE_KINDS, upgradeCost, type UpgradeKind, type UpgradeLevels } from './garage';
import { medalFor, medalForPlace, type Medal } from './timeTrial';

export const SAVE_VERSION = 1;

export interface SaveData {
  v: number;
  credits: number;
  reputation: number;
  /** Etkinlik başına en iyi sonuç: denemede süre (s), hız noktasında hız (km/sa). */
  bests: Record<string, number>;
  medals: Record<string, Medal>;
  /** Satın alınan parça seviyeleri. */
  upgrades: UpgradeLevels;
  /** Seçili boya ve satın alınmış boyalar (`PAINTS` dizinleri). */
  paint: number;
  paints: number[];
}

/** Madalya başına ödül: [kredi, itibar]. Daha iyi madalya alınınca yalnızca aradaki fark ödenir. */
const MEDAL_REWARD: Record<MapEvent['kind'], Record<Medal, readonly [number, number]>> = {
  trial: { gold: [1500, 80], silver: [900, 45], bronze: [500, 25] },
  speed: { gold: [600, 40], silver: [350, 20], bronze: [200, 10] },
  sprint: { gold: [1200, 70], silver: [700, 40], bronze: [400, 20] },
  circuit: { gold: [1800, 100], silver: [1100, 55], bronze: [600, 30] },
};
/** Denemeyi ya da yarışı bitirmenin, madalyadan bağımsız kredisi. */
const FINISH_CREDITS = 100;
const MEDAL_RANK: Record<Medal, number> = { bronze: 1, silver: 2, gold: 3 };

/** İlk seviye atlaması için gereken itibar ve her seviyede eklenen miktar. */
const LEVEL_BASE = 100;
const LEVEL_GROWTH = 50;

export interface LevelState {
  level: number;
  /** Bu seviyede biriken itibar. */
  into: number;
  /** Sonraki seviye için gereken itibar. */
  needed: number;
}

export function levelFor(reputation: number): LevelState {
  let level = 1;
  let rest = Math.max(0, Math.floor(reputation));
  let needed = LEVEL_BASE;
  while (rest >= needed) {
    rest -= needed;
    level++;
    needed += LEVEL_GROWTH;
  }
  return { level, into: rest, needed };
}

/** Hız noktasında madalya: hedef hızlara (km/sa; altın, gümüş, bronz) ulaşılmasına göre. */
export function speedMedal(targets: readonly [number, number, number], kmh: number): Medal | null {
  if (kmh >= targets[0]) return 'gold';
  if (kmh >= targets[1]) return 'silver';
  if (kmh >= targets[2]) return 'bronze';
  return null;
}

export function emptySave(): SaveData {
  return { v: SAVE_VERSION, credits: 0, reputation: 0, bests: {}, medals: {}, upgrades: noUpgrades(), paint: 0, paints: [0] };
}

/** Kayıt metnini okur. Bozuk ya da eksik alanlar atılır; hiçbir zaman hata vermez. */
export function parseSave(text: string | null): SaveData {
  const save = emptySave();
  if (!text) return save;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return save;
  }
  if (!raw || typeof raw !== 'object') return save;
  const data = raw as Record<string, unknown>;
  const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
  save.credits = count(data.credits);
  save.reputation = count(data.reputation);
  if (data.bests && typeof data.bests === 'object') {
    for (const [id, value] of Object.entries(data.bests)) {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) save.bests[id] = value;
    }
  }
  if (data.medals && typeof data.medals === 'object') {
    for (const [id, value] of Object.entries(data.medals)) {
      if (value === 'gold' || value === 'silver' || value === 'bronze') save.medals[id] = value;
    }
  }
  if (data.upgrades && typeof data.upgrades === 'object') {
    const levels = data.upgrades as Record<string, unknown>;
    for (const kind of UPGRADE_KINDS) {
      let level = 0;
      while (level < count(levels[kind]) && upgradeCost(kind, level) !== null) level++;
      save.upgrades[kind] = level;
    }
  }
  if (Array.isArray(data.paints)) {
    for (const index of data.paints) {
      if (Number.isInteger(index) && index > 0 && index < PAINTS.length && !save.paints.includes(index)) save.paints.push(index);
    }
  }
  if (typeof data.paint === 'number' && save.paints.includes(data.paint)) save.paint = data.paint;
  return save;
}

export interface Reward {
  credits: number;
  reputation: number;
  /** Bu sonucun madalyası. */
  medal: Medal | null;
  /** Bu sonuç etkinlikteki en iyi sonuç mu? */
  record: boolean;
  previousBest: number | null;
  /** Bu ödülle ulaşılan yeni seviye; seviye atlanmadıysa `null`. */
  levelUp: number | null;
}

export class Progress {
  private readonly data: SaveData;
  private readonly persist: (text: string) => void;

  /** @param persist her değişiklikte kayıt metniyle çağrılır */
  constructor(data: SaveData = emptySave(), persist: (text: string) => void = () => {}) {
    this.data = data;
    this.persist = persist;
  }

  get credits(): number {
    return this.data.credits;
  }

  get reputation(): number {
    return this.data.reputation;
  }

  get level(): LevelState {
    return levelFor(this.data.reputation);
  }

  best(eventId: string): number | null {
    return this.data.bests[eventId] ?? null;
  }

  medal(eventId: string): Medal | null {
    return this.data.medals[eventId] ?? null;
  }

  get upgrades(): Readonly<UpgradeLevels> {
    return this.data.upgrades;
  }

  get paint(): number {
    return this.data.paint;
  }

  ownsPaint(index: number): boolean {
    return this.data.paints.includes(index);
  }

  /** Parçanın sıradaki seviyesini satın alır. Kredi yetmiyorsa ya da seviye doluysa `false`. */
  buyUpgrade(kind: UpgradeKind): boolean {
    const cost = upgradeCost(kind, this.data.upgrades[kind]);
    if (cost === null || cost > this.data.credits) return false;
    this.data.credits -= cost;
    this.data.upgrades[kind]++;
    this.persist(this.serialize());
    return true;
  }

  /** Boyayı seçer; satın alınmamışsa önce satın alır. Kredi yetmiyorsa `false`. */
  selectPaint(index: number): boolean {
    const paint = PAINTS[index];
    if (!paint) return false;
    if (!this.ownsPaint(index)) {
      if (paint.cost > this.data.credits) return false;
      this.data.credits -= paint.cost;
      this.data.paints.push(index);
    }
    this.data.paint = index;
    this.persist(this.serialize());
    return true;
  }

  /** Kayıt metni: dışa aktarma ve saklama için. */
  serialize(): string {
    return JSON.stringify(this.data);
  }

  /**
   * Bir etkinlik sonucunu işler ve ödülü verir.
   * @param value denemede ve yarışta süre (s), hız noktasında hız (km/sa)
   * @param place rakipli yarışta bitiş sırası; madalya süreden değil sıradan gelir
   */
  record(event: MapEvent, value: number, place?: number): Reward {
    const faster = event.kind !== 'speed';
    const medal = place !== undefined
      ? medalForPlace(place)
      : faster ? medalFor(event.targets, value) : speedMedal(event.targets, value);
    const previousBest = this.best(event.id);
    const record = previousBest === null || (faster ? value < previousBest : value > previousBest);
    const before = this.level.level;

    let credits = faster ? FINISH_CREDITS : 0;
    let reputation = 0;
    const held = this.medal(event.id);
    if (medal && (!held || MEDAL_RANK[medal] > MEDAL_RANK[held])) {
      const table = MEDAL_REWARD[event.kind];
      const paid = held ? table[held] : [0, 0];
      credits += table[medal][0] - paid[0]!;
      reputation += table[medal][1] - paid[1]!;
      this.data.medals[event.id] = medal;
    }
    if (record) this.data.bests[event.id] = Math.round(value * 1000) / 1000;
    this.data.credits += credits;
    this.data.reputation += reputation;
    if (record || credits > 0 || reputation > 0) this.persist(this.serialize());

    const after = this.level.level;
    return { credits, reputation, medal, record, previousBest, levelUp: after > before ? after : null };
  }
}
