/**
 * Regions the formatter copies rather than composes (`formatter.md` 4.3, 5.3).
 *
 * Ported from pssfmt `verbatim.py`. Two kinds of region:
 *
 * - Target-template strings and other multi-line tokens. No rule handles them:
 *   an unhandled node is already emitted byte for byte.
 * - The escape hatches `// pssfmt off`, `// pssfmt on` and `// pssfmt ignore`
 *   (either comment syntax).
 *
 * `verbatimLines` answers "which output lines did the formatter not choose?"
 * for the style checks; `scanHatches` resolves directives to code positions.
 */

import { Token } from './Cst.js';
import { Comment, TriviaMap } from './Trivia.js';

/** The directives, exactly as section 5.3 spells them. */
export const DIRECTIVES = Object.freeze(['off', 'on', 'ignore'] as const);

export type Directive = (typeof DIRECTIVES)[number];

/**
 * The directive `comment` is, or `null` for an ordinary comment.
 *
 * The match is exact: the body, markers and surrounding whitespace removed,
 * must be `pssfmt` plus one directive. `// we should turn pssfmt off here` is
 * prose, and a substring match would switch the formatter off for the file.
 */
export function directiveOf(comment: string): Directive | null {
  let body = comment.trim();
  if (body.startsWith('//')) {
    body = body.slice(2);
  } else if (body.startsWith('/*') && body.endsWith('*/')) {
    body = body.slice(2, -2);
  } else {
    return null;
  }
  const parts = body.split(/\s+/).filter((p) => p.length > 0);
  if (parts.length !== 2 || parts[0] !== 'pssfmt' || !(DIRECTIVES as readonly string[]).includes(parts[1])) {
    return null;
  }
  return parts[1] as Directive;
}

/**
 * The identity of a hatch: the index of an `off` range, or `ignore:<pos>`
 * for an `ignore` anchor. Compare with `===`.
 */
export type HatchRegion = number | string;

/**
 * Which code positions (indices into `TriviaMap.codeIndices`) the author told
 * the formatter to leave alone. `ranges` are settled by the scan; `ignores`
 * are anchors whose extent ("the construct starting here") the tree decides.
 */
export class Hatches {
  /** Inclusive `[first, last]` code-position ranges under `off`. */
  readonly ranges: readonly (readonly [number, number])[];
  /** Code positions at which `ignore` was seen. */
  readonly ignores: ReadonlySet<number>;

  constructor(init: { ranges?: readonly (readonly [number, number])[]; ignores?: Iterable<number> } = {}) {
    this.ranges = Object.freeze((init.ranges ?? []).map((r) => Object.freeze([r[0], r[1]] as const)));
    this.ignores = new Set(init.ignores ?? []);
    Object.freeze(this);
  }

  /** True when there are no directives at all. */
  get isEmpty(): boolean {
    return this.ranges.length === 0 && this.ignores.size === 0;
  }

  /**
   * The hatch covering `first..last`, or `null`. A span inside a range, or
   * straddling one of its ends, is in it; a span strictly containing a range
   * is not (the caller recurses and finds the hatch at its own level).
   */
  regionOf(first: number, last: number): HatchRegion | null {
    if (this.ignores.has(first)) {
      return `ignore:${first}`;
    }
    for (let i = 0; i < this.ranges.length; i++) {
      const [lo, hi] = this.ranges[i];
      if (lo <= first && last <= hi) return i;
      if (first <= lo && hi <= last) continue;
      if (first <= hi && last >= lo) return i;
    }
    return null;
  }
}

/** The answer for a file with no directives. */
export const NO_HATCHES = new Hatches();

/**
 * Resolves the directives in `trivia` to code positions. A leading comment of
 * the token at `p` applies from `p`; a trailing one from `p + 1`.
 *
 * Malformed input never throws: `off` without `on` runs to the end of the
 * file; `on` without `off` and `off` inside `off` are ignored; an empty
 * region is not recorded; `ignore` inside a range is still recorded.
 * Directives after the last code token have nothing to apply to.
 */
export function scanHatches(trivia: TriviaMap): Hatches {
  const code = trivia.codeIndices;
  const n = code.length;
  const ranges: [number, number][] = [];
  const ignores = new Set<number>();
  let openAt: number | null = null;

  const apply = (verb: Directive, at: number): void => {
    if (verb === 'off') {
      if (openAt === null) openAt = at;
    } else if (verb === 'on') {
      if (openAt !== null) {
        if (at - 1 >= openAt) ranges.push([openAt, at - 1]);
        openAt = null;
      }
    } else {
      ignores.add(at);
    }
  };

  const scan = (comments: readonly Comment[], at: number): void => {
    for (const comment of comments) {
      const verb = directiveOf(comment.text);
      if (verb !== null) apply(verb, at);
    }
  };

  for (let pos = 0; pos < n; pos++) {
    const entry = trivia.of(code[pos]);
    // Leading then trailing: stream order.
    scan(entry.leading, pos);
    scan(entry.trailing, pos + 1);
  }

  if (openAt !== null && openAt < n) {
    ranges.push([openAt, n - 1]);
  }

  if (ranges.length === 0 && ignores.size === 0) {
    return NO_HATCHES;
  }
  return new Hatches({ ranges, ignores });
}

/** Python's `len(text.splitlines())`. */
function lineCount(text: string): number {
  // eslint-disable-next-line no-control-regex -- Python's splitlines breaks on the C0 separators
  const parts = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  return parts[parts.length - 1] === '' ? parts.length - 1 : parts.length;
}

/**
 * 1-based lines of `text` the formatter copied rather than composed.
 *
 * - The continuation lines of any multi-line token (not the line it starts
 *   on, and not a `//` comment's own trailing newline).
 * - Every line from a `pssfmt off` comment through its `on` (or to the end).
 *
 * `pssfmt ignore` is not covered: its extent is a tree fact. `tokens` is the
 * lexed `text` (`tokenize(api, text)` or a parse's `tokens`).
 */
export function verbatimLines(text: string, tokens: Iterable<Token>): Set<number> {
  const lastLine = lineCount(text);
  const lines = new Set<number>();
  const addRange = (from: number, toExclusive: number): void => {
    for (let l = from; l < toExclusive; l++) lines.add(l);
  };
  let hatchFrom: number | null = null;
  for (const token of tokens) {
    if (token.text.trim() === '') continue;
    const body = token.text.replace(/\n+$/, '');
    const spanned = body.split('\n').length - 1;
    if (spanned) addRange(token.line + 1, token.line + spanned + 1);
    const verb = directiveOf(token.text);
    if (verb === 'off') {
      if (hatchFrom === null) hatchFrom = token.line;
    } else if (verb === 'on' && hatchFrom !== null) {
      addRange(hatchFrom, token.line + 1);
      hatchFrom = null;
    }
  }
  if (hatchFrom !== null) addRange(hatchFrom, lastLine + 1);
  return lines;
}
