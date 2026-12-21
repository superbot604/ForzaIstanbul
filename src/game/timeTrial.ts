/**
 * Etkinlik kuralları: geri sayım, sırayla geçilen kapılar, turlar, süre, rakiplere göre sıra ve madalya.
 * Sabit adımda ilerler ve Three.js içe aktarmaz; Node'da test edilir.
 */
import type { EventGate, MapEvent } from '../map/eventFormat';
import { createRacePath, createRivals, lateralOffset, nearestDistance, updateRivals, type RacePath, type Rival } from './rivals';

export type Medal = 'gold' | 'silver' | 'bronze';
export type TrialPhase = 'countdown' | 'running' | 'finished';

/** Geri sayımın süresi (s). */
export const COUNTDOWN_SECONDS = 3;
/** Kapı çizgisinin iki ucundan hoş görülen taşma (m). */
const GATE_SLACK = 2;

export interface GroundPoint {
  x: number;
  z: number;
}

/** Hedef sürelere göre madalya; bronzdan yavaşsa `null`. */
export function medalFor(targets: readonly [number, number, number], seconds: number): Medal | null {
  if (seconds <= targets[0]) return 'gold';
  if (seconds <= targets[1]) return 'silver';
  if (seconds <= targets[2]) return 'bronze';
  return null;
}

export const MEDAL_LABEL: Record<Medal, string> = { gold: 'Altın', silver: 'Gümüş', bronze: 'Bronz' };

/** Süreyi `d:ss.yy` biçiminde yazar. */
export function formatTime(seconds: number): string {
  const hundredths = Math.max(0, Math.round(seconds * 100));
  const minutes = Math.floor(hundredths / 6000);
  const rest = hundredths - minutes * 6000;
  return `${minutes}:${String(Math.floor(rest / 100)).padStart(2, '0')}.${String(rest % 100).padStart(2, '0')}`;
}

/**
 * Araç iki adım arasında kapı çizgisini rota yönünde geçti mi? Kapı, `yaw` yönüne dik, `w` genişliğinde
 * bir çizgidir; ters yönden geçiş sayılmaz.
 */
export function crossedGate(gate: EventGate, before: GroundPoint, after: GroundPoint): boolean {
  const forwardX = Math.sin(gate.yaw);
  const forwardZ = Math.cos(gate.yaw);
  const alongBefore = (before.x - gate.x) * forwardX + (before.z - gate.z) * forwardZ;
  const alongAfter = (after.x - gate.x) * forwardX + (after.z - gate.z) * forwardZ;
  if (!(alongBefore < 0 && alongAfter >= 0)) return false;
  // Çizgiyi kestiği noktanın kapı ortasına yanal uzaklığı.
  const t = alongBefore / (alongBefore - alongAfter);
  const hitX = before.x + (after.x - before.x) * t - gate.x;
  const hitZ = before.z + (after.z - before.z) * t - gate.z;
  const lateral = Math.abs(hitX * forwardZ - hitZ * forwardX);
  return lateral <= gate.w / 2 + GATE_SLACK;
}

/** Sıralamaya göre madalya: ilk üç. */
export function medalForPlace(place: number): Medal | null {
  return place === 1 ? 'gold' : place === 2 ? 'silver' : place === 3 ? 'bronze' : null;
}

/** Tek bir etkinlik denemesi: zamana karşı ya da rakipli yarış (sprint, tur yarışı). */
export class TrialRun {
  readonly event: MapEvent;
  phase: TrialPhase = 'countdown';
  /** Geri sayımda kalan süre (s). */
  countdown = COUNTDOWN_SECONDS;
  /** Başlangıçtan beri geçen süre (s). */
  elapsed = 0;
  /** Geçilen kapı sayısı, turlar boyunca artar; bitince `totalGates` değerine eşittir. */
  nextGate = 0;
  /** Tur sayısı ve yarış boyunca geçilecek toplam kapı. */
  readonly laps: number;
  readonly totalGates: number;
  /** Rakipler ve izledikleri yol; zamana karşı denemede boştur. */
  readonly rivals: Rival[];
  readonly path: RacePath | null;
  /** Oyuncunun rota boyunca kat ettiği mesafe (m), kapılardan hesaplanır. */
  playerDistance = 0;
  /** Bitişteki sıra; yarış sürerken `null`. */
  place: number | null = null;
  /** Her kapıdan geçiş süresi (s). */
  readonly splits: number[] = [];
  private last: GroundPoint | null = null;

