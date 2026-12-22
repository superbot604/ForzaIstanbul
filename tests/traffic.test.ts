import { beforeAll, describe, expect, it } from 'vitest';
import { createTrafficNetwork, sampleLane, Traffic, TRAFFIC, type LanePoint, type TrafficFocus } from '../src/game/traffic';
import { TrafficBodies, TRAFFIC_BODY } from '../src/game/trafficBodies';
import type { Point } from '../src/map/build/geometry';
import type { RoadFeature } from '../src/map/build/osm';
import { buildTraffic } from '../src/map/build/traffic';
import { extractFeatures, type OsmElement } from '../src/map/build/osm';
import { createProjection } from '../src/map/projection';
import { TRAFFIC_UNIT, type TrafficFile, type TrafficLink } from '../src/map/trafficFormat';
import { createPhysicsWorld, initPhysics, RAPIER } from '../src/physics/world';

const dt = 1 / 60;
const REGION = { minX: -1000, minZ: -1000, maxX: 1000, maxZ: 1000 };
const flat = () => 0;

function road(id: number, line: Point[], extra: Partial<RoadFeature> = {}): RoadFeature {
  return { id, kind: 'secondary', width: 9, tunnel: false, bridge: false, line, ...extra };
}

/** Dünya metresinden bağ kurar; noktalar `x, z` çiftleridir, yükseklik sıfırdır. */
function link(a: number, b: number, points: [number, number][], extra: Partial<TrafficLink> = {}): TrafficLink {
  return { a, b, k: 'secondary', w: 9, p: points.flatMap(([x, z]) => [x / TRAFFIC_UNIT, 0, z / TRAFFIC_UNIT]), ...extra };
}

/** Uzakta duran oyuncu: trafiği etkilemez ama araçlar havuza da dönmez. */
const away: TrafficFocus = { x: 0, y: 100, z: 0, vx: 0, vz: 0 };

/** Güneye giden 600 m düz yol. */
function straight(extra: Partial<TrafficLink> = {}): TrafficFile {
  return { v: 1, nodes: 2, links: [link(0, 1, [[0, -300], [0, 300]], extra)] };
}

/** Kenarı 240 m olan kare: dört düğüm, dört bağ. */
function square(): TrafficFile {
  const corners: [number, number][] = [[-120, -120], [120, -120], [120, 120], [-120, 120]];
  return { v: 1, nodes: 4, links: corners.map((corner, i) => link(i, (i + 1) % 4, [corner, corners[(i + 1) % 4]!])) };
}

function run(traffic: Traffic, seconds: number, focus: TrafficFocus = away, each?: () => void): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    traffic.update(dt, focus);
    each?.();
  }
}

