import { defineConfig } from 'vite';

// The quiz server serves the built page from dist/.
export default defineConfig({
  root: 'client',
  build: { outDir: '../dist', emptyOutDir: true },
});
