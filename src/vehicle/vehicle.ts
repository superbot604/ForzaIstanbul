import { DEFAULT_TUNING, type VehicleTuning } from '../config/vehicle';
import type { DriveInput } from '../input/input';
import { RAPIER } from '../physics/world';
import { computeDrive, stepSteering } from './drive';
import { Drivetrain, type DrivetrainState } from './drivetrain';
import { speedGrip, tireForce } from './tire';

export interface Pose {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
}

/** Tekerlek sırası: ön sol, ön sağ, arka sol, arka sağ. */
export const WHEEL_COUNT = 4;
const FRONT = [0, 1] as const;

type Vec3 = { x: number; y: number; z: number };
const GRAVITY = -9.81;
/** Tutunma kuvvetinin, temas noktasının hızını bir adımda ne kadar sıfırladığı (1 tümü). */
const HOLD_GAIN = 0.8;
/** Gövdenin duvara ve yere sürtünmesi: düşük tutulur, araç sürtünüp kayar, takılıp devrilmez. */
const CHASSIS_FRICTION = 0.12;
/** Patinajda tekerleğin yol hızına eklenen dönüş hızı (m/s, tam patinajda). */
const SPIN_SPEED = 9;

export interface WheelState {
  /** Tekerlek merkezinin gövde yerel konumu (m). */
  x: number;
  y: number;
  z: number;
  /** Direksiyon açısı (rad, gövde Y ekseni çevresinde). */
  steering: number;
  /** Aks çevresindeki dönüş (rad). */
  spin: number;
  grounded: boolean;
  /** Lastiğin kayması, 0..1. */
  slide: number;
}

/** Motorun o anki durumu; ses ve göstergeler buradan okur. */
export interface EngineState {
  /** Devir (devir/dk). */
  rpm: number;
  idleRpm: number;
  redlineRpm: number;
  /** Vites: 1'den başlar, geri viteste -1. */
  gear: number;
  /** Motora giden gaz, 0..1; vites değişirken kesilir. */
  throttle: number;
  shifting: boolean;
  /** Devir kesici devrede mi. */
  limiter: boolean;
}

/**
 * Süspansiyonlu, dört tekerli araç. Tekerlekler ışın atımıyla yere basar (gerçek tekerlek gövdesi yoktur).
 * Çizimden bağımsızdır; yalnızca fizik durumunu tutar.
 */
