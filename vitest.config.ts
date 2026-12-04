import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [sveltekit()],
  resolve: { conditions: ['browser'] },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup/jsdom.ts'],
    // The HTML export embeds this CSS as text; do not replace its ?raw import with a CSS stub.
    css: { include: [/\.export-viewer\/viewer\.css/] }
  }
});
