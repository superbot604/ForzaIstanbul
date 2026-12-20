import * as THREE from 'three/webgpu';
import { TILE_SIZE, type MapManifest } from '../map/tileFormat.ts';
import { RAPIER } from '../physics/world';
import { createEnvironment } from './environment';
import type { MeshData, TileGeometry } from './tileGeometry.ts';
import { staleTiles, wantedTiles, type TileRef } from './tileSelection.ts';
import type { TileRequest, TileResponse } from './tileWorker.ts';
import type { GameWorld } from './world';

/** Aracın çevresinde yüklü tutulan karo halkası. */
const LOAD_RADIUS = 3;
/** Bu halkanın dışına düşen karolar atılır; yükleme halkasından geniş olması gidip gelmeyi önler. */
const UNLOAD_RADIUS = 4;
/** Aynı anda işçide bekleyen en çok karo. */
const MAX_PENDING = 3;
const LAND_COLOR = 0xa8a294;

interface LoadedTile extends TileRef {
  objects: THREE.Mesh[];
  collider: RAPIER.Collider | null;
}

/**
 * Zemin katmanı malzemesi. Zemin her şeyin altındadır; katmanlar derinlik sınaması yapılmadan,
 * sırayla üst üste boyanır. Böylece aynı yükseklikteki yol, kaldırım ve alanlar titreşmez.
 */
function groundMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    depthTest: false,
    depthWrite: false,
  });
}

function toGeometry(data: MeshData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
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
  const environment = createEnvironment(scene, { shadowRange: 70, fogNear: 200, fogFar: 760 });

  // Bölgenin sınırları ve çevresinde pay: araç haritanın dışına da çıkabilsin.
  const MARGIN = 400;
  const minX = manifest.minX * TILE_SIZE - MARGIN;
  const maxX = (manifest.maxX + 1) * TILE_SIZE + MARGIN;
  const minZ = manifest.minZ * TILE_SIZE - MARGIN;
  const maxZ = (manifest.maxZ + 1) * TILE_SIZE + MARGIN;
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;

  const land = new THREE.Mesh(
    new THREE.PlaneGeometry(maxX - minX, maxZ - minZ),
    new THREE.MeshStandardMaterial({ color: LAND_COLOR, roughness: 0.95, depthTest: false, depthWrite: false }),
  );
  land.rotation.x = -Math.PI / 2;
  land.position.set(centerX, 0, centerZ);
  land.receiveShadow = true;
  land.renderOrder = -40;
  land.frustumCulled = false;
  scene.add(land);
  physics.createCollider(
    RAPIER.ColliderDesc.cuboid((maxX - minX) / 2, 1, (maxZ - minZ) / 2).setTranslation(centerX, -1, centerZ).setFriction(1),
  );

  const layerMaterials = [groundMaterial(), groundMaterial(), groundMaterial()];
  const buildingMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });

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
    [geometry.areas, geometry.pavements, geometry.roads].forEach((data, layer) => {
      if (!data) return;
      const mesh = new THREE.Mesh(toGeometry(data), layerMaterials[layer]);
      mesh.receiveShadow = true;
      mesh.renderOrder = -30 + layer * 10;
      objects.push(mesh);
    });
    if (geometry.buildings) {
      const mesh = new THREE.Mesh(toGeometry(geometry.buildings), buildingMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      objects.push(mesh);
    }
    for (const object of objects) scene.add(object);

    const collider = geometry.collider
      ? physics.createCollider(RAPIER.ColliderDesc.trimesh(geometry.collider.vertices, geometry.collider.indices).setFriction(0.3))
      : null;
    loaded.set(ref.key, { ...ref, objects, collider });
  }

  function detach(tile: LoadedTile): void {
    for (const object of tile.objects) {
      scene.remove(object);
      object.geometry.dispose();
    }
    if (tile.collider) physics.removeCollider(tile.collider, false);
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

  // Açılışta aracın çevresi hazır olana kadar bekle; araç boş bir zeminde başlamasın.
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
    spawn: {
      position: { x: spawn.x, y: 1, z: spawn.z },
      rotation: { x: 0, y: Math.sin(spawn.yaw / 2), z: 0, w: Math.cos(spawn.yaw / 2) },
    },
    afterStep() {},
    beforeRender(_alpha, focus, velocity) {
      stream(focus.x, focus.z, velocity);
      environment.followSun(focus);
    },
    status: () => `${manifest.name} · ${loaded.size} karo`,
    tileCount: () => loaded.size,
  };
}
