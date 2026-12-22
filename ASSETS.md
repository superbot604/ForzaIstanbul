# Varlık ve lisans kaydı

Oyuna giren her dış varlık (model, doku, ses, müzik, yazı tipi, veri) buraya yazılır.
Kaydı olmayan dış varlık depoya girmez. Bu proje için sıfırdan üretilen varlıklar "Özgün" olarak
kaydedilir. Başka oyunlara ait varlıklar ve gerçek marka, logo ya da araç adları kullanılmaz.

| Varlık | Tür | Kaynak | Lisans | Atıf metni | Eklenme |
|---|---|---|---|---|---|
| Test pisti (kodla üretilir, dosya yok) | Model | Özgün | Proje lisansı | Yok | Faz 1 |
| Oyuncu aracının yedek gövdesi: model yüklenemezse görünür (`src/vehicle/carBody.ts`, kodla üretilir, dosya yok; gerçek bir araca dayanmaz, logo taşımaz) | Model | Özgün | Proje lisansı | Yok | Faz 3 |
| Ağaç modeli, pencere deseni, zemin dokusu ve deniz dalgaları (`src/world/treeMesh.ts`, `src/world/cityMaterials.ts`, kodla üretilir, dosya yok) | Model, doku | Özgün | Proje lisansı | Yok | Faz 3 |
| Oyuncu aracı gövdesi ve tekerleği (`public/assets/models/car-body.glb`, `car-wheel.glb`): markasız, logosuz, gerçek bir araca dayanmayan kupe; metin isteminden üretildi, sıkıştırılarak eklendi | Model | [Meshy](https://www.meshy.ai/) ile üretildi (Meshy 7.5, 2026-12-21; görev 01a2982b-2135-76bb-99aa-f2a865dcef90 ve 01a2982d-3d83-73ca-971d-ff772259c86f) | Ücretli Meshy planında üretildi: sahiplik hesap sahibindedir (özel lisans), atıf zorunlu değil | Gerekmez | Faz 3 |
| Trafik araçları (`public/assets/models/traffic-binek.glb`, `traffic-kucuk.glb`, `traffic-minibus.glb`, `traffic-kamyonet.glb`): markasız, logosuz, yazısız, gerçek bir araca dayanmayan dört sivil araç; metin isteminden parlak yeşil boyalı üretildi (oyun yeşili aracın rengine çevirir), oyunun eksenine oturtuldu, uzak görünüm için sadeleştirilmiş kopya eklendi, dokular küçültülüp sıkıştırıldı | Model | [Meshy](https://www.meshy.ai/) ile üretildi (Meshy T2.5 ağ, Meshy 7 doku, 2026-12-22; görev 01a29dff-449b-730b-a79d-a60f411a8c4f, 01a29dff-507a-75b9-8fa7-0afbd1fd1228, 01a29dff-5a1e-710d-8370-45744f466a32, 01a29dff-67cc-70b9-908f-d820f8d29467) | Ücretli Meshy planında üretildi: sahiplik hesap sahibindedir (özel lisans), atıf zorunlu değil | Gerekmez | Faz 5 |
| Trafik araçlarının yedek gövdeleri: model yüklenemezse görünür (`src/game/trafficCarMesh.ts`, kodla üretilir, dosya yok; gerçek bir araca dayanmaz, logo taşımaz) | Model | Özgün | Proje lisansı | Yok | Faz 5 |
| Asfalt dokusu (`public/assets/textures/asphalt/`): Asphalt Track, 1K, yeniden sıkıştırıldı | Doku | [Poly Haven](https://polyhaven.com/a/asphalt_track), Dimitrios Savva | CC0 1.0 | Gerekmez | Faz 3 |
| Kaldırım dokusu (`public/assets/textures/pavement/`): Concrete Pavement, 1K | Doku | [Poly Haven](https://polyhaven.com/a/concrete_pavement), Charlotte Baglioni | CC0 1.0 | Gerekmez | Faz 3 |
| Sıva dokusu (`public/assets/textures/plaster/`): Painted Plaster Wall, 1K | Doku | [Poly Haven](https://polyhaven.com/a/painted_plaster_wall), Amal Kumar | CC0 1.0 | Gerekmez | Faz 3 |
| Çim dokusu (`public/assets/textures/grass/`): Leafy Grass, 1K | Doku | [Poly Haven](https://polyhaven.com/a/leafy_grass), Charlotte Baglioni | CC0 1.0 | Gerekmez | Faz 3 |
| Zemin ve beton dokusu (`public/assets/textures/ground/`): Asphalt 04, 1K | Doku | [Poly Haven](https://polyhaven.com/a/asphalt_04), Jenelle van Heerden, Sergej Majboroda | CC0 1.0 | Gerekmez | Faz 3 |
| Harita karoları (`public/map/`): Beşiktaş–Ortaköy yol, bina, su ve yeşil alan verisi | Veri | [OpenStreetMap](https://www.openstreetmap.org/copyright), 2026-12-20 | ODbL 1.0 | © OpenStreetMap katkıda bulunanlar | Faz 2 |
| Harita karoları (`public/map/`): OpenStreetMap'te eksik binaların izleri | Veri | [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints), 2026-12-22 | ODbL 1.0 | © Microsoft | Çevre adım 1 |
| Arazi yüksekliği (`public/map/` karolarındaki `h` alanı): Copernicus DEM GLO-30, N41 E029 karosu | Veri | [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM), AWS açık veri kopyası | Copernicus WorldDEM-30 lisansı (ücretsiz, atıf zorunlu) | produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved | Faz 2 |
| Motor sesi döngüleri (`public/assets/audio/engine/`, 14 dosya): dört silindirli bir motorun dinamometre kayıtları (rölanti, 2500 ve 6500 devir, gazlı ve gazsız; hızlanma ve yavaşlama süpürmeleri). Egzoz ve motor bölmesi mikrofonları karıştırıldı, ara devirler süpürmelerdeki motor çevrimleri sabit devre getirilip dizilerek üretildi, tizler kısıldı (`tools/audio/build_engine.py`). Kaynak kayıt gerçek bir otomobilden alınmıştır; oyunda marka ya da model adı geçmez | Ses | [Freesound](https://freesound.org/people/Chippy569/packs/9658/), Chippy569, "The Dyno Sessions: 190E" paketi (kayıt 162499, 162501, 162502, 162504, 162506, 162507, 162509, 162510, 162512, 162513, 162515, 162516, 162518, 162519, 162521, 162522) | CC0 1.0 | Gerekmez | Faz 4 |
| Rüzgâr döngüsü (`public/assets/audio/fx/wind.flac`): "Car Strong Wind Noise", 6 saniyelik döngü | Ses | [Freesound](https://freesound.org/s/439242/), FunWithSound | CC0 1.0 | Gerekmez | Faz 4 |
| Yol uğultusu döngüsü (`public/assets/audio/fx/road.flac`): "carWhitenoise_1", alçak geçiren süzgeçten geçirildi | Ses | [Freesound](https://freesound.org/s/595081/), ViorusMaster | CC0 1.0 | Gerekmez | Faz 4 |
| Lastik çığlığı döngüleri (`public/assets/audio/fx/squeal-1.flac`, `squeal-2.flac`): "tire squeal 04 (04-25-2009)" kaydından iki bölüm | Ses | [Freesound](https://freesound.org/s/71739/), audible-edge | CC0 1.0 | Gerekmez | Faz 4 |
| Çarpma sesleri (`public/assets/audio/fx/hit-*.flac`, 6 dosya): "Metal Hit 2", "Hood Impact", "Fast Collision", "Clank Car Crash Collision", "S36-07 Car crash sweetener; sideswiping fender", "S36-08 Car crash metal sweetener" kayıtlarından kesildi | Ses | Freesound: [dslrguide](https://freesound.org/s/321482/), [LPA134](https://freesound.org/s/329516/), qubodup ([332056](https://freesound.org/s/332056/), [151624](https://freesound.org/s/151624/)), craigsmith ([675470](https://freesound.org/s/675470/), [675469](https://freesound.org/s/675469/)) | CC0 1.0 | Gerekmez | Faz 4 |
| Sokak yankısının dürtü yanıtı (`src/audio/carGraph.ts`, kodla üretilir, dosya yok) | Ses | Özgün | Proje lisansı | Yok | Faz 4 |

## Kod bağımlılıkları

| Paket | Lisans |
|---|---|
| three (gökyüzü ve kademeli gölge eklentileri dahil) | MIT |
| @dimforge/rapier3d-compat (fizik motoru) | Apache-2.0 |
| geotiff (yalnızca harita derleme aracı; yükseklik dosyasını okur) | MIT |
| vite, vitest, typescript, playwright (yalnızca geliştirme) | MIT / Apache-2.0 |
