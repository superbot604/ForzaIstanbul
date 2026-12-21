import { DEFAULT_TUNING, type VehicleTuning } from '../config/vehicle';
import type { DriveInput } from '../input/input';
import { RAPIER } from '../physics/world';
import { computeDrive, stepSteering } from './drive';

export interface Pose {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
}

/** Tekerlek sırası: ön sol, ön sağ, arka sol, arka sağ. */
export const WHEEL_COUNT = 4;
const FRONT = [0, 1] as const;
const REAR = [2, 3] as const;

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
  /** El freninin arka tutuşa etkisi: 1 çekili, 0 tümüyle bırakılmış. Bırakınca yavaşça söner. */
  private handbrakeGrip = 0;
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
        .setFriction(0.4)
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
      this.controller.setWheelSideFrictionStiffness(i, t.sideFrictionStiffness);
      this.controller.setWheelFrictionSlip(i, i < 2 ? t.frictionSlipFront : t.frictionSlipRear);
      this.wheels.push({
        x: mount.x,
        y: t.suspensionMountY - t.suspensionRestLength,
        z: mount.z,
        steering: 0,
        spin: 0,
        grounded: false,
      });
    });
  }

  /** Yeni ayarları uygular (garajdan parça alınınca). Gövde ölçüleri ve süspansiyon değişmez. */
  retune(tuning: VehicleTuning): void {
    Object.assign(this.tuning, tuning);
    for (const i of FRONT) this.controller.setWheelFrictionSlip(i, this.tuning.frictionSlipFront);
  }

  /** Sabit adımda, `world.step()` çağrısından önce çağrılır. */
  update(input: DriveInput, dt: number): void {
    const t = this.tuning;
    const speed = this.forwardSpeed();
    const command = computeDrive(input, speed, t);
    this.steering = stepSteering(this.steering, command.steerTarget, dt, t);

    // El freni anında tutuşu düşürür; bırakınca tutuş kısa sürede geri gelir, böylece kısa bir
    // dokunuş da arkayı savurmaya yeter.
    this.handbrakeGrip = command.handbrake ? 1 : Math.max(0, this.handbrakeGrip - dt / t.handbrakeRecovery);
    const mix = (from: number, to: number) => from + (to - from) * this.handbrakeGrip;
    const rearSlip = mix(t.frictionSlipRear, t.frictionSlipHandbrake);
    const rearSideGrip = mix(t.sideFrictionStiffness, t.handbrakeSideGrip);

    for (const i of FRONT) {
      // Motorun artı açısı sola çevirir; girdi "artı = sağ" olduğu için işaret çevrilir.
      this.controller.setWheelSteering(i, -this.steering);
      this.controller.setWheelEngineForce(i, command.engineFront);
      this.controller.setWheelBrake(i, command.brakeFront);
    }
    for (const i of REAR) {
      this.controller.setWheelEngineForce(i, command.engineRear);
      this.controller.setWheelBrake(i, command.brakeRear);
      this.controller.setWheelFrictionSlip(i, rearSlip);
      this.controller.setWheelSideFrictionStiffness(i, rearSideGrip);
    }

    this.applyAero();
    this.applyHandbrakeAssist(input, speed);
    // Koniler gibi hareketli nesneler tekerlek için zemin sayılmaz; onlara gövde çarpar.
    this.controller.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);

    for (let i = 0; i < WHEEL_COUNT; i++) {
      const wheel = this.wheels[i]!;
      const length = this.controller.wheelSuspensionLength(i) ?? t.suspensionRestLength;
      wheel.y = t.suspensionMountY - length;
      wheel.steering = this.controller.wheelSteering(i) ?? 0;
      wheel.spin = this.controller.wheelRotation(i) ?? 0;
      wheel.grounded = this.controller.wheelIsInContact(i);
    }
  }

  /** Hava direnci ve yere basma kuvveti. Her adımda yeniden hesaplanır. */
  private applyAero(): void {
    const t = this.tuning;
    const v = this.body.linvel();
    const speed = Math.hypot(v.x, v.y, v.z);
    this.body.resetForces(false);
    if (speed < 0.01) return;
    const drag = -t.dragCoefficient * speed;
    const down = this.grounded() ? -t.downforceCoefficient * speed * speed : 0;
    const up = this.localAxis(0, 1, 0);
    this.body.addForce({ x: v.x * drag + up.x * down, y: v.y * drag + up.y * down, z: v.z * drag + up.z * down }, true);
  }

  /**
   * El freni çekili ve direksiyon çevriliyken aracı dönüşün içine iter. Lastik fiziği tek başına
   * ağır kalıyor; bu yardım el freni dönüşünü çabuk ve öngörülebilir yapar.
   */
  private applyHandbrakeAssist(input: DriveInput, forwardSpeed: number): void {
    this.body.resetTorques(false);
    if (!input.handbrake || input.steer === 0 || !this.grounded()) return;
    // Dururken etkisizdir; 30 km/sa civarında tam güce ulaşır. Geri giderken yön tersine döner.
    const strength = Math.min(1, Math.abs(forwardSpeed) / 8) * Math.sign(forwardSpeed);
    // Sağa direksiyon (artı), yukarı eksen çevresinde eksi dönüş demektir.
    const torque = -input.steer * strength * this.tuning.handbrakeYawAssist * this.yawInertia;
    const up = this.localAxis(0, 1, 0);
    this.body.addTorque({ x: up.x * torque, y: up.y * torque, z: up.z * torque }, true);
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
    this.handbrakeGrip = 0;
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

