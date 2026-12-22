import { describe, expect, it } from 'vitest';
import { placeProps, PROPS } from '../src/map/build/props.ts';
import type { BuildingFeature, RoadFeature, SpotFeature } from '../src/map/build/osm.ts';

const road = (id: number, line: [number, number][], width = 8, kind: RoadFeature['kind'] = 'secondary'): RoadFeature => ({
  id, kind, width, tunnel: false, bridge: false, line,
});

describe('sokak donanımı', () => {
  // +Z yönünde uzanan 8 m genişliğinde tek yol.
  const roads = [road(1, [[0, -50], [0, 50]])];

  it('trafik ışığını yolun iki yanına, kaldırıma koyar', () => {
    const spots: SpotFeature[] = [{ id: 1, kind: 'signal', x: 1, z: 0 }];
    const props = placeProps(spots, [], roads, []);
    expect(props).toHaveLength(2);
    for (const prop of props) {
      expect(prop.kind).toBe('signal');
      expect(Math.abs(prop.x)).toBeCloseTo(4 + PROPS.poleOffset, 5);
      expect(prop.z).toBeCloseTo(0, 5);
    }
    // İki direk karşılıklı durur ve ters yönlere bakar.
    expect(props[0]!.x).toBeCloseTo(-props[1]!.x, 5);
    expect(Math.abs(Math.cos(props[0]!.yaw) + Math.cos(props[1]!.yaw))).toBeLessThan(1e-6);
  });

  it('dar sokağa ve yoldan uzak noktaya ışık koymaz', () => {
    const narrow = [road(1, [[0, -50], [0, 50]], 4, 'street')];
    expect(placeProps([{ id: 1, kind: 'signal', x: 0, z: 0 }], [], narrow, [])).toHaveLength(0);
    expect(placeProps([{ id: 1, kind: 'signal', x: 30, z: 0 }], [], roads, [])).toHaveLength(0);
  });

  it('durağı noktanın düştüğü yana koyar ve yola baktırır', () => {
    const props = placeProps([{ id: 1, kind: 'busStop', x: 7, z: 10 }], [], roads, []);
    expect(props).toHaveLength(1);
    const stop = props[0]!;
    expect(stop.x).toBeCloseTo(4 + PROPS.stopOffset, 5);
    expect(stop.z).toBeCloseTo(10, 5);
    // Ön yüz yola (−X) bakar.
    expect(Math.sin(stop.yaw)).toBeCloseTo(-1, 5);
  });

  it('binanın içine ya da başka bir yolun üstüne düşen donanımı koymaz', () => {
    const building: BuildingFeature = { id: 9, height: 10, ring: [[4.5, 5], [12, 5], [12, 15], [4.5, 15]] };
    expect(placeProps([{ id: 1, kind: 'busStop', x: 7, z: 10 }], [], roads, [building])).toHaveLength(0);
    const side = [...roads, road(2, [[5.5, -50], [5.5, 50]], 6, 'street')];
    expect(placeProps([{ id: 1, kind: 'busStop', x: 2, z: 10 }], [], side, [])).toHaveLength(0);
  });

  it('geçit levhasını geçitten önce, sürücünün sağına koyar; dar yolda koymaz', () => {
    // Sürücü +Z yönünde gelir; sağı −X'tir.
    const crossing = { x: 0, z: 20, yaw: 0, width: 8, setback: 6 };
    const props = placeProps([], [crossing], roads, []);
    expect(props).toHaveLength(1);
    expect(props[0]!.kind).toBe('crossingSign');
    expect(props[0]!.x).toBeCloseTo(-(4 + PROPS.poleOffset), 5);
    expect(props[0]!.z).toBeCloseTo(20 - PROPS.signBack, 5);
    expect(placeProps([], [{ ...crossing, width: 5 }], roads, [])).toHaveLength(0);
  });

  it('aynı türden iki donanımı üst üste koymaz', () => {
    const spots: SpotFeature[] = [
      { id: 1, kind: 'busStop', x: 7, z: 10 },
      { id: 2, kind: 'busStop', x: 7, z: 12 },
    ];
    expect(placeProps(spots, [], roads, [])).toHaveLength(1);
  });
});
