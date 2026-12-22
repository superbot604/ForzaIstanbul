"""Motor döngülerini ham kayıtlardan üretir: python3 tools/audio/build_engine.py

Kaynak: Freesound, Chippy569, "The Dyno Sessions" paketi (CC0). Ham dosyalar `data/audio/engine/` altına
`fetch_sounds.py` ile iner ve depoya girmez. Çıktı `public/assets/audio/engine/` altındaki FLAC döngüleri
ve `src/audio/engineLoops.ts` içindeki devir tablosudur.

Her döngü sabit devirde, tam sayıda ateşleme içerir ve ateşleme evresi sıfırdan başlar. Böylece oyunda
bütün döngüler aynı anda başlatılıp devre göre hızlandırıldığında evreleri birbirine kilitli kalır ve
aralarındaki geçişte ses incelmez.

Ara devirler hızlanma ve yavaşlama kayıtlarından (süpürme) alınır. Süpürmede her devir yalnızca bir an
duyulur; o anın çevresindeki motor çevrimleri (dört ateşleme) tek tek hedef devre getirilir ve rastgele
uzunlukta koşular halinde art arda dizilir. Böylece döngü 1,5 saniye dolayında olur ve kısa bir parçanın
tekrarı gibi duyulmaz; çevrimler hedef devrin en çok yüzde 7 uzağından alındığı için tını da kaymaz.
"""
import json
import sys
from pathlib import Path

import numpy as np

from dsp import SR, firing_phase, load, resample_at, rms, save_flac

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / 'data' / 'audio' / 'engine'
OUT = ROOT / 'public' / 'assets' / 'audio' / 'engine'
TABLE = ROOT / 'src' / 'audio' / 'engineLoops.ts'

# Karışım: egzoz mikrofonu ve motor bölmesi mikrofonu (takip kamerası aracın arkasındadır).
EXHAUST, BAY = 0.62, 0.48
LEVEL = 0.16  # Her döngünün etkin değeri; düzey eğrisi oyunda uygulanır.
# Ton dengesi: tizlerin kısılmaya başladığı frekans (Hz), gövde vurgusunun merkezi (Hz) ve miktarı.
TREBLE_CORNER, BODY_HZ, BODY_BOOST = 2500, 450, 0.6

# Sabit devir kayıtları: (ad, yük, kayıt öneki, kaba ateşleme frekansı, ateşleme sayısı)
STEADY = [
    ('on-1', True, '19_500', 43.1, 64),
    ('on-2', True, '19_2500', 85.2, 128),
    ('on-6', True, '20_6500', 206.9, 256),
    ('off-1', False, '21_500', 34.6, 64),
    ('off-2', False, '21_2500', 80.9, 128),
    ('off-5', False, '21_6500', 209.9, 256),
]

# Süpürme kayıtlarının kaba devir izi: (saniye, ateşleme frekansı)
SWEEPS = {
    'accel-bay': ('Acceleration_Sweep_-_4062', [(0.9, 52), (1.0, 57), (1.2, 70), (1.4, 81), (1.6, 94), (2.0, 114),
                                                (2.2, 122), (2.4, 140), (2.5, 148), (2.8, 168), (3.0, 180), (3.2, 192),
                                                (3.4, 204), (3.6, 216), (3.8, 228), (4.0, 236), (4.3, 236)]),
    'accel-exhaust': ('17_ShortSweep_D6', [(0.0, 50), (0.1, 57), (0.3, 72), (0.5, 89), (0.6, 100), (0.7, 107),
                                           (0.8, 114), (0.9, 124), (1.0, 133), (1.1, 144), (1.2, 150), (1.3, 164),
                                           (1.4, 170), (1.5, 189), (1.6, 188), (1.7, 200), (1.8, 208), (1.9, 216),
                                           (2.0, 220), (2.2, 236)]),
    'decel-bay': ('18_MedSweep_4062', [(0, 226), (0.3, 212), (0.5, 204), (0.7, 190), (1.0, 176), (1.2, 164),
                                       (1.3, 159), (1.5, 147), (1.7, 138), (1.9, 129), (2.1, 120), (2.3, 112),
                                       (2.5, 101), (2.7, 92), (2.9, 83), (3.1, 78), (3.3, 68), (3.5, 62), (3.7, 56),
                                       (3.9, 51), (4.1, 46), (9.8, 46)]),
    'decel-exhaust': ('17_MedSweep_D6', [(0, 232), (0.5, 216), (1.0, 202), (1.5, 186), (2.0, 168), (2.5, 156),
                                         (3.0, 140), (3.5, 128), (3.8, 121), (4.0, 116), (4.5, 105), (5.0, 95),
                                         (5.5, 85), (6.0, 74), (6.5, 64), (7.0, 55), (7.5, 45), (10.3, 45)]),
}