describe('trafik ağı derlemesi', () => {
  it('yolları kavşakta böler ve ortak noktayı tek düğüm yapar', () => {
    const file = buildTraffic([road(1, [[-200, 0], [0, 0], [200, 0]]), road(2, [[0, -200], [0, 0], [0, 200]])], REGION, flat);
    expect(file.links).toHaveLength(4);
    expect(file.nodes).toBe(5);
    // Dört bağın hepsi ortadaki düğüme değer.
    const center = file.links.map((l) => [l.a, l.b]).flat().reduce((count, node) => count.set(node, (count.get(node) ?? 0) + 1), new Map<number, number>());
    expect(Math.max(...center.values())).toBe(4);
  });

  it('tek yönlü yolu gidiş yönünde yazar; ters etiketli yol çevrilir', () => {
    const file = buildTraffic([road(1, [[0, 0], [300, 0]], { oneWay: -1 }), road(2, [[0, 50], [300, 50]], { oneWay: 1 })], REGION, flat);
    const [reversed, forward] = file.links;
    expect(reversed!.o).toBe(1);
    expect(reversed!.p[0]).toBe(3000);
    expect(reversed!.p[reversed!.p.length - 3]).toBe(0);
    expect(forward!.p[0]).toBe(0);
  });

  it('OpenStreetMap etiketinden tek yönü okur', () => {
    const elements: OsmElement[] = [
      { type: 'node', id: 1, lat: 41.048, lon: 29.015 },
      { type: 'node', id: 2, lat: 41.049, lon: 29.015 },
      { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'primary', oneway: 'yes' } },
      { type: 'way', id: 11, nodes: [1, 2], tags: { highway: 'residential', oneway: '-1' } },
      { type: 'way', id: 12, nodes: [1, 2], tags: { highway: 'residential' } },
    ];
    const roads = extractFeatures(elements, createProjection({ lat: 41.048, lon: 29.015 })).roads;
    expect(roads.map((r) => r.oneWay)).toEqual([1, -1, undefined]);
  });

  it('bölge kenarından içeride biter, yaya ve servis yollarını almaz, kısa çıkmazı ayıklar', () => {
    const file = buildTraffic(
      [
        road(1, [[-1500, 0], [1500, 0]]),
        road(2, [[0, 0], [0, 40]]),
        road(3, [[100, 0], [100, 400]], { kind: 'service' }),
        road(4, [[200, 0], [200, 400]], { kind: 'pedestrian' }),
      ],
      REGION, flat,
    );
    // Kısa çıkmaz ayıklanınca ana yol tek bağ olarak kalmaz ama bütün bağlar aynı doğru üstündedir.
    for (const l of file.links) {
      for (let i = 0; i < l.p.length; i += 3) {
        expect(Math.abs(l.p[i]! * TRAFFIC_UNIT)).toBeLessThanOrEqual(970.01);
        expect(l.p[i + 2]).toBe(0);
      }
    }
    const length = file.links.reduce((sum, l) => sum + Math.abs(l.p[l.p.length - 3]! - l.p[0]!) * TRAFFIC_UNIT, 0);
    expect(length).toBeCloseTo(1940, 0);
  });

  it('yüksekliği yol boyunca örnekler: iki köşe arasındaki tümsek kaybolmaz', () => {
    const file = buildTraffic([road(1, [[0, 0], [300, 0]])], REGION, (x) => (x > 100 && x < 200 ? 5 : 0));
    const heights = file.links[0]!.p.filter((_, i) => i % 3 === 1);
    expect(Math.max(...heights)).toBe(50);
    expect(heights[0]).toBe(0);
  });
});

describe('trafik ağı', () => {
  it('tek yönlü bağdan ters yönde çıkış vermez', () => {
    const network = createTrafficNetwork(straight({ o: 1 }));
    expect(network.exits[0]).toHaveLength(1);
    expect(network.exits[1]).toHaveLength(0);
    expect(createTrafficNetwork(straight()).exits[1]).toHaveLength(1);
  });

  it('bağ üzerindeki nokta iki yönde de gidiş yönüne bakar', () => {
    const network = createTrafficNetwork(straight());
    const point: LanePoint = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, curve: 0 };
    expect(sampleLane(network.links[0]!, 1, 100, point)).toMatchObject({ x: 0, z: -200 });
    expect(point.yaw).toBeCloseTo(0);
    sampleLane(network.links[0]!, -1, 100, point);
    expect(point.z).toBeCloseTo(200);
    expect(Math.abs(point.yaw)).toBeCloseTo(Math.PI);
  });
});

