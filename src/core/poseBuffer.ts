import * as THREE from 'three/webgpu';

interface BodyLike {
  translation(): { x: number; y: number; z: number };
  rotation(): { x: number; y: number; z: number; w: number };
}

/**
 * Bir fizik gövdesinin son iki adımdaki duruşunu tutar ve çizim için arasını yumuşatır.
 * Fizik sabit adımda ilerlediği için, çizim iki adım arasına düştüğünde titremeyi önler.
 */
export class PoseBuffer {
  private readonly previousPosition = new THREE.Vector3();
  private readonly currentPosition = new THREE.Vector3();
  private readonly previousRotation = new THREE.Quaternion();
  private readonly currentRotation = new THREE.Quaternion();

  constructor(private readonly body: BodyLike) {
    this.snap();
  }

  /** Sabit adımdan sonra çağrılır. */
  capture(): void {
    this.previousPosition.copy(this.currentPosition);
    this.previousRotation.copy(this.currentRotation);
    this.read();
  }

  /** Işınlanmadan sonra çağrılır: eski ve yeni duruş aynı olur, araya kayma çizilmez. */
  snap(): void {
    this.read();
    this.previousPosition.copy(this.currentPosition);
    this.previousRotation.copy(this.currentRotation);
  }

  private read(): void {
    const p = this.body.translation();
    const r = this.body.rotation();
    this.currentPosition.set(p.x, p.y, p.z);
    this.currentRotation.set(r.x, r.y, r.z, r.w);
  }

  /** Yumuşatılmış duruşu nesneye yazar. */
  apply(target: THREE.Object3D, alpha: number): void {
    target.position.lerpVectors(this.previousPosition, this.currentPosition, alpha);
    target.quaternion.slerpQuaternions(this.previousRotation, this.currentRotation, alpha);
  }
}
