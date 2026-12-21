import { describe, expect, it } from 'vitest';
import { SOUND, SoundModel, type SoundInput } from '../src/audio/soundModel';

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

function settle(model: SoundModel, value: SoundInput, steps = 120) {
  let state = model.update(DT, value);
  for (let i = 1; i < steps; i++) state = model.update(DT, value);
  return state;
}

describe('ses modeli', () => {
  it('dururken rölantide bekler, gaza basınca devir yükselir', () => {
    const model = new SoundModel();
    const idle = settle(model, input());
    expect(idle.rpm).toBeCloseTo(SOUND.idle, 2);
    expect(idle.load).toBeCloseTo(0, 2);
    const revved = settle(model, input({ throttle: 1 }));
    expect(revved.rpm).toBeCloseTo(SOUND.freeRev, 2);
    expect(revved.load).toBeCloseTo(1, 2);
  });

  it('hızlandıkça vites büyütür ve her viteste devir düşer', () => {
    const model = new SoundModel();
    let previousGear = 1;
    let shifts = 0;
    let previousRpm = 0;
    for (let speed = 0; speed <= TOP; speed += 0.05) {
      const state = model.update(DT, input({ forwardSpeed: speed, throttle: 1 }));
      if (state.gear > previousGear) {
        shifts++;
        previousGear = state.gear;
      } else {
        expect(state.gear).toBe(previousGear);
      }
      expect(state.rpm).toBeLessThanOrEqual(1);
      previousRpm = state.rpm;
    }
    expect(shifts).toBe(SOUND.gearTops.length - 1);
    expect(previousRpm).toBeGreaterThan(0.85);
  });

  it('sabit hızda vites oynamaz', () => {
    const model = new SoundModel();
    const speed = SOUND.gearTops[1] * TOP * SOUND.shiftUp;
    settle(model, input({ forwardSpeed: speed - 0.2 }));
    const gears = new Set<number>();
    for (let i = 0; i < 300; i++) {
      gears.add(model.update(DT, input({ forwardSpeed: speed + (i % 2 ? 0.3 : -0.3) })).gear);
    }
    expect(gears.size).toBeLessThanOrEqual(2);
    const settled = settle(model, input({ forwardSpeed: speed + 0.3 }), 10).gear;
    for (let i = 0; i < 100; i++) {
      expect(model.update(DT, input({ forwardSpeed: speed + (i % 2 ? 0.3 : -0.3) })).gear).toBe(settled);
    }
  });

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

  it('rüzgâr hızla artar', () => {
    const model = new SoundModel();
    const slow = model.update(DT, input({ forwardSpeed: 10 })).wind;
    const fast = model.update(DT, input({ forwardSpeed: 50 })).wind;
    expect(slow).toBeLessThan(0.05);
    expect(fast).toBeGreaterThan(0.6);
  });
});
