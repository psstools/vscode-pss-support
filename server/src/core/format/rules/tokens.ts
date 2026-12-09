/**
 * Emitting individual tokens with spacing computed from the style (`P3-2b`).
 *
 * Ported from pssfmt `rules/tokens.py`. `emitSpan` writes a span's code tokens
 * out itself and decides each gap, which is what lets a rule normalise
 * `import  a :: b ;`.
 *
 * ## Why the vocabulary is a parameter
 *
 * There is no global token-type-to-`Site` table: `:` is four sites and `*` is
 * multiplication in an expression but a wildcard in `import pkg::*`. The
 * caller passes the vocabulary it expects, and **a token type not in it is a
 * bail-out, not a default** -- so this module can only decline a construct it
 * was not written for, never mis-format it.
 *
 * ## Separation is a lexical fact, not a style choice
 *
 * A style may configure a zero gap almost anywhere; it must never configure
 * two tokens into one. `mustSeparate` is the floor under every computed gap:
 * two word-like tokens; either side of an escaped identifier (`ESCAPED_ID`
 * runs to the next whitespace, so `\esc{` is one token); and two punctuation
 * tokens the lexer would munch together (`&` `&` is `&&`).
 *
 * ## Some sites are facts about the tree
 *
 * `-` is unary or additive and `(` is a call, a grouping or a cast; the
 * grammar names each, so a caller that walked the tree passes the answer in
 * `sitesAt`. The emitter still never infers anything.
 */

import {
  AlignMode,
  Concat,
  Fill,
  Group,
  Indent,
  LINE,
  Line,
  SOFTLINE,
  Text,
  Verbatim,
  alignTo,
  columnStop,
  concat,
  fillWith,
  group,
  indent,
  text,
  widthOf,
  type Layout,
} from '../layout/index.js';
import type { Token } from '../Cst.js';
import { BreakMode, type Construct, type Site, type Style } from '../Style.js';
import type { TriviaMap } from '../Trivia.js';
import { isBlank } from './emit.js';

/**
 * What `emitSpan` (and later rules) need from the rule driver's
 * `BuildContext` (pssfmt `rules/__init__.py`): the resolved policy and the
 * trivia map. The driver's context implements this.
 */
export interface TokenContext {
  /** The resolved policy. Never configuration. */
  readonly style: Style;
  /** Comment attachment and the original whitespace. */
  readonly trivia: TriviaMap;
}

/** The two token fields the separation floor reads. */
export interface TokenLike {
  readonly text: string;
  readonly typeName: string;
}

/**
 * A bracketed list inside a span that may break across lines (`S-16`).
 *
 * Every field is a **code position** from the caller's walk of the tree. One
 * wrap per span: a span holding two lists declines to wrap and is emitted
 * flat, because choosing which to break has no evidence behind it.
 */
export class Wrap {
  constructor(
    /** Whose break policy and continuation indent apply. */
    readonly construct: Construct,
    /** The opening bracket. */
    readonly openAt: number,
    /** The closing bracket. */
    readonly closeAt: number,
    /** Each separator inside it -- the `,` positions, in order. */
    readonly separators: readonly number[] = [],
  ) {
    Object.freeze(this);
  }
}

/**
 * The vocabulary entry for a token that is not a style site: an identifier, a
 * keyword, a literal. Distinct from `null` (no spacing contribution, in
 * `Style.gap`) and from absence (the caller did not expect it: decline).
 */
export const WORD: unique symbol = Symbol('WORD');
export type Word = typeof WORD;

/** What a caller declares it expects to see: token type name -> site or `WORD`. */
export type Vocabulary = Readonly<Record<string, Site | Word>>;

/** A caller-owned extra separation floor; see `emitSpan`. */
export type Separate = (left: Token, right: Token, leftSite: Site | null, rightSite: Site | null) => boolean;

/** Characters that continue an identifier or a number. */
const WORD_CHARS = new Set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_$');

/**
 * Every punctuation lexeme in `PSSLexer.g4`, plus the two comment openers.
 * `>>` is absent because the lexer has no such token (shift-right is two
 * `TOK_GT`); `>>=` is present because it does.
 */