describe('trafik sürücüsü', () => {
  it('yolun sağından gider ve seyir hızına çıkar', () => {
    const traffic = new Traffic(createTrafficNetwork(straight()), 1);
    const car = traffic.cars[0]!;
    traffic.place(car, 0, 1, 20);
    run(traffic, 12);
    // Güneye (+Z) giden aracın sağı batıdır (-X).
    expect(car.x).toBeLessThan(-1.5);
    expect(car.x).toBeGreaterThan(-4);
    expect(car.speed).toBeGreaterThan(TRAFFIC.cruise.secondary! * 0.8);
    expect(car.speed).toBeLessThanOrEqual(TRAFFIC.cruise.secondary! * 1.13);
    // Ters yönde giden araç yolun öbür yanındadır.
    traffic.place(car, 0, -1, 20);
    run(traffic, 5);
    expect(car.x).toBeGreaterThan(1.5);
  });

  it('köşeden önce yavaşlar, köşeyi yoldan çıkmadan döner', () => {
    const network = createTrafficNetwork(square());
    const traffic = new Traffic(network, 1);
    const car = traffic.cars[0]!;
    traffic.place(car, 0, 1, 100);
    let slowest = Infinity;
    let widest = 0;
    run(traffic, 60, away, () => {
      slowest = Math.min(slowest, car.speed);
      // Kare, eksenlere hizalı dört yoldur: yol eksenine uzaklık, en yakın kenara uzaklıktır.
      widest = Math.max(widest, Math.min(Math.abs(Math.abs(car.x) - 120), Math.abs(Math.abs(car.z) - 120)));
    });
    expect(car.active).toBe(true);
    expect(slowest).toBeLessThan(6.5);
    expect(slowest).toBeGreaterThan(2);
    // Yolun yarı genişliği 4,5 m: aracın merkezi yoldan çıkmaz.
    expect(widest).toBeLessThan(4.5);
  });

  it('önünde duran oyuncunun arkasında durur, oyuncu çekilince yoluna devam eder', () => {
    const traffic = new Traffic(createTrafficNetwork(straight()), 1);
    const car = traffic.cars[0]!;
    traffic.place(car, 0, 1, 20);
    const blocker: TrafficFocus = { x: car.x, y: 0, z: -150, vx: 0, vz: 0 };
    run(traffic, 20, blocker);
    expect(car.speed).toBeLessThan(0.05);
    expect(blocker.z - car.z).toBeGreaterThan(5);
    expect(blocker.z - car.z).toBeLessThan(12);
    expect(car.braking).toBe(true);
    run(traffic, 6, { ...blocker, x: 60 });
    expect(car.speed).toBeGreaterThan(6);
  });

  it('köprünün üstündeki oyuncu alttaki yolda engel sayılmaz', () => {
    const traffic = new Traffic(createTrafficNetwork(straight()), 1);
    const car = traffic.cars[0]!;
    traffic.place(car, 0, 1, 20);
    run(traffic, 14, { x: car.x, y: 8, z: -150, vx: 0, vz: 0 });
    expect(car.z).toBeGreaterThan(-140);
  });

  it('öndeki yavaş aracın arkasında boşluk bırakır', () => {
    const traffic = new Traffic(createTrafficNetwork(straight()), 2);
    const [slow, fast] = traffic.cars as [(typeof traffic.cars)[number], (typeof traffic.cars)[number]];
    traffic.place(slow, 0, 1, 80);
    traffic.place(fast, 0, 1, 20);
    slow.pace = 0.5;
    fast.pace = 1.1;
    let closest = Infinity;
    run(traffic, 30, away, () => {
      closest = Math.min(closest, slow.z - fast.z);
    });
    expect(closest).toBeGreaterThan(TRAFFIC.gap * 0.8);
    expect(fast.speed).toBeLessThan(TRAFFIC.cruise.secondary! * 0.62);
  });

  it('dar sokakta karşılaşan iki araç kenara çekilip birbirinin yanından geçer', () => {
    const traffic = new Traffic(createTrafficNetwork(straight({ k: 'street', w: 4 })), 2);
    const [south, north] = traffic.cars as [(typeof traffic.cars)[number], (typeof traffic.cars)[number]];
    traffic.place(south, 0, 1, 200);
    traffic.place(north, 0, -1, 200);
    let closest = Infinity;
    run(traffic, 40, away, () => {
      if (south.active && north.active) closest = Math.min(closest, Math.hypot(south.x - north.x, south.z - north.z));
    });
    expect(closest).toBeGreaterThan(2);
    // İkisi de yoluna devam etmiştir.
    expect(south.z).toBeGreaterThan(100);
    expect(north.z).toBeLessThan(-100);
  });

  it('yolun sonuna gelen araç havuza döner', () => {
    const traffic = new Traffic(createTrafficNetwork(straight({ o: 1 })), 1);
    const car = traffic.cars[0]!;
    traffic.place(car, 0, 1, 500);
    let left = false;
    // Havuz boşalan yeri hemen doldurur; aracın yoldan çekildiği an yakalanır.
    run(traffic, 20, away, () => {
      left ||= !car.active || car.life > 1;
    });
    expect(left).toBe(true);
  });
});

