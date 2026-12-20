import { defineConfig } from 'vite';

// Fizik motoru (WebAssembly) paketin içine gömülü geldiği için ana parça büyüktür.
// base './' : oyun, sitenin herhangi bir alt yolunda (ör. GitHub Pages'te /depo-adı/) çalışabilsin.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 6000 },
});
