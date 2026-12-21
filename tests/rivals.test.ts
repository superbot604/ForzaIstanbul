import { describe, expect, it } from 'vitest';
import { EventDirector } from '../src/game/eventDirector';
import { Progress } from '../src/game/progress';
import { createRacePath, createRivals, lateralOffset, RIVAL, rivalPose, samplePath, updateRivals } from '../src/game/rivals';
import { COUNTDOWN_SECONDS, medalForPlace, TrialRun } from '../src/game/timeTrial';
import type { MapEvent } from '../src/map/eventFormat';

const dt = 1 / 60;

/** Dünya metresinden yol verisi (desimetre üçlüleri) üretir. */
function coords(points: [number, number, number][]): number[] {
  return points.flatMap(([x, y, z]) => [x * 10, y * 10, z * 10]);
}

/** Güneye 400 m düz, sonra doğuya 400 m: ortasında 90 derecelik köşe. */
function cornerPath() {
  const points: [number, number, number][] = [];
  for (let z = 0; z <= 400; z += 4) points.push([0, 0, z]);
  for (let x = 4; x <= 400; x += 4) points.push([x, 0, 400]);
  return createRacePath(coords(points), false);
}

/** Kenarı 200 m olan kare pist. */
function squarePath() {
  const points: [number, number, number][] = [];
  for (let z = 0; z < 200; z += 4) points.push([0, 0, z]);
  for (let x = 0; x < 200; x += 4) points.push([x, 0, 200]);
  for (let z = 200; z > 0; z -= 4) points.push([200, 0, z]);
  for (let x = 200; x >= 0; x -= 4) points.push([x, 0, 0]);
  return createRacePath(coords(points), true);
}

const free = { raceLength: 1e6, elapsed: 0, playerDistance: -1000, playerSpeed: 0, playerLane: 0 };

describe('yarış yolu', () => {
  it('düzlükte en yüksek hıza izin verir, köşede yavaşlatır ve köşeden önce fren mesafesi bırakır', () => {
    const path = cornerPath();
    expect(path.total).toBeCloseTo(800);
    expect(samplePath(path, 100).limit).toBeCloseTo(RIVAL.topSpeed);
    const corner = samplePath(path, 400).limit;
    expect(corner).toBeLessThan(15);
    // Köşeden 50 m önce hız, o mesafede frenlenebilecek kadardır.
    const before = samplePath(path, 350).limit;
    expect(before).toBeLessThan(RIVAL.topSpeed);
    expect(before).toBeLessThanOrEqual(Math.sqrt(corner * corner + 2 * RIVAL.braking * 50) + 0.5);
    expect(before).toBeGreaterThan(corner);
  });

  it('mesafeden konum, yön ve eğim verir; açık yolun sonundan sonra düz devam eder', () => {
    const path = cornerPath();
    expect(samplePath(path, 100)).toMatchObject({ x: 0, z: 100 });
    expect(samplePath(path, 100).yaw).toBeCloseTo(0);
    expect(samplePath(path, 600).yaw).toBeCloseTo(Math.PI / 2);
    const beyond = samplePath(path, 830);
    expect(beyond.x).toBeCloseTo(430);
    expect(beyond.z).toBeCloseTo(400);

    const hill = createRacePath(coords([[0, 0, 0], [0, 10, 100]]), false);
    expect(samplePath(hill, 50).y).toBeCloseTo(5);
    expect(samplePath(hill, 50).pitch).toBeCloseTo(Math.atan2(10, 100));
  });

  it('kapalı pistte mesafe turlar boyunca sarılır', () => {
    const path = squarePath();
    expect(path.total).toBeCloseTo(800);
    const first = samplePath(path, 150);
    const lapLater = samplePath(path, 150 + 800 * 2);
    expect(lapLater.x).toBeCloseTo(first.x);
    expect(lapLater.z).toBeCloseTo(first.z);
    // Başlangıç çizgisi bir köşededir: hız sınırı turun sonunda da düşüktür.
    expect(samplePath(path, 799).limit).toBeLessThan(20);
  });

  it('yanal uzaklık rakibin şeridiyle aynı işareti taşır', () => {
    const path = cornerPath();
    const [rival] = createRivals(1);
    rival!.distance = 100;
    rival!.lane = 1.5;
    const pose = rivalPose(path, rival!);
    expect(lateralOffset(path, 100, pose.x, pose.z)).toBeCloseTo(1.5);
  });
});

