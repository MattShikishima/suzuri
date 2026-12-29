import { defineConfig } from 'vite';

// The quiz server serves the built page from dist/.
export default defineConfig({
  root: 'client',
  envDir: '..',
  build: { outDir: '../dist', emptyOutDir: true },
});
