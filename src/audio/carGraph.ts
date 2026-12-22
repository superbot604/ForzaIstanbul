import { ENGINE_LOOPS } from './engineLoops';
import { engineGains, loopRate } from './engineMix';
import type { RivalSound } from './rivalSound';
import { SOUND, type SoundState } from './soundModel';

/**
 * Araç seslerinin Web Audio ağı. Gerçek zamanlı bağlamda da (`carAudio.ts`) çevrimdışı bağlamda da
 * (ses denetimi) çalışır: her çağrı zamanı dışarıdan alır.
 *
 * Motor: bütün döngüler aynı anda başlar ve hızları devirle orantılı kalır, böylece ateşleme evreleri
 * kilitli kalır. Lastik, yol ve rüzgâr sürekli çalan döngülerdir; yalnızca düzeyleri ve hızları değişir.
 * Çıkış stereodur: motor ortada, yol ve rüzgâr iki yanda durur; motor, lastik ve çarpmalar sokak yankısı alır.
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
  /** Rakip araçların seslerini uygular; listede olmayan rakipler susar. */
  rivals(sounds: readonly RivalSound[], at: number): void;
}

/** Rakip motorlarında kullanılan döngüler: gazlı takımdan seyrek bir seçki (ses sayısı az kalsın). */
const RIVAL_LOOPS = ENGINE_LOOPS.filter((loop) => loop.load).filter((_, i, all) => i % 2 === 1 || i === all.length - 1);

/** Düzey ve hız değişimlerinin zaman sabiti (sn): kare aralığını örter, tıkırtı yapmaz. */
const SMOOTH = 0.03;

const smoothstep = (value: number) => {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
};

/**
 * Sokak yankısının dürtü yanıtı: birkaç erken yansıma (karşı cephe, yer) ve kısa, boğuk bir kuyruk.
 * Kayıt değildir, sayılardan kurulur; iki kanal ayrı gürültüden geldiği için yankı geniş duyulur.
 */
