import * as THREE from 'three/webgpu';
import { TILE_SIZE, type MapManifest } from '../map/tileFormat.ts';
import type { Quality } from '../config/quality';
import { QUALITY } from '../config/quality';
import { RAPIER } from '../physics/world';
import { FIXED_STEP } from '../core/loop';
import { createCityMaterials, loadSurfaceTextures, nightLevel, type CityMaterials } from './cityMaterials';
import { createEnvironment } from './environment';
import { nearestRecoveryPoint } from './roadRecovery.ts';
import type { MeshData, TileGeometry } from './tileGeometry.ts';
import { staleTiles, wantedTiles, type TileRef } from './tileSelection.ts';
import type { TileRequest, TileResponse } from './tileWorker.ts';
import { createTreeGeometry, createTreeInstances } from './treeMesh';
import type { GameWorld } from './world';

/** Aracın çevresinde yüklü tutulan karo halkası. */
const LOAD_RADIUS = 3;
/** Bu halkanın dışına düşen karolar atılır; yükleme halkasından geniş olması gidip gelmeyi önler. */
const UNLOAD_RADIUS = 4;
/** Aynı anda işçide bekleyen en çok karo. */
const MAX_PENDING = 3;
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
export async function createCityWorld(physics: RAPIER.World): Promise<GameWorld> {
  const mapUrl = new URL('map/', document.baseURI);
  const response = await fetch(new URL('manifest.json', mapUrl));
  if (!response.ok) throw new Error(`Harita bulunamadı (${response.status}).`);
  const manifest = (await response.json()) as MapManifest;
  const available = new Set(manifest.tiles);

  const scene = new THREE.Scene();
  const environment = createEnvironment(scene, { shadowDistance: 320, fogNear: 220, fogFar: 760 });

  // Bölgenin dört yanına görünmez duvar: araç haritanın dışına, zeminsiz boşluğa çıkamaz.
  const minX = manifest.minX * TILE_SIZE;
  const maxX = (manifest.maxX + 1) * TILE_SIZE;
  const minZ = manifest.minZ * TILE_SIZE;
  const maxZ = (manifest.maxZ + 1) * TILE_SIZE;
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const wall = (halfX: number, halfZ: number, x: number, z: number) =>
    physics.createCollider(RAPIER.ColliderDesc.cuboid(halfX, BOUNDARY_HEIGHT, halfZ).setTranslation(x, 0, z).setFriction(0));
  wall((maxX - minX) / 2 + 2, 1, centerX, minZ + 1);
  wall((maxX - minX) / 2 + 2, 1, centerX, maxZ - 1);
  wall(1, (maxZ - minZ) / 2 + 2, minX + 1, centerZ);
  wall(1, (maxZ - minZ) / 2 + 2, maxX - 1, centerZ);

  // İki malzeme takımı: ayrıntılı (pencere deseni, zemin dokusu) ve yalın. Kalite ayarı seçer.
  // Kalite ayarına göre malzeme takımı; aynı seçenekler aynı takımı paylaşır.
  const textures = await loadSurfaceTextures(new URL('assets/textures/', document.baseURI), 8);
  const materialSets = new Map<string, CityMaterials>();
  const materialsFor = (quality: Quality): CityMaterials => {
    const { surfaceDetail, water } = QUALITY[quality];
    const key = `${surfaceDetail}-${water}`;
    let set = materialSets.get(key);
    if (!set) materialSets.set(key, (set = createCityMaterials({ surfaceDetail, water, textures })));
    return set;
  };
  let materials: CityMaterials = materialsFor('high');
  const treeGeometry = createTreeGeometry();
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
    if (geometry.trees.length) objects.push(createTreeInstances(geometry.trees, treeGeometry, treeMaterial));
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
  }

  function stream(x: number, z: number, heading: { x: number; z: number }): void {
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
