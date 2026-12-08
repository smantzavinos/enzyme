import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { basename, dirname, join, resolve } from 'node:path';
import viewerCss from '../../.export-viewer/viewer.css?raw';
import viewerJavascript from '../../.export-viewer/viewer.js?raw';
import { renderExportHtml, serializeExportSnapshot } from '$lib/export-html';
import {
  EXPORT_FORMAT_VERSION,
  EXPORT_VALIDATION_LIMITS,
  EXPORT_VIEWER_VERSION,
  MAX_EXPORT_JSON_BYTES,
  type ExportSnapshot
} from '$lib/export-snapshot';
import { isManagedProjectFilename } from '$lib/project-management';
import { validateProject } from '$lib/validation';
import {
  applyWorkspaceEnv,
  DEFAULT_PROJECT_FILENAME,
  DEFAULT_SERVER_PORT,
  discoverWorkspace,
  resolveContainedPath,
  SERVER_STATE_FILENAME,
  WORKSPACE_CONFIG_FILENAME,
  WORKSPACE_DIR_NAME,
  type EnzymeWorkspaceConfig
} from '$lib/server/workspace-config';
import type { WbsProject } from '$lib/wbs';

const CLI_VERSION = '0.2.0';

const HELP_TEXT = `Enzyme — local-first WBS planning & GitHub execution

Usage:
  enzyme [start] [options]          Start the local loopback web app (127.0.0.1)
  enzyme init [options]             Scaffold .enzyme/config.json, .gitignore, and a starter plan
  enzyme validate [files...]        Validate repo WBS plans against schema v2 and schedule rules
  enzyme export <plan> [-o <file>]  Generate a standalone offline HTML snapshot

Options (start):
  --dir <path>                      Explicit directory containing project *.json files
  --port <number|auto>              Loopback port (default: .enzyme/config.json port, $PORT, or 5273)
  --open                            Open the running URL in your default browser
  --use-gh-token                    Fall back to \`gh auth token\` if ENZYME_GITHUB_TOKEN is unset

Options (init):
  --dir <path>                      Target repository root (default: nearest git root or cwd)
  --data-dir <rel-path>             Relative directory for plan JSON files (default: .enzyme)
  --project <name.json>             Default project filename (default: project.json)
  --title <title>                   Initial project title
  --port <number|auto>              Default port stored in .enzyme/config.json
  --force                           Overwrite existing .enzyme/config.json if present

Options (validate / export):
  --dir <path>                      Explicit data directory
  -o, --out <file>                  Output HTML path for \`enzyme export\`

General:
  -h, --help                        Show this help text
  -v, --version                     Show Enzyme version

Environment & secret precedence (first defined wins):
  1. Ambient environment (e.g. direnv / shell ENZYME_GITHUB_TOKEN)
  2. .enzyme/.env.local  (gitignored, repo-specific override)
  3. .env.local / .env   (repo root)
  4. ~/.config/enzyme/env (user-global secrets shared across repos)
`;

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const args = [...argv];
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === '-h' || token === '--help') {
      flags.help = true;
    } else if (token === '-v' || token === '--version') {
      flags.version = true;
    } else if (token === '--open' || token === '--force' || token === '--use-gh-token') {
      flags[token.slice(2)] = true;
    } else if (token === '-o' || token === '--out') {
      const next = args[++i];
      if (!next) throw new Error(`${token} requires a file path.`);
      flags.out = next;
    } else if (
      token === '--dir' ||
      token === '--data-dir' ||
      token === '--project' ||
      token === '--title' ||
      token === '--port'
    ) {
      const next = args[++i];
      if (!next) throw new Error(`${token} requires a value.`);
      flags[token.slice(2)] = next;
    } else if (token.startsWith('--') && token.includes('=')) {
      const eq = token.indexOf('=');
      flags[token.slice(2, eq)] = token.slice(eq + 1);
    } else if (token.startsWith('-')) {
      throw new Error(`Unknown option: ${token}`);
    } else {
      positionals.push(token);
    }
  }

  const first = positionals[0];
  const knownCommands = new Set(['start', 'init', 'validate', 'export', 'help']);
  if (first && knownCommands.has(first)) {
    return { command: first, positionals: positionals.slice(1), flags };
  }
  return { command: 'start', positionals, flags };
}

