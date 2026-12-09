/**
 * Post-layout column alignment, and the four alignment modes.
 *
 * Ported from pssfmt `layout/align.py`. This pass runs **after** line
 * breaking, never before, so alignment can never influence a fit decision.
 * Line breaking decides where lines end; this decides how the columns inside
 * a run of finished lines line up. Doing it in the other order makes the two
 * mutually recursive.
 *
 * ## The marker protocol
 *
 * A rule marks a column stop by emitting `ALIGN_MARK` immediately before the
 * whitespace it wants controlled, and leaves the author's original spacing
 * after it:
 *
 *     text('bit[8] addr;') + ALIGN_MARK + text('   // the register offset')
 *
 * The mark measures zero columns (see `charWidth`), so it is invisible to the
 * engine. Carrying the original spacing *after* the mark is what makes
 * `preserve` and `infer` implementable at all: by the time this pass runs, the
 * source is gone, and the only record of what the author did is what the rule
 * brought along.
 *
 * The author's spacing travels in two parts, and `columnStop` builds both.
 * The floor -- the gap `flush-left` would leave -- is real spaces, which the
 * engine measures. Anything the author had beyond that is `PAD_MARK`, one per
 * column, which the engine measures as zero and this pass reads as a space.
 * Measuring the author's padding instead let the engine break a line that only
 * overflowed because of padding this pass then removed; formatting the output
 * again found the line fitting and joined it back up, and the fail-safe
 * declined the file as non-idempotent. Fit is therefore decided on the
 * flush-left width, so it comes out the same whether or not the padding is
 * still there.
 *
 * ## The four modes
 *
 * Taken from verible, the closest peer formatter, which also defaults to
 * `infer`. Measured over the PSS test corpus, hand-written code aligns its
 * trailing comments in every run of three or more lines, and machine-generated
 * code aligns none of them. A global `align` would column-ise generated output
 * nobody asked to be aligned; a global `flush-left` would destroy hand-built
 * register tables. `infer` reproduces both.
 *
 * - `align` -- pad each column to the widest cell in its group.
 * - `flush-left` -- one space at each column stop. No padding.
 * - `preserve` -- leave the author's spacing exactly as it was.
 * - `infer` -- per group: if the author already had this block aligned, align
 *   it; otherwise flush it left.
 *
 * ## Abandon-if-over-limit
 *
 * Copied verbatim from verible: if aligning a group would push any of its
 * lines past `printWidth`, the whole group falls back to flush-left. Alignment
 * never causes an overflow -- which is what lets it stay on by default. A
 * block `infer` *reproduces* is exempt: it is the author's table as written,
 * and is kept even where the author padded it past the width.
 */

import { widthOf } from './width.js';

/**
 * Zero-width sentinel marking a column stop. NUL is used because it cannot
 * occur in PSS source (the lexer would have rejected the file long before
 * here), so a mark can never collide with content.
 */
export const ALIGN_MARK = '\x00';

/**
 * Zero-width stand-in for one column of the author's padding after an
 * `ALIGN_MARK`. It only has this meaning inside the run of spacing that
 * directly follows a mark; anywhere else it is left alone, because a
 * `Verbatim` payload may hold a literal one.
 */
export const PAD_MARK = '\x01';

// A column stop and the spacing after it, padding included.
// eslint-disable-next-line no-control-regex
const STOP_RUN = /\x00[ \x01]*/g;

const DEFAULT_MIN_SPACING = 1;

/** `s` repeated `n` times; empty for `n <= 0`, as Python's `s * n` is. */
function rep(s: string, n: number): string {
  return n > 0 ? s.repeat(n) : '';
}

/**
 * A column stop followed by `spacing` columns of spacing.
 *
 * Only the first `min(spacing, floor)` columns are spaces the engine measures;
 * the rest is `PAD_MARK`, which it does not. `floor` is the gap `flush-left`
 * leaves at this stop, so a line the engine judged to fit still fits once this
 * pass has flushed it.
 *
 * `measured` makes all of it spaces, for `preserve`: that mode keeps the
 * author's spacing whatever the width, so line breaking has to see it.
 */
export function columnStop(
  spacing: number,
  floor: number,
  { measured = false }: { measured?: boolean } = {},
): string {
  const seen = measured ? spacing : Math.min(spacing, floor);
  return ALIGN_MARK + rep(' ', seen) + rep(PAD_MARK, spacing - seen);
}

/** `text` with its stops removed and the padding after them made spaces. */
function plain(text: string): string {
  return text.replace(STOP_RUN, (m) => rep(' ', m.length - 1));
}

