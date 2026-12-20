import { defineConfig } from 'vite';

// base './' : oyun, sitenin herhangi bir alt yolunda (ör. GitHub Pages'te /depo-adı/) çalışabilsin.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