const LEXEMES: ReadonlySet<string> = new Set(
  `
    ! != # % & && &= ( ) * ** + += , - -= -> . .. ... / : :/ :: := ; < << <<=
    <= = == > >= >>= ? @ [ ] ^ { | |= || } ~ // /*
  `
    .split(/\s+/)
    .filter((s) => s !== ''),
);

/** The longest lexeme, so the munch test has a bound. */
const LONGEST = Math.max(...[...LEXEMES].map((l) => l.length));

/**
 * Whether `left` and `right` would lex differently if written together. A
 * floor under the computed gap: it says "not zero", and the style says how
 * much more.
 */
export function mustSeparate(left: TokenLike, right: TokenLike): boolean {
  if (left.typeName === 'ESCAPED_ID' || right.typeName === 'ESCAPED_ID') {
    return true;
  }
  const lt = left.text;
  const rt = right.text;
  if (!lt || !rt) {
    return false;
  }
  if (WORD_CHARS.has(lt[lt.length - 1]) && WORD_CHARS.has(rt[0])) {
    return true;
  }
  return munches(lt, rt);
}

/**
 * `width`, raised to 1 where writing the two tokens together would relex.
 *
 * Every place two tokens end up adjacent must consult this, not only
 * `emitSpan` -- a header meeting its `{` is composed as layout. It raises a
 * gap and never lowers one. `left` and `right` are in **source order**
 * (`mustSeparate` is asymmetric: `/` `*` opens a comment).
 */
export function floorGap(width: number, left: TokenLike, right: TokenLike): number {
  return width === 0 && mustSeparate(left, right) ? 1 : width;
}

/** Whether the lexer would take more than `lt` from `lt + rt` (maximal munch at the seam). */
function munches(lt: string, rt: string): boolean {
  const joined = lt + rt;
  const top = Math.min(joined.length, LONGEST);
  for (let end = lt.length + 1; end <= top; end++) {
    if (LEXEMES.has(joined.slice(0, end))) {
      return true;
    }
  }
  return false;
}

function siteOf(entry: Site | Word): Site | null {
  return entry === WORD ? null : entry;
}

/** The optional half of `emitSpan`'s parameters (pssfmt keyword arguments). */
export interface EmitSpanOptions {
  /**
   * An extra floor the caller owns, on top of `mustSeparate`: `bit[64] x`
   * needs a space between a *type* and a *declarator* that no site can give.
   * Called as `separate(left, right, leftSite, rightSite)`; can turn a zero
   * gap into one space, never a space into nothing.
   */
  separate?: Separate;
  /**
   * Code positions to place a **column stop** before, carrying the author's
   * own gap after it so the alignment pass can still `infer`. Skipped where
   * the original gap spans lines.
   */
  markAt?: Iterable<number>;
  /**
   * Code position -> the `Site` it really is, overriding the vocabulary's
   * answer for its type. Does *not* override absence: a type missing from the
   * vocabulary still declines.
   */
  sitesAt?: ReadonlyMap<number, Site>;
  /**
   * A single position that may become a line break, with everything after it
   * indented by `continuationIndent`. Renders as the computed gap when flat.
   */
  breakAt?: number | null;
  /** A bracketed list that may break as a unit. */
  wrap?: Wrap | null;
}

const NO_SITES: ReadonlyMap<number, Site> = new Map();

/**
 * Code tokens `first..last` written out with computed gaps, or `null` when
 * the span is not this emitter's to write: a token type the vocabulary does
 * not name, a comment between two tokens, or any other non-whitespace trivia
 * (in practice a lexical error token). Whitespace, newlines included, is
 * discarded -- a wrapped header is joined back onto one line.
 *
 * With `wrap`, the list is emitted in prettier's shape:
 *
 *     group( "(" + indent(softline + items joined by ("," + line)) + softline + ")" )
 *
 * `bin_pack` swaps the join for a `Fill`, `alignAfterOpenBracket` swaps the
 * indent for an `Align`. The flat rendering is byte-identical to the
 * unwrapped one: a wrap seam is taken only where the computed gap is exactly
 * what its break renders flat (0 for a `SoftLine`, 1 for a `Line`); otherwise
 * the whole wrap is declined.
 */
