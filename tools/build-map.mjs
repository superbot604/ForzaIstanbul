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
const footprintFile = join(root, 'data', 'footprints', 'footprints.json');
const FOOTPRINT_INDEX = 'https://minedbuildings.z5.web.core.windows.net/global-buildings/dataset-links.csv';
// Copernicus GLO-30 yükseklik modeli (30 m), bulut için düzenlenmiş GeoTIFF.
const DEM_URL =
  'https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N41_00_E029_00_DEM/Copernicus_DSM_COG_10_N41_00_E029_00_DEM.tif';
const wideDemFile = join(root, 'data', 'backdrop', 'dem.json');
const wideFootprintFile = join(root, 'data', 'backdrop', 'footprints.json');
const bridgeFile = join(root, 'data', 'backdrop', 'bridge.json');
const outDir = join(root, 'public', 'map');
/** Arka planın (uzak arazi, siluet) bölge merkezinden her yöne uzandığı yarıçap, derece olarak. */
const WIDE = { lon: 0.056, lat: 0.043 };
/** Bölge sınırına bu kadar yakın (derece) izlerin hepsi alınır; ötesi seyreltilir. */
const WIDE_NEAR = 0.012;
/** Boğaz Köprüsü'nün OpenStreetMap'teki yolunu içeren küçük pencere. */
const BRIDGE_BBOX = '29.0290,41.0440,29.0400,41.0510';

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
  await fetchFootprints();
  await fetchBackdrop();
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
  let footprints = [];
  try {
    const { rings } = JSON.parse(readFileSync(footprintFile, 'utf8'));
    footprints = rings.map((ring) => ring.map(([lon, lat]) => projection.toWorld(lat, lon)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.warn('Bina izi verisi yok; yalnızca OpenStreetMap binaları derlenecek. `npm run map:footprints` indirir.');
  }
  const backdrop = { footprints: [], bridge: [] };
  try {
    backdrop.dem = JSON.parse(readFileSync(wideDemFile, 'utf8'));
    backdrop.footprints = JSON.parse(readFileSync(wideFootprintFile, 'utf8')).rings.map((ring) => ring.map(([lon, lat]) => projection.toWorld(lat, lon)));
    backdrop.bridge = JSON.parse(readFileSync(bridgeFile, 'utf8')).line.map(([lon, lat]) => projection.toWorld(lat, lon));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.warn('Arka plan verisi eksik; ufuk boş derlenecek. `npm run map:footprints` ve `npm run map:backdrop` indirir.');
  }
  const { manifest, tiles, events, overview, backdrop: backdropFile, traffic } = buildTiles(features, {
    backdrop,
    events: EVENTS,
    footprints,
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
  const trafficText = JSON.stringify(traffic);
  writeFileSync(join(outDir, 'traffic.json'), trafficText);
  console.log(`trafik ağı: ${traffic.nodes} düğüm, ${traffic.links.length} bağ, ${(trafficText.length / 1024).toFixed(0)} kB`);
  const backdropText = JSON.stringify(backdropFile);
  writeFileSync(join(outDir, 'backdrop.json'), backdropText);
  console.log(`arka plan: ${backdropFile.boxes.length / 7} kutu, ${(backdropText.length / 1024).toFixed(0)} kB`);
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

/**
 * Arka plan için geniş bir yükseklik penceresi ve Boğaz Köprüsü'nün ekseni. Pencere 29. boylamın iki
 * yanına düştüğü için iki yükseklik karosundan okunur ve tek ızgarada birleştirilir.
 */
async function fetchBackdrop() {
  const { fromUrl } = await import('geotiff');
  const lat = (REGION.south + REGION.north) / 2;
  const lon = (REGION.west + REGION.east) / 2;
  const box = { west: lon - WIDE.lon, east: lon + WIDE.lon, south: lat - WIDE.lat, north: lat + WIDE.lat };
  // Saniye çözünürlüğünde hedef ızgara; ilk satır kuzeydedir.
  const step = 1 / 3600;
  const width = Math.round((box.east - box.west) / step) + 1;
  const height = Math.round((box.north - box.south) / step) + 1;
  const data = new Array(width * height).fill(0);
  for (let tileLon = Math.floor(box.west); tileLon <= Math.floor(box.east); tileLon++) {
    const name = `Copernicus_DSM_COG_10_N${String(Math.floor(lat)).padStart(2, '0')}_00_E${String(tileLon).padStart(3, '0')}_00_DEM`;
    const image = await (await fromUrl(`https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`)).getImage();
    const [west, south, east, north] = image.getBoundingBox();
    const columns = image.getWidth();
    const rows = image.getHeight();
    const column = (value) => Math.min(columns, Math.max(0, Math.floor(((value - west) / (east - west)) * columns)));
    const row = (value) => Math.min(rows, Math.max(0, Math.floor(((north - value) / (north - south)) * rows)));
    const window = [column(box.west), row(box.north), column(box.east) + 1, row(box.south) + 1];
    if (window[2] <= window[0]) continue;
    const raster = await image.readRasters({ window });
    const values = raster[0];
    for (let j = 0; j < height; j++) {
      const sourceRow = Math.floor(((north - (box.north - j * step)) / (north - south)) * rows) - window[1];
      if (sourceRow < 0 || sourceRow >= raster.height) continue;
      for (let i = 0; i < width; i++) {
        const pointLon = box.west + i * step;
        if (pointLon < west || pointLon >= east) continue;
        const sourceColumn = Math.floor(((pointLon - west) / (east - west)) * columns) - window[0];
        if (sourceColumn < 0 || sourceColumn >= raster.width) continue;
        data[j * width + i] = Math.round(values[sourceRow * raster.width + sourceColumn] * 10) / 10;
      }
    }
  }
  mkdirSync(dirname(wideDemFile), { recursive: true });
  writeFileSync(wideDemFile, JSON.stringify({ ...box, east: box.west + (width - 1) * step, south: box.north - (height - 1) * step, width, height, data }));
  console.log(`arka plan yüksekliği indirildi: ${width} × ${height} nokta`);

  const response = await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${BRIDGE_BBOX}`, {
    headers: { 'User-Agent': 'map-tile-builder/0.1' },
  });
  if (!response.ok) throw new Error(`OpenStreetMap ${response.status} döndürdü (köprü)`);
  const { elements } = await response.json();
  const nodes = new Map(elements.filter((element) => element.type === 'node').map((node) => [node.id, node]));
  const way = elements.find((element) => element.type === 'way' && element.tags?.['bridge:structure'] === 'suspension');
  if (!way) throw new Error('Köprü yolu bulunamadı.');
  const line = way.nodes.map((id) => nodes.get(id)).filter(Boolean).map((node) => [node.lon, node.lat]);
  writeFileSync(bridgeFile, JSON.stringify({ name: way.tags.name, line }));
  console.log(`köprü ekseni indirildi: ${way.tags.name}, ${line.length} nokta`);
}

/**
 * Bölgedeki bina izlerini indirir (Microsoft Global ML Building Footprints, ODbL). Veri dünya karolarına
 * bölünmüştür; bölgeyi içeren karo indirilir ve yalnızca bölgeye düşen izler saklanır.
 */
async function fetchFootprints() {
  const { createGunzip } = await import('node:zlib');
  const { createInterface } = await import('node:readline');
  const { Readable } = await import('node:stream');
  const lat = (REGION.south + REGION.north) / 2;
  const lon = (REGION.west + REGION.east) / 2;
  // Bing karo anahtarı, 9. düzey.
  const level = 9;
  const tileX = Math.floor(((lon + 180) / 360) * 2 ** level);
  const sin = Math.sin((lat * Math.PI) / 180);
  const tileY = Math.floor((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** level);
  let quadkey = '';
  for (let i = level; i > 0; i--) {
    const mask = 1 << (i - 1);
    quadkey += (tileX & mask ? 1 : 0) + (tileY & mask ? 2 : 0);
  }
  const links = await (await fetch(FOOTPRINT_INDEX)).text();
  const row = links.split('\n').find((line) => line.split(',')[1] === quadkey);
  if (!row) throw new Error(`Bina izi verisinde ${quadkey} karosu yok.`);
  const response = await fetch(row.split(',')[2]);
  if (!response.ok || !response.body) throw new Error(`Bina izi verisi ${response.status} döndürdü.`);
  const PAD = 0.002;
  const rings = [];
  const wide = [];
  let wideCount = 0;
  const centerLat = (REGION.south + REGION.north) / 2;
  const centerLon = (REGION.west + REGION.east) / 2;
  const lines = createInterface({ input: Readable.fromWeb(response.body).pipe(createGunzip()) });
  for await (const line of lines) {
    let ring;
    try {
      ring = JSON.parse(line).geometry?.coordinates?.[0];
    } catch {
      continue;
    }
    if (!ring || ring.length < 4) continue;
    const [first, second] = ring[0];
    if (Math.abs(first - centerLon) > WIDE.lon || Math.abs(second - centerLat) > WIDE.lat) continue;
    // Son nokta ilkini yineler; saklanmaz. Yedi basamak santimetre düzeyidir.
    const rounded = ring.slice(0, -1).map(([x, y]) => [Math.round(x * 1e7) / 1e7, Math.round(y * 1e7) / 1e7]);
    const inside = first >= REGION.west && first <= REGION.east && second >= REGION.south && second <= REGION.north;
    if (!(first < REGION.west - PAD || first > REGION.east + PAD || second < REGION.south - PAD || second > REGION.north + PAD)) rings.push(rounded);
    if (inside) continue;
    // Arka plan: bölgenin yakın çevresi eksiksiz, uzağı seyreltilmiş (her üç izden biri) alınır.
    const near =
      first > REGION.west - WIDE_NEAR && first < REGION.east + WIDE_NEAR && second > REGION.south - WIDE_NEAR && second < REGION.north + WIDE_NEAR;
    if (near || wideCount++ % 3 === 0) wide.push(rounded);
  }
  mkdirSync(dirname(wideFootprintFile), { recursive: true });
  writeFileSync(wideFootprintFile, JSON.stringify({ rings: wide }));
  console.log(`arka plan izleri: ${wide.length} iz`);
  mkdirSync(dirname(footprintFile), { recursive: true });
  writeFileSync(footprintFile, JSON.stringify({ fetched: new Date().toISOString().slice(0, 10), rings }));
  console.log(`bina izleri indirildi: ${rings.length} iz`);
}

const command = process.argv[2];
if (command === 'fetch') await fetchRaw();
else if (command === 'dem') await fetchDem();
else if (command === 'footprints') await fetchFootprints();
else if (command === 'backdrop') await fetchBackdrop();
else if (command === 'build') build();
else {
  console.error('Kullanım: node tools/build-map.mjs fetch | build');
  process.exit(1);
}
