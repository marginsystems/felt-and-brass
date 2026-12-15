import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5201,
    strictPort: true,
  },
  preview: {
    port: 5201,
    strictPort: true,
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
});
