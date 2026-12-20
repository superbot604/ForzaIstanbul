import { RAPIER } from '../physics/world';
import { BUMPS, GROUND_HALF_SIZE, PROPS, STATIC_BOXES, type Vec3 } from './trackLayout';

/** X, Y, Z sırasıyla Euler açılarını dördeye çevirir (Three.js 'XYZ' sırasıyla aynı). */
export function quaternionFromEuler(e: Vec3): { x: number; y: number; z: number; w: number } {
  const c1 = Math.cos(e.x / 2), c2 = Math.cos(e.y / 2), c3 = Math.cos(e.z / 2);
  const s1 = Math.sin(e.x / 2), s2 = Math.sin(e.y / 2), s3 = Math.sin(e.z / 2);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}

/** Tümsek silindirini X eksenine yatıran dönüş. */
export const BUMP_ROTATION = quaternionFromEuler({ x: 0, y: 0, z: Math.PI / 2 });

/** Pistin çarpışma gövdelerini kurar. Hareketli nesnelerin gövdelerini `PROPS` sırasıyla döndürür. */
export function createTrackPhysics(world: RAPIER.World): RAPIER.RigidBody[] {
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(GROUND_HALF_SIZE, 1, GROUND_HALF_SIZE).setTranslation(0, -1, 0).setFriction(1),
  );

  for (const box of STATIC_BOXES) {
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(box.half.x, box.half.y, box.half.z)
        .setTranslation(box.position.x, box.position.y, box.position.z)
        .setRotation(quaternionFromEuler(box.rotation))
        .setFriction(0.9),
    );
  }

  for (const bump of BUMPS) {
    world.createCollider(
      RAPIER.ColliderDesc.cylinder(bump.halfWidth, bump.radius)
        .setTranslation(bump.position.x, bump.position.y, bump.position.z)
        .setRotation(BUMP_ROTATION)
        .setFriction(1),
    );
  }

  return PROPS.map((prop) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(prop.position.x, prop.position.y, prop.position.z),
    );
    const shape =
      prop.shape === 'cone'
        ? RAPIER.ColliderDesc.cone(prop.halfHeight, prop.radius)
        : RAPIER.ColliderDesc.cuboid(prop.radius, prop.halfHeight, prop.radius);
    world.createCollider(shape.setMass(prop.mass).setFriction(0.7).setRestitution(0.2), body);
    return body;
  });
}
