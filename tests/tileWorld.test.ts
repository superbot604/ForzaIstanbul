import { describe, expect, it } from 'vitest';
import { TILE_SIZE, type Tile } from '../src/map/tileFormat';
import { buildTileGeometry, type MeshData } from '../src/world/tileGeometry';
import { staleTiles, wantedTiles } from '../src/world/tileSelection';

/** Her üçgenin geometrik normalinin, tepe noktalarına yazılan normalle aynı yöne baktığını denetler. */
function expectConsistentWinding(mesh: MeshData): void {
  const p = mesh.positions;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i]! * 3, b = mesh.indices[i + 1]! * 3, c = mesh.indices[i + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const facing =
      (uy * vz - uz * vy) * mesh.normals[a]! + (uz * vx - ux * vz) * mesh.normals[a + 1]! + (ux * vy - uy * vx) * mesh.normals[a + 2]!;
    expect(facing).toBeGreaterThan(0);
  }
}

const tile: Tile = {
  v: 1,
  x: 2,
  z: -1,
  roads: [
    { k: 'primary', w: 12, p: [0, 500, 1000, 500, 2560, 800] },
    { k: 'path', w: 2, p: [100, 100, 300, 300] },
  ],
  // 20 m × 10 m, saat yönünün tersine; L biçimli ikinci bina içbükey çokgeni sınar.
  buildings: [
    { p: [1000, 1000, 1200, 1000, 1200, 1100, 1000, 1100], h: 12, s: 137 },
    { p: [1500, 1500, 1800, 1500, 1800, 1600, 1600, 1600, 1600, 1800, 1500, 1800], h: 30, s: 5 },
  ],
  areas: [{ k: 'water', p: [0, 2000, 2560, 2000, 2560, 2560, 0, 2560] }],
  barriers: [{ p: [0, 2000, 2560, 2000], h: 0.9 }],
};

describe('karo geometrisi', () => {
  const geometry = buildTileGeometry(tile, '2_-1');
  const originX = 2 * TILE_SIZE;
  const originZ = -TILE_SIZE;

  it('her katmanı üretir ve dünya koordinatına taşır', () => {
    for (const mesh of [geometry.areas, geometry.pavements, geometry.roads, geometry.buildings]) {
      expect(mesh).not.toBeNull();
      expect(mesh!.positions.length).toBe(mesh!.normals.length);
      expect(mesh!.positions.length).toBe(mesh!.colors.length);
      expect(Math.max(...mesh!.indices)).toBeLessThan(mesh!.positions.length / 3);
      expect(mesh!.positions.every(Number.isFinite)).toBe(true);
    }
    const xs = geometry.buildings!.positions.filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(originX, 3);
    expect(Math.max(...xs)).toBeCloseTo(originX + TILE_SIZE, 3);
  });

  it('zemin katmanları düzdür ve yukarı bakar', () => {
    for (const mesh of [geometry.areas!, geometry.pavements!, geometry.roads!]) {
      for (let i = 0; i < mesh.positions.length; i += 3) {
        expect(mesh.positions[i + 1]).toBe(0);
        expect(mesh.normals[i + 1]).toBe(1);
      }
      expectConsistentWinding(mesh);
    }
  });

  it('bina duvarları dışa, çatılar yukarı bakar', () => {
    const mesh = geometry.buildings!;
    expectConsistentWinding(mesh);
    // İlk binanın ilk duvarı (z = sabit, güneye bakan kenar değil kuzey kenarı): normal binadan uzağa bakar.
    const centerX = originX + 110;
    const centerZ = originZ + 105;
    for (let v = 0; v < 16; v++) {
      const x = mesh.positions[v * 3]!, z = mesh.positions[v * 3 + 2]!;
      const outward = (x - centerX) * mesh.normals[v * 3]! + (z - centerZ) * mesh.normals[v * 3 + 2]!;
      expect(outward).toBeGreaterThan(0);
    }
    const heights = mesh.positions.filter((_, i) => i % 3 === 1);
    expect(Math.max(...heights)).toBe(30);
  });

  it('yolun genişliği korunur', () => {
    const mesh = buildTileGeometry({ ...tile, roads: [tile.roads[0]!] }, '2_-1').roads!;
    // Cadde z = 50 m çizgisinde başlar: ilk iki nokta orta çizginin iki yanında 6 m uzaktadır.
    const z0 = mesh.positions[2]! - originZ;
    const z1 = mesh.positions[5]! - originZ;
    expect(Math.abs(z0 - z1)).toBeCloseTo(12, 3);
    expect((z0 + z1) / 2).toBeCloseTo(50, 3);
  });

  it('çarpışma ağı binaları ve bariyerleri kapsar, yüksekliği sınırlıdır', () => {
    const collider = geometry.collider!;
    // 4 + 6 bina kenarı ve 1 bariyer parçası; her biri 2 üçgen.
    expect(collider.indices.length).toBe((4 + 6 + 1) * 6);
    const heights = collider.vertices.filter((_, i) => i % 3 === 1);
    expect(Math.max(...heights)).toBeLessThanOrEqual(6);
    expect(Math.min(...heights)).toBe(0);
  });

  it('boş karoda hiçbir şey üretmez', () => {
    const empty = buildTileGeometry({ v: 1, x: 0, z: 0, roads: [], buildings: [], areas: [], barriers: [] }, '0_0');
    expect(empty).toMatchObject({ areas: null, pavements: null, roads: null, buildings: null, collider: null });
  });
});

