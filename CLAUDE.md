# Depo talimatları

Bu depo tek bir oyun içerir: İstanbul'da geçen, tarayıcıda çalışan açık dünya yarış oyunu
(çalışma adı: **İstanbul Yarış**). Proje depo kökündedir.

## Kurallar

1. Three.js ile tarayıcıda çalışan, İstanbul'da geçen özgün bir açık dünya yarış oyunu yapılıyor.
2. Önce A'dan Z'ye plan, sonra yapım. Her büyük adım (faz) önce kısa bir plan olarak sunulur.
3. Hedef yüksek görsel kalite: PBR araç materyalleri, gerçekçi ışık ve gölge, post-processing.
   Performans için LOD ve streaming kullanılır.
4. Harita gerçek İstanbul verisine (ör. OpenStreetMap) dayanır ve bölge bölge büyütülür.
5. Başka oyunların isim, logo, araç modeli veya müzikleri kopyalanmaz. Gerçek araç markası, logosu
   ve adı kullanılmaz. Oyunun adında ve arayüzünde başka bir oyunun adı (depo adındaki dahil) geçmez.
   Tüm varlıklar özgün ya da açık lisanslı olur ve `ASSETS.md` dosyasına kaydedilir; kaydı olmayan
   dış varlık depoya girmez.
6. İletişim, kod yorumları ve commit mesajları Türkçedir.

## Çalışırken

- Komutlar depo kökünde çalışır: `npm run typecheck`, `npm test`, `npm run build`, `npm run smoke`.
- Çizim WebGPU önceliklidir, WebGL 2 yedeklidir. Her değişiklik iki yolda da çalışmalıdır
  (`?renderer=webgl` WebGL 2 yolunu zorlar). Materyal ve efektler `three/webgpu` ve TSL ile yazılır.
- Oyun mantığı sabit adımlı döngüde (`src/core/loop.ts`) ilerler; kare süresine bağlı mantık yazılmaz.
- Fizik Rapier ile yapılır ve çizimden bağımsızdır: `src/vehicle/vehicle.ts`, `src/vehicle/drive.ts`,
  `src/world/trackLayout.ts` ve `src/world/trackPhysics.ts` Three.js içe aktarmaz, böylece Node'da test edilir.
- Araç yerel ekseni: +Z ileri, +Y yukarı, -X sağ. Araç sayıları yalnızca `src/config/vehicle.ts` içinde durur.
- Fizik motorunun araç denetleyicisi yalnızca süspansiyonu çalıştırır; lastik kuvvetini `src/vehicle/tire.ts`
  (kayma eğrisi, gaz ve frenle paylaşılan tutuş), itişi `src/vehicle/drivetrain.ts` (devir, vites) hesaplar.
  İkisi de Three.js ve fizik motoru içe aktarmaz. Devir, vites ve lastik kayması yalnızca `vehicle.engine()`
  ve `vehicle.slip()` üzerinden okunur (ses ve göstergeler ikinci bir hesap yapmaz). Sürüş davranışı
  `tests/vehicle.test.ts` içindeki ölçülerle korunur; ayar değişince o testler yeniden bakılır.
- Lastik izi ve dumanı `src/vehicle/tireEffects.ts` içindedir: tekerleğin `slide` değerini okur, fiziğe
  etkisi yoktur, kalite ayarının `tireEffects` alanına bağlıdır (Düşük ayarda kapalı).
- Dünya ekseni: +X doğu, +Z güney, +Y yukarı; birim metre. Harita `tools/build-map.mjs` ile çevrimdışı
  derlenir; karo biçimi `src/map/tileFormat.ts` içindedir. `public/map/` elle düzenlenmez, yeniden üretilir.
- `src/map/` ve karo geometrisi Node'dan da çalıştığı için kendi aralarındaki içe aktarmalarda `.ts`
  uzantısını yazar.
- Yol genişliği OpenStreetMap'te yoktur, türden tahmin edilir. Derleme sırasında `src/map/build/clearance.ts`
  yolu iki yanındaki duvarlara sığdırır ve araç yolunun üstünde duran binaları ayıklar: yol her zaman açıktır.
- Yol çizgileri derlemede yumuşatılır (`src/map/build/smoothRoads.ts`): köşeler yaya çevrilir, başka yolla
  paylaşılan noktalar ve uçlar yerinde kalır. Yaya geçitlerinin yeri derlemede yol ağından bulunur
  (`src/map/build/crossings.ts`, karoda `c`); oyun yalnızca çizer ve şerit çizgisini geçitte keser.
