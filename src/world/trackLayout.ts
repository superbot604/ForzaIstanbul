/**
 * Test pistinin verisi. Çizim ve fizik aynı listeden kurulur; burada üç boyut kitaplığı kullanılmaz.
 * Birimler metredir. Araç başlangıçta +Z yönüne bakar.
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Yerinden oynamayan kutu (rampa, duvar). `rotation` X, Y, Z sırasıyla Euler açılarıdır (rad). */
export interface StaticBox {
  half: Vec3;
  position: Vec3;
  rotation: Vec3;
  color: number;
}

/** Yola gömülü, ekseni X boyunca yatan silindir: üstü tümsek olur. */
export interface Bump {
  radius: number;
  halfWidth: number;
  position: Vec3;
}

/** Çarpınca savrulan nesne. */
export interface Prop {
  shape: 'cone' | 'crate';
  /** Koni için yarı yükseklik ve taban yarıçapı; sandık için yarı kenar. */
  halfHeight: number;
  radius: number;
  mass: number;
  position: Vec3;
  color: number;
}

export const GROUND_HALF_SIZE = 600;
export const CIRCUIT_WIDTH = 12;

/** Kapalı parkurun orta çizgisi (x, z). Yalnızca görseldir; zemin her yerde düzdür. */
export const CIRCUIT_POINTS: readonly (readonly [number, number])[] = [
  [0, -40], [0, 10], [0, 70], [0, 120], [-40, 190], [-130, 200], [-190, 150], [-170, 80],
  [-110, 60], [-90, 0], [-150, -50], [-170, -120], [-100, -170], [-30, -130],
];

export const SPAWN = {
  position: { x: 0, y: 1, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
} as const;

/** Kaykay pisti benzeri daire: sabit yarıçapta dönüş ve kayma denemeleri için (görsel). */
export const SKIDPAD = { x: 150, z: -90, radius: 35 } as const;

const RAMP_ANGLE = (10 * Math.PI) / 180;
const RAMP_HALF = { x: 4, y: 0.2, z: 6 };

/** Alt kenarı zemine oturan, +Z yönünde yükselen rampa. */
function ramp(x: number, z: number, angle = RAMP_ANGLE, half: Vec3 = RAMP_HALF): StaticBox {
  return {
    half,
    position: { x, y: half.z * Math.sin(angle) - half.y * Math.cos(angle), z },
    rotation: { x: -angle, y: 0, z: 0 },
    color: 0xd9822b,
  };
}

export const STATIC_BOXES: readonly StaticBox[] = [
  ramp(40, 60),
  // Alçak, uzun rampa: yüksek hızda yumuşak sıçrama.
  ramp(40, -140, (5 * Math.PI) / 180, { x: 5, y: 0.2, z: 10 }),
  // Çarpışma denemesi için duvar.
  { half: { x: 0.5, y: 0.6, z: 30 }, position: { x: 190, y: 0.6, z: 60 }, rotation: { x: 0, y: 0, z: 0 }, color: 0x8a8f98 },
];

export const BUMPS: readonly Bump[] = Array.from({ length: 6 }, (_, i) => ({
  radius: 2,
  halfWidth: 4,
  position: { x: 75, y: -1.84, z: 30 + i * 9 },
}));

const cones: Prop[] = Array.from({ length: 9 }, (_, i) => ({
  shape: 'cone',
  halfHeight: 0.35,
  radius: 0.2,
  mass: 2.5,
  position: { x: 110, y: 0.35, z: i * 18 },
  color: 0xff6a13,
}));

const crates: Prop[] = [];
for (let row = 0; row < 3; row++) {
  for (let column = 0; column < 4 - row; column++) {
    crates.push({
      shape: 'crate',
      halfHeight: 0.4,
      radius: 0.4,
      mass: 12,
      position: { x: 40 + (column - (3 - row) / 2) * 0.85, y: 0.4 + row * 0.8, z: 120 },
      color: 0xc9a66b,
    });
  }
}

export const PROPS: readonly Prop[] = [...cones, ...crates];