export function emitSpan(
  ctx: TokenContext,
  first: number,
  last: number,
  vocabulary: Vocabulary,
  options: EmitSpanOptions = {},
): Layout | null {
  const { separate } = options;
  const markAt = new Set(options.markAt ?? []);
  const sitesAt = options.sitesAt ?? NO_SITES;
  const breakAt = options.breakAt ?? null;
  let wrap = options.wrap ?? null;

  const trivia = ctx.trivia;
  const preserve = ctx.style.alignment === AlignMode.PRESERVE;
  const code = trivia.codeIndices;
  if (first > last) {
    return null;
  }

  const parts: Layout[] = [];
  let prevToken: Token | null = null;
  let prevPos = first - 1;
  let prevSite: Site | null = null;
  let brokeAt: number | null = null;
  // parts index of the SoftLine after the wrap's `(`, and of the one before
  // its `)`: reassembly slices at exactly those two points.
  let wrapOpen: number | null = null;
  let wrapClose: number | null = null;
  let wrapSeps: number[] = [];
  let wrapMarks: Array<[number, number]> = [];
  if (wrap !== null && !(first <= wrap.openAt && wrap.openAt < wrap.closeAt && wrap.closeAt <= last)) {
    // A wrap computed for a different span. Refusing beats slicing at an
    // index that means nothing here.
    wrap = null;
  }

  for (let pos = first; pos <= last; pos++) {
    const entry = trivia.of(code[pos]);
    const token = entry.token as Token;
    if (!Object.prototype.hasOwnProperty.call(vocabulary, token.typeName)) {
      return null;
    }
    const found = vocabulary[token.typeName];
    // The tree wins where the caller has consulted it -- but never over
    // absence (S-10 tried; it un-declined `packed_s<bit[8], 4>`).
    const site = sitesAt.has(pos) ? (sitesAt.get(pos) as Site) : siteOf(found);

    if (pos !== first) {
      const prev = prevToken as Token;
      if (!discardable(entry.rawLeading)) {
        return null;
      }
      let gap = floorGap(ctx.style.gap(prevSite, site), prev, token);
      if (gap === 0 && separate !== undefined && separate(prev, token, prevSite, site)) {
        gap = 1;
      }
      const original = originalGap(trivia, code, pos);
      const wrapped = wrapBreak(wrap, pos, prevPos, gap);
      if (wrapped !== null && wrap !== null) {
        if (prevPos === wrap.openAt) {
          wrapOpen = parts.length;
        } else if (pos === wrap.closeAt) {
          wrapClose = parts.length;
        } else {
          wrapSeps.push(parts.length);
        }
        wrapMarks.push([parts.length, gap]);
        parts.push(wrapped);
      } else if (wrap !== null && wrapSeam(wrap, pos, prevPos)) {
        // A seam whose computed gap is not what its break renders flat.
        // Decline the whole wrap, and put back the seams already emitted: a
        // SoftLine left outside any group renders as a break.
        for (const [idx, width] of wrapMarks) {
          parts[idx] = text(' '.repeat(width));
        }
        wrap = null;
        wrapOpen = wrapClose = null;
        wrapSeps = [];
        wrapMarks = [];
        if (gap) {
          parts.push(text(' '.repeat(gap)));
        }
      } else if (pos === breakAt) {
        brokeAt = parts.length;
        parts.push(gap ? LINE : SOFTLINE);
      } else if (markAt.has(pos) && gap && original !== null) {
        parts.push(text(columnStop(Math.max(gap, original), gap, { measured: preserve })));
      } else if (gap) {
        parts.push(text(' '.repeat(gap)));
      }
    }
    if (pos !== last && !discardable(entry.rawTrailing)) {
      return null;
    }

    parts.push(text(token.text));
    prevToken = token;
    prevSite = site;
    prevPos = pos;
  }

  if (wrap !== null && wrapOpen !== null && wrapClose !== null) {
    return assembleWrap(ctx, parts, wrap, wrapOpen, wrapClose, wrapSeps);
  }
  if (brokeAt === null) {
    return concat(parts);
  }
  // `continuationIndent`, not `indentWidth`: this line is continued, not nested.
  return group(concat([...parts.slice(0, brokeAt), indent(concat(parts.slice(brokeAt)), ctx.style.continuationIndent)]));
}

