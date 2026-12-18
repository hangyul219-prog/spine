// The web player as one script, built before the editor so the editor can put it inside exported pages.
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'player-dist',
    emptyOutDir: true,
    lib: { entry: 'src/player/main.ts', formats: ['iife'], name: 'SpineStudioPlayer', fileName: () => 'player.js' },
  },
});