function parsePortOption(raw: string): number | 'auto' {
  const trimmed = raw.trim();
  if (trimmed === 'auto') return 'auto';
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid port “${raw}”. Use an integer from 1 to 65535, or "auto".`);
  }
  return parsed;
}

function stringFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const value = flags[key];
  return typeof value === 'string' ? value : undefined;
}

function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.unref();
  } catch {
    // Non-fatal: URL is already printed to stdout.
  }
}

function tryLoadGhAuthToken(): string | undefined {
  try {
    const token = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2_000
    }).trim();
    return token || undefined;
  } catch {
    return undefined;
  }
}

function createStarterProject(title: string): WbsProject {
  const today = new Date().toISOString().slice(0, 10);
  return {
    $schema: 'urn:enzyme:schema:wbs:2',
    schemaVersion: 2,
    projectId: randomUUID(),
    title: title.trim() || 'Project Plan',
    schedule: {
      startDate: today,
      workingWeekdays: [1, 2, 3, 4, 5],
      nonWorkingDates: []
    },
    people: [],
    items: []
  };
}

function runInit(flags: Record<string, string | boolean>): number {
  const baseDir = stringFlag(flags, 'dir') ? resolve(process.cwd(), stringFlag(flags, 'dir')!) : process.cwd();
  const discovered = discoverWorkspace(baseDir);
  const repoRoot = stringFlag(flags, 'dir') ? baseDir : discovered.repoRoot;
  const enzymeDir = join(repoRoot, WORKSPACE_DIR_NAME);
  const configPath = join(enzymeDir, WORKSPACE_CONFIG_FILENAME);
  const gitignorePath = join(enzymeDir, '.gitignore');
  const force = flags.force === true;

  const relDataDir = stringFlag(flags, 'data-dir')?.trim() ?? WORKSPACE_DIR_NAME;
  const contained = resolveContainedPath(repoRoot, relDataDir);
  if (!contained.ok) throw new Error(contained.error);

  const projectFilename = stringFlag(flags, 'project')?.trim() ?? DEFAULT_PROJECT_FILENAME;
  if (!isManagedProjectFilename(projectFilename)) {
    throw new Error(`Invalid project filename “${projectFilename}”. Use a safe .json name (not config.json).`);
  }

  const rawPort = stringFlag(flags, 'port');
  const port = rawPort !== undefined ? parsePortOption(rawPort) : undefined;

  const config: EnzymeWorkspaceConfig = {
    dataDir: relDataDir,
    defaultProject: projectFilename,
    ...(port !== undefined ? { port } : {})
  };

  mkdirSync(enzymeDir, { recursive: true });
  mkdirSync(contained.path, { recursive: true });

  if (!existsSync(configPath) || force) {
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${configPath}`);
  } else {
    console.log(`Kept existing ${configPath} (use --force to overwrite)`);
  }

  const gitignoreContent = `# Enzyme local secrets and runtime state (never commit)\n.env.local\n${SERVER_STATE_FILENAME}\n*.tmp\n`;
  if (!existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, gitignoreContent, 'utf8');
    console.log(`Wrote ${gitignorePath}`);
  }

  const projectPath = join(contained.path, projectFilename);
  if (!existsSync(projectPath)) {
    const title = stringFlag(flags, 'title')?.trim() || basename(repoRoot) || 'Project Plan';
    const starter = createStarterProject(title);
    writeFileSync(projectPath, `${JSON.stringify(starter, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${projectPath}`);
  } else {
    console.log(`Kept existing ${projectPath}`);
  }

  console.log('\nNext steps:');
  console.log('  1. Put ENZYME_GITHUB_TOKEN=... in ~/.config/enzyme/env (or .enzyme/.env.local)');
  console.log('  2. Run `enzyme` to start the local planning UI');
  return 0;
}

