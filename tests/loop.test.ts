import { describe, expect, it } from 'vitest';
import { FixedStepLoop } from '../src/core/loop';

function makeLoop(options?: { step?: number; maxSteps?: number }) {
  const calls = { updates: [] as number[], alphas: [] as number[] };
  const loop = new FixedStepLoop(
    { update: (dt) => calls.updates.push(dt), render: (alpha) => calls.alphas.push(alpha) },
    options,
  );
  return { loop, calls };
}

describe('FixedStepLoop', () => {
  it('60 karelik bir saniyede tam 60 adım atar', () => {
    const { loop, calls } = makeLoop();
    for (let i = 0; i < 60; i++) loop.advance(1 / 60);
    expect(calls.updates).toHaveLength(60);
    expect(calls.alphas).toHaveLength(60);
  });

  it('her adım aynı sabit süreyi alır', () => {
    const { loop, calls } = makeLoop({ step: 0.01 });
    loop.advance(0.035);
    expect(calls.updates).toEqual([0.01, 0.01, 0.01]);
  });

  it('yavaş karede birden çok adım atar, hızlı karede adım atmadan çizer', () => {
    const { loop, calls } = makeLoop({ step: 0.01 });
    expect(loop.advance(0.03)).toBe(3);
    expect(loop.advance(0.004)).toBe(0);
    expect(calls.alphas.at(-1)).toBeCloseTo(0.4, 5);
  });

  it('alpha her zaman 0 ile 1 arasındadır', () => {
    const { loop, calls } = makeLoop({ step: 0.01 });
    for (const dt of [0.003, 0.011, 0.0299, 0.5, 0.0001]) loop.advance(dt);
    for (const alpha of calls.alphas) {
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThanOrEqual(1);
    }
  });

  it('uzun duraklamada adım sayısını sınırlar', () => {
    const { loop } = makeLoop({ step: 0.01, maxSteps: 5 });
    expect(loop.advance(10)).toBe(5);
    expect(loop.advance(0.01)).toBeLessThanOrEqual(5);
  });

  it('geçersiz süreleri yok sayar', () => {
    const { loop, calls } = makeLoop();
    expect(loop.advance(Number.NaN)).toBe(0);
    expect(loop.advance(-1)).toBe(0);
    expect(calls.updates).toHaveLength(0);
  });

  it('pozitif olmayan adımı reddeder', () => {
    expect(() => makeLoop({ step: 0 })).toThrow(RangeError);
  });
});
