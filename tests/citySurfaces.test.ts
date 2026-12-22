import { UV_SHOP, UV_STYLE } from '../src/world/facadeCodes.ts';
import { LAMP_STRIDE } from '../src/world/tileGeometry.ts';
import { describe, expect, it } from 'vitest';
import {
  HEIGHT_CELL, HEIGHT_MARGIN, HEIGHT_NODES, TILE_FORMAT_VERSION, TILE_SIZE, encodeHeights, type Tile,
} from '../src/map/tileFormat';
import { FACADE_FLOOR, buildTileGeometry, laneCount, offsetLine, splitLine, transferables } from '../src/world/tileGeometry';

function flat(height: number): number[] {
  return encodeHeights(new Float32Array(HEIGHT_NODES * HEIGHT_NODES).fill(height));
}

function sloped(ground: (x: number, z: number) => number): number[] {
  const heights = new Float32Array(HEIGHT_NODES * HEIGHT_NODES);
  for (let j = 0; j < HEIGHT_NODES; j++) {
    for (let i = 0; i < HEIGHT_NODES; i++) heights[j * HEIGHT_NODES + i] = ground((i - HEIGHT_MARGIN) * HEIGHT_CELL, (j - HEIGHT_MARGIN) * HEIGHT_CELL);
  }
  return encodeHeights(heights);
}

const empty = (): Tile => ({ v: TILE_FORMAT_VERSION, x: 0, z: 0, h: flat(5), roads: [], buildings: [], areas: [], barriers: [] });

/** Açık renkli (çizgi) tepe noktalarının sayısı. */
function brightVertices(colors: Float32Array): number {
  let count = 0;
  for (let i = 0; i < colors.length; i += 3) if (colors[i]! > 0.5) count++;
  return count;
}

describe('çizgi yardımcıları', () => {
  it('kesik çizgi dolu ve boş parçalara bölünür', () => {
    const pieces = splitLine([0, 0, 90, 0], 3, 6);
    expect(pieces).toHaveLength(10);
    for (const piece of pieces) expect(piece[piece.length - 2]! - piece[0]!).toBeCloseTo(3, 6);
    // Yarım boşlukla başlar: iki ucunda da çizgi kenara yapışmaz.
    expect(pieces[0]![0]).toBeCloseTo(3, 6);
    expect(pieces[1]![0]! - pieces[0]![0]!).toBeCloseTo(9, 6);
  });

  it('parça köşeyi dönerken ara noktayı korur', () => {
    const pieces = splitLine([0, 0, 4, 0, 4, 10], 3, 0);
    expect(pieces[1]).toEqual([3, 0, 4, 0, 4, 2]);
    const total = pieces.reduce((sum, piece) => {
      let length = 0;
      for (let i = 2; i < piece.length; i += 2) length += Math.hypot(piece[i]! - piece[i - 2]!, piece[i + 1]! - piece[i - 1]!);
      return sum + length;
    }, 0);
    expect(total).toBeCloseTo(14, 6);
  });

  it('çizgi yana kaydırılınca uzaklığını köşede de korur', () => {
    const shifted = offsetLine([0, 0, 10, 0, 10, 10], 2);
    expect(Math.abs(shifted[1]!)).toBeCloseTo(2, 6);
    // Köşe noktası iki parçaya da 2 m uzaktadır.
    expect(Math.abs(shifted[3]!)).toBeCloseTo(2, 6);
    expect(Math.abs(shifted[2]! - 10)).toBeCloseTo(2, 6);
    expect(offsetLine([0, 0, 10, 0], -2)[1]).toBeCloseTo(-shifted[1]!, 6);
  });

  it('şerit sayısı genişlikten kestirilir', () => {
    expect(laneCount(4)).toBe(1);
    expect(laneCount(7)).toBe(2);
    expect(laneCount(14)).toBe(4);
  });
});

