import * as THREE from 'three/webgpu';
import {
  BUMPS, CIRCUIT_POINTS, CIRCUIT_WIDTH, GROUND_HALF_SIZE, PROPS, SKIDPAD, STATIC_BOXES,
} from './trackLayout';
import { BUMP_ROTATION } from './trackPhysics';

export interface TrackVisual {
  scene: THREE.Scene;
  /** `PROPS` sırasıyla hareketli nesnelerin çizimleri. */
  props: THREE.Object3D[];
  /** Güneşi ve gölge alanını verilen noktanın üstüne taşır. */
  followSun(target: THREE.Vector3): void;
}

const GRID_CELL = 10; // metre

/** Bir ızgara hücresini çizen, zemine döşenen doku. */
function createGridTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2B tuval bağlamı alınamadı.');
  context.fillStyle = '#4b5046';
  context.fillRect(0, 0, size, size);
  context.strokeStyle = '#6f7668';
  context.lineWidth = 3;
  context.strokeRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  const repeat = (GROUND_HALF_SIZE * 2) / GRID_CELL;
  texture.repeat.set(repeat, repeat);
  texture.anisotropy = 8;
  return texture;
}

/** Kapalı bir eğri boyunca, zeminin hemen üstünde yatan şerit. `offset` orta çizgiden yana kaydırır. */
function ribbon(curve: THREE.Curve<THREE.Vector3>, width: number, offset: number, y: number, segments = 400) {
  const positions: number[] = [];
  const indices: number[] = [];
  const point = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, point);
    curve.getTangentAt(t, tangent);
    // Yatay düzlemde teğete dik yön.
    const nx = tangent.z;
    const nz = -tangent.x;
    const inner = offset - width / 2;
    const outer = offset + width / 2;
    positions.push(point.x + nx * inner, y, point.z + nz * inner, point.x + nx * outer, y, point.z + nz * outer);
    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Faz 1 test pisti: düz alan, boyalı parkur, rampalar, tümsekler, koniler ve sandıklar. */
export function createTrackVisual(): TrackVisual {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fc4e8);
  scene.fog = new THREE.Fog(0x9fc4e8, 150, 750);

  scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x5a5346, 1.1));

  const sunOffset = new THREE.Vector3(30, 45, 20);
  const sun = new THREE.DirectionalLight(0xfff2dd, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 150;
  sun.shadow.camera.left = sun.shadow.camera.bottom = -28;
  sun.shadow.camera.right = sun.shadow.camera.top = 28;
  sun.shadow.bias = -0.0005;
  sun.position.copy(sunOffset);
  scene.add(sun, sun.target);

  const size = GROUND_HALF_SIZE * 2;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshStandardMaterial({ map: createGridTexture(), roughness: 0.95, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Boyalı parkur: asfalt şerit, kenar çizgileri ve başlangıç çizgisi. Zemin düzdür; çarpışması yoktur.
  const curve = new THREE.CatmullRomCurve3(
    CIRCUIT_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
    'centripetal',
  );
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.85 });
  const paintWhite = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.6 });
  const flat = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  flat(ribbon(curve, CIRCUIT_WIDTH, 0, 0.02), asphalt);
  for (const side of [-1, 1]) flat(ribbon(curve, 0.3, side * (CIRCUIT_WIDTH / 2 - 0.4), 0.03), paintWhite);
  const startLine = flat(new THREE.PlaneGeometry(CIRCUIT_WIDTH - 1.4, 1), paintWhite);
  startLine.rotation.x = -Math.PI / 2;
  startLine.position.set(0, 0.03, 6);

  const skidpad = flat(new THREE.RingGeometry(SKIDPAD.radius - 0.25, SKIDPAD.radius + 0.25, 96), paintWhite);
  skidpad.rotation.x = -Math.PI / 2;
  skidpad.position.set(SKIDPAD.x, 0.03, SKIDPAD.z);

  const solid = (geometry: THREE.BufferGeometry, color: number, roughness = 0.8) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness }));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };

  for (const box of STATIC_BOXES) {
    const mesh = solid(new THREE.BoxGeometry(box.half.x * 2, box.half.y * 2, box.half.z * 2), box.color);
    mesh.position.set(box.position.x, box.position.y, box.position.z);
    mesh.rotation.set(box.rotation.x, box.rotation.y, box.rotation.z);
  }

  const bumpMaterial = new THREE.MeshStandardMaterial({ color: 0xe0b000, roughness: 0.8 });
  for (const bump of BUMPS) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(bump.radius, bump.radius, bump.halfWidth * 2, 64), bumpMaterial);
    mesh.position.set(bump.position.x, bump.position.y, bump.position.z);
    mesh.quaternion.set(BUMP_ROTATION.x, BUMP_ROTATION.y, BUMP_ROTATION.z, BUMP_ROTATION.w);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  const coneGeometry = new Map<string, THREE.BufferGeometry>();
  const props = PROPS.map((prop) => {
    const key = `${prop.shape}:${prop.halfHeight}:${prop.radius}`;
    let geometry = coneGeometry.get(key);
    if (!geometry) {
      geometry =
        prop.shape === 'cone'
          ? new THREE.ConeGeometry(prop.radius, prop.halfHeight * 2, 16)
          : new THREE.BoxGeometry(prop.radius * 2, prop.halfHeight * 2, prop.radius * 2);
      coneGeometry.set(key, geometry);
    }
    const mesh = solid(geometry, prop.color, 0.7);
    mesh.position.set(prop.position.x, prop.position.y, prop.position.z);
    return mesh;
  });

  return {
    scene,
    props,
    followSun(target) {
      sun.target.position.copy(target);
      sun.position.copy(target).add(sunOffset);
    },
  };
}
