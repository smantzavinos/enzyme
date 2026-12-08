/**
 * Captures Node's native `fetch` before SvelteKit's dev-mode SSR renderer
 * temporarily wraps `globalThis.fetch` during page rendering. Outbound server
 * clients (GitHub, Jira) use this by default so concurrent API requests and
 * background SWR revalidations never trigger SvelteKit's SSR fetch warning.
 */
let capturedFetch: typeof fetch = globalThis.fetch;

export function captureNativeFetch(): void {
  capturedFetch = globalThis.fetch;
}

export const nativeFetch: typeof fetch = (...args) => capturedFetch(...args);
