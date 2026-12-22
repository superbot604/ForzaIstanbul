import { beforeAll, describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT, type DriveInput } from '../src/input/input';
import { createPhysicsWorld, initPhysics, RAPIER } from '../src/physics/world';
import { Vehicle } from '../src/vehicle/vehicle';
import { PROPS, SPAWN } from '../src/world/trackLayout';
import { createTrackPhysics } from '../src/world/trackPhysics';

const STEP = 1 / 60;

function setup() {
  const world = createPhysicsWorld(STEP);
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 1, 5000).setTranslation(0, -1, 0).setFriction(1));
  const vehicle = new Vehicle(world, SPAWN);
  const run = (input: Partial<DriveInput>, seconds: number, each?: () => void) => {
    for (let i = 0; i < Math.round(seconds / STEP); i++) {
      vehicle.update({ ...NEUTRAL_INPUT, ...input }, STEP);
      world.step();
      each?.();
    }
  };
  /** Aracı verilen hıza (km/sa) çıkarır. */
  const reach = (kmh: number) => {
    for (let i = 0; i < 3000 && vehicle.speedKmh() < kmh; i++) run({ throttle: 1 }, STEP);
  };
  return { world, vehicle, run, reach };
}

describe('araç fiziği', () => {
  beforeAll(() => initPhysics());

  it('tekerleklerinin üstüne oturur ve yerinde durur', () => {
    const { vehicle, run } = setup();
    run({}, 3);
    const { position } = vehicle.pose();
    expect(vehicle.wheelStates().every((wheel) => wheel.grounded)).toBe(true);
    expect(vehicle.uprightness()).toBeGreaterThan(0.999);
    expect(Math.hypot(position.x, position.z)).toBeLessThan(0.05);
    expect(position.y).toBeGreaterThan(0.4);
    expect(position.y).toBeLessThan(0.8);
  });

  it('gazla +Z yönünde hızlanır ve azami hızı aşmaz', () => {
    const { vehicle, run } = setup();
    run({}, 1);
    let secondsTo100 = 0;
    run({ throttle: 1 }, 8, () => {
      if (vehicle.speedKmh() < 100) secondsTo100 += STEP;
    });
    expect(secondsTo100).toBeGreaterThan(2.5);
    expect(secondsTo100).toBeLessThan(7);
    expect(vehicle.pose().position.z).toBeGreaterThan(50);
    expect(Math.abs(vehicle.pose().position.x)).toBeLessThan(0.5);
    // Tekerlekler ileri yönde döner (çizimde +X ekseni çevresinde artı).
    expect(vehicle.wheelStates()[0]!.spin).toBeGreaterThan(0);

    run({ throttle: 1 }, 25);
    expect(vehicle.speedKmh()).toBeLessThanOrEqual(vehicle.tuning.topSpeed * 3.6 + 1);
    expect(vehicle.speedKmh()).toBeGreaterThan(180);
  });

  it('frenle durur, basılı tutulunca geri gider', () => {
    const { vehicle, run, reach } = setup();
    run({}, 1);
    reach(100);
    const start = vehicle.pose().position.z;
    let stopDistance = 0;
    run({ brake: 1 }, 5, () => {
      if (vehicle.forwardSpeed() > 0.5) stopDistance = vehicle.pose().position.z - start;
    });
    expect(stopDistance).toBeGreaterThan(20);
    expect(stopDistance).toBeLessThan(70);
    run({ brake: 1 }, 3);
    expect(vehicle.forwardSpeed()).toBeLessThan(-3);
    expect(-vehicle.forwardSpeed()).toBeLessThanOrEqual(vehicle.tuning.reverseTopSpeed + 0.5);
  });

  it('sağa direksiyon aracı sağa (-X) götürür', () => {
    for (const steer of [1, -1]) {
      const { vehicle, run, reach } = setup();
      run({}, 1);
      reach(50);
      run({ throttle: 0.5, steer }, 2);
      expect(Math.sign(vehicle.pose().position.x)).toBe(-steer);
      expect(vehicle.wheelStates()[0]!.steering * steer).toBeLessThan(0);
      expect(vehicle.wheelStates()[2]!.steering).toBe(0);
    }
  });

  it('yüksek hızda sert dönüşte devrilmez', () => {
    for (const kmh of [60, 120, 180]) {
      const { vehicle, run, reach } = setup();
      run({}, 1);
      reach(kmh);
      let lowest = 1;
      run({ throttle: 1, steer: 1 }, 4, () => (lowest = Math.min(lowest, vehicle.uprightness())));
      run({ steer: -1, handbrake: true }, 3, () => (lowest = Math.min(lowest, vehicle.uprightness())));
      expect(lowest).toBeGreaterThan(0.9);
    }
  });

  it('el freni aracı dönüşün içine çabuk savurur', () => {
    for (const kmh of [50, 90, 140]) {
      for (const steer of [1, -1]) {
        const { vehicle, run, reach } = setup();
        run({}, 1);
        reach(kmh);
        // Gaz basılıyken bile: direksiyon ve el freni aynı anda.
        let turned = 0;
        let secondsTo90 = 0;
        run({ steer, handbrake: true, throttle: 1 }, 1.5, () => {
          turned += -steer * vehicle.body.angvel().y * STEP;
          if (turned < Math.PI / 2) secondsTo90 += STEP;
        });
        expect(secondsTo90).toBeLessThan(0.9);
      }
    }
  });

  it('kısa bir el freni dokunuşu da arkayı kaydırır', () => {
    const turnedBy = (handbrake: boolean) => {
      const { vehicle, run, reach } = setup();
      run({}, 1);
      reach(90);
      let turned = 0;
      const track = () => (turned += -vehicle.body.angvel().y * STEP);
      run({ steer: 1 }, 0.3, track);
      run({ steer: 1, handbrake }, 0.4, track);
      return turned;
    };
    expect(turnedBy(true)).toBeGreaterThan(turnedBy(false) * 1.4);
  });

  it('düz gidişte el freni aracı durdurur ve savurmaz', () => {
    const { vehicle, run, reach } = setup();
    run({}, 1);
    reach(100);
    let seconds = 0;
    run({ handbrake: true }, 6, () => {
      if (vehicle.speedKmh() > 3) seconds += STEP;
    });
    expect(seconds).toBeLessThan(5.5);
    expect(Math.abs(vehicle.pose().position.x)).toBeLessThan(1);
    expect(vehicle.uprightness()).toBeGreaterThan(0.99);
  });

  it('el freni bırakılınca arka tutuş geri gelir', () => {
    const { vehicle, run, reach } = setup();
    run({}, 1);
    reach(60);
    run({ handbrake: true }, 0.3);
    run({ throttle: 1 }, 6);
    // Tutuş geri gelmeseydi araç hızlanırken savrulurdu.
    expect(Math.abs(vehicle.body.angvel().y)).toBeLessThan(0.05);
    expect(vehicle.speedKmh()).toBeGreaterThan(120);
  });

  /** Hızın gövdeye göre açısı (derece): 0 düz gidiyor, büyük değer yan kayıyor. */
  const slipDegrees = (vehicle: Vehicle) => {
    const v = vehicle.body.linvel();
    const delta = Math.atan2(v.x, v.z) - vehicle.heading();
    return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)) * 180) / Math.PI;
  };

  it('tam direksiyonda her hızda tutuş sınırında döner, spin atmaz', () => {
    for (const kmh of [50, 90, 140, 200]) {
      for (const throttle of [1, 0]) {
        const { vehicle, run, reach } = setup();
        run({}, 1);
        reach(kmh);
        let worst = 0;
        let lateral = 0;
        run({ steer: 1, throttle }, 3, () => {
          worst = Math.max(worst, slipDegrees(vehicle));
          lateral = Math.abs(vehicle.body.angvel().y * vehicle.forwardSpeed()) / 9.81;
        });
        // Gazla hafif arka kayması olur ama araç toparlanır; yanal ivme 1 g dolayındadır.
        expect(worst).toBeLessThan(30);
        expect(lateral).toBeGreaterThan(0.5);
        expect(lateral).toBeLessThan(2);
      }
    }
  });

  it('düşük viteste tam gaz ve direksiyon arkayı kaydırır', () => {
    const { vehicle, run, reach } = setup();
    run({}, 1);
    reach(40);
    let worst = 0;
    run({ steer: 1, throttle: 1 }, 2, () => (worst = Math.max(worst, slipDegrees(vehicle))));
    expect(worst).toBeGreaterThan(8);
    expect(vehicle.slip()).toBeGreaterThan(0);
  });

  it('virajda fren aracı savurmaz', () => {
    const { vehicle, run, reach } = setup();
    run({}, 1);
    reach(140);
    run({ steer: 1, throttle: 1 }, 1);
    let worst = 0;
    run({ steer: 1, brake: 1 }, 2, () => (worst = Math.max(worst, slipDegrees(vehicle))));
    expect(worst).toBeLessThan(15);
    expect(vehicle.speedKmh()).toBeLessThan(80);
  });

  it('şerit değiştirme iz bırakmadan biter', () => {
    for (const kmh of [60, 120, 180]) {
      const { vehicle, run, reach } = setup();
      run({}, 1);
      reach(kmh);
      const from = vehicle.pose().position.x;
      run({ steer: 1, throttle: 1 }, 0.3);
      run({ throttle: 1 }, 0.2);
      run({ steer: -1, throttle: 1 }, 0.3);
      run({ throttle: 1 }, 2);
      // Araç sağa geçmiş, yeniden düz gidiyor ve dönmüyor.
      expect(vehicle.pose().position.x - from).toBeLessThan(-1);
      expect(Math.abs(vehicle.heading())).toBeLessThan(0.05);
      expect(Math.abs(vehicle.body.angvel().y)).toBeLessThan(0.02);
    }
  });

  it('el freni kayması bırakılınca araç kendini toparlar', () => {
    const { vehicle, run, reach } = setup();
    run({}, 1);
    reach(110);
    run({ steer: 1, handbrake: true }, 0.6);
    expect(slipDegrees(vehicle)).toBeGreaterThan(8);
    run({}, 3.5);
    expect(slipDegrees(vehicle)).toBeLessThan(3);
    expect(Math.abs(vehicle.body.angvel().y)).toBeLessThan(0.05);
  });

  it('yokuşta girdi yokken yerinde durur', () => {
    for (const [pitch, roll] of [[0.17, 0], [0, 0.17], [-0.3, 0]] as const) {
      const world = createPhysicsWorld(STEP);
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(500, 1, 500)
          .setTranslation(0, -1, 0)
          .setRotation({ x: Math.sin(pitch / 2), y: 0, z: Math.sin(roll / 2), w: Math.cos(Math.hypot(pitch, roll) / 2) })
          .setFriction(1),
      );
      const vehicle = new Vehicle(world, { position: { x: 0, y: 1.2, z: 0 }, rotation: SPAWN.rotation });
      const step = (seconds: number) => {
        for (let i = 0; i < seconds / STEP; i++) {
          vehicle.update(NEUTRAL_INPUT, STEP);
          world.step();
        }
      };
      step(2);
      const from = vehicle.pose().position;
      step(5);
      const to = vehicle.pose().position;
      expect(Math.hypot(to.x - from.x, to.z - from.z)).toBeLessThan(0.1);
    }
  });

  it('motor durumu vitesi, deviri ve kesilen gazı bildirir', () => {
    const { vehicle, run } = setup();
    run({}, 1);
    const idle = vehicle.engine();
    expect(idle.gear).toBe(1);
    expect(idle.rpm).toBeCloseTo(idle.idleRpm, -2);
    expect(idle.throttle).toBe(0);
    let shifts = 0;
    let top = 1;
    run({ throttle: 1 }, 10, () => {
      const engine = vehicle.engine();
      expect(engine.rpm).toBeLessThanOrEqual(engine.redlineRpm);
      if (engine.shifting) {
        shifts++;
        expect(engine.throttle).toBe(0);
      }
      top = Math.max(top, engine.gear);
    });
    expect(top).toBeGreaterThanOrEqual(4);
    expect(shifts).toBeGreaterThan(0);
    run({ brake: 1 }, 8);
    expect(vehicle.engine().gear).toBe(-1);
  });

  it('havada yatan araç düzelir ve tekerleklerinin üstüne iner', () => {
    const { vehicle, run } = setup();
    // 6 m yukarıdan, 35° yana ve öne yatık, dönerek bırakılır.
    const tilt = 0.3;
    vehicle.place({ position: { x: 0, y: 6, z: 0 }, rotation: { x: tilt, y: 0, z: tilt, w: Math.sqrt(1 - 2 * tilt * tilt) } });
    vehicle.body.setAngvel({ x: 1.5, y: 0, z: 1.5 }, true);
    vehicle.body.setLinvel({ x: 0, y: 0, z: 25 }, true);
    let lowest = 1;
    run({}, 4, () => (lowest = Math.min(lowest, vehicle.uprightness())));
    expect(lowest).toBeGreaterThan(0.5);
    expect(vehicle.uprightness()).toBeGreaterThan(0.98);
    expect(vehicle.grounded()).toBe(true);
  });

  it('ters dönen araç düzeltilir', () => {
    const { vehicle, run } = setup();
    vehicle.place({ position: { x: 5, y: 2, z: 5 }, rotation: { x: 0, y: 0, z: 1, w: 0 } });
    run({}, 2);
    expect(vehicle.uprightness()).toBeLessThan(0);
    vehicle.recover();
    run({}, 2);
    expect(vehicle.uprightness()).toBeGreaterThan(0.99);
    expect(vehicle.grounded()).toBe(true);
    expect(vehicle.speedKmh()).toBeLessThan(1);
  });
});

