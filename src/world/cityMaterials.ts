import * as THREE from 'three/webgpu';
import {
  cameraPosition, cos, float, floor, fract, hash, mix, mx_noise_float, normalWorldGeometry, normalize, oneMinus, positionWorld, smoothstep,
  step, texture, time, transformNormalToView, uniform, uv, vec2, vec3, vertexColor,
} from 'three/tsl';
import { UV_SHOP, UV_STYLE } from './facadeCodes.ts';

/** Bir yüzeyin fotoğraftan alınmış PBR dokuları. */
export interface SurfaceTexture {
  diff: THREE.Texture;
  nor: THREE.Texture;
  rough: THREE.Texture;
}

/** Şehirde kullanılan doku takımları; dosyaları `public/assets/textures/` altındadır (`ASSETS.md`). */
export const SURFACES = {
  /** `size` dokunun bir yinelemesinin kapladığı kenar (m); `mean` renk dokusunun doğrusal ortalaması. */
  asphalt: { size: 4, mean: [0.0167, 0.0124, 0.0123] },
  pavement: { size: 3.6, mean: [0.2145, 0.1766, 0.1344] },
  plaster: { size: 4, mean: [0.4064, 0.3658, 0.3516] },
  grass: { size: 4, mean: [0.3145, 0.2316, 0.1027] },
  ground: { size: 8, mean: [0.2391, 0.2217, 0.2107] },
} as const;
export type SurfaceName = keyof typeof SURFACES;
export type SurfaceTextures = Record<SurfaceName, SurfaceTexture>;

/** Doku takımlarını yükler. Biri bile yüklenemezse `null` döner; şehir dokusuz çizilir. */
export async function loadSurfaceTextures(
  baseUrl: URL,
  anisotropy: number,
  onProgress?: (done: number, total: number) => void,
): Promise<SurfaceTextures | null> {
  const loader = new THREE.TextureLoader();
  const total = Object.keys(SURFACES).length * 3;
  let done = 0;
  const load = async (name: SurfaceName, file: string, color: boolean) => {
    const map = await loader.loadAsync(new URL(`${name}/${file}.jpg`, baseUrl).href);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = anisotropy;
    map.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    onProgress?.(++done, total);
    return map;
  };
  try {
    const names = Object.keys(SURFACES) as SurfaceName[];
    const sets = await Promise.all(
      names.map(async (name) => {
        const [diff, nor, rough] = await Promise.all([load(name, 'diff', true), load(name, 'nor', false), load(name, 'rough', false)]);
        return [name, { diff, nor, rough }] as const;
      }),
    );
    return Object.fromEntries(sets) as SurfaceTextures;
  } catch (error) {
    console.warn('Yüzey dokuları yüklenemedi; şehir dokusuz çizilecek.', error);
    return null;
  }
}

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

/** 0 gündüz, 1 gece: pencere ışıklarını açar. Şehir dünyası her karede yazar. */
export const nightLevel = uniform(0);
/** Gece ışığı yanan pencerelerin oranı ve ışığın rengi. */
const LIT_WINDOWS = 0.3;
const WINDOW_LIGHT = vec3(1, 0.62, 0.27);
/** Gece açık kalan dükkânların oranı ve vitrin ışığının rengi. */
const LIT_SHOPS = 0.65;
const SHOP_LIGHT = vec3(1, 0.86, 0.62);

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

type Vec2Node = THREE.Node<'vec2'>;

/**
 * Bir doku takımını verilen koordinatta (m) örnekler. Renk, dokunun ortalamasına bölünerek bir
 * çarpana çevrilir: yüzeyin kendi rengi (tepe noktası rengi) korunur, doku yalnızca ayrıntı katar.
 */
function sample(textures: SurfaceTextures, name: SurfaceName, coords: Vec2Node) {
  const { size, mean } = SURFACES[name];
  const at = coords.div(size);
  const tint = texture(textures[name].diff, at).rgb.div(vec3(...mean)).clamp(0.35, 2.4);
  const bump = texture(textures[name].nor, at).xy.mul(2).sub(1);
  const roughness = texture(textures[name].rough, at).r;
  return { tint, bump, roughness };
}

/** Yatay bir yüzeye, dünya eksenlerinde örneklenmiş doku uygular: renk çarpanı, pürüz ve normal. */
function applyGround(material: THREE.MeshStandardNodeMaterial, textures: SurfaceTextures, name: SurfaceName, patches: number, bumpiness: number): void {
  const { tint, bump, roughness } = sample(textures, name, positionWorld.xz);
  // İri lekeler dokunun yinelemesini gizler.
  const coarse = float(1).add(mx_noise_float(vec3(positionWorld.xz.mul(0.06), 0)).mul(patches));
  material.colorNode = tint.mul(coarse);
  material.roughnessNode = roughness;
  // Doku ekseni dünya eksenidir: normal haritasının x'i doğuya, y'si güneye eğer. Uzakta söner.
  const strength = oneMinus(smoothstep(GRAIN_FADE_START, GRAIN_FADE_END, distance)).mul(bumpiness);
  material.normalNode = transformNormalToView(normalize(normalWorldGeometry.add(vec3(bump.x, 0, bump.y).mul(strength))));
}

