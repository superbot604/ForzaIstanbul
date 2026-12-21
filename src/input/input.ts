/** Sürücü girdisi. Her değer oyun mantığına hazır, sınırlanmış haldedir. */
export interface DriveInput {
  /** Gaz, 0..1. */
  throttle: number;
  /** Fren; araç durunca geri vitese geçer. 0..1. */
  brake: number;
  /** Direksiyon, -1 (sol) .. +1 (sağ). */
  steer: number;
  handbrake: boolean;
  /** Aracı düzeltip yola koy. */
  reset: boolean;
  /** Etkinliği başlat ya da onayla. */
  confirm: boolean;
  /** Etkinlikten çık. */
  cancel: boolean;
}

export const NEUTRAL_INPUT: Readonly<DriveInput> = Object.freeze({
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  reset: false,
  confirm: false,
  cancel: false,
});

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const clampUnit = (value: number) => Math.min(1, Math.max(-1, value));

/** Basılı tuş kodlarından (KeyboardEvent.code) girdi üretir. */
export function inputFromKeys(pressed: ReadonlySet<string>): DriveInput {
  const has = (...codes: string[]) => codes.some((code) => pressed.has(code));
  const left = has('KeyA', 'ArrowLeft') ? 1 : 0;
  const right = has('KeyD', 'ArrowRight') ? 1 : 0;
  return {
    throttle: has('KeyW', 'ArrowUp') ? 1 : 0,
    brake: has('KeyS', 'ArrowDown') ? 1 : 0,
    steer: right - left,
    handbrake: has('Space'),
    reset: has('KeyR'),
    confirm: has('Enter', 'NumpadEnter', 'KeyE'),
    cancel: has('Backspace', 'Escape'),
  };
}

/** Çubuğun ortadaki boşluğunu yok sayar ve kalan aralığı 0..1'e yayar. */
export function applyDeadzone(value: number, deadzone = 0.12): number {
  const size = Math.abs(value);
  if (!(size > deadzone)) return 0;
  return Math.sign(value) * Math.min(1, (size - deadzone) / (1 - deadzone));
}

export interface GamepadLike {
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

/** Standart düzenli oyun kolundan girdi üretir: sağ tetik gaz, sol tetik fren, sol çubuk direksiyon. */
export function inputFromGamepad(pad: GamepadLike): DriveInput {
  const button = (index: number) => pad.buttons[index];
  const dpad = (button(15)?.pressed ? 1 : 0) - (button(14)?.pressed ? 1 : 0);
  const stick = applyDeadzone(pad.axes[0] ?? 0);
  return {
    throttle: clamp01(button(7)?.value ?? 0),
    brake: clamp01(button(6)?.value ?? 0),
    // Küçük çubuk hareketlerinde ince ayar için hafif eğri.
    steer: clampUnit(dpad !== 0 ? dpad : Math.sign(stick) * Math.abs(stick) ** 1.5),
    handbrake: button(0)?.pressed ?? false,
    reset: button(3)?.pressed ?? false,
    confirm: button(2)?.pressed ?? false,
    cancel: button(1)?.pressed ?? false,
  };
}

/** İki kaynağı birleştirir: her eksende daha güçlü olan kazanır. */
export function mergeInputs(a: DriveInput, b: DriveInput): DriveInput {
  return {
    throttle: Math.max(a.throttle, b.throttle),
    brake: Math.max(a.brake, b.brake),
    steer: Math.abs(a.steer) >= Math.abs(b.steer) ? a.steer : b.steer,
    handbrake: a.handbrake || b.handbrake,
    reset: a.reset || b.reset,
    confirm: a.confirm || b.confirm,
    cancel: a.cancel || b.cancel,
  };
}

const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyE', 'Enter', 'NumpadEnter', 'Backspace', 'Escape', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
]);

/** Klavye ve oyun kolunu dinler; `read()` o anki birleşik girdiyi verir. */
export class InputSource {
  private readonly pressed = new Set<string>();
  private readonly abort = new AbortController();

  constructor(target: Window = window) {
    const options = { signal: this.abort.signal };
    target.addEventListener(
      'keydown',
      (event) => {
        if (!GAME_KEYS.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
        // Ok tuşları ve boşluk sayfayı kaydırmasın.
        event.preventDefault();
        this.pressed.add(event.code);
      },
      options,
    );
    target.addEventListener('keyup', (event) => this.pressed.delete(event.code), options);
    // Pencere odağı kaybedince tuş bırakma olayı gelmez; basılı kalmış sayılmasın.
    target.addEventListener('blur', () => this.pressed.clear(), options);
  }

  read(): DriveInput {
    let input = inputFromKeys(this.pressed);
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (pad?.connected && pad.mapping === 'standard') input = mergeInputs(input, inputFromGamepad(pad));
    }
    return input;
  }

  dispose(): void {
    this.abort.abort();
    this.pressed.clear();
  }
}
