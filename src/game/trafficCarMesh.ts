/**
 * Trafik araçlarının yedek görünümü: dosyadaki modeller (`trafficModels.ts`) yüklenene kadar ya da
 * yüklenemezse görünen, kodla modellenmiş sade ve özgün dört gövde (binek, küçük binek, minibüs, kamyonet). Hiçbir gerçek araca ya da markaya dayanmaz; üstlerinde logo ya da yazı
 * yoktur. Her gövde tek bir geometridir ve örneklenmiş ağ olarak çizilir: bütün trafik, gövde türü
 * başına bir çizim çağrısıdır. Boya ve fren lambası örnek başına `tint` özniteliğinden gelir.
 */
import * as THREE from 'three/webgpu';
import { attribute, mix, vec3 } from 'three/tsl';
import { nightLevel } from '../world/cityMaterials';

/** Yüzey türü: renk, boyalı mı (rengi araçtan gelir), pürüz ve lamba payları. */
interface Surface {
  color: readonly [number, number, number];
  paint?: boolean;
  rough: number;
  head?: boolean;
  tail?: boolean;
}

const PAINT: Surface = { color: [1, 1, 1], paint: true, rough: 0.34 };
const GLASS: Surface = { color: [0.035, 0.05, 0.065], rough: 0.06 };
const TRIM: Surface = { color: [0.035, 0.036, 0.04], rough: 0.7 };
const TIRE: Surface = { color: [0.018, 0.018, 0.02], rough: 0.92 };
const HUB: Surface = { color: [0.5, 0.52, 0.55], rough: 0.36 };
const HEAD: Surface = { color: [0.95, 0.95, 0.92], rough: 0.2, head: true };
const TAIL: Surface = { color: [0.42, 0.02, 0.02], rough: 0.3, tail: true };
const PLATE: Surface = { color: [0.8, 0.8, 0.76], rough: 0.6 };

/** Trafik boyaları: sokakta en sık görülen sade renkler ve sarı taksi. */
export const TRAFFIC_PAINTS = [0xe9eaec, 0xe9eaec, 0xb4b8bd, 0x6d7278, 0x17181b, 0x1d3155, 0x8f1a1c, 0xe3b40c, 0xc9c1ae, 0x3f5d73] as const;

/** Yan kesit noktası: boyuna konum, yükseklik ve o noktadaki yarı genişlik (m). */
type ProfilePoint = readonly [z: number, y: number, halfWidth: number];

export interface TrafficStyle {
  /** Çarpışma kutusunun yarı ölçüleri: genişlik, uzunluk ve aracın yüksekliği (m). */
  halfWidth: number;
  halfLength: number;
  height: number;
  geometry: THREE.BufferGeometry;
}

