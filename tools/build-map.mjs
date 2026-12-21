// Harita derleme aracı: OpenStreetMap verisini oyunun okuduğu 256 m'lik karolara çevirir.
//
//   npm run map:fetch   pilot bölgenin ham verisini indirir (data/osm/, depoya girmez)
//   npm run map:build   ham veriden public/map/ altına karoları yazar
//
// Tarayıcı ham veriyi hiç görmez; yalnızca buradan çıkan karoları indirir.
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProjection } from '../src/map/projection.ts';
import { extractFeatures } from '../src/map/build/osm.ts';
import { buildTiles } from '../src/map/build/tiles.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rawDir = join(root, 'data', 'osm');
const demFile = join(root, 'data', 'dem', 'dem.json');
// Copernicus GLO-30 yükseklik modeli (30 m), bulut için düzenlenmiş GeoTIFF.
const DEM_URL =
  'https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N41_00_E029_00_DEM/Copernicus_DSM_COG_10_N41_00_E029_00_DEM.tif';
const outDir = join(root, 'public', 'map');

/** Pilot bölge: Beşiktaş–Ortaköy sahil hattı. */
const REGION = {
  name: 'Beşiktaş–Ortaköy',
  west: 29.002,
  east: 29.028,
  south: 41.039,
  north: 41.057,
  spawnRoad: 'Çırağan Caddesi',
};
/**
 * Pilot bölgenin etkinlikleri. Duraklar dünya koordinatındadır (m; +X doğu, +Z güney) ve en yakın
 * yol düğümüne oturtulur; aradaki rota yol ağında bulunur.
 */
const EVENTS = [
  // Bitişler bölge sınırından en az 150 m içeridedir: çizgiyi hızla geçen araç haritanın dışına çıkmasın.
  { id: 'sahil', name: 'Sahil Yolu', kind: 'trial', stops: [[-1000, 745], [-525, 600], [815, -21], [930, -75]] },
  { id: 'barbaros', name: 'Barbaros Tırmanışı', kind: 'trial', pace: 0.9, stops: [[-520, 620], [-650, -820]] },
  { id: 'palanga', name: 'Palanga Yokuşu', kind: 'trial', pace: 0.8, stops: [[775, -55], [-300, -800]] },
  // Rakipli yarışlar.
  { id: 'dereboyu', name: 'Dereboyu Sprinti', kind: 'sprint', stops: [[680, -633], [800, -90]] },
  { id: 'inis', name: 'Bulvar İnişi', kind: 'sprint', stops: [[-498, -622], [-563, -228], [-620, 242], [-560, 520]] },
  { id: 'besiktas', name: 'Beşiktaş Turu', kind: 'circuit', laps: 3, stops: [[-620, 242], [-563, -228], [-924, -200], [-1084, -156], [-956, 497], [-825, 683], [-620, 242]] },
  // Hız noktaları: duraklar yaklaşma yolunu verir, kapı son durakta durur. Hedefler km/sa.
  { id: 'hiz-ciragan', name: 'Çırağan Düzlüğü', kind: 'speed', stops: [[-300, 480], [150, 330]], targets: [170, 140, 110] },
  { id: 'hiz-barbaros', name: 'Barbaros İnişi', kind: 'speed', stops: [[-600, -500], [-560, 100]], targets: [190, 160, 130] },
  { id: 'hiz-viyaduk', name: 'Viyadük', kind: 'speed', stops: [[500, -600], [830, -680]], targets: [210, 180, 150] },
];
// OpenStreetMap API'si tek istekte en çok 50.000 düğüm verir; bölge küçük parçalara bölünür.
const GRID = 4;

