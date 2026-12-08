/**
 * The verifier and the fail-safe (`formatter.md` section 3.5).
 *
 * Ported from pssfmt `verify.py`. Three checks run on every format, and
 * failing any of them returns the **input unchanged** with a diagnostic:
 *
 * 1. Token equivalence: re-lex the output; the non-trivia tokens must match in
 *    type and text, and comments must match modulo trailing whitespace.
 * 2. Idempotence: `fmt(fmt(x)) === fmt(x)`.
 * 3. No new parse errors: the output may not have more syntax errors than the
 *    input had.
 *
 * "A formatter that is occasionally a no-op is survivable; a formatter that
 * occasionally corrupts is not." So `formatSafely` is the entry point every
 * caller should use.
 *
 * Check 3 counts the parser's `numSyntaxErrors`, never the lexer's
 * `TokenStream.numErrors`: an unterminated construct can lex cleanly.
 *
 * Slightly stricter than section 3.5, which compares the default channel
 * only: every non-trivia token is compared, so dropping an unlexable `$`
 * (an error token) is caught too.
 */

import { parse, tokenize, type CstApi, type Token } from './Cst.js';
import { normalize } from './Finish.js';
import { formatNull } from './Null.js';

/** Which check failed. */
export type ViolationKind = 'tokens' | 'comments' | 'idempotence' | 'parse-errors';

/** One failed check. */
export class Violation {
  constructor(
    readonly kind: ViolationKind,
    /** One line, suitable for a diagnostic. Says what changed, not what to do. */
    readonly message: string,
    /** Line in the *output* the problem was noticed at, when known. */
    readonly line: number | null = null,
  ) {
    Object.freeze(this);
  }

  toString(): string {
    const where = this.line === null ? '' : ` (output line ${this.line})`;
    return `${this.kind}${where}: ${this.message}`;
  }
}

/** What `formatSafely` returns. `text` is always safe to write to the file. */
export class SafeResult {
  constructor(
    /** The formatted output when `ok`, otherwise the **unmodified input**. */
    readonly text: string,
    /** True when every check passed. */
    readonly ok: boolean,
    private readonly original: string,
    /** Empty when `ok`. A format passes entirely or is discarded entirely. */
    readonly violations: readonly Violation[] = [],
    /** The output that was rejected, for debugging; `null` on success or a crash before output. */
    readonly rejected: string | null = null,
    /** Set when the formatter threw rather than produced bad output. */
    readonly error: unknown = null,
  ) {
    Object.freeze(this);
  }

  get changed(): boolean {
    return this.ok && this.text !== this.original;
  }

  /** A multi-line message explaining why the file was left alone; `''` when `ok`. */
  diagnostic(path = '<input>'): string {
    if (this.ok) return '';
    if (this.error !== null) {
      const e = this.error;
      const name = e instanceof Error ? e.name : typeof e;
      const msg = e instanceof Error ? e.message : String(e);
      return `${path}: left unchanged -- the formatter raised ${name}: ${msg}`;
    }
    return [
      `${path}: left unchanged -- the formatted output failed verification:`,
      ...this.violations.map((v) => `  ${v}`),
      '  This is a pssfmt bug. The file has not been modified.',
    ].join('\n');
  }
}

/** The semicolon exemption of `checkTokenEquivalence`; both off by default. */
export interface SemicolonAllowance {
  /** Permit `;` tokens the input had and the output does not. */
  readonly allowDroppedSemicolons?: boolean;
  /** Permit `;` tokens the output has and the input did not. */
  readonly allowAddedSemicolons?: boolean;
}

export interface VerifyOptions extends SemicolonAllowance {
  /** The input's syntax-error count, when the caller already parsed it. */
  readonly originalErrors?: number;
}

export interface FormatSafelyOptions extends SemicolonAllowance {
  /** Format the output again and require it unchanged. Default true. */
  readonly checkIdempotence?: boolean;
}