/** How a group of column stops is resolved. */
export const AlignMode = {
  ALIGN: 'align',
  FLUSH_LEFT: 'flush-left',
  PRESERVE: 'preserve',
  INFER: 'infer',
} as const;
export type AlignMode = (typeof AlignMode)[keyof typeof AlignMode];

/**
 * What terminates a run of lines that align together.
 *
 * Mirrors verible's `--alignment_group_boundary`. Indentation changes always
 * terminate a group regardless of this setting: a member at one nesting depth
 * and a member at another are not a table, and aligning across the two
 * produces the drifting-column effect that makes people turn alignment off.
 */
export const GroupBoundary = {
  NONE: 'none',
  BLANK_LINES: 'blank-lines',
  SEPARATOR_COMMENTS: 'separator-comments',
  BLANK_LINES_AND_SEPARATOR_COMMENTS: 'blank-lines-and-separator-comments',
} as const;
export type GroupBoundary = (typeof GroupBoundary)[keyof typeof GroupBoundary];

// Python's `str.isspace()` set, so `\s` and `strip()` mean what they mean in
// pssfmt (JS `\s` adds U+FEFF and lacks U+001C..U+001F and U+0085).
const PY_SPACE = '\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';

// `//====`, `//-----`, `/* ***** */` and friends: a comment whose body is one
// punctuation character repeated. Authors use these as section rules, and a
// section rule is exactly where one table ends and the next begins. Python's
// Unicode `\w` is spelled `[\p{L}\p{N}_]` here, since JS `\w` is ASCII-only.
const SEPARATOR_COMMENT = new RegExp(
  `^[${PY_SPACE}]*(\\/\\/+|\\/\\*)[${PY_SPACE}]*(?<body>([^\\p{L}\\p{N}_${PY_SPACE}])\\3{2,})` +
    `[${PY_SPACE}]*(\\*\\/)?[${PY_SPACE}]*$`,
  'u',
);

const BLANK = new RegExp(`^[${PY_SPACE}]*$`, 'u');

/**
 * Remove every column stop, leaving the spacing that follows it.
 *
 * This is the `preserve` implementation, and also what a caller uses when it
 * wants no alignment pass at all.
 */
export function stripMarks(text: string): string {
  return plain(text);
}

/**
 * A cell whose content is a comment. Used for one thing: giving the
 * trailing-comment column its own minimum spacing (`S-18`).
 */
const IS_COMMENT = /^(\/\/|\/\*)/;

/** Options for `alignText`. */
export interface AlignOptions {
  mode?: AlignMode;
  boundary?: GroupBoundary;
  printWidth?: number;
  minSpacing?: number;
  commentSpacing?: number | null;
}

/**
 * Resolve every column stop in `text`.
 *
 * `text` is the engine's output, complete with `ALIGN_MARK` sentinels. The
 * result contains none.
 *
 * `commentSpacing` is `minSpacing` for a cell that **is** a comment, and it
 * exists because `spaces_before_trailing_comment` (`S-18`) is an option about
 * one column rather than about all of them. Raising `minSpacing` instead would
 * widen the `=` of a declaration and the statement after a `match` arm's `:`
 * too, which is a different setting with different evidence behind it.
 *
 * A per-column minimum rather than a per-column *target*: this only ever
 * raises the floor a flushed or freshly-computed column lands on. It cannot
 * move a column the author built, because `infer` reproduces those untouched.
 *
 * `undefined`/`null` means "the same as `minSpacing`".
 */
export function alignText(
  text: string,
  {
    mode = AlignMode.INFER,
    boundary = GroupBoundary.BLANK_LINES,
    printWidth = 100,
    minSpacing = DEFAULT_MIN_SPACING,
    commentSpacing = null,
  }: AlignOptions = {},
): string {
  if (!text.includes(ALIGN_MARK)) {
    return text;
  }
  if (mode === AlignMode.PRESERVE) {
    return stripMarks(text);
  }

  const cSpacing = commentSpacing ?? minSpacing;
  const lines = text.split('\n');
  const parsed = lines.map(parseLine);

  const out: (string | null)[] = new Array<string | null>(lines.length).fill(null);
  for (const [start, stop] of groups(lines, parsed, boundary)) {
    resolveGroup(lines, parsed, start, stop, mode, printWidth, minSpacing, cSpacing, out);
  }

  lines.forEach((line, i) => {
    if (out[i] === null) {
      out[i] = plain(line);
    }
  });
  const done = out as string[];
  if (mode === AlignMode.INFER) {
    for (const chain of commentChains(lines, parsed, boundary)) {
      resolveCommentChain(parsed, chain, printWidth, cSpacing, done);
    }
  }
  return done.join('\n');
}

