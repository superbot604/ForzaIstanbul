import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/config/vehicle';
import { buildCarBody, type ShellData } from '../src/vehicle/carBody';

/** Kapalı ve yüzleri dışa bakan bir kabuğun işaretli hacmi artıdır. */
function signedVolume({ positions: p, indices }: ShellData): number {
  let volume = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3;
    volume +=
      (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) +
        p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) +
        p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6;
  }
  return volume;
}

describe('araç gövdesi', () => {
  const tuning = DEFAULT_TUNING;
  const car = buildCarBody(tuning);
  const half = tuning.chassisHalfExtents;

  it('fizik kutusunun ölçülerine oturur', () => {
    for (const shell of [car.body, car.glass, car.roof]) {
      expect(shell.positions.every(Number.isFinite)).toBe(true);
      expect(Math.max(...shell.indices)).toBeLessThan(shell.positions.length / 3);
      for (let i = 0; i < shell.positions.length; i += 3) {
        expect(Math.abs(shell.positions[i]!)).toBeLessThanOrEqual(half.x * 1.02);
        expect(Math.abs(shell.positions[i + 2]!)).toBeLessThanOrEqual(half.z + 1e-6);
      }
    }
    const ys = car.roof.positions.filter((_, i) => i % 3 === 1);
    // Tavan omuz hattının üstünde, araç yerden yaklaşık 1,3 m yüksekliktedir.
    expect(Math.max(...ys)).toBeGreaterThan(0.55);
    expect(Math.max(...ys)).toBeLessThan(0.75);
  });

  it('sağ-sol simetriktir', () => {
    const xs = car.body.positions.filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs)).toBeCloseTo(-Math.min(...xs), 6);
  });

  it('gövde kapalıdır ve yüzleri dışa bakar', () => {
    const volume = signedVolume(car.body);
    // Kabaca 4,3 m × 1,8 m × 0,7 m'lik bir hacmin yarısından fazlası.
    expect(volume).toBeGreaterThan(2.5);
    expect(volume).toBeLessThan(5.5);
  });

  it('tekerlek yuvaları lastiğe yer açar', () => {
    const wheelTop = car.wheelCenterY + tuning.wheelRadius;
    const inner = tuning.halfTrack - tuning.wheelWidth / 2;
    // Aks hizasında, lastiğin üstünden alçakta kalan gövde noktaları lastiğin iç yüzünden içeridedir.
    for (const axle of [tuning.axleFrontZ, tuning.axleRearZ]) {
      for (let i = 0; i < car.body.positions.length; i += 3) {
        const x = Math.abs(car.body.positions[i]!), y = car.body.positions[i + 1]!, z = car.body.positions[i + 2]!;
        if (Math.abs(z - axle) < 0.02 && y < wheelTop - 0.02) expect(x).toBeLessThan(inner);
      }
    }
  });
});
