/**
 * Comment attachment (`formatter.md` section 3.1).
 *
 * Ported from pssfmt `trivia.py`. Given a lossless token stream, decides
 * which code token owns each comment and how much vertical space the author
 * left around it:
 *
 * 1. A comment on the same line as, and after, a token **trails** it.
 * 2. Otherwise it **leads** the next default-channel token.
 * 3. `blankLinesBefore` counts blank lines before the leading block (or the
 *    token), clamped to `maxBlankLines`.
 * 4. Comments with no following code token are **dangling** on `eof`; the
 *    empty-block case needs the tree, see `danglingBetween`.
 *
 * Rule 1 is literal: in `f(/* name *\/ x)` the comment trails `(`.
 * `commentBefore` looks on both sides so callers need not know that.
 *
 * The map is an exhaustive, in-order partition of the stream: every token is
 * in exactly one raw trailing run, raw leading run, code token, or the EOF
 * run. Blank lines are counted from `\n` only, as the lexer counts lines.
 */

import { CHANNEL_DEFAULT, Token, TokenStream } from './Cst.js';

/** Section 3.1's default clamp: keep at most one blank line. */
export const DEFAULT_MAX_BLANK_LINES = 1;

/** A comment token together with how the author placed it. */
export class Comment {
  constructor(
    /** The `//` or block comment token, text exactly as written. */
    readonly token: Token,
    /** Blank lines between this comment and whatever precedes it, clamped. */
    readonly blankLinesBefore: number,
    /** True when nothing but whitespace precedes it on its line. */
    readonly ownLine: boolean,
  ) {
    Object.freeze(this);
  }

  get text(): string {
    return this.token.text;
  }

  /** True for a block comment. A `//` comment contains its own newline; a block one does not. */
  get isBlock(): boolean {
    return !this.token.text.startsWith('//');
  }
}

/** Everything attached to one default-channel token. */
export class Trivia {
  /** The code token; `null` for the end-of-file entry. */
  readonly token: Token | null;
  /** Comments before the token that trail nothing else. */
  readonly leading: readonly Comment[];
  /** Comments on the same line as, and after, the token. */
  readonly trailing: readonly Comment[];
  /** Blank lines before the leading block (or the token), clamped. */
  readonly blankLinesBefore: number;
  /** The unclamped count. */
  readonly rawBlankLinesBefore: number;
  /** Every unclaimed token before this one, in stream order, whitespace included. */
  readonly rawLeading: readonly Token[];
  /** Every token after this one up to and including its last same-line comment. */
  readonly rawTrailing: readonly Token[];

  constructor(init: {
    token: Token | null;
    leading?: readonly Comment[];
    trailing?: readonly Comment[];
    blankLinesBefore?: number;
    rawBlankLinesBefore?: number;
    rawLeading?: readonly Token[];
    rawTrailing?: readonly Token[];
  }) {
    this.token = init.token;
    this.leading = Object.freeze([...(init.leading ?? [])]);
    this.trailing = Object.freeze([...(init.trailing ?? [])]);
    this.blankLinesBefore = init.blankLinesBefore ?? 0;
    this.rawBlankLinesBefore = init.rawBlankLinesBefore ?? 0;
    this.rawLeading = Object.freeze([...(init.rawLeading ?? [])]);
    this.rawTrailing = Object.freeze([...(init.rawTrailing ?? [])]);
    Object.freeze(this);
  }

  /** True for the end-of-file entry: comments with nothing to attach to. */
  get isDangling(): boolean {
    return this.token === null;
  }

  get hasComments(): boolean {
    return this.leading.length > 0 || this.trailing.length > 0;
  }
}

type TokenOrIndex = Token | number;

const indexOf = (t: TokenOrIndex): number => (typeof t === 'number' ? t : t.index);

