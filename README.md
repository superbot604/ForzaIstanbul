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
npm run map:fetch  # pilot bölgenin OpenStreetMap verisini indirir (data/osm/, depoya girmez)
npm run map:dem    # pilot bölgenin yükseklik verisini indirir (data/dem/, depoya girmez)
npm run map:build  # indirilen veriden public/map/ altındaki harita karolarını üretir
```

Duman testi için bir kez `npx playwright install chromium` gerekir. Başka bir Chromium kullanmak
için `CHROMIUM_PATH`, ekran görüntüsü kaydetmek için `SMOKE_SHOTS=klasör` verilebilir.

## Çizim yolları

Oyun WebGPU ile açılır. WebGPU yoksa ya da cihaz çalışırken kaybolursa kendiliğinden WebGL 2'ye
düşer. `?renderer=webgl` WebGL 2 yolunu elle zorlar. Sol üstteki gösterge etkin yolu yazar.

## Kalite ayarları

K tuşu Düşük, Orta ve Yüksek arasında geçer; seçim tarayıcıda saklanır, `?quality=low|medium|high`
ile de verilebilir. Varsayılan WebGPU'da Yüksek, WebGL 2 yedeğinde Ortadır.

| Ayar | Piksel oranı sınırı | Bloom | Ortam gölgelemesi | Yüzey ayrıntısı (pencereler, zemin dokusu) | Dalgalı deniz |
|---|---|---|---|---|---|
| Düşük | 1 | Yok | Yok | Yok | Yok |
| Orta | 1,5 | Var | Yok | Var | Var |
| Yüksek | 2 | Var | Var | Var | Var |

## Gün döngüsü ve ölçüm

Oyun 15:30'da başlar; tam gün 24 dakikada döner. Güneşin yeri İstanbul'un enlemine göre hesaplanır,
gökyüzü, pus, gölgeler ve ortam ışığı saate uyar. Gece pencerelerde ışık yanar, aracın farları açılır.
`?time=18:30` saati sabitler. P tuşu (ya da `?stats`) ölçüm panelini açar: ortalama ve %99 kare süresi,
60 kare/sn bütçesini aşan karelerin oranı, çizim çağrısı ve üçgen sayısı.

## Harita

Oyun, Beşiktaş–Ortaköy sahil hattının (yaklaşık 2 km × 2 km) gerçek sokaklarında açılır.
`?world=test` Faz 1 test pistini açar.

Harita çevrimdışı derlenir: `tools/build-map.mjs` OpenStreetMap verisini 256 m'lik karolara böler
(`public/map/`). Tarayıcı ham veriyi görmez; araç ilerledikçe çevredeki karoları indirir, bir işçi iş
parçacığında geometriye çevirir ve geride kalanları bellekten atar. Karolar depoya girer, ham veri
girmez. Bölgeyi büyütmek için `tools/build-map.mjs` içindeki sınırı genişletip üç komutu yeniden
çalıştırmak yeterlidir.

Arazi yüksekliği Copernicus GLO-30 verisinden gelir (30 m aralıklı). Her karo 4 m aralıklı bir
yükseklik ızgarası taşır; arazi, yollar, kaldırımlar ve alanlar bu ızgaraya oturur, binalar yamaçta
en alçak köşelerinin altından başlar. Derleme sırasında arazi yolların altında enine düzlenir, böylece
yol yamaçta yana yatmaz. Fizik zemini aynı ızgaradan kurulur.

Köprüler ve viyadükler araziden bağımsızdır: tabliye, zemine bağlandığı uçlar arasında sabit eğimle
uzanır, korkulukları ve ayakları vardır, altından geçen yollar açık kalır. Tabliyenin yüksekliği
karodaki yol kaydında (`e`) durur. Bölge sınırında kesilen viyadük, son bilinen yüksekliğinde düz devam eder.

Bilinen sınırlar: yükseklik kaynağı bir yüzey modelidir (bina, ağaç ve köprü üstlerini de ölçer). Sık
yapılı yerlerde zemin gerçeğinden birkaç metre yüksek çıkabilir; viyadüğün altındaki arazi yer yer
tabliyeye kadar yükselir. Yaya alt geçitleri çizilmez. Pilot bölgede araç tüneli yok sayılacak kadar
kısadır (12 m ve 18 m) ve zemindeki yol gibi işlenir; gerçek tünel geometrisi, tüneli olan bir bölge
eklendiğinde yapılacaktır.

`?at=x,z` aracı verilen dünya koordinatına (metre) en yakın yolda başlatır; deneme içindir.

## Kontroller

| İş | Klavye | Oyun kolu |
|---|---|---|
| Gaz | W ya da yukarı ok | Sağ tetik |
| Fren, durunca geri vites | S ya da aşağı ok | Sol tetik |
| Direksiyon | A / D ya da sol / sağ ok | Sol çubuk ya da yön tuşları |
| El freni | Boşluk | Alt düğme (A / çarpı) |
| En yakın yola dön (suya düşen araç kendiliğinden döner) | R | Üst düğme (Y / üçgen) |
| Etkinliği başlat / yeniden dene | Enter ya da E | Sol düğme (X / kare) |
| Etkinlikten çık | Esc ya da Backspace | Sağ düğme (B / daire) |
| Garaj (açıkken 1–3 parça alır, 4 boya seçer, 5 boyar) | G | |
| Şehir haritası (açıkken 1–9 etkinliğe götürür) | H | |
| Sesi kapat ve aç | M | |
| Kamera: takip / yakın çekim / kuşbakışı | C | |
| Kalite: Düşük / Orta / Yüksek | K | |
| Saati iki saat ileri al | T | |
| Ölçüm paneli (kare süresi, çizim çağrısı, üçgen) | P | |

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
| `src/map/` | Karo biçimi, koordinat izdüşümü ve harita derleme adımları (`build/`) |
| `src/physics/` | Fizik motorunun (Rapier) kurulumu |
| `src/vehicle/` | Araç fiziği, sürüş komutları ve yer tutucu araç gövdesi |
| `src/render/` | Çizim hattı kurulumu, çizim yolu seçimi, takip kamerası |
| `src/world/` | Şehir (karo geometrisi, akışla yükleme, işçi) ve test pisti |
| `public/map/` | Derlenmiş harita karoları |
| `tests/` | Birim ve fizik testleri (Vitest) |
| `tools/` | Duman testi ve harita derleme aracı |
| `ASSETS.md` | Dış varlıkların kaynak ve lisans kaydı |

## Etkinlikler

Haritadaki mavi ışık sütunları etkinlik başlangıçlarıdır; küçük haritada mavi nokta olarak görünürler.
Sütunun altındaki halkaya girip **Enter** (oyun kolunda X) ile etkinlik başlar, **Esc** (B) ile bırakılır.

- **Zamana karşı:** üç saniyelik geri sayımdan sonra kapılardan sırayla geçilir. Turuncu kapı sıradaki,
  beyaz kapı ondan sonraki, yeşil kapı bitiştir. Süre altın, gümüş ve bronz hedeflerle karşılaştırılır;
  en iyi süre tarayıcıda saklanır.
- Pilot bölgede üç deneme var: Sahil Yolu, Barbaros Tırmanışı, Palanga Yokuşu.
- **Sprint ve tur yarışı:** kırmızı ışık sütunlarından başlar; dört rakiple birlikte, en arkadan kalkılır.
  Sprint A'dan B'ye, tur yarışı kapalı pistte üç turdur. Madalya ilk üç sıraya verilir. Pilot bölgede
  Dereboyu Sprinti, Bulvar İnişi ve Beşiktaş Turu var. Rakipler fizik motoru kullanmaz: rotayı izler,
  virajdan önce frenler, yavaş aracın yanından geçer (`src/game/rivals.ts`); oyuncu onlara çarpabilir.
- **Hız noktası:** mor kapıdan (küçük haritada mor nokta) serbest dolaşımda, iki yönden de geçilebilir;
  geçiş hızı altın, gümüş ve bronz hedeflerle karşılaştırılır. Pilot bölgede üç nokta var: Çırağan
  Düzlüğü, Barbaros İnişi, Viyadük.
- **Garaj:** **G** tuşu serbest dolaşımda garajı açar. Krediyle motor, lastik ve fren üç seviyeye kadar
  yükseltilir (1–3 tuşları); 4 tuşu boya seçeneğini değiştirir, 5 seçili boyayı alır ve uygular. Parçalar aracın ayarını anında
  değiştirir; fiyatlar ve etkiler `src/game/garage.ts` içindedir.
- **Kredi ve itibar:** madalyalar kredi ve itibar kazandırır; daha iyi madalya alınca yalnızca aradaki
  fark ödenir. İtibar seviyeyi yükseltir. İlerleme tarayıcıda saklanır (`istanbul-yaris.kayit`); ödül
  kuralları `src/game/progress.ts` içindedir.
- Etkinlikler `tools/build-map.mjs` içindeki `EVENTS` listesinde durak noktalarıyla tanımlanır; rota,
  kapılar ve hedef süreler harita derlenirken yol ağından üretilir (`public/map/events.json`).
- `?event=sahil` oyunu o etkinliğin başlangıcında açar (deneme için).
- **Trafik:** serbest dolaşımda yollarda sivil araçlar dolaşır (binek, küçük binek, minibüs, kamyonet; aralarında
  sarı taksiler). Sağ şeritten gider, virajda ve kavşakta yavaşlar, önündeki araca ve oyuncuya göre fren yapar,
  kavşakta bir yola döner, dar sokakta karşıdan gelene kenara çekilir. Araçlar bir havuzdan alınır: oyuncunun
  uzağında doğar, uzaklaşınca havuza döner; sayıları kalite ayarına bağlıdır (Düşük 8, Orta 14, Yüksek 18).
  Hızla çarpılan araç savrulur ve bir süre yolda kazalı kalır. Etkinlik sırasında yollar boşalır. Araçların
  gittiği ağ harita derlenirken yol ağından üretilir (`public/map/traffic.json`); mantık `src/game/traffic.ts`
  içindedir. `?traffic=sayı` araç sayısını sabitler, `?traffic=0` trafiği kapatır (deneme için).
- **Ses:** motor, lastik çığlığı, yol uğultusu, rüzgâr ve çarpma sesleri gerçek kayıtlardan çalınır (hepsi
  CC0, `ASSETS.md`). Motor sesi devre göre kayıtlar arasında geçiş yapar; gaza basınca gazlı, bırakınca gazsız
  kayıt duyulur. Yarışta rakiplerin motoru uzaklığına ve yönüne göre duyulur. Ses ilk tuşa basınca yüklenir
  ve açılır, **M** tuşu kapatır ve açar.
- **Şehir haritası:** **H** tuşu tam ekran haritayı açar: bütün yollar, etkinlikler, kazanılan madalyalar ve
  en iyi sonuçlar. Harita açıkken **1–9** o etkinliğin başlangıcına götürür.

## Yol haritası

| Faz | Amaç | Çıkış ölçütü | Durum |
|---|---|---|---|
| 0. Temel | Çalışan boş iskelet | Boş sahne iki çizim yolunda açılıyor ve yayında | Tamamlandı |
| 1. Sürüş prototipi | Sürüş hissini bulmak | Test pistinde araç 60 karede sürülüyor, his onaylı | Sürüyor (his onayı bekliyor) |
| 2. Harita hattı | Gerçek İstanbul'da sürmek | Pilot bölge 50 ms'yi aşan takılma olmadan sürülüyor | Tamamlandı (gerçek tarayıcıda en uzun kare 25 ms; tünel geometrisi tüneli olan bölgeye ertelendi) |
| 3. Görsel dilim | Hedef kaliteyi göstermek | Pilot bölge Yüksek ayarda bütçeler içinde | Tamamlandı (gerçek tarayıcıda WebGPU, Yüksek ayar: ortalama 13,9 ms, yaklaşık 72 kare/sn, bütçeyi aşan kare %0,2; çatı ve ağaç dokuları, sokak lambaları ve simge yapılar Faz 5'e kaldı) |
| 4. Oyun döngüsü | Oynanacak bir oyun | 30 dakikalık kesintisiz oynanış | Sürüyor (etkinlik altyapısı, zamana karşı denemeler, küçük harita, hız noktaları, kredi ve itibar, yerel kayıt, rakipler, sprint ve tur yarışı, garaj, ses, tam ekran harita hazır; 30 dakikalık oynanış denetimi bekleniyor) |
| 5. İçerik | Dünyayı büyütmek | Bölgeler arası kesintisiz geçiş | Sürüyor (trafik hazır; sırada yeni araçlar, hava durumu, müzik ve yeni bölgeler) |
| 6. Cila ve yayın | Herkese açmak | Üç tarayıcıda bütçeler tutuyor | |

Pilot bölge: Beşiktaş–Ortaköy sahil hattı, yaklaşık 2 km × 2 km.
