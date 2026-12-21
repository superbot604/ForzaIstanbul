/**
 * Rakip sürücüler: yarış rotasını izleyen, virajdan önce frenleyen, oyuncunun ve birbirlerinin
 * yanından geçmeye çalışan araçlar. Fizik motoru kullanmazlar: konumları rota üzerindeki mesafeden
 * hesaplanır, böylece karolar yüklenmemiş olsa da yoldan düşmezler. Three.js içe aktarmaz.
 */
import { OVERVIEW_UNIT } from '../map/eventFormat';

/** Rakip aracın sayıları. Oyuncunun aracından biraz yavaş tutulur; zorluk `skill` ile ayarlanır. */
export const RIVAL = {
  /** En yüksek hız (m/s). */
  topSpeed: 56,
  /** Hızlanma ve frenleme ivmeleri (m/s²). */
  acceleration: 5.2,
  braking: 9,
  /** Virajda izin verilen yanal ivme (m/s²). */
  cornering: 7.5,
  /** Şerit değiştirme hızı (m/s). */
  laneSpeed: 2.2,
  /** Yol ekseninden en büyük yanal uzaklık (m). */
  laneOffset: 1.9,
  /** Araçlar arasında bırakılan boşluk (m). */
  gap: 7,
} as const;

/** Öndeki araç bu mesafeden görülür (m) ve yanal olarak bu kadar yakınsa engel sayılır (m). */
const LOOK_AHEAD = 70;
const CLEAR_WIDTH = 2.1;
/** Açık rotada bitişten sonra düz devam edilen en büyük mesafe (m). */
const RUNOFF = 80;

export interface RacePath {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Her noktanın baştan uzaklığı (m). */
  s: Float32Array;
  /** Her noktada izin verilen en yüksek hız (m/s): viraj ve fren mesafesi hesaba katılmıştır. */
  limit: Float32Array;
  total: number;
  /** Tur yarışı: son nokta ilk noktadır. */
  closed: boolean;
}

/** Etkinlik dosyasındaki `x, y, z` üçlülerinden yarış yolunu ve hız sınırlarını kurar. */
export function createRacePath(coords: readonly number[], closed: boolean): RacePath {
  const count = Math.floor(coords.length / 3);
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const z = new Float32Array(count);
  const s = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    x[i] = coords[i * 3]! * OVERVIEW_UNIT;
    y[i] = coords[i * 3 + 1]! * OVERVIEW_UNIT;
    z[i] = coords[i * 3 + 2]! * OVERVIEW_UNIT;
    if (i > 0) s[i] = s[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, z[i]! - z[i - 1]!);
  }
  const total = count > 0 ? s[count - 1]! : 0;

  // Eğrilik: birkaç nokta arayla ölçülen yön değişimi. Tek noktadaki köşe gürültüsü hızı sıfırlamasın.
  const SPAN = 3;
  const limit = new Float32Array(count).fill(RIVAL.topSpeed);
  const at = (i: number) => (closed ? ((i % (count - 1)) + (count - 1)) % (count - 1) : Math.min(count - 1, Math.max(0, i)));
  for (let i = 0; i < count; i++) {
    const a = at(i - SPAN), b = at(i), c = at(i + SPAN);
    const inX = x[b]! - x[a]!, inZ = z[b]! - z[a]!;
    const outX = x[c]! - x[b]!, outZ = z[c]! - z[b]!;
    const inLength = Math.hypot(inX, inZ), outLength = Math.hypot(outX, outZ);
    if (inLength < 0.5 || outLength < 0.5) continue;
    const turn = Math.abs(Math.atan2(inX * outZ - inZ * outX, inX * outX + inZ * outZ));
    const curvature = turn / ((inLength + outLength) / 2);
    if (curvature > 1e-4) limit[i] = Math.min(RIVAL.topSpeed, Math.sqrt(RIVAL.cornering / curvature));
  }
  // Fren mesafesi: bir sonraki noktanın hızına inebilecek kadar erken yavaşlanır.
  const passes = closed ? 2 : 1;
  for (let pass = 0; pass < passes; pass++) {
    for (let i = count - 2; i >= 0; i--) {
      const next = closed && i === count - 2 ? limit[0]! : limit[i + 1]!;
      const reach = Math.sqrt(next * next + 2 * RIVAL.braking * (s[i + 1]! - s[i]!));
      if (reach < limit[i]!) limit[i] = reach;
    }
    if (closed && count > 1) limit[count - 1] = limit[0]!;
  }
  return { x, y, z, s, limit, total, closed };
}