/** Takes source text, returns formatted text. */
export type Formatter = (src: string) => string;

// ---------------------------------------------------------------------------
// The individual checks
// ---------------------------------------------------------------------------

/**
 * Check 1: the output says the same thing the input said.
 *
 * Code-token and comment differences are reported separately, since they fail
 * for different reasons (a rule emitting or eating text vs. a comment attached
 * to the wrong side).
 *
 * The semicolon flags are the only things that let token counts differ, and
 * only for `;`, only in the direction asked for, with the tokens around them
 * still in order. With both on, a *moved* `;` passes -- the stated cost. A
 * dropped *required* `;` also passes here; check 3 catches it.
 *
 * Both sides are compared with `\r\n` normalised to `\n`: a block comment or
 * a triple-quoted template is one token whose text spans lines, so converting
 * line endings necessarily rewrites token text. Nothing else is exempt.
 */
export function checkTokenEquivalence(
  api: CstApi,
  original: string,
  formatted: string,
  opts: SemicolonAllowance = {},
): Violation[] {
  const out: Violation[] = [];
  const dropped = opts.allowDroppedSemicolons ?? false;
  const added = opts.allowAddedSemicolons ?? false;

  const sa = [...tokenize(api, normalize(original))];
  const sb = [...tokenize(api, normalize(formatted))];
  const a = sa.filter((t) => !t.isTrivia);
  const b = sb.filter((t) => !t.isTrivia);
  let at: [number, number] | null;
  if (dropped || added) {
    at = differenceModuloSemicolons(a, b, dropped, added);
  } else {
    const i = firstDifference(
      a.map((t) => `${t.type}\u0000${t.text}`),
      b.map((t) => `${t.type}\u0000${t.text}`),
    );
    at = i === null ? null : [i, i];
  }
  if (at !== null) out.push(tokenViolation('tokens', a, b, at));

  // Trailing whitespace inside a comment is not content, and stripping it is
  // something the formatter is expected to do. A `//` comment carries its own
  // newline, which the strip takes off both sides alike.
  const ca = sa.filter((t) => t.isComment).map((t) => t.text.trimEnd());
  const cb = sb.filter((t) => t.isComment).map((t) => t.text.trimEnd());
  const i = firstDifference(ca, cb);
  if (i !== null) {
    out.push(
      new Violation(
        'comments',
        `comment ${i + 1} changed: ${show(ca[i])} -> ${show(cb[i])} ` +
          `(input has ${plural(ca.length, 'comment')}, output ${cb.length})`,
      ),
    );
  }
  return out;
}

/**
 * Check 3: the output parses at least as well as the input did. A formatter
 * may format files that do not parse; it may never make a parsing file stop.
 */
export function checkParseErrors(
  api: CstApi,
  original: string,
  formatted: string,
  originalErrors?: number,
): Violation[] {
  const before = originalErrors ?? parse(api, original).numSyntaxErrors;
  const after = parse(api, formatted).numSyntaxErrors;
  if (after > before) {
    return [new Violation('parse-errors', `output has ${after} syntax error(s), input had ${before}`)];
  }
  return [];
}

/** Checks 1 and 3. Idempotence needs the formatter, so it lives in `formatSafely`. */
export function verify(api: CstApi, original: string, formatted: string, opts: VerifyOptions = {}): Violation[] {
  return [
    ...checkTokenEquivalence(api, original, formatted, opts),
    ...checkParseErrors(api, original, formatted, opts.originalErrors),
  ];
}

// ---------------------------------------------------------------------------
// The fail-safe
// ---------------------------------------------------------------------------

/** The null formatter over `api`: output equals input. */
export function nullFormatter(api: CstApi): Formatter {
  return (src) => formatNull(api, src).text;
}

/**
 * Formats `src`, verifies the result, and falls back to `src` on failure.
 * `formatter` defaults to the null formatter.
 *
 * Never throws: an exception from `formatter` becomes a fail-safe result,
 * because a crash must not lose the file either.
 */
