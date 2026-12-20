import RAPIER from '@dimforge/rapier3d-compat';

export { RAPIER };

let ready: Promise<void> | null = null;

/** Fizik motorunu (WebAssembly) bir kez yükler. Dünya kurulmadan önce beklenmelidir. */
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

/** Yerçekimli boş bir fizik dünyası kurar. `step`, oyun döngüsünün sabit adımıyla aynı olmalıdır. */
export function createPhysicsWorld(step = 1 / 60): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = step;
  return world;
}