export interface PathSample {
  x: number;
  y: number;
  z: number;
  /** Yön (rad, +Z'den +X'e doğru). */
  yaw: number;
  /** Yolun eğimi (rad, yokuş yukarı artı). */
  pitch: number;
  /** Bu noktadaki hız sınırı (m/s). */
  limit: number;
}

/** Rotada baştan `distance` metre ilerideki nokta. Tur yarışında mesafe turlar boyunca sarılır. */
export function samplePath(path: RacePath, distance: number): PathSample {
  const count = path.s.length;
  if (count < 2) return { x: path.x[0] ?? 0, y: path.y[0] ?? 0, z: path.z[0] ?? 0, yaw: 0, pitch: 0, limit: 0 };
  let d = distance;
  if (path.closed) d = ((d % path.total) + path.total) % path.total;
  const over = path.closed ? 0 : Math.max(0, d - path.total);
  d = Math.min(path.total, Math.max(0, d));
  // İkili arama: d'yi içeren parça.
  let low = 0;
  let high = count - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (path.s[mid]! <= d) low = mid;
    else high = mid;
  }
  const span = path.s[high]! - path.s[low]!;
  const t = span > 0 ? (d - path.s[low]!) / span : 0;
  const dx = path.x[high]! - path.x[low]!;
  const dy = path.y[high]! - path.y[low]!;
  const dz = path.z[high]! - path.z[low]!;
  const yaw = Math.atan2(dx, dz);
  return {
    // Açık rotanın sonundan sonra son yön boyunca düz devam edilir.
    x: path.x[low]! + dx * t + Math.sin(yaw) * over,
    y: path.y[low]! + dy * t,
    z: path.z[low]! + dz * t + Math.cos(yaw) * over,
    yaw,
    pitch: span > 0 ? Math.atan2(dy, span) : 0,
    limit: path.limit[low]! + (path.limit[high]! - path.limit[low]!) * t,
  };
}

/**
 * Bir noktanın rota üzerindeki mesafesi: `hint` çevresindeki en yakın yol noktası. Yalnızca yakın
 * çevreye bakılır; rota kendi üstünden geçse ya da tur atsa da araç başka bir kesime sıçramaz.
 * @param hint aracın bir önceki adımdaki mesafesi (turlar boyunca artan)
 */
export function nearestDistance(path: RacePath, x: number, z: number, hint: number): number {
  const BACK = 30;
  const AHEAD = 90;
  const count = path.s.length;
  if (count < 2) return 0;
  const step = path.total / (count - 1);
  let best = hint;
  let bestGap = Infinity;
  for (let d = hint - BACK; d <= hint + AHEAD; d += step) {
    if (!path.closed && (d < 0 || d > path.total)) continue;
    const here = samplePath(path, d);
    const gap = Math.hypot(here.x - x, here.z - z);
    if (gap < bestGap) {
      bestGap = gap;
      best = d;
    }
  }
  return Math.max(0, best);
}

/** Bir noktanın rota eksenine yanal uzaklığı (m; sağ artı), verilen mesafedeki eksene göre. */
export function lateralOffset(path: RacePath, distance: number, x: number, z: number): number {
  const here = samplePath(path, distance);
  // Sağ yön: ileri (sin, cos) vektörünün saat yönünde dikmesi; araç ekseninde sağ -X'tir.
  return -((x - here.x) * Math.cos(here.yaw) - (z - here.z) * Math.sin(here.yaw));
}

export interface RivalPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export interface Rival {
  /** Rota boyunca kat edilen mesafe (m); turlar boyunca artar. */
  distance: number;
  speed: number;
  /** Yol eksenine yanal uzaklık (m; sağ artı) ve yöneldiği şerit. */
  lane: number;
  laneTarget: number;
  /** Sürücünün hızı: hız sınırının çarpanı. */
  skill: number;
  /** Bitiş süresi (s); bitirmediyse `null`. */
  finishTime: number | null;
}

