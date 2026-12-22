import { describe, expect, it } from 'vitest';
import { ENGINE_LOOPS } from '../src/audio/engineLoops';
import { engineGains, loopRate } from '../src/audio/engineMix';
import { RivalSoundModel, type SoundSource } from '../src/audio/rivalSound';
import { SOUND, SoundModel, type EngineInput, type SoundInput } from '../src/audio/soundModel';

const DT = 1 / 60;
const TOP = 60;

function input(overrides: Partial<SoundInput> = {}): SoundInput {
  const forwardSpeed = overrides.forwardSpeed ?? 0;
  return {
    forwardSpeed,
    lateralSpeed: 0,
    velocity: { x: 0, y: 0, z: forwardSpeed },
    throttle: 0,
    handbrake: false,
    grounded: true,
    topSpeed: TOP,
    ...overrides,
  };
}

function settle(model: SoundModel, value: SoundInput, steps = 180) {
  let state = model.update(DT, value);
  for (let i = 1; i < steps; i++) state = model.update(DT, value);
  return state;
}

describe('ses modeli: devir tahmini', () => {
  it('dururken rölantide bekler, gaza basınca kalkış devrine çıkar', () => {
    const model = new SoundModel();
    const idle = settle(model, input());
    expect(idle.rpm).toBeCloseTo(SOUND.idleRpm, 0);
    expect(idle.load).toBeCloseTo(0, 2);
    expect(idle.gear).toBe(1);
    const revved = settle(model, input({ throttle: 1 }));
    expect(revved.rpm).toBeCloseTo(SOUND.launchRpm, 0);
    expect(revved.load).toBeCloseTo(1, 2);
    expect(revved.limiter).toBe(false);
  });

  it('tam gazda hızlanırken her vitesi sırayla geçer, değişimde gaz kesilir ve devir düşer', () => {
    const model = new SoundModel();
    let gear = 1;
    let shifts = 0;
    let cuts = 0;
    let peak = 0;
    for (let speed = 0; speed <= TOP; speed += 0.03) {
      const state = model.update(DT, input({ forwardSpeed: speed, throttle: 1 }));
      if (state.gear !== gear) {
        expect(state.gear).toBe(gear + 1);
        expect(state.shifting).toBe(true);
        // Değişimden hemen önceki devir büyütme devrine yakındır.
        expect(peak).toBeGreaterThan(SOUND.shiftUpFull * 0.9);
        gear = state.gear;
        shifts++;
        peak = 0;
      }
      if (state.shifting && state.load < 0.5) cuts++;
      peak = Math.max(peak, state.rpm);
      expect(state.rpm).toBeLessThanOrEqual(SOUND.redlineRpm);
      expect(state.rpm).toBeGreaterThanOrEqual(SOUND.idleRpm - 1);
    }
    expect(shifts).toBe(SOUND.gearTops.length - 1);
    expect(cuts).toBeGreaterThan(0);
  });

  it('sabit hızda vites oynamaz', () => {
    const model = new SoundModel();
    for (const throttle of [0, 0.5, 1]) {
      for (let speed = 5; speed < TOP; speed += 3.7) {
        settle(model, input({ forwardSpeed: speed, throttle }), 240);
        const gear = model.update(DT, input({ forwardSpeed: speed, throttle })).gear;
        for (let i = 0; i < 240; i++) {
          const wobble = speed + (i % 2 ? 0.3 : -0.3);
          expect(model.update(DT, input({ forwardSpeed: wobble, throttle })).gear).toBe(gear);
        }
      }
    }
  });

  it('gaza basınca vites küçültür, sert frende birden çok vites atlar', () => {
    const model = new SoundModel();
    const cruising = settle(model, input({ forwardSpeed: 25 }));
    const kicked = settle(model, input({ forwardSpeed: 25, throttle: 1 }));
    expect(kicked.gear).toBeLessThan(cruising.gear);
    expect(kicked.rpm).toBeGreaterThan(cruising.rpm);

    settle(model, input({ forwardSpeed: TOP * 0.9, throttle: 1 }), 600);
    const fast = model.update(DT, input({ forwardSpeed: TOP * 0.9 })).gear;
    const slow = settle(model, input({ forwardSpeed: 4 }), 40).gear;
    expect(fast - slow).toBeGreaterThanOrEqual(3);
  });

  it('havada gaz motoru kesiciye kadar döndürür', () => {
    const model = new SoundModel();
    const state = settle(model, input({ forwardSpeed: 20, throttle: 1, grounded: false }), 240);
    expect(state.rpm).toBeCloseTo(SOUND.redlineRpm, 0);
    expect(state.limiter).toBe(true);
  });

  it('geri giderken geri vitesi gösterir', () => {
    const model = new SoundModel();
    expect(model.update(DT, input({ forwardSpeed: -4 })).gear).toBe(-1);
  });
});

