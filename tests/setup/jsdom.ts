import { cleanup, waitFor } from '@testing-library/svelte';
import { afterEach } from 'vitest';

// bits-ui restores the body scroll lock on a delayed timer. Wait for it while
// jsdom is still alive rather than leaving callbacks to run after teardown.
afterEach(async () => {
  cleanup();
  await waitFor(() => {
    if (document.body.style.overflow === 'hidden') throw new Error('Modal scroll lock is still active.');
  });
});

/**
 * jsdom lacks ResizeObserver, which Svelte uses for `bind:clientWidth`.
 * A no-op observer is enough: measured sizes stay 0 in tests, and the chart
 * falls back to its natural axis width.
 */
class NoopResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

globalThis.ResizeObserver ??= NoopResizeObserver;
