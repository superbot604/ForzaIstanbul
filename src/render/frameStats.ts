/** Kare sürelerinin kayan pencerede özeti. Çizim kitaplığına bağlı değildir. */
export interface FrameSummary {
  /** Ortalama kare süresi (ms) ve ona karşılık gelen kare hızı. */
  averageMs: number;
  fps: number;
  /** Karelerin %99'unun altında kaldığı süre (ms): tek tük takılmaları gösterir. */
  p99Ms: number;
  worstMs: number;
  /** 60 kare/sn bütçesini (16,7 ms) aşan karelerin oranı (0–1). */
  overBudget: number;
}

/** 60 kare/sn için bir karenin bütçesi (ms); küçük ölçüm oynamaları için pay bırakılır. */
export const FRAME_BUDGET_MS = 1000 / 60;
const BUDGET_TOLERANCE_MS = 1.5;

export class FrameStats {
  private readonly samples: Float32Array;
  private count = 0;
  private next = 0;

  /** @param size pencere boyu (kare); 600 kare 60 kare/sn'de 10 saniyedir */
  constructor(size = 600) {
    this.samples = new Float32Array(size);
  }

  add(frameMs: number): void {
    // Sekme arka plandayken gelen dev kareler ölçümü bozmasın.
    if (!(frameMs > 0) || frameMs > 1000) return;
    this.samples[this.next] = frameMs;
    this.next = (this.next + 1) % this.samples.length;
    this.count = Math.min(this.count + 1, this.samples.length);
  }

  summary(): FrameSummary {
    if (this.count === 0) return { averageMs: 0, fps: 0, p99Ms: 0, worstMs: 0, overBudget: 0 };
    const sorted = Array.from(this.samples.subarray(0, this.count)).sort((a, b) => a - b);
    const total = sorted.reduce((sum, value) => sum + value, 0);
    const averageMs = total / this.count;
    return {
      averageMs,
      fps: 1000 / averageMs,
      p99Ms: sorted[Math.min(this.count - 1, Math.floor(this.count * 0.99))]!,
      worstMs: sorted[this.count - 1]!,
      overBudget: sorted.filter((value) => value > FRAME_BUDGET_MS + BUDGET_TOLERANCE_MS).length / this.count,
    };
  }
}

export interface RenderLoad {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  tiles: number;
}

const thousands = (value: number) => Math.round(value).toLocaleString('tr-TR');

/** Ölçüm panelinin metni. */
export function formatStats(frames: FrameSummary, load: RenderLoad): string {
  const verdict = frames.fps >= 59 && frames.overBudget < 0.02 ? 'bütçe içinde' : 'bütçe aşılıyor';
  return [
    `Kare: ort. ${frames.averageMs.toFixed(1)} ms (${frames.fps.toFixed(0)} kare/sn)`,
    `%99: ${frames.p99Ms.toFixed(1)} ms · en uzun: ${frames.worstMs.toFixed(1)} ms`,
    `60 kare/sn bütçesi: ${verdict} (aşan kare %${(frames.overBudget * 100).toFixed(1)})`,
    `Çizim çağrısı: ${thousands(load.drawCalls)} · üçgen: ${thousands(load.triangles)}`,
    `Geometri: ${thousands(load.geometries)} · doku: ${thousands(load.textures)} · karo: ${load.tiles}`,
  ].join('\n');
}
