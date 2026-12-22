import { describe, expect, it } from 'vitest';
import {
  HEIGHT_CELL, HEIGHT_MARGIN, HEIGHT_NODES, TILE_FORMAT_VERSION, TILE_SIZE, decodeHeights, encodeHeights, heightSampler,
  type Tile,
} from '../src/map/tileFormat';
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

/** Karo yerel koordinatından (m) yükseklik veren işlevle karo yükseklik ızgarası üretir. */
function heightsFrom(ground: (x: number, z: number) => number): number[] {
  const heights = new Float32Array(HEIGHT_NODES * HEIGHT_NODES);
  for (let j = 0; j < HEIGHT_NODES; j++) {
    for (let i = 0; i < HEIGHT_NODES; i++) {
      heights[j * HEIGHT_NODES + i] = ground((i - HEIGHT_MARGIN) * HEIGHT_CELL, (j - HEIGHT_MARGIN) * HEIGHT_CELL);
    }
  }
  return encodeHeights(heights);
}

/** Doğuya %5, güneye %2 yükselen düz yamaç: iki eksen karışırsa testler yakalar. */
const slope = (x: number, z: number) => 10 + 0.05 * x + 0.02 * z;

const tile: Tile = {
  v: TILE_FORMAT_VERSION,
  x: 2,
  z: -1,
  h: heightsFrom(slope),
  roads: [
    { k: 'primary', w: 12, p: [0, 500, 1000, 500, 2560, 800] },
    { k: 'path', w: 2, p: [100, 100, 300, 300] },
  ],
  // 20 m × 10 m, saat yönünün tersine; L biçimli ikinci bina içbükey çokgeni sınar.
  buildings: [
    { p: [1000, 1000, 1200, 1000, 1200, 1100, 1000, 1100], h: 12, s: 137 },
    { p: [1500, 1500, 1800, 1500, 1800, 1600, 1600, 1600, 1600, 1800, 1500, 1800], h: 30, s: 5 },
  ],
  areas: [
    { k: 'sea', p: [0, 2000, 2560, 2000, 2560, 2560, 0, 2560] },
    { k: 'park', p: [200, 1200, 600, 1200, 600, 1700, 200, 1700] },
  ],
  barriers: [{ p: [0, 2000, 2560, 2000], h: 0.9 }],
};