async function fetchRaw() {
  mkdirSync(rawDir, { recursive: true });
  for (let row = 0; row < GRID; row++) {
    for (let column = 0; column < GRID; column++) {
      const west = REGION.west + ((REGION.east - REGION.west) * column) / GRID;
      const east = REGION.west + ((REGION.east - REGION.west) * (column + 1)) / GRID;
      const south = REGION.south + ((REGION.north - REGION.south) * row) / GRID;
      const north = REGION.south + ((REGION.north - REGION.south) * (row + 1)) / GRID;
      const bbox = [west, south, east, north].map((value) => value.toFixed(6)).join(',');
      const response = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${bbox}`, {
        headers: { 'User-Agent': 'map-tile-builder/0.1' },
      });
      if (!response.ok) throw new Error(`OpenStreetMap ${response.status} döndürdü (${bbox})`);
      writeFileSync(join(rawDir, `${row}_${column}.json`), await response.text());
      console.log(`indirildi ${row}_${column}`);
      // Sunucuyu yormamak için istekler arasında bekle.
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  writeFileSync(join(rawDir, 'fetched.txt'), new Date().toISOString().slice(0, 10));
  await fetchDem();
}

/** Bölgeyi payıyla kaplayan yükseklik penceresini indirir; dosyanın yalnızca gereken kısmı okunur. */
async function fetchDem() {
  const { fromUrl } = await import('geotiff');
  const image = await (await fromUrl(DEM_URL)).getImage();
  const [west, south, east, north] = image.getBoundingBox();
  const width = image.getWidth();
  const height = image.getHeight();
  // Karolar bölge sınırından taşar; pay bunu ve yumuşatmayı karşılar.
  const PAD = 0.006;
  const column = (lon) => Math.min(width, Math.max(0, Math.floor(((lon - west) / (east - west)) * width)));
  const row = (lat) => Math.min(height, Math.max(0, Math.floor(((north - lat) / (north - south)) * height)));
  const window = [column(REGION.west - PAD), row(REGION.north + PAD), column(REGION.east + PAD) + 1, row(REGION.south - PAD) + 1];
  const raster = await image.readRasters({ window });
  const dem = {
    west: west + (window[0] / width) * (east - west),
    east: west + (window[2] / width) * (east - west),
    north: north - (window[1] / height) * (north - south),
    south: north - (window[3] / height) * (north - south),
    width: raster.width,
    height: raster.height,
    data: Array.from(raster[0], (value) => Math.round(value * 100) / 100),
  };
  mkdirSync(dirname(demFile), { recursive: true });
  writeFileSync(demFile, JSON.stringify(dem));
  console.log(`yükseklik indirildi: ${dem.width} × ${dem.height} nokta`);
}

function build() {
  let files;
  try {
    files = readdirSync(rawDir).filter((file) => file.endsWith('.json')).sort();
  } catch {
    files = [];
  }
  if (files.length === 0) throw new Error('Ham veri yok. Önce `npm run map:fetch` çalıştırın.');

  // Parçalar örtüşür; aynı öğe bir kez alınır.
  const seen = new Set();
  const elements = [];
  for (const file of files) {
    for (const element of JSON.parse(readFileSync(join(rawDir, file), 'utf8')).elements) {
      const key = element.type[0] + element.id;
      if (seen.has(key)) continue;
      seen.add(key);
      elements.push(element);
    }
  }

  const origin = { lat: (REGION.south + REGION.north) / 2, lon: (REGION.west + REGION.east) / 2 };
  const projection = createProjection(origin);
  const [minX, maxZ] = projection.toWorld(REGION.south, REGION.west);
  const [maxX, minZ] = projection.toWorld(REGION.north, REGION.east);
  let dataDate;
  try {
    dataDate = readFileSync(join(rawDir, 'fetched.txt'), 'utf8').trim();
  } catch {
    dataDate = statSync(join(rawDir, files[0])).mtime.toISOString().slice(0, 10);
  }

  let dem;
  try {
    dem = JSON.parse(readFileSync(demFile, 'utf8'));
  } catch {
    console.warn('Yükseklik verisi yok; zemin düz derlenecek. `npm run map:fetch` ikisini de indirir.');
  }

  const features = extractFeatures(elements, projection);
  const { manifest, tiles, events, overview } = buildTiles(features, {
    events: EVENTS,
    name: REGION.name,
    origin,
    region: { minX, minZ, maxX, maxZ },
    dataDate,
    spawnRoad: REGION.spawnRoad,
    dem,
  });

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  let bytes = 0;
  for (const [key, tile] of tiles) {
    const text = JSON.stringify(tile);
    bytes += text.length;
    writeFileSync(join(outDir, `${key}.json`), text);
  }
  writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
  writeFileSync(join(outDir, 'events.json'), JSON.stringify(events));
  writeFileSync(join(outDir, 'roads.json'), JSON.stringify(overview));
  for (const event of events.events) {
    console.log(
      event.kind === 'speed'
        ? `hız noktası: ${event.name}, x ${event.start.x}, z ${event.start.z}, hedefler ${event.targets.join(' / ')} km/sa`
        : `${event.kind}: ${event.name}, ${event.length} m, ${event.gates.length} kapı, hedefler ${event.targets.join(' / ')} s`,
    );
  }

  const count = (pick) => [...tiles.values()].reduce((sum, tile) => sum + pick(tile).length, 0);
  console.log(
    `${tiles.size} karo, ${(bytes / 1024).toFixed(0)} kB: ${count((t) => t.roads)} yol parçası, ` +
      `${count((t) => t.buildings)} bina, ${count((t) => t.areas)} alan, ${count((t) => t.barriers)} bariyer`,
  );
  console.log(`başlangıç: x ${manifest.spawn.x}, y ${manifest.spawn.y}, z ${manifest.spawn.z}, yön ${manifest.spawn.yaw} rad`);
}

const command = process.argv[2];
if (command === 'fetch') await fetchRaw();
else if (command === 'dem') await fetchDem();
else if (command === 'build') build();
else {
  console.error('Kullanım: node tools/build-map.mjs fetch | build');
  process.exit(1);
}
