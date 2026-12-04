import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isManagedProjectFilename } from '../src/lib/project-management';
import {
  discoverWorkspace,
  parseEnvText,
  parseWorkspaceConfig,
  resolveContainedPath,
  resolveWorkspaceEnv
} from '../src/lib/server/workspace-config';

const tempDirs: string[] = [];

async function makeTempDir(prefix = 'enzyme-ws-'): Promise<string> {
  const dir = await fs.mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('workspace config and discovery', () => {
  it('reserves config.json, example-project.json, and dotfiles from managed project names', () => {
    expect(isManagedProjectFilename('project.json')).toBe(true);
    expect(isManagedProjectFilename('q3-roadmap.json')).toBe(true);
    expect(isManagedProjectFilename('config.json')).toBe(false);
    expect(isManagedProjectFilename('example-project.json')).toBe(false);
    expect(isManagedProjectFilename('.server.json')).toBe(false);
  });

  it('validates .enzyme/config.json strictly', () => {
    expect(parseWorkspaceConfig({ dataDir: 'docs/plans', defaultProject: 'roadmap.json', port: 5280 })).toEqual({
      ok: true,
      value: { dataDir: 'docs/plans', defaultProject: 'roadmap.json', port: 5280 }
    });
    expect(parseWorkspaceConfig({ port: 'auto' })).toEqual({ ok: true, value: { port: 'auto' } });

    expect(parseWorkspaceConfig({ unknownKey: true }).ok).toBe(false);
    expect(parseWorkspaceConfig({ defaultProject: 'config.json' }).ok).toBe(false);
    expect(parseWorkspaceConfig({ port: 0 }).ok).toBe(false);
    expect(parseWorkspaceConfig({ port: 70000 }).ok).toBe(false);
    expect(parseWorkspaceConfig({ port: '5273' }).ok).toBe(false);
  });

  it('keeps dataDir strictly contained inside the repository root', () => {
    const root = '/tmp/demo-repo';
    expect(resolveContainedPath(root, '.enzyme')).toEqual({ ok: true, path: '/tmp/demo-repo/.enzyme' });
    expect(resolveContainedPath(root, 'docs/plans')).toEqual({ ok: true, path: '/tmp/demo-repo/docs/plans' });
    expect(resolveContainedPath(root, '../escape').ok).toBe(false);
    expect(resolveContainedPath(root, '/etc/enzyme').ok).toBe(false);
  });

  it('walks up from nested directories to discover .enzyme/config.json', async () => {
    const repo = await makeTempDir();
    const nested = join(repo, 'packages', 'web', 'src');
    await fs.mkdir(join(repo, '.enzyme'), { recursive: true });
    await fs.mkdir(nested, { recursive: true });
    await fs.writeFile(
      join(repo, '.enzyme', 'config.json'),
      JSON.stringify({ dataDir: 'docs/plans', defaultProject: 'roadmap.json', port: 'auto' })
    );

    const workspace = discoverWorkspace(nested);
    expect(workspace.source).toBe('config-file');
    expect(workspace.repoRoot).toBe(repo);
    expect(workspace.dataDir).toBe(join(repo, 'docs', 'plans'));
    expect(workspace.defaultProject).toBe('roadmap.json');
    expect(workspace.port).toBe('auto');
  });

  it('rejects a config.json whose dataDir escapes the repository root', async () => {
    const repo = await makeTempDir();
    await fs.mkdir(join(repo, '.enzyme'), { recursive: true });
    await fs.writeFile(join(repo, '.enzyme', 'config.json'), JSON.stringify({ dataDir: '../outside' }));

    expect(() => discoverWorkspace(repo)).toThrow(/escapes the repository root/i);
  });

  it('falls back to .git root when .enzyme does not exist yet', async () => {
    const repo = await makeTempDir();
    const nested = join(repo, 'src', 'app');
    await fs.mkdir(join(repo, '.git'), { recursive: true });
    await fs.mkdir(nested, { recursive: true });

    const workspace = discoverWorkspace(nested);
    expect(workspace.source).toBe('default');
    expect(workspace.repoRoot).toBe(repo);
    expect(workspace.dataDir).toBe(join(repo, '.enzyme'));
  });
});

describe('workspace environment precedence', () => {
  it('parses quoted, exported, and commented .env lines', () => {
    const parsed = parseEnvText(
      [
        '# comment',
        'export ENZYME_GITHUB_TOKEN="ghp_example_123"',
        "PLAIN_VAL='single quoted'",
        'UNQUOTED=hello # trailing comment',
        ''
      ].join('\n')
    );
    expect(parsed).toEqual({
      ENZYME_GITHUB_TOKEN: 'ghp_example_123',
      PLAIN_VAL: 'single quoted',
      UNQUOTED: 'hello'
    });
  });

  it('applies ambient > .enzyme/.env.local > .env.local > .env > ~/.config/enzyme/env', async () => {
    const repo = await makeTempDir();
    const xdg = await makeTempDir('enzyme-xdg-');
    const enzymeDir = join(repo, '.enzyme');
    await fs.mkdir(enzymeDir, { recursive: true });
    await fs.mkdir(join(xdg, 'enzyme'), { recursive: true });

    await fs.writeFile(join(xdg, 'enzyme', 'env'), 'A=global\nB=global\nC=global\nD=global\nE=global\n');
    await fs.writeFile(join(repo, '.env'), 'B=repo-env\nC=repo-env\nD=repo-env\n');
    await fs.writeFile(join(repo, '.env.local'), 'C=repo-local\nD=repo-local\n');
    await fs.writeFile(join(enzymeDir, '.env.local'), 'D=enzyme-local\n');

    const resolved = resolveWorkspaceEnv(
      { repoRoot: repo, enzymeDir },
      { baseEnv: { A: 'ambient' }, xdgConfigHome: xdg }
    );

    expect(resolved.additions).toEqual({
      B: 'repo-env',
      C: 'repo-local',
      D: 'enzyme-local',
      E: 'global'
    });
    expect(resolved.loadedFiles).toHaveLength(4);
  });
});

describe('enzyme CLI end-to-end', () => {
  const cliPath = resolve(process.cwd(), 'build', 'cli.js');
  const handlerPath = resolve(process.cwd(), 'build', 'handler.js');

  it('supports init, validate, export, and loopback start with .server.json lifecycle', async () => {
    if (!existsSync(cliPath) || !existsSync(handlerPath)) {
      execFileSync('pnpm', ['run', 'build'], { cwd: process.cwd(), stdio: 'pipe' });
    }

    const repo = await makeTempDir('enzyme-cli-repo-');
    await fs.mkdir(join(repo, '.git'), { recursive: true });

    // 1. init
    execFileSync(process.execPath, [cliPath, 'init', '--title', 'CLI Smoke Plan'], { cwd: repo, encoding: 'utf8' });
    expect(existsSync(join(repo, '.enzyme', 'config.json'))).toBe(true);
    expect(existsSync(join(repo, '.enzyme', '.gitignore'))).toBe(true);
    expect(existsSync(join(repo, '.enzyme', 'project.json'))).toBe(true);

    // 2. validate (valid)
    const validateOut = execFileSync(process.execPath, [cliPath, 'validate'], { cwd: repo, encoding: 'utf8' });
    expect(validateOut).toContain('CLI Smoke Plan');

    // 3. export offline HTML
    const exportPath = join(repo, 'smoke-export.html');
    execFileSync(process.execPath, [cliPath, 'export', 'project.json', '-o', exportPath], {
      cwd: repo,
      encoding: 'utf8'
    });
    const html = await fs.readFile(exportPath, 'utf8');
    expect(html).toContain('CLI Smoke Plan');
    expect(html).toContain('<!doctype html>');

    // 4. start --port auto and verify API + .server.json cleanup
    const child = spawn(process.execPath, [cliPath, 'start', '--port', 'auto'], {
      cwd: repo,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    const serverStatePath = join(repo, '.enzyme', '.server.json');
    try {
      const deadline = Date.now() + 10_000;
      while (!existsSync(serverStatePath) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(existsSync(serverStatePath)).toBe(true);

      const rawState: unknown = JSON.parse(await fs.readFile(serverStatePath, 'utf8'));
      const state = rawState as { url: string; port: number; dataDir: string };
      expect(state.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(state.dataDir).toBe(join(repo, '.enzyme'));

      const projectsRes = await fetch(`${state.url}/api/projects`);
      expect(projectsRes.status).toBe(200);
      const projectsJson: unknown = await projectsRes.json();
      expect(projectsJson).toEqual({ ok: true, projects: ['project.json'] });

      const projectRes = await fetch(`${state.url}/api/project?project=project.json`);
      expect(projectRes.status).toBe(200);
      const projectJson = (await projectRes.json()) as { ok: boolean; project?: { title: string } };
      expect(projectJson.ok).toBe(true);
      expect(projectJson.project?.title).toBe('CLI Smoke Plan');
    } finally {
      child.kill('SIGTERM');
      await new Promise<void>((resolveExit) => {
        child.once('exit', () => resolveExit());
        setTimeout(() => {
          child.kill('SIGKILL');
          resolveExit();
        }, 3_000);
      });
    }

    expect(existsSync(serverStatePath)).toBe(false);
  }, 20_000);
});