- OpenStreetMap'te eksik binalar açık bina izlerinden tamamlanır (`src/map/build/footprints.ts`, veri
  `npm run map:footprints`). Elle çizilmiş bina ve yol önceliklidir: çakışan iz alınmaz, yola taşan iz küçültülür.
- Boş arazi beton değildir: derleme her karoya zemin örtüsü yazar (`g`, `src/map/build/groundCover.ts`);
  yapıya ve yola uzak zemin ot ve toprak olur, üstüne seyrek ağaç serpilir.
- Arka plan (`public/map/backdrop.json`, biçim `src/map/backdropFormat.ts`) derlemede üretilir
  (`src/map/build/backdrop.ts`): bölgenin çevresindeki kaba arazi, bina kutuları, asma köprünün ekseni ve
  yolların bölgeden çıktığı yerler. `src/world/backdrop.ts` bunları çizer; çarpışmaları yoktur. Bölge içindeki
  kutular karosu yüklenince gizlenir. Aracın sınırı bölgenin kenarıdır; yol çıkışlarında bariyer durur.
  Ham verisi `npm run map:backdrop` ve `npm run map:footprints` ile iner (`data/backdrop/`).
- Zemin katmanları (alan, kaldırım, yol) araziye serilir ve derinlik yazmadan, `renderOrder` sırasıyla boyanır.
  Katmanlar arazi ağının üçgenleriyle aynı yüzeyi okur (`meshSampler`); arazi bir üçgenin içinde kırılıyorsa
  üçgen arazi üçgenlerine bölünür (`drapeTriangle`), böylece asfaltın üstüne arazi çıkmaz. Kaldırım ve bordür
  yolun iki yanında birer şerittir. Derleme, yolun kenarından 6 m öteye kadar zemini yolun düzeyine çeker.
- Yükseklik tek kaynaktan okunur: karodaki `h` ızgarası (`heightSampler`). Çizim ve fizik zemini aynı
  ızgaradan kurulur; yeni bir nesne zemine `heightSampler` ile oturtulur, elle yükseklik yazılmaz.
- Yolların boyuna kesiti ağ olarak çözülür (`src/map/build/roadProfiles.ts`): yol sık düğümlere bölünür, kavşakta
  düğüm ortaktır; yükseklik araziye yakın ama boyuna yumuşak tutulur, eğim sınıfa göre sınırlanır (`MAX_GRADE`),
  yan yana yolların düzeyi eşitlenir. Arazi bu kesite oturtulur (`carveRoads`), en sonda sürülen yüzey yeniden
  kesite sabitlenir (`pinRoads`). Yol yüzeyi doğrudan yükseklik verisinden okunmaz.
- Köprünün altından geçen yol: yükseklik verisi ikisini ayıramaz. Derleme kesişmeleri bulur (`findUnderpasses`),
  tabliyeyi yükseltir (`raiseOverRoads`), yetmezse alttaki yolu ağ boyunca yarmaya alır (`lowerNetworkAt`); sayılar
  `UNDERPASS` tablosundadır. Payı kalmayan kesişme bir etkinlik rotasındaysa derleme durur.
- Cepheler her kalite ayarında pencerelidir; Düşük ayar yalnızca fotoğraf dokularını ve efektleri kapatır.
- Köprü tabliyesi araziye serilmez: yüksekliği yol kaydındaki `e` alanından okunur (`heightAlongLine`),
  derinlik yazan yapı ağına (`structures`) eklenir ve çarpışma ağına girer. Bina ağında yalnızca binalar
  durur; cephe deseni `uv` özniteliğinden okunur (`u` pencere aralığı, `v` çatıdan aşağı kat).
  `u` değerine bina üslubu ve dükkân katı işareti eklenir (`src/world/facadeCodes.ts`); malzeme pencere biçimini,
  vitrini ve tabelayı buna göre boyar. Çatı, balkon, renk ve üslup binanın değişmez sayısından (`s`) türetilir.
- Camiler OpenStreetMap etiketinden tanınır (karoda bina kaydında `k: 1`) ve kubbe ile minareyle kurulur (`addMosque`).
- Karolar bölgeden biraz taşar; bölgenin dışında deniz olan düğümler geniş yükseklik verisine bakılarak deniz
  tabanına indirilir (`sinkOutside`) ve orada zemin örtüsü yazılmaz.
- Şehir malzemeleri `src/world/cityMaterials.ts` içindedir: kalite ayarına göre takım kurulur,
  kalite ayarının `surfaceDetail` ve `water` alanları seçer. Karo ağına malzeme `slot` adıyla bağlanır.
  Deniz düz bir yüzeydir; dalga yalnızca malzemenin normalinde yaşar ve oyun mantığına girmez.