describe('rakip sürücüler', () => {
  it('oyuncunun önünde iki sıra dizilir; öndeki daha hızlıdır', () => {
    const rivals = createRivals(4);
    expect(rivals.map((rival) => rival.distance)).toEqual([7, 14, 21, 28]);
    expect(Math.sign(rivals[0]!.lane)).toBe(-Math.sign(rivals[1]!.lane));
    expect(rivals[3]!.skill).toBeGreaterThan(rivals[0]!.skill);
    expect(rivals[3]!.skill).toBeLessThanOrEqual(0.94);
  });

  it('düzlükte hızlanır, köşeye sınırı aşmadan girer ve bitişte süresi yazılır', () => {
    const path = cornerPath();
    const [rival] = createRivals(1);
    let fastest = 0;
    let cornerSpeed = Infinity;
    let elapsed = 0;
    while (rival!.finishTime === null && elapsed < 120) {
      elapsed += dt;
      updateRivals([rival!], path, dt, { ...free, raceLength: 800, elapsed });
      fastest = Math.max(fastest, rival!.speed);
      if (Math.abs(rival!.distance - 400) < 2) cornerSpeed = Math.min(cornerSpeed, rival!.speed);
    }
    expect(rival!.finishTime).not.toBeNull();
    expect(fastest).toBeGreaterThan(35);
    expect(fastest).toBeLessThanOrEqual(RIVAL.topSpeed * rival!.skill + 0.01);
    expect(cornerSpeed).toBeLessThan(15);
    // Bitişten sonra durur.
    for (let i = 0; i < 600; i++) updateRivals([rival!], path, dt, { ...free, raceLength: 800, elapsed });
    expect(rival!.speed).toBe(0);
    expect(rival!.distance).toBeLessThanOrEqual(880);
  });

  it('şeridini kapatan yavaş oyuncunun içinden geçmez: yavaşlar ve öbür şeritten geçer', () => {
    const path = createRacePath(coords([[0, 0, 0], [0, 0, 2000]]), false);
    const [rival] = createRivals(1);
    rival!.distance = 0;
    rival!.speed = 30;
    const lane = rival!.lane;
    let player = 40;
    let closest = Infinity;
    for (let i = 0; i < 20 * 60; i++) {
      player += 10 * dt;
      updateRivals([rival!], path, dt, { raceLength: 1e6, elapsed: 0, playerDistance: player, playerSpeed: 10, playerLane: lane });
      const ahead = player - rival!.distance;
      // Aynı şeritteyken araya en az bir araç boyu kalır.
      if (ahead > 0 && Math.abs(rival!.lane - lane) < 1.2) closest = Math.min(closest, ahead);
    }
    expect(closest).toBeGreaterThan(3);
    expect(Math.sign(rival!.lane)).toBe(-Math.sign(lane));
    expect(rival!.distance).toBeGreaterThan(player);
  });
});

