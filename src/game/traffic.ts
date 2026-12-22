/**
 * Şehir trafiği: yol ağında dolaşan sivil araçlar. Fizik motoru kullanmazlar; her araç şeridindeki bir
 * hedef noktayı izleyerek ilerler, böylece kavşaklarda yumuşak döner ve yoldan düşmez. Araçlar bir
 * havuzdan alınır: oyuncunun çevresinde, uzakta doğar ve uzaklaşınca havuza döner.
 * Three.js içe aktarmaz; sabit adımda ilerler ve Node'da test edilir.
 */
import type { RoadKind } from '../map/tileFormat';
import { TRAFFIC_UNIT, type TrafficFile } from '../map/trafficFormat';

/** Trafiğin sayıları. Araç sayısı kalite ayarından gelir (`QUALITY[...].traffic`). */
export const TRAFFIC = {
  /** Yol türüne göre seyir hızı (m/s). */
  cruise: { motorway: 21, primary: 14.5, secondary: 12.5, tertiary: 10.5, street: 8 } as Partial<Record<RoadKind, number>>,
  /** Hızlanma ve frenleme ivmeleri (m/s²). */
  acceleration: 2.2,
  braking: 5.5,
  /** Virajda izin verilen yanal ivme (m/s²). */
  cornering: 2.6,
  /** En küçük dönüş yarıçapı (m). */
  minRadius: 5.5,
  /** Duran araçların merkezleri arasında kalan boşluk (m). */
  gap: 7.5,
  /** Önündeki engele bakılan şeridin yarı genişliği (m). */
  corridor: 1.7,
  /** Araç, oyuncuya bu uzaklıklar arasında doğar (m); hızlı giden oyuncuda halka `spawnLead` saniye kadar uzar. */
  spawnNear: 130,
  spawnDepth: 170,
  spawnLead: 2.6,
  /** Doğma halkasının dışına bu kadar taşan araç havuza döner (m). */
  despawnMargin: 90,
  /** Yeni doğan aracın başka araçlara en az uzaklığı (m). */
  spawnClearance: 28,
  /** Saniyede en çok doğan araç. */
  spawnRate: 5,
  /** Dar sokakta karşıdan gelen araç bu uzaklıkta (m) görülünce kenara çekilinir ve bu hıza (m/s) inilir. */
  squeezeRange: 34,
  squeezeSpeed: 4.5,
  /** Kenara çekilen aracın merkezi yol kenarına bu kadar yaklaşır (m): tekerlekler bordüre değer. */
  squeezeEdge: 0.55,
  /** Şerit içinde yana kayma hızı (m/s). */
  shiftSpeed: 1.6,
  /** Yolu kesişen araçlara bu kadar saniye ileriye bakılır; bu kadar yaklaşacaklarsa (m) biri yol verir. */
  yieldHorizon: 2.4,
  yieldDistance: 3.4,
  /** Başka bir araç yüzünden bu kadar bekleyen sürücü (s) yolu açmak için kısa süre (s) araçları yok sayar. */
  patience: 5,
  pushThrough: 3,
  /** Gövde türü ve boya sayısı; görünüm `trafficCars.ts` içindedir. */
  styles: 4,
  paints: 10,
} as const;

/** Ağın bir bağı: örneklenmiş orta çizgi ve iki ucundaki düğümler. */
export interface TrafficLane {
  a: number;
  b: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Her noktanın `a` ucundan uzaklığı (m). */
  s: Float32Array;
  /** Her noktada virajın izin verdiği hız (m/s). */
  curve: Float32Array;
  total: number;
  width: number;
  cruise: number;
  oneWay: boolean;
}

/** Bir düğümden çıkış: bağ ve yönü (1: `a`dan `b`ye). */
interface Exit {
  link: number;
  dir: 1 | -1;
  /** Düğümden çıkış yönü (rad). */
  yaw: number;
}