describe('şerit çizgileri ve bordür', () => {
  it('dar sokağa çizgi çizilmez, geniş yola çizilir', () => {
    const narrow = buildTileGeometry({ ...empty(), roads: [{ k: 'street', w: 5, p: [0, 1280, 2560, 1280] }] }, '0_0');
    expect(brightVertices(narrow.roads!.colors)).toBe(0);
    const wide = buildTileGeometry({ ...empty(), roads: [{ k: 'secondary', w: 7, p: [0, 1280, 2560, 1280] }] }, '0_0');
    // 256 m'de 9 m aralıkla 29 kesik çizgi (sonuncusu karo kenarında yarım), her biri dört tepe noktası.
    expect(brightVertices(wide.roads!.colors)).toBe(29 * 4);
  });

  it('kavşakta, kesen yolun içinde çizgi kesilir', () => {
    const road = { k: 'secondary' as const, w: 7, p: [0, 1280, 2560, 1280] };
    const alone = buildTileGeometry({ ...empty(), roads: [road] }, '0_0');
    const crossed = buildTileGeometry({ ...empty(), roads: [road, { k: 'service', w: 20, p: [1280, 0, 1280, 2560] }] }, '0_0');
    expect(brightVertices(crossed.roads!.colors)).toBeLessThan(brightVertices(alone.roads!.colors));
    expect(brightVertices(crossed.roads!.colors)).toBeGreaterThan(0);
  });

  it('köprünün çizgileri tabliyenin hemen üstünde, ayrı ağdadır', () => {
    const geometry = buildTileGeometry({ ...empty(), roads: [{ k: 'primary', w: 14, b: 1, p: [1280, 100, 1280, 2400], e: [1500, 1500] }] }, '0_0');
    expect(geometry.roads).toBeNull();
    const heights = geometry.deckMarks!.positions.filter((_, i) => i % 3 === 1);
    expect(Math.min(...heights)).toBeGreaterThan(15);
    expect(Math.max(...heights)).toBeLessThan(15.1);
  });

  it('bordür yolun iki yanından taşar, otoyolda yoktur', () => {
    const street = buildTileGeometry({ ...empty(), roads: [{ k: 'street', w: 6, p: [0, 1280, 2560, 1280] }] }, '0_0');
    expect(street.pavements).not.toBeNull();
    const motorway = buildTileGeometry({ ...empty(), roads: [{ k: 'motorway', w: 12, p: [0, 1280, 2560, 1280] }] }, '0_0');
    expect(motorway.pavements).toBeNull();
  });
});

describe('cepheler', () => {
  const geometry = buildTileGeometry(
    { ...empty(), buildings: [{ p: [1000, 1000, 1270, 1000, 1270, 1010, 1000, 1010], h: 12.4, s: 3 }] },
    '0_0',
  );
  const mesh = geometry.buildings!;

  it('cephe koordinatı her tepe noktası için yazılır ve iş parçacığına taşınır', () => {
    expect(mesh.uvs!.length / 2).toBe(mesh.positions.length / 3);
    expect(transferables(geometry)).toContain(mesh.uvs!.buffer);
  });

  it('uzun duvara tam sayıda pencere aralığı sığar, kısa duvar ve çatı penceresiz kalır', () => {
    const us = new Set<number>();
    for (let i = 0; i < mesh.uvs!.length; i += 2) us.add(mesh.uvs![i]!);
    // 27 m'lik duvarda 10 aralık; 1 m'lik duvarda ve çatıda 0.
    expect([...us].sort((a, b) => a - b)).toEqual([0, 10]);
  });

  it('katlar çatıdan aşağı sayılır', () => {
    let lowest = 0;
    for (let i = 0; i < mesh.uvs!.length; i += 2) {
      const v = mesh.uvs![i + 1]!;
      expect(v).toBeLessThanOrEqual(0);
      lowest = Math.min(lowest, v);
    }
    // 12,4 m yükseklik ve 1,5 m temel.
    expect(lowest).toBeCloseTo(-(12.4 + 1.5) / FACADE_FLOOR, 4);
  });
});

