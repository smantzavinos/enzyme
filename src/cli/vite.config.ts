import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: { alias: { $lib: fileURLToPath(new URL('../lib', import.meta.url)) } },
  build: {
    ssr: 'src/cli/main.ts',
    outDir: 'build',
    emptyOutDir: false,
    target: 'node22',
    sourcemap: false,
    rollupOptions: {
      external: [/^node:/, 'ajv', /^ajv\//, 'ajv-formats', './handler.js'],
      output: {
        format: 'es',
        entryFileNames: 'cli.js',
        banner: '#!/usr/bin/env node'
      }
    }
  }
});
