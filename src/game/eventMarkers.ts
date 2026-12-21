/** Etkinliklerin dünyadaki işaretleri: başlangıç ışık sütunları ve deneme sırasındaki kapılar. */
import * as THREE from 'three/webgpu';
import type { EventGate, MapEvent } from '../map/eventFormat';
import type { EventDirector } from './eventDirector';

const BEACON_COLOR = 0x39c6ff;
/** Rakipli yarışların başlangıç rengi. */
const RACE_COLOR = 0xff5d7a;
const GATE_COLOR = 0xffb020;
const NEXT_GATE_COLOR = 0xffffff;
const FINISH_COLOR = 0x4dff88;
const TRAP_COLOR = 0xc58cff;
const BEACON_HEIGHT = 60;
const BEACON_RADIUS = 4;
/** Işık sütunu zeminden bu kadar yukarıda başlar (m): içinde duran aracı ve kamerayı boyamasın. */
const BEACON_LIFT = 7;
const BEAM_RADIUS = 2.2;
const POST_HEIGHT = 5.5;

function glow(color: number, opacity: number): THREE.MeshBasicMaterial {
  // Pus işaretleri gizlemesin: uzaktan da görünmeleri gerekir.
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
}

interface GateVisual {
  root: THREE.Group;
  left: THREE.Mesh;
  right: THREE.Mesh;
  band: THREE.Mesh;
  materials: THREE.MeshBasicMaterial[];
}

function createGate(): GateVisual {
  const post = new THREE.BoxGeometry(0.8, POST_HEIGHT, 0.8);
  const postMaterial = new THREE.MeshBasicMaterial({ color: GATE_COLOR, fog: false });
  const bandMaterial = glow(GATE_COLOR, 0.22);
  const left = new THREE.Mesh(post, postMaterial);
  const right = new THREE.Mesh(post, postMaterial);
  left.position.y = right.position.y = POST_HEIGHT / 2;
  const band = new THREE.Mesh(new THREE.PlaneGeometry(1, 1.6), bandMaterial);
  band.position.y = POST_HEIGHT - 0.8;
  const root = new THREE.Group();
  root.add(left, right, band);
  root.visible = false;
  return { root, left, right, band, materials: [postMaterial, bandMaterial] };
}

function placeGate(visual: GateVisual, gate: EventGate, color: number): void {
  visual.root.position.set(gate.x, gate.y, gate.z);
  visual.root.rotation.y = gate.yaw;
  visual.left.position.x = gate.w / 2;
  visual.right.position.x = -gate.w / 2;
  visual.band.scale.x = gate.w;
  for (const material of visual.materials) material.color.setHex(color);
  visual.root.visible = true;
}

export interface EventMarkers {
  /** Her çizimden önce: işaretleri oyunun durumuna göre gösterir. */
  update(director: EventDirector, time: number): void;
}

export function createEventMarkers(scene: THREE.Scene, events: readonly MapEvent[]): EventMarkers {
  const beaconGeometry = new THREE.CylinderGeometry(BEAM_RADIUS, BEAM_RADIUS, BEACON_HEIGHT, 24, 1, true);
  const ringGeometry = new THREE.RingGeometry(BEACON_RADIUS - 0.5, BEACON_RADIUS, 32);
  const beaconMaterial = glow(BEACON_COLOR, 0.2);
  const ringMaterial = glow(BEACON_COLOR, 0.85);
  const raceBeaconMaterial = glow(RACE_COLOR, 0.2);
  const raceRingMaterial = glow(RACE_COLOR, 0.85);
  const beacons = new THREE.Group();
  for (const event of events) {
    if (event.kind === 'speed') continue;
    const raced = event.kind !== 'trial';
    const column = new THREE.Mesh(beaconGeometry, raced ? raceBeaconMaterial : beaconMaterial);
    column.position.set(event.start.x, event.start.y + BEACON_LIFT + BEACON_HEIGHT / 2, event.start.z);
    const ring = new THREE.Mesh(ringGeometry, raced ? raceRingMaterial : ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(event.start.x, event.start.y + 0.15, event.start.z);
    beacons.add(column, ring);
  }
  // Saydam işaretler şehrin üstüne, en son çizilir.
  beacons.traverse((object) => (object.renderOrder = 20));
  scene.add(beacons);

  // Hız noktaları: serbest dolaşımda hep görünen mor kapılar.
  const traps = new THREE.Group();
  for (const event of events) {
    const gate = event.kind === 'speed' ? event.gates[0] : undefined;
    if (!gate) continue;
    const visual = createGate();
    placeGate(visual, gate, TRAP_COLOR);
    visual.root.traverse((object) => (object.renderOrder = 20));
    traps.add(visual.root);
  }
  scene.add(traps);

  const next = createGate();
  const following = createGate();
  for (const gate of [next, following]) {
    gate.root.traverse((object) => (object.renderOrder = 20));
    scene.add(gate.root);
  }

  return {
    update(director, time) {
      const run = director.run;
      beacons.visible = !run;
      traps.visible = !run;
      beaconMaterial.opacity = 0.16 + 0.06 * Math.sin(time * 2.4);
      raceBeaconMaterial.opacity = beaconMaterial.opacity;
      next.root.visible = false;
      following.root.visible = false;
      if (!run) return;
      const first = run.gate;
      if (first) placeGate(next, first, run.finishNext ? FINISH_COLOR : GATE_COLOR);
      const second = run.followingGate;
      if (second) placeGate(following, second, run.nextGate + 2 === run.totalGates ? FINISH_COLOR : NEXT_GATE_COLOR);
      following.materials[1]!.opacity = 0.1;
      next.materials[1]!.opacity = 0.22 + 0.08 * Math.sin(time * 6);
    },
  };
}
