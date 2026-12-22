"""Motor döngülerini ham kayıtlardan üretir: python3 tools/audio/build_engine.py

Kaynak: Freesound, Chippy569, "The Dyno Sessions" paketi (CC0). Ham dosyalar `data/audio/engine/` altına
`fetch_sounds.py` ile iner ve depoya girmez. Çıktı `public/assets/audio/engine/` altındaki FLAC döngüleri
ve `src/audio/engineLoops.ts` içindeki devir tablosudur.

Her döngü sabit devirde, tam sayıda ateşleme içerir ve ateşleme evresi sıfırdan başlar. Böylece oyunda
bütün döngüler aynı anda başlatılıp devre göre hızlandırıldığında evreleri birbirine kilitli kalır ve
aralarındaki geçişte ses incelmez. Ara devirler hızlanma ve yavaşlama kayıtlarından alınır: kayıt, ateşleme
harmoniğinin evresi doğrusal ilerleyecek biçimde yeniden örneklenir (devir sabitlenir).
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

# Süpürmeden alınan ara devirler: (ad, yük, devir/dk, motor bölmesi ateşleme sayısı, egzoz ateşleme sayısı)
DERIVED = [
    ('on-3', True, 3500, 64, 32),
    ('on-4', True, 4500, 64, 32),
    ('on-5', True, 5400, 64, 32),
    ('off-3', False, 3500, 64, 64),
    ('off-4', False, 4800, 64, 64),
]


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


def aligned_start(phase, index):
    """`index` dolayında, evrenin 2π'nin tam katı olduğu değeri döndürür."""
    return np.ceil(phase[index] / (2 * np.pi)) * 2 * np.pi


def tracked(name, rough, cutoff):
    x = load(RAW / f'{name}.mp3')
    phase, freq, lock = firing_phase(x, rough(len(x)), cutoff=cutoff, rounds=4)
    return x, np.maximum.accumulate(phase), freq, lock


def finish(exhaust, bay):
    mix = EXHAUST * exhaust / rms(exhaust) + BAY * bay / rms(bay)
    mix -= mix.mean()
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
        rows.append((name, load_on, actual * 30, firings, finish(e, b), lock))

    sweeps = {}
    for key, (name, anchors) in SWEEPS.items():
        points = np.array(anchors, dtype=np.float64)
        sweeps[key] = tracked(name, lambda n: np.interp(np.arange(n) / SR, points[:, 0], points[:, 1]), 9)

    for name, load_on, rpm, bay_firings, exhaust_firings in DERIVED:
        hz = rpm / 30
        parts = {}
        for mic, firings in (('bay', bay_firings), ('exhaust', exhaust_firings)):
            x, phase, freq, lock = sweeps[('accel-' if load_on else 'decel-') + mic]
            # İzin güvenilir olduğu bölümde hedef frekansa en yakın an.
            lo, hi = int(0.1 * SR), len(x) - int(0.1 * SR)
            if not load_on:
                hi = int((4.0 if mic == 'bay' else 7.4) * SR)
            elif mic == 'bay':
                lo = int(1.0 * SR)
            center = lo + int(np.argmin(np.abs(freq[lo:hi] - hz)))
            start = aligned_start(phase, center) - np.pi * 2 * (firings // 2)
            (loop,), actual = cut([x], phase, start, hz, firings)
            parts[mic] = (np.tile(loop, bay_firings // firings), actual, lock)
        length = min(len(parts['bay'][0]), len(parts['exhaust'][0]))
        mix = finish(parts['exhaust'][0][:length], parts['bay'][0][:length])
        rows.append((name, load_on, bay_firings * SR / length * 30, bay_firings, mix, min(parts['bay'][2], parts['exhaust'][2])))

    rows.sort(key=lambda row: (not row[1], row[2]))
    table = []
    for name, load_on, rpm, firings, mix, lock in rows:
        peak = float(np.abs(mix).max())
        if peak > 0.98:
            raise SystemExit(f'{name}: tepe {peak:.2f}, LEVEL düşürülmeli.')
        save_flac(OUT / f'{name}.flac', mix)
        seam = abs(mix[0] - mix[-1])
        spectrum = np.abs(np.fft.rfft(mix))
        centroid = float((spectrum * np.fft.rfftfreq(len(mix), 1 / SR)).sum() / spectrum.sum())
        print(f'{name:6s} {"yük" if load_on else "boş"} {rpm:7.1f} d/dk {len(mix) / SR:5.2f} sn tepe {peak:.2f} '
              f'ek {seam:.3f} ağırlık merkezi {centroid:5.0f} Hz kilit {lock:.2f}')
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
