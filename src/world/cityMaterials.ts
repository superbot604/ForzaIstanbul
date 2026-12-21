import * as THREE from 'three/webgpu';
import {
  cameraPosition, cos, float, floor, fract, hash, mix, mx_noise_float, normalize, oneMinus, positionWorld, smoothstep, time,
  transformNormalToView, uv, vec2, vec3, vertexColor,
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

/** Dalgalar: yön (x, z), dalga boyu (m), yükseklik (m) ve hız (m/s). Yönler Boğaz'ın ekseni çevresine dağılır. */
const WAVES: readonly (readonly [number, number, number, number, number])[] = [
  [0.86, 0.5, 23, 0.11, 2.6],
  [0.42, 0.91, 13, 0.07, 2.1],
  [-0.5, 0.87, 7.3, 0.04, 1.6],
  [0.97, -0.24, 4.1, 0.022, 1.2],
  [0.2, -0.98, 2.3, 0.011, 0.9],
];
/** Küçük dalgaların silikleştiği uzaklık (m): uzakta kırpışmayı önler. */
const RIPPLE_FADE_START = 60;
const RIPPLE_FADE_END = 260;
const WATER_DEEP = vec3(0.006, 0.045, 0.075);
const WATER_SHALLOW = vec3(0.02, 0.11, 0.13);
/** Suyun ufka yakın açılarda yansıttığı gökyüzü rengi. */
const WATER_SKY = vec3(0.42, 0.56, 0.7);

/**
 * Deniz malzemesi. Yalın halinde düz, yarı parlak bir yüzeydir. Dalgalı halinde yüzey düz kalır,
 * ama normali zamanla ilerleyen dalgaların eğiminden hesaplanır: güneş pırıltısı ve gökyüzü
 * yansıması dalgalarla oynar. Dalga yalnızca görüntüdür; oyun mantığına girmez.
 */
function seaMaterial(waves: boolean): THREE.MeshStandardNodeMaterial {
  if (!waves) return new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.25, metalness: 0 });
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.16, metalness: 0 });
  const p = positionWorld.xz;
  const near = oneMinus(smoothstep(RIPPLE_FADE_START, RIPPLE_FADE_END, distance));
  // Eğim: her dalganın yükseklik türevi toplanır. Kısa dalgalar uzakta söner.
  let slope: THREE.Node<'vec2'> = vec2(0, 0);
  WAVES.forEach(([dx, dz, length, height, speed], index) => {
    const k = (Math.PI * 2) / length;
    const phase = p.x.mul(dx * k).add(p.y.mul(dz * k)).add(time.mul(speed * k));
    const fade = index < 2 ? float(1) : near;
    slope = slope.add(vec2(dx, dz).mul(cos(phase).mul(height * k)).mul(fade));
  });
  // Düzenli dalgaların üstüne, yinelemeyi kıran düzensiz bir çırpıntı.
  const drift = time.mul(0.35);
  const chop = vec2(
    mx_noise_float(vec3(p.mul(0.55).add(vec2(drift, 0)), drift)),
    mx_noise_float(vec3(p.mul(0.55).add(vec2(31.7, drift)), drift.add(11))),
  ).mul(near).mul(0.16);
  const normal = normalize(vec3(slope.x.add(chop.x).negate(), 1, slope.y.add(chop.y).negate()));
  material.normalNode = transformNormalToView(normal);
  // Dik bakışta suyun kendi rengi, yatık bakışta gökyüzü yansıması görünür.
  const view = normalize(cameraPosition.sub(positionWorld));
  // Taban 0 ile 1 arasında tutulur: yuvarlama hatasıyla eksiye düşen taban üs alınınca sayı olmaktan çıkar.
  const grazing = oneMinus(normal.dot(view).clamp(0, 1));
  const fresnel = grazing.mul(grazing).mul(grazing).mul(grazing).mul(grazing).mul(0.85).add(0.03);
  const body = mix(WATER_DEEP, WATER_SHALLOW, mx_noise_float(vec3(p.mul(0.012), 3)).mul(0.5).add(0.5));
  material.colorNode = mix(body, WATER_SKY, fresnel);
  material.roughnessNode = mix(float(0.1), float(0.3), oneMinus(near));
  return material;
}

export interface CityMaterialOptions {
  /** Pencere deseni ve zemin dokusu. */
  surfaceDetail: boolean;
  /** Dalgalı deniz. */
  water: boolean;
}

export function createCityMaterials({ surfaceDetail: detailed, water }: CityMaterialOptions): CityMaterials {
  const terrain = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  if (detailed) terrain.colorNode = vec3(grain(0.11));
  const deckMarks = new THREE.MeshStandardNodeMaterial({
    vertexColors: true, roughness: 0.9, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  return {
    terrain,
    sea: seaMaterial(water),
    layers: [overlayMaterial(0, detailed), overlayMaterial(1, detailed), overlayMaterial(2, detailed)],
    buildings: buildingMaterial(detailed),
    structures: new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }),
    deckMarks,
  };
}