# Süpürmeden alınan ara devirler: (yük, devir/dk)
DERIVED = [
    (True, 3200), (True, 3900), (True, 4600), (True, 5300),
    (False, 3200), (False, 4000), (False, 4800), (False, 5600),
]
# Ara devir döngüsünün yaklaşık süresi (sn) ve çevrimlerin hedef devirden en çok uzaklığı (oran).
DERIVED_SECONDS = 1.6
DERIVED_SPREAD = 0.07
# Süpürmelerde devir izinin güvenilir olduğu aralık (sn).
RELIABLE = {
    'accel-bay': (1.0, 4.2),
    'accel-exhaust': (0.1, 2.25),
    'decel-bay': (0.05, 4.0),
    'decel-exhaust': (0.05, 7.4),
}
CYCLE = 8 * np.pi  # Bir motor çevrimi: dört ateşleme.


def cut(tracks, phase, start_phase, hz, firings):
    """Evresi `start_phase` olan yerden başlayan, sabit `hz` frekanslı, `firings` ateşlemelik döngü keser."""
    length = round(firings * SR / hz)
    fade = round(2 * SR / hz)
    step = 2 * np.pi * firings / length
    wanted = start_phase + step * np.arange(length + fade)
    positions = np.interp(wanted, phase, np.arange(len(phase)))
    if wanted[-1] > phase[-3] or wanted[0] < phase[2]:
        raise SystemExit('Kayıt bu döngü için kısa.')
    ramp = np.linspace(0, 1, fade, endpoint=False)
    loops = []
    cycle = round(4 * SR / hz)
    for track in tracks:
        piece = resample_at(track, positions)
        # Döngü içindeki düzey kayması düzeltilir (süpürme kayıtlarında ses giderek yükselir ya da alçalır):
        # motor çevrimi başına düzeye doğru uydurulur ve işaret ona bölünür. Yoksa döngü her dönüşte dalgalanır.
        blocks = len(piece) // cycle
        levels = np.log([rms(piece[i * cycle:(i + 1) * cycle]) + 1e-9 for i in range(blocks)])
        slope, offset = np.polyfit((np.arange(blocks) + 0.5) * cycle, levels, 1)
        piece = piece / np.exp(slope * np.arange(len(piece)) + offset)
        loop = piece[:length].copy()
        # Döngü sonrasındaki parça başa karıştırılır: evre aynı olduğu için ek yeri duyulmaz.
        loop[:fade] = piece[:fade] * ramp + piece[length:length + fade] * (1 - ramp)
        loops.append(loop)
    return loops, firings * SR / length


