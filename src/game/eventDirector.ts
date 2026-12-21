/**
 * Serbest dolaşım ile etkinlikler arasındaki geçişi yönetir: yakındaki etkinliği bulur, denemeyi
 * başlatır, bitirir, hız noktalarını ölçer ve sonuçları ilerlemeye işler. Three.js içe aktarmaz; Node'da test edilir.
 */
import type { EventPose, MapEvent } from '../map/eventFormat';
import type { Progress, Reward } from './progress';
import { crossedGate, TrialRun, type GroundPoint } from './timeTrial';

/** Etkinliğe bu kadar yaklaşınca başlatma önerilir (m). */
export const EVENT_RADIUS = 14;
/** Sonuç ekranı kendiliğinden bu kadar sonra kapanır (s). */
const RESULT_SECONDS = 8;

/** Hız noktası bildirimi bu kadar ekranda kalır (s). */
const SPEED_RESULT_SECONDS = 5;
/** Bu hızın altındaki geçiş hız noktasında ölçülmez (km/sa): yanından geçen araç bildirim almasın. */
const MIN_TRAP_SPEED = 40;

export interface DirectorInput {
  position: GroundPoint;
  /** Aracın hızı (km/sa). */
  speedKmh: number;
  /** Başlat / onayla tuşuna bu adımda basıldı. */
  confirm: boolean;
  /** Vazgeç tuşuna bu adımda basıldı. */
  cancel: boolean;
}

export interface TrialResult {
  event: MapEvent;
  seconds: number;
  /** Rakipli yarışta bitiş sırası ve yarışan sayısı; denemede `null`. */
  place: number | null;
  racers: number;
  reward: Reward;
}

export interface SpeedResult {
  event: MapEvent;
  kmh: number;
  reward: Reward;
}

export type DirectorCommand =
  /** Aracı verilen duruşa koy (deneme başlangıcı). */
  | { type: 'place'; pose: EventPose }
  /** Kapıdan geçildi; `finished` bitiş çizgisiyse `true`. */
  | { type: 'gate'; finished: boolean };

export class EventDirector {
  readonly events: readonly MapEvent[];
  /** Süren deneme; serbest dolaşımda `null`. */
  run: TrialRun | null = null;
  /** Son bitirilen denemenin sonucu; ekrandan kalkınca `null`. */
  result: TrialResult | null = null;
  /** Serbest dolaşımda, başlatılabilecek kadar yakındaki etkinlik. */
  nearby: MapEvent | null = null;
  /** Son geçilen hız noktasının sonucu; bildirim kalkınca `null`. */
  speedResult: SpeedResult | null = null;
  readonly progress: Progress;
  private resultTimer = 0;
  private speedTimer = 0;
  private last: GroundPoint | null = null;
  private readonly trials: MapEvent[];
  private readonly traps: MapEvent[];

  constructor(events: readonly MapEvent[], progress: Progress) {
    this.events = events;
    this.progress = progress;
    // Başlatılan etkinlikler: denemeler ve rakipli yarışlar.
    this.trials = events.filter((event) => event.kind !== 'speed');
    this.traps = events.filter((event) => event.kind === 'speed');
  }

  best(eventId: string): number | null {
    return this.progress.best(eventId);
  }

  /** Geri sayım sürerken araç yerinde tutulur. */
  get holding(): boolean {
    return this.run?.holding ?? false;
  }

  /** Bir sabit adım ilerletir; dünyaya uygulanacak komutları döndürür. */
  update(dt: number, input: DirectorInput): DirectorCommand[] {
    const commands: DirectorCommand[] = [];
    const before = this.last;
    this.last = { x: input.position.x, z: input.position.z };
    if (this.speedResult && (this.speedTimer -= dt) <= 0) this.speedResult = null;

    if (this.result) {
      this.resultTimer -= dt;
      if (this.resultTimer <= 0 || input.cancel) this.result = null;
      else if (input.confirm) {
        // Sonuç ekranında onay: aynı etkinliği yeniden dene.
        this.start(this.result.event, commands);
        return commands;
      }
    }

    if (this.run) {
      if (input.cancel) {
        this.run = null;
        return commands;
      }
      if (this.run.update(dt, input.position, input.speedKmh / 3.6)) {
        const finished = this.run.phase === 'finished';
        commands.push({ type: 'gate', finished });
        if (finished) this.finish(this.run);
      }
      return commands;
    }

    // Hız noktaları serbest dolaşımda hep açıktır; iki yönden de geçilebilir.
    if (before && input.speedKmh >= MIN_TRAP_SPEED) {
      for (const trap of this.traps) {
        const gate = trap.gates[0];
        if (!gate) continue;
        if (crossedGate(gate, before, input.position) || crossedGate({ ...gate, yaw: gate.yaw + Math.PI }, before, input.position)) {
          this.speedResult = { event: trap, kmh: input.speedKmh, reward: this.progress.record(trap, input.speedKmh) };
          this.speedTimer = SPEED_RESULT_SECONDS;
        }
      }
    }

    this.nearby = null;
    let nearest = EVENT_RADIUS;
    for (const event of this.trials) {
      const distance = Math.hypot(event.start.x - input.position.x, event.start.z - input.position.z);
      if (distance <= nearest) {
        nearest = distance;
        this.nearby = event;
      }
    }
    if (this.nearby && input.confirm && !this.result) this.start(this.nearby, commands);
    return commands;
  }

  /** Etkinliği kimliğiyle hemen başlatır (deneme bağlantıları için). Bulunamazsa boş döner. */
  begin(eventId: string): DirectorCommand[] {
    const commands: DirectorCommand[] = [];
    const event = this.trials.find((item) => item.id === eventId);
    if (event) this.start(event, commands);
    return commands;
  }

  private start(event: MapEvent, commands: DirectorCommand[]): void {
    this.result = null;
    this.speedResult = null;
    this.nearby = null;
    // Araç başlangıca ışınlanır: eski konumla yeni konum arasındaki çizgi kapı geçişi sayılmasın.
    this.last = null;
    this.run = new TrialRun(event);
    commands.push({ type: 'place', pose: event.start });
  }

  private finish(run: TrialRun): void {
    const place = run.raced ? run.place : null;
    this.result = {
      event: run.event,
      seconds: run.elapsed,
      place,
      racers: run.rivals.length + 1,
      reward: this.progress.record(run.event, run.elapsed, place ?? undefined),
    };
    this.resultTimer = RESULT_SECONDS;
    this.run = null;
  }
}
