"""Ses derleme araçlarının ortak işlevleri: dosya okuma/yazma (ffmpeg) ve devir izleme (numpy)."""
import subprocess

import numpy as np

SR = 44100


def load(path, sr=SR):
    raw = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', str(path), '-f', 'f32le', '-ac', '1', '-ar', str(sr), '-'],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def save_flac(path, samples, sr=SR):
    data = np.clip(np.asarray(samples), -1, 1).astype(np.float32)
    subprocess.run(
        ['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ac', '1', '-ar', str(sr), '-i', '-',
         '-sample_fmt', 's16', '-compression_level', '8', str(path)],
        input=data.tobytes(), check=True,
    )


def rms(x):
    return float(np.sqrt(np.mean(np.square(x))))


def lowpass_complex(z, cutoff, sr=SR):
    """Karmaşık işareti tuğla duvar süzgeçle alçak geçirir."""
    spectrum = np.fft.fft(z)
    freqs = np.fft.fftfreq(len(z), 1 / sr)
    spectrum[np.abs(freqs) > cutoff] = 0
    return np.fft.ifft(spectrum)


def firing_phase(x, rough_hz, cutoff=9.0, rounds=3, sr=SR):
    """Ateşleme harmoniğinin anlık evresini (radyan, sürekli) ve kilit kalitesini döndürür.

    `rough_hz` örnek başına kaba frekans tahminidir; gerçek değere `cutoff` Hz kadar yakın olmalıdır.
    """
    freq = np.asarray(rough_hz, dtype=np.float64).copy()
    phase = None
    lock = 0.0
    for _ in range(rounds):
        base = 2 * np.pi * np.cumsum(freq) / sr
        mixed = lowpass_complex(x * np.exp(-1j * base), cutoff, sr)
        phase = base + np.unwrap(np.angle(mixed))
        # Evrenin türevi yeni frekans tahminidir; 50 ms'lik ortalama ile yumuşatılır.
        inst = np.gradient(phase) * sr / (2 * np.pi)
        width = int(0.05 * sr)
        freq = np.convolve(np.pad(inst, width, mode='edge'), np.ones(width) / width, mode='same')[width:-width]
        lock = float(np.mean(np.abs(mixed)) * 2 / (rms(x) * np.sqrt(2) + 1e-12))
    return phase, freq, lock


def resample_at(x, positions):
    """`x` işaretini kesirli örnek konumlarında okur (dört noktalı Hermite ara değerleme)."""
    i = np.floor(positions).astype(np.int64)
    t = positions - i
    i = np.clip(i, 1, len(x) - 3)
    a, b, c, d = x[i - 1], x[i], x[i + 1], x[i + 2]
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
