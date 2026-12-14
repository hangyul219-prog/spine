import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { renameSync } from 'node:fs';

export default defineConfig({
  plugins: [
    viteSingleFile(),
    { name: 'rename-output', closeBundle() { try { renameSync('dist/index.html', 'dist/스파인스튜디오.html'); } catch {} } },
  ],
  test: { environment: 'node' },
} as any);