describe('karo geometrisi', () => {
  const geometry = buildTileGeometry(tile, '2_-1');
  const originX = 2 * TILE_SIZE;
  const originZ = -TILE_SIZE;
  const ground = heightSampler(tile.x, tile.z, decodeHeights(tile.h));

  it('her katmanı üretir ve dünya koordinatına taşır', () => {
    for (const mesh of [geometry.areas, geometry.pavements, geometry.roads, geometry.buildings, geometry.structures]) {
      expect(mesh).not.toBeNull();
      expect(mesh!.positions.length).toBe(mesh!.normals.length);
      expect(mesh!.positions.length).toBe(mesh!.colors.length);
      expect(Math.max(...mesh!.indices)).toBeLessThan(mesh!.positions.length / 3);
      expect(mesh!.positions.every(Number.isFinite)).toBe(true);
    }
    // Rıhtım duvarı karoyu boydan boya geçer ve yapı ağındadır.
    const xs = geometry.structures!.positions.filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(originX, 3);
    expect(Math.max(...xs)).toBeCloseTo(originX + TILE_SIZE, 3);
  });

  it('zemin katmanları araziye oturur ve yukarı bakar', () => {
    for (const mesh of [geometry.areas!, geometry.pavements!, geometry.roads!]) {
      for (let i = 0; i < mesh.positions.length; i += 3) {
        const above = mesh.positions[i + 1]! - ground(mesh.positions[i]!, mesh.positions[i + 2]!);
        expect(above).toBeGreaterThan(0);
        expect(above).toBeLessThan(0.08);
        expect(mesh.normals[i + 1]).toBeGreaterThan(0.9);
      }
      expectConsistentWinding(mesh);
    }
  });

  it('arazi karonun tamamını kaplar ve yükseklik ızgarasını izler', () => {
    const mesh = geometry.terrain;
    expectConsistentWinding(mesh);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i]!, z = mesh.positions[i + 2]!;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      expect(mesh.positions[i + 1]).toBeCloseTo(ground(x, z), 3);
    }
    expect([minX, maxX, minZ, maxZ]).toEqual([originX, originX + TILE_SIZE, originZ, originZ + TILE_SIZE]);
  });

  it('deniz yüzeyi sıfır yüksekliktedir', () => {
    const mesh = geometry.sea!;
    for (let i = 0; i < mesh.positions.length; i += 3) expect(mesh.positions[i + 1]).toBe(0);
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
    // L biçimli binanın köşelerinde zemin 20,5..22,2 m. Çatı, bu aralığın ortasından 30 m yukarıdadır;
    // düz çatının çevresinde 0,45 m'lik korkuluk duvarı durur.
    expect(Math.max(...heights)).toBeCloseTo(21.35 + 30 + 0.45, 3);
    // Yamaçtaki bina en alçak köşesinin altından başlar, altında boşluk kalmaz.
    expect(Math.min(...heights)).toBeLessThan(ground(originX + 100, originZ + 100));
  });

  it('yolun genişliği korunur', () => {
    const mesh = buildTileGeometry({ ...tile, roads: [tile.roads[0]!] }, '2_-1').roads!;
    // Cadde z = 50 m çizgisinde başlar. Geniş yolun enine üç noktası vardır: sol kenar, orta, sağ kenar.
    const z0 = mesh.positions[2]! - originZ;
    const z1 = mesh.positions[8]! - originZ;
    expect(mesh.positions[5]! - originZ).toBeCloseTo(50, 3);
    expect(Math.abs(z0 - z1)).toBeCloseTo(12, 3);
    expect((z0 + z1) / 2).toBeCloseTo(50, 3);
  });

  it('çarpışma ağı binaları ve bariyerleri kapsar, zeminden az yükselir', () => {
    const collider = geometry.collider!;
    expect(collider.indices.length % 6).toBe(0);
    // 4 + 6 bina kenarı; bariyer araziyi izlesin diye parçalara bölünür.
    expect(collider.indices.length / 6).toBeGreaterThan(4 + 6);
    for (let i = 0; i < collider.vertices.length; i += 3) {
      const above = collider.vertices[i + 1]! - ground(collider.vertices[i]!, collider.vertices[i + 2]!);
      expect(above).toBeLessThanOrEqual(8);
      expect(above).toBeGreaterThan(-4);
    }
  });

  it('boş karoda yalnızca arazi üretir', () => {
    const empty = buildTileGeometry(
      { v: TILE_FORMAT_VERSION, x: 0, z: 0, h: heightsFrom(() => 3), roads: [], buildings: [], areas: [], barriers: [] },
      '0_0',
    );
    expect(empty).toMatchObject({ sea: null, areas: null, pavements: null, roads: null, buildings: null, collider: null });
    expect(empty.terrain.indices.length).toBeGreaterThan(0);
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
  async function physics() {
    const { createPhysicsWorld, initPhysics, RAPIER } = await import('../src/physics/world');
    const { Vehicle } = await import('../src/vehicle/vehicle');
    const { NEUTRAL_INPUT } = await import('../src/input/input');
    await initPhysics();
    const world = createPhysicsWorld(1 / 60);
    const addTile = (source: Tile) => {
      const geometry = buildTileGeometry(source, `${source.x}_${source.z}`);
      const { cells, heights } = geometry.terrainCollider;
      world.createCollider(
        RAPIER.ColliderDesc.heightfield(cells, cells, heights, { x: TILE_SIZE, y: 1, z: TILE_SIZE })
          .setTranslation(geometry.centerX, 0, geometry.centerZ)
          .setFriction(1),
      );
      if (geometry.collider) world.createCollider(RAPIER.ColliderDesc.trimesh(geometry.collider.vertices, geometry.collider.indices));
      return geometry;
    };
    return { world, RAPIER, Vehicle, NEUTRAL_INPUT, addTile };
  }

  it('fizik zemini, çizilen araziyle aynı yüksekliktedir', async () => {
    const { world, RAPIER, addTile } = await physics();
    addTile(tile);
    world.step();
    const ground = heightSampler(tile.x, tile.z, decodeHeights(tile.h));
    for (const [dx, dz] of [[10, 10], [200, 30], [30, 200], [128, 128], [250, 250]] as const) {
      const x = tile.x * TILE_SIZE + dx;
      const z = tile.z * TILE_SIZE + dz;
      const hit = world.castRay(new RAPIER.Ray({ x, y: 200, z }, { x: 0, y: -1, z: 0 }), 400, true);
      expect(hit).not.toBeNull();
      expect(200 - hit!.timeOfImpact).toBeCloseTo(ground(x, z), 2);
    }
  });

  it('araç yokuşu çıkar ve zeminde kalır', async () => {
    const { world, Vehicle, NEUTRAL_INPUT, addTile } = await physics();
    // Güneye doğru %8 yokuş.
    const hill: Tile = { v: TILE_FORMAT_VERSION, x: 0, z: 0, h: heightsFrom((_, z) => 5 + 0.08 * z), roads: [], buildings: [], areas: [], barriers: [] };
    addTile(hill);
    const vehicle = new Vehicle(world, { position: { x: 128, y: 5 + 0.08 * 20 + 1, z: 20 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    for (let i = 0; i < 6 * 60; i++) {
      vehicle.update({ ...NEUTRAL_INPUT, throttle: 1 }, 1 / 60);
      world.step();
    }
    const { position } = vehicle.pose();
    expect(position.z).toBeGreaterThan(80);
    expect(position.z).toBeLessThan(TILE_SIZE);
    const clearance = position.y - (5 + 0.08 * position.z);
    expect(clearance).toBeGreaterThan(0.2);
    expect(clearance).toBeLessThan(1.2);
    expect(Math.abs(position.x - 128)).toBeLessThan(1);
  });

  // Düz zeminin 8 m üstünde, güneye uzanan köprü.
  const bridged: Tile = {
    v: TILE_FORMAT_VERSION, x: 0, z: 0, h: heightsFrom(() => 2), buildings: [], areas: [], barriers: [],
    roads: [{ k: 'street', w: 8, b: 1, p: [1280, 100, 1280, 2400], e: [1000, 1000] }],
  };

  it('köprü tabliyesi zeminden yukarıda kurulur, ayakları zemine iner', () => {
    const geometry = buildTileGeometry(bridged, '0_0');
    // Köprü yolu araziye serilmez; tabliye yapı ağındadır.
    expect(geometry.roads).toBeNull();
    const heights = geometry.structures!.positions.filter((_, i) => i % 3 === 1);
    expect(Math.max(...heights)).toBeCloseTo(11, 3);
    expect(Math.min(...heights)).toBeLessThan(2);
    expectConsistentWinding(geometry.structures!);
    expect(geometry.buildings).toBeNull();
    // Kurtarma noktaları tabliyenin üstündedir.
    expect(geometry.recovery[1]).toBeCloseTo(10, 3);
  });

  it('araç köprünün üstünde sürer, korkuluk aşağı düşmesini önler', async () => {
    const { world, Vehicle, NEUTRAL_INPUT, addTile } = await physics();
    addTile(bridged);
    const vehicle = new Vehicle(world, { position: { x: 128, y: 11, z: 20 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    for (let i = 0; i < 6 * 60; i++) {
      // Hafifçe sağa kırarak korkuluğa yaslanır.
      vehicle.update({ ...NEUTRAL_INPUT, throttle: 1, steer: i > 60 && i < 240 ? 0.3 : 0 }, 1 / 60);
      world.step();
    }
    const { position } = vehicle.pose();
    expect(position.z).toBeGreaterThan(40);
    expect(position.y).toBeGreaterThan(10.2);
    expect(position.y).toBeLessThan(11.2);
    expect(Math.abs(position.x - 128)).toBeLessThan(4);
  });

  it('araç binaya çarpınca durur, içinden geçmez', async () => {
    const { world, Vehicle, NEUTRAL_INPUT, addTile } = await physics();
    const flat: Tile = { ...tile, h: heightsFrom(() => 3) };
    addTile(flat);

    // İlk binanın (z: 100..110 m) 60 m kuzeyinden, binaya doğru tam gaz.
    const x = 2 * TILE_SIZE + 110;
    const wallZ = -TILE_SIZE + 100;
    const vehicle = new Vehicle(world, { position: { x, y: 4, z: wallZ - 60 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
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

describe('araziye serme', () => {
  // Yolun ortasından geçen bir sırt: x = 128 m'de arazi kırılır, iki yana %15 eğimle iner.
  const ridge = (x: number) => 30 - 0.15 * Math.abs(x - 128);
  const tile: Tile = {
    v: TILE_FORMAT_VERSION, x: 0, z: 0, h: heightsFrom((x) => ridge(x)),
    roads: [{ k: 'primary', w: 12, p: [1000, 300, 1560, 2200] }], buildings: [], areas: [], barriers: [],
  };

  it('arazi yolun içinde kırılıyorsa yol üçgenleri araziye bölünür ve hiçbir yerde altında kalmaz', () => {
    const mesh = buildTileGeometry(tile, '0_0').roads!;
    const p = mesh.positions;
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const [a, b, c] = [mesh.indices[t]! * 3, mesh.indices[t + 1]! * 3, mesh.indices[t + 2]! * 3];
      // Üçgenin ortası ve kenar ortaları arazinin üstünde kalmalı.
      for (const [u, v, w] of [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]] as const) {
        const x = p[a]! * u + p[b]! * v + p[c]! * w;
        const y = p[a + 1]! * u + p[b + 1]! * v + p[c + 1]! * w;
        expect(y - ridge(x)).toBeGreaterThan(0.005);
      }
    }
  });
});