- Ağaçlar karo geometrisinde dünya ızgarasına göre serpilir (aynı karo hep aynı ağaçları verir) ve
  ortak tek geometriyle, karo başına bir `InstancedMesh` olarak çizilir; çarpışmaları yoktur.
- Ayrıntı aracın karosuna uzaklığa göre kısılır (`DETAIL_RINGS`, `cityWorld.ts`): gölgeyi yalnızca komşu karolar
  düşürür, ötedeki karolarda ağaç sade geometriyle çizilir, uzak karolarda sokak lambası çizilmez. Yeni karo
  nesnesi `userData.detail` ile bu kurala bağlanır.
- Sokak lambaları karo geometrisinde yol boyunca dizilir (`lamps`) ve `src/world/lampMesh.ts` ile örneklenmiş ağ olarak
  çizilir. Gerçek ışık kaynağı değildirler: başlık ışır, zemine eklemeli bir ışık havuzu boyanır; ikisi de
  `nightLevel` ile açılır. Çarpışmaları yoktur.
- Trafik ışıkları, otobüs durakları ve yaya geçidi levhaları derlemede yerleştirilir (`src/map/build/props.ts`, karoda `p`):
  ışık ve durak OpenStreetMap noktalarından, levha yaya geçitlerinden gelir; yolun ya da binanın üstüne düşen konmaz.
  `src/world/propMesh.ts` tür başına örneklenmiş ağ çizer; ışıklar saate göre döner, oyun kuralı değildir. Çarpışmaları yoktur.
- Fotoğraf dokuları `public/assets/textures/<ad>/{diff,nor,rough}.jpg` altındadır ve `SURFACES` tablosuna
  (ölçü ve ortalama renk) yazılır. Doku rengi ortalamasına bölünüp çarpan olarak kullanılır: yüzeyin rengi
  tepe noktası renginden gelir. Yatay yüzeyler dünya eksenlerinde örneklenir, doku koordinatı gerekmez.
- Araç modeli `public/assets/models/` altındadır ve `src/vehicle/carModel.ts` ile yüklenir; dingil yerlerine
  göre ölçeklenir. Tekerlekler ayrı modeldir (döner ve direksiyonla çevrilir). Model yüklenemezse kodla
  modellenmiş gövde kalır. Yeni model `gltf-transform optimize` ile (WebP doku, meshopt) küçültülür.
- Günün saati `src/world/dayCycle.ts` içinde hesaplanır (Three.js içe aktarmaz) ve sabit adımda ilerler;
  ışık, pus ve gökyüzü `environment.ts` içinde bu duruma göre ayarlanır. Geceye bağlı her şey `night`
  değerini okur (pencere ışıkları için `nightLevel`). `?time=` saati sabitler; görüntü denetiminde kullanılır.
- Etkinlik kuralları `src/game/` altındadır ve Three.js içe aktarmaz (`timeTrial.ts`, `eventDirector.ts`): sabit
  adımda ilerler, Node'da test edilir. Dünyadaki işaretler `eventMarkers.ts`, arayüz `src/ui/` içindedir.
  Rakipler `rivals.ts` içinde rota üzerindeki mesafeyle ilerler (fizik gövdeleri kinematiktir, `rivalCars.ts`);
  rakip sayıları yalnızca `RIVAL` tablosunda durur. Rakipli etkinliğin yolu derlemede `path` olarak yazılır.
  Garajın parça fiyatları, etkileri ve boyaları `garage.ts` içindedir; araç ayarı `applyUpgrades` ile temel
  ayardan türetilir ve `vehicle.retune` ile uygulanır, `DEFAULT_TUNING` değiştirilmez.
  Kredi, itibar, madalya ve kayıt kuralları `progress.ts` içindedir; ödül sayıları yalnızca orada durur.
  Etkinliklerin rotası, kapıları ve yükseklikleri harita derlemesinde üretilir (`src/map/build/events.ts`,
  biçim `src/map/eventFormat.ts`); oyun rota bulmaz. Yeni etkinlik `tools/build-map.mjs` içindeki `EVENTS`
  listesine eklenir.