def weave(x, phase, hz, firings, window, rng):
    """Süpürme kaydından sabit `hz` frekanslı, `firings` ateşlemelik döngü örer.

    Hedef devrin çevresindeki motor çevrimleri rastgele uzunlukta koşularla dizilir: koşu içinde kayıt
    olduğu gibi akar, koşu bitince başka bir çevrime atlanır. Atlama çevrim sınırında yapılır ve yarım
    ateşleme boyunca önceki koşunun devamıyla karıştırılır; evre aynı olduğu için duyulmaz.
    """
    # Düzey kayması giderilir: 50 ms'lik etkin değere bölünür.
    width = int(0.05 * SR)
    power = np.convolve(np.pad(x * x, width, mode='edge'), np.ones(width) / width, mode='same')[width:-width]
    x = x / np.sqrt(power + 1e-12)

    # Kayıttaki çevrimler: evrenin CYCLE'ın tam katı olduğu yerler arası.
    first = int(np.ceil(phase[int(window[0] * SR)] / CYCLE))
    last = int(np.floor(phase[min(len(phase) - 3, int(window[1] * SR))] / CYCLE)) - 1
    edges = np.interp(np.arange(first, last + 2) * CYCLE, phase, np.arange(len(phase)))
    cycle_hz = 4 * SR / np.diff(edges)
    usable = [first + i for i, value in enumerate(cycle_hz) if abs(value / hz - 1) <= DERIVED_SPREAD]
    if len(usable) < 5:
        raise SystemExit(f'{hz * 30:.0f} d/dk için yeterli çevrim yok ({len(usable)}).')
    lo, hi = usable[0], usable[-1]

    slots = firings // 4
    order = []
    while len(order) < slots:
        run = int(rng.integers(3, 8))
        start = int(rng.integers(lo, hi + 1))
        # Önceki koşunun doğal devamına atlamak atlama sayılmaz; başka bir yer seçilir.
        while order and start == order[-1] + 1:
            start = int(rng.integers(lo, hi + 1))
        for step in range(run):
            if start + step > hi or len(order) == slots:
                break
            order.append(start + step)
    order = np.array(order)

    length = round(firings * SR / hz)
    theta = np.arange(length) * (CYCLE * slots / length)
    slot = np.minimum((theta // CYCLE).astype(np.int64), slots - 1)
    inside = theta - slot * CYCLE
    index = np.arange(len(phase), dtype=np.float64)
    main = resample_at(x, np.interp(order[slot] * CYCLE + inside, phase, index))
    # Koşu başlarında önceki çevrimin devamı kısa süre karışır.
    previous = np.roll(order, 1)[slot] + 1
    carry = resample_at(x, np.interp(previous * CYCLE + inside, phase, index))
    jumped = (order != np.roll(order, 1) + 1)[slot]
    fade = np.clip(inside / np.pi, 0, 1)
    mixed = np.where(jumped, main * fade + carry * (1 - fade), main)
    return mixed, firings * SR / length, len(usable)


def aligned_start(phase, index):
    """`index` dolayında, evrenin 2π'nin tam katı olduğu değeri döndürür."""
    return np.ceil(phase[index] / (2 * np.pi)) * 2 * np.pi


def tracked(name, rough, cutoff):
    x = load(RAW / f'{name}.mp3')
    phase, freq, lock = firing_phase(x, rough(len(x)), cutoff=cutoff, rounds=4)
    return x, np.maximum.accumulate(phase), freq, lock


def finish(exhaust, bay):
    mix = EXHAUST * exhaust / rms(exhaust) + BAY * bay / rms(bay)
    # Ton dengesi: mikrofonlar motorun dibindedir ve tizleri (emiş, supap hışırtısı) aracın arkasından
    # duyulandan çok daha fazla alır. Tizler kısılır, gövde (ikinci-dördüncü harmonikler) biraz öne alınır.
    # Döngü dönemsel olduğu için süzgeç frekans alanında uygulanır; ek yeri bozulmaz.
    spectrum = np.fft.rfft(mix)
    freqs = np.fft.rfftfreq(len(mix), 1 / SR)
    safe = np.maximum(freqs, 1.0)
    tilt = 1 / np.sqrt(1 + (freqs / TREBLE_CORNER) ** 2)
    body = 1 + BODY_BOOST * np.exp(-np.log2(safe / BODY_HZ) ** 2 / (2 * 0.8 ** 2))
    rumble = 1 / np.sqrt(1 + (28 / safe) ** 4)
    mix = np.fft.irfft(spectrum * tilt * body * rumble, len(mix))
    return mix * LEVEL / rms(mix)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    rows = []

    for name, load_on, prefix, hz, firings in STEADY:
        exhaust, phase, _, lock = tracked(f'{prefix}_D6', lambda n: np.full(n, hz), 6)
        bay = load(RAW / f'{prefix}_4062.mp3')
        start = aligned_start(phase, int(0.08 * SR))
        mean_hz = (phase[-1] - phase[0]) / (2 * np.pi) * SR / len(phase)
        (e, b), actual = cut([exhaust, bay[:len(exhaust)]], phase, start, mean_hz, firings)
        rows.append((None, load_on, actual * 30, firings, finish(e, b), lock))

    sweeps = {}
    for key, (name, anchors) in SWEEPS.items():
        points = np.array(anchors, dtype=np.float64)
        sweeps[key] = tracked(name, lambda n: np.interp(np.arange(n) / SR, points[:, 0], points[:, 1]), 9)

    rng = np.random.default_rng(1907)
    for load_on, rpm in DERIVED:
        hz = rpm / 30
        firings = max(64, 64 * round(DERIVED_SECONDS * hz / 64))
        parts = {}
        for mic in ('bay', 'exhaust'):
            key = ('accel-' if load_on else 'decel-') + mic
            x, phase, _, lock = sweeps[key]
            parts[mic] = weave(x, phase, hz, firings, RELIABLE[key], rng)
        mix = finish(parts['exhaust'][0], parts['bay'][0])
        cycles = min(parts['bay'][2], parts['exhaust'][2])
        rows.append((None, load_on, parts['bay'][1] * 30, firings, mix, cycles))

    rows.sort(key=lambda row: (not row[1], row[2]))
    for old in OUT.glob('*.flac'):
        old.unlink()
    table = []
    counts = {True: 0, False: 0}
    for _, load_on, rpm, firings, mix, lock in rows:
        counts[load_on] += 1
        name = f'{"on" if load_on else "off"}-{counts[load_on]}'
        peak = float(np.abs(mix).max())
        if peak > 0.98:
            raise SystemExit(f'{name}: tepe {peak:.2f}, LEVEL düşürülmeli.')
        save_flac(OUT / f'{name}.flac', mix)
        seam = abs(mix[0] - mix[-1])
        spectrum = np.abs(np.fft.rfft(mix))
        centroid = float((spectrum * np.fft.rfftfreq(len(mix), 1 / SR)).sum() / spectrum.sum())
        print(f'{name:6s} {"yük" if load_on else "boş"} {rpm:7.1f} d/dk {len(mix) / SR:5.2f} sn tepe {peak:.2f} '
              f'ek {seam:.3f} ağırlık merkezi {centroid:5.0f} Hz kilit/çevrim {lock:.2f}')
        table.append({'file': f'{name}.flac', 'load': load_on, 'rpm': round(rpm, 1), 'firings': firings})

    lines = [
        '/**',
        ' * Motor döngülerinin tablosu. Bu dosya `tools/audio/build_engine.py` ile üretilir; elle düzenlenmez.',
        ' * `rpm` döngünün kaydedildiği devir, `firings` döngüdeki ateşleme sayısıdır.',
        ' */',
        'export interface EngineLoop {',
        '  file: string;',
        '  /** Gaz altında (true) ya da gazsız (false) kayıt. */',
        '  load: boolean;',
        '  rpm: number;',
        '  firings: number;',
        '}',
        '',
        'export const ENGINE_LOOPS: readonly EngineLoop[] = [',
    ]
    for row in table:
        lines.append(f"  {{ file: '{row['file']}', load: {json.dumps(row['load'])}, rpm: {row['rpm']}, firings: {row['firings']} }},")
    lines += ['];', '']
    TABLE.write_text('\n'.join(lines), encoding='utf8')


if __name__ == '__main__':
    sys.exit(main())
