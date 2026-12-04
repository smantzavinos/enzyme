import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isManagedProjectFilename } from '$lib/project-management';

export const WORKSPACE_DIR_NAME = '.enzyme';
export const WORKSPACE_CONFIG_FILENAME = 'config.json';
export const SERVER_STATE_FILENAME = '.server.json';
export const DEFAULT_PROJECT_FILENAME = 'project.json';
export const DEFAULT_SERVER_PORT = 5273;

export interface EnzymeWorkspaceConfig {
  dataDir?: string;
  defaultProject?: string;
  port?: number | 'auto';
}

export interface ResolvedWorkspace {
  repoRoot: string;
  enzymeDir: string;
  configPath?: string;
  dataDir: string;
  defaultProject: string;
  port?: number | 'auto';
  source: 'explicit-dir' | 'config-file' | 'enzyme-dir' | 'repo-data-dir' | 'default';
}

export type ParseWorkspaceConfigResult = { ok: true; value: EnzymeWorkspaceConfig } | { ok: false; error: string };

const ALLOWED_CONFIG_KEYS = new Set(['dataDir', 'defaultProject', 'port']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseWorkspaceConfig(input: unknown): ParseWorkspaceConfigResult {
  if (!isRecord(input)) return { ok: false, error: 'Workspace config must be a JSON object.' };
  for (const key of Object.keys(input)) {
    if (!ALLOWED_CONFIG_KEYS.has(key)) {
      return { ok: false, error: `Unknown property “${key}” in .enzyme/config.json.` };
    }
  }

  const config: EnzymeWorkspaceConfig = {};

  if (input.dataDir !== undefined) {
    if (typeof input.dataDir !== 'string' || !input.dataDir.trim()) {
      return { ok: false, error: 'dataDir must be a non-empty relative path string.' };
    }
    if (input.dataDir.includes('\0')) {
      return { ok: false, error: 'dataDir must not contain null bytes.' };
    }
    config.dataDir = input.dataDir.trim();
  }

  if (input.defaultProject !== undefined) {
    if (typeof input.defaultProject !== 'string' || !isManagedProjectFilename(input.defaultProject.trim())) {
      return {
        ok: false,
        error: 'defaultProject must be a safe .json filename (excluding config.json and example-project.json).'
      };
    }
    config.defaultProject = input.defaultProject.trim();
  }

  if (input.port !== undefined) {
    if (input.port === 'auto') {
      config.port = 'auto';
    } else if (
      typeof input.port === 'number' &&
      Number.isInteger(input.port) &&
      input.port >= 1 &&
      input.port <= 65535
    ) {
      config.port = input.port;
    } else {
      return { ok: false, error: 'port must be an integer between 1 and 65535, or "auto".' };
    }
  }

  return { ok: true, value: config };
}

/** Resolve `target` relative to `rootDir` and reject any path escaping `rootDir`. */
export function resolveContainedPath(
  rootDir: string,
  target: string
): { ok: true; path: string } | { ok: false; error: string } {
  if (target.includes('\0')) return { ok: false, error: 'Path must not contain null bytes.' };
  const normalizedRoot = resolve(rootDir);
  if (isAbsolute(target)) {
    return { ok: false, error: `Path “${target}” must be relative to the repository root.` };
  }
  const resolvedTarget = resolve(normalizedRoot, target);
  const rel = relative(normalizedRoot, resolvedTarget);
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) {
    return { ok: false, error: `Path “${target}” escapes the repository root (${normalizedRoot}).` };
  }
  return { ok: true, path: resolvedTarget };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function readConfigFile(configPath: string): EnzymeWorkspaceConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new Error(`Could not parse ${configPath}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error
    });
  }
  const parsed = parseWorkspaceConfig(raw);
  if (!parsed.ok) throw new Error(`Invalid ${configPath}: ${parsed.error}`);
  return parsed.value;
}

export interface DiscoverWorkspaceOptions {
  explicitDir?: string;
  allowRepoDataFallback?: boolean;
}

/**
 * Discover the active Enzyme workspace starting from `startDir`.
 * Walks up parent directories for `.enzyme/config.json` or `.enzyme/`, falling back to `.git` root.
 */
export function discoverWorkspace(startDir: string, options: DiscoverWorkspaceOptions = {}): ResolvedWorkspace {
  const origin = resolve(startDir);

  if (options.explicitDir?.trim()) {
    const dataDir = resolve(origin, options.explicitDir.trim());
    const maybeConfig = join(dataDir, WORKSPACE_CONFIG_FILENAME);
    if (isFile(maybeConfig)) {
      const config = readConfigFile(maybeConfig);
      return {
        repoRoot: dirname(dataDir),
        enzymeDir: dataDir,
        configPath: maybeConfig,
        dataDir,
        defaultProject: config.defaultProject ?? DEFAULT_PROJECT_FILENAME,
        ...(config.port !== undefined ? { port: config.port } : {}),
        source: 'explicit-dir'
      };
    }
    return {
      repoRoot: origin,
      enzymeDir: join(origin, WORKSPACE_DIR_NAME),
      dataDir,
      defaultProject: DEFAULT_PROJECT_FILENAME,
      source: 'explicit-dir'
    };
  }

  let current = origin;
  let nearestGitRoot: string | undefined;
  let nearestEnzymeRoot: string | undefined;

  while (true) {
    const enzymeDir = join(current, WORKSPACE_DIR_NAME);
    const configPath = join(enzymeDir, WORKSPACE_CONFIG_FILENAME);
    if (isFile(configPath)) {
      const config = readConfigFile(configPath);
      const contained = config.dataDir
        ? resolveContainedPath(current, config.dataDir)
        : { ok: true as const, path: enzymeDir };
      if (!contained.ok) {
        throw new Error(`Invalid dataDir in ${configPath}: ${contained.error}`);
      }
      return {
        repoRoot: current,
        enzymeDir,
        configPath,
        dataDir: contained.path,
        defaultProject: config.defaultProject ?? DEFAULT_PROJECT_FILENAME,
        ...(config.port !== undefined ? { port: config.port } : {}),
        source: 'config-file'
      };
    }

    if (!nearestEnzymeRoot && isDirectory(enzymeDir)) {
      nearestEnzymeRoot = current;
    }

    if (!nearestGitRoot && existsSync(join(current, '.git'))) {
      nearestGitRoot = current;
    }

    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  if (nearestEnzymeRoot) {
    const enzymeDir = join(nearestEnzymeRoot, WORKSPACE_DIR_NAME);
    return {
      repoRoot: nearestEnzymeRoot,
      enzymeDir,
      dataDir: enzymeDir,
      defaultProject: DEFAULT_PROJECT_FILENAME,
      source: 'enzyme-dir'
    };
  }

  if (options.allowRepoDataFallback && isFile(join(origin, 'data', 'example-project.json'))) {
    return {
      repoRoot: origin,
      enzymeDir: join(origin, WORKSPACE_DIR_NAME),
      dataDir: join(origin, 'data'),
      defaultProject: DEFAULT_PROJECT_FILENAME,
      source: 'repo-data-dir'
    };
  }

  const repoRoot = nearestGitRoot ?? origin;
  const enzymeDir = join(repoRoot, WORKSPACE_DIR_NAME);
  return {
    repoRoot,
    enzymeDir,
    dataDir: enzymeDir,
    defaultProject: DEFAULT_PROJECT_FILENAME,
    source: 'default'
  };
}

export function parseEnvText(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const stripped = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const eqIndex = stripped.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = stripped.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = stripped.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      }
    } else {
      const hashIndex = value.indexOf(' #');
      if (hashIndex >= 0) value = value.slice(0, hashIndex).trim();
    }
    result[key] = value;
  }
  return result;
}

export interface WorkspaceEnvOptions {
  baseEnv?: Record<string, string | undefined>;
  xdgConfigHome?: string;
}

/**
 * Resolve environment variables with strict precedence (first defined value wins):
 * 1. Ambient process.env
 * 2. <enzymeDir>/.env.local
 * 3. <repoRoot>/.env.local
 * 4. <repoRoot>/.env
 * 5. <XDG_CONFIG_HOME>/enzyme/env (~/.config/enzyme/env)
 */
export function resolveWorkspaceEnv(
  workspace: Pick<ResolvedWorkspace, 'repoRoot' | 'enzymeDir'>,
  options: WorkspaceEnvOptions = {}
): { additions: Record<string, string>; loadedFiles: string[] } {
  const baseEnv = options.baseEnv ?? process.env;
  const xdgConfigHome =
    options.xdgConfigHome ??
    (baseEnv.XDG_CONFIG_HOME?.trim() ? resolve(baseEnv.XDG_CONFIG_HOME.trim()) : join(homedir(), '.config'));

  const candidateFiles = [
    join(workspace.enzymeDir, '.env.local'),
    join(workspace.repoRoot, '.env.local'),
    join(workspace.repoRoot, '.env'),
    join(xdgConfigHome, 'enzyme', 'env')
  ];

  const additions: Record<string, string> = {};
  const loadedFiles: string[] = [];
  const seenFiles = new Set<string>();

  for (const filePath of candidateFiles) {
    const resolvedPath = resolve(filePath);
    if (seenFiles.has(resolvedPath) || !isFile(resolvedPath)) continue;
    seenFiles.add(resolvedPath);
    const parsed = parseEnvText(readFileSync(resolvedPath, 'utf8'));
    loadedFiles.push(resolvedPath);
    for (const [key, value] of Object.entries(parsed)) {
      if (baseEnv[key] === undefined && additions[key] === undefined) {
        additions[key] = value;
      }
    }
  }

  return { additions, loadedFiles };
}

export function applyWorkspaceEnv(
  workspace: Pick<ResolvedWorkspace, 'repoRoot' | 'enzymeDir'>,
  options: WorkspaceEnvOptions = {}
): string[] {
  const { additions, loadedFiles } = resolveWorkspaceEnv(workspace, options);
  for (const [key, value] of Object.entries(additions)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return loadedFiles;
}