/** Rakipleri oyuncunun önünde, iki sıra halinde dizer. En hızlı sürücü en önde başlar. */
export function createRivals(count: number): Rival[] {
  const rivals: Rival[] = [];
  for (let i = 0; i < count; i++) {
    const lane = (i % 2 === 0 ? -1 : 1) * RIVAL.laneOffset;
    rivals.push({
      distance: RIVAL.gap * (i + 1),
      speed: 0,
      lane,
      laneTarget: lane,
      // 0,80'den başlayıp öndekilere doğru artar; en öndeki 0,94'ü geçmez.
      skill: Math.min(0.94, 0.8 + (0.14 * (i + 1)) / Math.max(1, count)),
      finishTime: null,
    });
  }
  return rivals;
}

export interface RivalContext {
  /** Yarışın toplam uzunluğu (m): rota uzunluğu × tur sayısı. */
  raceLength: number;
  /** Başlangıçtan beri geçen süre (s). */
  elapsed: number;
  /** Oyuncunun rota boyunca mesafesi, hızı (m/s) ve yanal konumu. */
  playerDistance: number;
  playerSpeed: number;
  playerLane: number;
}

/** Bir sabit adım: her rakip hız sınırına, önündeki araca ve bitişe göre ilerler. */
export function updateRivals(rivals: Rival[], path: RacePath, dt: number, context: RivalContext): void {
  for (const rival of rivals) {
    const finished = rival.finishTime !== null;
    let target = finished ? 0 : samplePath(path, rival.distance).limit * rival.skill;

    if (!finished) {
      // Öndeki engel: oyuncu ya da başka bir rakip. Aynı şeritteyse arkasında durabilecek hıza inilir
      // ve yanından geçmek için öbür şeride yönelinir.
      const consider = (distance: number, speed: number, lane: number) => {
        const ahead = distance - rival.distance;
        if (ahead <= 0 || ahead >= LOOK_AHEAD || Math.abs(lane - rival.lane) > CLEAR_WIDTH) return;
        const safe = Math.sqrt(speed * speed + 2 * RIVAL.braking * Math.max(0, ahead - RIVAL.gap));
        if (safe >= target) return;
        target = safe;
        // Engel tam öndeyse yolun boş yarısına, değilse engelin öbür yanına geçilir.
        const side = Math.abs(lane - rival.lane) < 0.3 ? lane : lane - rival.lane;
        rival.laneTarget = side >= 0 ? -RIVAL.laneOffset : RIVAL.laneOffset;
      };
      consider(context.playerDistance, Math.max(0, context.playerSpeed), context.playerLane);
      for (const other of rivals) if (other !== rival) consider(other.distance, other.speed, other.lane);
    }

    const rate = rival.speed < target ? RIVAL.acceleration : -(finished ? RIVAL.braking * 0.6 : RIVAL.braking);
    rival.speed = rate > 0 ? Math.min(target, rival.speed + rate * dt) : Math.max(target, rival.speed + rate * dt);
    rival.distance += rival.speed * dt;
    if (!path.closed) rival.distance = Math.min(rival.distance, context.raceLength + RUNOFF);
    const shift = Math.sign(rival.laneTarget - rival.lane) * Math.min(Math.abs(rival.laneTarget - rival.lane), RIVAL.laneSpeed * dt);
    rival.lane += shift;
    if (!finished && rival.distance >= context.raceLength) rival.finishTime = context.elapsed;
  }
}

/** Rakibin dünyadaki duruşu: rota üzerindeki nokta, şeridi kadar yana kaydırılmış. */
export function rivalPose(path: RacePath, rival: Rival): RivalPose {
  const here = samplePath(path, rival.distance);
  // Sağ yön (-X araç ekseni): ileri vektörünün dikmesi.
  const rightX = -Math.cos(here.yaw);
  const rightZ = Math.sin(here.yaw);
  return { x: here.x + rightX * rival.lane, y: here.y, z: here.z + rightZ * rival.lane, yaw: here.yaw, pitch: here.pitch };
}
