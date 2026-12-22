import { createMaster, loadSounds } from '../../src/audio/carAudio';
import { createCarGraph } from '../../src/audio/carGraph';
import { SOUND, SoundModel } from '../../src/audio/soundModel';

/**
 * Yazılı senaryo: rölanti, tam gaz hızlanma, gazı bırakma, el freniyle kayma, çarpma ve duruş.
 * Fizik yoktur; hız basit bir ivme eğrisiyle ilerler ve ses modeli devri hızdan tahmin eder.
 */
const RATE = 44100;
const STEP = 1 / 60;
const TOP = 68;

interface Phase {
  name: string;
  seconds: number;
  throttle: number;
  brake?: number;
  handbrake?: boolean;
  lateral?: number;
  crash?: number;
}

const SCRIPT: Phase[] = [
  { name: 'rölanti', seconds: 2, throttle: 0 },
  { name: 'tam gaz', seconds: 11, throttle: 1 },
  { name: 'gaz bırakıldı', seconds: 3, throttle: 0 },
  { name: 'yarım gaz', seconds: 3, throttle: 0.5 },
  { name: 'el freniyle kayma', seconds: 2.5, throttle: 0, handbrake: true, lateral: 8 },
  { name: 'hafif çarpma', seconds: 1, throttle: 0, crash: 3 },
  { name: 'tam gaz', seconds: 4, throttle: 1 },
  { name: 'sert çarpma', seconds: 1.5, throttle: 0, crash: 12 },
  { name: 'fren ve duruş', seconds: 4, throttle: 0, brake: 14 },
];

function wav(channels: Float32Array[]): string {
  const frames = channels[0]!.length;
  const bytes = new DataView(new ArrayBuffer(44 + frames * channels.length * 2));
  const text = (offset: number, value: string) => [...value].forEach((c, i) => bytes.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  bytes.setUint32(4, 36 + frames * channels.length * 2, true);
  text(8, 'WAVEfmt ');
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, channels.length, true);
  bytes.setUint32(24, RATE, true);
  bytes.setUint32(28, RATE * channels.length * 2, true);
  bytes.setUint16(32, channels.length * 2, true);
  bytes.setUint16(34, 16, true);
  text(36, 'data');
  bytes.setUint32(40, frames * channels.length * 2, true);
  for (let i = 0; i < frames; i++) {
    channels.forEach((channel, c) => {
      const sample = Math.max(-1, Math.min(1, channel[i]!));
      bytes.setInt16(44 + (i * channels.length + c) * 2, Math.round(sample * 32767), true);
    });
  }
  let binary = '';
  const raw = new Uint8Array(bytes.buffer);
  for (let i = 0; i < raw.length; i += 0x8000) binary += String.fromCharCode(...raw.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function render() {
  const total = SCRIPT.reduce((sum, phase) => sum + phase.seconds, 0);
  const context = new OfflineAudioContext(1, Math.ceil(total * RATE), RATE);
  const buffers = await loadSounds(context, new URL('/assets/audio/', location.href));
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const graph = createCarGraph(context, buffers, createMaster(context, SOUND.master).input, random);

  const model = new SoundModel();
  const marks: string[] = [];
  let time = 0.05;
  let speed = 0;
  for (const phase of SCRIPT) {
    marks.push(`${time.toFixed(2)} sn: ${phase.name}`);
    let crashed = false;
    let lastGear = 0;
    for (let t = 0; t < phase.seconds; t += STEP, time += STEP) {
      if (phase.crash && !crashed && t > 0.3) {
        speed = Math.max(0, speed - phase.crash);
        crashed = true;
      } else if (phase.brake) {
        speed = Math.max(0, speed - phase.brake * STEP);
      } else {
        // Hızlanma azami hıza yaklaştıkça azalır; gazsızken araç yavaşça yavaşlar.
        speed += (phase.throttle * 9 * (1 - (speed / TOP) ** 2) - 0.6 - (phase.handbrake ? 5 : 0)) * STEP;
        speed = Math.max(0, speed);
      }
      const lateral = phase.lateral && speed > 4 ? phase.lateral : 0;
      const state = model.update(STEP, {
        forwardSpeed: speed,
        lateralSpeed: lateral,
        velocity: { x: lateral, y: 0, z: speed },
        throttle: phase.throttle,
        handbrake: phase.handbrake ?? false,
        grounded: true,
        topSpeed: TOP,
      });
      if (state.gear !== lastGear) {
        marks.push(`  ${time.toFixed(2)} sn: ${state.gear}. vites, ${Math.round(state.rpm)} d/dk, ${Math.round(speed * 3.6)} km/sa`);
        lastGear = state.gear;
      }
      graph.apply(state, time);
      if (state.impact > 0.02) graph.hit(state.impact, time);
    }
  }
  const result = await context.startRendering();
  return { wav: wav([result.getChannelData(0)]), marks };
}

declare global {
  // eslint-disable-next-line no-var
  var rendered: { wav?: string; marks?: string[]; error?: string } | undefined;
}
render().then(
  (result) => (globalThis.rendered = result),
  (error) => (globalThis.rendered = { error: String(error) }),
);
