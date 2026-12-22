import type { EngineLoop } from './engineLoops';
import { SOUND } from './soundModel';

/**
 * Motor döngülerinin devre ve yüke göre karışımı. Ses üretmez; tarayıcıya dokunmaz, Node'da test edilir.
 *
 * Her döngü kendi devrinde kaydedilmiştir ve çalma hızıyla istenen devre getirilir. İstenen devrin iki
 * yanındaki döngüler arasında geçiş yapılır; gazlı ve gazsız takımlar yüke göre karışır.
 */

/** Döngünün istenen devirde çalması için gereken hız çarpanı. */
export function loopRate(loop: EngineLoop, rpm: number): number {
  return rpm / loop.rpm;
}

/** Her döngünün düzeyi (tablodaki sırayla). `load` 0..1, `revs` rölantiden kesiciye 0..1. */
export function engineGains(loops: readonly EngineLoop[], rpm: number, load: number, revs: number): number[] {
  const gains = loops.map(() => 0);
  const level = SOUND.engineIdleLevel + (SOUND.engineTopLevel - SOUND.engineIdleLevel) * Math.min(1, Math.max(0, revs));
  const clamped = Math.min(1, Math.max(0, load));
  for (const loaded of [true, false]) {
    const set = loops
      .map((loop, index) => ({ loop, index }))
      .filter((entry) => entry.loop.load === loaded)
      .sort((a, b) => a.loop.rpm - b.loop.rpm);
    if (set.length === 0) continue;
    // Yük karışımı eşit güçlüdür: iki takım birbirinden bağımsız kayıtlardır.
    const share = loaded ? Math.sqrt(clamped) : Math.sqrt(1 - clamped) * SOUND.engineOffLevel;
    let upper = set.findIndex((entry) => entry.loop.rpm >= rpm);
    if (upper === -1) upper = set.length;
    const high = set[Math.min(upper, set.length - 1)]!;
    const low = set[Math.max(upper - 1, 0)]!;
    if (high === low) {
      gains[high.index] = level * share;
      continue;
    }
    // Geçiş devrin logaritmasında yapılır: kulağın duyduğu perde aralığı eşit bölünür.
    const t = Math.log(rpm / low.loop.rpm) / Math.log(high.loop.rpm / low.loop.rpm);
    gains[low.index] = level * share * Math.pow(1 - t, SOUND.crossfadePower);
    gains[high.index] = level * share * Math.pow(t, SOUND.crossfadePower);
  }
  return gains;
}