describe('bina ayrıntıları', () => {
  const street = { k: 'street' as const, w: 8, p: [0, 900, 2560, 900] };
  const uvsOf = (seed: number, tall: number, roads = [street]) =>
    buildTileGeometry({ ...empty(), roads, buildings: [{ p: [1000, 1000, 1200, 1000, 1200, 1120, 1000, 1120], h: tall, s: seed }] }, '0_0').buildings!;

  it('sokağa bakan duvarda dükkân katı açılır, sokak yoksa açılmaz', () => {
    // Tohum 2: dükkânlı bina. Dükkân katının `u` değeri işaretlidir.
    const withShop = uvsOf(2, 16);
    const shopU = [...withShop.uvs!].filter((_, i) => i % 2 === 0 && withShop.uvs![i]! >= UV_SHOP);
    expect(shopU.length).toBeGreaterThan(0);
    const alone = uvsOf(2, 16, []);
    expect([...alone.uvs!].some((value, i) => i % 2 === 0 && value >= UV_SHOP)).toBe(false);
  });

  it('dükkân katının üstünde tam sayıda kat kalır', () => {
    const mesh = uvsOf(2, 16);
    for (let i = 0; i < mesh.uvs!.length; i += 2) {
      // Üst kat dörtgenlerinin alt kenarı tam kat hizasındadır.
      if (mesh.uvs![i]! < UV_SHOP && mesh.uvs![i + 1]! < 0 && mesh.positions[(i / 2) * 3 + 1]! > 5 + 2) {
        expect(mesh.uvs![i + 1]! % 1).toBeCloseTo(0, 4);
      }
    }
  });

  it('alçak ve derli toplu binaya kırma çatı, yüksek binaya düz çatı ve korkuluk kurulur', () => {
    const top = (mesh: typeof geometryRoof) => Math.max(...mesh.positions.filter((_, i) => i % 3 === 1));
    const geometryRoof = uvsOf(1, 9, []);
    // 20 m × 12 m bina: mahya, saçak payıyla birlikte yarı enin eğim katı kadar yükselir.
    expect(top(geometryRoof)).toBeCloseTo(5 + 9 + (6 + 0.35) * 0.42, 3);
    // Yüksek binanın düz çatısında korkuluk ve ortada 2,5 m'lik çatı çıkışı durur.
    expect(top(uvsOf(1, 40, []))).toBeCloseTo(5 + 40 + 2.5, 3);
  });

  it('üslup `u` değerine yazılır ve pencere aralığı sayısını bozmaz', () => {
    const mesh = uvsOf(15, 40, []);
    const us = new Set<number>();
    for (let i = 0; i < mesh.uvs!.length; i += 2) us.add(mesh.uvs![i]!);
    // Tohum 15: üslup 2. 20 m'lik duvarda 7, 12 m'lik duvarda 4 aralık; çatı ve korkulukta 0.
    expect([...us].sort((a, b) => a - b)).toEqual([0, 2 * UV_STYLE, 2 * UV_STYLE + 4, 2 * UV_STYLE + 7]);
  });
});

