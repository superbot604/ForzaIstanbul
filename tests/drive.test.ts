import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING as T } from '../src/config/vehicle';
import { NEUTRAL_INPUT } from '../src/input/input';
import { computeDrive, counterSteer, maxSteerAngle, stepSteering } from '../src/vehicle/drive';
import { Drivetrain, torqueAt } from '../src/vehicle/drivetrain';
import { slipCurve, tireForce, type TireInput } from '../src/vehicle/tire';

describe('sürüş komutları', () => {
  it('direksiyon açısı hız arttıkça daralır ama lastiği tutuş tepesine götürecek kadar kalır', () => {
    expect(maxSteerAngle(0, T)).toBeCloseTo(T.steerAngleLow);
    expect(maxSteerAngle(20, T)).toBeLessThan(maxSteerAngle(5, T));
    expect(maxSteerAngle(60, T)).toBeLessThan(maxSteerAngle(20, T));
    expect(maxSteerAngle(-20, T)).toBeCloseTo(maxSteerAngle(20, T));
    expect(maxSteerAngle(200, T)).toBeGreaterThan(T.slipAnglePeak);
  });

  it('ileri giderken fren frenler, dururken geri vitese geçer', () => {
    const moving = computeDrive({ ...NEUTRAL_INPUT, brake: 1 }, 20, T);
    expect(moving).toMatchObject({ brake: 1, throttle: 0, reverse: false });
    const stopped = computeDrive({ ...NEUTRAL_INPUT, brake: 1 }, 0, T);
    expect(stopped).toMatchObject({ brake: 0, throttle: 1, reverse: true });
    // Yan kayan araç ileri hızı sıfır olsa da frenlenir.
    const sideways = computeDrive({ ...NEUTRAL_INPUT, brake: 1 }, 0, T, 0, 15);
    expect(sideways).toMatchObject({ brake: 1, throttle: 0, reverse: false });
  });

  it('geri giderken gaz önce frenler', () => {
    const command = computeDrive({ ...NEUTRAL_INPUT, throttle: 1 }, -5, T);
    expect(command).toMatchObject({ brake: 1, throttle: 0, reverse: false });
  });

  it('girdi yokken duran araç frenle tutulur, giden araç serbest kalır', () => {
    expect(computeDrive(NEUTRAL_INPUT, 0, T).brake).toBe(1);
    expect(computeDrive(NEUTRAL_INPUT, 10, T).brake).toBe(0);
    expect(computeDrive({ ...NEUTRAL_INPUT, throttle: 1 }, 0, T).brake).toBe(0);
  });

  it('el freni direksiyon açısını genişletir ama en büyük açıyı aşmaz', () => {
    const steer = (speed: number, handbrake: boolean) =>
      computeDrive({ ...NEUTRAL_INPUT, steer: 1, handbrake }, speed, T).steerTarget;
    expect(steer(40, true)).toBeGreaterThan(steer(40, false) * 1.2);
    expect(steer(0, true)).toBeCloseTo(T.steerAngleLow);
    expect(steer(40, true)).toBeLessThanOrEqual(T.steerAngleLow);
  });

  it('direksiyon sınırlı hızla döner, hedefi aşmaz, yüksek hızda yavaşlar', () => {
    const next = stepSteering(0, 0.5, 1 / 60, T);
    expect(next).toBeCloseTo(T.steerAngleLow / T.steerTime / 60);
    expect(stepSteering(0.49, 0.5, 1, T)).toBe(0.5);
    // Merkeze dönüş daha hızlıdır.
    expect(0.5 - stepSteering(0.5, 0, 1 / 60, T)).toBeGreaterThan(next);
    // Tam açıya ulaşma süresi hızla uzar.
    const stepsToFull = (speed: number) => {
      const limit = maxSteerAngle(speed, T);
      let angle = 0;
      let steps = 0;
      while (angle < limit - 1e-6 && steps < 500) {
        angle = stepSteering(angle, limit, 1 / 60, T, speed);
        steps++;
      }
      return steps;
    };
    expect(stepsToFull(60)).toBeGreaterThan(stepsToFull(10));
    expect(stepsToFull(60)).toBeLessThan(40);
  });

  it('karşı direksiyon yardımı yalnızca tutuş tepesinin ötesindeki kaymada ve kayma yönüne çalışır', () => {
    expect(counterSteer(T.slipAnglePeak * 0.9, 30, T)).toBe(0);
    expect(counterSteer(0.5, 30, T)).toBeGreaterThan(0.2);
    expect(counterSteer(-0.5, 30, T)).toBeCloseTo(-counterSteer(0.5, 30, T));
    expect(counterSteer(3, 30, T)).toBeCloseTo(T.counterSteerMax);
    expect(counterSteer(0.5, 2, T)).toBe(0);
    // Sola basılıyken arka sağa kayıyorsa hedef açı sağa kayar.
    const slid = computeDrive({ ...NEUTRAL_INPUT, steer: -1 }, 30, T, 0.6).steerTarget;
    expect(slid).toBeGreaterThan(computeDrive({ ...NEUTRAL_INPUT, steer: -1 }, 30, T, 0).steerTarget);
  });
});

