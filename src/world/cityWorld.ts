import * as THREE from 'three/webgpu';
import { TILE_SIZE, tileIndex, type MapManifest } from '../map/tileFormat.ts';
import type { Quality } from '../config/quality';
import { QUALITY } from '../config/quality';
import { RAPIER } from '../physics/world';
import { FIXED_STEP } from '../core/loop';
import { createCityMaterials, loadSurfaceTextures, nightLevel, type CityMaterials } from './cityMaterials';
import { createEnvironment } from './environment';
import { createBackdrop, roadBarriers, ROAD_BARRIER, type Backdrop } from './backdrop';
import type { BackdropFile } from '../map/backdropFormat.ts';
import { nearestRecoveryPoint } from './roadRecovery.ts';
import type { MeshData, TileGeometry } from './tileGeometry.ts';
import { staleTiles, wantedTiles, type TileRef } from './tileSelection.ts';
import type { TileRequest, TileResponse } from './tileWorker.ts';
import { createFarTreeGeometries, createTreeGeometries, createTreeMeshes } from './treeMesh';
import { createLampInstances, createLampKit } from './lampMesh';
import { createPropInstances, createPropKit } from './propMesh';
import type { GameWorld } from './world';

/** Aracın çevresinde yüklü tutulan karo halkası. */
const LOAD_RADIUS = 3;
/** Bu halkanın dışına düşen karolar atılır; yükleme halkasından geniş olması gidip gelmeyi önler. */
const UNLOAD_RADIUS = 4;
/**
 * Ayrıntı halkaları, aracın karosundan karo sayısıyla. Gölgeyi yalnızca `shadow` halkasına kadarki
 * karolar düşürür (gölge uzaklığı bir karo boyu kadardır); ağaçlar o halkadan sonra sade çizilir,
 * sokak lambaları `lamps` halkasından sonra çizilmez.
 */
const DETAIL_RINGS = { shadow: 1, lamps: 2 } as const;
/** Gölgelerin çizildiği uzaklık (m): gölge düşüren halkanın araca en yakın kenarı bir karo ötededir. */
const SHADOW_DISTANCE = 260;
/** Aynı anda işçide bekleyen en çok karo. */
const MAX_PENDING = 3;
/** Pusun başladığı ve her şeyi örttüğü uzaklık (m). Karşı kıyı ve köprü pusun içinden seçilir. */
const FOG_NEAR = 260;
const FOG_FAR = 4400;
/** Bölge sınırındaki görünmez duvarın yüksekliği (m). */
const BOUNDARY_HEIGHT = 400;

/** Kurtarılan araç yolun bu kadar üstünden bırakılır (m). */
const RECOVERY_DROP = 1;

interface LoadedTile extends TileRef {
  recovery: Float32Array;
  objects: THREE.Mesh[];
  colliders: RAPIER.Collider[];
}

type MaterialSlot = 'terrain' | 'sea' | 'layer0' | 'layer1' | 'layer2' | 'buildings' | 'structures' | 'deckMarks';

function pick(materials: CityMaterials, slot: MaterialSlot): THREE.Material {
  if (slot === 'layer0') return materials.layers[0];
  if (slot === 'layer1') return materials.layers[1];
  if (slot === 'layer2') return materials.layers[2];
  return materials[slot];
}

