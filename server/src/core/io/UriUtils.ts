/**
 * Minimal file-URI <-> path conversion.
 *
 * Deliberately not node's `url` module: `core/` stays free of node built-ins so
 * the same code runs over MemFileSystem with synthetic paths like '/ws/a.pss'.
 * Handles the two forms that actually occur here -- POSIX paths and Windows
 * drive paths -- and leaves anything else alone.
 */

/**
 * Convert a filesystem path to a file:// URI, spelled the way VS Code spells it
 * (vscode-uri's `URI.file(p).toString()`): every character outside
 * [A-Za-z0-9-._~] percent-encoded, and a drive letter lower-cased with its
 * colon encoded. An editor and the workspace scan then name a file alike.
 */
export function pathToUri(path: string): string {
  let p = path.replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(p)) p = p[0].toLowerCase() + p.slice(1);
  if (!p.startsWith('/')) p = '/' + p;   // 'c:/x' -> '/c:/x'
  return 'file://' + p.split('/').map(encodeSegment).join('/');
}

function encodeSegment(s: string): string {
  return encodeURIComponent(s)
    .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

/**
 * The one spelling of a URI that keys the index. A file:// URI is re-encoded
 * as `pathToUri` would; anything else (untitled:, malformed) is left alone.
 */
export function canonicalUri(uri: string): string {
  if (!uri.startsWith('file://')) return uri;
  try {
    return pathToUri(uriToPath(uri));
  } catch {
    return uri;   // a bad %-escape: no other spelling to match anyway
  }
}

/** Convert a file:// URI back to a filesystem path. Non-file URIs pass through. */
export function uriToPath(uri: string): string {
  if (!uri.startsWith('file://')) return uri;
  let p = decodeURIComponent(uri.slice('file://'.length));
  // Strip a leading slash from Windows drive paths: '/C:/x' -> 'C:/x'
  if (/^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
  return p;
}

/** Join path segments with '/', collapsing duplicate separators and '.'/'..'. */
export function joinPath(...parts: string[]): string {
  return normalizePath(parts.filter(p => p.length > 0).join('/'));
}

/**
 * Collapse '.', '..', and duplicate separators. Node's `path` does this for the
 * real filesystem, but MemFileSystem keys are literal strings -- so paths must
 * be normalized before they are looked up, or '/a/b/../c' misses '/a/c'.
 */
export function normalizePath(path: string): string {
  const p = path.replace(/\\/g, '/');
  const absolute = p.startsWith('/');
  const out: string[] = [];

  for (const segment of p.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      // A leading '..' on a relative path has nothing to pop and must be kept.
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop();
      else if (!absolute) out.push('..');
      continue;
    }
    out.push(segment);
  }

  return (absolute ? '/' : '') + out.join('/');
}
