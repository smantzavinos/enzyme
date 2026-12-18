import {
  formatGitHubIssueRef,
  parseOverlay,
  parseGitHubProjectSchemaResponse,
  type ProjectGitHubConfig,
  type GitHubIssueOverlay,
  type GitHubLinkedPullRequest,
  type GitHubProjectField
} from './github';

export function spineBoard(config?: ProjectGitHubConfig) {
  return (
    config?.projectTitle === 'Spine Backlog' ||
    (config?.projectNumber === 15 && config.org.toLowerCase() === 'globusmedical')
  );
}
export const backlogViews = ['My Desk', 'Execution', 'Plan', 'Roadmap'] as const;
export type BacklogView = (typeof backlogViews)[number];
export type Workspace = 'plan' | 'execution' | BacklogView;
export interface BacklogContext {
  board: Board;
  tree: ReturnType<typeof hierarchy>;
  open: Card[];
  work: Card[];
  epics: Card[];
  scoped: Card[];
  globalWip: number;
  fixVersionField?: GitHubProjectField;
  handles: string[];
  name: (handle: string) => string;
  busy: boolean;
  inspect: (card: Card) => void;
  change: (card: Card, action: Action, value?: string) => Promise<void>;
}
export function effort(cards: Card[]) {
  const bots = cards.filter(bot);
  return {
    bots,
    wip: bots.filter((x) => x.status === 'In progress' || x.status === 'In review').length,
    waits: bots.filter((x) => x.status === 'Your turn').length
  };
}
export function recentMerges(cards: Card[], now: number, hours: number) {
  const since = now - hours * 3600000;
  const merges = new Map<string, { pr: GitHubLinkedPullRequest; merged: number; issues: Card[] }>();
  for (const issue of cards) {
    for (const pr of issue.pullRequests) {
      if (pr.state !== 'merged' || !pr.mergedAt) continue;
      const merged = Date.parse(pr.mergedAt);
      if (!Number.isFinite(merged) || merged < since || merged > now) continue;
      const key = formatGitHubIssueRef(pr);
      const existing = merges.get(key);
      if (existing) existing.issues.push(issue);
      else merges.set(key, { pr, merged, issues: [issue] });
    }
  }
  return [...merges.values()].sort((a, b) => b.merged - a.merged);
}
export function prUrl(repo: string, number: number) {
  return `https://github.com/${repo}/pull/${number}`;
}
export const activeStages = ['Up next', 'In progress', 'In review'];
export const flow = ['Backlog', 'Ready', ...activeStages, 'Your turn'];
export const waitReasons = ['Merge PR', 'Decide on PR', 'Approve', 'Unblock', 'Answer', "Bot's turn", 'Blocked'];
export const shaping = ['Priority', 'Fix version', 'Size', 'Kind', 'Driver', 'Bot approvals'] as const;
export type Field = (typeof shaping)[number];
export interface BacklogMeta {
  id: string;
  parent: string;
  author: string;
  created: string;
  childCount: number;
  closedChildren: number;
  type: string;
  labels: string[];
  comment: string;
  commenter: string;
  recommendation: string;
  jira: string;
  fields: Record<string, string>;
  /** Open closing PRs only: the scope of automatic takeover. */
  closingPrs: string[];
  closingLinks: string[];
}
export interface Card extends GitHubIssueOverlay, BacklogMeta {
  outOfScopePrs: string[];
  pausedPrs: string[];
  verifiedPrs: string[];
  stamp: string;
}
export interface Board {
  cards: Card[];
  fields: GitHubProjectField[];
  viewer: string;
  dates: Record<string, string>;
  revision: string;
}
const commands = [
  'accept',
  'assign',
  'later',
  'cancel',
  'ready',
  'commit',
  'return',
  'start',
  'block',
  'take',
  'attach',
  'approve',
  'reply',
  'review',
  'fix',
  'pause',
  'close',
  ...shaping
] as const;
export type Action = (typeof commands)[number];
export interface Change {
  id: string;
  stamp: string;
  revision: string;
  action: Action;
  value: string;
}
export interface BacklogApplication {
  load: () => Promise<Board>;
  change: (request: Change) => Promise<void>;
}
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function strings(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((s: unknown) => typeof s === 'string');
}
function map(v: unknown): v is Record<string, string> {
  return object(v) && Object.values(v).every((s) => typeof s === 'string');
}
function metadata(v: unknown): v is BacklogMeta & Pick<Card, 'stamp' | 'outOfScopePrs' | 'pausedPrs' | 'verifiedPrs'> {
  return (
    object(v) &&
    ['id', 'parent', 'author', 'created', 'type', 'comment', 'commenter', 'recommendation', 'jira', 'stamp'].every(
      (k) => typeof v[k] === 'string'
    ) &&
    typeof v.childCount === 'number' &&
    typeof v.closedChildren === 'number' &&
    strings(v.labels) &&
    strings(v.closingPrs) &&
    strings(v.closingLinks) &&
    strings(v.verifiedPrs) &&
    strings(v.pausedPrs) &&
    strings(v.outOfScopePrs) &&
    map(v.fields)
  );
}
export function parseBoard(v: unknown): Board {
  if (
    !object(v) ||
    v.ok !== true ||
    !Array.isArray(v.cards) ||
    typeof v.viewer !== 'string' ||
    typeof v.revision !== 'string' ||
    !map(v.dates)
  )
    throw new Error('Invalid backlog response.');
  const schema = parseGitHubProjectSchemaResponse(v);
  if (!schema.ok || !schema.value.ok) throw new Error('Invalid backlog fields.');
  const cards: Card[] = [];
  const entries: unknown[] = v.cards;
  for (const raw of entries) {
    const overlay = parseOverlay(raw);
    if (!overlay || !metadata(raw)) throw new Error('Invalid backlog issue.');
    cards.push({ ...raw, ...overlay });
  }
  return { cards, fields: schema.value.fields, viewer: v.viewer, revision: v.revision, dates: v.dates };
}
export function parseChange(v: unknown): Change | undefined {
  if (
    !object(v) ||
    typeof v.id !== 'string' ||
    !v.id ||
    typeof v.stamp !== 'string' ||
    typeof v.revision !== 'string' ||
    typeof v.value !== 'string' ||
    v.value.length > 4000
  )
    return;
  const action = commands.find((a) => a === v.action);
  if (action) return { id: v.id, stamp: v.stamp, revision: v.revision, action, value: v.value.trim() };
}
export function plain(s = '') {
  return s.replace(/^[^\p{L}\p{N}]+/u, '').trim();
}
export const isEpic = (x: BacklogMeta) => x.type.toLowerCase() === 'epic' || x.labels.includes('epic');
export const container = (x: BacklogMeta) => isEpic(x) || x.childCount > 0 || x.type.toLowerCase() === 'story';
export const bot = (x: BacklogMeta) => !container(x) && plain(x.fields.Driver) === 'Bot';
export const complete = (x: Card) => x.state === 'closed' || x.status === 'Done' || x.status === 'Canceled';
export const canClose = (x: Card) => isEpic(x) && !complete(x) && x.childCount > 0 && x.childCount === x.closedChildren;
export const blocked = (x: Card) => !bot(x) && x.status === 'In progress' && x.labels.includes('blocked');
export const stale = (x: Card) => x.status === 'In review' && (x.dwellHours ?? 0) > 72;
export function waiting(x: Card) {
  if (blocked(x)) return 'Blocked';
  if (!bot(x) || x.status !== 'Your turn') return '';
  const reason = plain(x.fields['Waiting for']).toLowerCase().replace('’', "'");
  return waitReasons.slice(0, 6).find((r) => r.toLowerCase() === reason) ?? 'Needs input';
}
export function actionQueue(cards: Card[]) {
  return cards
    .filter((x) => waiting(x) && waiting(x) !== "Bot's turn")
    .sort(
      (a, b) =>
        waitReasons.indexOf(waiting(a)) - waitReasons.indexOf(waiting(b)) || (b.dwellHours ?? 0) - (a.dwellHours ?? 0)
    );
}
export function hygiene(x: Card) {
  if (canClose(x)) return 'All children closed · Epic still open';
  if (container(x) && plain(x.fields.Driver) === 'Bot') return 'Container with Bot driver';
  if (!bot(x) && x.status === 'Your turn') return 'Human in bot wait bucket';
  const open = x.pullRequests.filter((p) => p.state === 'draft' || p.state === 'open');
  return x.status === 'In review' && open.length && open.every((p) => p.state === 'draft')
    ? 'In review with draft PRs only'
    : '';
}
/** Keep cross-release ancestors navigable while measuring progress on visible leaves only. */
export function hierarchy(cards: Card[], scope = cards) {
  const index = new Map(cards.map((x) => [x.id, x]));
  const groups = new Map<string, Card[]>();
  for (const x of cards) {
    const list = groups.get(x.parent) ?? [];
    list.push(x);
    groups.set(x.parent, list);
  }
  function ancestors(x: Card) {
    const path: Card[] = [];
    const seen = new Set([x.id]);
    let p = index.get(x.parent);
    while (p && !seen.has(p.id)) {
      seen.add(p.id);
      path.unshift(p);
      p = index.get(p.parent);
    }
    return path;
  }
  const epic = (x: Card) => ancestors(x).find(isEpic);
  const children = (x: Card) => groups.get(x.id) ?? [];
  const leaves = (x: Card) => scope.filter((c) => !container(c) && ancestors(c).includes(x));
  return { index, ancestors, children, epic, leaves };
}
export const percent = (cards: Card[]) =>
  cards.length ? Math.round((cards.filter(complete).length * 100) / cards.length) : 0;
