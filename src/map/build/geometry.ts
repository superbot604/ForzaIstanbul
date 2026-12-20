/** Harita derlemesinde kullanılan düzlem geometrisi. Noktalar [x, z] çiftleridir. */
export type Point = [number, number];

export interface Rect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** İşaretli alan: saat yönünün tersine (x sağa, z aşağı ekranda değil; matematiksel düzlemde) artıdır. */
export function signedArea(ring: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

export function centroid(ring: readonly Point[]): Point {
  let x = 0;
  let z = 0;
  for (const point of ring) {
    x += point[0];
    z += point[1];
  }
  return [x / ring.length, z / ring.length];
}

export function polylineLength(line: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    total += Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]);
  }
  return total;
}

/** Bir doğru parçasını dikdörtgene kırpar (Liang–Barsky). Dışarıdaysa `null`. */
export function clipSegment(a: Point, b: Point, rect: Rect): [Point, Point] | null {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, a[0] - rect.minX],
    [dx, rect.maxX - a[0]],
    [-dz, a[1] - rect.minZ],
    [dz, rect.maxZ - a[1]],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  return [
    [a[0] + dx * t0, a[1] + dz * t0],
    [a[0] + dx * t1, a[1] + dz * t1],
  ];
}

const same = (a: Point, b: Point) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** Bir çizgiyi dikdörtgene kırpar. Çizgi dikdörtgenden çıkıp yeniden girerse birden çok parça döner. */
export function clipPolyline(line: readonly Point[], rect: Rect): Point[][] {
  const pieces: Point[][] = [];
  let current: Point[] = [];
  for (let i = 1; i < line.length; i++) {
    const clipped = clipSegment(line[i - 1]!, line[i]!, rect);
    if (!clipped || same(clipped[0], clipped[1])) {
      if (current.length > 1) pieces.push(current);
      current = [];
      continue;
    }
    const [start, end] = clipped;
    if (current.length === 0 || !same(current[current.length - 1]!, start)) {
      if (current.length > 1) pieces.push(current);
      current = [start];
    }
    current.push(end);
  }
  if (current.length > 1) pieces.push(current);
  return pieces;
}

/** Bir çokgeni dikdörtgene kırpar (Sutherland–Hodgman). Tümüyle dışarıdaysa boş döner. */
export function clipPolygon(ring: readonly Point[], rect: Rect): Point[] {
  type Edge = { inside: (p: Point) => boolean; cross: (a: Point, b: Point) => Point };
  const atX = (x: number) => (a: Point, b: Point): Point => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atZ = (z: number) => (a: Point, b: Point): Point => [a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]), z];
  const edges: Edge[] = [
    { inside: (p) => p[0] >= rect.minX, cross: atX(rect.minX) },
    { inside: (p) => p[0] <= rect.maxX, cross: atX(rect.maxX) },
    { inside: (p) => p[1] >= rect.minZ, cross: atZ(rect.minZ) },
    { inside: (p) => p[1] <= rect.maxZ, cross: atZ(rect.maxZ) },
  ];
  let output: Point[] = [...ring];
  for (const edge of edges) {
    const input = output;
    output = [];
    for (let i = 0; i < input.length; i++) {
      const current = input[i]!;
      const previous = input[(i + input.length - 1) % input.length]!;
      const currentInside = edge.inside(current);
      const previousInside = edge.inside(previous);
      if (currentInside) {
        if (!previousInside) output.push(edge.cross(previous, current));
        output.push(current);
      } else if (previousInside) {
        output.push(edge.cross(previous, current));
      }
    }
    if (output.length === 0) break;
  }
  // Art arda yinelenen noktaları at.
  const cleaned = output.filter((point, i) => !same(point, output[(i + 1) % output.length]!));
  return cleaned.length >= 3 && Math.abs(signedArea(cleaned)) > 1e-6 ? cleaned : [];
}

/** Doğrusal sayılabilecek ara noktaları atar (Douglas–Peucker). Uçlar korunur. */
export function simplify(line: readonly Point[], tolerance: number): Point[] {
  if (line.length <= 2) return [...line];
  const keep = new Array<boolean>(line.length).fill(false);
  keep[0] = keep[line.length - 1] = true;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const a = line[first]!;
    const b = line[last]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz) || 1;
    let worst = -1;
    let worstDistance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const p = line[i]!;
      const distance = Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / length;
      if (distance > worstDistance) {
        worst = i;
        worstDistance = distance;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([first, worst], [worst, last]);
    }
  }
  return line.filter((_, i) => keep[i]);
}
