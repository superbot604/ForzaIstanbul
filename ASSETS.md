# Varlık ve lisans kaydı

Oyuna giren her dış varlık (model, doku, ses, müzik, yazı tipi, veri) buraya yazılır.
Kaydı olmayan dış varlık depoya girmez. Bu proje için sıfırdan üretilen varlıklar "Özgün" olarak
kaydedilir. Başka oyunlara ait varlıklar ve gerçek marka, logo ya da araç adları kullanılmaz.

| Varlık | Tür | Kaynak | Lisans | Atıf metni | Eklenme |
|---|---|---|---|---|---|
| Test pisti (kodla üretilir, dosya yok) | Model | Özgün | Proje lisansı | Yok | Faz 1 |
| Oyuncu aracı: kupe gövde, camlar, jantlar (`src/vehicle/carBody.ts`, kodla üretilir, dosya yok; gerçek bir araca dayanmaz, logo taşımaz) | Model | Özgün | Proje lisansı | Yok | Faz 3 |
| Ağaç modeli, pencere deseni, zemin dokusu ve deniz dalgaları (`src/world/treeMesh.ts`, `src/world/cityMaterials.ts`, kodla üretilir, dosya yok) | Model, doku | Özgün | Proje lisansı | Yok | Faz 3 |
| Harita karoları (`public/map/`): Beşiktaş–Ortaköy yol, bina, su ve yeşil alan verisi | Veri | [OpenStreetMap](https://www.openstreetmap.org/copyright), 2026-12-20 | ODbL 1.0 | © OpenStreetMap katkıda bulunanlar | Faz 2 |
| Arazi yüksekliği (`public/map/` karolarındaki `h` alanı): Copernicus DEM GLO-30, N41 E029 karosu | Veri | [Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM), AWS açık veri kopyası | Copernicus WorldDEM-30 lisansı (ücretsiz, atıf zorunlu) | produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved | Faz 2 |

## Kod bağımlılıkları

| Paket | Lisans |
|---|---|
| three (gökyüzü ve kademeli gölge eklentileri dahil) | MIT |
| @dimforge/rapier3d-compat (fizik motoru) | Apache-2.0 |
| geotiff (yalnızca harita derleme aracı; yükseklik dosyasını okur) | MIT |
| vite, vitest, typescript, playwright (yalnızca geliştirme) | MIT / Apache-2.0 |
