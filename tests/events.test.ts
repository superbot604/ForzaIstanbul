import { describe, expect, it } from 'vitest';
import { EventDirector } from '../src/game/eventDirector';
import { levelFor, parseSave, Progress, speedMedal } from '../src/game/progress';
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

/** Doğuya (+X) bakan bir hız noktası, denemenin uzağında. */
const trap: MapEvent = {
  id: 'hiz', name: 'Hız', kind: 'speed', length: 300, targets: [180, 150, 120],
  start: { x: 500, y: 0, z: 500, yaw: Math.PI / 2 },
  gates: [{ x: 500, y: 0, z: 500, yaw: Math.PI / 2, w: 16 }],
  route: [],
};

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
  const idle = { confirm: false, cancel: false, speedKmh: 0 };

  function drive(director: EventDirector, from: number, to: number, speed = 30): void {
    for (let z = from; z <= to; z += speed * dt) director.update(dt, { position: { x: 0, z }, ...idle });
  }
  function countdown(director: EventDirector): void {
    for (let i = 0; i < COUNTDOWN_SECONDS * 60 + 2; i++) director.update(dt, { position: { x: 0, z: 0 }, ...idle });
  }

  it('yalnızca yakındaki denemeyi önerir ve onayla başlatır', () => {
    const director = new EventDirector([event, trap], new Progress());
    director.update(dt, { position: { x: 100, z: 0 }, ...idle });
    expect(director.nearby).toBeNull();
    expect(director.update(dt, { position: { x: 100, z: 0 }, ...idle, confirm: true })).toEqual([]);
    expect(director.run).toBeNull();
    // Hız noktası başlatılacak bir etkinlik değildir.
    director.update(dt, { position: { x: 500, z: 500 }, ...idle });
    expect(director.nearby).toBeNull();

    director.update(dt, { position: { x: 5, z: 3 }, ...idle });
    expect(director.nearby).toBe(event);
    const commands = director.update(dt, { position: { x: 5, z: 3 }, ...idle, confirm: true });
    expect(commands).toEqual([{ type: 'place', pose: event.start }]);
    expect(director.run?.phase).toBe('countdown');
    expect(director.holding).toBe(true);
  });

  it('denemeyi bitirir, ödülü verir ve en iyi süreyi yalnızca daha iyisiyle değiştirir', () => {
    const progress = new Progress();
    const director = new EventDirector([event], progress);
    director.begin('deneme');
    countdown(director);
    drive(director, 0, 205, 12);
    expect(director.run).toBeNull();
    expect(director.result?.reward).toMatchObject({ medal: 'silver', record: true, previousBest: null, credits: 1000, reputation: 45 });
    const first = progress.best('deneme')!;
    expect(first).toBeGreaterThan(16);

    // Daha hızlı ikinci deneme: altın, yalnızca madalya farkı ödenir.
    director.update(dt, { position: { x: 0, z: 205 }, ...idle, confirm: true });
    expect(director.run?.phase).toBe('countdown');
    countdown(director);
    drive(director, 0, 205);
    expect(director.result?.reward).toMatchObject({ medal: 'gold', record: true, previousBest: first, credits: 700, reputation: 35 });
    expect(progress.credits).toBe(1700);
    expect(progress.medal('deneme')).toBe('gold');

    // Yavaş üçüncü deneme: yalnızca bitirme kredisi, rekor değişmez.
    const best = progress.best('deneme')!;
    director.update(dt, { position: { x: 0, z: 205 }, ...idle, confirm: true });
    countdown(director);
    drive(director, 0, 205, 12);
    expect(director.result?.reward).toMatchObject({ medal: 'silver', record: false, credits: 100, reputation: 0 });
    expect(progress.best('deneme')).toBe(best);
    expect(progress.medal('deneme')).toBe('gold');
  });

  it('vazgeçince serbest dolaşıma döner, ödül verilmez', () => {
    const progress = new Progress();
    const director = new EventDirector([event], progress);
    director.begin('deneme');
    director.update(dt, { position: { x: 0, z: 0 }, ...idle, cancel: true });
    expect(director.run).toBeNull();
    expect(director.result).toBeNull();
    expect(progress.credits).toBe(0);
  });

  it('hız noktasını iki yönden ölçer, yavaş geçişi saymaz', () => {
    const progress = new Progress();
    const director = new EventDirector([event, trap], progress);
    const pass = (fromX: number, toX: number, speedKmh: number) => {
      // Önce kapının yanından dolaşıp başlangıç tarafına geçilir: bu, çizgiyi kapının dışından keser.
      director.update(dt, { position: { x: fromX, z: 560 }, ...idle, speedKmh });
      director.update(dt, { position: { x: fromX, z: 501 }, ...idle, speedKmh });
      director.update(dt, { position: { x: toX, z: 501 }, ...idle, speedKmh });
    };
    pass(499, 501, 20);
    expect(director.speedResult).toBeNull();

    pass(499, 501, 155);
    expect(director.speedResult).toMatchObject({ kmh: 155, reward: { medal: 'silver', record: true, credits: 350, reputation: 20 } });
    // Ters yönden, daha hızlı.
    pass(501, 499, 190);
    expect(director.speedResult?.reward).toMatchObject({ medal: 'gold', credits: 250, reputation: 20, previousBest: 155 });
    expect(progress.best('hiz')).toBe(190);
    // Aynı madalyayla yeniden geçmek kredi kazandırmaz.
    pass(499, 501, 185);
    expect(director.speedResult?.reward).toMatchObject({ credits: 0, reputation: 0, record: false });

    // Bildirim bir süre sonra kalkar.
    for (let i = 0; i < 6 * 60; i++) director.update(dt, { position: { x: 600, z: 501 }, ...idle });
    expect(director.speedResult).toBeNull();
  });

  it('deneme sırasında hız noktası ölçülmez; başlangıca ışınlanma geçiş sayılmaz', () => {
    const start = { ...event.start, x: 510, z: 501 };
    const far = { ...event, start, gates: [{ x: 510, y: 0, z: 900, yaw: 0, w: 14 }] };
    const director = new EventDirector([far, trap], new Progress());
    director.update(dt, { position: { x: 495, z: 501 }, ...idle, speedKmh: 100 });
    director.begin('deneme');
    director.update(dt, { position: { x: 510, z: 501 }, ...idle, speedKmh: 100 });
    expect(director.speedResult).toBeNull();
  });
});