export interface TrafficNetwork {
  links: TrafficLane[];
  exits: Exit[][];
  /** Doğma noktaları: bağ ve bağ üzerindeki mesafe, 64 m'lik ızgara hücrelerine dağıtılmış. */
  spawnCells: Map<string, number[]>;
  spawnLink: Int32Array;
  spawnAt: Float32Array;
  spawnX: Float32Array;
  spawnZ: Float32Array;
}

/** Yükseklik farkı bundan büyük olan araçlar (m) ayrı katlardadır: köprü ve altındaki yol. */
const LEVEL_GAP = 3.5;
const SPAWN_CELL = 64;
const SPAWN_STEP = 26;
const cellKey = (x: number, z: number) => `${Math.floor(x / SPAWN_CELL)},${Math.floor(z / SPAWN_CELL)}`;

/** Dosyadaki ağı oyunun kullandığı dizilere açar. */
export function createTrafficNetwork(file: TrafficFile): TrafficNetwork {
  const links: TrafficLane[] = [];
  const exits: Exit[][] = Array.from({ length: file.nodes }, () => []);
  for (const link of file.links) {
    const count = Math.floor(link.p.length / 3);
    if (count < 2) continue;
    const x = new Float32Array(count), y = new Float32Array(count), z = new Float32Array(count);
    const s = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      x[i] = link.p[i * 3]! * TRAFFIC_UNIT;
      y[i] = link.p[i * 3 + 1]! * TRAFFIC_UNIT;
      z[i] = link.p[i * 3 + 2]! * TRAFFIC_UNIT;
      if (i > 0) s[i] = s[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, z[i]! - z[i - 1]!);
    }
    const total = s[count - 1]!;
    if (total < 0.5) continue;
    const cruise = TRAFFIC.cruise[link.k] ?? 8;
    // Viraj hızı: her köşedeki dönüş, iki komşu parçanın ortalama uzunluğuna yayılmış eğrilik sayılır.
    const curve = new Float32Array(count).fill(cruise);
    for (let i = 1; i < count - 1; i++) {
      const inX = x[i]! - x[i - 1]!, inZ = z[i]! - z[i - 1]!;
      const outX = x[i + 1]! - x[i]!, outZ = z[i + 1]! - z[i]!;
      const inLength = Math.hypot(inX, inZ), outLength = Math.hypot(outX, outZ);
      if (inLength < 0.3 || outLength < 0.3) continue;
      const turn = Math.abs(Math.atan2(inX * outZ - inZ * outX, inX * outX + inZ * outZ));
      const curvature = turn / Math.max(3, (inLength + outLength) / 2);
      if (curvature > 1e-4) curve[i] = Math.min(cruise, Math.sqrt(TRAFFIC.cornering / curvature));
    }
    const index = links.length;
    links.push({ a: link.a, b: link.b, x, y, z, s, curve, total, width: link.w, cruise, oneWay: link.o === 1 });
    exits[link.a]!.push({ link: index, dir: 1, yaw: Math.atan2(x[1]! - x[0]!, z[1]! - z[0]!) });
    if (link.o !== 1) exits[link.b]!.push({ link: index, dir: -1, yaw: Math.atan2(x[count - 2]! - x[count - 1]!, z[count - 2]! - z[count - 1]!) });
  }

  const spawnCells = new Map<string, number[]>();
  const spawnLink: number[] = [], spawnAt: number[] = [], spawnX: number[] = [], spawnZ: number[] = [];
  const point = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, curve: 0 };
  links.forEach((link, index) => {
    for (let d = Math.min(SPAWN_STEP / 2, link.total / 2); d < link.total; d += SPAWN_STEP) {
      sampleLane(link, 1, d, point);
      const id = spawnLink.length;
      spawnLink.push(index);
      spawnAt.push(d);
      spawnX.push(point.x);
      spawnZ.push(point.z);
      const key = cellKey(point.x, point.z);
      const cell = spawnCells.get(key);
      if (cell) cell.push(id);
      else spawnCells.set(key, [id]);
    }
  });
  return {
    links, exits, spawnCells,
    spawnLink: Int32Array.from(spawnLink), spawnAt: Float32Array.from(spawnAt),
    spawnX: Float32Array.from(spawnX), spawnZ: Float32Array.from(spawnZ),
  };
}

