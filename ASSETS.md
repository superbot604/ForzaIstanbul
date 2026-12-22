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
| Asfalt dokusu (`public/assets/textures/asphalt/`): Asphalt Track, 1K, yeniden sıkıştırıldı | Doku | [Poly Haven](https://polyhaven.com/a/asphalt_track), Dimitrios Savva | CC0 1.0 | Gerekmez | Faz 3 |
| Kaldırım dokusu (`public/assets/textures/pavement/`): Concrete Pavement, 1K | Doku | [Poly Haven](https://polyhaven.com/a/concrete_pavement), Charlotte Baglioni | CC0 1.0 | Gerekmez | Faz 3 |
| Sıva dokusu (`public/assets/textures/plaster/`): Painted Plaster Wall, 1K | Doku | [Poly Haven](https://polyhaven.com/a/painted_plaster_wall), Amal Kumar | CC0 1.0 | Gerekmez | Faz 3 |
| Çim dokusu (`public/assets/textures/grass/`): Leafy Grass, 1K | Doku | [Poly Haven](https://polyhaven.com/a/leafy_grass), Charlotte Baglioni | CC0 1.0 | Gerekmez | Faz 3 |
| Zemin ve beton dokusu (`public/assets/textures/ground/`): Asphalt 04, 1K | Doku | [Poly Haven](https://polyhaven.com/a/asphalt_04), Jenelle van Heerden, Sergej Majboroda | CC0 1.0 | Gerekmez | Faz 3 |
| Harita karoları (`public/map/`): Beşiktaş–Ortaköy yol, bina, su ve yeşil alan verisi | Veri | [OpenStreetMap](https://www.openstreetmap.org/copyright), 2026-12-20 | ODbL 1.0 | © OpenStreetMap katkıda bulunanlar | Faz 2 |
| Harita karoları (`public/map/`): OpenStreetMap'te eksik binaların izleri | Veri | [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints), 2026-12-22 | ODbL 1.0 | © Microsoft | Çevre adım 1 |
| Arazi yüksekliği (`public/map/` karolarındaki `h` alanı): Copernicus DEM GLO-30, N41 E029 karosu | Veri | [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM), AWS açık veri kopyası | Copernicus WorldDEM-30 lisansı (ücretsiz, atıf zorunlu) | produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved | Faz 2 |

## Kod bağımlılıkları

| Paket | Lisans |
|---|---|
| three (gökyüzü ve kademeli gölge eklentileri dahil) | MIT |
| @dimforge/rapier3d-compat (fizik motoru) | Apache-2.0 |
| geotiff (yalnızca harita derleme aracı; yükseklik dosyasını okur) | MIT |
| vite, vitest, typescript, playwright (yalnızca geliştirme) | MIT / Apache-2.0 |
