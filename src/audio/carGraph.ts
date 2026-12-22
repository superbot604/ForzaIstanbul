import { ENGINE_LOOPS } from './engineLoops';
import { engineGains, loopRate } from './engineMix';
import { SOUND, type SoundState } from './soundModel';

/**
 * Araç seslerinin Web Audio ağı. Gerçek zamanlı bağlamda da (`carAudio.ts`) çevrimdışı bağlamda da
 * (ses denetimi) çalışır: her çağrı zamanı dışarıdan alır.
 *
 * Motor: bütün döngüler aynı anda başlar ve hızları devirle orantılı kalır, böylece ateşleme evreleri
 * kilitli kalır. Lastik, yol ve rüzgâr sürekli çalan döngülerdir; yalnızca düzeyleri ve hızları değişir.
 */

export const LOOP_FILES = ['road', 'wind', 'squeal-1', 'squeal-2'] as const;
/** Çarpma kayıtları, hafiften serte; her kademede iki çeşit vardır. */
export const HIT_FILES = [
  ['hit-soft-1', 'hit-soft-2'],
  ['hit-mid-1', 'hit-mid-2'],
  ['hit-hard-1', 'hit-hard-2'],
] as const;

/** Yüklenecek bütün dosyalar, `assets/audio/` altındaki yollarıyla. */
export function soundFiles(): string[] {
  return [
    ...ENGINE_LOOPS.map((loop) => `engine/${loop.file}`),
    ...LOOP_FILES.map((name) => `fx/${name}.flac`),
    ...HIT_FILES.flat().map((name) => `fx/${name}.flac`),
  ];
}

export interface CarGraph {
  /** Ses durumunu `at` anından başlayarak uygular. */
  apply(sound: SoundState, at: number): void;
  /** `strength` (0..1) şiddetinde bir çarpma çalar. */
  hit(strength: number, at: number): void;
}

/** Düzey ve hız değişimlerinin zaman sabiti (sn): kare aralığını örter, tıkırtı yapmaz. */
const SMOOTH = 0.03;

export function createCarGraph(
  context: BaseAudioContext,
  buffers: ReadonlyMap<string, AudioBuffer>,
  output: AudioNode,
  random: () => number = Math.random,
): CarGraph {
  const buffer = (path: string) => {
    const found = buffers.get(path);
    if (!found) throw new Error(`Ses yüklenmedi: ${path}`);
    return found;
  };
  const start = context.currentTime + 0.02;

  const looped = (path: string, offset = 0) => {
    const source = context.createBufferSource();
    source.buffer = buffer(path);
    source.loop = true;
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(output);
    source.start(start, offset * source.buffer.duration);
    return { source, gain };
  };

  const engine = ENGINE_LOOPS.map((loop) => {
    const voice = looped(`engine/${loop.file}`);
    voice.source.playbackRate.value = loopRate(loop, SOUND.idleRpm);
    return voice;
  });
  const road = looped('fx/road.flac', random());
  const wind = looped('fx/wind.flac', random());
  const squeals = [looped('fx/squeal-1.flac', random()), looped('fx/squeal-2.flac', random())];

  return {
    apply(sound, at) {
      const revs = (sound.rpm - sound.idleRpm) / (sound.redlineRpm - sound.idleRpm);
      // Kesicide ateşleme aralıklı kesilir: yük kısa kısa sıfıra iner.
      const cut = sound.limiter && Math.floor(at * SOUND.limiterRate * 2) % 2 === 1;
      const gains = engineGains(ENGINE_LOOPS, sound.rpm, cut ? 0 : sound.load, revs);
      engine.forEach((voice, i) => {
        voice.source.playbackRate.setTargetAtTime(loopRate(ENGINE_LOOPS[i]!, sound.rpm), at, SMOOTH);
        voice.gain.gain.setTargetAtTime(gains[i]!, at, sound.limiter ? 0.008 : SMOOTH);
      });

      road.gain.gain.setTargetAtTime(sound.roll * SOUND.rollLevel, at, 0.08);
      road.source.playbackRate.setTargetAtTime(0.7 + sound.roll * 0.7, at, 0.08);
      wind.gain.gain.setTargetAtTime(sound.wind * SOUND.windLevel, at, 0.1);
      wind.source.playbackRate.setTargetAtTime(0.8 + sound.wind * 0.45, at, 0.1);

      // Hafif kaymada tek kayıt, sert kaymada ikisi birden: çığlık kalınlaşır.
      const first = Math.pow(sound.skid, 0.7);
      const second = Math.max(0, sound.skid - 0.45) / 0.55;
      squeals[0]!.gain.gain.setTargetAtTime(first * SOUND.skidLevel, at, 0.05);
      squeals[0]!.source.playbackRate.setTargetAtTime(0.92 + sound.skid * 0.12, at, 0.08);
      squeals[1]!.gain.gain.setTargetAtTime(second * SOUND.skidLevel * 0.8, at, 0.05);
      squeals[1]!.source.playbackRate.setTargetAtTime(0.84 + sound.skid * 0.1, at, 0.08);
    },

    hit(strength, at) {
      const tier = HIT_FILES[strength < 0.3 ? 0 : strength < 0.65 ? 1 : 2];
      const source = context.createBufferSource();
      source.buffer = buffer(`fx/${tier[random() < 0.5 ? 0 : 1]}.flac`);
      source.playbackRate.value = 0.92 + random() * 0.16;
      const gain = context.createGain();
      gain.gain.value = (0.3 + strength * 0.7) * SOUND.impactLevel;
      source.connect(gain).connect(output);
      source.start(at);
    },
  };
}
