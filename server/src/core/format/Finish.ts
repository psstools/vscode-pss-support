/**
 * The emit boundary: the end of the file, which no rule owns.
 *
 * Ported from pssfmt `finish.py`. Trivia after the last code token belongs to
 * no CST node, so it is copied verbatim -- which means file-level properties
 * (one line terminator, no trailing whitespace, no trailing blank lines, the
 * final newline) would hold for every line but the last. `finish` applies
 * them to the finished text. It is not a rule: a file no builder touched
 * still needs one consistent line terminator.
 */

const CRLF = '\r\n';
const LF = '\n';

/** `auto` matches the dominant terminator of the input. */
export type LineEnding = 'auto' | 'lf' | 'crlf';

/** The two style options `finish` reads (pssfmt's `Style` is not ported). */
export interface FinishOptions {
  readonly insertFinalNewline: boolean;
  readonly lineEnding: LineEnding;
}

export const DEFAULT_FINISH_OPTIONS: FinishOptions = Object.freeze({
  insertFinalNewline: true,
  lineEnding: 'auto',
});

/** Anything with source text: the input as a string, or its token stream. */
export type LineEndingSource = string | Iterable<{ readonly text: string }>;

/**
 * `text` with every `\r\n` collapsed to `\n`.
 *
 * The formatter works in LF throughout and converts once on the way out. The
 * reason is the rule layer: re-indenting a comment run splits on `\n`, which
 * on CRLF input leaves a `\r` the Layout IR rejects. A lone `\r` is left alone
 * -- see `detectLineEnding`.
 */
export function normalize(text: string): string {
  return text.split(CRLF).join(LF);
}

/**
 * `text` with `ending` as its terminator. Normalises first regardless, so
 * text that is already CRLF cannot come out `\r\r\n`.
 */
export function applyLineEnding(text: string, ending: string): string {
  const lf = normalize(text);
  return ending === LF ? lf : lf.split(LF).join(ending);
}

/** The concrete terminator `options` asks for, given the original `source`. */
export function resolveLineEnding(options: FinishOptions, source: LineEndingSource): string {
  if (options.lineEnding === 'crlf') return CRLF;
  if (options.lineEnding === 'lf') return LF;
  return detectLineEnding(source);
}

/**
 * The dominant terminator in `source`, which must be the **input** (as text
 * or as its token stream): the engine emits `\n` unconditionally, so output
 * only remembers the author's choice where it copied text verbatim.
 *
 * Ties go to LF, as does a file with no terminator. A bare `\r` is not a
 * terminator: in a PSS file it is far likelier a stray character in a literal
 * than a Mac OS 9 line ending, and rewriting it would change a token.
 */
export function detectLineEnding(source: LineEndingSource): string {
  const pieces: Iterable<string> =
    typeof source === 'string' ? [source] : [...source].map((t) => t.text ?? '');
  let crlf = 0;
  let lf = 0;
  for (const text of pieces) {
    if (!text.includes(LF)) continue;
    const n = count(text, CRLF);
    crlf += n;
    lf += count(text, LF) - n;
  }
  return crlf > lf ? CRLF : LF;
}

function count(text: string, sub: string): number {
  let n = 0;
  for (let i = text.indexOf(sub); i >= 0; i = text.indexOf(sub, i + sub.length)) n++;
  return n;
}

/** Python's `str.isspace` set, so the strip matches pssfmt's `rstrip` (JS `\s` also takes U+FEFF). */
// eslint-disable-next-line no-control-regex -- Python's isspace takes the C0 separators
const SPACE = /[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;

function rstrip(text: string): string {
  let end = text.length;
  while (end > 0 && SPACE.test(text[end - 1])) end--;
  return text.slice(0, end);
}

/**
 * Apply the file-level options to finished `text`.
 *
 * `source` is the input, needed only for `lineEnding: 'auto'`; without it the
 * guess falls back to `text`. Idempotent by construction -- the fail-safe
 * formats twice and compares -- since both steps are projections.
 *
 * Trailing blank lines are removed, not clamped to `max_blank_lines`: that
 * option is about separation, and at the end of a file there is no second
 * thing. `insertFinalNewline: false` means "ensure no final newline"
 * (EditorConfig), not "leave it alone".
 */
export function finish(
  text: string,
  options: FinishOptions = DEFAULT_FINISH_OPTIONS,
  source?: LineEndingSource,
): string {
  // An empty file stays empty: writing a newline would invent a byte.
  let body = rstrip(text);
  if (body === '') return '';
  if (options.insertFinalNewline) body += LF;
  return applyLineEnding(body, resolveLineEnding(options, source ?? text));
}