export function formatSafely(
  api: CstApi,
  src: string,
  formatter: Formatter = nullFormatter(api),
  opts: FormatSafelyOptions = {},
): SafeResult {
  if (typeof src !== 'string') {
    throw new TypeError(`expecting string, not ${typeof src}`);
  }
  let formatted: unknown;
  try {
    formatted = formatter(src);
  } catch (e) {
    return new SafeResult(src, false, src, [], null, e);
  }
  if (typeof formatted !== 'string') {
    return new SafeResult(src, false, src, [
      new Violation('tokens', `formatter returned ${typeof formatted}, not string`),
    ]);
  }

  const violations = verify(api, src, formatted, opts);

  if (opts.checkIdempotence ?? true) {
    let again: string;
    try {
      again = formatter(formatted);
    } catch (e) {
      return new SafeResult(src, false, src, [], formatted, e);
    }
    if (again !== formatted) {
      violations.push(
        new Violation(
          'idempotence',
          `formatting the output again changed it at ${describeTextDifference(formatted, again)}`,
          lineOfFirstDifference(formatted, again),
        ),
      );
    }
  }

  if (violations.length > 0) {
    return new SafeResult(src, false, src, Object.freeze(violations), formatted);
  }
  return new SafeResult(formatted, true, src);
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

function firstDifference<T>(a: ArrayLike<T>, b: ArrayLike<T>): number | null {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return i;
  }
  return a.length !== b.length ? n : null;
}

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/** Python's `repr` of a string, so messages read as pssfmt's do; `undefined` is end of file. */
function show(value: string | undefined): string {
  if (value === undefined) return '<end of file>';
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  let out = quote;
  for (const ch of value) {
    const c = ch.codePointAt(0)!;
    if (ch === '\\' || ch === quote) out += '\\' + ch;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || c === 0x7f) out += '\\x' + c.toString(16).padStart(2, '0');
    else out += ch;
  }
  return out + quote;
}

function tokenViolation(kind: ViolationKind, a: Token[], b: Token[], at: [number, number]): Violation {
  const [i, j] = at;
  const ta = a[i];
  const tb = b[j];
  return new Violation(
    kind,
    `token ${i + 1} changed: ${show(ta?.text)} -> ${show(tb?.text)} ` +
      `(input has ${plural(a.length, 'code token')}, output ${b.length})`,
    tb?.line ?? null,
  );
}

/**
 * `[index in a, index in b]` of the first real difference, or `null`. A
 * forward walk rather than a diff: `b` is `a` with some `;` removed or
 * inserted, so at each step the two agree or one side sits on a `;` the other
 * lacks. Each direction is opted into separately, which keeps a one-flag walk
 * from forgiving a moved semicolon.
 */
function differenceModuloSemicolons(
  a: readonly Token[],
  b: readonly Token[],
  dropped: boolean,
  added: boolean,
): [number, number] | null {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i].type === b[j].type && a[i].text === b[j].text) {
      i++;
      j++;
    } else if (dropped && a[i].text === ';') {
      i++;
    } else if (added && b[j].text === ';') {
      j++;
    } else {
      return [i, j];
    }
  }
  while (dropped && i < a.length && a[i].text === ';') i++;
  while (added && j < b.length && b[j].text === ';') j++;
  return i !== a.length || j !== b.length ? [i, j] : null;
}

function lineOfFirstDifference(a: string, b: string): number | null {
  const i = firstDifference(a, b);
  return i === null ? null : a.slice(0, i).split('\n').length;
}

function describeTextDifference(a: string, b: string): string {
  const i = firstDifference(a, b);
  if (i === null) return 'no difference';
  return `offset ${i}: ${show(a.slice(i, i + 20) || undefined)} -> ${show(b.slice(i, i + 20) || undefined)}`;
}
