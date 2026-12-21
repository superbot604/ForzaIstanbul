import { FIXED_STEP } from '../core/loop';
import { PoseBuffer } from '../core/poseBuffer';
import type { RAPIER } from '../physics/world';
import { createTrackVisual } from './testTrack';
import { SPAWN } from './trackLayout';
import { createTrackPhysics } from './trackPhysics';
import type { GameWorld } from './world';

/** Faz 1 test pisti: sürüş hissini ayarlamak için düz alan, rampalar ve koniler (`?world=test`). */
export function createTestTrackWorld(physics: RAPIER.World): GameWorld {
  const bodies = createTrackPhysics(physics);
  const track = createTrackVisual();
  const poses = bodies.map((body) => new PoseBuffer(body));

  return {
    scene: track.scene,
    spawn: SPAWN,
    afterStep() {
      for (const pose of poses) pose.capture();
      track.day.clock.advance(FIXED_STEP);
    },
    beforeRender(alpha, focus) {
      poses.forEach((pose, i) => {
        const mesh = track.props[i];
        if (mesh) pose.apply(mesh, alpha);
      });
      track.followSun(focus);
    },
    attach: track.attach,
    day: track.day,
    recoveryPose: () => null,
    status: () => '',
    tileCount: () => 0,
  };
}
