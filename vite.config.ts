import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';

const DEFAULT_PORT = 5273;

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, process.cwd(), '');
  const configuredPort = Number(environment.PORT || DEFAULT_PORT);
  const port =
    Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort <= 65_535 ? configuredPort : DEFAULT_PORT;

  return {
    plugins: [tailwindcss(), sveltekit()],
    server: {
      host: '127.0.0.1',
      port,
      // Never silently move Enzyme to another port when the configured one is occupied.
      strictPort: true,
      // Project JSON is mutable application data. Watching it would make every
      // successful command trigger a Vite full-page reload and discard local UI
      // state such as expansion and selection.
      watch: { ignored: ['**/.direnv/**', '**/data/*.json'] }
    },
    preview: { host: '127.0.0.1', port, strictPort: true }
  };
});