export function fieldValue(x: Card, k: Field) {
  if (k === 'Fix version') return x.fixVersion ?? '';
  if (k === 'Driver') return bot(x) ? 'Bot' : 'Human';
  return x.fields[k] ?? '';
}
export function choices(fields: GitHubProjectField[], k: Field) {
  return fields.find((f) => f.name.toLowerCase() === k.toLowerCase())?.options?.map((o) => o.name) ?? [];
}
/** Explicit assistance is per linked PR; it never grants automatic ownership. */
export function devbotRestriction(x: Card, key: string): string {
  if (complete(x)) return 'The issue is already closed.';
  if (container(x)) return 'Devbot only works on leaf issues.';
  if (bot(x)) return 'The bot pipeline already manages this issue.';
  const pr = x.pullRequests.find((p) => formatGitHubIssueRef(p) === key);
  if (!pr) return 'This PR is not linked to the issue.';
  if (pr.state === 'closed' || pr.state === 'merged') return `This PR is ${pr.state}.`;
  if (x.outOfScopePrs.includes(key)) return 'The PR repository is outside the configured team repositories.';
  if (x.pausedPrs.includes(key)) return 'Remove fix-bot:paused on GitHub to enable assistance.';
  if (!x.verifiedPrs.includes(key)) return 'Could not verify the PR labels. Refresh before retrying.';
  return '';
}

