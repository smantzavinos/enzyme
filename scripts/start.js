import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

// Vite loads these files during development. Adapter-node reads process.env at
// runtime, so load the same local configuration before importing the server.
// Existing shell variables retain precedence; .env.local precedes .env.
for (const path of ['.env.local', '.env']) {
  if (existsSync(path)) loadEnvFile(path);
}

// Enzyme is deliberately local-only; do not honor an ambient HOST. Keep the
// development and production defaults aligned while allowing an explicit port.
process.env.HOST = '127.0.0.1';
process.env.PORT ||= '5273';
await import('../build/index.js');