// --------------------------------------------------------------------------
// Line parsing
// --------------------------------------------------------------------------

/**
 * A line split at its column stops.
 *
 * `cells` are the contents between stops, with the author's padding removed;
 * `pads` are those removed widths, one per stop, kept so `infer` can ask what
 * the author actually did.
 */
class ParsedLine {
  constructor(
    readonly cells: string[],
    readonly pads: number[],
    readonly indent: number,
    readonly blank: boolean,
  ) {}

  get marked(): boolean {
    return this.cells.length > 1;
  }
}

// eslint-disable-next-line no-control-regex
const LEADING_PAD = /^[ \x01]+/;

function parseLine(line: string): ParsedLine {
  const raw = plain(line);
  const blank = BLANK.test(raw);
  const indent = raw.length - raw.replace(/^[ \t]+/, '').length;

  const parts = line.split(ALIGN_MARK);
  const cells = [parts[0]];
  const pads: number[] = [];
  for (const part of parts.slice(1)) {
    const stripped = part.replace(LEADING_PAD, '');
    pads.push(part.length - stripped.length);
    cells.push(stripped);
  }
  return new ParsedLine(cells, pads, indent, blank);
}

// --------------------------------------------------------------------------
// Grouping
// --------------------------------------------------------------------------

function isBoundary(line: string, parsed: ParsedLine, boundary: GroupBoundary): boolean {
  if (boundary === GroupBoundary.NONE) {
    return false;
  }
  if (
    parsed.blank &&
    (boundary === GroupBoundary.BLANK_LINES ||
      boundary === GroupBoundary.BLANK_LINES_AND_SEPARATOR_COMMENTS)
  ) {
    return true;
  }
  if (
    (boundary === GroupBoundary.SEPARATOR_COMMENTS ||
      boundary === GroupBoundary.BLANK_LINES_AND_SEPARATOR_COMMENTS) &&
    SEPARATOR_COMMENT.test(plain(line))
  ) {
    return true;
  }
  return false;
}

/**
 * Half-open `[start, stop)` ranges of lines that align together.
 *
 * A group runs until a configured boundary line, an indentation change, or the
 * end of the text. Unmarked lines inside a group are carried along but
 * contribute no cells -- so a single unmarked continuation line in the middle
 * of a declaration block does not split the table in two.
 */
function groups(
  lines: readonly string[],
  parsed: readonly ParsedLine[],
  boundary: GroupBoundary,
): [number, number][] {
  const result: [number, number][] = [];
  let start: number | null = null;
  let groupIndent: number | null = null;

  for (let i = 0; i < lines.length; i++) {
    const p = parsed[i];

    if (isBoundary(lines[i], p, boundary)) {
      // A boundary *line* -- a blank, or a separator comment. It belongs to
      // no group on either side.
      if (start !== null) {
        result.push([start, i]);
      }
      start = null;
      groupIndent = null;
      continue;
    }

    if (p.marked && groupIndent !== null && p.indent !== groupIndent) {
      // An indentation change ends the group -- and **opens the next one**,
      // which is the difference between this and a boundary line (`P3-8a`).
      // Before, the line that triggered the change joined no group at all and
      // its mark was never resolved, so it kept the author's spacing under
      // every mode, `flush-left` included.
      result.push([start as number, i]);
      start = null;
      groupIndent = null;
    }

    if (p.marked) {
      if (start === null) {
        start = i;
        groupIndent = p.indent;
      }
    } else if (start === null) {
      // Unmarked line outside any group: nothing to join.
      continue;
    }
  }

  if (start !== null) {
    result.push([start, lines.length]);
  }

  // Trim trailing unmarked lines off each group; they were only ever
  // passengers and including them makes the ranges harder to reason about.
  const trimmed: [number, number][] = [];
  for (const [s, e] of result) {
    let stop = e;
    while (stop > s && !parsed[stop - 1].marked) {
      stop--;
    }
    if (stop > s) {
      trimmed.push([s, stop]);
    }
  }
  return trimmed;
}

// --------------------------------------------------------------------------
// Column resolution
// --------------------------------------------------------------------------