describe('rakipli yarış', () => {
  const points: [number, number, number][] = [];
  for (let z = 0; z <= 600; z += 4) points.push([0, 0, z]);
  const sprint: MapEvent = {
    id: 'sprint', name: 'Sprint', kind: 'sprint', length: 600, targets: [1, 2, 3],
    start: { x: 0, y: 0, z: 0, yaw: 0 },
    gates: [{ x: 0, y: 0, z: 200, yaw: 0, w: 14 }, { x: 0, y: 0, z: 400, yaw: 0, w: 14 }, { x: 0, y: 0, z: 600, yaw: 0, w: 14 }],
    route: [0, 0, 0, 6000], path: coords(points), rivals: 3, laps: 1,
  };

  function race(event: MapEvent, playerSpeed: number): TrialRun {
    const run = new TrialRun(event);
    for (let i = 0; i < COUNTDOWN_SECONDS * 60 + 2; i++) run.update(dt, { x: 0, z: 0 });
    let z = 0;
    for (let i = 0; i < 200 * 60 && run.phase === 'running'; i++) {
      z += playerSpeed * dt;
      // Oyuncu yolun kenarından gider: rakiplerin şeridini kapatmaz.
      run.update(dt, { x: 5, z }, playerSpeed);
    }
    return run;
  }

  it('madalya ilk üç sıraya verilir', () => {
    expect([1, 2, 3, 4].map(medalForPlace)).toEqual(['gold', 'silver', 'bronze', null]);
  });

  it('geri sayımda rakipler bekler, yarışta sıra önündeki rakiplere göre hesaplanır', () => {
    const run = new TrialRun(sprint);
    expect(run.raced).toBe(true);
    expect(run.rivals).toHaveLength(3);
    for (let i = 0; i < 60; i++) run.update(dt, { x: 0, z: 0 });
    expect(run.rivals.every((rival) => rival.speed === 0)).toBe(true);
    for (let i = 0; i < COUNTDOWN_SECONDS * 60; i++) run.update(dt, { x: 0, z: 0 });
    expect(run.position).toBe(4);
  });

  it('hızlı oyuncu birinci, yavaş oyuncu sonuncu bitirir', () => {
    const fast = race(sprint, 60);
    expect(fast.phase).toBe('finished');
    expect(fast.place).toBe(1);
    expect(fast.medal).toBe('gold');

    const slow = race(sprint, 12);
    expect(slow.place).toBe(4);
    expect(slow.medal).toBeNull();
  });

  it('tur yarışı bütün turlar bitince biter', () => {
    const lapPoints: [number, number, number][] = [];
    for (let z = 0; z < 200; z += 4) lapPoints.push([0, 0, z]);
    for (let x = 0; x < 200; x += 4) lapPoints.push([x, 0, 200]);
    for (let z = 200; z > 0; z -= 4) lapPoints.push([200, 0, z]);
    for (let x = 200; x >= 0; x -= 4) lapPoints.push([x, 0, 0]);
    const circuit: MapEvent = {
      id: 'tur', name: 'Tur', kind: 'circuit', length: 800, targets: [1, 2, 3],
      start: { x: 0, y: 0, z: 0, yaw: 0 },
      gates: [
        { x: 0, y: 0, z: 100, yaw: 0, w: 14 },
        { x: 100, y: 0, z: 200, yaw: Math.PI / 2, w: 14 },
        { x: 200, y: 0, z: 100, yaw: Math.PI, w: 14 },
        { x: 100, y: 0, z: 0, yaw: -Math.PI / 2, w: 14 },
      ],
      route: [], path: coords(lapPoints), rivals: 2, laps: 2,
    };
    const run = new TrialRun(circuit);
    expect(run.totalGates).toBe(8);
    for (let i = 0; i < COUNTDOWN_SECONDS * 60 + 2; i++) run.update(dt, { x: 0, z: 0 });
    const corners: [number, number][] = [[0, 0], [0, 200], [200, 200], [200, 0], [0, 0]];
    for (let lap = 0; lap < 2; lap++) {
      expect(run.lap).toBe(lap + 1);
      for (let side = 0; side < 4; side++) {
        const [ax, az] = corners[side]!;
        const [bx, bz] = corners[side + 1]!;
        for (let t = 0; t <= 1.0001; t += 0.01) run.update(dt, { x: ax + (bx - ax) * t, z: az + (bz - az) * t }, 30);
      }
    }
    expect(run.phase).toBe('finished');
    expect(run.nextGate).toBe(8);
  });

  it('yönetici yarış sonucunu sıra ve ödülle yazar', () => {
    const progress = new Progress();
    const director = new EventDirector([sprint], progress);
    director.begin('sprint');
    const idle = { confirm: false, cancel: false, speedKmh: 216 };
    for (let i = 0; i < COUNTDOWN_SECONDS * 60 + 2; i++) director.update(dt, { position: { x: 5, z: 0 }, ...idle });
    for (let z = 0; z <= 605; z += 60 * dt) director.update(dt, { position: { x: 5, z }, ...idle });
    expect(director.result).toMatchObject({ place: 1, racers: 4, reward: { medal: 'gold', credits: 1300, reputation: 70 } });
    expect(progress.medal('sprint')).toBe('gold');
  });
});