function runValidate(positionals: readonly string[], flags: Record<string, string | boolean>): number {
  const files: string[] = [];
  if (positionals.length > 0) {
    for (const arg of positionals) files.push(resolve(process.cwd(), arg));
  } else {
    const workspace = discoverWorkspace(process.cwd(), {
      explicitDir: stringFlag(flags, 'dir'),
      allowRepoDataFallback: true
    });
    if (workspace.configPath) {
      console.log(`✓ ${workspace.configPath}`);
    }
    if (!existsSync(workspace.dataDir)) {
      console.error(`✗ Data directory does not exist: ${workspace.dataDir}`);
      return 1;
    }
    const entries = readdirSync(workspace.dataDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && isManagedProjectFilename(entry.name))
      .map((entry) => join(workspace.dataDir, entry.name))
      .sort((a, b) => a.localeCompare(b));
    files.push(...entries);
  }

  if (!files.length) {
    console.error('No Enzyme project *.json files found to validate.');
    return 1;
  }

  let failed = 0;
  for (const filePath of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    } catch (error) {
      console.error(`✗ ${filePath}: Invalid JSON (${error instanceof Error ? error.message : String(error)})`);
      failed += 1;
      continue;
    }
    const result = validateProject(parsed);
    if (!result.ok) {
      console.error(`✗ ${filePath}`);
      for (const message of result.errors) console.error(`  - ${message}`);
      failed += 1;
    } else {
      console.log(`✓ ${filePath} (${result.value.title})`);
    }
  }

  return failed > 0 ? 1 : 0;
}

