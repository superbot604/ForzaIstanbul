import { describe, expect, it } from 'vitest';
import { EventDirector, type BestTimes } from '../src/game/eventDirector';
import { COUNTDOWN_SECONDS, crossedGate, formatTime, medalFor, TrialRun } from '../src/game/timeTrial';
import type { MapEvent } from '../src/map/eventFormat';
import { buildEvents } from '../src/map/build/events';
import { buildRoadGraph, nearestNode, routeThrough, shortestPath } from '../src/map/build/roadGraph';
import type { RoadFeature } from '../src/map/build/osm';
import type { Point } from '../src/map/build/geometry';

const road = (id: number, kind: RoadFeature['kind'], line: Point[], width = 8): RoadFeature => ({
  id, kind, width, tunnel: false, bridge: false, line,
});

/** Güneye (+Z) giden düz bir deneme: iki kapı, ikincisi bitiş. */
const event: MapEvent = {
  id: 'deneme', name: 'Deneme', kind: 'trial', length: 200, targets: [10, 20, 30],
  start: { x: 0, y: 0, z: 0, yaw: 0 },
  gates: [{ x: 0, y: 0, z: 100, yaw: 0, w: 14 }, { x: 0, y: 0, z: 200, yaw: 0, w: 14 }],
  route: [0, 0, 0, 2000],
};

function memory(): BestTimes & { times: Map<string, number> } {
  const times = new Map<string, number>();
  return { times, get: (id) => times.get(id) ?? null, set: (id, seconds) => void times.set(id, seconds) };
}

describe('zamana karşı kuralları', () => {
  it('madalyayı hedef sürelere göre verir', () => {
    expect(medalFor([10, 20, 30], 9.9)).toBe('gold');
    expect(medalFor([10, 20, 30], 10)).toBe('gold');
    expect(medalFor([10, 20, 30], 15)).toBe('silver');
    expect(medalFor([10, 20, 30], 29)).toBe('bronze');
    expect(medalFor([10, 20, 30], 31)).toBeNull();
  });

  it('süreyi dakika, saniye ve salise olarak yazar', () => {
    expect(formatTime(0)).toBe('0:00.00');
    expect(formatTime(7.256)).toBe('0:07.26');
    expect(formatTime(83.5)).toBe('1:23.50');
    expect(formatTime(59.999)).toBe('1:00.00');
  });

  it('kapı yalnızca rota yönünde ve çizginin içinden geçilince sayılır', () => {
    const gate = event.gates[0]!;
    expect(crossedGate(gate, { x: 1, z: 99 }, { x: 1, z: 101 })).toBe(true);
    // Ters yön.
    expect(crossedGate(gate, { x: 1, z: 101 }, { x: 1, z: 99 })).toBe(false);
    // Kapının dışından.
    expect(crossedGate(gate, { x: 15, z: 99 }, { x: 15, z: 101 })).toBe(false);
    // Çizgiye ulaşmadan.
    expect(crossedGate(gate, { x: 0, z: 90 }, { x: 0, z: 95 })).toBe(false);
    // Çapraz yönlü kapı: doğuya (+X) bakan çizgi.
    expect(crossedGate({ x: 50, y: 0, z: 0, yaw: Math.PI / 2, w: 10 }, { x: 49, z: 2 }, { x: 51, z: 2 })).toBe(true);
  });

  it('geri sayım bitmeden süre işlemez, kapılar sırayla geçilir', () => {
    const run = new TrialRun(event);
    const dt = 1 / 60;
    expect(run.holding).toBe(true);
    for (let i = 0; i < COUNTDOWN_SECONDS * 60 - 1; i++) run.update(dt, { x: 0, z: 0 });
    expect(run.phase).toBe('countdown');
    expect(run.elapsed).toBe(0);
    for (let i = 0; i < 3; i++) run.update(dt, { x: 0, z: 0 });
    expect(run.phase).toBe('running');

    // İkinci kapıdan önce geçmek sayılmaz: sıradaki kapı birincidir.
    expect(run.update(dt, { x: 30, z: 199 })).toBe(false);
    expect(run.update(dt, { x: 30, z: 201 })).toBe(false);
    expect(run.nextGate).toBe(0);

    run.update(dt, { x: 0, z: 99 });
    expect(run.update(dt, { x: 0, z: 101 })).toBe(true);
    expect(run.nextGate).toBe(1);
    run.update(dt, { x: 0, z: 199 });
    expect(run.update(dt, { x: 0, z: 201 })).toBe(true);
    expect(run.phase).toBe('finished');
    expect(run.splits).toHaveLength(2);
    expect(run.medal).toBe('gold');
    // Bittikten sonra süre ilerlemez.
    const final = run.elapsed;
    run.update(dt, { x: 0, z: 300 });
    expect(run.elapsed).toBe(final);
  });
});

