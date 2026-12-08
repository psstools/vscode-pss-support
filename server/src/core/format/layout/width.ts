/**
 * Display width of a string -- the one place width is defined.
 *
 * Ported from pssfmt `layout/width.py`. `printWidth` counts **display
 * columns**, with East-Asian Wide and Fullwidth forms counted as two, so that
 * a line that looks like it fits does fit. Nothing else in the engine may use
 * `.length` on text that will be rendered.
 *
 * Grapheme clustering: the conventional `wcwidth` approximation. Characters in
 * the combining categories (Mn, Me, Cf) contribute zero width, so a base
 * character plus its combining marks measures as one column. Wrong only for
 * emoji ZWJ sequences and regional-indicator pairs, which measure wide here;
 * that can only cause an *earlier* break, never an overflow.
 *
 * JavaScript regexes have no East_Asian_Width property, so the W/F classes
 * are an explicit range table, generated from Python's `unicodedata`
 * (Unicode 15.0.0) so that this measures exactly what pssfmt measures. The
 * zero-width categories use `\p{...}` escapes.
 */

const TAB_MESSAGE =
  "tab in measured text: indentation is the engine's to emit, " +
  'and a Text node must not contain one';

// Categories that occupy no column of their own.
const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}]$/u;

// East Asian Width W and F, as inclusive [start, end] code-point pairs.
// prettier-ignore
const WIDE_RANGES: readonly number[] = [
  0x1100, 0x115F, 0x231A, 0x231B, 0x2329, 0x232A, 0x23E9, 0x23EC,
  0x23F0, 0x23F0, 0x23F3, 0x23F3, 0x25FD, 0x25FE, 0x2614, 0x2615,
  0x2648, 0x2653, 0x267F, 0x267F, 0x2693, 0x2693, 0x26A1, 0x26A1,
  0x26AA, 0x26AB, 0x26BD, 0x26BE, 0x26C4, 0x26C5, 0x26CE, 0x26CE,
  0x26D4, 0x26D4, 0x26EA, 0x26EA, 0x26F2, 0x26F3, 0x26F5, 0x26F5,
  0x26FA, 0x26FA, 0x26FD, 0x26FD, 0x2705, 0x2705, 0x270A, 0x270B,
  0x2728, 0x2728, 0x274C, 0x274C, 0x274E, 0x274E, 0x2753, 0x2755,
  0x2757, 0x2757, 0x2795, 0x2797, 0x27B0, 0x27B0, 0x27BF, 0x27BF,
  0x2B1B, 0x2B1C, 0x2B50, 0x2B50, 0x2B55, 0x2B55, 0x2E80, 0x2E99,
  0x2E9B, 0x2EF3, 0x2F00, 0x2FD5, 0x2FF0, 0x2FFB, 0x3000, 0x303E,
  0x3041, 0x3096, 0x3099, 0x30FF, 0x3105, 0x312F, 0x3131, 0x318E,
  0x3190, 0x31E3, 0x31F0, 0x321E, 0x3220, 0x3247, 0x3250, 0x4DBF,
  0x4E00, 0xA48C, 0xA490, 0xA4C6, 0xA960, 0xA97C, 0xAC00, 0xD7A3,
  0xF900, 0xFAFF, 0xFE10, 0xFE19, 0xFE30, 0xFE52, 0xFE54, 0xFE66,
  0xFE68, 0xFE6B, 0xFF01, 0xFF60, 0xFFE0, 0xFFE6, 0x16FE0, 0x16FE4,
  0x16FF0, 0x16FF1, 0x17000, 0x187F7, 0x18800, 0x18CD5, 0x18D00, 0x18D08,
  0x1AFF0, 0x1AFF3, 0x1AFF5, 0x1AFFB, 0x1AFFD, 0x1AFFE, 0x1B000, 0x1B122,
  0x1B132, 0x1B132, 0x1B150, 0x1B152, 0x1B155, 0x1B155, 0x1B164, 0x1B167,
  0x1B170, 0x1B2FB, 0x1F004, 0x1F004, 0x1F0CF, 0x1F0CF, 0x1F18E, 0x1F18E,
  0x1F191, 0x1F19A, 0x1F200, 0x1F202, 0x1F210, 0x1F23B, 0x1F240, 0x1F248,
  0x1F250, 0x1F251, 0x1F260, 0x1F265, 0x1F300, 0x1F320, 0x1F32D, 0x1F335,
  0x1F337, 0x1F37C, 0x1F37E, 0x1F393, 0x1F3A0, 0x1F3CA, 0x1F3CF, 0x1F3D3,
  0x1F3E0, 0x1F3F0, 0x1F3F4, 0x1F3F4, 0x1F3F8, 0x1F43E, 0x1F440, 0x1F440,
  0x1F442, 0x1F4FC, 0x1F4FF, 0x1F53D, 0x1F54B, 0x1F54E, 0x1F550, 0x1F567,
  0x1F57A, 0x1F57A, 0x1F595, 0x1F596, 0x1F5A4, 0x1F5A4, 0x1F5FB, 0x1F64F,
  0x1F680, 0x1F6C5, 0x1F6CC, 0x1F6CC, 0x1F6D0, 0x1F6D2, 0x1F6D5, 0x1F6D7,
  0x1F6DC, 0x1F6DF, 0x1F6EB, 0x1F6EC, 0x1F6F4, 0x1F6FC, 0x1F7E0, 0x1F7EB,
  0x1F7F0, 0x1F7F0, 0x1F90C, 0x1F93A, 0x1F93C, 0x1F945, 0x1F947, 0x1F9FF,
  0x1FA70, 0x1FA7C, 0x1FA80, 0x1FA88, 0x1FA90, 0x1FABD, 0x1FABF, 0x1FAC5,
  0x1FACE, 0x1FADB, 0x1FAE0, 0x1FAE8, 0x1FAF0, 0x1FAF8, 0x20000, 0x2FFFD,
  0x30000, 0x3FFFD,
];

