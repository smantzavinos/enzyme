import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

/** Keep the offline bundle honest: no app transport, server code, or external chunks. */
function offlineBoundary(): Plugin {
  return {
    name: 'enzyme-offline-boundary',
    generateBundle(_options, bundle) {
      for (const id of this.getModuleIds()) {
        if (
          id.includes('/lib/server/') ||
          id.includes('/lib/browser-application.') ||
          id.includes('/@sveltejs/kit/') ||
          id.includes('$app/')
        )
          this.error(`Offline viewer imported a live-app dependency: ${id}`);
      }
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk' && (output.imports.length || output.dynamicImports.length))
          this.error('Offline viewer must be one self-contained script.');
        if (output.type === 'asset' && output.fileName !== 'viewer.css')
          this.error(`Offline viewer asset was not inlined: ${output.fileName}`);
      }
    }
  };
}

export default defineConfig({
  plugins: [tailwindcss(), svelte({ configFile: false, compilerOptions: { runes: true } }), offlineBoundary()],
  resolve: { alias: { $lib: fileURLToPath(new URL('../lib', import.meta.url)) } },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: '.export-viewer',
    emptyOutDir: true,
    sourcemap: false,
    assetsInlineLimit: Infinity,
    lib: {
      entry: 'src/viewer/main.ts',
      name: 'EnzymeViewer',
      formats: ['iife'],
      fileName: () => 'viewer.js',
      cssFileName: 'viewer'
    },
    rollupOptions: { output: { inlineDynamicImports: true } }
  }
});