/** First position in sorted `xs` whose value is >= `v` (`bisect_left`). */
function bisectLeft(xs: readonly number[], v: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (xs[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First position in sorted `xs` whose value is > `v` (`bisect_right`). */
function bisectRight(xs: readonly number[], v: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (xs[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** True when `tok` carries the newline ending its own line (only `//` comments do). */
function endsLine(tok: Token | null): boolean {
  return tok !== null && tok.text.endsWith('\n');
}

function countNewlines(s: string): number {
  let n = 0;
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) n++;
  return n;
}

/** The section 3.1 attachment, computed once for a token stream. Lookups are by stream index. */
export class TriviaMap implements Iterable<Trivia> {
  readonly stream: TokenStream;
  readonly maxBlankLines: number;
  /** Stream indices of the code tokens, ascending. */
  readonly codeIndices: readonly number[];
  private readonly byIndex = new Map<number, Trivia>();
  private eofEntry = new Trivia({ token: null });

  constructor(stream: TokenStream, maxBlankLines: number = DEFAULT_MAX_BLANK_LINES) {
    if (maxBlankLines < 0) {
      throw new Error('max_blank_lines must be >= 0');
    }
    this.stream = stream;
    this.maxBlankLines = maxBlankLines;
    const toks = stream.tokens;
    const codePositions: number[] = [];
    toks.forEach((t, i) => {
      if (t.channel === CHANNEL_DEFAULT) codePositions.push(i);
    });
    this.codeIndices = Object.freeze(codePositions.map((i) => toks[i].index));
    this.build(toks, codePositions);
  }

  private clamp(raw: number): number {
    return Math.min(raw, this.maxBlankLines);
  }

  private build(toks: readonly Token[], codePositions: number[]): void {
    // Each run is the stretch of non-code tokens between two code tokens
    // (-1 and toks.length standing for start and end of file), split between
    // the token before it and the token after it.
    const bounds = [-1, ...codePositions, toks.length];
    for (let n = 0; n < bounds.length - 1; n++) {
      const lo = bounds[n];
      const hi = bounds[n + 1];
      const prevCode = lo >= 0 ? toks[lo] : null;
      const nextCode = hi < toks.length ? toks[hi] : null;
      const s = this.splitRun(toks.slice(lo + 1, hi), prevCode);

      if (prevCode !== null) {
        const prev = this.byIndex.get(prevCode.index)!;
        this.byIndex.set(
          prevCode.index,
          new Trivia({ ...prev, trailing: s.trailing, rawTrailing: s.rawTrailing }),
        );
      }

      const entry = new Trivia({
        token: nextCode,
        leading: s.leading,
        blankLinesBefore: s.blanks,
        rawBlankLinesBefore: s.rawBlanks,
        rawLeading: s.rawLeading,
      });
      if (nextCode === null) this.eofEntry = entry;
      else this.byIndex.set(nextCode.index, entry);
    }
  }

  /** Splits one inter-token run into a trailing half and a leading half; the raw halves concatenate back to `run`. */
  private splitRun(run: Token[], prevCode: Token | null) {
    // Newlines since the previous piece of content. A `//` comment carries its
    // own newline, which no whitespace token holds. At the start of the file
    // (no previous content) every newline is a blank line.
    let newlines = 0;
    let prevContent: Token | null = prevCode;
    let carriedNewline = endsLine(prevCode);
    const found: { pos: number; comment: Comment; raw: number }[] = [];

    run.forEach((tok, pos) => {
      if (tok.isComment) {
        const nl = newlines + (carriedNewline ? 1 : 0);
        const raw = prevContent === null ? nl : Math.max(0, nl - 1);
        found.push({
          pos,
          comment: new Comment(tok, this.clamp(raw), nl > 0 || prevContent === null),
          raw,
        });
        newlines = 0;
        prevContent = tok;
        carriedNewline = endsLine(tok);
      } else {
        newlines += countNewlines(tok.text);
      }
    });

    // Rule 1: trailing until the first comment that starts a new line.
    let nTrailing = 0;
    if (prevCode !== null) {
      for (const f of found) {
        if (f.comment.ownLine) break;
        nTrailing++;
      }
    }

    const split = nTrailing ? found[nTrailing - 1].pos + 1 : 0;
    const leading = found.slice(nTrailing).map((f) => f.comment);

    // Rule 3: blanks in front of the leading block, or of the token itself.
    let rawBlanks: number;
    if (leading.length > 0) {
      rawBlanks = found[nTrailing].raw;
    } else {
      const nl = newlines + (carriedNewline ? 1 : 0);
      rawBlanks = prevContent === null ? nl : Math.max(0, nl - 1);
    }

    return {
      rawTrailing: run.slice(0, split),
      trailing: found.slice(0, nTrailing).map((f) => f.comment),
      rawLeading: run.slice(split),
      leading,
      blanks: this.clamp(rawBlanks),
      rawBlanks,
    };
  }

  /** Trivia after the last code token: always present, possibly empty. */
  get eof(): Trivia {
    return this.eofEntry;
  }

  /** Trivia for a default-channel token, by token or stream index. */
  of(tokenOrIndex: TokenOrIndex): Trivia {
    const idx = indexOf(tokenOrIndex);
    const t = this.byIndex.get(idx);
    if (t === undefined) {
      throw new Error(`no trivia for stream index ${idx}: it is not a default-channel token`);
    }
    return t;
  }

  has(tokenOrIndex: TokenOrIndex): boolean {
    return this.byIndex.has(indexOf(tokenOrIndex));
  }

  /** Every code token's trivia in source order, then the EOF entry. */
  *[Symbol.iterator](): Iterator<Trivia> {
    for (const idx of this.codeIndices) {
      yield this.byIndex.get(idx)!;
    }
    yield this.eofEntry;
  }

  /** The code position (index into `codeIndices`) of a code token, by bisection. */
  positionOf(tokenOrIndex: TokenOrIndex): number {
    const idx = indexOf(tokenOrIndex);
    const pos = bisectLeft(this.codeIndices, idx);
    if (pos < this.codeIndices.length && this.codeIndices[pos] === idx) {
      return pos;
    }
    throw new Error(`${idx} is not a code token`);
  }

  /** Comments immediately before a token: its leading block, or else the previous token's trailing one. */
  commentBefore(tokenOrIndex: TokenOrIndex): readonly Comment[] {
    const idx = indexOf(tokenOrIndex);
    const trivia = this.of(idx);
    const pos = bisectLeft(this.codeIndices, idx);
    let before: readonly Comment[] = [];
    if (pos > 0 && trivia.leading.length === 0) {
      before = this.byIndex.get(this.codeIndices[pos - 1])!.trailing;
    }
    return [...before, ...trivia.leading];
  }

  /**
   * Rule 4's second case: the comments between two code tokens when there is
   * no code between them (an empty `{ ... }` body), else `null`. An empty
   * array and `null` are different answers.
   */
  danglingBetween(openIndex: number, closeIndex: number): readonly Comment[] | null {
    if (closeIndex <= openIndex) return null;
    const lo = bisectRight(this.codeIndices, openIndex);
    const hi = bisectLeft(this.codeIndices, closeIndex);
    if (lo !== hi) return null;
    const trailing = this.has(openIndex) ? this.of(openIndex).trailing : [];
    const leading = this.has(closeIndex) ? this.of(closeIndex).leading : [];
    return [...trailing, ...leading];
  }
}
