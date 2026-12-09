import { TextEdit } from '../types/TextEdit.js';
import { SourceRange } from '../types/SourceRange.js';
import { IConfiguration } from '../io/IConfiguration.js';
import { WorkspaceIndex } from '../index/WorkspaceIndex.js';
import type { CstApi } from '../format/Cst.js';
import { formatSafely, type SafeResult } from '../format/Verify.js';
import { formatSource } from '../format/rules/index.js';
import { DEFAULT_STYLE, Style } from '../format/Style.js';
import { resolveStyle, type ResolvedStyle } from '../format/StyleFiles.js';
import { formatterCstApi } from '../parser/ParserHost.js';
import type { IFileSystem } from '../io/IFileSystem.js';
import { uriToPath } from '../io/UriUtils.js';

/** Where `formatFile` looks for `.pssfmt` files: the filesystem and the workspace roots (paths). */
export interface StyleFileSource {
  fs: IFileSystem;
  roots?: readonly string[];
}

/**
 * Whitespace-only formatter.
 *
 * The formatter re-indents lines by brace depth, strips trailing whitespace
 * and adds a final newline. It never adds, removes or reorders a token, and
 * never touches the inside of a comment or string (so `"""` template bodies
 * pass through byte for byte). An earlier AST-rebuilding formatter dropped
 * every construct it had no case for -- constraints, execs, comments,
 * annotations; a layout-aware formatter needs pssfmt's CST, which the WASM
 * parser does not expose yet (docs/development/pss31-plan.md, Step 6).
 *
 * Lines left as written:
 *  - lines that start inside a block comment or a string;
 *  - continuation lines that start inside `( )` or `[ ]`;
 *  - lines between `// pssfmt off` and `// pssfmt on`.
 *
 * Returns no edits when braces do not balance; callers holding an index use
 * `formatFile`, which also refuses a file that does not parse.
 *
 * When the parser has the formatter's CST API (`cstApi`, by default the
 * server's parser), the pssfmt rules run as well, behind their fail-safe:
 * first the whitespace pass above, then `formatSource` on its result. The
 * rules copy the bodies they have no rules for yet (constraints, activities,
 * execs) unchanged, so without the first pass those bodies would keep a bad
 * indent. Both passes use one `Style` (`style`, by default the editor's
 * settings over pssfmt's defaults: `settingsStyle`), so their indents agree.
 * If the fail-safe rejects the rules' output, the whitespace edits alone are
 * returned. A parser without the API, or `cstApi` = `null`, gets the
 * whitespace path only.
 */
export function formatDocument(
  source: string,
  config?: IConfiguration,
  cstApi: CstApi | null | undefined = formatterCstApi,
  style: Style = settingsStyle(config),
): TextEdit[] {
  if (cstApi) {
    const safe = formatWithRules(cstApi, source, style);
    if (safe.ok) return minimalEdit(source, safe.text);
  }
  return whitespaceEdits(source, style);
}

/**
 * The editor's format settings over pssfmt's defaults: `pss.format.indentSize`
 * is `indent_width`, `pss.format.insertFinalNewline` is `insert_final_newline`.
 */
export function settingsStyle(config?: IConfiguration): Style {
  if (!config) return DEFAULT_STYLE;
  return DEFAULT_STYLE.evolve({
    indentWidth: config.get('pss.format.indentSize', DEFAULT_STYLE.indentWidth),
    insertFinalNewline: config.get('pss.format.insertFinalNewline', DEFAULT_STYLE.insertFinalNewline),
  });
}

/**
 * The style Format uses for `uri`: the `.pssfmt` (or `pyproject.toml`
 * `[tool.pssfmt]`) governing it when there is one, else `settingsStyle`.
 * Throws `ConfigError` for a broken configuration file.
 */
export function styleFor(uri: string, config?: IConfiguration, files?: StyleFileSource): ResolvedStyle {
  const fallback = settingsStyle(config);
  if (!files) return { style: fallback };
  return resolveStyle(files.fs, uriToPath(uri), fallback, files.roots ?? []);
}

/** The CST path of `formatDocument`: whitespace pass, then the pssfmt rules, behind the fail-safe. */
export function formatWithRules(cstApi: CstApi, source: string, style: Style = DEFAULT_STYLE): SafeResult {
  return formatSafely(cstApi, source, (s) => formatSource(cstApi, reindent(s, style), { style }), {
    allowDroppedSemicolons: style.dropsOptionalSemicolons(),
    allowAddedSemicolons: style.addsOptionalSemicolons(),
  });
}

/** `source` after the whitespace-only pass of `formatDocument`. */
function reindent(source: string, style: Style): string {
  const edits = whitespaceEdits(source, style);
  if (edits.length === 0) return source;
  const lines = source.split('\n');
  let tail = '';
  for (const e of edits) {
    const line = e.range.start.line;
    if (e.newText === '\n') tail = '\n';
    else lines[line] = e.newText + (lines[line].endsWith('\r') ? '\r' : '');
  }
  return lines.join('\n') + tail;
}