function resolveGroup(
  lines: readonly string[],
  parsed: readonly ParsedLine[],
  start: number,
  stop: number,
  mode: AlignMode,
  printWidth: number,
  minSpacing: number,
  commentSpacing: number,
  out: (string | null)[],
): void {
  const members: number[] = [];
  for (let i = start; i < stop; i++) {
    if (parsed[i].marked) {
      members.push(i);
    }
  }

  if (mode === AlignMode.INFER) {
    // `infer` *reproduces* an aligned block rather than re-aligning it.
    // Re-aligning regularises padding to the tightest consistent column, which
    // for a block of equal-width cells is indistinguishable from flush-left.
    //
    // Decided per *run*, not per group (`P3-11c`); see `runs`. A group with a
    // single marked line is reproduced because one line is no evidence. A
    // *run* of one inside a larger group is the opposite: its neighbours are
    // marked and reach a different column -- evidence of a near-miss, which is
    // precisely what `infer` exists to flatten.
    //
    // A reproduced run is *not* held to the over-limit rule below. It is the
    // author's own table, and line breaking measured it flush-left (see
    // `columnStop`), so a run padded past the width stays as written.
    const lone = members.length < 2;
    for (const run of runs(parsed, members)) {
      if (lone || (run.length > 1 && wasAligned(parsed, run))) {
        for (const i of run) {
          out[i] = plain(lines[i]);
        }
      } else {
        emitFlushLeft(parsed, run, minSpacing, commentSpacing, out);
      }
    }
    return;
  }

  if (mode === AlignMode.FLUSH_LEFT) {
    emitFlushLeft(parsed, members, minSpacing, commentSpacing, out);
    return;
  }

  const targets = columnTargets(parsed, members, minSpacing, commentSpacing);
  const rendered = new Map<number, string>();
  for (const i of members) {
    rendered.set(i, emitWithTargets(parsed[i], targets, minSpacing, commentSpacing));
  }

  // Abandon alignment rather than overflow (verible's rule) -- but only when
  // alignment is what causes the overflow. A block containing one inherently
  // over-long line would otherwise lose its alignment for a reason alignment
  // cannot fix, which is a strictly worse result for the same overflow.
  if ([...rendered.values()].some((t) => widthOf(t) > printWidth)) {
    const flush = [...out];
    emitFlushLeft(parsed, members, minSpacing, commentSpacing, flush);
    if (members.every((i) => widthOf(flush[i] as string) <= printWidth)) {
      for (const i of members) {
        out[i] = flush[i];
      }
      return;
    }
  }

  for (const [i, textline] of rendered) {
    out[i] = textline;
  }
}

/**
 * The column the author's trailing comment on `p` starts at, or `null`.
 *
 * Measured on the line as laid out with the author's padding at every stop,
 * which is the same approximation `wasAligned` makes.
 */
function commentColumn(p: ParsedLine): number | null {
  if (!p.marked || !IS_COMMENT.test(p.cells[p.cells.length - 1])) {
    return null;
  }
  return sum(p.cells.slice(0, -1).map(widthOf)) + sum(p.pads);
}

function sum(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}

/** Python list ordering, for sorting chains of line indices. */
function compareLists(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  for (let k = 0; k < n; k++) {
    if (a[k] !== b[k]) {
      return a[k] - b[k];
    }
  }
  return a.length - b.length;
}

/**
 * Lines whose trailing comments are read as one column.
 *
 * The trailing-comment column is a table of its own, and the most common one
 * there is -- but the code columns are grouped in a way that cannot see it.
 * `runs` splits a group on its *first* stop, so a block whose code differs and
 * whose comments agree comes apart into runs of one; and `groups` ends a group
 * at every change of indentation, so a column that hangs off the `{` of each
 * branch of an `if` chain is split by the bodies between them.
 *
 * A chain is therefore built over the whole text: the commented lines at one
 * indentation, carried across lines nested deeper than it and across lines at
 * the same depth with no comment, and ended by a boundary line or a line
 * shallower than it. The chains of a nested block are built alongside. Every
 * chain has at least two lines; a single commented line is no evidence, and
 * is left as its group resolved it.
 */