describe('lastik', () => {
  const base: TireInput = { vLong: 30, vLat: 0, load: 3300, grip: 1.2, drive: 0, brake: 0, locked: false, holdLong: 0, holdLat: 0 };
  const atAngle = (angle: number, extra: Partial<TireInput> = {}) =>
    tireForce({ ...base, vLat: 30 * Math.tan(angle), ...extra }, T);

  it('tutuş eğrisi tepeye çıkar, sonra kuyruğa doğru yavaşça düşer', () => {
    expect(slipCurve(0, 0.8)).toBe(0);
    expect(slipCurve(1, 0.8)).toBeCloseTo(1);
    expect(slipCurve(0.5, 0.8)).toBeGreaterThan(0.5);
    expect(slipCurve(2, 0.8)).toBeLessThan(1);
    expect(slipCurve(2, 0.8)).toBeGreaterThan(0.8);
    expect(slipCurve(50, 0.8)).toBeCloseTo(0.8);
  });

  it('yanal kuvvet kaymanın tersine iter ve tepede yükle tutuşun çarpımına ulaşır', () => {
    const peak = atAngle(T.slipAnglePeak);
    expect(peak.fLat).toBeLessThan(0);
    expect(-peak.fLat).toBeCloseTo(3300 * 1.2 * 1.0036, -2);
    expect(-atAngle(T.slipAnglePeak / 3).fLat).toBeLessThan(-peak.fLat * 0.6);
    expect(atAngle(-T.slipAnglePeak).fLat).toBeCloseTo(-peak.fLat);
    // Tepenin çok ötesinde tutuş düşer ama yok olmaz.
    const sliding = atAngle(0.8);
    expect(-sliding.fLat).toBeLessThan(-peak.fLat);
    expect(-sliding.fLat).toBeGreaterThan(-peak.fLat * 0.7);
    expect(sliding.slide).toBe(1);
    expect(peak.slide).toBeLessThan(0.2);
  });

  it('gaz ve fren yanal tutuştan pay alır', () => {
    const free = atAngle(T.slipAnglePeak);
    const powered = atAngle(T.slipAnglePeak, { drive: 3500 });
    expect(powered.fLong).toBeCloseTo(3500);
    expect(-powered.fLat).toBeLessThan(-free.fLat * 0.8);
    // İtiş tutuşu aşamaz; fazlası patinajdır.
    const spinning = atAngle(0, { drive: 9000 });
    expect(spinning.fLong).toBeLessThan(3300 * 1.25);
    expect(spinning.spin).toBeGreaterThan(0);
    expect(spinning.slide).toBeGreaterThan(0.5);
  });

  it('fren hareketi durdurmaya yetecek kadar uygulanır', () => {
    const hard = tireForce({ ...base, brake: 3000, holdLong: -50000 }, T);
    expect(hard.fLong).toBeCloseTo(-3000);
    const gentle = tireForce({ ...base, vLong: 0.01, brake: 3000, holdLong: -40 }, T);
    expect(gentle.fLong).toBeCloseTo(-40);
  });

  it('kilitli tekerlek kayma yönünün tersine, sürtünme kadar kuvvet verir', () => {
    const locked = tireForce({ ...base, vLong: 20, vLat: 20, locked: true, holdLong: -400000, holdLat: -400000 }, T);
    expect(locked.fLong).toBeCloseTo(locked.fLat);
    expect(Math.hypot(locked.fLong, locked.fLat)).toBeLessThan(3300 * 1.25 * T.handbrakeGrip);
    expect(locked.spin).toBe(-1);
  });

  it('yük yokken kuvvet yoktur', () => {
    expect(tireForce({ ...base, load: 0, vLat: 5, drive: 1000 }, T)).toMatchObject({ fLong: 0, fLat: 0 });
  });
});

