// Duman testi: derlenmiş oyunu açar ve iki çizim yolunda da kare çizildiğini doğrular.
// Kullanım: npm run build && npm run smoke
// CHROMIUM_PATH verilirse o tarayıcı kullanılır; SMOKE_SHOTS=klasör ekran görüntüsü kaydeder.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const shotsDir = process.env.SMOKE_SHOTS;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' });
const base = server.resolvedUrls?.local[0];
if (!base) throw new Error('Önizleme sunucusu adres vermedi.');

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  // Ekran kartı olmayan makinelerde (CI) yazılımsal çizim ve WebGPU denemesi.
  args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});

const cases = [
  { name: 'otomatik', query: '', expect: null, tiles: true },
  { name: 'webgl-zorla', query: '?renderer=webgl', expect: 'webgl2', tiles: true },
  // Etkinlik: rakipli yarış geri sayımdan sonra başlıyor, rakipler sahnede mi.
  { name: 'etkinlik', query: '?renderer=webgl&quality=low&event=inis', expect: 'webgl2', tiles: true, event: 'inis', rivals: 4 },
  { name: 'test-pisti', query: '?renderer=webgl&world=test', expect: 'webgl2', tiles: false },
  // Yüksek kalite: ortam gölgelemesi ve bloom hattı kurulup kare çiziyor mu.
  { name: 'yuksek-kalite', query: '?renderer=webgl&world=test&quality=high', expect: 'webgl2', tiles: false, quality: 'high' },
];

let failed = false;
try {
  for (const testCase of cases) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });

    try {
      await page.goto(base + testCase.query);

      // Oyun hazır olana ve döngü ilerleyene kadar bekle. WebGPU cihazı kaybolursa oyun
      // sayfayı WebGL 2 yolunda yeniden açar; bu yüzden bekleme birkaç kez denenir.
      let state = null;
      for (let attempt = 0; attempt < 4 && !state; attempt++) {
        try {
          await page.waitForFunction(() => window.__race?.ready || window.__race?.error, null, { timeout: 120_000 });
          const first = await page.evaluate(() => ({ ...window.__race }));
          if (first.error) throw new Error(first.error);
          // Başlangıç sayıları sayfanın içinde tutulur: cihaz kaybında sayfa yeniden açılırsa sayaçlar
          // sıfırlanır ve yeni sayfa kendi başlangıcından sayar. Eski sayfanın sayılarıyla beklemek,
          // yavaş makinede süreyi doldurur.
          await page.waitForFunction(
            () => {
              const race = window.__race;
              if (!race?.ready) return false;
              window.__smokeStart ??= { frames: race.frames, steps: race.steps };
              return race.frames >= window.__smokeStart.frames + 30 && race.steps > window.__smokeStart.steps;
            },
            null,
            { timeout: 120_000 },
          );
          state = await page.evaluate(() => ({ ...window.__race }));
        } catch (error) {
          if (!/context was destroyed|navigation/i.test(error.message)) throw error;
        }
      }
      if (!state) throw new Error('oyun yeniden yüklemeler arasında hazır duruma gelmedi');

      if (testCase.expect && state.backend !== testCase.expect) {
        throw new Error(`beklenen çizim yolu ${testCase.expect}, gelen ${state.backend}`);
      }

      if (testCase.quality && state.quality !== testCase.quality) {
        throw new Error(`beklenen kalite ${testCase.quality}, gelen ${state.quality}`);
      }

      // Şehirde harita karoları yüklenmiş olmalı.
      if (testCase.tiles && !(state.tiles > 0)) throw new Error('harita karosu yüklenmedi');

      // Etkinlik: geri sayım biter, süre işlemeye başlar.
      if (testCase.event) {
        await page.waitForFunction(() => window.__race.event?.phase === 'running', null, { timeout: 120_000 });
        const event = await page.evaluate(() => window.__race.event);
        if (event.id !== testCase.event) throw new Error(`beklenen etkinlik ${testCase.event}, gelen ${event.id}`);
        const rivals = await page.evaluate(() => window.__race.rivals);
        if (testCase.rivals !== undefined && rivals !== testCase.rivals) throw new Error(`beklenen rakip ${testCase.rivals}, gelen ${rivals}`);
      }

      // Trafik: serbest dolaşımda yollara sivil araçlar çıkar, etkinlik sırasında yollar boştur.
      if (testCase.tiles && !testCase.event) {
        await page.waitForFunction(() => window.__race.traffic > 0, null, { timeout: 120_000 });
      } else if (testCase.event) {
        const traffic = await page.evaluate(() => window.__race.traffic);
        if (traffic !== 0) throw new Error(`etkinlik sırasında yolda ${traffic} trafik aracı var`);
      }

      // Sürüş: gaza basılınca araç hızlanmalı.
      await page.keyboard.down('KeyW');
      await page.waitForFunction(() => window.__race.speedKmh > 15, null, { timeout: 120_000 });
      await page.keyboard.up('KeyW');
      const speed = await page.evaluate(() => window.__race.speedKmh);

      // Ses: ilk tuştan sonra kayıtlar indirilip çözülmüş olmalı.
      await page.waitForFunction(() => ['hazir', 'hata'].includes(window.__race.audio), null, { timeout: 60_000 });
      const audio = await page.evaluate(() => window.__race.audio);
      if (audio !== 'hazir') throw new Error('ses kayıtları yüklenemedi');

      // Kurtarma: şehirde R aracı en yakın yola, durmuş halde koyar.
      if (testCase.tiles) {
        await page.keyboard.down('KeyR');
        await page.waitForFunction(() => window.__race.speedKmh < 5, null, { timeout: 120_000 });
        await page.keyboard.up('KeyR');
        const height = await page.evaluate(() => window.__race.height);
        if (!(height > 1)) throw new Error(`kurtarılan araç yolda değil (yükseklik ${height.toFixed(1)} m)`);
      }

      // Görüntünün gerçekten çizildiğini doğrula: sahne tek renk (boş) olmamalı.
      // Ekrandaki tuval yerine ara belleğe çizilip okunur, çünkü ekran kartı olmayan
      // makinelerde WebGPU tuvali geri okunamıyor.
      const colors = await page.evaluate(() => window.__race.probe());
      if (colors < 4) throw new Error(`sahne boş çiziliyor (${colors} farklı renk)`);

      // Cihaz kaybı sırasında tarayıcının kendi attığı hatalar yedeğe düşmenin parçasıdır.
      const real = state.fellBack ? errors.filter((text) => !/Instance dropped|Instance reference/.test(text)) : errors;
      if (real.length) throw new Error(`konsol hataları: ${real.join(' | ')}`);
      if (shotsDir) await page.screenshot({ path: join(shotsDir, `${testCase.name}.png`) });

      const note = state.fellBack ? ' (WebGPU cihazı kayboldu, WebGL 2 yedeğine düşüldü)' : '';
      console.log(`GEÇTİ  ${testCase.name}: çizim yolu ${state.backend}${note}, ${state.frames} kare, ${state.steps} adım, ${colors} renk, gazla ${speed.toFixed(0)} km/sa, ${state.tiles} karo`);
    } catch (error) {
      failed = true;
      console.error(`KALDI  ${testCase.name}: ${error.message}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}

process.exit(failed ? 1 : 0);