class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];
  readonly surfaces: number[] = [];

  private vertex(p: THREE.Vector3, n: THREE.Vector3, surface: Surface): void {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.colors.push(...surface.color);
    this.surfaces.push(surface.paint ? 1 : 0, surface.rough, surface.head ? 1 : 0, surface.tail ? 1 : 0);
  }

  /** Üçgen: sarımı, verilen dış yöne bakacak biçimde düzeltilir. Köşe normalleri ayrı verilebilir. */
  triangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, out: THREE.Vector3, surface: Surface, normals?: [THREE.Vector3, THREE.Vector3, THREE.Vector3]): void {
    const face = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (face.lengthSq() < 1e-12) return;
    const flip = face.dot(out) < 0;
    const flat = face.normalize().multiplyScalar(flip ? -1 : 1);
    const [na, nb, nc] = normals ?? [flat, flat, flat];
    if (flip) {
      this.vertex(a, na, surface); this.vertex(c, nc, surface); this.vertex(b, nb, surface);
    } else {
      this.vertex(a, na, surface); this.vertex(b, nb, surface); this.vertex(c, nc, surface);
    }
  }

  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, out: THREE.Vector3, surface: Surface, normals?: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3]): void {
    this.triangle(a, b, c, out, surface, normals && [normals[0], normals[1], normals[2]]);
    this.triangle(a, c, d, out, surface, normals && [normals[0], normals[2], normals[3]]);
  }

  /** Eksenlere hizalı kutu. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, surface: Surface): void {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    this.quad(v(x1, y0, z0), v(x1, y1, z0), v(x1, y1, z1), v(x1, y0, z1), v(1, 0, 0), surface);
    this.quad(v(x0, y0, z0), v(x0, y1, z0), v(x0, y1, z1), v(x0, y0, z1), v(-1, 0, 0), surface);
    this.quad(v(x0, y1, z0), v(x1, y1, z0), v(x1, y1, z1), v(x0, y1, z1), v(0, 1, 0), surface);
    this.quad(v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1), v(0, -1, 0), surface);
    this.quad(v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1), v(0, 0, 1), surface);
    this.quad(v(x0, y0, z0), v(x1, y0, z0), v(x1, y1, z0), v(x0, y1, z0), v(0, 0, -1), surface);
  }

  /**
   * Yan kesiti aracın eni boyunca uzatır: kesitin her kenarı bir yüzey şeridi olur, iki yan kapatılır.
   * Komşu şeritler arasındaki açı küçükse normaller yumuşatılır (kaput, tavan); büyükse kenar keskin kalır.
   * @param band her kenarın yüzeyi; `null` kenar çizilmez
   * @param side iki yanın yüzeyi; `null` yanlar çizilmez
   */
  prism(points: readonly ProfilePoint[], band: (index: number) => Surface | null, side: Surface | null): void {
    const count = points.length;
    let centerZ = 0, centerY = 0;
    for (const [z, y] of points) {
      centerZ += z / count;
      centerY += y / count;
    }
    // Her kenarın dışa bakan normali (kesit düzleminde).
    const edge = points.map(([z, y], i) => {
      const [nz, ny] = points[(i + 1) % count]!;
      const normal = new THREE.Vector3(0, nz - z, -(ny - y)).normalize();
      const mid = new THREE.Vector3(0, (y + ny) / 2 - centerY, (z + nz) / 2 - centerZ);
      return normal.dot(mid) < 0 ? normal.negate() : normal;
    });
    const SMOOTH = Math.cos((38 * Math.PI) / 180);
    const blend = (own: THREE.Vector3, other: THREE.Vector3) => (own.dot(other) > SMOOTH ? own.clone().add(other).normalize() : own);
    for (let i = 0; i < count; i++) {
      const surface = band(i);
      if (!surface) continue;
      const [z0, y0, w0] = points[i]!;
      const [z1, y1, w1] = points[(i + 1) % count]!;
      const start = blend(edge[i]!, edge[(i + count - 1) % count]!);
      const end = blend(edge[i]!, edge[(i + 1) % count]!);
      this.quad(
        new THREE.Vector3(w0, y0, z0), new THREE.Vector3(-w0, y0, z0), new THREE.Vector3(-w1, y1, z1), new THREE.Vector3(w1, y1, z1),
        edge[i]!, surface, [start, start, end, end],
      );
    }
    if (!side) return;
    for (const sign of [1, -1]) {
      let centerW = 0;
      for (const point of points) centerW += point[2] / count;
      const center = new THREE.Vector3(sign * centerW, centerY, centerZ);
      for (let i = 0; i < count; i++) {
        const [z0, y0, w0] = points[i]!;
        const [z1, y1, w1] = points[(i + 1) % count]!;
        this.triangle(center, new THREE.Vector3(sign * w0, y0, z0), new THREE.Vector3(sign * w1, y1, z1), new THREE.Vector3(sign, 0, 0), side);
      }
    }
  }

  /** Yan cam: kabin kesitinin içe küçültülmüş hali, yan yüzeyin hemen dışında. */
  sideGlass(points: readonly ProfilePoint[], shrinkZ: number, shrinkY: number): void {
    const count = points.length;
    let centerZ = 0, centerY = 0, centerW = 0;
    for (const [z, y, w] of points) {
      centerZ += z / count;
      centerY += y / count;
      centerW += w / count;
    }
    for (const sign of [1, -1]) {
      const at = ([z, y, w]: ProfilePoint) =>
        new THREE.Vector3(sign * (w + 0.008), centerY + (y - centerY) * shrinkY, centerZ + (z - centerZ) * shrinkZ);
      const center = new THREE.Vector3(sign * (centerW + 0.008), centerY, centerZ);
      for (let i = 0; i < count; i++) {
        this.triangle(center, at(points[i]!), at(points[(i + 1) % count]!), new THREE.Vector3(sign, 0, 0), GLASS);
      }
    }
  }

  /** Tekerlek: lastik, jant kapağı ve gövdenin yanındaki koyu davlumbaz halkası. */
  wheel(side: number, halfWidth: number, z: number, radius: number): void {
    const SEGMENTS = 14;
    const width = 0.21;
    const outer = side * (halfWidth + 0.012);
    const inner = side * (halfWidth + 0.012 - width);
    const out = new THREE.Vector3(side, 0, 0);
    const ring = (r: number, x: number, k: number) => {
      const angle = (k / SEGMENTS) * Math.PI * 2;
      return new THREE.Vector3(x, radius + Math.cos(angle) * r, z + Math.sin(angle) * r);
    };
    const hubCenter = new THREE.Vector3(outer + side * 0.004, radius, z);
    const archCenter = new THREE.Vector3(side * (halfWidth + 0.004), radius, z);
    for (let k = 0; k < SEGMENTS; k++) {
      const a = ring(radius, outer, k), b = ring(radius, outer, k + 1);
      const radialA = new THREE.Vector3(0, a.y - radius, a.z - z).normalize();
      const radialB = new THREE.Vector3(0, b.y - radius, b.z - z).normalize();
      // Sırt: lastiğin yere basan yüzü.
      this.quad(a, b, ring(radius, inner, k + 1), ring(radius, inner, k), radialA.clone().add(radialB), TIRE, [radialA, radialB, radialB, radialA]);
      // Yanak ve jant kapağı.
      this.triangle(new THREE.Vector3(outer, radius, z), a, b, out, TIRE);
      this.triangle(hubCenter, ring(radius * 0.62, hubCenter.x, k), ring(radius * 0.62, hubCenter.x, k + 1), out, HUB);
      // Davlumbaz: yalnızca üst yarı, gövdenin üstünde koyu bir yay.
      if (k < SEGMENTS / 4 || k >= (SEGMENTS * 3) / 4) {
        this.triangle(archCenter, ring(radius + 0.075, archCenter.x, k), ring(radius + 0.075, archCenter.x, k + 1), out, TRIM);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('surface', new THREE.Float32BufferAttribute(this.surfaces, 4));
    geometry.computeBoundingSphere();
    return geometry;
  }
}

interface Shape {
  halfWidth: number;
  /** Alt gövdenin ve kabinin yan kesiti. Kabinin kenarları sırayla: ön cam, tavan, arka cam, taban. */
  body: ProfilePoint[];
  cabin: ProfilePoint[];
  /** Kabinin arka yüzü cam mı (kamyonette ve minibüste dik arka yüz boyalıdır). */
  rearGlass: boolean;
  /** Yan camın kabin kesitine oranı (boyuna, düşey). */
  glass: [number, number];
  wheelRadius: number;
  axles: [number, number];
  /** Açık kasa: kasanın önü ve arkası (boyuna konum). */
  bed?: [number, number];
}

function shape(spec: Shape): TrafficStyle {
  const builder = new Builder();
  const { halfWidth: hw } = spec;
  const front = Math.max(...spec.body.map((p) => p[0]));
  const rear = Math.min(...spec.body.map((p) => p[0]));
  const roof = Math.max(...spec.cabin.map((p) => p[1]));
  const belt = Math.min(...spec.cabin.map((p) => p[1]));

  builder.prism(spec.body, () => PAINT, PAINT);
  builder.prism(spec.cabin, (i) => (i === 0 ? GLASS : i === 1 ? PAINT : i === 2 ? (spec.rearGlass ? GLASS : PAINT) : null), PAINT);
  builder.sideGlass(spec.cabin, spec.glass[0], spec.glass[1]);
  if (spec.bed) {
    // Kasa: üstten bakınca koyu taban ve çevresinde boyalı kenar.
    const [bedFront, bedRear] = spec.bed;
    builder.box(0, belt + 0.004, (bedFront + bedRear) / 2, hw * 2 - 0.2, 0.008, bedFront - bedRear - 0.14, TRIM);
  }

  for (const z of spec.axles) for (const side of [1, -1]) builder.wheel(side, hw, z, spec.wheelRadius);

  // Ön: farlar, ızgara, tampon ve plaka. Arka: stop lambaları, tampon ve plaka.
  const lampY = belt * 0.72;
  for (const side of [1, -1]) {
    builder.box(side * hw * 0.66, lampY, front - 0.03, hw * 0.4, 0.13, 0.08, HEAD);
    builder.box(side * hw * 0.7, lampY + 0.02, rear + 0.03, hw * 0.34, 0.14, 0.08, TAIL);
    builder.box(side * (hw + 0.06), belt + 0.08, spec.cabin[0]![0] - 0.12, 0.14, 0.09, 0.07, TRIM);
  }
  builder.box(0, lampY - 0.02, front - 0.03, hw * 0.78, 0.1, 0.07, TRIM);
  builder.box(0, 0.36, front - 0.02, hw * 1.76, 0.13, 0.1, TRIM);
  builder.box(0, 0.36, rear + 0.02, hw * 1.76, 0.13, 0.1, TRIM);
  builder.box(0, 0.37, front + 0.035, 0.46, 0.1, 0.012, PLATE);
  builder.box(0, lampY - 0.16, rear - 0.035, 0.46, 0.1, 0.012, PLATE);

  return { halfWidth: hw, halfLength: (front - rear) / 2, height: roof, geometry: builder.build() };
}

/** Dört gövde türü. Sıra `TrafficCar.style` ile aynıdır. */
export function createTrafficStyles(): TrafficStyle[] {
  return [
    // Binek: üç hacimli, dört kapılı.
    shape({
      halfWidth: 0.88,
      body: [
        [2.24, 0.3, 0.76], [2.27, 0.52, 0.8], [2.17, 0.7, 0.85], [1.05, 0.87, 0.88], [-1.5, 0.9, 0.88], [-2.18, 0.86, 0.85],
        [-2.26, 0.55, 0.8], [-2.22, 0.3, 0.76], [-1.85, 0.2, 0.84], [1.85, 0.2, 0.84],
      ],
      cabin: [[1.05, 0.86, 0.84], [0.32, 1.4, 0.69], [-0.85, 1.42, 0.69], [-1.52, 0.89, 0.84]],
      rearGlass: true, glass: [0.84, 0.74],
      wheelRadius: 0.31, axles: [1.4, -1.36],
    }),
    // Kısa binek: iki hacimli, arkası dik.
    shape({
      halfWidth: 0.86,
      body: [
        [1.98, 0.3, 0.75], [2.01, 0.54, 0.79], [1.9, 0.72, 0.83], [0.95, 0.88, 0.86], [-1.85, 0.92, 0.86],
        [-1.97, 0.6, 0.8], [-1.93, 0.3, 0.76], [-1.6, 0.2, 0.82], [1.6, 0.2, 0.82],
      ],
      cabin: [[0.95, 0.87, 0.82], [0.28, 1.44, 0.69], [-1.3, 1.46, 0.69], [-1.84, 0.91, 0.82]],
      rearGlass: true, glass: [0.86, 0.72],
      wheelRadius: 0.3, axles: [1.24, -1.22],
    }),
    // Minibüs: tek hacimli, yüksek tavanlı.
    shape({
      halfWidth: 0.99,
      body: [
        [2.8, 0.34, 0.86], [2.84, 0.7, 0.9], [2.74, 1.0, 0.95], [2.25, 1.12, 0.98], [-2.76, 1.14, 0.98],
        [-2.82, 0.7, 0.94], [-2.78, 0.34, 0.9], [-2.3, 0.24, 0.95], [2.3, 0.24, 0.95],
      ],
      cabin: [[2.25, 1.11, 0.95], [1.72, 2.1, 0.86], [-2.66, 2.14, 0.86], [-2.76, 1.13, 0.95]],
      rearGlass: false, glass: [0.92, 0.5],
      wheelRadius: 0.35, axles: [1.9, -1.75],
    }),
    // Kamyonet: kısa kabin ve açık kasa.
    shape({
      halfWidth: 0.92,
      body: [
        [2.56, 0.34, 0.8], [2.6, 0.62, 0.84], [2.5, 0.86, 0.89], [1.3, 1.0, 0.92], [-2.52, 1.0, 0.92],
        [-2.58, 0.6, 0.88], [-2.54, 0.34, 0.84], [-2.1, 0.26, 0.88], [2.1, 0.26, 0.88],
      ],
      cabin: [[1.3, 0.99, 0.88], [0.72, 1.64, 0.74], [-0.2, 1.66, 0.74], [-0.42, 0.99, 0.88]],
      rearGlass: true, glass: [0.8, 0.7],
      wheelRadius: 0.36, axles: [1.72, -1.6], bed: [-0.5, -2.5],
    }),
  ];
}

/**
 * Bütün trafik araçlarının paylaştığı malzeme. Renk köşe renginden, boyalı yüzeylerde örneğin
 * `tint` özniteliğinden gelir (`rgb` boya, `a` fren). Farlar gece yanar; stop lambası frende parlar.
 */
export function createTrafficMaterial(): THREE.Material {
  const material = new THREE.MeshStandardNodeMaterial();
  const surface = attribute('surface', 'vec4');
  const tint = attribute('tint', 'vec4');
  material.colorNode = mix(attribute('color', 'vec3'), tint.xyz, surface.x);
  material.roughnessNode = surface.y;
  material.metalnessNode = surface.x.mul(0.3);
  const head = vec3(1, 0.9, 0.74).mul(surface.z).mul(nightLevel.mul(5).add(0.25));
  const tail = vec3(1, 0.05, 0.03).mul(surface.w).mul(nightLevel.mul(0.9).add(0.12).add(tint.w.mul(2.6)));
  material.emissiveNode = head.add(tail);
  return material;
}
