import { resolve } from 'node:path';
import { defineConfig } from 'vite';

/** Apply's hand (spec 0036): one plain file, put only into the tabs Apply opened. */
export default defineConfig(({ mode }) => ({
  build: {
    outDir: `dist/${mode}`,
    emptyOutDir: false,
    copyPublicDir: false,
    lib: {
      entry: resolve(__dirname, 'src/apply/hand.ts'),
      formats: ['iife'],
      name: 'orvynHand',
      fileName: () => 'hand.js',
    },
  },
}));
