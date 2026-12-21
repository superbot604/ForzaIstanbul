import * as THREE from 'three/webgpu';
import {
  cameraPosition, float, floor, fract, hash, mix, mx_noise_float, oneMinus, positionWorld, smoothstep, uv, vec3, vertexColor,
} from 'three/tsl';

/** Şehir karolarının malzemeleri. Karolar arasında paylaşılır. */
export interface CityMaterials {
  terrain: THREE.Material;
  sea: THREE.Material;
  /** Araziye serilen katmanlar, alttan üste: alanlar, kaldırımlar, yollar. */
  layers: readonly [THREE.Material, THREE.Material, THREE.Material];
  buildings: THREE.Material;
  structures: THREE.Material;
  /** Köprü tabliyesinin üstündeki çizgiler. */
  deckMarks: THREE.Material;
}

/** Pencere deseninin silikleşmeye başladığı ve bittiği uzaklık (m): uzakta kırpışmayı önler. */
const WINDOW_FADE_START = 320;
const WINDOW_FADE_END = 560;
/** İnce zemin dokusunun silikleştiği uzaklık (m). */
const GRAIN_FADE_START = 40;
const GRAIN_FADE_END = 140;

const distance = positionWorld.distance(cameraPosition);

/**
 * Zemin dokusu: dünya konumuna bağlı, iri lekeler ve ince pürüzden oluşan bir parlaklık çarpanı.
 * Doku koordinatı gerekmez; karo sınırında kesintisizdir.
 */
function grain(amount: number) {
  const p = positionWorld.xz;
  const coarse = mx_noise_float(vec3(p.mul(0.06), 0));
  const fine = mx_noise_float(vec3(p.mul(2.3), 5)).mul(oneMinus(smoothstep(GRAIN_FADE_START, GRAIN_FADE_END, distance)));
  return float(1).add(coarse.mul(amount)).add(fine.mul(amount * 0.6));
}

/**
 * Araziye serilen katmanların (alan, kaldırım, yol) malzemesi. Katmanlar arazinin birkaç santimetre
 * üstündedir ve derinlik yazmadan, sırayla üst üste boyanır: araziyle derinlik sınaması yapılır
 * (tepe arkasında kalan yol görünmez), ama katmanlar birbiriyle yarışmaz ve titreşmez.
 */
function overlayMaterial(layer: number, detailed: boolean): THREE.MeshStandardNodeMaterial {
  const material = new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2 - layer * 2,
    polygonOffsetUnits: -2 - layer * 2,
  });
  // Renk düğümü tepe noktası rengiyle çarpılır.
  if (detailed) material.colorNode = vec3(grain(0.07));
  return material;
}

/**
 * Bina malzemesi. Ayrıntılı ayarda cepheye pencere deseni işlenir: `uv` duvar boyunca pencere
 * aralığını ve çatıdan aşağı katları sayar; her aralığın ortası koyu, parlak bir camdır. Çatıda ve
 * kısa duvarlarda `uv` tam sayı olduğu için pencere çıkmaz.
 */
function buildingMaterial(detailed: boolean): THREE.MeshStandardNodeMaterial {
  if (!detailed) return new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const coords = uv();
  const cell = floor(coords);
  const inside = fract(coords);
  const band = (value: typeof inside.x, low: number, high: number) =>
    smoothstep(low, low + 0.03, value).mul(oneMinus(smoothstep(high - 0.03, high, value)));
  const wall = vertexColor().rgb;
  const window = band(inside.x, 0.2, 0.8).mul(band(inside.y, 0.24, 0.76));
  const near = oneMinus(smoothstep(WINDOW_FADE_START, WINDOW_FADE_END, distance));
  // Her pencerenin tonu biraz farklıdır: perde, yansıma, ışık.
  const tone = hash(cell.x.add(cell.y.mul(57)).add(wall.r.mul(913)));
  const glass = mix(vec3(0.015, 0.022, 0.035), vec3(0.11, 0.12, 0.13), tone.mul(tone));
  // Uzakta desen yerine ortalama renk kalır.
  const far = mix(wall, glass, 0.3);
  material.colorNode = mix(mix(far, wall, near), glass, window.mul(near));
  material.roughnessNode = mix(float(0.85), float(0.12), window.mul(near));
  material.metalnessNode = mix(float(0), float(0.45), window.mul(near));
  return material;
}

/**
 * @param detailed pencere deseni ve zemin dokusu açık mı (Düşük kalitede kapalı)
 */
export function createCityMaterials(detailed: boolean): CityMaterials {
  const terrain = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  if (detailed) terrain.colorNode = vec3(grain(0.11));
  const deckMarks = new THREE.MeshStandardNodeMaterial({
    vertexColors: true, roughness: 0.9, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  return {
    terrain,
    sea: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.25, metalness: 0 }),
    layers: [overlayMaterial(0, detailed), overlayMaterial(1, detailed), overlayMaterial(2, detailed)],
    buildings: buildingMaterial(detailed),
    structures: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }),
    deckMarks,
  };
}