  constructor(event: MapEvent) {
    this.event = event;
    this.laps = Math.max(1, event.laps ?? 1);
    this.totalGates = event.gates.length * this.laps;
    const raced = (event.kind === 'sprint' || event.kind === 'circuit') && event.path !== undefined && event.path.length >= 6;
    this.path = raced ? createRacePath(event.path!, event.kind === 'circuit') : null;
    this.rivals = this.path ? createRivals(event.rivals ?? 0) : [];
  }

  /** Rakipli yarış mı? */
  get raced(): boolean {
    return this.path !== null;
  }

  /** Sıradaki kapı; yarış bittiyse `null`. */
  get gate(): EventGate | null {
    return this.nextGate < this.totalGates ? this.event.gates[this.nextGate % this.event.gates.length] ?? null : null;
  }

  /** Sıradaki kapıdan sonraki kapı. */
  get followingGate(): EventGate | null {
    return this.nextGate + 1 < this.totalGates ? this.event.gates[(this.nextGate + 1) % this.event.gates.length] ?? null : null;
  }

  /** Sıradaki kapı bitiş çizgisi mi? */
  get finishNext(): boolean {
    return this.nextGate === this.totalGates - 1;
  }

  /** Süren tur, 1'den başlar. */
  get lap(): number {
    return Math.min(this.laps, Math.floor(this.nextGate / this.event.gates.length) + 1);
  }

  /** Oyuncunun o anki sırası: önündeki rakip sayısı + 1. */
  get position(): number {
    if (this.place !== null) return this.place;
    let ahead = 0;
    for (const rival of this.rivals) if (rival.finishTime !== null || rival.distance > this.playerDistance) ahead++;
    return ahead + 1;
  }

  /** Geri sayım sürerken araç yerinde tutulur. */
  get holding(): boolean {
    return this.phase === 'countdown';
  }

  get medal(): Medal | null {
    if (this.phase !== 'finished') return null;
    return this.raced ? medalForPlace(this.place ?? 99) : medalFor(this.event.targets, this.elapsed);
  }

  /**
   * Bir sabit adım ilerletir. Bu adımda kapıdan geçildiyse `true` döner.
   * @param speed oyuncunun hızı (m/s); rakipler oyuncuya çarpmamak için kullanır
   */
  update(dt: number, position: GroundPoint, speed = 0): boolean {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.phase = 'running';
        this.last = { x: position.x, z: position.z };
      }
      return false;
    }
    if (this.phase !== 'running') return false;

    this.elapsed += dt;
    const before = this.last ?? position;
    this.last = { x: position.x, z: position.z };
    const gate = this.gate;
    const crossed = gate !== null && crossedGate(gate, before, position);
    if (crossed) {
      this.splits.push(this.elapsed);
      this.nextGate++;
    }

    // Oyuncunun mesafesi: rakipli yarışta rota üzerindeki izdüşümü. Geçilen kapılar alt ve üst sınırı
    // verir; kestirmeden giden ya da kapı atlayan araç sıralamada öne geçmiş sayılmaz.
    const spacing = this.event.length / this.event.gates.length;
    if (this.path) {
      const along = nearestDistance(this.path, position.x, position.z, this.playerDistance);
      this.playerDistance = Math.min((this.nextGate + 1) * spacing, Math.max(this.nextGate * spacing, along));
    } else {
      this.playerDistance = this.nextGate * spacing;
    }

    if (this.path) {
      const raceLength = this.event.length * this.laps;
      updateRivals(this.rivals, this.path, dt, {
        raceLength,
        elapsed: this.elapsed,
        playerDistance: this.playerDistance,
        playerSpeed: speed,
        playerLane: lateralOffset(this.path, this.playerDistance, position.x, position.z),
      });
    }

    if (crossed && this.nextGate >= this.totalGates) {
      // Sıra: oyuncudan önce bitiren rakipler.
      this.place = 1 + this.rivals.filter((rival) => rival.finishTime !== null && rival.finishTime < this.elapsed).length;
      this.phase = 'finished';
    }
    return crossed;
  }
}
