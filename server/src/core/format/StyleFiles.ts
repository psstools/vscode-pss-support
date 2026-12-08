/**
 * Finding the `.pssfmt` that governs a file: pssfmt's `config.find_config`
 * and `Resolver`, through `IFileSystem`.
 *
 * From the file's directory upward, the first directory that provides a
 * configuration wins (`.pssfmt`, then a `pyproject.toml` with a
 * `[tool.pssfmt]` table); the chain is not merged. The search stops at a
 * version-control root (inclusive, so a `.pssfmt` beside `.git` is found) and,
 * unlike pssfmt, also at a workspace root, so a file outside every repository
 * is not restyled by a `.pssfmt` in the user's home directory.
 *
 * Nothing is cached: Format is run by hand, and a lookup is a few `exists`
 * calls, so an edited `.pssfmt` applies on the next Format without a watcher.
 */

import type { IFileSystem } from '../io/IFileSystem.js';
import { joinPath } from '../io/UriUtils.js';
import { ConfigError, styleFromTable } from './Config.js';
import { Style } from './Style.js';
import { parseToml, type TomlTable } from './Toml.js';

export const CONFIG_NAME = '.pssfmt';
export const PYPROJECT = 'pyproject.toml';
export const VCS_MARKERS: readonly string[] = ['.git', '.hg', '.svn'];

/** A style and the file it came from; no `origin` means no file applied. */
export interface ResolvedStyle {
  style: Style;
  origin?: string;
}

/**
 * The `[tool.pssfmt]` section of a `pyproject.toml`, header included, or
 * `undefined`. Only that section is parsed, so the rest of the file may use
 * TOML that `parseToml` does not read. A header is a line starting at column
 * 0 with `[`, as every `pyproject.toml` writes them.
 */
export function pssfmtSection(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const header = /^\[\[?\s*([^\]]*?)\s*\]\]?\s*(#.*)?$/;
  const start = lines.findIndex((l) => header.exec(l)?.[1].replace(/\s+/g, '') === 'tool.pssfmt');
  if (start < 0) return undefined;
  let end = start + 1;
  while (end < lines.length && !header.test(lines[end])) end++;
  return lines.slice(start, end).join('\n');
}

/**
 * The option table in `path`, or `null` for a `pyproject.toml` without a
 * `[tool.pssfmt]` table (the search carries on past it). A `.pssfmt` always
 * counts, an empty one included: it says "stop here, use the defaults".
 */
export function loadTable(fs: IFileSystem, path: string): Readonly<Record<string, unknown>> | null {
  const text = fs.readFile(path);
  if (text === undefined) throw new ConfigError(path, 'cannot read the file');
  if (!path.endsWith(`/${PYPROJECT}`) && path !== PYPROJECT) return parseToml(text, path);

  const section = pssfmtSection(text);
  if (section === undefined) return null;
  const tool = parseToml(section, path).tool as TomlTable;
  const table = tool.pssfmt;
  if (typeof table !== 'object' || Array.isArray(table)) throw new ConfigError(path, '[tool.pssfmt] must be a table');
  return table;
}

function parentOf(dir: string): string | undefined {
  const trimmed = dir.replace(/\/+$/, '');
  const slash = trimmed.lastIndexOf('/');
  if (slash < 0) return undefined;
  const parent = slash === 0 ? '/' : trimmed.slice(0, slash);
  return parent === dir ? undefined : parent;
}

function samePath(a: string, b: string): boolean {
  return a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
}

/**
 * The configuration governing directory `start`, or `undefined` for none.
 * Stops after a VCS root or any of `roots`, whichever comes first.
 */
export function findConfig(
  fs: IFileSystem,
  start: string,
  roots: readonly string[] = [],
): { path: string; table: Readonly<Record<string, unknown>> } | undefined {
  for (let dir: string | undefined = start; dir !== undefined; dir = parentOf(dir)) {
    for (const name of [CONFIG_NAME, PYPROJECT]) {
      const candidate = joinPath(dir, name);
      if (!fs.exists(candidate) || fs.isDirectory(candidate)) continue;
      const table = loadTable(fs, candidate);
      if (table !== null) return { path: candidate, table };
    }
    if (VCS_MARKERS.some((m) => fs.exists(joinPath(dir as string, m)))) break;
    if (roots.some((r) => samePath(r, dir as string))) break;
  }
  return undefined;
}

/**
 * The style for the file at `filePath`. A configuration file wins outright
 * and is applied over pssfmt's defaults, so Format gives what the `pssfmt`
 * command gives in that repository; without one, `fallback` (the editor's
 * settings). Throws `ConfigError` for a broken file.
 */
export function resolveStyle(
  fs: IFileSystem,
  filePath: string,
  fallback: Style,
  roots: readonly string[] = [],
  defaults?: Style,
): ResolvedStyle {
  const dir = parentOf(filePath.replace(/\\/g, '/'));
  const found = dir === undefined ? undefined : findConfig(fs, dir, roots);
  if (found === undefined) return { style: fallback };
  return { style: styleFromTable(found.table, found.path, defaults), origin: found.path };
}
