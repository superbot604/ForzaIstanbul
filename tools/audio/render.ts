import { createMaster, loadSounds } from '../../src/audio/carAudio';
import { createCarGraph } from '../../src/audio/carGraph';
import { RivalSoundModel, type SoundSource } from '../../src/audio/rivalSound';
import { SOUND, SoundModel } from '../../src/audio/soundModel';
import { NEUTRAL_INPUT, type DriveInput } from '../../src/input/input';
import { createPhysicsWorld, initPhysics, RAPIER } from '../../src/physics/world';
import { Vehicle } from '../../src/vehicle/vehicle';
import { SPAWN } from '../../src/world/trackLayout';

/**
 * Yazılı senaryo: rölanti, tam gaz hızlanma, gazı bırakma, viraj, el freniyle kayma, çarpma ve duruş.
 * Oyunun kendi sürüş fiziği düz bir zeminde çalışır; ses, oyundaki gibi fiziğin devir, vites ve lastik
 * kaymasını okur. Çarpma, hız bir adımda düşürülerek taklit edilir. Rakip, sabit hızla giden tek bir araçtır.
 */
const RATE = 44100;
const STEP = 1 / 60;

interface Phase {
  name: string;
  seconds: number;
  input: Partial<DriveInput>;
  /** Bölümün başında bir adımda kaybedilen hız (m/sn). */
  crash?: number;
  /** Araç durunca bölüm biter. */
  untilStopped?: boolean;
  /** Bu bölümde bir rakip arkadan gelip soldan geçer. */
  rival?: boolean;
}

const SCRIPT: Phase[] = [
  { name: 'rölanti', seconds: 2, input: {} },
  { name: 'tam gaz', seconds: 13, input: { throttle: 1 } },
  { name: 'gaz bırakıldı, rakip soldan geçiyor', seconds: 3, input: {}, rival: true },
  { name: 'yarım gaz', seconds: 3, input: { throttle: 0.5 }, rival: true },
  { name: 'fren', seconds: 2.2, input: { brake: 1 } },
  { name: 'gazla viraj', seconds: 5, input: { throttle: 1, steer: 0.45 } },
  { name: 'el freniyle kayma', seconds: 2, input: { steer: 0.8, handbrake: true } },
  { name: 'tam gaz', seconds: 5, input: { throttle: 1 } },
  { name: 'hafif çarpma', seconds: 1.5, input: { throttle: 1 }, crash: 3 },
  { name: 'sert çarpma', seconds: 1.5, input: {}, crash: 12 },
  { name: 'fren ve duruş', seconds: 6, input: { brake: 1 }, untilStopped: true },
  { name: 'rölanti', seconds: 1.5, input: {} },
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
  await initPhysics();
  const world = createPhysicsWorld(STEP);
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 1, 5000).setTranslation(0, -1, 0).setFriction(1));
  const vehicle = new Vehicle(world, SPAWN);
  for (let i = 0; i < 60; i++) {
    vehicle.update(NEUTRAL_INPUT, STEP);
    world.step();
  }

  const total = SCRIPT.reduce((sum, phase) => sum + phase.seconds, 0) + 0.1;
  const context = new OfflineAudioContext(2, Math.ceil(total * RATE), RATE);
  const buffers = await loadSounds(context, new URL('/assets/audio/', location.href));
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const graph = createCarGraph(context, buffers, createMaster(context, SOUND.master).input, random);

  const model = new SoundModel();
  const rivalModel = new RivalSoundModel();
  let rival: SoundSource | null = null;
  const marks: string[] = [];
  const log: string[] = ['t,rpm,gear,throttle,shifting,limiter,slip,kmh,load,skid'];
  let time = 0.05;
  let lastGear = 0;
  for (const phase of SCRIPT) {
    marks.push(`${time.toFixed(2)} sn: ${phase.name}`);
    if (phase.crash) {
      const v = vehicle.body.linvel();
      const speed = Math.hypot(v.x, v.z) || 1;
      const keep = Math.max(0, speed - phase.crash) / speed;
      vehicle.body.setLinvel({ x: v.x * keep, y: v.y, z: v.z * keep }, true);
    }
    for (let t = 0; t < phase.seconds; t += STEP, time += STEP) {
      const stopped = phase.untilStopped && vehicle.speedKmh() < 1;
      vehicle.update({ ...NEUTRAL_INPUT, ...(stopped ? {} : phase.input) }, STEP);
      world.step();
      const velocity = vehicle.body.linvel();
      const yaw = vehicle.heading();
      const engine = vehicle.engine();
      const state = model.update(STEP, {
        engine,
        slip: vehicle.slip(),
        forwardSpeed: vehicle.forwardSpeed(),
        lateralSpeed: velocity.x * Math.cos(yaw) - velocity.z * Math.sin(yaw),
        velocity,
        throttle: phase.input.throttle ?? 0,
        handbrake: phase.input.handbrake ?? false,
        grounded: vehicle.grounded(),
        topSpeed: vehicle.tuning.topSpeed,
      });
      if (state.gear !== lastGear) {
        marks.push(`  ${time.toFixed(2)} sn: ${state.gear}. vites, ${Math.round(state.rpm)} d/dk, ${Math.round(vehicle.speedKmh())} km/sa`);
        lastGear = state.gear;
      }
      log.push(
        [time.toFixed(3), Math.round(engine.rpm), engine.gear, engine.throttle.toFixed(2), +engine.shifting, +engine.limiter,
          vehicle.slip().toFixed(3), vehicle.speedKmh().toFixed(1), state.load.toFixed(2), state.skid.toFixed(2)].join(','),
      );
      graph.apply(state, time);
      // Rakip 45 m arkadan başlar, oyuncudan 15 m/sn hızlı gider ve 3 m soldan geçer.
      const here = vehicle.body.translation();
      if (phase.rival) {
        rival ??= { x: here.x + 3, z: here.z - 45, yaw: 0, speed: vehicle.forwardSpeed() + 15 };
        rival.z += rival.speed * STEP;
        const listener = { x: here.x, z: here.z, yaw, speed: vehicle.forwardSpeed() };
        graph.rivals(rivalModel.update(STEP, listener, [rival], vehicle.tuning.topSpeed), time);
      } else {
        graph.rivals([], time);
      }
      if (state.impact > 0.02) graph.hit(state.impact, time);
    }
  }
  const result = await context.startRendering();
  return { wav: wav([result.getChannelData(0), result.getChannelData(1)]), marks, log: log.join('\n') };
}

declare global {
  // eslint-disable-next-line no-var
  var rendered: { wav?: string; marks?: string[]; log?: string; error?: string } | undefined;
}
render().then(
  (result) => (globalThis.rendered = result),
  (error) => (globalThis.rendered = { error: String(error) }),
);