function streetImpulse(context: BaseAudioContext, random: () => number): AudioBuffer {
  const rate = context.sampleRate;
  const length = Math.floor(SOUND.reverbSeconds * rate);
  const impulse = context.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      // Kuyruk: üstel sönen, tiz tarafı giderek kısılan gürültü.
      const noise = random() * 2 - 1;
      const keep = 0.25 + 0.6 * Math.min(1, t / 0.25);
      smooth = smooth * keep + noise * (1 - keep);
      data[i] = smooth * Math.exp((-6.9 * t) / SOUND.reverbSeconds) * Math.min(1, t / 0.012);
    }
    for (const [delay, level] of [[0.019, 0.5], [0.037, -0.36], [0.058, 0.27], [0.083, -0.2]] as const) {
      const at = Math.floor((delay * (channel === 0 ? 1 : 1.13)) * rate);
      if (at < length) data[at] = data[at]! + level;
    }
  }
  return impulse;
}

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

  // Yankı: motor, lastik ve çarpmalar az miktarda sokak yankısına gider; rüzgâr ve yol gitmez.
  const reverb = context.createConvolver();
  reverb.buffer = streetImpulse(context, random);
  const wet = context.createGain();
  wet.gain.value = SOUND.reverbLevel;
  reverb.connect(wet).connect(output);
  /** Kuru çıkışa ve yankıya birlikte giden bir düğüm. */
  const spaced = () => {
    const bus = context.createGain();
    bus.connect(output);
    bus.connect(reverb);
    return bus;
  };

  const looped = (path: string, target: AudioNode, offset = 0, pan = 0) => {
    const source = context.createBufferSource();
    source.buffer = buffer(path);
    source.loop = true;
    const gain = context.createGain();
    gain.gain.value = 0;
    if (pan === 0) {
      source.connect(gain).connect(target);
    } else {
      const panner = context.createStereoPanner();
      panner.pan.value = pan;
      source.connect(gain).connect(panner).connect(target);
    }
    source.start(start, offset * source.buffer.duration);
    return { source, gain };
  };

  // Motor: gaz kesilince tizler kısılır (egzoz ve emiş sesi yükle açılır).
  const engineTone = context.createBiquadFilter();
  engineTone.type = 'lowpass';
  engineTone.Q.value = 0.5;
  engineTone.frequency.value = SOUND.engineToneClosed;
  engineTone.connect(spaced());
  const engine = ENGINE_LOOPS.map((loop) => {
    const voice = looped(`engine/${loop.file}`, engineTone);
    voice.source.playbackRate.value = loopRate(loop, SOUND.idleRpm);
    return voice;
  });
  // Yol ve rüzgâr iki yandan, aynı kaydın farklı yerlerinden çalar: ses geniş duyulur.
  const road = [looped('fx/road.flac', output, random(), -0.7), looped('fx/road.flac', output, random(), 0.7)];
  const wind = [looped('fx/wind.flac', output, random(), -0.8), looped('fx/wind.flac', output, random(), 0.8)];
  const tires = spaced();
  const squeals = [looped('fx/squeal-1.flac', tires, random(), -0.3), looped('fx/squeal-2.flac', tires, random(), 0.3)];
  const hits = spaced();

  // Rakipler: ilk duyulduklarında kurulur. Her rakibin kendi düzeyi, tiz süzgeci ve yönü vardır.
  const rivalBus = spaced();
  const rivalVoices: { loops: ReturnType<typeof looped>[]; tone: BiquadFilterNode; level: GainNode; pan: StereoPannerNode }[] = [];
  const rivalVoice = (index: number) => {
    return (rivalVoices[index] ??= (() => {
      const level = context.createGain();
      level.gain.value = 0;
      const tone = context.createBiquadFilter();
      tone.type = 'lowpass';
      tone.Q.value = 0.5;
      const pan = context.createStereoPanner();
      tone.connect(level).connect(pan).connect(rivalBus);
      const begin = Math.max(context.currentTime, start);
      const loops = RIVAL_LOOPS.map((loop) => {
        const source = context.createBufferSource();
        source.buffer = buffer(`engine/${loop.file}`);
        source.loop = true;
        const gain = context.createGain();
        gain.gain.value = 0;
        source.connect(gain).connect(tone);
        source.start(begin);
        return { source, gain };
      });
      return { loops, tone, level, pan };
    })());
  };

  return {
    apply(sound, at) {
      const revs = Math.min(1, Math.max(0, (sound.rpm - sound.idleRpm) / (sound.redlineRpm - sound.idleRpm)));
      // Kesicide ateşleme aralıklı kesilir: yük kısa kısa sıfıra iner.
      const cut = sound.limiter && Math.floor(at * SOUND.limiterRate * 2) % 2 === 1;
      const load = cut ? 0 : sound.load;
      const gains = engineGains(ENGINE_LOOPS, sound.rpm, load, revs);
      engine.forEach((voice, i) => {
        voice.source.playbackRate.setTargetAtTime(loopRate(ENGINE_LOOPS[i]!, sound.rpm), at, SMOOTH);
        voice.gain.gain.setTargetAtTime(gains[i]!, at, sound.limiter ? 0.008 : SMOOTH);
      });
      const open = SOUND.engineToneClosed * Math.pow(SOUND.engineToneOpen / SOUND.engineToneClosed, Math.max(load, revs * 0.35));
      engineTone.frequency.setTargetAtTime(open, at, 0.05);

      for (const voice of road) {
        voice.gain.gain.setTargetAtTime(sound.roll * SOUND.rollLevel, at, 0.08);
        voice.source.playbackRate.setTargetAtTime(0.7 + sound.roll * 0.7, at, 0.08);
      }
      for (const voice of wind) {
        voice.gain.gain.setTargetAtTime(sound.wind * SOUND.windLevel, at, 0.1);
        voice.source.playbackRate.setTargetAtTime(0.8 + sound.wind * 0.45, at, 0.1);
      }

      // Lastik tutunmanın sınırına yaklaşınca öter: hafif kaymada ses yoktur, sert kaymada ikinci kayıt eklenir.
      const squeal = smoothstep((sound.skid - SOUND.squealStart) / (SOUND.squealFull - SOUND.squealStart));
      const second = Math.max(0, squeal - 0.5) * 2;
      squeals[0]!.gain.gain.setTargetAtTime(squeal * SOUND.skidLevel, at, 0.06);
      squeals[0]!.source.playbackRate.setTargetAtTime(0.9 + squeal * 0.14, at, 0.1);
      squeals[1]!.gain.gain.setTargetAtTime(second * SOUND.skidLevel * 0.8, at, 0.06);
      squeals[1]!.source.playbackRate.setTargetAtTime(0.82 + squeal * 0.12, at, 0.1);
    },

    rivals(sounds, at) {
      sounds.forEach((sound, index) => {
        const voice = rivalVoice(index);
        const gains = engineGains(RIVAL_LOOPS, sound.rpm, 1, sound.revs);
        voice.loops.forEach((loop, i) => {
          loop.source.playbackRate.setTargetAtTime(loopRate(RIVAL_LOOPS[i]!, sound.rpm) * sound.pitch, at, SMOOTH);
          loop.gain.gain.setTargetAtTime(gains[i]!, at, SMOOTH);
        });
        voice.level.gain.setTargetAtTime(sound.gain * SOUND.rivalLevel, at, 0.05);
        voice.tone.frequency.setTargetAtTime(sound.tone, at, 0.05);
        voice.pan.pan.setTargetAtTime(sound.pan, at, 0.05);
      });
      for (let i = sounds.length; i < rivalVoices.length; i++) rivalVoices[i]?.level.gain.setTargetAtTime(0, at, 0.05);
    },

    hit(strength, at) {
      const tier = HIT_FILES[strength < 0.3 ? 0 : strength < 0.65 ? 1 : 2];
      const source = context.createBufferSource();
      source.buffer = buffer(`fx/${tier[random() < 0.5 ? 0 : 1]}.flac`);
      source.playbackRate.value = 0.92 + random() * 0.16;
      const gain = context.createGain();
      gain.gain.value = (0.3 + strength * 0.7) * SOUND.impactLevel;
      const panner = context.createStereoPanner();
      panner.pan.value = random() * 0.8 - 0.4;
      source.connect(gain).connect(panner).connect(hits);
      source.start(at);
    },
  };
}