function runExport(positionals: readonly string[], flags: Record<string, string | boolean>): number {
  const inputArg = positionals[0];
  if (!inputArg) {
    throw new Error('Usage: enzyme export <plan.json> [-o <out.html>]');
  }

  let sourcePath = resolve(process.cwd(), inputArg);
  if (!existsSync(sourcePath)) {
    const workspace = discoverWorkspace(process.cwd(), {
      explicitDir: stringFlag(flags, 'dir'),
      allowRepoDataFallback: true
    });
    const inDataDir = join(workspace.dataDir, inputArg);
    if (existsSync(inDataDir)) sourcePath = inDataDir;
  }
  if (!existsSync(sourcePath)) {
    throw new Error(`Project file not found: ${inputArg}`);
  }

  const rawText = readFileSync(sourcePath, 'utf8');
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch (error) {
    throw new Error(`Invalid JSON in ${sourcePath}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error
    });
  }

  const validated = validateProject(rawJson, EXPORT_VALIDATION_LIMITS);
  if (!validated.ok) {
    throw new Error(`Project failed export validation:\n${validated.errors.map((e) => `  - ${e}`).join('\n')}`);
  }

  const revision = `sha256:${createHash('sha256').update(JSON.stringify(validated.value)).digest('hex')}`;
  const snapshot: ExportSnapshot = {
    formatVersion: EXPORT_FORMAT_VERSION,
    viewerVersion: EXPORT_VIEWER_VERSION,
    exportedAt: new Date().toISOString(),
    revision,
    project: validated.value
  };
  if (new TextEncoder().encode(serializeExportSnapshot(snapshot)).byteLength > MAX_EXPORT_JSON_BYTES) {
    throw new Error('The serialized snapshot exceeds the 5 MB export limit.');
  }

  const html = renderExportHtml(snapshot, { javascript: viewerJavascript, css: viewerCss });
  const defaultOut = resolve(process.cwd(), `${basename(sourcePath).replace(/\.json$/i, '')}-plan.html`);
  const outPath = stringFlag(flags, 'out') ? resolve(process.cwd(), stringFlag(flags, 'out')!) : defaultOut;
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html, 'utf8');
  console.log(`Exported ${sourcePath} → ${outPath}`);
  return 0;
}

type NodeHandler = (req: IncomingMessage, res: ServerResponse) => void;

function isHandlerModule(value: unknown): value is { handler: NodeHandler } {
  return typeof value === 'object' && value !== null && 'handler' in value && typeof value.handler === 'function';
}

async function runStart(flags: Record<string, string | boolean>): Promise<void> {
  const workspace = discoverWorkspace(process.cwd(), {
    explicitDir: stringFlag(flags, 'dir'),
    allowRepoDataFallback: true
  });

  applyWorkspaceEnv(workspace);

  const useGhToken = flags['use-gh-token'] === true || process.env.ENZYME_USE_GH_TOKEN === '1';
  if (useGhToken && !process.env.ENZYME_GITHUB_TOKEN) {
    const token = tryLoadGhAuthToken();
    if (token) process.env.ENZYME_GITHUB_TOKEN = token;
  }

  if (!process.env.ENZYME_DATA_FILE) {
    process.env.ENZYME_DATA_DIR = workspace.dataDir;
    process.env.ENZYME_DEFAULT_PROJECT = workspace.defaultProject;
  }

  // Strictly loopback-only.
  process.env.HOST = '127.0.0.1';

  const cliPortRaw = stringFlag(flags, 'port');
  const envPortRaw = process.env.PORT?.trim();
  const desiredPort: number | 'auto' =
    cliPortRaw !== undefined
      ? parsePortOption(cliPortRaw)
      : envPortRaw
        ? parsePortOption(envPortRaw)
        : (workspace.port ?? DEFAULT_SERVER_PORT);

  const handlerUrl = new URL('./handler.js', import.meta.url).href;
  const loadedModule: unknown = await import(handlerUrl);
  if (!isHandlerModule(loadedModule)) {
    throw new Error('Built Enzyme server handler (./handler.js) could not be loaded.');
  }

  const server = http.createServer(loadedModule.handler);
  const listenPort = desiredPort === 'auto' ? 0 : desiredPort;

  const serverStatePath = existsSync(workspace.enzymeDir)
    ? join(workspace.enzymeDir, SERVER_STATE_FILENAME)
    : undefined;

  const cleanupServerState = () => {
    if (!serverStatePath) return;
    try {
      rmSync(serverStatePath, { force: true });
    } catch {
      // ignore cleanup failure on exit
    }
  };

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        rejectReady(
          new Error(`Port ${listenPort} on 127.0.0.1 is already in use. Re-run with --port auto or --port <number>.`, {
            cause: error
          })
        );
      } else {
        rejectReady(error);
      }
    });
    server.listen(listenPort, '127.0.0.1', () => resolveReady());
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : listenPort;
  const url = `http://127.0.0.1:${actualPort}`;

  if (serverStatePath) {
    try {
      writeFileSync(
        serverStatePath,
        `${JSON.stringify(
          {
            url,
            port: actualPort,
            pid: process.pid,
            dataDir: workspace.dataDir,
            defaultProject: workspace.defaultProject,
            startedAt: new Date().toISOString()
          },
          null,
          2
        )}\n`,
        'utf8'
      );
    } catch {
      // Non-fatal if .enzyme is read-only.
    }
  }

  console.log(`Enzyme listening on ${url}`);
  console.log(`Data directory: ${workspace.dataDir}`);
  if (workspace.configPath) console.log(`Workspace config: ${workspace.configPath}`);

  if (flags.open === true) openBrowser(url);

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    cleanupServerState();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3_000).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('exit', cleanupServerState);
}

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.flags.help || parsed.command === 'help') {
    console.log(HELP_TEXT.trimEnd());
    return;
  }
  if (parsed.flags.version) {
    console.log(`enzyme ${CLI_VERSION}`);
    return;
  }

  switch (parsed.command) {
    case 'init':
      process.exitCode = runInit(parsed.flags);
      return;
    case 'validate':
      process.exitCode = runValidate(parsed.positionals, parsed.flags);
      return;
    case 'export':
      process.exitCode = runExport(parsed.positionals, parsed.flags);
      return;
    case 'start':
      await runStart(parsed.flags);
      return;
    default:
      throw new Error(`Unknown command: ${parsed.command}`);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
