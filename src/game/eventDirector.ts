/**
 * Serbest dolaşım ile etkinlikler arasındaki geçişi yönetir: yakındaki etkinliği bulur, denemeyi
 * başlatır, bitirir ve en iyi süreleri saklar. Three.js içe aktarmaz; Node'da test edilir.
 */
import type { EventPose, MapEvent } from '../map/eventFormat';
import { TrialRun, type GroundPoint, type Medal } from './timeTrial';

/** Etkinliğe bu kadar yaklaşınca başlatma önerilir (m). */
export const EVENT_RADIUS = 14;
/** Sonuç ekranı kendiliğinden bu kadar sonra kapanır (s). */
const RESULT_SECONDS = 8;

/** En iyi sürelerin saklandığı yer; tarayıcıda `localStorage`, testte bellek. */
export interface BestTimes {
  get(eventId: string): number | null;
  set(eventId: string, seconds: number): void;
}

export interface DirectorInput {
  position: GroundPoint;
  /** Başlat / onayla tuşuna bu adımda basıldı. */
  confirm: boolean;
  /** Vazgeç tuşuna bu adımda basıldı. */
  cancel: boolean;
}

export interface TrialResult {
  event: MapEvent;
  seconds: number;
  medal: Medal | null;
  /** Önceki en iyi süre; ilk denemede `null`. */
  previousBest: number | null;
  /** Bu deneme yeni en iyi süre mi? */
  record: boolean;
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
  private resultTimer = 0;
  private readonly bests: BestTimes;

  constructor(events: readonly MapEvent[], bests: BestTimes) {
    this.events = events;
    this.bests = bests;
  }

  best(eventId: string): number | null {
    return this.bests.get(eventId);
  }

  /** Geri sayım sürerken araç yerinde tutulur. */
  get holding(): boolean {
    return this.run?.holding ?? false;
  }

  /** Bir sabit adım ilerletir; dünyaya uygulanacak komutları döndürür. */
  update(dt: number, input: DirectorInput): DirectorCommand[] {
    const commands: DirectorCommand[] = [];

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
      if (this.run.update(dt, input.position)) {
        const finished = this.run.phase === 'finished';
        commands.push({ type: 'gate', finished });
        if (finished) this.finish(this.run);
      }
      return commands;
    }

    this.nearby = null;
    let nearest = EVENT_RADIUS;
    for (const event of this.events) {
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
    const event = this.events.find((item) => item.id === eventId);
    if (event) this.start(event, commands);
    return commands;
  }

  private start(event: MapEvent, commands: DirectorCommand[]): void {
    this.result = null;
    this.nearby = null;
    this.run = new TrialRun(event);
    commands.push({ type: 'place', pose: event.start });
  }

  private finish(run: TrialRun): void {
    const previousBest = this.bests.get(run.event.id);
    const record = previousBest === null || run.elapsed < previousBest;
    if (record) this.bests.set(run.event.id, run.elapsed);
    this.result = { event: run.event, seconds: run.elapsed, medal: run.medal, previousBest, record };
    this.resultTimer = RESULT_SECONDS;
    this.run = null;
  }
}