describe('ilerleme', () => {
  it('seviye, itibar biriktikçe artan eşiklerle yükselir', () => {
    expect(levelFor(0)).toEqual({ level: 1, into: 0, needed: 100 });
    expect(levelFor(99)).toEqual({ level: 1, into: 99, needed: 100 });
    expect(levelFor(100)).toEqual({ level: 2, into: 0, needed: 150 });
    expect(levelFor(260)).toEqual({ level: 3, into: 10, needed: 200 });
  });

  it('hız madalyasını hedef hızlara göre verir', () => {
    expect(speedMedal([180, 150, 120], 180)).toBe('gold');
    expect(speedMedal([180, 150, 120], 151)).toBe('silver');
    expect(speedMedal([180, 150, 120], 120)).toBe('bronze');
    expect(speedMedal([180, 150, 120], 119)).toBeNull();
  });

  it('her değişikliği kaydeder ve kayıttan aynı durumu geri yükler', () => {
    let saved = '';
    const progress = new Progress(parseSave(null), (text) => (saved = text));
    const reward = progress.record(event, 9);
    expect(reward).toMatchObject({ medal: 'gold', credits: 1600, reputation: 80, levelUp: null });
    expect(progress.record(trap, 200)).toMatchObject({ credits: 600, reputation: 40, levelUp: 2 });

    const restored = new Progress(parseSave(saved));
    expect(restored.credits).toBe(2200);
    expect(restored.reputation).toBe(120);
    expect(restored.level.level).toBe(2);
    expect(restored.best('deneme')).toBe(9);
    expect(restored.medal('hiz')).toBe('gold');
  });

  it('bozuk kaydı boş kayıt gibi okur, geçersiz alanları atar', () => {
    expect(parseSave('{bozuk')).toEqual(parseSave(null));
    expect(parseSave('[]').credits).toBe(0);
    const save = parseSave(JSON.stringify({ credits: -5, reputation: '9', bests: { a: 12.5, b: 'x', c: -1 }, medals: { a: 'gold', b: 'platin' } }));
    expect(save).toMatchObject({ credits: 0, reputation: 0, bests: { a: 12.5 }, medals: { a: 'gold' } });
    expect(Object.keys(save.bests)).toEqual(['a']);
    expect(Object.keys(save.medals)).toEqual(['a']);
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

    // Hız noktası: tek kapı yaklaşma yolunun sonunda, hedefler plandan.
    const [speed] = buildEvents(
      [{ id: 'hiz', name: 'Hız', kind: 'speed', stops: [[0, 0], [300, 0]], targets: [180, 150, 120] }],
      roads,
      () => 3,
    );
    expect(speed!.gates).toHaveLength(1);
    expect(speed!.targets).toEqual([180, 150, 120]);
    expect(speed!.start).toMatchObject({ x: 300, z: 0, y: 3 });
    expect(() => buildEvents([{ id: 'h', name: 'Hedefsiz', kind: 'speed', stops: [[0, 0], [300, 0]] }], roads, () => 0)).toThrow(/Hedefsiz/);

    expect(() => buildEvents([{ id: 'x', name: 'Kopuk', kind: 'trial', stops: [[0, 0], [0, 0]] }], roads, () => 0)).toThrow(/Kopuk/);
  });
});