describe('sokak lambaları', () => {
  const road = { k: 'secondary' as const, w: 8, p: [0, 1000, 2560, 1000] };

  it('yol boyunca iki yana sırayla, kaldırıma dizilir ve yola bakar', () => {
    const { lamps } = buildTileGeometry({ ...empty(), roads: [road] }, '0_0');
    const count = lamps.length / LAMP_STRIDE;
    // 256 m'lik yolda 34 m arayla 8 direk.
    expect(count).toBe(8);
    for (let i = 0; i < count; i++) {
      const o = i * LAMP_STRIDE;
      const side = lamps[o + 2]! - 100;
      expect(Math.abs(side)).toBeCloseTo(4 + 1.05, 3);
      expect(Math.sign(side)).toBe(i % 2 === 0 ? 1 : -1);
      expect(lamps[o + 1]).toBeCloseTo(5, 3);
      // Kol yolun ortasına doğru uzanır.
      expect(Math.cos(lamps[o + 3]!) * side).toBeLessThan(0);
    }
  });

  it('kavşağın içine, binaya, dar sokağa ve otoyola konmaz', () => {
    const crossing = { k: 'secondary' as const, w: 8, p: [450, 0, 450, 2560] };
    const { lamps } = buildTileGeometry({ ...empty(), roads: [road, crossing] }, '0_0');
    for (let i = 0; i < lamps.length; i += LAMP_STRIDE) {
      const onOther = Math.abs(lamps[i]! - 45) < 4.6 || Math.abs(lamps[i + 2]! - 100) < 4.6;
      expect(onOther).toBe(false);
    }
    const narrow = buildTileGeometry({ ...empty(), roads: [{ ...road, k: 'street', w: 4 }, { k: 'motorway', w: 15, p: [0, 2000, 2560, 2000] }] }, '0_0');
    expect(narrow.lamps.length).toBe(0);
    const blocked = buildTileGeometry({ ...empty(), roads: [road], buildings: [{ p: [0, 1045, 2560, 1045, 2560, 1200, 0, 1200], h: 10, s: 1 }] }, '0_0');
    for (let i = 0; i < blocked.lamps.length; i += LAMP_STRIDE) expect(blocked.lamps[i + 2]).toBeLessThan(100);
  });
});

describe('ağaçlar', () => {
  const forest = { k: 'forest' as const, p: [0, 0, 2560, 0, 2560, 2560, 0, 2560] };

  it('orman ağaçla dolar, ağaçlar zemine oturur', () => {
    const ground = (x: number, z: number) => 5 + 0.1 * x + 0.05 * z;
    const { trees } = buildTileGeometry({ ...empty(), h: sloped(ground), areas: [forest] }, '0_0');
    const count = trees.length / 4;
    expect(count).toBeGreaterThan(900);
    expect(count).toBeLessThan(1400);
    for (let i = 0; i < trees.length; i += 4) {
      expect(trees[i + 1]).toBeCloseTo(ground(trees[i]!, trees[i + 2]!), 3);
      expect(trees[i + 3]).toBeGreaterThan(0.7);
    }
  });

  it('yola, binaya ve denize ağaç konmaz', () => {
    const { trees } = buildTileGeometry(
      {
        ...empty(),
        areas: [forest, { k: 'sea', p: [0, 2000, 2560, 2000, 2560, 2560, 0, 2560] }],
        roads: [{ k: 'street', w: 8, p: [0, 1000, 2560, 1000] }],
        buildings: [{ p: [500, 200, 900, 200, 900, 600, 500, 600], h: 10, s: 1 }],
      },
      '0_0',
    );
    expect(trees.length).toBeGreaterThan(0);
    for (let i = 0; i < trees.length; i += 4) {
      const x = trees[i]!, z = trees[i + 2]!;
      expect(Math.abs(z - 100)).toBeGreaterThan(4 + 2.5 - 1e-6);
      expect(z).toBeLessThan(200);
      expect(x > 50 && x < 90 && z > 20 && z < 60).toBe(false);
    }
  });

  it('aynı karo her zaman aynı ağaçları verir, komşu karoyla çakışmaz', () => {
    const first = buildTileGeometry({ ...empty(), areas: [forest] }, '0_0').trees;
    expect(buildTileGeometry({ ...empty(), areas: [forest] }, '0_0').trees).toEqual(first);
    const next = buildTileGeometry({ ...empty(), x: 1, areas: [forest] }, '1_0').trees;
    for (let i = 0; i < next.length; i += 4) expect(next[i]).toBeGreaterThanOrEqual(TILE_SIZE);
    for (let i = 0; i < first.length; i += 4) expect(first[i]).toBeLessThanOrEqual(TILE_SIZE);
  });

  it('park ormandan seyrek ağaçlanır', () => {
    const park = buildTileGeometry({ ...empty(), areas: [{ ...forest, k: 'park' }] }, '0_0').trees;
    const wood = buildTileGeometry({ ...empty(), areas: [forest] }, '0_0').trees;
    expect(park.length).toBeGreaterThan(0);
    expect(park.length * 3).toBeLessThan(wood.length);
  });
});