/** The whitespace-only edits: re-indent by brace depth, trim, final newline. */
function whitespaceEdits(source: string, style: Style): TextEdit[] {
  const unit = style.useTabs ? '\t' : ' '.repeat(style.indentWidth);
  const lines = scanLines(source);
  if (lines === undefined) return [];

  const edits: TextEdit[] = [];
  const raw = source.split('\n');
  for (let i = 0; i < raw.length; i++) {
    const info = lines[i];
    const cr = raw[i].endsWith('\r') ? '\r' : '';
    const body = cr ? raw[i].slice(0, -1) : raw[i];
    let next = body;
    if (info.reindent) {
      const content = body.trimStart();
      const depth = Math.max(0, info.depth - (content.startsWith('}') ? 1 : 0));
      next = content === '' ? '' : unit.repeat(depth) + content;
    }
    if (info.trimEnd) next = next.trimEnd();
    if (next !== body) {
      edits.push({
        range: { start: { line: i, character: 0 }, end: { line: i, character: body.length } },
        newText: next,
      });
    }
  }

  if (style.insertFinalNewline && source.length > 0 && !source.endsWith('\n')) {
    const last = raw.length - 1;
    edits.push({
      range: { start: { line: last, character: raw[last].length }, end: { line: last, character: raw[last].length } },
      newText: '\n',
    });
  }
  return edits;
}

/**
 * Format a range within a document. Falls back to full document formatting.
 */
export function formatRange(
  source: string,
  range: SourceRange,
  config?: IConfiguration,
): TextEdit[] {
  return formatDocument(source, config);
}

/**
 * Format a file held by the index. Returns no edits for an unknown file or
 * one with a syntax error: brace depth is not trustworthy there, and the user
 * is mid-edit. With `files`, a `.pssfmt` governing the file sets the style
 * (`styleFor`); a broken one throws `ConfigError` rather than format with
 * a style the user did not write.
 */
export function formatFile(
  uri: string,
  index: WorkspaceIndex,
  config?: IConfiguration,
  cstApi: CstApi | null | undefined = formatterCstApi,
  files?: StyleFileSource,
): TextEdit[] {
  const text = index.getText(uri);
  if (text === undefined || !index.parses(uri)) return [];
  return formatDocument(text, config, cstApi, styleFor(uri, config, files).style);
}

/** One edit replacing the span where `before` and `after` differ; none when they are equal. */
export function minimalEdit(before: string, after: string): TextEdit[] {
  if (before === after) return [];
  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && before[start] === after[start]) start++;
  let end = 0;
  while (end < max - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  // Never split a `\r\n` or a surrogate pair: a position between them is not a real one.
  const splits = (t: string, i: number): boolean =>
    i > 0 && i < t.length && ((t[i - 1] === '\r' && t[i] === '\n') || /[\ud800-\udbff]/.test(t[i - 1]));
  while (splits(before, start) || splits(after, start)) start--;
  while (splits(before, before.length - end) || splits(after, after.length - end)) end--;
  return [{
    range: { start: positionAt(before, start), end: positionAt(before, before.length - end) },
    newText: after.slice(start, after.length - end),
  }];
}

function positionAt(text: string, offset: number): { line: number; character: number } {
  let line = 0;
  let lineStart = 0;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) {
    line++;
    lineStart = i + 1;
  }
  return { line, character: offset - lineStart };
}

interface LineInfo {
  /** Brace depth at the start of the line. */
  depth: number;
  /** The line starts outside comments, strings and brackets, and formatting is on. */
  reindent: boolean;
  /** The line ends outside a block comment and a string, and formatting is on. */
  trimEnd: boolean;
}

/** Lex just enough of PSS to know, per line, the brace depth and what the line starts and ends in. */
function scanLines(source: string): LineInfo[] | undefined {
  const lines: LineInfo[] = [];
  let braces = 0;
  let brackets = 0;
  let mode: 'code' | 'block' | 'string' | 'triple' = 'code';
  let off = false;

  const n = source.length;
  let lineStart = 0;
  let lineOff = false;
  let i = 0;
  let current: LineInfo = { depth: 0, reindent: true, trimEnd: true };
  lines.push(current);
  while (i <= n) {
    if (i === n || source[i] === '\n') {
      current.trimEnd = mode === 'code' && !lineOff;
      if (i === n) break;
      i++;
      lineStart = i;
      lineOff = off;
      if (mode === 'string') mode = 'code'; // an unterminated "..." ends at the line
      current = { depth: braces, reindent: mode === 'code' && brackets === 0 && !off, trimEnd: true };
      lines.push(current);
      continue;
    }
    const c = source[i];
    if (mode === 'block') {
      if (c === '*' && source[i + 1] === '/') { mode = 'code'; i += 2; } else i++;
      continue;
    }
    if (mode === 'triple') {
      if (source.startsWith('"""', i)) { mode = 'code'; i += 3; } else i++;
      continue;
    }
    if (mode === 'string') {
      if (c === '\\' && source[i + 1] !== '\n') i += 2;
      else { if (c === '"') mode = 'code'; i++; }
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      let end = source.indexOf('\n', i);
      if (end < 0) end = n;
      const comment = source.slice(i, end).replace(/\r$/, '').trim();
      if (source.slice(lineStart, i).trim() === '') {
        if (comment === '// pssfmt off') off = true;
        else if (comment === '// pssfmt on') off = false;
      }
      i = end;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') { mode = 'block'; i += 2; continue; }
    if (source.startsWith('"""', i)) { mode = 'triple'; i += 3; continue; }
    if (c === '"') { mode = 'string'; i++; continue; }
    if (c === '{') braces++;
    else if (c === '}') { if (--braces < 0) return undefined; }
    else if (c === '(' || c === '[') brackets++;
    else if (c === ')' || c === ']') { if (--brackets < 0) return undefined; }
    i++;
  }
  if (braces !== 0 || brackets !== 0 || mode === 'block' || mode === 'triple') return undefined;
  return lines;
}