describe('trafik havuzu', () => {
  /** 2 km'lik ızgara: 200 m aralıklı yollar. */
  function grid(): TrafficFile {
    const links: TrafficLink[] = [];
    const node = (i: number, j: number) => j * 11 + i;
    for (let j = 0; j <= 10; j++) {
      for (let i = 0; i <= 10; i++) {
        const x = (i - 5) * 200, z = (j - 5) * 200;
        if (i < 10) links.push(link(node(i, j), node(i + 1, j), [[x, z], [x + 200, z]]));
        if (j < 10) links.push(link(node(i, j), node(i, j + 1), [[x, z], [x, z + 200]]));
      }
    }
    return { v: 1, nodes: 121, links };
  }
  /** Oyuncu yolun dışında durur. */
  const player: TrafficFocus = { x: 37, y: 0, z: 61, vx: 0, vz: 0 };

  it('araçlar oyuncunun uzağında doğar ve istenen sayıya ulaşır', () => {
    const traffic = new Traffic(createTrafficNetwork(grid()), 12, 5);
    const born: number[] = [];
    const lives = traffic.cars.map(() => 0);
    run(traffic, 8, player, () => {
      traffic.cars.forEach((car, i) => {
        if (car.life !== lives[i]) {
          lives[i] = car.life;
          born.push(Math.hypot(car.x - player.x, car.z - player.z));
        }
      });
    });
    expect(traffic.count).toBe(12);
    expect(Math.min(...born)).toBeGreaterThanOrEqual(TRAFFIC.spawnNear - 5);
    expect(Math.max(...born)).toBeLessThanOrEqual(TRAFFIC.spawnNear + TRAFFIC.spawnDepth + 5);
  });

  it('hızlı giden oyuncuda araçlar daha uzakta doğar', () => {
    const traffic = new Traffic(createTrafficNetwork(grid()), 12, 5);
    const fast: TrafficFocus = { ...player, vz: 60 };
    traffic.update(dt, fast);
    run(traffic, 3, fast);
    const nearest = Math.min(...traffic.cars.filter((car) => car.active).map((car) => Math.hypot(car.x, car.z)));
    expect(nearest).toBeGreaterThan(TRAFFIC.spawnNear + 60 * TRAFFIC.spawnLead - 60);
  });

  it('oyuncu uzaklaşınca araçlar havuza döner, sayı düşünce fazlası çekilir, temizlenince yol boşalır', () => {
    const traffic = new Traffic(createTrafficNetwork(grid()), 12, 5);
    run(traffic, 6, player);
    traffic.target = 4;
    run(traffic, 0.1, player);
    expect(traffic.count).toBe(4);
    traffic.target = 0;
    run(traffic, 0.1, { ...player, x: 5000 });
    expect(traffic.count).toBe(0);
    traffic.target = 12;
    run(traffic, 6, player);
    traffic.clear();
    expect(traffic.count).toBe(0);
  });

  it('aynı tohum aynı trafiği verir', () => {
    const snapshot = (seed: number) => {
      const traffic = new Traffic(createTrafficNetwork(grid()), 10, seed);
      run(traffic, 20, player);
      return traffic.cars.map((car) => [car.x, car.z, car.speed, car.style, car.paint]);
    };
    expect(snapshot(3)).toEqual(snapshot(3));
    expect(snapshot(3)).not.toEqual(snapshot(4));
  });

  it('uzun süre dolaşan araçlar birbirinin içinden geçmez', () => {
    const traffic = new Traffic(createTrafficNetwork(grid()), 14, 9);
    let overlaps = 0;
    let samples = 0;
    run(traffic, 240, player, () => {
      samples++;
      if (samples % 6 !== 0) return;
      for (let i = 0; i < traffic.cars.length; i++) {
        for (let j = i + 1; j < traffic.cars.length; j++) {
          const a = traffic.cars[i]!, b = traffic.cars[j]!;
          if (a.active && b.active && Math.hypot(a.x - b.x, a.z - b.z) < 1.6) overlaps++;
        }
      }
    });
    expect(overlaps).toBe(0);
  });
});