export interface LanePoint {
  x: number;
  y: number;
  z: number;
  /** Gidiş yönü (rad, +Z'den +X'e doğru) ve yolun eğimi (rad, yokuş yukarı artı). */
  yaw: number;
  pitch: number;
  /** Virajın izin verdiği hız (m/s). */
  curve: number;
}

/**
 * Bağ üzerinde, gidiş yönünde baştan `distance` metre ilerideki nokta. Bağın ucundan öteye geçen mesafe
 * son yön boyunca düz uzatılır.
 */
export function sampleLane(link: TrafficLane, dir: 1 | -1, distance: number, out: LanePoint): LanePoint {
  const count = link.s.length;
  const along = dir === 1 ? distance : link.total - distance;
  const d = Math.min(link.total, Math.max(0, along));
  let low = 0;
  let high = count - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (link.s[mid]! <= d) low = mid;
    else high = mid;
  }
  const span = link.s[high]! - link.s[low]!;
  const t = span > 0 ? (d - link.s[low]!) / span : 0;
  const dx = link.x[high]! - link.x[low]!;
  const dy = link.y[high]! - link.y[low]!;
  const dz = link.z[high]! - link.z[low]!;
  const yaw = Math.atan2(dx * dir, dz * dir);
  const over = (along - d) * dir;
  out.x = link.x[low]! + dx * t + Math.sin(yaw) * over;
  out.y = link.y[low]! + dy * t;
  out.z = link.z[low]! + dz * t + Math.cos(yaw) * over;
  out.yaw = yaw;
  out.pitch = span > 0 ? Math.atan2(dy * dir, span) : 0;
  out.curve = link.curve[low]! + (link.curve[high]! - link.curve[low]!) * t;
  return out;
}

export interface TrafficCar {
  active: boolean;
  /** Araç her doğduğunda artar: çizim, yeni doğan aracı eski yerinden kaydırmaz. */
  life: number;
  link: number;
  dir: 1 | -1;
  /** Sıradaki bağ ve yönü; çıkmazda -1. */
  next: number;
  nextDir: 1 | -1;
  /** Bağ üzerinde gidiş yönündeki mesafe (m). */
  distance: number;
  /** Yol eksenine yanal uzaklık (m; sağ artı), bu bağda ve sıradaki bağda. */
  lane: number;
  nextLane: number;
  /** Karşıdan gelene yol vermek için şeride eklenen yanal kayma (m). */
  shift: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  speed: number;
  /** Sürücünün seyir hızı çarpanı. */
  pace: number;
  /** Gövde türü ve boya sırası. */
  style: number;
  paint: number;
  /** Fren lambası yanıyor mu. */
  braking: boolean;
  /** Başka bir araç yüzünden beklenen süre ve araçların yok sayıldığı kalan süre (s). */
  waited: number;
  pushing: number;
  /** Oyuncunun (ya da oyuncuyu bekleyen bir aracın) arkasında bekliyor: sabır süresi işlemez, kuyruk oluşur. */
  held: boolean;
  /**
   * Araç fizik motoruna bırakıldı (oyuncu çarptı): trafik onu sürmez, yalnızca engel sayar. Konumu
   * dışarıdan yazılır.
   */
  free: boolean;
}

/** Oyuncunun aracı: konum (m) ve hız (m/s). */
export interface TrafficFocus {
  x: number;
  /** Yükseklik (m): köprünün üstündeki araç, altındaki yolda engel sayılmaz. */
  y: number;
  z: number;
  vx: number;
  vz: number;
}

/** Tohumlu rastgele sayı (mulberry32): aynı tohum aynı trafiği verir. */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const wrap = (angle: number) => angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2));