/** Duvarda yatay eksen duvar boyunca, dikey eksen yükseklik; çatıda dünya eksenleri. */
function wallCoords(): Vec2Node {
  const n = normalWorldGeometry;
  const along = positionWorld.x.mul(n.z.negate()).add(positionWorld.z.mul(n.x));
  return mix(vec2(along, positionWorld.y), positionWorld.xz, step(0.5, n.y));
}

/** Asfaltın iri lekelerinin gücü: yama ve aşınma izlenimi verir. */
const ASPHALT_PATCHES = 0.16;
const LAYER_SURFACES: readonly SurfaceName[] = ['grass', 'pavement', 'asphalt'];

/**
 * Araziye serilen katmanların (alan, kaldırım, yol) malzemesi. Katmanlar arazinin birkaç santimetre
 * üstündedir ve derinlik yazmadan, sırayla üst üste boyanır: araziyle derinlik sınaması yapılır
 * (tepe arkasında kalan yol görünmez), ama katmanlar birbiriyle yarışmaz ve titreşmez.
 */
function overlayMaterial(layer: number, detailed: boolean, textures: SurfaceTextures | null): THREE.MeshStandardNodeMaterial {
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
  if (detailed && textures) applyGround(material, textures, LAYER_SURFACES[layer]!, layer === 2 ? ASPHALT_PATCHES : 0.08, layer === 0 ? 0.5 : 0.35);
  else if (detailed) material.colorNode = vec3(grain(0.07));
  return material;
}

/**
 * Bina malzemesi. Ayrıntılı ayarda cepheye pencere deseni işlenir: `uv` duvar boyunca pencere
 * aralığını ve çatıdan aşağı katları sayar; her aralığın ortası koyu, parlak bir camdır. Çatıda ve
 * kısa duvarlarda `uv` tam sayı olduğu için pencere çıkmaz.
 */
