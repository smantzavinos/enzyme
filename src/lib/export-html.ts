import { EXPORT_SNAPSHOT_ID, type ExportSnapshot } from './export-contract';

export interface ViewerAssets {
  javascript: string;
  css: string;
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

/** JSON lives in an inert script element, with HTML-significant characters escaped. */
export function serializeExportSnapshot(snapshot: ExportSnapshot): string {
  return JSON.stringify(snapshot).replace(
    /[<>&\u2028\u2029]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

/** All assets are trusted build output; user data is only ever serialized or escaped. */
export function renderExportHtml(snapshot: ExportSnapshot, assets: ViewerAssets): string {
  if (/<\/script/i.test(assets.javascript) || /<\/style/i.test(assets.css))
    throw new Error('Viewer build assets contain an unsafe HTML closing tag.');
  // AJV compiles the shared JSON Schema validator at startup, hence unsafe-eval.
  // Network access, external assets, base URLs, and form submission remain forbidden.
  const policy =
    "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  return `<!doctype html>
<html lang="en" class="h-full">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(snapshot.project.title)} — Enzyme read-only plan</title>
<script>
try {
  const preference = localStorage.getItem('enzyme-theme');
  if (preference ? preference === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.classList.add('dark');
} catch { /* storage is optional */ }
</script>
<style>${assets.css}</style>
</head>
<body class="h-full">
<noscript>This interactive plan requires JavaScript. It does not need internet access or an Enzyme server.</noscript>
<div id="enzyme-viewer"><p>Opening read-only plan…</p></div>
<script id="${EXPORT_SNAPSHOT_ID}" type="application/json">${serializeExportSnapshot(snapshot)}</script>
<script>${assets.javascript}</script>
</body>
</html>`;
}
