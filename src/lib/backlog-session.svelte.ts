import type { BacklogApplication, Board, Change } from './backlog';
import { DEFAULT_CLIENT_FRESH_TTL_MS } from './execution-client-cache';

/** Owned by the project view, not a tab. Re-entering during a read or write observes the same operation. */
export class BacklogSession {
  board = $state.raw<Board>();
  busy = $state(false);
  error = $state('');
  notice = $state('');
  person = $state('');
  selection = $state.raw<string[]>();
  lens = $state('By Person');
  mergeHours = $state(24);
  private freshUntil = 0;

  /** Keep the query, not the results, when an external write invalidates the board. */
  withoutSnapshot() {
    const next = new BacklogSession();
    next.person = this.person;
    next.selection = this.selection;
    next.lens = this.lens;
    next.mergeHours = this.mergeHours;
    return next;
  }

  enter(api: BacklogApplication) {
    if (!this.busy) this.notice = '';
    if (!this.board || Date.now() >= this.freshUntil) void this.refresh(api);
  }

  async refresh(api: BacklogApplication, change?: Change) {
    if (this.busy) return false;
    this.busy = true;
    this.error = '';
    this.notice = '';
    this.freshUntil = 0;
    let saved = false;
    try {
      if (change) {
        await api.change(change);
        saved = true;
        this.notice = 'Sent to GitHub.';
      }
      this.board = await api.load();
      this.freshUntil = Date.now() + DEFAULT_CLIENT_FRESH_TTL_MS;
    } catch (error) {
      this.error =
        (saved ? 'Saved, but refresh failed. ' : '') +
        (error instanceof Error ? error.message : 'Could not load backlog.');
    } finally {
      this.busy = false;
    }
    return saved;
  }
}