describe('ses modeli: fizikten gelen motor', () => {
  const engine: EngineInput = {
    rpm: 5120,
    idleRpm: 900,
    redlineRpm: 7500,
    gear: 3,
    throttle: 1,
    shifting: false,
    limiter: false,
  };

  it('devir ve vitesi olduğu gibi alır, kendi tahminini yapmaz', () => {
    const model = new SoundModel();
    const state = settle(model, input({ forwardSpeed: 2, engine }));
    expect(state.rpm).toBe(5120);
    expect(state.gear).toBe(3);
    expect(state.redlineRpm).toBe(7500);
    expect(state.load).toBeCloseTo(1, 2);
    const cut = settle(model, input({ forwardSpeed: 2, engine: { ...engine, throttle: 0, shifting: true, limiter: true } }));
    expect(cut.load).toBeCloseTo(0, 2);
    expect(cut.shifting).toBe(true);
    expect(cut.limiter).toBe(true);
  });

  it('lastik kaymasını fizikten alır, yanal hıza bakmaz', () => {
    const model = new SoundModel();
    const gripping = model.update(DT, input({ forwardSpeed: 20, lateralSpeed: 9, slip: 0 }));
    expect(gripping.skid).toBe(0);
    const spinning = model.update(DT, input({ forwardSpeed: 20, slip: 0.8 }));
    expect(spinning.skid).toBeCloseTo(0.8, 5);
    expect(model.update(DT, input({ forwardSpeed: 20, slip: 0.8, grounded: false })).skid).toBe(0);
  });
});

describe('ses modeli: lastik, yol, rüzgâr, çarpma', () => {
  it('yana kayınca ve el freninde lastik sesi verir, havada vermez', () => {
    const model = new SoundModel();
    const straight = model.update(DT, input({ forwardSpeed: 30 }));
    expect(straight.skid).toBe(0);
    const sliding = model.update(DT, input({ forwardSpeed: 20, lateralSpeed: -7, velocity: { x: 7, y: 0, z: 20 } }));
    expect(sliding.skid).toBeGreaterThan(0.5);
    const handbrake = model.update(DT, input({ forwardSpeed: 20, handbrake: true }));
    expect(handbrake.skid).toBeGreaterThan(0.5);
    const air = model.update(DT, input({ forwardSpeed: 20, lateralSpeed: 9, grounded: false }));
    expect(air.skid).toBe(0);
  });

  it('ani hız değişimini çarpma sayar, frenlemeyi ve yeniden yerleştirmeyi saymaz', () => {
    const model = new SoundModel();
    model.update(DT, input({ forwardSpeed: 30 }));
    // Sert fren: 15 m/sn² bir adımda 0,25 m/sn eder.
    expect(model.update(DT, input({ forwardSpeed: 29.75 })).impact).toBe(0);
    const crash = model.update(DT, input({ forwardSpeed: 20 }));
    expect(crash.impact).toBeGreaterThan(0.8);
    model.update(DT, input({ forwardSpeed: 30 }));
    model.reset();
    expect(model.update(DT, input({ forwardSpeed: 0 })).impact).toBe(0);
  });

  it('rüzgâr ve yol uğultusu hızla artar, havada yol sesi kesilir', () => {
    const model = new SoundModel();
    const slow = model.update(DT, input({ forwardSpeed: 10 }));
    const fast = model.update(DT, input({ forwardSpeed: 50 }));
    expect(slow.wind).toBeLessThan(0.05);
    expect(fast.wind).toBeGreaterThan(0.6);
    expect(fast.roll).toBeGreaterThan(slow.roll);
    expect(model.update(DT, input({ forwardSpeed: 50, grounded: false })).roll).toBe(0);
  });
});