function commentChains(
  lines: readonly string[],
  parsed: readonly ParsedLine[],
  boundary: GroupBoundary,
): number[][] {
  const chains: number[][] = [];
  // One open chain per depth, so a nested block's chain does not end the one
  // around it.
  const openChains = new Map<number, number[]>();

  const close = (depths: readonly number[]): void => {
    for (const d of depths) {
      const chain = openChains.get(d) as number[];
      openChains.delete(d);
      if (chain.length > 1) {
        chains.push(chain);
      }
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const p = parsed[i];
    if (p.blank || isBoundary(lines[i], p, boundary)) {
      close([...openChains.keys()]);
      continue;
    }
    close([...openChains.keys()].filter((d) => d > p.indent));
    if (commentColumn(p) !== null) {
      let chain = openChains.get(p.indent);
      if (chain === undefined) {
        chain = [];
        openChains.set(p.indent, chain);
      }
      chain.push(i);
    }
  }
  close([...openChains.keys()]);
  chains.sort(compareLists);
  return chains;
}

/**
 * `infer` for one comment chain, after the code columns are settled.
 *
 * The same decision `resolveGroup` makes for code, made again for the comment
 * column alone: a run of consecutive chain lines whose comments the author
 * started at one column -- with at least one padded past a single space, the
 * evidence `wasAligned` asks for -- keeps that column. It moves right only if
 * the settled code now reaches it, and then to the tightest column
 * `spaces_before_trailing_comment` allows; the run is left alone if that would
 * push a line over `printWidth`. A run of one is a near-miss its neighbours
 * disagree with, and is flushed.
 */
function resolveCommentChain(
  parsed: readonly ParsedLine[],
  chain: readonly number[],
  printWidth: number,
  commentSpacing: number,
  out: string[],
): void {
  const chainRuns: number[][] = [];
  for (const i of chain) {
    const last = chainRuns.length ? chainRuns[chainRuns.length - 1] : null;
    if (last && commentColumn(parsed[i]) === commentColumn(parsed[last[last.length - 1]])) {
      last.push(i);
    } else {
      chainRuns.push([i]);
    }
  }

  for (const run of chainRuns) {
    const heads = new Map<number, string>();
    for (const i of run) {
      const comment = parsed[i].cells[parsed[i].cells.length - 1];
      heads.set(i, out[i].slice(0, out[i].length - comment.length).replace(/ +$/, ''));
    }
    const headWidths = [...heads.values()].map(widthOf);
    let target = 0;
    if (
      run.length > 1 &&
      run.some((i) => parsed[i].pads[parsed[i].pads.length - 1] > DEFAULT_MIN_SPACING)
    ) {
      // The author's column, if the settled code still leaves a gap before
      // it: the floor is for columns this pass computes, and cannot move one
      // the author built.
      target = commentColumn(parsed[run[0]]) as number;
      if (headWidths.some((w) => w + DEFAULT_MIN_SPACING > target)) {
        target = Math.max(...headWidths.map((w) => w + commentSpacing));
      }
    }
    const floor = target ? DEFAULT_MIN_SPACING : commentSpacing;
    const rendered = new Map<number, string>();
    for (const i of run) {
      const head = heads.get(i) as string;
      rendered.set(
        i,
        head +
          rep(' ', Math.max(target - widthOf(head), floor)) +
          parsed[i].cells[parsed[i].cells.length - 1],
      );
    }
    let over = false;
    for (const [i, t] of rendered) {
      if (widthOf(t) > printWidth && widthOf(t) > widthOf(out[i])) {
        over = true;
        break;
      }
    }
    if (over) {
      continue;
    }
    for (const [i, t] of rendered) {
      out[i] = t;
    }
  }
}

/** The column `p`'s first stop reaches. A marked line always has one. */
function firstStop(p: ParsedLine): number {
  return widthOf(p.cells[0]) + p.pads[0];
}

/**
 * `members` split into maximal consecutive runs sharing a first column.
 *
 * `P3-11c`. A group is delimited by blank lines, and `infer` used to ask "is
 * *this whole group* aligned?" -- so one line that reached a different column
 * flushed the entire group, including the columns that did line up:
 *
 *     addr_handle_t h;
 *     addr_handle_t h2;
 *     h  = make_handle_from_claim(dst);      <- column 3, deliberately
 *     h2 = make_handle_from_handle(h, 4);    <- column 3
 *
 * Four marked lines, two tables, one group. A table is a run of lines that
 * reach the same column, and a group may hold several. The old rule is the
 * special case where the group is one run, so this can only preserve more.
 *
 * Runs are split on the **first** stop rather than on all of them, because
 * the first is what a reader sees as "the column"; a later stop that disagrees
 * is what `wasAligned` is for. Splitting on every stop would make each
 * disagreement its own run of one -- which would turn `infer` into `preserve`.
 */
function runs(parsed: readonly ParsedLine[], members: readonly number[]): number[][] {
  const result: number[][] = [];
  for (const i of members) {
    // Compared against the run's *last* member: "does this line continue the
    // one above it".
    const last = result.length ? result[result.length - 1] : null;
    if (last && firstStop(parsed[i]) === firstStop(parsed[last[last.length - 1]])) {
      last.push(i);
    } else {
      result.push([i]);
    }
  }
  return result;
}

/**
 * Did the author already have this block aligned?
 *
 * The signal is the author's own padding: a block is taken to be aligned when
 * every member reaches each column stop at the same column, and at least one
 * member needed more than the minimum spacing to get there. The second half of
 * that test is what stops a run of same-length declarations from being read
 * as a deliberate table. A single marked line is never a table.
 *
 * Note: this reads the columns as they stand *after* line breaking, an
 * approximation of the columns the author wrote. It is exact whenever the
 * cells before the stop were not themselves re-laid-out, which is the common
 * case for trailing comments and declaration bodies.
 */
function wasAligned(parsed: readonly ParsedLine[], members: readonly number[]): boolean {
  if (members.length < 2) {
    return false;
  }

  const ncols = Math.min(...members.map((i) => parsed[i].cells.length));
  if (ncols < 2) {
    return false;
  }

  let anyPadding = false;
  for (let col = 1; col < ncols; col++) {
    const columns = new Set<number>();
    for (const i of members) {
      const p = parsed[i];
      const reached = sum(p.cells.slice(0, col).map(widthOf)) + sum(p.pads.slice(0, col - 1));
      columns.add(reached + p.pads[col - 1]);
      if (p.pads[col - 1] > DEFAULT_MIN_SPACING) {
        anyPadding = true;
      }
    }
    if (columns.size !== 1) {
      return false;
    }
  }
  return anyPadding;
}

/**
 * Left-to-right column positions for each stop in the group.
 *
 * Computed cumulatively: column *n*'s target depends on where column *n-1*
 * put every member, so a wide cell early in the group pushes every later
 * column right for all of its members. Lines with fewer stops than the group
 * simply drop out of the later columns.
 */
function columnTargets(
  parsed: readonly ParsedLine[],
  members: readonly number[],
  minSpacing: number,
  commentSpacing: number,
): number[] {
  const ncols = Math.max(...members.map((i) => parsed[i].cells.length));
  const targets = new Array<number>(ncols).fill(0);
  const running = new Map<number, number>();
  for (const i of members) {
    running.set(i, widthOf(parsed[i].cells[0]));
  }

  for (let col = 1; col < ncols; col++) {
    const participants = members.filter((i) => col < parsed[i].cells.length);
    if (participants.length === 0) {
      continue;
    }
    const target = Math.max(
      ...participants.map(
        (i) =>
          (running.get(i) as number) + floorFor(parsed[i].cells[col], minSpacing, commentSpacing),
      ),
    );
    targets[col] = target;
    for (const i of participants) {
      running.set(i, target + widthOf(parsed[i].cells[col]));
    }
  }
  return targets;
}

/**
 * The minimum gap before `cell` -- wider for a trailing comment.
 *
 * `S-18` is an option about one column, so the floor is chosen from what the
 * cell *is* rather than from its index. Index would be wrong: a declaration
 * puts its comment in column 3 and a bind statement in column 2.
 */
function floorFor(cell: string, minSpacing: number, commentSpacing: number): number {
  return IS_COMMENT.test(cell) ? commentSpacing : minSpacing;
}

function emitWithTargets(
  p: ParsedLine,
  targets: readonly number[],
  minSpacing: number,
  commentSpacing: number,
): string {
  const parts = [p.cells[0]];
  let col = widthOf(p.cells[0]);
  for (let idx = 1; idx < p.cells.length; idx++) {
    const pad = Math.max(targets[idx] - col, floorFor(p.cells[idx], minSpacing, commentSpacing));
    parts.push(rep(' ', pad));
    parts.push(p.cells[idx]);
    col = col + pad + widthOf(p.cells[idx]);
  }
  return parts.join('');
}

function emitFlushLeft(
  parsed: readonly ParsedLine[],
  members: readonly number[],
  minSpacing: number,
  commentSpacing: number,
  out: (string | null)[],
): void {
  for (const i of members) {
    const p = parsed[i];
    const parts = [p.cells[0]];
    for (const cell of p.cells.slice(1)) {
      parts.push(rep(' ', floorFor(cell, minSpacing, commentSpacing)));
      parts.push(cell);
    }
    out[i] = parts.join('');
  }
}