export function allowed(x: Card, a: Action, value = '') {
  if (complete(x)) return false;
  const leaf = !container(x),
    human = !bot(x),
    s = x.status;
  switch (a) {
    case 'close':
      return canClose(x);
    case 'accept':
      return s === 'Inbox' && (value === 'Human' || (value === 'Bot' && leaf));
    case 'later':
    case 'cancel':
      return s === 'Inbox';
    case 'ready':
      return s === 'Backlog' && !!x.fields.Priority && !!x.fixVersion && (!leaf || (!!x.fields.Size && !!x.parent));
    case 'assign':
      return s === 'Ready' && leaf && human && !!value;
    case 'commit':
      return s === 'Ready' && leaf;
    case 'return':
      return s === 'Up next' && leaf;
    case 'start':
      return s === 'Up next' && human && leaf;
    case 'block':
      return s === 'In progress' && human && leaf;
    case 'take':
      return bot(x) && flow.includes(s ?? '');
    case 'attach':
      return !x.parent && !isEpic(x);
    case 'approve':
      return waiting(x) === 'Approve';
    case 'reply':
      return ['Answer', 'Unblock', 'Approve'].includes(waiting(x)) && !!value && !/[\r\n]/.test(value);
    case 'review':
    case 'fix':
    case 'pause':
      return !devbotRestriction(x, value);
    case 'Fix version':
      return !!value.trim();
    case 'Driver':
      return s === 'Backlog' && leaf && ['Human', 'Bot'].includes(value);
    case 'Bot approvals':
      return bot(x) && ['Ready', 'Backlog'].includes(s ?? '');
    default:
      return s === 'Backlog';
  }
}