describe('motor karışımı', () => {
  const power = (gains: number[]) => gains.reduce((sum, gain) => sum + gain * gain, 0);

  it('tabloda gazlı ve gazsız takımlar rölantiden kesiciye kadar uzanır', () => {
    for (const load of [true, false]) {
      const rpms = ENGINE_LOOPS.filter((loop) => loop.load === load).map((loop) => loop.rpm);
      expect(rpms.length).toBeGreaterThanOrEqual(4);
      expect(Math.min(...rpms)).toBeLessThan(1400);
      expect(Math.max(...rpms)).toBeGreaterThan(6000);
      // Komşu döngüler arasında perde en çok iki katına çıkar: daha fazlası yapay duyulur.
      const sorted = [...rpms].sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) expect(sorted[i]! / sorted[i - 1]!).toBeLessThan(2.4);
    }
  });

  it('her devirde en çok iki gazlı ve iki gazsız döngü duyulur, komşu devirlerdekiler', () => {
    for (let rpm = 700; rpm <= 7600; rpm += 50) {
      const gains = engineGains(ENGINE_LOOPS, rpm, 0.5, 0.5);
      for (const load of [true, false]) {
        const active = ENGINE_LOOPS.filter((loop, i) => loop.load === load && gains[i]! > 0);
        expect(active.length).toBeGreaterThanOrEqual(1);
        expect(active.length).toBeLessThanOrEqual(2);
        for (const loop of active) {
          const rate = loopRate(loop, rpm);
          expect(rate).toBeGreaterThan(0.4);
          expect(rate).toBeLessThan(2.4);
        }
      }
    }
  });

  it('tam gazda yalnızca gazlı, gazsızken yalnızca gazsız kayıtlar duyulur', () => {
    const full = engineGains(ENGINE_LOOPS, 4000, 1, 0.5);
    const none = engineGains(ENGINE_LOOPS, 4000, 0, 0.5);
    ENGINE_LOOPS.forEach((loop, i) => {
      if (loop.load) expect(none[i]).toBe(0);
      else expect(full[i]).toBe(0);
    });
    expect(power(full)).toBeGreaterThan(power(none));
  });

  it('devir değişirken düzey sıçramaz, devirle birlikte yükselir', () => {
    let previous = power(engineGains(ENGINE_LOOPS, 900, 1, 0));
    for (let rpm = 910; rpm <= 7200; rpm += 10) {
      const now = power(engineGains(ENGINE_LOOPS, rpm, 1, (rpm - 900) / 6300));
      expect(Math.abs(now - previous)).toBeLessThan(0.03);
      previous = now;
    }
    expect(power(engineGains(ENGINE_LOOPS, 7000, 1, 1))).toBeGreaterThan(power(engineGains(ENGINE_LOOPS, 1000, 1, 0)));
  });
});

describe('rakip sesleri', () => {
  const listener: SoundSource = { x: 0, z: 0, yaw: 0, speed: 30 };
  const at = (x: number, z: number, speed = 30): SoundSource => ({ x, z, yaw: 0, speed });
  const hear = (rival: SoundSource, from: SoundSource = listener) => {
    const model = new RivalSoundModel();
    let sound = model.update(DT, from, [rival], TOP)[0]!;
    for (let i = 0; i < 60; i++) sound = model.update(DT, from, [rival], TOP)[0]!;
    return sound;
  };

  it('yakındaki rakip yüksek ve parlak, uzaktaki kısık ve boğuk duyulur; menzil dışındaki duyulmaz', () => {
    const near = hear(at(0, 6));
    const far = hear(at(0, 80));
    expect(near.gain).toBeGreaterThan(far.gain * 3);
    expect(near.tone).toBeGreaterThan(far.tone * 2);
    expect(hear(at(0, SOUND.rivalRange + 10)).gain).toBe(0);
  });

  it('soldaki rakip soldan, sağdaki sağdan duyulur; dinleyici dönünce yön de döner', () => {
    // Aracın yerel +X ekseni soldur.
    expect(hear(at(8, 0)).pan).toBeLessThan(-0.5);
    expect(hear(at(-8, 0)).pan).toBeGreaterThan(0.5);
    expect(Math.abs(hear(at(0, 20)).pan)).toBeLessThan(0.01);
    // Dinleyici +X'e (doğuya) bakıyorsa +Z'deki araç sağında kalır.
    expect(hear(at(0, 8), { x: 0, z: 0, yaw: Math.PI / 2, speed: 0 }).pan).toBeGreaterThan(0.5);
  });

  it('yaklaşan rakibin perdesi yükselir, uzaklaşanınki düşer', () => {
    expect(hear(at(0, -30, 50)).pitch).toBeGreaterThan(1.03);
    expect(hear(at(0, 30, 50)).pitch).toBeLessThan(0.97);
    expect(hear(at(0, 30, 30)).pitch).toBeCloseTo(1, 5);
  });

  it('kalkışı bekleyen rakip rölantide durur, hızlanan rakibin devri yükselir', () => {
    expect(hear(at(0, 10, 0)).rpm).toBeCloseTo(SOUND.idleRpm, 0);
    const model = new RivalSoundModel();
    let sound = model.update(DT, listener, [at(0, 10, 0)], TOP)[0]!;
    for (let speed = 0; speed < 12; speed += 0.15) sound = model.update(DT, listener, [at(0, 10, speed)], TOP)[0]!;
    expect(sound.rpm).toBeGreaterThan(3000);
  });
});