describe('karo seçimi', () => {
  const available = new Set<string>();
  for (let x = -5; x <= 5; x++) for (let z = -5; z <= 5; z++) available.add(`${x}_${z}`);

  it('çevredeki karoları yakından uzağa sıralar', () => {
    const tiles = wantedTiles(10, 10, 1, available);
    expect(tiles).toHaveLength(9);
    expect(tiles[0]!.key).toBe('0_0');
  });

  it('verisi olmayan karoları istemez', () => {
    expect(wantedTiles(5 * TILE_SIZE + 10, 10, 1, available)).toHaveLength(6);
    expect(wantedTiles(10, 10, 2, new Set(['0_0', '9_9']))).toEqual([{ key: '0_0', x: 0, z: 0 }]);
  });

  it('hareket yönündeki karoları öne alır', () => {
    const tiles = wantedTiles(10, 10, 2, available, { x: 30, z: 0 });
    const order = (key: string) => tiles.findIndex((tile) => tile.key === key);
    expect(order('1_0')).toBeLessThan(order('-1_0'));
    expect(order('2_0')).toBeLessThan(order('-2_0'));
    expect(tiles[0]!.key).toBe('0_0');
  });

  it('uzakta kalan karoları atılacak diye bildirir', () => {
    const loaded = [{ key: '0_0', x: 0, z: 0 }, { key: '4_0', x: 4, z: 0 }, { key: '5_1', x: 5, z: 1 }];
    expect(staleTiles(10, 10, 4, loaded).map((tile) => tile.key)).toEqual(['5_1']);
    expect(staleTiles(3 * TILE_SIZE, 10, 4, loaded)).toEqual([]);
  });
});

describe('karo çarpışması', () => {
  it('araç binaya çarpınca durur, içinden geçmez', async () => {
    const { createPhysicsWorld, initPhysics, RAPIER } = await import('../src/physics/world');
    const { Vehicle } = await import('../src/vehicle/vehicle');
    const { NEUTRAL_INPUT } = await import('../src/input/input');
    await initPhysics();
    const world = createPhysicsWorld(1 / 60);
    world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 1, 2000).setTranslation(0, -1, 0).setFriction(1));
    const collider = buildTileGeometry(tile, '2_-1').collider!;
    world.createCollider(RAPIER.ColliderDesc.trimesh(collider.vertices, collider.indices));

    // İlk binanın (z: 100..110 m) 60 m kuzeyinden, binaya doğru tam gaz.
    const x = 2 * TILE_SIZE + 110;
    const wallZ = -TILE_SIZE + 100;
    const vehicle = new Vehicle(world, { position: { x, y: 1, z: wallZ - 60 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    let fastest = 0;
    for (let i = 0; i < 8 * 60; i++) {
      vehicle.update({ ...NEUTRAL_INPUT, throttle: 1 }, 1 / 60);
      world.step();
      fastest = Math.max(fastest, vehicle.speedKmh());
    }
    expect(fastest).toBeGreaterThan(60);
    // Aracın burnu duvarda kalır: merkez duvarın gerisinde, yaklaşık yarım araç boyu uzakta.
    expect(vehicle.pose().position.z).toBeLessThan(wallZ);
    expect(vehicle.pose().position.z).toBeGreaterThan(wallZ - 6);
    expect(vehicle.speedKmh()).toBeLessThan(5);
  });
});
