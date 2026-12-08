import { describe, it, expect } from 'vitest';
import type { CstApi } from '../../../../src/core/format/Cst.js';
import { formatSafely } from '../../../../src/core/format/Verify.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';
import { render, text, widthOf } from '../../../../src/core/format/layout/index.js';
import { concat, group, indent } from '../../../../src/core/format/layout/ir.js';
import { charWidth, expandTabs } from '../../../../src/core/format/layout/width.js';

/**
 * Display width is one function, and this pins it (ported from pssfmt
 * `tests/layout/test_width.py`). The counting unit is display columns; these
 * tests exist so that an accidental drift back to `.length` is caught.
 */
const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

describe('layout width', () => {
  it('ascii is one column per character', () => {
    expect(widthOf('component pss_top')).toBe(17);
  });

  it('empty string', () => {
    expect(widthOf('')).toBe(0);
  });

  it.each([
    ['你好', 4], // CJK: two Wide characters
    ['ＡＢ', 4], // Fullwidth Latin
    ['a你b', 4], // mixed
    ['안녕', 4], // Hangul syllables are Wide
  ])('east asian wide counts as two: %j', (s, expected) => {
    expect(widthOf(s)).toBe(expected);
  });

  it.each([
    ['é', 1], // e + combining acute
    ['à́̂', 1], // one base, three marks
    ['​', 0], // zero-width space (Cf)
  ])('combining marks are zero width: %j', (s, expected) => {
    expect(widthOf(s)).toBe(expected);
  });

  it('precomposed and decomposed forms measure the same', () => {
    // Otherwise the same-looking identifier breaks differently by encoding.
    expect(widthOf('caf\xe9')).toBe(widthOf('café'));
  });

  it('len and width disagree, which is the whole point', () => {
    const s = '你好';
    expect(s.length).toBe(2);
    expect(widthOf(s)).toBe(4);
  });

  it('a tab in measured text is an error, not a guess', () => {
    // Indentation is the engine's to emit; a tab in a Text node is a rule bug.
    expect(() => widthOf('a\tb')).toThrow(/tab in measured text/);
    expect(() => charWidth('\t')).toThrow(/tab in measured text/);
  });

  it('the engine breaks on columns, not characters', () => {
    // The end-to-end consequence: a CJK comment breaks earlier than its length.
    const wide = '你'.repeat(6); // 6 characters, 12 columns
    const doc = group(concat(text('['), indent(concat(text(wide)), 4), text(']')));
    expect(widthOf(render(doc, { printWidth: 100 }))).toBe(14);
  });

  // Tabs the formatter did not write (pssfmt P3-8): a Verbatim node holds the
  // author's bytes, which may contain a tab.

  it.each([
    ['\ta', 0, '    a'],
    ['\ta', 3, ' a'], // already at column 3; the stop is at 4
    ['\ta', 4, '    a'], // exactly on a stop; a full tab follows
    ['a\tb', 0, 'a   b'],
    ['\t\ta', 0, '        a'],
    ['ab', 0, 'ab'], // untouched, and returned as-is
    ['', 0, ''],
  ])('expandTabs advances to the next stop: %j at %i', (textIn, start, expected) => {
    expect(expandTabs(textIn, start, 4)).toBe(expected);
  });

  it('expandTabs is measurable where widthOf alone is not', () => {
    expect(() => widthOf('\tf();')).toThrow();
    expect(widthOf(expandTabs('\tf();', 0, 4))).toBe(8);
  });
});

// The end-to-end defect (pssfmt P3-8), from outside, in every shape that reaches it: a declined
// construct is emitted as the author's bytes, and a tab in them used to abort the render.
suite(title('layout width: a tab the author wrote'), () => {
  it.each([
    ['package p {\n\tcovergroup cg {\n\t\tc : coverpoint x;\n\t}\n}\n',
      'a tab-indented multi-line declined construct'],
    ['package p {\n    covergroup cg {\n        c : coverpoint\tx;\n    }\n}\n',
      'a tab in the middle of a one-line declined construct'],
    ['component c {\n    compile if\t(P) { int x; }\n}\n',
      'a tab inside `compile if`'],
    ['package p {\n    @desc_c {.text\t= "x"}\n    struct s { int x; }\n}\n',
      'a tab inside an annotation'],
    ['component c {\n    action a {\n        exec body C = """\n' +
      '\tf();\n        """;\n    }\n}\n',
      'a tab inside a target template'],
  ])('a tab the author wrote does not abort the render (%#)', (src, why) => {
    expect(formatSafely(api, src, (s) => formatSource(api, s)).ok, why).toBe(true);
    const once = formatSource(api, src);
    expect(formatSource(api, once), why).toBe(once);
  });
});