describe('motor ve vites', () => {
  const STEP = 1 / 60;

  it('tork eğrisi orta-üst devirde tepe yapar', () => {
    expect(torqueAt(0.7)).toBeCloseTo(1);
    expect(torqueAt(0.2)).toBeLessThan(torqueAt(0.6));
    expect(torqueAt(1)).toBeLessThan(torqueAt(0.8));
  });

  it('hızlandıkça vites büyütür, her viteste itiş azalır, vites değişirken itiş kesilir', () => {
    const drivetrain = new Drivetrain(T);
    const forceIn = new Map<number, number>();
    let cuts = 0;
    let gear = 1;
    for (let speed = 0; speed < T.topSpeed; speed += 0.05) {
      const state = drivetrain.update(STEP, 1, false, speed, 0, true);
      expect(state.gear).toBeGreaterThanOrEqual(gear);
      gear = state.gear;
      if (state.shifting) {
        expect(state.force).toBe(0);
        cuts++;
      } else forceIn.set(gear, Math.max(forceIn.get(gear) ?? 0, state.force));
      expect(state.rpm).toBeLessThanOrEqual(1);
    }
    expect(gear).toBe(T.gears.length);
    expect(cuts).toBeGreaterThan(T.gears.length - 1);
    for (let g = 2; g <= T.gears.length; g++) expect(forceIn.get(g)!).toBeLessThan(forceIn.get(g - 1)!);
    expect(forceIn.get(1)!).toBeCloseTo(T.engineForce, -2);
  });

  it('yavaşlayınca vites küçültür ve vites oynamaz', () => {
    const drivetrain = new Drivetrain(T);
    for (let speed = 0; speed < 50; speed += 0.05) drivetrain.update(STEP, 1, false, speed, 0, true);
    const high = drivetrain.update(STEP, 0, false, 50, 0, true).gear;
    let changes = 0;
    let last = high;
    for (let speed = 50; speed > 0; speed -= 0.05) {
      const { gear } = drivetrain.update(STEP, 0, false, speed, 0, true);
      if (gear !== last) changes++;
      expect(gear).toBeLessThanOrEqual(last);
      last = gear;
    }
    expect(last).toBe(1);
    expect(changes).toBe(high - 1);
    // Sabit hızda gaz açıp kapamak vitesi ileri geri oynatmaz.
    const steady = new Drivetrain(T);
    for (let speed = 0; speed < 30; speed += 0.05) steady.update(STEP, 1, false, speed, 0, true);
    let flips = 0;
    let previous = steady.update(STEP, 1, false, 30, 0, true).gear;
    for (let i = 0; i < 600; i++) {
      const { gear } = steady.update(STEP, i % 120 < 60 ? 1 : 0, false, 30, 0, true);
      if (gear !== previous) flips++;
      previous = gear;
    }
    expect(flips).toBeLessThanOrEqual(2);
  });

  it('gaz bırakılınca motor freni, azami hızda kesici, geri viteste geri itiş verir', () => {
    const drivetrain = new Drivetrain(T);
    for (let speed = 0; speed < 30; speed += 0.05) drivetrain.update(STEP, 1, false, speed, 0, true);
    expect(drivetrain.update(STEP, 0, false, 30, 0, true).force).toBeLessThan(0);
    for (let speed = 30; speed < T.topSpeed + 1; speed += 0.05) drivetrain.update(STEP, 1, false, speed, 0, true);
    expect(drivetrain.update(STEP, 1, false, T.topSpeed + 1, 0, true).force).toBe(0);
    const reversing = new Drivetrain(T).update(STEP, 1, true, 0, 0, true);
    expect(reversing.gear).toBe(-1);
    expect(reversing.force).toBeCloseTo(-T.reverseForce);
  });

  it('dururken ve havada gaz devri yükseltir', () => {
    const idle = new Drivetrain(T);
    for (let i = 0; i < 120; i++) idle.update(STEP, 0, false, 0, 0, true);
    expect(idle.update(STEP, 0, false, 0, 0, true).rpm).toBeCloseTo(T.idleRpm, 2);
    const air = new Drivetrain(T);
    let state = air.update(STEP, 1, false, 5, 0, false);
    for (let i = 0; i < 120; i++) state = air.update(STEP, 1, false, 5, 0, false);
    expect(state.rpm).toBeGreaterThan(0.8);
    expect(state.force).toBe(0);
  });
});
