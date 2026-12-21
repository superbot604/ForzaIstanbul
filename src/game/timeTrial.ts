/**
 * Zamana karşı yarışın kuralları: geri sayım, sırayla geçilen kapılar, süre ve madalya.
 * Sabit adımda ilerler ve Three.js içe aktarmaz; Node'da test edilir.
 */
import type { EventGate, MapEvent } from '../map/eventFormat';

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

/** Tek bir zamana karşı denemesi. */
export class TrialRun {
  readonly event: MapEvent;
  phase: TrialPhase = 'countdown';
  /** Geri sayımda kalan süre (s). */
  countdown = COUNTDOWN_SECONDS;
  /** Başlangıçtan beri geçen süre (s). */
  elapsed = 0;
  /** Sıradaki kapının dizini; bitince kapı sayısına eşittir. */
  nextGate = 0;
  /** Her kapıdan geçiş süresi (s). */
  readonly splits: number[] = [];
  private last: GroundPoint | null = null;

  constructor(event: MapEvent) {
    this.event = event;
  }

  /** Geri sayım sürerken araç yerinde tutulur. */
  get holding(): boolean {
    return this.phase === 'countdown';
  }

  get medal(): Medal | null {
    return this.phase === 'finished' ? medalFor(this.event.targets, this.elapsed) : null;
  }

  /** Bir sabit adım ilerletir. Bu adımda kapıdan geçildiyse `true` döner. */
  update(dt: number, position: GroundPoint): boolean {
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
    const gate = this.event.gates[this.nextGate];
    if (!gate || !crossedGate(gate, before, position)) return false;
    this.splits.push(this.elapsed);
    this.nextGate++;
    if (this.nextGate >= this.event.gates.length) this.phase = 'finished';
    return true;
  }
}
