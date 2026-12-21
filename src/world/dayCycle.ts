/**
 * Günün saatinden güneşin yerini ve ışığın niteliğini hesaplar. Çizim kitaplığına bağlı değildir.
 * Dünya ekseni: +X doğu, +Z güney, +Y yukarı.
 */

/** İstanbul'un enlemi (derece). */
const LATITUDE = 41;
/** Güneşin eğikliği (derece): ilkbahar sonu, uzun gün. */
const DECLINATION = 15;
/** Oyunun açıldığı saat: öğleden sonra. */
export const START_HOUR = 15.5;
/** Tam bir günün gerçek süresi (dakika). */
export const DAY_MINUTES = 24;

export type Rgb = readonly [number, number, number];

export interface DayState {
  /** 0 ile 24 arasında saat. */
  hour: number;
  /** Güneşin yönü (birim vektör); ufkun altındayken `y` eksidir. */
  sun: { x: number; y: number; z: number };
  /** Gölge veren ışığın geldiği yön: gündüz güneş, gece ay. */
  light: { x: number; y: number; z: number };
  lightColor: Rgb;
  lightIntensity: number;
  /** Ufuk ve pus rengi (doğrusal). */
  haze: Rgb;
  /** Gökyüzünden gelen ortam ışığının çarpanı (gündüz 1). */
  ambient: number;
  /** Güneş alçaldıkça ve gece açılan dolgu ışığı (0–1): gölgeler zifiri kalmaz. */
  glow: number;
  /** 0 gündüz, 1 gece: pencere ışıkları ve farlar buna bağlıdır. */
  night: number;
}

const DEG = Math.PI / 180;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (low: number, high: number, value: number) => {
  const t = clamp01((value - low) / (high - low));
  return t * t * (3 - 2 * t);
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const SUN_NOON: Rgb = [1, 0.94, 0.85];
const SUN_HORIZON: Rgb = [1, 0.5, 0.24];
const MOON: Rgb = [0.55, 0.66, 0.9];
const HAZE_DAY: Rgb = [0.49, 0.6, 0.72];
const HAZE_DUSK: Rgb = [0.62, 0.36, 0.22];
const HAZE_NIGHT: Rgb = [0.012, 0.02, 0.042];
/** Ayın gökyüzündeki sabit yeri: güneydoğuda, yüksekte. */
const MOON_DIRECTION = { x: 0.45, y: 0.72, z: 0.53 };
const SUN_INTENSITY = 3.2;
const MOON_INTENSITY = 0.55;

export function wrapHour(hour: number): number {
  return ((hour % 24) + 24) % 24;
}

/** Güneşin verilen saatteki yönü. Öğlen güneydedir; sabah doğuda, akşam batıda. */
export function sunDirection(hour: number): { x: number; y: number; z: number } {
  const angle = ((wrapHour(hour) - 12) / 24) * Math.PI * 2;
  const sinLat = Math.sin(LATITUDE * DEG), cosLat = Math.cos(LATITUDE * DEG);
  const sinDec = Math.sin(DECLINATION * DEG), cosDec = Math.cos(DECLINATION * DEG);
  const east = -cosDec * Math.sin(angle);
  const north = cosLat * sinDec - sinLat * cosDec * Math.cos(angle);
  const up = sinLat * sinDec + cosLat * cosDec * Math.cos(angle);
  return { x: east, y: up, z: -north };
}

export function dayState(hour: number): DayState {
  const sun = sunDirection(hour);
  // Güneş ufka inerken ışığı söner ve kızarır; tam battıktan sonra ay ışığı yavaşça açılır.
  const sunPower = smooth(-0.02, 0.22, sun.y);
  const moonPower = 1 - smooth(-0.16, -0.04, sun.y);
  const night = 1 - smooth(-0.14, 0.08, sun.y);
  const useSun = sun.y > -0.04;
  // Ufka çok yakın güneş upuzun, titrek gölgeler verir; ışığın yönü bir alt sınırda tutulur.
  const light = useSun ? liftAboveHorizon(sun, 0.12) : MOON_DIRECTION;
  const dusk = smooth(-0.2, 0.02, sun.y) * (1 - smooth(0.02, 0.32, sun.y));
  const haze = mix(mix(HAZE_NIGHT, HAZE_DAY, smooth(-0.16, 0.14, sun.y)), HAZE_DUSK, dusk * 0.7);
  return {
    hour: wrapHour(hour),
    sun,
    light,
    lightColor: useSun ? mix(SUN_HORIZON, SUN_NOON, smooth(0, 0.4, sun.y)) : MOON,
    lightIntensity: useSun ? SUN_INTENSITY * sunPower : MOON_INTENSITY * moonPower,
    haze,
    ambient: 0.05 + 0.95 * smooth(-0.12, 0.2, sun.y),
    glow: 1 - smooth(0.08, 0.4, sun.y),
    night,
  };
}

function liftAboveHorizon(direction: { x: number; y: number; z: number }, minimum: number): { x: number; y: number; z: number } {
  const y = Math.max(direction.y, minimum);
  const flat = Math.hypot(direction.x, direction.z) || 1;
  const scale = Math.sqrt(Math.max(0, 1 - y * y)) / flat;
  return { x: direction.x * scale, y, z: direction.z * scale };
}

/** Saati `HH:DD` biçiminde yazar. */
export function formatHour(hour: number): string {
  const wrapped = wrapHour(hour);
  const minutes = Math.floor(wrapped * 60 + 1e-6);
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Sabit adımda ilerleyen gün saati. */
export class DayClock {
  hour: number;
  /** Saat kendiliğinden ilerliyor mu. */
  running = true;

  constructor(hour = START_HOUR) {
    this.hour = wrapHour(hour);
  }

  advance(dt: number): void {
    if (this.running) this.hour = wrapHour(this.hour + (dt * 24) / (DAY_MINUTES * 60));
  }

  skip(hours: number): void {
    this.hour = wrapHour(this.hour + hours);
  }
}

/** Adresteki `?time=` değerini saate çevirir: `18`, `18.5` ya da `18:30`. Geçersizse `null`. */
export function parseHour(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d{1,2})(?:[:.](\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const fraction = match[2] === undefined ? 0 : value.includes(':') ? Number(match[2]) / 60 : Number(`0.${match[2]}`);
  if (hours > 24 || fraction >= 1) return null;
  return wrapHour(hours + fraction);
}
