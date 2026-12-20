import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING as T } from '../src/config/vehicle';
import { NEUTRAL_INPUT } from '../src/input/input';
import { computeDrive, engineForceAt, maxSteerAngle, stepSteering } from '../src/vehicle/drive';

describe('sürüş komutları', () => {
  it('itiş azami hızda sıfıra iner', () => {
    expect(engineForceAt(0, 1000, 50)).toBe(1000);
    expect(engineForceAt(50, 1000, 50)).toBe(0);
    expect(engineForceAt(80, 1000, 50)).toBe(0);
    expect(engineForceAt(25, 1000, 50)).toBeGreaterThan(engineForceAt(40, 1000, 50));
  });

  it('direksiyon açısı hız arttıkça daralır', () => {
    expect(maxSteerAngle(0, T)).toBeCloseTo(T.steerAngleLow);
    expect(maxSteerAngle(T.steerFadeSpeed * 2, T)).toBeCloseTo(T.steerAngleHigh);
    expect(maxSteerAngle(20, T)).toBeLessThan(maxSteerAngle(5, T));
    expect(maxSteerAngle(-20, T)).toBeCloseTo(maxSteerAngle(20, T));
  });

  it('gaz itişi akslara paylaştırır', () => {
    const command = computeDrive({ ...NEUTRAL_INPUT, throttle: 1 }, 0, T);
    expect((command.engineFront + command.engineRear) * 2).toBeCloseTo(T.engineForce);
    expect(command.brakeFront).toBe(0);
  });

  it('ileri giderken fren frenler, dururken geri vitese geçer', () => {
    const moving = computeDrive({ ...NEUTRAL_INPUT, brake: 1 }, 20, T);
    expect(moving.engineRear).toBe(0);
    expect(moving.brakeFront).toBeGreaterThan(moving.brakeRear);

    const stopped = computeDrive({ ...NEUTRAL_INPUT, brake: 1 }, 0, T);
    expect(stopped.engineRear).toBeLessThan(0);
    expect(stopped.brakeFront).toBe(0);
  });

  it('geri giderken gaz önce frenler', () => {
    const command = computeDrive({ ...NEUTRAL_INPUT, throttle: 1 }, -5, T);
    expect(command.engineRear).toBe(0);
    expect(command.brakeFront).toBeGreaterThan(0);
  });

  it('girdi yokken yalnızca motor freni uygulanır', () => {
    const command = computeDrive(NEUTRAL_INPUT, 10, T);
    expect(command.engineRear).toBe(0);
    expect(command.brakeFront).toBe(T.engineBrake);
  });

  it('el freni arka tekerlekleri kilitler ve tutuşu düşürür', () => {
    const command = computeDrive({ ...NEUTRAL_INPUT, handbrake: true }, 20, T);
    expect(command.brakeRear).toBeGreaterThan(command.brakeFront + T.handbrakeForce - 1);
    expect(command.rearFrictionSlip).toBe(T.frictionSlipHandbrake);
    expect(computeDrive(NEUTRAL_INPUT, 20, T).rearFrictionSlip).toBe(T.frictionSlipRear);
  });

  it('direksiyon sınırlı hızla döner ve hedefi aşmaz', () => {
    const next = stepSteering(0, 0.5, 1 / 60, T);
    expect(next).toBeCloseTo(T.steerRate / 60);
    expect(stepSteering(0.49, 0.5, 1, T)).toBe(0.5);
    // Merkeze dönüş daha hızlıdır.
    expect(0.5 - stepSteering(0.5, 0, 1 / 60, T)).toBeCloseTo(T.steerReturnRate / 60);
  });
});
