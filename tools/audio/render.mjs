// Ses denetimi: örnek bir sürüşü tarayıcının çevrimdışı ses bağlamında çalar ve WAV olarak yazar.
// Kullanım: node tools/audio/render.mjs [çıktı.wav]
// CHROMIUM_PATH verilirse o tarayıcı kullanılır.
// Oyunun kendi ses ağı (src/audio/carGraph.ts), ses modeli ve sürüş fiziği kullanılır; girdiler yazılı bir senaryodur.
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const out = process.argv[2] ?? 'ses-denetimi.wav';
const server = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const { port } = server.httpServer.address();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error(String(error)));
  await page.goto(`http://127.0.0.1:${port}/tools/audio/render.html`);
  await page.waitForFunction(() => globalThis.rendered !== undefined, null, { timeout: 120_000 });
  const { wav, marks, log, error } = await page.evaluate(() => globalThis.rendered);
  if (error) throw new Error(error);
  writeFileSync(out, Buffer.from(wav, 'base64'));
  // Adım adım devir, vites ve kayma kaydı: ölçüm için.
  writeFileSync(out.replace(/\.wav$/, '') + '.csv', log);
  console.log(`${out} yazıldı`);
  for (const mark of marks) console.log(mark);
} finally {
  await browser.close();
  await server.close();
}
