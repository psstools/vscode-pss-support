/**
 * Turning a stretch of original source into a Layout a rule can place.
 *
 * Ported from pssfmt `rules/emit.py`. Two ways to reproduce text no rule
 * formats, and the difference is whether it moves:
 *
 * - `verbatimLayout` -- unchanged, including its indentation. For text that
 *   must not move.
 * - `reindentedLayout` -- unchanged *relative to itself*, re-anchored to
 *   whatever column the enclosing `Indent` puts it at.
 *
 * A span holding a token whose own text spans lines is never re-indented: a
 * triple-quoted string (an `exec` target template, where moving it is a
 * semantic change) or a block comment (which may be an ASCII diagram). A `//`
 * comment token carries its own trailing newline, so the test is for a
 * newline with text after it. Tabs are a bail-out too: re-anchoring counts
 * columns, and a tab's width is a display setting.
 */

import { HARDLINE, HardLine, Verbatim, join, text, type Layout } from '../layout/index.js';
import type { Token } from '../Cst.js';
import type { TriviaMap } from '../Trivia.js';

// Python's `str.isspace()` set, so "blank" means what `not s.strip()` means in pssfmt.
// eslint-disable-next-line no-control-regex
const PY_BLANK = /^[\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/u;

/** Whether `s` is empty or whitespace only (pssfmt: `not s.strip()`). */
export function isBlank(s: string): boolean {
  return PY_BLANK.test(s);
}

/** Anything with token bounds: a `CstNode`, or a hand-built stand-in. */
export interface Spanned {
  readonly startToken?: number | null;
  readonly stopToken?: number | null;
}

function bisectLeft(xs: readonly number[], v: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function bisectRight(xs: readonly number[], v: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (v < xs[mid]) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Positions in `trivia.codeIndices` covered by `node`, inclusive, or `null`.
 *
 * `startToken`/`stopToken` are stream indices and need not be code tokens.
 * Widening *inwards* keeps the span within the node even when the bounds land
 * on trivia; leaking outwards would emit a neighbour's tokens twice.
 */
export function codeSpan(trivia: TriviaMap, node: Spanned | null | undefined): [number, number] | null {
  const start = node?.startToken;
  const stop = node?.stopToken;
  if (start === null || start === undefined || stop === null || stop === undefined || start < 0 || stop < start) {
    return null;
  }
  const code = trivia.codeIndices;
  const first = bisectLeft(code, start);
  const last = bisectRight(code, stop) - 1;
  if (first > last || first >= code.length || last < 0) {
    return null;
  }
  return [first, last];
}

/** Which ends of a span keep their trivia. */
export interface SpanEnds {
  /** Include the first code token's leading run (its original indentation). Default true. */
  leading?: boolean;
  /** Include the last code token's trailing run. Default true. */
  trailing?: boolean;
}

/**
 * Every token in code positions `first..last`, trivia included, in stream
 * order. Rebuilt from the trivia map -- the same walk the null formatter makes
 * -- so the two cannot drift.
 */
export function spanTokens(trivia: TriviaMap, first: number, last: number, ends: SpanEnds = {}): Token[] {
  const leading = ends.leading ?? true;
  const trailing = ends.trailing ?? true;
  const out: Token[] = [];
  for (let pos = first; pos <= last; pos++) {
    const entry = trivia.of(trivia.codeIndices[pos]);
    if (leading || pos !== first) out.push(...entry.rawLeading);
    out.push(entry.token as Token);
    if (trailing || pos !== last) out.push(...entry.rawTrailing);
  }
  return out;
}

/** `spanTokens`, concatenated. */
export function spanText(trivia: TriviaMap, first: number, last: number, ends: SpanEnds = {}): string {
  return spanTokens(trivia, first, last, ends)
    .map((tok) => tok.text)
    .join('');
}

/**
 * A member's own tokens, and the blank lines separating it from the last.
 *
 * A member owns its **own-line leading comments**, so everything from the
 * first leading comment onwards is reproduced exactly and only the whitespace
 * *before* the block is a layout decision. The blank count is unclamped:
 * `max_blank_lines` is the caller's question.
 */
export function blockOf(trivia: TriviaMap, first: number, last: number): [Token[], number] {
  const lead = trivia.of(trivia.codeIndices[first]).rawLeading;
  let start = lead.findIndex((tok) => tok.isComment);
  if (start < 0) start = lead.length;

  const separator = lead
    .slice(0, start)
    .map((tok) => tok.text)
    .join('');
  const blanks = Math.max(0, separator.split('\n').length - 2);

  const body = [...lead.slice(start), ...spanTokens(trivia, first, last, { leading: false })];
  return [body, blanks];
}

/**
 * True if any token's own *content* spans lines. Whitespace tokens are
 * skipped (their newlines are what re-anchoring rewrites), and a trailing
 * newline does not count (a `//` comment's terminator).
 */
function hasMultilinePayload(tokens: Iterable<{ readonly text: string }>): boolean {
  for (const tok of tokens) {
    if (isBlank(tok.text)) continue;
    if (tok.text.replace(/\n+$/, '').includes('\n')) return true;
  }
  return false;
}

/**
 * Whether `body` may be re-anchored to a different column: no multi-line
 * payload, and no tab **anywhere** (a tab reaching `widthOf` as `Text` aborts
 * the render, and `reindent` strips spaces only).
 */
export function isReindentable(tokens: Iterable<{ readonly text: string }>, body: string): boolean {
  return !hasMultilinePayload(tokens) && !body.includes('\t');
}

/**
 * Lines of `body`, each after the first dedented by `origin` -- the column the
 * block started at -- and never by more, so relative structure survives.
 */
export function reindent(body: string, origin: number): string[] {
  const lines = body.split('\n');
  const out = [lines[0]];
  for (const line of lines.slice(1)) {
    const indentLen = line.length - line.replace(/^ +/, '').length;
    out.push(line.slice(Math.min(indentLen, origin)));
  }
  return out;
}

/** `body` exactly, including its own indentation. Never re-anchored. */
export function verbatimLayout(body: string): Layout {
  return new Verbatim(body);
}

/**
 * `body` as lines the engine will indent, or verbatim if it must not move.
 * The verbatim fall-through is not a failure: it is a span the formatter is
 * not entitled to move.
 */
export function reindentedLayout(tokens: Iterable<{ readonly text: string }>, body: string, origin: number): Layout {
  if (!isReindentable(tokens, body)) {
    return verbatimLayout(body);
  }
  const lines = reindent(body, origin);
  if (lines.length === 1) {
    return text(lines[0]);
  }
  return join(
    HARDLINE,
    lines.map((line) => text(line)),
  );
}

/** A break, optionally preceded by blank lines. */
export function hardline(blankBefore = 0): Layout {
  return blankBefore === 0 ? HARDLINE : new HardLine(blankBefore);
}
