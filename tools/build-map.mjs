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

  const features = extractFeatures(elements, projection);
  const { manifest, tiles } = buildTiles(features, {
    name: REGION.name,
    origin,
    region: { minX, minZ, maxX, maxZ },
    dataDate,
    spawnRoad: REGION.spawnRoad,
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

  const count = (pick) => [...tiles.values()].reduce((sum, tile) => sum + pick(tile).length, 0);
  console.log(
    `${tiles.size} karo, ${(bytes / 1024).toFixed(0)} kB: ${count((t) => t.roads)} yol parçası, ` +
      `${count((t) => t.buildings)} bina, ${count((t) => t.areas)} alan, ${count((t) => t.barriers)} bariyer`,
  );
  console.log(`başlangıç: x ${manifest.spawn.x}, z ${manifest.spawn.z}, yön ${manifest.spawn.yaw} rad`);
}

const command = process.argv[2];
if (command === 'fetch') await fetchRaw();
else if (command === 'build') build();
else {
  console.error('Kullanım: node tools/build-map.mjs fetch | build');
  process.exit(1);
}
