import { createHash } from 'node:crypto';
import {
  allowed,
  blocked,
  complete,
  isEpic,
  parseChange,
  plain,
  waiting,
  type Board,
  type Card,
  type Change
} from '$lib/backlog';
import {
  formatGitHubIssueRef,
  normalizeGitHubRepo,
  normalizeGitHubHandle,
  type GitHubErrorBody,
  type GitHubIssueReference,
  type GitHubProjectField,
  type ProjectGitHubConfig
} from '$lib/github';
import { GitHubClientError, type GitHubClient, type RawGitHubProjectItem } from './github-client';
import {
  hydrateMatchingItemsCached,
  loadConfiguredProject,
  toOverlay,
  type GitHubServiceDependencies
} from './github-service';

function card(raw: RawGitHubProjectItem, config: ProjectGitHubConfig, now: number): Card {
  if (!raw.backlog) throw new Error('Missing project metadata.');
  const stamp = createHash('sha256')
    .update(JSON.stringify([raw.updatedAt, raw.state, raw.projectItemId, raw.assignees, raw.title, raw.backlog]))
    .digest('hex');
  const outOfScopePrs = raw.pullRequests.filter((pr) => !inScope(pr.repo, config)).map(formatGitHubIssueRef);
  const labels = [...(raw.linkedPrLabels ?? [])];
  return {
    ...toOverlay(raw, config, ['Done', 'Canceled'], now),
    ...raw.backlog,
    outOfScopePrs,
    pausedPrs: labels.filter(([, state]) => state === 'paused').map(([key]) => key),
    verifiedPrs: labels.filter(([, state]) => state === 'enabled').map(([key]) => key),
    status: plain(raw.status),
    stamp
  };
}
function failure(error: unknown, write = false): { ok: false; error: GitHubErrorBody } {
  return {
    ok: false,
    error: {
      code: error instanceof GitHubClientError ? error.code : 'github-unavailable',
      message:
        (error instanceof Error ? error.message : 'GitHub unavailable.') +
        (write ? ' Refresh to verify changes before retrying.' : '')
    }
  };
}
export async function loadBacklog(
  file: string,
  deps: GitHubServiceDependencies = {}
): Promise<({ ok: true; projectId: string } & Board) | { ok: false; error: GitHubErrorBody }> {
  const ctx = await loadConfiguredProject(file, deps, true);
  if (!ctx.ok) return ctx;
  const config = ctx.githubConfig!;
  const { client, cache, cacheScope, revision } = ctx;
  const now = (deps.now?.() ?? new Date()).getTime();
  try {
    const [schema, raw, context] = await Promise.all([
      client.getProjectSchema(config.projectId),
      client.listProjectItemsMetadata(config.projectId, config.fixVersionFieldId, true),
      client.backlogContext(config.trackingRepo)
    ]);
    // Closed issues can still have recent merges. Load their links without the live readiness/CI pass.
    const [{ items }, closed] = await Promise.all([
      hydrateMatchingItemsCached(
        client,
        cache,
        cacheScope,
        config.projectId,
        raw.filter((i) => i.state === 'open'),
        now,
        now,
        true
      ),
      client.hydrateProjectItems(
        config.projectId,
        raw.filter((i) => i.state === 'closed')
      )
    ]);
    const byId = new Map([...items, ...closed].map((i) => [i.issueNodeId, i]));
    return {
      ok: true,
      revision,
      projectId: config.projectId,
      fields: schema.fields,
      ...context,
      cards: raw.map((i) => card(byId.get(i.issueNodeId) ?? i, config, now))
    };
  } catch (e) {
    return failure(e);
  }
}
function inScope(repo: string, config: ProjectGitHubConfig) {
  return [config.trackingRepo, ...(config.activeRepos ?? [])].some((r) => r.toLowerCase() === repo.toLowerCase());
}
function linked(ref: string, config: ProjectGitHubConfig): GitHubIssueReference {
  const [name, n] = ref.split('#');
  const repo = normalizeGitHubRepo(name);
  if (!repo || !inScope(repo, config) || !Number.isSafeInteger(+n) || +n < 1)
    throw new Error('PR outside the configured repositories.');
  return { repo, number: +n };
}
async function perform(
  client: GitHubClient,
  config: ProjectGitHubConfig,
  fields: GitHubProjectField[],
  x: Card,
  all: Card[],
  { action, value }: Change
) {
  const item = x.projectItemId;
  if (!item) throw new Error('No project item.');
  const edit = (name: string, v: string) => {
    const f = fields.find((f) => (name === 'Fix version' ? f.id === config.fixVersionFieldId : f.name === name));
    if (!f || f.dataType === 'other' || !v) throw new Error(`Missing or unsupported ${name} field.`);
    const type = f.dataType;
    const next = type === 'text' ? v : f.options?.find((o) => o.name === v || plain(o.name) === v)?.id;
    if (!next) throw new Error(`Unknown ${name} option: ${v}.`);
    return () => client.updateProjectFieldValue(config.projectId, item, f.id, type, next);
  };
  switch (action) {
    case 'accept': {
      const accept = edit('Status', 'Backlog');
      await edit('Driver', value)();
      return accept();
    }
    case 'assign': {
      const handle = normalizeGitHubHandle(value);
      if (!handle) throw new Error('Invalid GitHub assignee.');
      await client.updateIssueAssignees(x.ref.repo, x.ref.number, [...new Set([handle, ...x.assignees.slice(1)])]);
      return;
    }
    case 'later':
      return edit('Status', 'Later')();
    case 'cancel':
      return edit('Status', 'Canceled')();
    case 'ready':
    case 'return':
      return edit('Status', 'Ready')();
    case 'commit':
      return edit('Status', 'Up next')();
    case 'start':
      return edit('Status', 'In progress')();
    case 'block':
      return client.setLabel(x.ref, 'blocked', !blocked(x));
    case 'attach': {
      const parent = all.find(
        (c) => c.id === value && isEpic(c) && !complete(c) && c.id !== x.id && plain(c.fields.Driver) !== 'Bot'
      );
      if (!parent) throw new Error('Choose an open human Epic on this board.');
      return client.attachSubIssue(parent.id, x.id);
    }
    case 'take': {
      const human = edit('Driver', 'Human');
      const resume =
        x.status === 'Your turn'
          ? edit('Status', x.closingPrs.length ? 'In review' : waiting(x) === 'Answer' ? 'Backlog' : 'In progress')
          : null;
      const targets = x.closingPrs.map((k) => linked(k, config));
      for (const ref of targets) await client.setLabel(ref, 'fix-bot:paused', true);
      await client.setLabel(x.ref, 'fix-bot:paused', true);
      await human();
      if (resume) await resume();
      return;
    }
    case 'approve':
      return client.comment(x.ref, '/devbot approve');
    case 'reply':
      return client.comment(
        x.ref,
        `/devbot ${waiting(x) === 'Approve' ? 'revise' : waiting(x).toLowerCase()}: ${value}`
      );
    case 'review':
    case 'fix':
      return client.comment(linked(value, config), `/devbot ${action}`);
    case 'pause':
      return client.setLabel(linked(value, config), 'fix-bot:paused', true);
    case 'close':
      return client.closeEpic(x.ref);
    default:
      return edit(action, value)();
  }
}
export async function changeBacklog(file: string, input: unknown, deps: GitHubServiceDependencies = {}) {
  const request = parseChange(input);
  if (!request) return { ok: false as const, error: { code: 'invalid-request', message: 'Invalid backlog action.' } };
  const ctx = await loadConfiguredProject(file, deps, true);
  if (!ctx.ok) return ctx;
  const config = ctx.githubConfig!;
  const { client, cache, cacheScope } = ctx;
  const conflict = {
    ok: false as const,
    error: { code: 'revision-conflict', message: 'The board or project changed. Refresh before retrying.' }
  };
  if (request.revision !== ctx.revision) return conflict;
  try {
    const [schema, raw] = await Promise.all([
      client.getProjectSchema(config.projectId),
      client.listProjectItemsMetadata(config.projectId, config.fixVersionFieldId, true)
    ]);
    const all = raw.map((i) => card(i, config, Date.now()));
    let x = all.find((i) => i.id === request.id);
    if (!x || x.stamp !== request.stamp) return conflict;
    if (['review', 'fix', 'pause'].includes(request.action)) {
      // Verify the live issue timeline and PR labels, not the PR key supplied by the browser.
      const source = raw.find((i) => i.issueNodeId === request.id);
      if (!source) return conflict;
      const [fresh] = await client.hydrateProjectItems(config.projectId, [source]);
      if (!fresh) return conflict;
      x = card(fresh, config, Date.now());
    }
    if (
      !allowed(x, request.action, request.value) ||
      (request.action === 'assign' &&
        !ctx.project.people?.some((p) => p.githubHandle?.toLowerCase() === request.value) &&
        !all.some((c) => c.assignees.includes(request.value)))
    )
      return {
        ok: false as const,
        error: { code: 'operation-rejected', message: 'Action unavailable for this issue, driver or stage.' }
      };
    try {
      await perform(client, config, schema.fields, x, all, request);
    } finally {
      cache?.invalidatePrefix(`${cacheScope}:in-scope:${config.projectId}:`);
      cache?.invalidatePrefix(`${cacheScope}:item:${config.projectId}:`);
    }
    return { ok: true as const };
  } catch (e) {
    return failure(e, true);
  }
}