- Trafik `src/game/traffic.ts` içindedir (Three.js ve fizik motoru içe aktarmaz, sabit adımda ilerler, tohumlu
  rastgele sayı kullanır): araçlar derlemede üretilen ağın (`public/map/traffic.json`, biçim
  `src/map/trafficFormat.ts`, derleme `src/map/build/traffic.ts`) bağlarında, şeritteki bir hedef noktayı izleyerek
  gider; oyun yol aramaz, yükseklik sormaz. Trafik sayıları yalnızca `TRAFFIC` tablosunda, araç sayısı kalite
  ayarının `traffic` alanında durur. Araçlar havuzdan alınır; etkinlik sırasında yol boşalır.
  Fizik gövdeleri `trafficBodies.ts` içindedir: yalnızca oyuncuya yakın birkaç aracın kinematik gövdesi vardır;
  oyuncu hızla yaklaşınca gövde dinamiğe çevrilir, oyuncu değerse araç kazalı kalır (`car.free`), değmezse
  kinematiğe döner. Çizim `trafficCars.ts` içindedir: gövde türü başına yakın ve uzak görünüm için birer
  `InstancedMesh`; boya ve fren lambası örnek başına `tint` özniteliğidir. Modeller
  (`public/assets/models/traffic-*.glb`, içinde `near` ve `far` ağları) parlak yeşil boyalı üretilmiştir:
  malzeme yeşili tanıyıp aracın rengini koyar (`trafficModels.ts`); yeni trafik modeli de aynı yeşille üretilir,
  oyunun eksenine (+Z ileri, başlangıç noktası zeminde) oturtulmuş olarak eklenir. Model yüklenemezse
  `trafficCarMesh.ts` içindeki kodla modellenmiş gövde kalır.
- Sesler `src/audio/` altındadır ve gerçek kayıtlardan çalınır (`public/assets/audio/`, hepsi CC0, `ASSETS.md`
  içinde kayıtlı). `soundModel.ts` fizik durumundan devir, yük, kayma, yol, rüzgâr ve çarpma sayılarını çıkarır
  (Three.js ve tarayıcı içe aktarmaz, sabit adımda ilerler); devir ve vites fizikten (`SoundInput.engine`) gelirse
  onu kullanır, ikinci bir hesap yapmaz. `engineMix.ts` devir döngüleri arasındaki geçişi hesaplar, `carGraph.ts`
  Web Audio ağını kurar, `carAudio.ts` kayıtları yükler. Ses sayıları yalnızca `SOUND` tablosunda durur.
  Kayıtlar `tools/audio/` ile üretilir (`npm run audio:fetch`, `audio:build`; Python, numpy ve ffmpeg ister);
  `public/assets/audio/` ve `src/audio/engineLoops.ts` elle düzenlenmez. Motor döngüleri tam sayıda ateşleme içerir
  ve aynı evreden başlar: oyunda hepsi aynı anda başlatılır, hızları devirle orantılı tutulur.
  Çıkış stereodur: motor ortada, yol ve rüzgâr iki yanda; motor, lastik ve çarpmalar sokak yankısına gider.
  Rakiplerin motor sesi `rivalSound.ts` içinde hesaplanır (Three.js içe aktarmaz): devir hızdan tahmin edilir,
  düzey, yön, perde kayması ve boğukluk oyuncunun aracına göre bulunur.
  `npm run audio:render` oyunun kendi sürüş fiziğiyle örnek bir sürüşü dosyaya çalar ve adım adım devir, vites,
  kayma kaydı yazar; ses değişikliği bununla dinlenip ölçülür.
- Rakipli yarışın ilk 48 metresi düz olmalıdır (kalkış dizilişi oraya kurulur); derleme bunu denetler.
- Yükleme ve karşılama ekranı `index.html` içindedir (betik inmeden görünür); `src/ui/loadingScreen.ts` ilerlemeyi yazar
  ve ilk kareler çizilince bir tuş bekler. Yeni uzun yükleme adımı `loading.progress` ile bildirilir. `?event=`,
  `?at=`, `?cam=`, `?time=` ve `?world=` bağlantıları karşılama ekranında beklemez.
- Tam ekran harita `src/ui/cityMap.ts` içindedir: yol özetini (`roads.json`) bir kez ayrı tuvale çizer, her karede
  yalnızca işaretleri yeniler. Garaj ve harita aynı anda açık olmaz; ikisi de etkinlik sırasında kapanır.
- Ham veri (`data/osm/`, `data/dem/`, `data/footprints/`, `data/backdrop/`, `data/audio/`) depoya girmez: `npm run map:fetch`
  (hepsini indirir), `npm run map:dem`, `npm run map:footprints`, `npm run map:backdrop`, `npm run map:build`.
- Bloom yalnızca ışıma katmanından (malzemenin `emissive` çıktısı) beslenir; gökyüzü ve parlak yüzeyler taşmaz.
- Kare `src/render/pipeline.ts` üzerinden çizilir; kalite ayarlarının sayıları yalnızca
  `src/config/quality.ts` içinde durur. Yeni efekt bir kalite ayarına bağlanır ve Düşük ayarda kapalıdır.
- Yol haritası ve fazların çıkış ölçütleri `README.md` içindedir.
