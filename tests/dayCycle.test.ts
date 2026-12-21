import { describe, expect, it } from 'vitest';
import { DAY_MINUTES, DayClock, dayState, formatHour, parseHour, sunDirection } from '../src/world/dayCycle';

describe('gün döngüsü', () => {
  it('güneş sabah doğuda, öğlen güneyde ve yüksekte, akşam batıdadır', () => {
    expect(sunDirection(7).x).toBeGreaterThan(0.5);
    const noon = sunDirection(12);
    expect(noon.x).toBeCloseTo(0, 6);
    expect(noon.z).toBeGreaterThan(0.3);
    expect(noon.y).toBeGreaterThan(0.85);
    expect(sunDirection(18).x).toBeLessThan(-0.5);
    expect(sunDirection(0).y).toBeLessThan(-0.3);
  });

  it('yön her saatte birim vektördür', () => {
    for (let hour = 0; hour < 24; hour += 0.5) {
      const { x, y, z } = sunDirection(hour);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 6);
      const { light } = dayState(hour);
      expect(Math.hypot(light.x, light.y, light.z)).toBeCloseTo(1, 2);
      expect(light.y).toBeGreaterThan(0.1);
    }
  });

  it('gündüz aydınlık, gece karanlıktır; geçiş kesintisizdir', () => {
    const noon = dayState(12), midnight = dayState(0);
    expect(noon.night).toBe(0);
    expect(midnight.night).toBe(1);
    expect(noon.lightIntensity).toBeGreaterThan(midnight.lightIntensity * 5);
    expect(midnight.lightIntensity).toBeGreaterThan(0);
    expect(noon.ambient).toBeGreaterThan(midnight.ambient * 5);
    expect(noon.glow).toBe(0);
    expect(midnight.glow).toBe(1);
    let previous = dayState(0);
    for (let hour = 0.05; hour <= 24; hour += 0.05) {
      const next = dayState(hour);
      expect(Math.abs(next.night - previous.night)).toBeLessThan(0.2);
      expect(Math.abs(next.ambient - previous.ambient)).toBeLessThan(0.2);
      expect(Math.abs(next.lightIntensity - previous.lightIntensity)).toBeLessThan(0.8);
      previous = next;
    }
  });

  it('gün batımında ışık kızarır', () => {
    const dusk = dayState(19).lightColor, noon = dayState(12).lightColor;
    expect(dusk[2]).toBeLessThan(noon[2] - 0.2);
  });

  it('saat sabit adımda ilerler ve gece yarısında başa döner', () => {
    const clock = new DayClock(23.5);
    for (let i = 0; i < 60 * 60; i++) clock.advance(1 / 60);
    expect(clock.hour).toBeCloseTo((23.5 + 24 / DAY_MINUTES) % 24, 6);
    clock.running = false;
    clock.advance(100);
    expect(clock.hour).toBeCloseTo(0.5, 6);
    clock.skip(-2);
    expect(clock.hour).toBeCloseTo(22.5, 6);
  });

  it('adresteki saat okunur ve yazılır', () => {
    expect(parseHour('18')).toBe(18);
    expect(parseHour('18.5')).toBe(18.5);
    expect(parseHour('18:30')).toBe(18.5);
    expect(parseHour('akşam')).toBeNull();
    expect(parseHour('27')).toBeNull();
    expect(parseHour(null)).toBeNull();
    expect(formatHour(18.5)).toBe('18:30');
    expect(formatHour(0)).toBe('00:00');
  });
});