function buildingMaterial(detailed: boolean, textures: SurfaceTextures | null): THREE.MeshStandardNodeMaterial {
  if (!detailed) return new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  // `u` içindeki işaretler ayıklanır: dükkân katı ve bina üslubu (bkz. `tileGeometry.ts`).
  const raw = uv();
  const shop = step(UV_SHOP - 0.5, raw.x);
  const rest = raw.x.sub(shop.mul(UV_SHOP));
  const style = floor(rest.div(UV_STYLE));
  const coords = vec2(rest.sub(style.mul(UV_STYLE)), raw.y);
  const cell = floor(coords);
  const inside = fract(coords);
  type FloatNode = typeof inside.x;
  const node = (value: FloatNode | number): FloatNode => (typeof value === 'number' ? float(value) : value);
  const band = (value: FloatNode, low: FloatNode | number, high: FloatNode | number) =>
    smoothstep(node(low), node(low).add(0.03), value).mul(oneMinus(smoothstep(node(high).sub(0.03), node(high), value)));
  const plaster = textures ? sample(textures, 'plaster', wallCoords()) : null;
  const wall = plaster ? vertexColor().rgb.mul(plaster.tint) : vertexColor().rgb;
  // Binanın değişmez sayısı: duvar renginin oranı gölgelendirmeden etkilenmez.
  const building = vertexColor().r.div(vertexColor().g.add(0.001)).mul(913).add(style.mul(31));
  const near = oneMinus(smoothstep(WINDOW_FADE_START, WINDOW_FADE_END, distance));

  // Üst katlar: pencerenin eni, boyu ve çerçevesi üsluba göre değişir.
  const side = hash(style.mul(13.7).add(1)).mul(0.16).add(0.14);
  const sill = hash(style.mul(7.3).add(2)).mul(0.14).add(0.14);
  const head = hash(style.mul(3.1).add(3)).mul(0.1).add(0.72);
  const window = band(inside.x, side, oneMinus(side)).mul(band(inside.y, sill, head));
  const frame = band(inside.x, side.sub(0.05), oneMinus(side).add(0.05)).mul(band(inside.y, sill.sub(0.05), head.add(0.05)));
  const frameTone = mix(float(1.2), float(0.62), step(0.5, hash(style.mul(5.9).add(4))));
  // Kat arası çizgisi: bazı üsluplarda döşeme hizasında koyu bir şerit.
  const onWall = step(0.0005, inside.x);
  const slab = step(inside.y, 0.05).mul(onWall).mul(step(0.45, hash(style.mul(11.3).add(5))));
  // Her pencerenin tonu biraz farklıdır: perde, yansıma, ışık.
  const tone = hash(cell.x.add(cell.y.mul(57)).add(building));
  const glass = mix(vec3(0.015, 0.022, 0.035), vec3(0.11, 0.12, 0.13), tone.mul(tone));
  const upper = mix(mix(wall.mul(mix(float(1), float(0.84), slab)), wall.mul(frameTone), frame), glass, window);

  // Dükkân katı: üstte renkli tabela, altında vitrin, en altta koyu süpürgelik.
  const down = raw.y.negate();
  const sign = band(down, 0.05, 0.25).mul(band(inside.x, 0.03, 0.97));
  const mullion = oneMinus(band(inside.x, 0.47, 0.53));
  const front = band(down, 0.3, 0.9).mul(band(inside.x, 0.07, 0.93)).mul(mullion);
  const hue = hash(cell.x.mul(17).add(building));
  // Tabela rengi: doygunluğu kısılmış bir renk çemberi; her dükkânınki farklıdır.
  const signColor = cos(vec3(0, 0.33, 0.67).add(hue).mul(6.2832)).mul(0.22).add(0.3);
  const plinth = smoothstep(0.9, 0.93, down);
  const store = mix(mix(wall.mul(mix(float(1), float(0.6), plinth)), signColor, sign), glass, front);

  const pane = mix(window, front, shop);
  const pattern = mix(upper, store, shop);
  // Uzakta desen yerine ortalama renk kalır.
  const far = mix(wall, glass, 0.3);
  material.colorNode = mix(far, pattern, near);
  material.roughnessNode = mix(plaster ? plaster.roughness : float(0.85), float(0.12), pane.mul(near));
  material.metalnessNode = mix(float(0), float(0.45), pane.mul(near));
  // Gece pencerelerin bir kısmında ışık yanar; vitrinlerin çoğu ve tabelalar aydınlıktır.
  const lamp = hash(cell.x.mul(31).add(cell.y.mul(17)).add(building));
  const lit = step(1 - LIT_WINDOWS, lamp).mul(lamp.mul(1.2).sub(0.1));
  const homes = WINDOW_LIGHT.mul(lit).mul(window).mul(1.1);
  const open = step(1 - LIT_SHOPS, hash(cell.x.mul(23).add(building).add(7)));
  const stores = SHOP_LIGHT.mul(front).mul(open).mul(0.75).add(signColor.mul(sign).mul(open).mul(0.9));
  material.emissiveNode = mix(homes, stores, shop).mul(nightLevel);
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
  /** Fotoğraf dokuları; yüklenemediyse `null`. Yalnızca yüzey ayrıntısı açıkken kullanılır. */
  textures: SurfaceTextures | null;
}

export function createCityMaterials({ surfaceDetail: detailed, water, textures }: CityMaterialOptions): CityMaterials {
  const terrain = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  if (detailed && textures) {
    applyGround(terrain, textures, 'ground', 0.12, 0.4);
    // Boş arazi (tepe noktası rengi yeşile ya da toprağa dönük) beton yerine ot dokusu alır.
    // Şehir zemini griye yakındır; ot ve toprak renklidir. Ayrım rengin doygunluğundan yapılır.
    const tone = vertexColor().rgb;
    const high = tone.r.max(tone.g).max(tone.b);
    const low = tone.r.min(tone.g).min(tone.b);
    const wild = smoothstep(0.32, 0.5, high.sub(low).div(high.max(0.001)));
    const grass = sample(textures, 'grass', positionWorld.xz);
    const coarse = float(1).add(mx_noise_float(vec3(positionWorld.xz.mul(0.06), 0)).mul(0.18));
    terrain.colorNode = mix(terrain.colorNode as THREE.Node<'vec3'>, grass.tint.mul(coarse), wild);
    terrain.roughnessNode = mix(terrain.roughnessNode as THREE.Node<'float'>, grass.roughness, wild);
  }
  else if (detailed) terrain.colorNode = vec3(grain(0.11));
  const structures = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  if (detailed && textures) {
    const concrete = sample(textures, 'ground', wallCoords());
    structures.colorNode = concrete.tint;
    structures.roughnessNode = concrete.roughness;
  }
  const deckMarks = new THREE.MeshStandardNodeMaterial({
    vertexColors: true, roughness: 0.9, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  return {
    terrain,
    sea: seaMaterial(water),
    layers: [overlayMaterial(0, detailed, textures), overlayMaterial(1, detailed, textures), overlayMaterial(2, detailed, textures)],
    buildings: buildingMaterial(detailed, textures),
    structures,
    deckMarks,
  };
}
