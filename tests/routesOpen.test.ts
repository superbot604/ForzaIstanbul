import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { OVERVIEW_UNIT, type EventFile, type MapEvent } from '../src/map/eventFormat.ts';
import { TILE_SIZE, tileIndex, tileKey, type MapManifest, type Tile } from '../src/map/tileFormat.ts';
import { buildTileGeometry } from '../src/world/tileGeometry.ts';

/**
 * Etkinlik rotaları oyunun kendi çarpışma ağında baştan sona açık mı: rota boyunca, zeminin biraz
 * üstünden ileri doğru ışın atılır. Yolu kesen bir köprü tabliyesi, korkuluk ya da bina ışını durdurur.
 * `MAP_DIR` başka bir harita klasörünü (ör. yayındaki sürümün indirilmiş kopyası) denetler.
 */
const MAP_DIR = process.env.MAP_DIR ?? join(process.cwd(), 'public', 'map');
const read = <T>(name: string) => JSON.parse(readFileSync(join(MAP_DIR, name), 'utf8')) as T;

/** Işının zeminden yüksekliği (m): tampon hizası. */
const BUMPER = 0.7;
const STEP = 2;
/** İki örnek arasında kabul edilen en büyük düzey farkı (m). */
const MAX_STEP = 0.9;

function routePoints(event: MapEvent): [number, number][] {
  const points: [number, number][] = [];
  if (event.path) for (let i = 0; i + 2 < event.path.length; i += 3) points.push([event.path[i]! * OVERVIEW_UNIT, event.path[i + 2]! * OVERVIEW_UNIT]);
  else for (let i = 0; i + 1 < event.route.length; i += 2) points.push([event.route[i]! * OVERVIEW_UNIT, event.route[i + 1]! * OVERVIEW_UNIT]);
  return points;
}

describe('etkinlik rotaları açık', () => {
  const manifest = read<MapManifest>('manifest.json');
  const events = read<EventFile>('events.json').events;
  let world: RAPIER.World;
  const loaded = new Set<string>();

  beforeAll(async () => {
    await RAPIER.init();
    world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  });

  /** Noktanın karosunu ve komşularını (kenardan taşan yapılar için) çarpışma dünyasına ekler. */
  function load(x: number, z: number): void {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const key = tileKey(tileIndex(x) + dx, tileIndex(z) + dz);
        if (loaded.has(key) || !manifest.tiles.includes(key)) continue;
        loaded.add(key);
        const geometry = buildTileGeometry(read<Tile>(`${key}.json`), key);
        const { cells, heights } = geometry.terrainCollider;
        world.createCollider(RAPIER.ColliderDesc.heightfield(cells, cells, heights, { x: TILE_SIZE, y: 1, z: TILE_SIZE }).setTranslation(geometry.centerX, 0, geometry.centerZ));
        if (geometry.collider) world.createCollider(RAPIER.ColliderDesc.trimesh(geometry.collider.vertices, geometry.collider.indices));
      }
    }
    world.step();
  }

  /** Verilen yükseklikten aşağı bakıp sürülen yüzeyi bulur. */
  function surface(x: number, z: number, from: number): number | null {
    const hit = world.castRay(new RAPIER.Ray({ x, y: from, z }, { x: 0, y: -1, z: 0 }), 60, true);
    return hit ? from - hit.timeOfImpact : null;
  }

  for (const event of events) {
    it(`${event.name}: rota boyunca engel yok`, () => {
      const points = routePoints(event);
      const blocked: string[] = [];
      // İlk noktada en üstteki yüzeyden başlanır (rota viyadüğün üstünde başlayabilir).
      load(points[0]![0], points[0]![1]);
      let level = surface(points[0]![0], points[0]![1], 400) ?? event.start.y;
      for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1]!, [bx, bz] = points[i]!;
        const length = Math.hypot(bx - ax, bz - az);
        for (let s = 0; s + STEP <= length; s += STEP) {
          const x = ax + ((bx - ax) * s) / length, z = az + ((bz - az) * s) / length;
          const nx = ax + ((bx - ax) * (s + STEP)) / length, nz = az + ((bz - az) * (s + STEP)) / length;
          load(x, z);
          // Yüzey, bir önceki düzeyin biraz üstünden aranır: üstten geçen köprü yüzey sayılmaz.
          const here = surface(x, z, level + 2.2);
          const next = surface(nx, nz, (here ?? level) + 2.2);
          if (here === null || next === null) continue;
          level = here;
          // Bir adımda araç boyu kadar basamak: yüzeye çıkmış bir tabliye ya da kopuk zemin.
          if (Math.abs(next - here) > MAX_STEP) blocked.push(`x ${x.toFixed(0)}, z ${z.toFixed(0)}, basamak ${(next - here).toFixed(1)} m`);
          const from = { x, y: here + BUMPER, z };
          const direction = { x: nx - x, y: next - here, z: nz - z };
          const reach = Math.hypot(direction.x, direction.y, direction.z);
          const hit = world.castRay(new RAPIER.Ray(from, { x: direction.x / reach, y: direction.y / reach, z: direction.z / reach }), reach, true);
          if (hit) blocked.push(`x ${x.toFixed(0)}, z ${z.toFixed(0)}, y ${here.toFixed(1)}`);
        }
      }
      expect(blocked, `${event.name} rotasında engel`).toEqual([]);
    });
  }
});
