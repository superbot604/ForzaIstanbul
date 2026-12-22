import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import type { WheelState } from './vehicle';

/** Lastik izi ve dumanının sayıları. */
const FX = {
  /** İzin ve dumanın başladığı kayma (0..1). */
  markFrom: 0.3,
  smokeFrom: 0.45,
  /** İz şeridinin genişliği (m) ve zeminden yüksekliği (m). */
  markWidth: 0.22,
  markLift: 0.035,
  /** Saklanan iz parçası sayısı; dolunca en eski parçanın üstüne yazılır. */
  markSegments: 1600,
  /** İki iz noktası arasındaki en kısa ve en uzun mesafe (m). */
  markStep: 0.25,
  markGap: 3,
  /** Duman bulutu sayısı, ömrü (s) ve tam kaymada saniyede çıkan bulut. */
  puffs: 36,
  puffLife: 0.9,
  puffRate: 26,
} as const;

export interface TireEffects {
  /** Çizimden önce çağrılır. `root` aracın çizilen duruşudur. */
  update(frameDt: number, root: THREE.Object3D, wheels: readonly WheelState[], wheelRadius: number): void;
  /** Araç başka yere konduğunda: izler oradan devam etmesin. */
  breakTrails(): void;
  setEnabled(enabled: boolean): void;
}

/** Yumuşak kenarlı yuvarlak duman dokusu. */
function puffTexture(): THREE.Texture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2);
      const alpha = Math.max(0, 1 - d) ** 1.6;
      data.set([255, 255, 255, Math.round(alpha * 255)], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Kayan lastiğin yerde bıraktığı iz ve çıkardığı duman. Kaymayı göze gösterir: oyuncu tutuşun
 * bittiğini direksiyondan önce ekrandan anlar. Fiziğe etkisi yoktur.
 */
export function createTireEffects(scene: THREE.Scene): TireEffects {
  // İzler: tek ağ, her parça bir dörtgen. Halka gibi doldurulur.
  const positions = new Float32Array(FX.markSegments * 4 * 3);
  const alphas = new Float32Array(FX.markSegments * 4);
  const indices = new Uint32Array(FX.markSegments * 6);
  for (let i = 0; i < FX.markSegments; i++) indices.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
  const geometry = new THREE.BufferGeometry();
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const alphaAttribute = new THREE.BufferAttribute(alphas, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttribute);
  geometry.setAttribute('alpha', alphaAttribute);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const markMaterial = new THREE.MeshBasicNodeMaterial({
    color: 0x0b0b0c,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  markMaterial.opacityNode = attribute('alpha', 'float');
  const marks = new THREE.Mesh(geometry, markMaterial);
  marks.frustumCulled = false;
  marks.renderOrder = 20;
  scene.add(marks);

  let cursor = 0;
  /** Her tekerleğin son iz noktası: sol ve sağ kenar. */
  const trails = [0, 1, 2, 3].map(() => ({ active: false, left: new THREE.Vector3(), right: new THREE.Vector3(), at: new THREE.Vector3(), alpha: 0 }));

  // Duman: yeniden kullanılan küçük bir bulut havuzu.
  const map = puffTexture();
  const puffs = Array.from({ length: FX.puffs }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: 0xbdbdbd, transparent: true, opacity: 0, depthWrite: false }));
    sprite.visible = false;
    sprite.renderOrder = 30;
    scene.add(sprite);
    return { sprite, age: 0, life: 0, rise: 0, strength: 0, drift: new THREE.Vector3() };
  });
  let nextPuff = 0;
  const emit = [0, 0, 0, 0];

  const contact = new THREE.Vector3();
  const across = new THREE.Vector3();
  const left = new THREE.Vector3();
  const right = new THREE.Vector3();
  let enabled = true;

  return {
    setEnabled(value) {
      enabled = value;
      marks.visible = value;
      if (!value) for (const puff of puffs) puff.sprite.visible = false;
    },
    breakTrails() {
      for (const trail of trails) trail.active = false;
    },
    update(frameDt, root, wheels, wheelRadius) {
      if (!enabled) return;
      root.updateMatrixWorld();
      // Şeridin eni aracın yan ekseni boyuncadır.
      across.set(1, 0, 0).transformDirection(root.matrixWorld).multiplyScalar(FX.markWidth / 2);
      let wrote = false;

      wheels.forEach((wheel, i) => {
        const trail = trails[i]!;
        const sliding = wheel.grounded && wheel.slide > FX.markFrom;
        if (!sliding) {
          trail.active = false;
          emit[i] = 0;
          return;
        }
        contact.set(wheel.x, wheel.y - wheelRadius, wheel.z).applyMatrix4(root.matrixWorld);
        contact.y += FX.markLift;
        const alpha = Math.min(0.75, (wheel.slide - FX.markFrom) * 1.6);
        const moved = trail.active ? contact.distanceTo(trail.at) : 0;
        if (!trail.active || moved > FX.markGap) {
          trail.left.copy(contact).add(across);
          trail.right.copy(contact).sub(across);
          trail.at.copy(contact);
          trail.alpha = alpha;
          trail.active = true;
        } else if (moved > FX.markStep) {
          left.copy(contact).add(across);
          right.copy(contact).sub(across);
          const base = cursor * 12;
          trail.left.toArray(positions, base);
          trail.right.toArray(positions, base + 3);
          left.toArray(positions, base + 6);
          right.toArray(positions, base + 9);
          alphas.set([trail.alpha, trail.alpha, alpha, alpha], cursor * 4);
          cursor = (cursor + 1) % FX.markSegments;
          trail.left.copy(left);
          trail.right.copy(right);
          trail.at.copy(contact);
          trail.alpha = alpha;
          wrote = true;
        }

        // Duman: kayma arttıkça sıklaşır.
        if (wheel.slide > FX.smokeFrom) {
          emit[i] = emit[i]! + frameDt * FX.puffRate * (wheel.slide - FX.smokeFrom) / (1 - FX.smokeFrom);
          while (emit[i]! >= 1) {
            emit[i] = emit[i]! - 1;
            const puff = puffs[nextPuff]!;
            nextPuff = (nextPuff + 1) % puffs.length;
            puff.age = 0;
            puff.life = FX.puffLife * (0.7 + Math.random() * 0.6);
            puff.strength = 0.12 + 0.18 * wheel.slide;
            puff.rise = 0.5 + Math.random() * 0.6;
            puff.drift.set((Math.random() - 0.5) * 0.8, 0, (Math.random() - 0.5) * 0.8);
            puff.sprite.position.copy(contact).y += 0.15;
            puff.sprite.visible = true;
          }
        }
      });

      if (wrote) {
        positionAttribute.needsUpdate = true;
        alphaAttribute.needsUpdate = true;
      }

      for (const puff of puffs) {
        if (!puff.sprite.visible) continue;
        puff.age += frameDt;
        const k = puff.age / puff.life;
        if (k >= 1) {
          puff.sprite.visible = false;
          continue;
        }
        puff.sprite.position.addScaledVector(puff.drift, frameDt);
        puff.sprite.position.y += puff.rise * frameDt;
        const size = 0.7 + 2.4 * k;
        puff.sprite.scale.set(size, size, 1);
        (puff.sprite.material as THREE.SpriteMaterial).opacity = puff.strength * (1 - k) * Math.min(1, k * 8);
      }
    },
  };
}