function toGeometry(data: MeshData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  if (data.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Gerçek İstanbul verisinden derlenmiş şehir. Araç ilerledikçe çevredeki karolar bir işçi iş
 * parçacığında hazırlanıp sahneye eklenir, geride kalanlar bellekten atılır.
 */
/** Açılışta yüklemenin neresinde olunduğunu bildirir: iş (`textures`, `tiles`) ve biten/toplam parça. */
export type CityLoadProgress = (stage: 'textures' | 'tiles', done: number, total: number) => void;

export async function createCityWorld(physics: RAPIER.World, onProgress?: CityLoadProgress): Promise<GameWorld> {
  const mapUrl = new URL('map/', document.baseURI);
  const response = await fetch(new URL('manifest.json', mapUrl));
  if (!response.ok) throw new Error(`Harita bulunamadı (${response.status}).`);
  const manifest = (await response.json()) as MapManifest;
  const available = new Set(manifest.tiles);

  const scene = new THREE.Scene();
  const environment = createEnvironment(scene, { shadowDistance: SHADOW_DISTANCE, fogNear: FOG_NEAR, fogFar: FOG_FAR });

  // İki malzeme takımı: ayrıntılı (pencere deseni, zemin dokusu) ve yalın. Kalite ayarı seçer.
  // Kalite ayarına göre malzeme takımı; aynı seçenekler aynı takımı paylaşır.
  const textures = await loadSurfaceTextures(new URL('assets/textures/', document.baseURI), 8, (done, total) =>
    onProgress?.('textures', done, total),
  );
  const materialSets = new Map<string, CityMaterials>();
  const materialsFor = (quality: Quality): CityMaterials => {
    const { surfaceDetail, water } = QUALITY[quality];
    const key = `${surfaceDetail}-${water}`;
    let set = materialSets.get(key);
    if (!set) materialSets.set(key, (set = createCityMaterials({ surfaceDetail, water, textures })));
    return set;
  };
  let materials: CityMaterials = materialsFor('high');
  // Arka plan (uzak arazi, siluet, köprü) tek dosyadır; yoksa ufuk boş kalır ama oyun çalışır.
  let backdropFile: BackdropFile | null = null;
  try {
    const backdropResponse = await fetch(new URL('backdrop.json', mapUrl));
    if (backdropResponse.ok) backdropFile = (await backdropResponse.json()) as BackdropFile;
  } catch (error) {
    console.warn('Arka plan yüklenemedi.', error);
  }
  const backdrop: Backdrop | null = backdropFile ? createBackdrop(scene, backdropFile, materials.sea) : null;
  // Bölgenin dört yanına görünmez duvar: araç yalnızca verisi olan bölgede dolaşır. Sınır arka plan
  // dosyasından okunur; yoksa karo ızgarasının kenarı kullanılır.
  const edge = backdropFile?.region;
  const minX = edge?.minX ?? manifest.minX * TILE_SIZE;
  const maxX = edge?.maxX ?? (manifest.maxX + 1) * TILE_SIZE;
  const minZ = edge?.minZ ?? manifest.minZ * TILE_SIZE;
  const maxZ = edge?.maxZ ?? (manifest.maxZ + 1) * TILE_SIZE;
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const wall = (halfX: number, halfZ: number, x: number, z: number) =>
    physics.createCollider(RAPIER.ColliderDesc.cuboid(halfX, BOUNDARY_HEIGHT, halfZ).setTranslation(x, 0, z).setFriction(0));
  wall((maxX - minX) / 2 + 2, 1, centerX, minZ - 1);
  wall((maxX - minX) / 2 + 2, 1, centerX, maxZ + 1);
  wall(1, (maxZ - minZ) / 2 + 2, minX - 1, centerZ);
  wall(1, (maxZ - minZ) / 2 + 2, maxX + 1, centerZ);
  // Yolların sınırı kestiği yerde görünen bariyer durur; araç ona çarpar.
  if (backdropFile) {
    for (const barrier of roadBarriers(backdropFile)) {
      physics.createCollider(
        RAPIER.ColliderDesc.cuboid(barrier.length / 2, ROAD_BARRIER.height, ROAD_BARRIER.thickness / 2)
          .setTranslation(barrier.x, barrier.y + ROAD_BARRIER.height, barrier.z)
          .setRotation({ x: 0, y: Math.sin(barrier.yaw / 2), z: 0, w: Math.cos(barrier.yaw / 2) })
          .setFriction(0.3),
      );
    }
  }

  const lampKit = createLampKit();
  const propKit = createPropKit();
  const treeGeometries = createTreeGeometries();
  const farTreeGeometries = createFarTreeGeometries();
  const treeMaterial = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });

  const loaded = new Map<string, LoadedTile>();
  const pending = new Map<string, TileRef>();
  /** İşçiden gelen, sahneye eklenmeyi bekleyen karolar. Karede en çok biri eklenir. */
  const finished: TileGeometry[] = [];
  let failed = 0;

  const worker = new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<TileResponse>) => {
    const message = event.data;
    if (message.ok) finished.push(message.geometry);
    else {
      failed++;
      pending.delete(message.key);
      console.warn(`Karo ${message.key} yüklenemedi: ${message.error}`);
    }
  };

  function attach(geometry: TileGeometry): void {
    const ref = pending.get(geometry.key);
    pending.delete(geometry.key);
    if (!ref) return;

    const objects: THREE.Mesh[] = [];
    /** Karo ağı ekler; `slot` kalite değişince malzemenin yeniden seçilmesini sağlar. */
    const add = (data: MeshData | null, slot: MaterialSlot, order: number, castShadow: boolean) => {
      if (!data) return;
      const mesh = new THREE.Mesh(toGeometry(data), pick(materials, slot));
      mesh.userData.slot = slot;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.renderOrder = order;
      objects.push(mesh);
    };
    add(geometry.terrain, 'terrain', -40, false);
    add(geometry.sea, 'sea', -39, false);
    add(geometry.areas, 'layer0', -30, false);
    add(geometry.pavements, 'layer1', -20, false);
    add(geometry.roads, 'layer2', -10, false);
    add(geometry.buildings, 'buildings', 0, true);
    add(geometry.structures, 'structures', 0, true);
    // Köprü çizgileri tabliyeden sonra boyanır.
    add(geometry.deckMarks, 'deckMarks', 1, false);
    for (const mesh of objects) if (mesh.castShadow) mesh.userData.detail = 'shadow';
    if (geometry.trees.length) {
      for (const mesh of createTreeMeshes(geometry.trees, treeGeometries, treeMaterial)) {
        mesh.userData.detail = 'near';
        objects.push(mesh);
      }
      for (const mesh of createTreeMeshes(geometry.trees, farTreeGeometries, treeMaterial)) {
        mesh.castShadow = false;
        mesh.userData.detail = 'far';
        objects.push(mesh);
      }
    }
    if (geometry.lamps.length) {
      for (const mesh of createLampInstances(geometry.lamps, lampKit)) {
        mesh.userData.detail = 'lamp';
        objects.push(mesh);
      }
    }
    if (geometry.props.length) {
      for (const mesh of createPropInstances(geometry.props, propKit)) {
        mesh.userData.detail = 'lamp';
        objects.push(mesh);
      }
    }
    applyDetail(objects, ringOf(ref));
    for (const object of objects) scene.add(object);

    const { cells, heights } = geometry.terrainCollider;
    const colliders = [
      physics.createCollider(
        RAPIER.ColliderDesc.heightfield(cells, cells, heights, { x: TILE_SIZE, y: 1, z: TILE_SIZE })
          .setTranslation(geometry.centerX, 0, geometry.centerZ)
          .setFriction(1),
      ),
    ];
    if (geometry.collider) {
      colliders.push(
        physics.createCollider(RAPIER.ColliderDesc.trimesh(geometry.collider.vertices, geometry.collider.indices).setFriction(0.3)),
      );
    }
    loaded.set(ref.key, { ...ref, recovery: geometry.recovery, objects, colliders });
    backdrop?.setTileLoaded(ref.key, true);
  }

  /** Aracın bulunduğu karo; ayrıntı halkaları buna göre hesaplanır. */
  let detailX = Number.NaN;
  let detailZ = Number.NaN;
  const ringOf = (tile: TileRef) => (Number.isNaN(detailX) ? 0 : Math.max(Math.abs(tile.x - detailX), Math.abs(tile.z - detailZ)));
  /** Karonun ağlarını uzaklık halkasına göre ayarlar: uzak karo gölge düşürmez, ağacı sadedir. */
  function applyDetail(objects: readonly THREE.Mesh[], ring: number): void {
    const near = ring <= DETAIL_RINGS.shadow;
    for (const mesh of objects) {
      const detail = mesh.userData.detail as 'shadow' | 'near' | 'far' | 'lamp' | undefined;
      if (detail === 'shadow') mesh.castShadow = near;
      else if (detail === 'near') mesh.visible = near;
      else if (detail === 'far') mesh.visible = !near;
      else if (detail === 'lamp') mesh.visible = ring <= DETAIL_RINGS.lamps;
    }
  }

  function detach(tile: LoadedTile): void {
    for (const object of tile.objects) {
      scene.remove(object);
      // Ağaçlar ortak geometriyi kullanır; yalnızca örnek tamponları bırakılır.
      if (object instanceof THREE.InstancedMesh) object.dispose();
      else object.geometry.dispose();
    }
    for (const collider of tile.colliders) physics.removeCollider(collider, false);
    loaded.delete(tile.key);
    backdrop?.setTileLoaded(tile.key, false);
  }

  function stream(x: number, z: number, heading: { x: number; z: number }): void {
    const tileX = tileIndex(x);
    const tileZ = tileIndex(z);
    if (tileX !== detailX || tileZ !== detailZ) {
      detailX = tileX;
      detailZ = tileZ;
      for (const tile of loaded.values()) applyDetail(tile.objects, ringOf(tile));
    }
    const next = finished.shift();
    if (next) attach(next);

    for (const tile of wantedTiles(x, z, LOAD_RADIUS, available, heading)) {
      if (pending.size >= MAX_PENDING) break;
      if (loaded.has(tile.key) || pending.has(tile.key)) continue;
      pending.set(tile.key, tile);
      const request: TileRequest = { key: tile.key, url: new URL(`${tile.key}.json`, mapUrl).href };
      worker.postMessage(request);
    }
    for (const tile of staleTiles(x, z, UNLOAD_RADIUS, [...loaded.values()])) detach(tile);
  }

  // Açılışta aracın çevresi hazır olana kadar bekle: zemin karolarla geldiği için araç boşluğa düşmesin.
  const { spawn } = manifest;
  const nearby = wantedTiles(spawn.x, spawn.z, 1, available).map((tile) => tile.key);
  await new Promise<void>((resolve) => {
    const wait = () => {
      stream(spawn.x, spawn.z, { x: 0, z: 0 });
      while (finished.length) attach(finished.shift()!);
      onProgress?.('tiles', nearby.filter((key) => loaded.has(key)).length, nearby.length);
      if (nearby.every((key) => loaded.has(key)) || failed > 0) resolve();
      else setTimeout(wait, 16);
    };
    wait();
  });

  return {
    scene,
    mapUrl,
    spawn: {
      position: { x: spawn.x, y: spawn.y + 1, z: spawn.z },
      rotation: { x: 0, y: Math.sin(spawn.yaw / 2), z: 0, w: Math.cos(spawn.yaw / 2) },
    },
    afterStep() {
      environment.clock.advance(FIXED_STEP);
    },
    beforeRender(_alpha, focus, velocity) {
      stream(focus.x, focus.z, velocity);
      environment.followSun(focus);
      nightLevel.value = environment.state().night;
    },
    status: () => `${manifest.name} · ${loaded.size} karo`,
    attach: environment.attach,
    day: { clock: environment.clock, state: environment.state },
    setQuality(quality: Quality) {
      materials = materialsFor(quality);
      backdrop?.setSeaMaterial(materials.sea);
      for (const tile of loaded.values()) {
        for (const object of tile.objects) {
          const slot = object.userData.slot as MaterialSlot | undefined;
          if (slot) object.material = pick(materials, slot);
        }
      }
    },
    recoveryPose(x, z, heading) {
      const sets: Float32Array[] = [];
      for (const tile of loaded.values()) sets.push(tile.recovery);
      const point = nearestRecoveryPoint(sets, x, z, heading);
      if (!point) return null;
      return {
        position: { x: point.x, y: point.y + RECOVERY_DROP, z: point.z },
        rotation: { x: 0, y: Math.sin(point.yaw / 2), z: 0, w: Math.cos(point.yaw / 2) },
      };
    },
    tileCount: () => loaded.size,
  };
}