export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly tuning: VehicleTuning;
  private readonly controller: RAPIER.DynamicRayCastVehicleController;
  private steering = 0;
  private readonly drivetrain: Drivetrain;
  private engineState: DrivetrainState;
  private engineThrottle = 0;
  /** Çekiş tekerleklerinin son adımdaki patinajı; devri yükseltir. */
  private driveSpin = 0;
  private readonly wheelSpeed = [0, 0, 0, 0];
  private readonly wheels: WheelState[] = [];
  /** Gövdenin dikey eksen çevresindeki eylemsizliği (kg·m²). */
  private readonly yawInertia: number;

  constructor(
    private readonly world: RAPIER.World,
    spawn: Pose,
    tuning: VehicleTuning = DEFAULT_TUNING,
  ) {
    // Ayarlar kopyalanır: garajdaki parçalar bu aracın ayarını değiştirir, ortak varsayılanı değil.
    this.tuning = { ...tuning };
    const t = this.tuning;
    this.drivetrain = new Drivetrain(t);
    this.engineState = { rpm: t.idleRpm, gear: 1, shifting: false, force: 0 };
    const half = t.chassisHalfExtents;

    // Kütle ve eylemsizlik elle verilir: ağırlık merkezini alçaltmak devrilmeyi azaltır.
    const width = half.x * 2;
    const height = half.y * 2;
    const length = half.z * 2;
    const inertia = {
      x: (t.mass / 12) * (height * height + length * length),
      y: (t.mass / 12) * (width * width + length * length),
      z: (t.mass / 12) * (width * width + height * height),
    };
    this.yawInertia = inertia.y;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.position.x, spawn.position.y, spawn.position.z)
        .setRotation(spawn.rotation)
        .setAdditionalMassProperties(t.mass, { x: 0, y: t.centerOfMassY, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 })
        .setAngularDamping(t.angularDamping)
        .setCanSleep(false)
        .setCcdEnabled(true),
    );
    world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(half.x - 0.08, half.y - 0.08, half.z - 0.08, 0.08)
        .setDensity(0)
        .setFriction(CHASSIS_FRICTION)
        .setRestitution(0.1),
      this.body,
    );

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;

    const down = { x: 0, y: -1, z: 0 };
    const axle = { x: -1, y: 0, z: 0 };
    const mounts = [
      { x: t.halfTrack, z: t.axleFrontZ },
      { x: -t.halfTrack, z: t.axleFrontZ },
      { x: t.halfTrack, z: t.axleRearZ },
      { x: -t.halfTrack, z: t.axleRearZ },
    ];
    mounts.forEach((mount, i) => {
      this.controller.addWheel(
        { x: mount.x, y: t.suspensionMountY, z: mount.z },
        down,
        axle,
        t.suspensionRestLength,
        t.wheelRadius,
      );
      this.controller.setWheelSuspensionStiffness(i, t.suspensionStiffness);
      this.controller.setWheelSuspensionCompression(i, t.suspensionCompression);
      this.controller.setWheelSuspensionRelaxation(i, t.suspensionRelaxation);
      this.controller.setWheelMaxSuspensionTravel(i, t.suspensionTravel);
      this.controller.setWheelMaxSuspensionForce(i, t.suspensionMaxForce);
      // Motorun kendi lastik sürtünmesi kapalıdır: yalnızca süspansiyonu çalışır, lastik kuvvetini
      // `tire.ts` hesaplar.
      this.controller.setWheelSideFrictionStiffness(i, 0);
      this.controller.setWheelFrictionSlip(i, 0);
      this.wheels.push({
        x: mount.x,
        y: t.suspensionMountY - t.suspensionRestLength,
        z: mount.z,
        steering: 0,
        spin: 0,
        grounded: false,
        slide: 0,
      });
    });
  }

  /** Yeni ayarları uygular (garajdan parça alınınca). Gövde ölçüleri ve süspansiyon değişmez. */
  retune(tuning: VehicleTuning): void {
    Object.assign(this.tuning, tuning);
  }

  /** Sabit adımda, `world.step()` çağrısından önce çağrılır. */
  update(input: DriveInput, dt: number): void {
    const t = this.tuning;
    const forward = this.localAxis(0, 0, 1);
    const left = this.localAxis(1, 0, 0);
    const up = this.localAxis(0, 1, 0);
    const v = this.body.linvel();
    const w = this.body.angvel();
    const speed = v.x * forward.x + v.y * forward.y + v.z * forward.z;
    const sideways = -(v.x * left.x + v.y * left.y + v.z * left.z);
    // Arka aksın kayma açısı (artı = arka sağa kayıyor): karşı direksiyon yardımı bunu izler.
    const rearSideways = sideways - (w.x * up.x + w.y * up.y + w.z * up.z) * t.axleRearZ;
    const slipAngle = Math.abs(speed) > 2 ? Math.atan2(rearSideways, Math.abs(speed)) : 0;
    const command = computeDrive(input, speed, t, slipAngle, Math.hypot(speed, sideways));
    this.steering = stepSteering(this.steering, command.steerTarget, dt, t, speed);

    const grounded = this.grounded();
    // Yan kayarken tekerlekler dönmeye devam eder: vites ve devir aracın toplam hızını izler,
    // böylece kaymadan çıkışta motor güç bandında kalır.
    const wheelSpeed = speed > -1 ? Math.hypot(speed, sideways) : speed;
    this.engineState = this.drivetrain.update(dt, command.throttle, command.reverse, wheelSpeed, this.driveSpin, grounded);
    this.engineThrottle = this.engineState.shifting ? 0 : command.throttle;

    this.body.resetForces(false);
    this.body.resetTorques(false);
    for (const i of FRONT) {
      // Motorun artı açısı sola çevirir; girdi "artı = sağ" olduğu için işaret çevrilir.
      this.controller.setWheelSteering(i, -this.steering);
    }
    // Koniler gibi hareketli nesneler tekerlek için zemin sayılmaz; onlara gövde çarpar.
    this.controller.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);

    // Direksiyonlu ön tekerleklerin yönü (gövde düzleminde).
    const sin = Math.sin(this.steering);
    const cos = Math.cos(this.steering);
    const steered = {
      x: forward.x * cos - left.x * sin,
      y: forward.y * cos - left.y * sin,
      z: forward.z * cos - left.z * sin,
    };
    const com = this.body.worldCom();
    const share = t.mass / WHEEL_COUNT;
    const brakeTotal = command.brake * t.brakeForce;
    let spin = 0;
    const gripBoost = speedGrip(Math.hypot(speed, sideways), t);

    for (let i = 0; i < WHEEL_COUNT; i++) {
      const wheel = this.wheels[i]!;
      const front = i < 2;
      const length = this.controller.wheelSuspensionLength(i) ?? t.suspensionRestLength;
      wheel.y = t.suspensionMountY - length;
      wheel.steering = front ? -this.steering : 0;
      wheel.grounded = this.controller.wheelIsInContact(i);
      wheel.slide = 0;
      const locked = !front && command.handbrake;

      let rolling = this.wheelSpeed[i]!;
      const point = wheel.grounded ? this.controller.wheelContactPoint(i) : null;
      const normal = wheel.grounded ? this.controller.wheelContactNormal(i) : null;
      if (point && normal) {
        // Temas düzleminde tekerleğin ileri ve yan yönü.
        const heading = front ? steered : forward;
        const along = heading.x * normal.x + heading.y * normal.y + heading.z * normal.z;
        let fx = heading.x - normal.x * along;
        let fy = heading.y - normal.y * along;
        let fz = heading.z - normal.z * along;
        const size = Math.hypot(fx, fy, fz) || 1;
        fx /= size;
        fy /= size;
        fz /= size;
        // Yan yön (sol): normal × ileri.
        const sx = normal.y * fz - normal.z * fy;
        const sy = normal.z * fx - normal.x * fz;
        const sz = normal.x * fy - normal.y * fx;

        // Temas noktasının hızı.
        const rx = point.x - com.x;
        const ry = point.y - com.y;
        const rz = point.z - com.z;
        const px = v.x + (w.y * rz - w.z * ry);
        const py = v.y + (w.z * rx - w.x * rz);
        const pz = v.z + (w.x * ry - w.y * rx);
        const vLong = px * fx + py * fy + pz * fz;
        const vLat = px * sx + py * sy + pz * sz;

        const axleShare = front ? 1 - t.rearDriveShare : t.rearDriveShare;
        const brakeShare = front ? t.brakeFrontShare : 1 - t.brakeFrontShare;
        const tire = tireForce(
          {
            vLong,
            vLat,
            load: this.controller.wheelSuspensionForce(i) ?? 0,
            grip: (front ? t.gripFront : t.gripRear) * gripBoost,
            drive: locked ? 0 : (this.engineState.force * axleShare) / 2,
            brake: (brakeTotal * brakeShare) / 2 + t.rollingResistance / WHEEL_COUNT,
            locked,
            // Bu adımda temas noktasını durduracak kuvvet; yerçekiminin yokuş aşağı payını da karşılar.
            holdLong: -share * ((HOLD_GAIN * vLong) / dt + GRAVITY * fy),
            holdLat: -share * ((HOLD_GAIN * vLat) / dt + GRAVITY * sy),
          },
          t,
        );
        this.body.addForceAtPoint(
          {
            x: fx * tire.fLong + sx * tire.fLat,
            y: fy * tire.fLong + sy * tire.fLat,
            z: fz * tire.fLong + sz * tire.fLat,
          },
          point,
          true,
        );
        wheel.slide = tire.slide;
        if (!front) spin = Math.max(spin, tire.spin);
        rolling = locked ? 0 : (vLong + Math.max(0, tire.spin) * SPIN_SPEED * Math.sign(this.engineState.force)) / t.wheelRadius;
      }
      // Tekerleğin görünen dönüşü: yerde yol hızını izler, havada yavaşça durur.
      const blend = point ? 1 - Math.exp(-30 * dt) : 1 - Math.exp(-0.5 * dt);
      this.wheelSpeed[i] = rolling = this.wheelSpeed[i]! + ((point ? rolling : 0) - this.wheelSpeed[i]!) * blend;
      wheel.spin += rolling * dt;
    }
    this.driveSpin = spin;

    this.applyAero(v, up, grounded);
    this.applyHandbrakeAssist(input, speed, up, grounded);
    if (grounded && !command.handbrake) this.applyYawStability(v, w, up);
    this.applyAirBalance(w, up);
  }

  /** Tekerleklerin çoğu yerden kesilince gövdeyi düzleştirir ve yuvarlanmasını sönümler; savrulma yönüne dokunmaz. */
  private applyAirBalance(w: Vec3, up: Vec3): void {
    const t = this.tuning;
    let touching = 0;
    for (const wheel of this.wheels) if (wheel.grounded) touching++;
    if (touching >= 3) return;
    const strength = (touching === 0 ? 1 : 0.5) * this.yawInertia * 0.6;
    // Gövdenin yukarı eksenini dünyanın yukarısına çeviren eksen: up × Y.
    const spin = w.x * up.x + w.y * up.y + w.z * up.z;
    this.body.addTorque(
      {
        x: strength * (-up.z * t.airLevel - (w.x - up.x * spin) * t.airDamping),
        y: strength * -(w.y - up.y * spin) * t.airDamping,
        z: strength * (up.x * t.airLevel - (w.z - up.z * spin) * t.airDamping),
      },
      true,
    );
  }

  /** Tutuşun taşıyabileceğinden hızlı dönüşü sönümler. */
  private applyYawStability(v: Vec3, w: Vec3, up: Vec3): void {
    const t = this.tuning;
    const speed = Math.hypot(v.x, v.z);
    if (speed < 8) return;
    const rate = w.x * up.x + w.y * up.y + w.z * up.z;
    // Yanal ivme sınırı: lastik tutuşu ve yere basma kuvveti.
    const limit = (t.gripRear * speedGrip(speed, t) * (9.81 + (t.downforceCoefficient * speed * speed) / t.mass)) / speed;
    const excess = Math.abs(rate) - limit;
    if (excess <= 0) return;
    const torque = -Math.sign(rate) * excess * t.yawStability * this.yawInertia;
    this.body.addTorque({ x: up.x * torque, y: up.y * torque, z: up.z * torque }, true);
  }

  /** Hava direnci ve yere basma kuvveti. */
  private applyAero(v: Vec3, up: Vec3, grounded: boolean): void {
    const t = this.tuning;
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed < 0.01) return;
    const drag = -t.dragCoefficient * speed;
    const down = grounded ? -t.downforceCoefficient * speed * speed : 0;
    this.body.addForce({ x: v.x * drag + up.x * down, y: v.y * drag + up.y * down, z: v.z * drag + up.z * down }, true);
  }

  /**
   * El freni çekili ve direksiyon çevriliyken aracı dönüşün içine hafifçe iter: klavyede dönüşe
   * giriş çabuk ve öngörülebilir olur. Asıl kayma kilitlenen arka lastiklerden gelir.
   */
  private applyHandbrakeAssist(input: DriveInput, forwardSpeed: number, up: Vec3, grounded: boolean): void {
    if (!input.handbrake || input.steer === 0 || !grounded) return;
    // Dururken etkisizdir; 30 km/sa civarında tam güce ulaşır. Geri giderken yön tersine döner.
    const strength = Math.min(1, Math.abs(forwardSpeed) / 8) * Math.sign(forwardSpeed);
    // Sağa direksiyon (artı), yukarı eksen çevresinde eksi dönüş demektir.
    const torque = -input.steer * strength * this.tuning.handbrakeYawAssist * this.yawInertia;
    this.body.addTorque({ x: up.x * torque, y: up.y * torque, z: up.z * torque }, true);
  }

  /** Motorun durumu: devir, vites, gaz. */
  engine(): EngineState {
    const t = this.tuning;
    const state = this.engineState;
    return {
      rpm: state.rpm * t.redlineRpm,
      idleRpm: t.idleRpm * t.redlineRpm,
      redlineRpm: t.redlineRpm,
      gear: state.gear,
      throttle: this.engineThrottle,
      shifting: state.shifting,
      limiter: this.engineThrottle > 0 && state.rpm > 0.985,
    };
  }

  /** Lastik kayması, 0..1: dört tekerleğin en çok kayanı (yanal kayma, patinaj, kilitli tekerlek). */
  slip(): number {
    let most = 0;
    for (const wheel of this.wheels) if (wheel.grounded) most = Math.max(most, wheel.slide);
    return most;
  }

  private localAxis(x: number, y: number, z: number): { x: number; y: number; z: number } {
    const q = this.body.rotation();
    // v' = v + 2w(q × v) + 2 q × (q × v)
    const cx = q.y * z - q.z * y;
    const cy = q.z * x - q.x * z;
    const cz = q.x * y - q.y * x;
    return {
      x: x + 2 * (q.w * cx + q.y * cz - q.z * cy),
      y: y + 2 * (q.w * cy + q.z * cx - q.x * cz),
      z: z + 2 * (q.w * cz + q.x * cy - q.y * cx),
    };
  }

  /** Gövdenin baktığı yöndeki hız (m/s). Geri giderken eksidir. */
  forwardSpeed(): number {
    const forward = this.localAxis(0, 0, 1);
    const v = this.body.linvel();
    return v.x * forward.x + v.y * forward.y + v.z * forward.z;
  }

  /** Hızın büyüklüğü (km/sa). */
  speedKmh(): number {
    const v = this.body.linvel();
    return Math.hypot(v.x, v.y, v.z) * 3.6;
  }

  /** En az bir tekerlek yere basıyorsa `true`. */
  grounded(): boolean {
    return this.wheels.some((wheel) => wheel.grounded);
  }

  /** Gövdenin "yukarı" ekseninin dünya Y bileşeni: 1 düz, 0 yan yatmış, -1 ters. */
  uprightness(): number {
    return this.localAxis(0, 1, 0).y;
  }

  wheelStates(): readonly WheelState[] {
    return this.wheels;
  }

  pose(): Pose {
    return { position: this.body.translation(), rotation: this.body.rotation() };
  }

  /** Aracı verilen konuma, hızı sıfırlanmış halde koyar. */
  place(pose: Pose): void {
    this.body.setTranslation(pose.position, true);
    this.body.setRotation(pose.rotation, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steering = 0;
    this.drivetrain.reset();
    this.wheelSpeed.fill(0);
  }

  /** Aracın baktığı yön (rad, +Z'den +X'e doğru). */
  heading(): number {
    const forward = this.localAxis(0, 0, 1);
    return Math.atan2(forward.x, forward.z);
  }

  /** Aracı bulunduğu yerde, baktığı yönü koruyarak tekerleklerinin üstüne koyar. */
  recover(): void {
    const position = this.body.translation();
    const forward = this.localAxis(0, 0, 1);
    const yaw = Math.atan2(forward.x, forward.z);
    this.place({
      position: { x: position.x, y: position.y + 1, z: position.z },
      rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
    });
  }

  dispose(): void {
    this.world.removeVehicleController(this.controller);
    this.world.removeRigidBody(this.body);
  }
}

