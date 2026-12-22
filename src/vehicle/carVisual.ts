import * as THREE from 'three/webgpu';
import type { VehicleTuning } from '../config/vehicle';
import { buildCarBody, type ShellData } from './carBody';
import type { CarModel } from './carModel';
import type { WheelState } from './vehicle';

export interface CarVisual {
  /** Gövdenin kökü; fizik gövdesinin konum ve dönüşü buna yazılır. */
  root: THREE.Group;
  setWheels(wheels: readonly WheelState[]): void;
  /** Gövdeyi tekerleklere göre yatırır (rad): `roll` artı sağa, `pitch` artı öne. Yalnızca görünüştür. */
  setLean(roll: number, pitch: number): void;
  /** Kodla modellenmiş gövde ve tekerleklerin yerine dosyadan yüklenen modeli koyar. */
  useModel(model: CarModel): void;
}

function toGeometry(shell: ShellData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(shell.positions, 3));
  geometry.setIndex(shell.indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Lastik: omuzları yuvarlatılmış kesitin aks çevresinde döndürülmesiyle kurulur. */
function tireGeometry(radius: number, width: number): THREE.BufferGeometry {
  const half = width / 2;
  const inner = radius * 0.64;
  const profile = [
    new THREE.Vector2(inner, -half),
    new THREE.Vector2(radius - 0.05, -half),
    new THREE.Vector2(radius - 0.012, -half + 0.03),
    new THREE.Vector2(radius, -half + 0.07),
    new THREE.Vector2(radius, half - 0.07),
    new THREE.Vector2(radius - 0.012, half - 0.03),
    new THREE.Vector2(radius - 0.05, half),
    new THREE.Vector2(inner, half),
  ];
  const geometry = new THREE.LatheGeometry(profile, 40);
  // Döndürme ekseni Y'dir; aks X ekseninde olmalı.
  geometry.rotateZ(Math.PI / 2);
  return geometry;
}

/**
 * Oyuncunun aracı: bu proje için sıfırdan, kodla modellenmiş özgün bir kupe. Hiçbir gerçek araca,
 * markaya ya da başka bir oyunun modeline dayanmaz; üstünde logo ya da yazı yoktur.
 */
export function createCarVisual(tuning: VehicleTuning, paintColor = 0x8f0b16): CarVisual {
  const root = new THREE.Group();
  /** Kodla modellenmiş gövde; model yüklenince kaldırılır. */
  const shellGroup = new THREE.Group();
  /** Gövdenin tekerleklerden bağımsız yattığı düğüm. */
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);
  bodyPivot.add(shellGroup);
  const half = tuning.chassisHalfExtents;
  const shell = buildCarBody(tuning);

  // Cilalı metalik boya: altta hafif metalik renk, üstte parlak vernik katmanı.
  const paint = new THREE.MeshPhysicalMaterial({
    color: paintColor,
    metalness: 0.3,
    roughness: 0.38,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
  });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a0f14, metalness: 0.35, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.62, metalness: 0.1 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc9ced6, metalness: 1, roughness: 0.18 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.88 });
  const rimMetal = new THREE.MeshStandardMaterial({ color: 0x8e949d, metalness: 1, roughness: 0.28 });
  const disc = new THREE.MeshStandardMaterial({ color: 0x5b5f66, metalness: 0.9, roughness: 0.45 });
  const headlight = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1d0, emissiveIntensity: 3.5 });
  const taillight = new THREE.MeshStandardMaterial({ color: 0x3a0000, emissive: 0xff0806, emissiveIntensity: 2 });

  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, shadow = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    shellGroup.add(mesh);
    return mesh;
  };

  add(toGeometry(shell.body), paint);
  add(toGeometry(shell.roof), paint);
  add(toGeometry(shell.glass), glass);

  // Ön: alt hava girişi, ön dudak ve ince far şeritleri.
  add(new THREE.BoxGeometry(half.x * 1.05, 0.13, 0.06), trim, 0, -0.27, half.z - 0.015);
  add(new THREE.BoxGeometry(half.x * 1.5, 0.035, 0.3), trim, 0, -0.42, half.z - 0.1);
  for (const side of [-1, 1]) {
    const lamp = add(new THREE.BoxGeometry(0.4, 0.045, 0.05), headlight, side * half.x * 0.48, -0.115, half.z - 0.012, false);
    lamp.rotation.y = side * 0.22;
  }
  // Arka: boydan boya stop şeridi, difüzör, egzoz uçları ve küçük kuyruk kanadı.
  add(new THREE.BoxGeometry(half.x * 1.46, 0.045, 0.05), taillight, 0, 0.15, -half.z + 0.01, false);
  add(new THREE.BoxGeometry(half.x * 1.5, 0.12, 0.08), trim, 0, -0.26, -half.z + 0.03);
  add(new THREE.BoxGeometry(half.x * 1.5, 0.025, 0.16), trim, 0, 0.305, -half.z + 0.08);
  const pipe = new THREE.CylinderGeometry(0.045, 0.045, 0.1, 16);
  pipe.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) add(pipe, chrome, side * 0.42, -0.26, -half.z - 0.01);
  // Yan aynalar ve marşpiyel çizgisi.
  for (const side of [-1, 1]) {
    add(new THREE.BoxGeometry(0.13, 0.07, 0.09), trim, side * (half.x * 0.9), 0.275, 0.78);
    add(new THREE.BoxGeometry(0.03, 0.05, 1.5), trim, side * (half.x * 0.985), -0.41, 0.02);
  }

  // Tekerlekler: lastik, jant çemberi, beş kol, göbek ve fren diski.
  const radius = tuning.wheelRadius;
  const tire = tireGeometry(radius, tuning.wheelWidth);
  const barrel = new THREE.CylinderGeometry(radius * 0.66, radius * 0.66, tuning.wheelWidth * 0.86, 32, 1, true);
  barrel.rotateZ(Math.PI / 2);
  const spoke = new THREE.BoxGeometry(0.025, radius * 0.62, 0.07);
  spoke.translate(0, radius * 0.33, 0);
  const hub = new THREE.CylinderGeometry(radius * 0.2, radius * 0.24, 0.05, 20);
  hub.rotateZ(Math.PI / 2);
  const rotor = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, 0.02, 28);
  rotor.rotateZ(Math.PI / 2);
  rimMetal.side = THREE.DoubleSide;

  const wheels = Array.from({ length: 4 }, (_, index) => {
    const wheel = new THREE.Group();
    // Önce direksiyon (Y), sonra aks çevresinde dönüş (X).
    wheel.rotation.order = 'YXZ';
    // Tekerlek sırası: ön sol, ön sağ, arka sol, arka sağ. Sol +X tarafındadır; jantın yüzü dışa bakar.
    const outward = index % 2 === 0 ? 1 : -1;
    const face = outward * tuning.wheelWidth * 0.36;
    const tireMesh = new THREE.Mesh(tire, rubber);
    tireMesh.castShadow = true;
    wheel.add(tireMesh, new THREE.Mesh(barrel, rimMetal));
    for (let k = 0; k < 5; k++) {
      const arm = new THREE.Mesh(spoke, rimMetal);
      arm.position.x = face;
      arm.rotation.x = (k / 5) * Math.PI * 2;
      wheel.add(arm);
    }
    const hubMesh = new THREE.Mesh(hub, rimMetal);
    hubMesh.position.x = face;
    const rotorMesh = new THREE.Mesh(rotor, disc);
    rotorMesh.position.x = outward * tuning.wheelWidth * 0.12;
    wheel.add(hubMesh, rotorMesh);
    root.add(wheel);
    return wheel;
  });

  let modelBody: THREE.Object3D | null = null;
  return {
    root,
    useModel(model) {
      bodyPivot.remove(shellGroup);
      // Boya değişince yeni gövde eskisinin yerini alır.
      if (modelBody) bodyPivot.remove(modelBody);
      modelBody = model.body;
      bodyPivot.add(model.body);
      if (!model.wheel) return;
      wheels.forEach((wheel, index) => {
        wheel.clear();
        const copy = model.wheel!.clone();
        // Modelin dış yüzü +X'e bakar; sağ taraftaki tekerlekler ters çevrilir.
        if (index % 2 === 1) copy.rotation.y = Math.PI;
        wheel.add(copy);
      });
    },
    setLean(roll, pitch) {
      bodyPivot.rotation.set(pitch, 0, roll);
    },
    setWheels(states) {
      states.forEach((state, i) => {
        const wheel = wheels[i];
        if (!wheel) return;
        wheel.position.set(state.x, state.y, state.z);
        wheel.rotation.y = state.steering;
        wheel.rotation.x = state.spin;
      });
    },
  };
}