function isWide(o: number): boolean {
  let lo = 0;
  let hi = WIDE_RANGES.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (o < WIDE_RANGES[2 * mid]) {
      hi = mid - 1;
    } else if (o > WIDE_RANGES[2 * mid + 1]) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

/**
 * Display width of a single character (one code point), in columns.
 *
 * Returns 0 for combining marks and format characters, 2 for East-Asian Wide
 * and Fullwidth forms, and 1 otherwise. Throws on a tab.
 */
export function charWidth(ch: string): number {
  if (ch === '\t') {
    // A tab reaching here means a Text node carried one -- a bug in a rule.
    throw new Error(TAB_MESSAGE);
  }
  const o = ch.codePointAt(0) ?? 0;
  if (o < 0x20 || o === 0x7f) {
    // NUL and other C0 controls. Zero rather than raising: they can appear
    // inside Verbatim payloads, which are exempt from width anyway.
    return 0;
  }
  if (o < 0x7f) {
    // Fast path: printable ASCII is always one column.
    return 1;
  }
  if (ZERO_WIDTH.test(ch)) {
    return 0;
  }
  if (isWide(o)) {
    return 2;
  }
  return 1;
}

// eslint-disable-next-line no-control-regex
const NON_ASCII = /[^\x00-\x7f]/;

/**
 * Display width of `text` in columns.
 *
 * `text` must not contain a newline -- a measured string is by definition one
 * that fits on a line.
 */
export function widthOf(text: string): number {
  if (!text) {
    return 0;
  }
  let total = 0;
  if (!NON_ASCII.test(text)) {
    // Overwhelmingly the common case in PSS source.
    if (text.includes('\t')) {
      throw new Error(TAB_MESSAGE);
    }
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c >= 0x20 && c !== 0x7f) {
        total++;
      }
    }
    return total;
  }
  // `for...of` iterates code points, as Python iterates a str.
  for (const ch of text) {
    total += charWidth(ch);
  }
  return total;
}

/**
 * `text` with each tab advanced to the next tab stop from `startCol`.
 *
 * For measuring text the formatter did **not** compose: a `Verbatim` node's
 * bytes are the author's and may contain a tab, which `widthOf` refuses
 * outright (rightly, for `Text`). `startCol` matters because a tab stop is
 * absolute: `"\ta"` measures 4 columns at the start of a line and 1 more
 * column at column 3. Matches Python's `str.expandtabs`, including resetting
 * the column at `\n` and `\r`.
 */
export function expandTabs(text: string, startCol = 0, tabWidth = 4): string {
  if (!text.includes('\t')) {
    return text;
  }
  // Shift the text to its real column, expand, and shift back. Spaces expand
  // to themselves, which makes the round trip exact.
  const src = ' '.repeat(startCol) + text;
  let out = '';
  let col = 0;
  for (const ch of src) {
    if (ch === '\t') {
      if (tabWidth > 0) {
        const n = tabWidth - (col % tabWidth);
        out += ' '.repeat(n);
        col += n;
      }
    } else if (ch === '\n' || ch === '\r') {
      out += ch;
      col = 0;
    } else {
      out += ch;
      col += 1;
    }
  }
  return out.slice(startCol);
}
