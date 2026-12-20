import { describe, expect, it } from 'vitest';
import { applyDeadzone, inputFromGamepad, inputFromKeys, mergeInputs, NEUTRAL_INPUT } from '../src/input/input';

function pad(axes: number[], buttons: Record<number, number>) {
  return {
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (buttons[i] ?? 0) > 0.5, value: buttons[i] ?? 0 })),
  };
}

describe('klavye girdisi', () => {
  it('WASD ve ok tuşları aynı işi görür', () => {
    expect(inputFromKeys(new Set(['KeyW', 'KeyD']))).toMatchObject({ throttle: 1, steer: 1 });
    expect(inputFromKeys(new Set(['ArrowUp', 'ArrowRight']))).toMatchObject({ throttle: 1, steer: 1 });
    expect(inputFromKeys(new Set(['KeyS', 'ArrowLeft', 'Space']))).toMatchObject({ brake: 1, steer: -1, handbrake: true });
  });

  it('sol ve sağ birlikte basılıyken direksiyon ortada kalır', () => {
    expect(inputFromKeys(new Set(['KeyA', 'KeyD'])).steer).toBe(0);
  });

  it('tuş yokken girdi boştur', () => {
    expect(inputFromKeys(new Set())).toEqual(NEUTRAL_INPUT);
  });
});

describe('oyun kolu girdisi', () => {
  it('çubuğun ortasındaki boşluğu yok sayar ve aralığı korur', () => {
    expect(applyDeadzone(0.05)).toBe(0);
    expect(applyDeadzone(-0.1)).toBe(0);
    expect(applyDeadzone(1)).toBe(1);
    expect(applyDeadzone(-1)).toBe(-1);
    expect(applyDeadzone(0.56)).toBeCloseTo(0.5, 5);
    expect(applyDeadzone(Number.NaN)).toBe(0);
  });

  it('tetikler gaz ve frene, sol çubuk direksiyona gider', () => {
    const input = inputFromGamepad(pad([1, 0], { 7: 0.5, 6: 0.25, 0: 1 }));
    expect(input).toMatchObject({ throttle: 0.5, brake: 0.25, steer: 1, handbrake: true, reset: false });
    expect(inputFromGamepad(pad([-0.5, 0], {})).steer).toBeLessThan(0);
  });

  it('eksik düğmeli kolda hata vermez', () => {
    expect(inputFromGamepad({ axes: [], buttons: [] })).toEqual(NEUTRAL_INPUT);
  });
});

describe('girdileri birleştirme', () => {
  it('her eksende güçlü olan kazanır', () => {
    const keys = inputFromKeys(new Set(['KeyW']));
    const merged = mergeInputs(keys, inputFromGamepad(pad([-1, 0], { 7: 0.3, 6: 0.8 })));
    expect(merged).toMatchObject({ throttle: 1, brake: 0.8, steer: -1 });
  });
});
