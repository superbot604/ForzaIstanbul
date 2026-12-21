import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/config/vehicle';
import { applyUpgrades, noUpgrades, PAINTS, upgradeCost, UPGRADES } from '../src/game/garage';
import { parseSave, Progress } from '../src/game/progress';

function rich(credits: number, onSave: (text: string) => void = () => {}): Progress {
  return new Progress(parseSave(JSON.stringify({ credits })), onSave);
}

describe('garaj', () => {
  it('parçasız ayar temel ayarla aynıdır; temel ayar değişmez', () => {
    const before = { ...DEFAULT_TUNING };
    expect(applyUpgrades(DEFAULT_TUNING, noUpgrades())).toEqual(DEFAULT_TUNING);
    applyUpgrades(DEFAULT_TUNING, { engine: 3, tires: 3, brakes: 3 });
    expect(DEFAULT_TUNING).toEqual(before);
  });

  it('her parça yalnızca kendi sayılarını artırır', () => {
    const engine = applyUpgrades(DEFAULT_TUNING, { engine: 2, tires: 0, brakes: 0 });
    expect(engine.engineForce).toBeCloseTo(DEFAULT_TUNING.engineForce * 1.16);
    expect(engine.topSpeed).toBeCloseTo(DEFAULT_TUNING.topSpeed * 1.08);
    expect(engine.brakeForce).toBe(DEFAULT_TUNING.brakeForce);

    const tires = applyUpgrades(DEFAULT_TUNING, { engine: 0, tires: 3, brakes: 0 });
    expect(tires.frictionSlipFront).toBeCloseTo(DEFAULT_TUNING.frictionSlipFront * 1.18);
    expect(tires.frictionSlipRear).toBeCloseTo(DEFAULT_TUNING.frictionSlipRear * 1.18);
    expect(tires.engineForce).toBe(DEFAULT_TUNING.engineForce);

    const brakes = applyUpgrades(DEFAULT_TUNING, { engine: 0, tires: 0, brakes: 1 });
    expect(brakes.brakeForce).toBeCloseTo(DEFAULT_TUNING.brakeForce * 1.12);
  });

  it('parça kredisi yetince alınır, seviye dolunca alınmaz', () => {
    const progress = rich(2000);
    expect(progress.buyUpgrade('engine')).toBe(true);
    expect(progress.credits).toBe(2000 - UPGRADES.engine.costs[0]!);
    expect(progress.upgrades.engine).toBe(1);
    // İkinci seviyeye kredi yetmez.
    expect(progress.buyUpgrade('engine')).toBe(false);
    expect(progress.upgrades.engine).toBe(1);

    const full = rich(1e6);
    for (let i = 0; i < UPGRADES.brakes.costs.length; i++) expect(full.buyUpgrade('brakes')).toBe(true);
    expect(upgradeCost('brakes', full.upgrades.brakes)).toBeNull();
    expect(full.buyUpgrade('brakes')).toBe(false);
  });

  it('boya bir kez satın alınır, sonra ücretsiz seçilir', () => {
    const progress = rich(500);
    expect(progress.selectPaint(4)).toBe(true);
    expect(progress.credits).toBe(500 - PAINTS[4]!.cost);
    expect(progress.paint).toBe(4);
    // Kredi yetmeyen boya seçilemez, seçili boya değişmez.
    expect(progress.selectPaint(2)).toBe(false);
    expect(progress.paint).toBe(4);
    // Özgün renk hep vardır; alınmış boyaya dönmek ücretsizdir.
    expect(progress.selectPaint(0)).toBe(true);
    expect(progress.selectPaint(4)).toBe(true);
    expect(progress.credits).toBe(500 - PAINTS[4]!.cost);
    expect(progress.selectPaint(99)).toBe(false);
  });

  it('parçalar ve boya kayıtla geri gelir; geçersiz değerler atılır', () => {
    let saved = '';
    const progress = rich(10000, (text) => (saved = text));
    progress.buyUpgrade('tires');
    progress.buyUpgrade('tires');
    progress.selectPaint(3);
    const restored = new Progress(parseSave(saved));
    expect(restored.upgrades).toEqual({ engine: 0, tires: 2, brakes: 0 });
    expect(restored.paint).toBe(3);
    expect(restored.ownsPaint(3)).toBe(true);

    const broken = parseSave(JSON.stringify({ upgrades: { engine: 99, tires: -1, brakes: 'x' }, paint: 5, paints: [7, 'a', 2] }));
    expect(broken.upgrades).toEqual({ engine: 3, tires: 0, brakes: 0 });
    // Satın alınmamış boya seçili olamaz.
    expect(broken.paint).toBe(0);
    expect(broken.paints).toEqual([0, 2]);
    // Eski kayıtta garaj alanları yoktur.
    expect(parseSave(JSON.stringify({ credits: 5 }))).toMatchObject({ upgrades: noUpgrades(), paint: 0, paints: [0] });
  });
});
