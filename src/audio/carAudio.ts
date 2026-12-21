import type { SoundState } from './soundModel';

/**
 * Araç sesleri. Hiçbir ses dosyası kullanılmaz: motor, lastik, rüzgâr ve çarpma Web Audio ile
 * kodla üretilir. Tarayıcı sesi ancak kullanıcı bir tuşa bastıktan sonra açar; `unlock` o zaman çağrılır.
 */

const MUTE_KEY = 'istanbul-yaris.ses';
const MASTER_LEVEL = 0.55;

export interface CarAudio {
  /** İlk kullanıcı girdisinde çağrılır; ses bağlamını kurar ya da uyandırır. */
  unlock(): void;
  /** Kare başına bir kez çağrılır; `impact` aynı kare içindeki en güçlü çarpmadır. */
  update(sound: SoundState, impact: number): void;
  /** Sesi açar ya da kapatır; yeni durumu döndürür. */
  toggleMute(): boolean;
  readonly muted: boolean;
}

interface Graph {
  context: AudioContext;
  master: GainNode;
  engineTones: OscillatorNode[];
  engineFilter: BiquadFilterNode;
  engineGain: GainNode;
  skidFilter: BiquadFilterNode;
  skidGain: GainNode;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
  noise: AudioBuffer;
}

/** Her tonun temel frekansa oranı ve düzeyi: iki testere dişi ve bir alt kare dalga. */
const ENGINE_TONES: { type: OscillatorType; ratio: number; level: number }[] = [
  { type: 'sawtooth', ratio: 1, level: 0.5 },
  { type: 'sawtooth', ratio: 1.503, level: 0.22 },
  { type: 'square', ratio: 0.5, level: 0.38 },
];

function buildGraph(muted: boolean): Graph | null {
  const Context = window.AudioContext;
  if (!Context) return null;
  const context = new Context();
  const master = context.createGain();
  master.gain.value = muted ? 0 : MASTER_LEVEL;
  master.connect(context.destination);

  // İki saniyelik beyaz gürültü: lastik, rüzgâr ve çarpma bundan süzülür.
  const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

  const engineFilter = context.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.Q.value = 1.2;
  const engineGain = context.createGain();
  engineGain.gain.value = 0;
  engineFilter.connect(engineGain).connect(master);
  const engineTones = ENGINE_TONES.map((tone) => {
    const oscillator = context.createOscillator();
    oscillator.type = tone.type;
    const level = context.createGain();
    level.gain.value = tone.level;
    oscillator.connect(level).connect(engineFilter);
    oscillator.start();
    return oscillator;
  });

  const loop = (filter: BiquadFilterNode, gain: GainNode, offset: number) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(master);
    source.start(0, offset);
  };
  const skidFilter = context.createBiquadFilter();
  skidFilter.type = 'bandpass';
  skidFilter.Q.value = 5;
  const skidGain = context.createGain();
  loop(skidFilter, skidGain, 0);
  const windFilter = context.createBiquadFilter();
  windFilter.type = 'lowpass';
  const windGain = context.createGain();
  loop(windFilter, windGain, 1);

  return { context, master, engineTones, engineFilter, engineGain, skidFilter, skidGain, windFilter, windGain, noise };
}

/** Kısa, boğuk bir vuruş: süzülmüş gürültü patlaması ve alçalan bir ton. */
function playImpact(graph: Graph, strength: number): void {
  const { context, master, noise } = graph;
  const now = context.currentTime;
  const length = 0.18 + strength * 0.25;

  const burst = context.createBufferSource();
  burst.buffer = noise;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 500 + strength * 1600;
  const burstGain = context.createGain();
  burstGain.gain.setValueAtTime(0.25 + strength * 0.6, now);
  burstGain.gain.exponentialRampToValueAtTime(0.001, now + length);
  burst.connect(filter).connect(burstGain).connect(master);
  burst.start(now, Math.random());
  burst.stop(now + length);

  const thud = context.createOscillator();
  thud.type = 'sine';
  thud.frequency.setValueAtTime(110, now);
  thud.frequency.exponentialRampToValueAtTime(38, now + length);
  const thudGain = context.createGain();
  thudGain.gain.setValueAtTime(0.3 + strength * 0.5, now);
  thudGain.gain.exponentialRampToValueAtTime(0.001, now + length);
  thud.connect(thudGain).connect(master);
  thud.start(now);
  thud.stop(now + length);
}

export function createCarAudio(): CarAudio {
  let graph: Graph | null = null;
  let failed = false;
  let muted = false;
  try {
    muted = localStorage.getItem(MUTE_KEY) === 'kapali';
  } catch {
    // Kayıt okunamıyorsa ses açık başlar.
  }
  let lastImpact = 0;

  return {
    get muted() {
      return muted;
    },
    unlock() {
      if (failed) return;
      try {
        graph ??= buildGraph(muted);
        if (!graph) failed = true;
        else if (graph.context.state === 'suspended') void graph.context.resume();
      } catch {
        failed = true; // Ses kurulamadıysa oyun sessiz sürer.
      }
    },
    update(sound, impact) {
      if (!graph || graph.context.state !== 'running') return;
      const now = graph.context.currentTime;
      const smooth = 0.04;
      // Ateşleme frekansı: rölantide 45 Hz, tam devirde 250 Hz dolayı.
      const base = 34 + sound.rpm * 215;
      ENGINE_TONES.forEach((tone, i) => graph?.engineTones[i]?.frequency.setTargetAtTime(base * tone.ratio, now, smooth));
      graph.engineFilter.frequency.setTargetAtTime(260 + sound.rpm * 1500 + sound.load * 1900, now, smooth);
      graph.engineGain.gain.setTargetAtTime(0.1 + sound.rpm * 0.1 + sound.load * 0.16, now, smooth);
      graph.skidFilter.frequency.setTargetAtTime(900 + sound.skid * 500, now, smooth);
      graph.skidGain.gain.setTargetAtTime(sound.skid * 0.5, now, 0.06);
      graph.windFilter.frequency.setTargetAtTime(300 + sound.wind * 900, now, 0.1);
      graph.windGain.gain.setTargetAtTime(sound.wind * 0.3, now, 0.1);
      // Art arda adımlara yayılan tek çarpma bir kez çalınır.
      if (impact > 0.02 && now - lastImpact > 0.12) {
        lastImpact = now;
        playImpact(graph, impact);
      }
    },
    toggleMute() {
      muted = !muted;
      try {
        localStorage.setItem(MUTE_KEY, muted ? 'kapali' : 'acik');
      } catch {
        // Kayıt yazılamıyorsa seçim yalnızca bu oturumda geçerlidir.
      }
      if (graph) graph.master.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, graph.context.currentTime, 0.03);
      return muted;
    },
  };
}
