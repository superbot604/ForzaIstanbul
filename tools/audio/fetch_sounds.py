"""Ham ses kayıtlarını indirir: python3 tools/audio/fetch_sounds.py

Bütün kayıtlar Freesound'dan, CC0 1.0 lisanslıdır; kaynakları `ASSETS.md` içinde yazılıdır. Freesound'un
herkese açık önizleme dosyaları (MP3) indirilir. Dosyalar `data/audio/` altına iner ve depoya girmez.
"""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / 'data' / 'audio'

# (klasör, dosya adı, Freesound kayıt numarası, yükleyen kullanıcının numarası)
SOURCES = [
    ('engine', '17_MedSweep_D6', 162504, 1277206),
    ('engine', '17_ShortSweep_D6', 162501, 1277206),
    ('engine', '18_MedSweep_4062', 162502, 1277206),
    ('engine', '19_2500_4062', 162510, 1277206),
    ('engine', '19_2500_D6', 162509, 1277206),
    ('engine', '19_500_4062', 162507, 1277206),
    ('engine', '19_500_D6', 162506, 1277206),
    ('engine', '20_6500_4062', 162513, 1277206),
    ('engine', '20_6500_D6', 162512, 1277206),
    ('engine', '21_2500_4062', 162519, 1277206),
    ('engine', '21_2500_D6', 162518, 1277206),
    ('engine', '21_500_4062', 162516, 1277206),
    ('engine', '21_500_D6', 162515, 1277206),
    ('engine', '21_6500_4062', 162522, 1277206),
    ('engine', '21_6500_D6', 162521, 1277206),
    ('engine', 'Acceleration_Sweep_-_4062', 162499, 1277206),
    ('fx', 'wind', 439242, 6456158),
    ('fx', 'road', 595081, 11248542),
    ('fx', 'squeal', 71739, 995351),
    ('fx', 'clank', 151624, 71257),
    ('fx', 'collision', 332056, 71257),
    ('fx', 'metal-hit', 321482, 5485024),
    ('fx', 'hood', 329516, 424694),
    ('fx', 'fender', 675470, 2524442),
    ('fx', 'crunch', 675469, 2524442),
]


def main():
    for folder, name, sound, user in SOURCES:
        target = RAW / folder / f'{name}.mp3'
        if target.exists():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        url = f'https://cdn.freesound.org/previews/{sound // 1000}/{sound}_{user}-hq.mp3'
        subprocess.run(['curl', '-sSfL', '--retry', '3', '-o', str(target), url], check=True)
        print(target.relative_to(ROOT))


if __name__ == '__main__':
    main()