describe('etkinlik yöneticisi', () => {
  const dt = 1 / 60;
  const idle = { confirm: false, cancel: false };

  function drive(director: EventDirector, from: number, to: number, speed = 30): void {
    for (let z = from; z <= to; z += speed * dt) director.update(dt, { position: { x: 0, z }, ...idle });
  }

  it('yalnızca yakındaki etkinliği önerir ve onayla başlatır', () => {
    const director = new EventDirector([event], memory());
    director.update(dt, { position: { x: 100, z: 0 }, ...idle });
    expect(director.nearby).toBeNull();
    expect(director.update(dt, { position: { x: 100, z: 0 }, confirm: true, cancel: false })).toEqual([]);
    expect(director.run).toBeNull();

    director.update(dt, { position: { x: 5, z: 3 }, ...idle });
    expect(director.nearby).toBe(event);
    const commands = director.update(dt, { position: { x: 5, z: 3 }, confirm: true, cancel: false });
    expect(commands).toEqual([{ type: 'place', pose: event.start }]);
    expect(director.run?.phase).toBe('countdown');
    expect(director.holding).toBe(true);
  });

  it('denemeyi bitirir, en iyi süreyi saklar ve yalnızca daha iyisiyle değiştirir', () => {
    const bests = memory();
    const director = new EventDirector([event], bests);
    director.begin('deneme');
    for (let i = 0; i < COUNTDOWN_SECONDS * 60 + 2; i++) director.update(dt, { position: { x: 0, z: 0 }, ...idle });
    drive(director, 0, 205);
    expect(director.run).toBeNull();
    expect(director.result).toMatchObject({ medal: 'gold', record: true, previousBest: null });
    const first = bests.times.get('deneme')!;
    expect(first).toBeGreaterThan(6);
    expect(first).toBeLessThan(8);

    // Daha yavaş ikinci deneme: en iyi süre değişmez.
    director.update(dt, { position: { x: 0, z: 205 }, confirm: true, cancel: false });
    expect(director.run?.phase).toBe('countdown');
    for (let i = 0; i < COUNTDOWN_SECONDS * 60 + 2; i++) director.update(dt, { position: { x: 0, z: 0 }, ...idle });
    drive(director, 0, 205, 12);
    expect(director.result).toMatchObject({ medal: 'silver', record: false, previousBest: first });
    expect(bests.times.get('deneme')).toBe(first);
  });

  it('vazgeçince serbest dolaşıma döner, süre saklanmaz', () => {
    const bests = memory();
    const director = new EventDirector([event], bests);
    director.begin('deneme');
    director.update(dt, { position: { x: 0, z: 0 }, confirm: false, cancel: true });
    expect(director.run).toBeNull();
    expect(director.result).toBeNull();
    expect(bests.times.size).toBe(0);
  });
});

describe('rota ve etkinlik derlemesi', () => {
  // Ana cadde doğuya gider; kısa ama dar bir ara sokak köşeyi keser.
  const roads = [
    road(1, 'primary', [[0, 0], [300, 0]], 12),
    road(2, 'primary', [[300, 0], [300, 300]], 12),
    road(3, 'street', [[0, 0], [300, 300]], 6),
    road(4, 'service', [[300, 300], [300, 400]], 4),
    road(5, 'path', [[0, 0], [0, 400], [300, 400]], 2),
  ];

  it('düğümleri koordinattan birleştirir; servis ve yaya yolları çizgeye girmez', () => {
    const graph = buildRoadGraph(roads);
    expect(graph.points).toHaveLength(3);
    expect(nearestNode(graph, [290, 390])).toBe(nearestNode(graph, [300, 300]));
  });

  it('ana yolları yeğler, bağlantı yoksa rota vermez', () => {
    const graph = buildRoadGraph(roads);
    // Köşegen 424 m, ana yol 600 m; ara sokak 1,9 kat pahalı olduğu için ana yol seçilir.
    const path = shortestPath(graph, nearestNode(graph, [0, 0]), nearestNode(graph, [300, 300]))!;
    expect(path.map((step) => step.point)).toEqual([[0, 0], [300, 0], [300, 300]]);
    expect(path.map((step) => step.road.id)).toEqual([1, 1, 2]);

    const split = buildRoadGraph([road(1, 'primary', [[0, 0], [100, 0]]), road(2, 'primary', [[500, 0], [600, 0]])]);
    expect(routeThrough(split, [[0, 0], [600, 0]])).toBeNull();
  });

  it('rotaya eşit aralıklı kapılar, başlangıç ve hedef süreler koyar', () => {
    const [built] = buildEvents(
      [{ id: 'kose', name: 'Köşe', kind: 'trial', stops: [[5, 3], [298, 301]] }],
      roads,
      (x, z) => x / 100 + z / 100,
    );
    expect(built).toBeDefined();
    const made = built!;
    expect(made.length).toBe(600);
    expect(made.gates).toHaveLength(4);
    // Başlangıç doğuya bakar, zemine oturur.
    expect(made.start).toMatchObject({ x: 0, z: 0, y: 0 });
    expect(made.start.yaw).toBeCloseTo(Math.PI / 2);
    // Bitiş rotanın sonunda, güneye bakar; kapı yoldan geniştir.
    const finish = made.gates.at(-1)!;
    expect(finish).toMatchObject({ x: 300, z: 300, y: 6, w: 20 });
    expect(finish.yaw).toBeCloseTo(0);
    expect(made.targets[0]).toBeLessThan(made.targets[1]);
    expect(made.targets[1]).toBeLessThan(made.targets[2]);
    expect(made.route).toEqual([0, 0, 3000, 0, 3000, 3000]);

    expect(() => buildEvents([{ id: 'x', name: 'Kopuk', kind: 'trial', stops: [[0, 0], [0, 0]] }], roads, () => 0)).toThrow(/Kopuk/);
  });
});
