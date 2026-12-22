/**
 * Trafik araçlarının dosyadan yüklenen modelleri (`public/assets/models/traffic-*.glb`). Her dosyada
 * aynı gövdenin iki hali durur: yakın görünüm (`near`) ve uzak görünüm için sadeleştirilmiş kopya (`far`).
 * Modeller oyunun eksenine oturtulmuş gelir: +Z ileri, +Y yukarı, başlangıç noktası zeminde ve ortada.
 *
 * Modellerin boyası parlak yeşil üretilmiştir; malzeme yeşil yüzeyi tanır ve yerine aracın kendi
 * rengini (`tint` özniteliği) koyar. Böylece tek doku bütün boyalara yeter.
 */
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { attribute, clamp, dot, float, max, min, mix, positionGeometry, smoothstep, texture, vec3 } from 'three/tsl';
import { nightLevel } from '../world/cityMaterials';

/** Gövde türleri sırasıyla (`TrafficCar.style`): binek, küçük binek, minibüs, kamyonet. */
export const TRAFFIC_MODEL_FILES = ['traffic-binek.glb', 'traffic-kucuk.glb', 'traffic-minibus.glb', 'traffic-kamyonet.glb'] as const;

export interface TrafficModel {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  material: THREE.Material;
  halfWidth: number;
  halfLength: number;
  height: number;
}

/** Ağın düğüm dönüşümünü köşelere işler ve sıkıştırılmış öznitelikleri açar: örneklenmiş çizim yalın geometri ister. */
function bake(mesh: THREE.Mesh): THREE.BufferGeometry {
  mesh.updateWorldMatrix(true, false);
  const source = mesh.geometry;
  const position = source.getAttribute('position');
  const normal = source.getAttribute('normal');
  const uv = source.getAttribute('uv');
  const count = position.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const point = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  for (let i = 0; i < count; i++) {
    point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray(positions, i * 3);
    if (normal) point.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize().toArray(normals, i * 3);
    if (uv) {
      uvs[i * 2] = uv.getX(i);
      uvs[i * 2 + 1] = uv.getY(i);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (source.index) geometry.setIndex(Array.from(source.index.array));
  if (!normal) geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Modelin malzemesi. Yeşil boya aracın rengiyle değişir; stop lambaları (dokudaki kırmızı) frende ve
 * gece, farlar (burundaki açık renkli yüzeyler) gece ışır.
 */
function createModelMaterial(source: THREE.MeshStandardMaterial, halfLength: number): THREE.Material {
  const material = new THREE.MeshStandardNodeMaterial();
  if (!source.map) return material;
  const base = texture(source.map).rgb;
  const tint = attribute('tint', 'vec4');
  const green = max(base.g, 0.05);
  // Boya: yeşili mavisinden belirgin büyük, kırmızısı yeşilini aşmayan yüzey.
  const paint = smoothstep(0.14, 0.4, base.g.sub(base.b).div(green)).mul(smoothstep(-0.32, -0.1, base.g.sub(base.r).div(green)));
  // Boyanın açıklığı dokudaki gölge ve parlamayı taşır.
  const shade = clamp(base.g.mul(1.12), 0, 1.2);
  material.colorNode = mix(base, tint.xyz.mul(shade), paint);
  const surface = source.roughnessMap ? texture(source.roughnessMap) : null;
  material.roughnessNode = mix(surface ? surface.g : float(0.6), float(0.36), paint);
  material.metalnessNode = mix(surface ? surface.b.mul(0.7) : float(0), float(0.3), paint);

  const strongest = max(base.r, 0.05);
  // Stop lambası: aracın arka yarısındaki kırmızı yüzeyler (öndeki turuncu sinyaller ışımaz).
  const tail = smoothstep(0.32, 0.6, base.r)
    .mul(float(1).sub(smoothstep(0.3, 0.55, max(base.g, base.b).div(strongest))))
    .mul(float(1).sub(smoothstep(-0.4, 0, positionGeometry.z)));
  const brightness = dot(base, vec3(0.3, 0.59, 0.11));
  const colorful = max(max(base.r, base.g), base.b).sub(min(min(base.r, base.g), base.b));
  // Far: burundaki, tampondan yukarıda duran açık renkli ve renksiz yüzeyler.
  const head = smoothstep(halfLength * 0.8, halfLength * 0.86, positionGeometry.z)
    .mul(smoothstep(0.52, 0.62, positionGeometry.y))
    .mul(smoothstep(0.45, 0.7, brightness))
    .mul(float(1).sub(smoothstep(0.12, 0.3, colorful)));
  material.emissiveNode = vec3(1, 0.06, 0.04).mul(tail).mul(nightLevel.mul(0.8).add(0.08).add(tint.w.mul(2.4)))
    .add(vec3(1, 0.92, 0.78).mul(head).mul(nightLevel.mul(4)));
  return material;
}

/** Modelleri yükler; yüklenemeyen gövde `null` döner ve kodla modellenmiş haliyle kalır. */
export async function loadTrafficModels(baseUrl: URL): Promise<(TrafficModel | null)[]> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return Promise.all(
    TRAFFIC_MODEL_FILES.map(async (file) => {
      try {
        const { scene } = await loader.loadAsync(new URL(file, baseUrl).href);
        const nearMesh = scene.getObjectByName('near');
        const farMesh = scene.getObjectByName('far');
        if (!(nearMesh instanceof THREE.Mesh) || !(farMesh instanceof THREE.Mesh)) throw new Error('yakın ya da uzak görünüm yok');
        const near = bake(nearMesh);
        const far = bake(farMesh);
        const box = near.boundingBox!;
        const halfLength = Math.max(box.max.z, -box.min.z);
        return {
          near, far,
          material: createModelMaterial(nearMesh.material as THREE.MeshStandardMaterial, halfLength),
          halfWidth: Math.max(box.max.x, -box.min.x),
          halfLength,
          height: box.max.y,
        };
      } catch (error) {
        console.warn(`Trafik modeli yüklenemedi (${file}); kodla modellenmiş gövde kullanılacak.`, error);
        return null;
      }
    }),
  );
}