describe('trafik gövdeleri', () => {
  beforeAll(() => initPhysics());

  function setup() {
    const physics = createPhysicsWorld(dt);
    physics.createCollider(RAPIER.ColliderDesc.cuboid(5000, 1, 5000).setTranslation(0, -1, 0).setFriction(0.8));
    const traffic = new Traffic(createTrafficNetwork(straight()), 1);
    const car = traffic.cars[0]!;
    traffic.place(car, 0, 1, 300);
    car.speed = 0;
    car.pace = 0.0001;
    // Oyuncu: aracın 40 m gerisinde, aynı şeritte duran bir kutu.
    const player = physics.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(car.x, 0.6, car.z - 40));
    const collider = physics.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.5, 2.1).setMass(1350).setFriction(0.1), player);
    const bodies = new TrafficBodies(physics, traffic, [{ halfWidth: 0.9, halfLength: 2.2, height: 1.4 }], () => collider);
    const step = (seconds: number, speed: number | null) => {
      for (let i = 0; i < Math.round(seconds / dt); i++) {
        if (speed !== null) player.setLinvel({ x: 0, y: player.linvel().y, z: speed }, true);
        const t = player.translation(), v = player.linvel();
        const focus = { x: t.x, y: 0, z: t.z, vx: v.x, vz: v.z };
        bodies.readBack();
        traffic.update(dt, focus);
        bodies.drive(dt, focus);
        physics.step();
      }
    };
    return { traffic, car, player, bodies, step };
  }

  it('hızla çarpan oyuncu aracı savurur; araç kazalı kalır ve sonra kaldırılır', () => {
    const { traffic, car, player, bodies, step } = setup();
    const startZ = car.z;
    // Çarpışmaya kadar oyuncu sabit hızla sürülür, sonra serbest bırakılır.
    step(1.6, 22);
    step(1.5, null);
    expect(bodies.wrecks).toBe(1);
    expect(car.free).toBe(true);
    expect(car.z).toBeGreaterThan(startZ + 3);
    // Oyuncu duvara çarpmış gibi durmaz: hızının bir kısmını korur ya da aracı önünde iter.
    expect(player.translation().z).toBeGreaterThan(startZ - 6);
    traffic.target = 0;
    step(TRAFFIC_BODY.wreckLimit + 1, null);
    expect(car.active).toBe(false);
    expect(bodies.wrecks).toBe(0);
  });

  it('yavaşça yaslanan oyuncu aracı itemez: araç trafik mantığında kalır', () => {
    const { car, player, bodies, step } = setup();
    const startZ = car.z;
    step(22, 2);
    expect(bodies.wrecks).toBe(0);
    expect(car.free).toBe(false);
    expect(car.z).toBeCloseTo(startZ, 0);
    expect(player.translation().z).toBeLessThan(startZ - 3.5);
  });

  it('yanından hızla geçen oyuncu aracı kazalı yapmaz', () => {
    const { car, player, bodies, step } = setup();
    player.setTranslation({ x: car.x + 3.4, y: 0.6, z: car.z - 40 }, true);
    step(3, 25);
    expect(bodies.wrecks).toBe(0);
    expect(car.free).toBe(false);
    expect(car.active).toBe(true);
  });
});