/** Whether the gap before `pos` is one the wrap owns. */
function wrapSeam(wrap: Wrap, pos: number, prevPos: number): boolean {
  return prevPos === wrap.openAt || pos === wrap.closeAt || wrap.separators.includes(prevPos);
}

/**
 * The break layout for a wrap seam, or `null` if this is not one -- or if
 * the computed gap is not what the break renders flat, which keeps a list
 * that fits byte-identical under **any** style.
 */
function wrapBreak(wrap: Wrap | null, pos: number, prevPos: number, gap: number): Layout | null {
  if (wrap === null || !wrapSeam(wrap, pos, prevPos)) {
    return null;
  }
  if (prevPos === wrap.openAt || pos === wrap.closeAt) {
    return gap === 0 ? SOFTLINE : null;
  }
  return gap === 1 ? LINE : null;
}

/**
 * Head, indented body, closing break and tail. The leading `SoftLine` goes
 * **inside** the indent and the trailing one outside, which puts the closing
 * bracket back at the opening line's column.
 */
function assembleWrap(
  ctx: TokenContext,
  parts: Layout[],
  wrap: Wrap,
  openIdx: number,
  closeIdx: number,
  sepIdx: readonly number[],
): Layout {
  const style = ctx.style;
  let body: Layout;
  if (style.breakPolicyFor(wrap.construct) === BreakMode.FILL && sepIdx.length > 0) {
    // `bin_pack`: a Fill wants items and separators separately, so re-slice
    // at the separator `Line`s. The comma stays with the item before it.
    const chunks: Layout[] = [];
    let prev = openIdx + 1;
    for (const idx of sepIdx) {
      chunks.push(concat(parts.slice(prev, idx)));
      prev = idx + 1;
    }
    chunks.push(concat(parts.slice(prev, closeIdx)));
    body = concat([parts[openIdx], fillWith(LINE, chunks)]);
  } else {
    body = concat(parts.slice(openIdx, closeIdx));
  }

  const inner = style.alignAfterOpenBracket ? alignTo(body) : indent(body, style.continuationFor(wrap.construct));
  return group(concat([...parts.slice(0, openIdx), inner, ...parts.slice(closeIdx)]));
}

/**
 * Columns `layout` occupies rendered flat, counting no line breaks (`S-17`'s
 * guard: would joining this construct produce a line the tool cannot break?).
 * A `Line` counts one, a `SoftLine` nothing, a `Verbatim` its first line.
 *
 * Like pssfmt, this descends `Concat`, `Fill`, `Group` and `Indent` only;
 * an `Align` or `IfBreak` contributes nothing.
 */
export function flatWidth(layout: Layout): number {
  let total = 0;
  const stack: Layout[] = [layout];
  while (stack.length > 0) {
    const node = stack.pop() as Layout;
    if (node instanceof Text) {
      total += widthOf(node.value);
    } else if (node instanceof Line) {
      total += 1;
    } else if (node instanceof Verbatim) {
      total += widthOf(node.value.split('\n')[0]);
    } else if (node instanceof Concat || node instanceof Fill) {
      stack.push(...node.parts);
    } else if (node instanceof Group || node instanceof Indent) {
      stack.push(node.contents);
    }
  }
  return total;
}

/** Whether a trivia run holds nothing but whitespace. */
function discardable(run: readonly { readonly text: string }[]): boolean {
  return run.every((tok) => isBlank(tok.text));
}

/**
 * Columns the author left before the code token at `pos`, or `null` where
 * the two tokens are on different lines (no gap on any one line, so no column
 * stop). Public because a rule composing layouts places stops this way too.
 */
export function originalGap(trivia: TriviaMap, code: readonly number[], pos: number): number | null {
  const before = trivia.of(code[pos - 1]).rawTrailing;
  const after = trivia.of(code[pos]).rawLeading;
  const run = [...before, ...after].map((tok) => tok.text).join('');
  if (run.includes('\n')) {
    return null;
  }
  return run.length;
}