export class Traffic {
  readonly cars: TrafficCar[];
  /** İstenen araç sayısı; havuzun boyunu aşamaz. */
  target: number;
  private readonly random: () => number;
  private spawnBudget = 0;
  private readonly here: LanePoint = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, curve: 0 };
  private readonly ahead: LanePoint = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, curve: 0 };

  constructor(readonly network: TrafficNetwork, capacity: number, seed = 1) {
    this.random = createRandom(seed);
    this.target = capacity;
    this.cars = Array.from({ length: capacity }, () => ({
      active: false, life: 0, link: 0, dir: 1 as const, next: -1, nextDir: 1 as const, distance: 0, lane: 0, nextLane: 0, shift: 0,
      x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, pace: 1, style: 0, paint: 0,
      braking: false, waited: 0, pushing: 0, held: false, free: false,
    }));
  }

  /** Yoldaki araç sayısı. */
  get count(): number {
    let count = 0;
    for (const car of this.cars) if (car.active) count++;
    return count;
  }

  /** Bütün araçları havuza döndürür (etkinlik başlarken). */
  clear(): void {
    for (const car of this.cars) {
      car.active = false;
      car.free = false;
    }
    this.spawnBudget = 0;
  }

  /** Bir sabit adım. */
  update(dt: number, focus: TrafficFocus): void {
    const focusSpeed = Math.hypot(focus.vx, focus.vz);
    const near = TRAFFIC.spawnNear + focusSpeed * TRAFFIC.spawnLead;
    const far = near + TRAFFIC.spawnDepth;
    const limit = far + TRAFFIC.despawnMargin;

    let active = 0;
    for (const car of this.cars) {
      if (!car.active) continue;
      if (Math.hypot(car.x - focus.x, car.z - focus.z) > limit) {
        car.active = false;
        car.free = false;
        continue;
      }
      active++;
    }

    this.spawnBudget = Math.min(2, this.spawnBudget + TRAFFIC.spawnRate * dt);
    const wanted = Math.min(this.target, this.cars.length);
    // İstenen sayı düştüyse (kalite ayarı) en uzaktaki araçlar havuza döner.
    while (active > wanted) {
      let farthest: TrafficCar | null = null;
      let reach = -1;
      for (const car of this.cars) {
        const distance = car.active && !car.free ? Math.hypot(car.x - focus.x, car.z - focus.z) : -1;
        if (distance > reach) {
          reach = distance;
          farthest = car;
        }
      }
      if (!farthest) break;
      farthest.active = false;
      active--;
    }
    while (active < wanted && this.spawnBudget >= 1) {
      this.spawnBudget -= 1;
      if (this.spawn(focus, focusSpeed, near, far)) active++;
    }

    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i]!;
      if (car.active && !car.free) this.drive(car, i, dt, focus);
    }
  }

  /** Aracı verilen bağa, verilen mesafeye koyar. Testler ve doğma bunu kullanır. */
  place(car: TrafficCar, link: number, dir: 1 | -1, distance: number): void {
    const lane = this.network.links[link]!;
    car.active = true;
    car.free = false;
    car.life++;
    car.link = link;
    car.dir = dir;
    car.distance = distance;
    car.lane = this.laneFor(lane, this.random() < 0.5 ? -1 : 1);
    car.shift = 0;
    this.chooseNext(car);
    const here = sampleLane(lane, dir, distance, this.here);
    car.x = here.x - Math.cos(here.yaw) * car.lane;
    car.z = here.z + Math.sin(here.yaw) * car.lane;
    car.y = here.y;
    car.yaw = here.yaw;
    car.pitch = here.pitch;
    car.pace = 0.86 + this.random() * 0.26;
    car.speed = Math.min(lane.cruise * car.pace, here.curve) * 0.8;
    car.style = Math.floor(this.random() * TRAFFIC.styles);
    car.paint = Math.floor(this.random() * TRAFFIC.paints);
    car.braking = false;
    car.waited = 0;
    car.pushing = 0;
    car.held = false;
  }

  private spawn(focus: TrafficFocus, focusSpeed: number, near: number, far: number): boolean {
    const { network } = this;
    const slot = this.cars.find((car) => !car.active);
    if (!slot) return false;
    // Hızlı giden oyuncunun önüne doğru yoğunlaşır: trafik karşısına çıksın, arkasında birikmesin.
    const heading = Math.atan2(focus.vx, focus.vz);
    const spread = focusSpeed > 6 ? 0.55 : 1;
    for (let attempt = 0; attempt < 6; attempt++) {
      const angle = heading + (this.random() - 0.5) * Math.PI * 2 * spread;
      const radius = near + this.random() * (far - near);
      const cell = network.spawnCells.get(cellKey(focus.x + Math.sin(angle) * radius, focus.z + Math.cos(angle) * radius));
      if (!cell) continue;
      const id = cell[Math.floor(this.random() * cell.length)]!;
      const x = network.spawnX[id]!, z = network.spawnZ[id]!;
      const distance = Math.hypot(x - focus.x, z - focus.z);
      if (distance < near || distance > far) continue;
      if (this.cars.some((car) => car.active && Math.hypot(car.x - x, car.z - z) < TRAFFIC.spawnClearance)) continue;
      const link = network.spawnLink[id]!;
      const dir = network.links[link]!.oneWay || this.random() < 0.5 ? 1 : -1;
      this.place(slot, link, dir, dir === 1 ? network.spawnAt[id]! : network.links[link]!.total - network.spawnAt[id]!);
      return true;
    }
    return false;
  }

  /** Aracın bu yoldaki şeridi: çift yönlü yolda sağ yarı, geniş tek yönlü yolda iki şeritten biri. */
  private laneFor(lane: TrafficLane, side: number): number {
    // Araç iki şeritli yolda hep aynı yanda kalır: şerit değiştirirken yanındakinin önüne kırmaz.
    if (lane.oneWay) return lane.width >= 7.5 ? (side < 0 ? -1 : 1) * lane.width * 0.24 : 0;
    return Math.max(0, Math.min(Math.max(lane.width / 4, 1.25), lane.width / 2 - 1.05));
  }

  /** Bağın ucundaki kavşaktan çıkışı seçer: düz gitmek ve ana yol yeğlenir, geri dönülmez. */
  private chooseNext(car: TrafficCar): void {
    const { network } = this;
    const lane = network.links[car.link]!;
    const node = car.dir === 1 ? lane.b : lane.a;
    const arrive = sampleLane(lane, car.dir, lane.total, this.here).yaw;
    let total = 0;
    const options: { exit: Exit; weight: number }[] = [];
    for (const exit of network.exits[node]!) {
      if (exit.link === car.link) continue;
      const turn = Math.abs(wrap(exit.yaw - arrive));
      if (turn > 2.5) continue;
      const weight = (0.25 + Math.cos(turn / 2) ** 4) * network.links[exit.link]!.cruise;
      options.push({ exit, weight });
      total += weight;
    }
    car.next = -1;
    car.nextDir = 1;
    car.nextLane = 0;
    if (options.length === 0) return;
    let pick = this.random() * total;
    for (const option of options) {
      pick -= option.weight;
      if (pick <= 0 || option === options[options.length - 1]) {
        car.next = option.exit.link;
        car.nextDir = option.exit.dir;
        car.nextLane = this.laneFor(network.links[car.next]!, car.lane !== 0 ? car.lane : car.life % 2 === 0 ? -1 : 1);
        return;
      }
    }
  }

  /** Aracın şeridinde, bulunduğu yerden `offset` metre ilerideki nokta; gerekirse sıradaki bağa geçer. */
  private lookAhead(car: TrafficCar, offset: number, out: LanePoint): LanePoint {
    const lane = this.network.links[car.link]!;
    const d = car.distance + offset;
    let side = car.lane + car.shift;
    if (d <= lane.total || car.next < 0) {
      sampleLane(lane, car.dir, d, out);
    } else {
      const next = this.network.links[car.next]!;
      sampleLane(next, car.nextDir, d - lane.total, out);
      side = Math.min(car.nextLane + car.shift, Math.max(car.nextLane, next.width / 2 - TRAFFIC.squeezeEdge));
    }
    out.x -= Math.cos(out.yaw) * side;
    out.z += Math.sin(out.yaw) * side;
    return out;
  }

  private drive(car: TrafficCar, index: number, dt: number, focus: TrafficFocus): void {
    const { network } = this;
    let lane = network.links[car.link]!;
    const forwardX = Math.sin(car.yaw), forwardZ = Math.cos(car.yaw);

    // Hedef hız: seyir hızı, ilerideki virajlar ve kavşaktaki dönüş için fren mesafesi kadar önceden düşer.
    let target = lane.cruise * car.pace;
    for (let offset = 0; offset <= 40; offset += 8) {
      const point = this.lookAhead(car, offset, this.ahead);
      target = Math.min(target, Math.sqrt(point.curve * point.curve + 2 * TRAFFIC.braking * 0.6 * offset));
    }
    const toEnd = lane.total - car.distance;
    if (car.next >= 0) {
      const arrive = sampleLane(lane, car.dir, lane.total, this.ahead).yaw;
      const leave = sampleLane(network.links[car.next]!, car.nextDir, 0, this.ahead).yaw;
      const turn = Math.abs(wrap(leave - arrive));
      if (turn > 0.3) {
        const radius = Math.max(TRAFFIC.minRadius, 7 / Math.tan(turn / 2));
        const corner = Math.sqrt(TRAFFIC.cornering * radius);
        target = Math.min(target, Math.sqrt(corner * corner + 2 * TRAFFIC.braking * 0.6 * Math.max(0, toEnd - 6)));
      }
    }

    // Öndeki engel: şeridin içindeki oyuncu ya da başka bir araç. Arkasında durabilecek hıza inilir.
    let blockedByCar = false;
    let held = false;
    let squeeze = false;
    const range = 12 + car.speed * 2.4;
    const consider = (x: number, y: number, z: number, vx: number, vz: number, isCar: boolean, holds: boolean) => {
      if (Math.abs(y - car.y) > LEVEL_GAP) return;
      const relX = x - car.x, relZ = z - car.z;
      const ahead = relX * forwardX + relZ * forwardZ;
      if (ahead < 0.5 || ahead > range) return;
      // Sağ yön: ileri vektörünün dikmesi (-cos, sin).
      const side = -relX * forwardZ + relZ * forwardX;
      if (Math.abs(side) > TRAFFIC.corridor) return;
      const room = ahead - TRAFFIC.gap;
      const other = Math.max(0, vx * forwardX + vz * forwardZ);
      const safe = room > 0 ? Math.sqrt(other * other + 2 * TRAFFIC.braking * 0.7 * room) : Math.max(0, other + room);
      if (safe < target) {
        target = safe;
        blockedByCar = isCar && safe < 1;
        held = holds && safe < 1;
      }
    };
    consider(focus.x, focus.y, focus.z, focus.vx, focus.vz, false, true);
    const velocityX = forwardX * car.speed, velocityZ = forwardZ * car.speed;
    for (let i = 0; i < this.cars.length; i++) {
      const other = this.cars[i]!;
      if (other === car || !other.active) continue;
      // Sabrı taşan sürücü öbür araçları yok sayar; fizik motoruna bırakılmış (kazalı) araç hep engeldir.
      if (car.pushing > 0 && !other.free) continue;
      const otherX = Math.sin(other.yaw) * other.speed, otherZ = Math.cos(other.yaw) * other.speed;
      if (Math.abs(other.y - car.y) > LEVEL_GAP) continue;
      consider(other.x, other.y, other.z, otherX, otherZ, !other.free, other.held || other.free);
      const cross = Math.abs(wrap(other.yaw - car.yaw));
      // Karşıdan gelen araç: yol iki araca darsa kenara çekilip yavaşlanır.
      if (cross > 2.4 && !lane.oneWay && !other.free) {
        const relX = other.x - car.x, relZ = other.z - car.z;
        const ahead = relX * forwardX + relZ * forwardZ;
        if (ahead > -4 && ahead < TRAFFIC.squeezeRange && Math.abs(-relX * forwardZ + relZ * forwardX) < 4.5) squeeze = true;
      }
      // Yolu kesişen araç (kavşak, dönüş): iki araç birkaç saniye içinde aynı yere varacaksa havuzda
      // sırası büyük olan yol verir. Sıra sabit olduğu için iki araç birbirini beklemez.
      if (other.free || index < i) continue;
      if (cross < 0.4 || cross > 2.6) continue;
      const relX = other.x - car.x, relZ = other.z - car.z;
      if (Math.abs(relX) > 45 || Math.abs(relZ) > 45) continue;
      const dvx = otherX - velocityX, dvz = otherZ - velocityZ;
      const closing = dvx * dvx + dvz * dvz;
      if (closing < 0.05) continue;
      const when = -(relX * dvx + relZ * dvz) / closing;
      if (when <= 0 || when > TRAFFIC.yieldHorizon) continue;
      if (Math.hypot(relX + dvx * when, relZ + dvz * when) > TRAFFIC.yieldDistance) continue;
      // Kesişme noktasına öbür araçtan önce varılacaksa durmak yolu kapatır; o zaman devam edilir.
      if (target > 0) {
        target = 0;
        blockedByCar = true;
        held = false;
      }
    }
    if (car.pushing > 0) car.pushing -= dt;
    car.held = held;
    if (blockedByCar && !held && car.speed < 0.5) {
      car.waited += dt;
      if (car.waited > TRAFFIC.patience) {
        car.waited = 0;
        car.pushing = TRAFFIC.pushThrough;
      }
    } else {
      car.waited = 0;
    }

    // Kenara çekilme: şerit yolun kenarına kadar kayar; yol zaten iki araca yetiyorsa kayma sıfırdır.
    const room = Math.max(0, lane.width / 2 - TRAFFIC.squeezeEdge - car.lane);
    const wide = lane.width / 2 - car.lane >= 1.5 && car.lane >= 1.3;
    const shiftTarget = squeeze && !wide ? room : 0;
    if (squeeze && !wide) target = Math.min(target, TRAFFIC.squeezeSpeed);
    car.shift += Math.sign(shiftTarget - car.shift) * Math.min(Math.abs(shiftTarget - car.shift), TRAFFIC.shiftSpeed * dt);

    car.braking = target < car.speed - 0.25 || (target < 0.3 && car.speed < 0.3);
    car.speed = car.speed < target
      ? Math.min(target, car.speed + TRAFFIC.acceleration * dt)
      : Math.max(target, car.speed - TRAFFIC.braking * dt);

    // Direksiyon: şeritte biraz ilerideki noktaya yönelinir (saf izleme); dönüş yarıçapı sınırlıdır.
    const look = 4.5 + car.speed * 0.45;
    const aim = this.lookAhead(car, look, this.ahead);
    const aimX = aim.x - car.x, aimZ = aim.z - car.z;
    const reach = Math.hypot(aimX, aimZ);
    if (reach > 0.5) {
      const error = wrap(Math.atan2(aimX, aimZ) - car.yaw);
      const curvature = Math.max(-1 / TRAFFIC.minRadius, Math.min(1 / TRAFFIC.minRadius, (2 * Math.sin(error)) / reach));
      car.yaw = wrap(car.yaw + curvature * car.speed * dt);
    }
    car.x += Math.sin(car.yaw) * car.speed * dt;
    car.z += Math.cos(car.yaw) * car.speed * dt;
    // Bağ üzerindeki mesafe aracın gerçek yerine bağlı kalır: hedef nokta hep `look` kadar ileride durur.
    car.distance += Math.max(0, car.speed * dt + (look - reach) * Math.min(1, 3 * dt));

    while (car.distance >= lane.total) {
      if (car.next < 0) {
        // Yolun sonu (bölge kenarı ya da çıkmaz): araç havuza döner.
        car.active = false;
        return;
      }
      car.distance -= lane.total;
      car.link = car.next;
      car.dir = car.nextDir;
      car.lane = car.nextLane;
      lane = network.links[car.link]!;
      this.chooseNext(car);
    }
    const here = sampleLane(lane, car.dir, car.distance, this.here);
    car.y = here.y;
    car.pitch = here.pitch;
  }
}
