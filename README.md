# İstanbul Yarış (çalışma adı)

Tarayıcıda çalışan, gerçek İstanbul haritasında geçen özgün bir açık dünya yarış oyunu.
Three.js ile yazılır.

## Çalıştırma

```bash
npm install
npm run dev        # http://localhost:5173
npm run typecheck  # tip denetimi
npm test           # birim testler
npm run build      # statik çıktı: dist
npm run smoke      # derlenmiş oyunu iki çizim yolunda açıp aracı süren duman testi
```

Duman testi için bir kez `npx playwright install chromium` gerekir. Başka bir Chromium kullanmak
için `CHROMIUM_PATH`, ekran görüntüsü kaydetmek için `SMOKE_SHOTS=klasör` verilebilir.

## Çizim yolları

Oyun WebGPU ile açılır. WebGPU yoksa ya da cihaz çalışırken kaybolursa kendiliğinden WebGL 2'ye
düşer. `?renderer=webgl` WebGL 2 yolunu elle zorlar. Sol üstteki gösterge etkin yolu yazar.

## Kontroller

| İş | Klavye | Oyun kolu |
|---|---|---|
| Gaz | W ya da yukarı ok | Sağ tetik |
| Fren, durunca geri vites | S ya da aşağı ok | Sol tetik |
| Direksiyon | A / D ya da sol / sağ ok | Sol çubuk ya da yön tuşları |
| El freni | Boşluk | Alt düğme (A / çarpı) |
| Aracı düzelt | R | Üst düğme (Y / üçgen) |

## Sürüş hissini ayarlama

Araçla ilgili bütün sayılar `src/config/vehicle.ts` içindedir: kütle, süspansiyon, lastik tutuşu,
motor ve fren gücü, direksiyon açısı ve hızı. Değeri değiştirip kaydetmek yeterlidir; `npm run dev`
açıkken sayfa kendiliğinden yenilenir. `tests/vehicle.test.ts` hızlanma, fren mesafesi ve devrilmeme
gibi sınırları denetler; ayar bu sınırların dışına çıkarsa test kalır.

## Yapı

| Yol | İçerik |
|---|---|
| `src/core/` | Sabit adımlı oyun döngüsü, fizik duruşlarını çizim için yumuşatma |
| `src/config/` | Araç ayarları |
| `src/input/` | Klavye ve oyun kolu girdisi |
| `src/physics/` | Fizik motorunun (Rapier) kurulumu |
| `src/vehicle/` | Araç fiziği, sürüş komutları ve yer tutucu araç gövdesi |
| `src/render/` | Çizim hattı kurulumu, çizim yolu seçimi, takip kamerası |
| `src/world/` | Test pisti: veri, çarpışma gövdeleri ve çizim |
| `tests/` | Birim ve fizik testleri (Vitest) |
| `tools/` | Duman testi; ileride harita derleme araçları |
| `ASSETS.md` | Dış varlıkların kaynak ve lisans kaydı |

## Yol haritası

| Faz | Amaç | Çıkış ölçütü | Durum |
|---|---|---|---|
| 0. Temel | Çalışan boş iskelet | Boş sahne iki çizim yolunda açılıyor ve yayında | Tamamlandı |
| 1. Sürüş prototipi | Sürüş hissini bulmak | Test pistinde araç 60 karede sürülüyor, his onaylı | Sürüyor (his onayı bekliyor) |
| 2. Harita hattı | Gerçek İstanbul'da sürmek | Pilot bölge 50 ms'yi aşan takılma olmadan sürülüyor | |
| 3. Görsel dilim | Hedef kaliteyi göstermek | Pilot bölge Yüksek ayarda bütçeler içinde | |
| 4. Oyun döngüsü | Oynanacak bir oyun | 30 dakikalık kesintisiz oynanış | |
| 5. İçerik | Dünyayı büyütmek | Bölgeler arası kesintisiz geçiş | |
| 6. Cila ve yayın | Herkese açmak | Üç tarayıcıda bütçeler tutuyor | |

Pilot bölge: Beşiktaş–Ortaköy sahil hattı, yaklaşık 2 km × 2 km.