describe('test pisti', () => {
  beforeAll(() => initPhysics());

  it('araç rampadan sıçrar ve tekerleklerinin üstüne iner', () => {
    const world = createPhysicsWorld(STEP);
    createTrackPhysics(world);
    // Rampanın 50 m gerisinden, rampaya doğru.
    const vehicle = new Vehicle(world, { position: { x: 40, y: 1, z: 0 }, rotation: SPAWN.rotation });
    let airborne = 0;
    let highest = 0;
    for (let i = 0; i < 8 / STEP; i++) {
      vehicle.update({ ...NEUTRAL_INPUT, throttle: vehicle.pose().position.z < 66 ? 1 : 0 }, STEP);
      world.step();
      if (!vehicle.grounded()) airborne++;
      highest = Math.max(highest, vehicle.pose().position.y);
    }
    expect(airborne * STEP).toBeGreaterThan(0.4);
    expect(highest).toBeGreaterThan(1.5);
    expect(vehicle.uprightness()).toBeGreaterThan(0.9);
    expect(vehicle.grounded()).toBe(true);
  });

  it('koniler ve sandıklar yerinde durur, çarpınca savrulur', () => {
    const world = createPhysicsWorld(STEP);
    const bodies = createTrackPhysics(world);
    expect(bodies).toHaveLength(PROPS.length);
    for (let i = 0; i < 2 / STEP; i++) world.step();
    bodies.forEach((body, i) => {
      const at = body.translation();
      const from = PROPS[i]!.position;
      expect(Math.hypot(at.x - from.x, at.y - from.y, at.z - from.z)).toBeLessThan(0.05);
    });

    const coneIndex = PROPS.findIndex((prop) => prop.shape === 'cone');
    const cone = PROPS[coneIndex]!.position;
    const vehicle = new Vehicle(world, { position: { x: cone.x, y: 1, z: cone.z - 15 }, rotation: SPAWN.rotation });
    for (let i = 0; i < 4 / STEP; i++) {
      vehicle.update({ ...NEUTRAL_INPUT, throttle: 1 }, STEP);
      world.step();
    }
    const moved = bodies[coneIndex]!.translation();
    expect(Math.hypot(moved.x - cone.x, moved.z - cone.z)).toBeGreaterThan(0.5);
    expect(vehicle.uprightness()).toBeGreaterThan(0.9);
  });
});
