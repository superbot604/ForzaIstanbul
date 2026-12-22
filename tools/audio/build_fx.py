"""Lastik, yol, rüzgâr ve çarpma seslerini ham kayıtlardan üretir: python3 tools/audio/build_fx.py

Ham dosyalar `fetch_sounds.py` ile `data/audio/fx/` altına iner. Çıktı `public/assets/audio/fx/` altındadır.
Sürekli sesler (rüzgâr, yol, lastik) ek yeri duyulmayan döngülere, çarpmalar kısa tek vuruşlara dönüştürülür.
"""
from pathlib import Path

import numpy as np

from dsp import load, rms, save_flac

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / 'data' / 'audio' / 'fx'
OUT = ROOT / 'public' / 'assets' / 'audio' / 'fx'

# Döngüler: (çıktı, kaynak, başlangıç sn, uzunluk sn, örnekleme hızı, alçak geçiren Hz ya da None, etkin değer)
LOOPS = [
    ('wind', 'wind', 20.0, 6.0, 24000, None, 0.2),
    ('road', 'road', 30.0, 5.0, 16000, 420, 0.2),
    ('squeal-1', 'squeal', 4.0, 2.6, 32000, None, 0.16),
    ('squeal-2', 'squeal', 10.9, 2.6, 32000, None, 0.16),
]

# Çarpmalar: (çıktı, kaynak, aramanın başladığı sn, vuruştan sonraki uzunluk sn)
HITS = [
    ('hit-soft-1', 'metal-hit', 0.0, 0.8),
    ('hit-soft-2', 'hood', 0.0, 1.1),
    ('hit-mid-1', 'collision', 0.0, 0.3),
    ('hit-mid-2', 'fender', 0.0, 0.55),
    ('hit-hard-1', 'clank', 0.0, 0.52),
    ('hit-hard-2', 'crunch', 0.42, 1.1),
]
HIT_RATE = 44100


def lowpass(x, cutoff, sr):
    spectrum = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1 / sr)
    return np.fft.irfft(spectrum / (1 + (freqs / cutoff) ** 4), len(x))


def make_loop(x, sr, start, seconds, fade=0.35):
    """Sonu başına eşit güçle karıştırılmış döngü: gürültü türü seslerde ek yeri duyulmaz."""
    begin, length, overlap = int(start * sr), int(seconds * sr), int(fade * sr)
    piece = x[begin:begin + length + overlap]
    angle = np.linspace(0, np.pi / 2, overlap, endpoint=False)
    loop = piece[:length].copy()
    loop[:overlap] = piece[:overlap] * np.sin(angle) + piece[length:] * np.cos(angle)
    return loop


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, source, start, seconds, sr, cutoff, level in LOOPS:
        x = load(RAW / f'{source}.mp3', sr)
        if cutoff:
            x = lowpass(x, cutoff, sr)
        loop = make_loop(x, sr, start, seconds)
        loop -= loop.mean()
        loop *= level / rms(loop)
        loop /= max(1.0, np.abs(loop).max() / 0.98)
        save_flac(OUT / f'{name}.flac', loop, sr)
        print(f'{name:10s} {len(loop) / sr:4.1f} sn tepe {np.abs(loop).max():.2f}')

    for name, source, search, seconds in HITS:
        x = load(RAW / f'{source}.mp3', HIT_RATE)
        begin = int(search * HIT_RATE)
        window = x[begin:begin + int(1.5 * HIT_RATE)]
        # Vuruşun başı: düzeyin tepe değerin onda birini ilk aştığı an, 4 ms öncesinden.
        onset = begin + int(np.argmax(np.abs(window) > 0.1 * np.abs(window).max())) - int(0.004 * HIT_RATE)
        hit = x[max(0, onset):max(0, onset) + int(seconds * HIT_RATE)].copy()
        tail = int(0.08 * HIT_RATE)
        hit[-tail:] *= np.linspace(1, 0, tail) ** 2
        hit[:64] *= np.linspace(0, 1, 64)
        hit *= 0.9 / np.abs(hit).max()
        save_flac(OUT / f'{name}.flac', hit, HIT_RATE)
        print(f'{name:10s} {len(hit) / HIT_RATE:4.2f} sn etkin {rms(hit):.2f}')


if __name__ == '__main__':
    main()
