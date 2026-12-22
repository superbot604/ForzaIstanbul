import { createCarGraph, soundFiles, type CarGraph } from './carGraph';
import type { RivalSound } from './rivalSound';
import { SOUND, type SoundState } from './soundModel';

/**
 * Araç sesleri. Motor, lastik, yol, rüzgâr ve çarpma `public/assets/audio/` altındaki gerçek kayıtlardan
 * çalınır (kaynakları `ASSETS.md` içindedir). Tarayıcı sesi ancak kullanıcı bir tuşa bastıktan sonra açar;
 * `unlock` o zaman çağrılır ve kayıtlar o anda yüklenmeye başlar. Yükleme bitene kadar oyun sessizdir.
 */

const MUTE_KEY = 'istanbul-yaris.ses';

export interface CarAudio {
  /** İlk kullanıcı girdisinde çağrılır; ses bağlamını kurar ya da uyandırır. */
  unlock(): void;
  /** Kare başına bir kez çağrılır; `impact` aynı kare içindeki en güçlü çarpmadır. */
  update(sound: SoundState, impact: number, rivals?: readonly RivalSound[]): void;
  /** Sesi açar ya da kapatır; yeni durumu döndürür. */
  toggleMute(): boolean;
  readonly muted: boolean;
  /** Kayıtların durumu: ilk girdiden önce `bekliyor`, sonra `yukleniyor`, sonunda `hazir` ya da `hata`. */
  readonly status: 'bekliyor' | 'yukleniyor' | 'hazir' | 'hata';
}

/** Kayıtları indirip çözer. Anahtar, `assets/audio/` altındaki yoldur. */
export async function loadSounds(context: BaseAudioContext, base: URL): Promise<Map<string, AudioBuffer>> {
  const entries = await Promise.all(
    soundFiles().map(async (path) => {
      const response = await fetch(new URL(path, base));
      if (!response.ok) throw new Error(`Ses indirilemedi: ${path}`);
      return [path, await context.decodeAudioData(await response.arrayBuffer())] as const;
    }),
  );
  return new Map(entries);
}

/** Ana çıkış: düzey ve tepe sınırlayıcı. Sınırlayıcı yalnızca üst üste binen yüksek sesleri tutar. */
export function createMaster(context: BaseAudioContext, level: number): { input: GainNode; gain: GainNode } {
  const input = context.createGain();
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -4;
  limiter.knee.value = 3;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.2;
  const gain = context.createGain();
  gain.gain.value = level;
  input.connect(limiter).connect(gain).connect(context.destination);
  return { input, gain };
}

export function createCarAudio(): CarAudio {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let graph: CarGraph | null = null;
  let failed = false;
  let muted = false;
  try {
    muted = localStorage.getItem(MUTE_KEY) === 'kapali';
  } catch {
    // Kayıt okunamıyorsa ses açık başlar.
  }
  let lastImpact = 0;

  function start(): void {
    const created = new AudioContext();
    context = created;
    const out = createMaster(created, muted ? 0 : SOUND.master);
    master = out.gain;
    loadSounds(created, new URL('assets/audio/', document.baseURI))
      .then((buffers) => {
        graph = createCarGraph(created, buffers, out.input);
      })
      .catch(() => {
        failed = true; // Sesler yüklenemediyse oyun sessiz sürer.
      });
  }

  return {
    get muted() {
      return muted;
    },
    get status() {
      return failed ? 'hata' : graph ? 'hazir' : context ? 'yukleniyor' : 'bekliyor';
    },
    unlock() {
      if (failed) return;
      try {
        if (!context) start();
        else if (context.state === 'suspended') void context.resume();
      } catch {
        failed = true; // Ses kurulamadıysa oyun sessiz sürer.
      }
    },
    update(sound, impact, rivals = []) {
      if (!graph || !context || context.state !== 'running') return;
      const now = context.currentTime;
      graph.apply(sound, now);
      graph.rivals(rivals, now);
      // Art arda adımlara yayılan tek çarpma bir kez çalınır.
      if (impact > 0.02 && now - lastImpact > 0.12) {
        lastImpact = now;
        graph.hit(impact, now);
      }
    },
    toggleMute() {
      muted = !muted;
      try {
        localStorage.setItem(MUTE_KEY, muted ? 'kapali' : 'acik');
      } catch {
        // Kayıt yazılamıyorsa seçim yalnızca bu oturumda geçerlidir.
      }
      if (master && context) master.gain.setTargetAtTime(muted ? 0 : SOUND.master, context.currentTime, 0.03);
      return muted;
    },
  };
}
