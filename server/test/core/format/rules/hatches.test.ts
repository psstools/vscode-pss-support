// Ported from tests/test_hatches.py: the end-to-end half, which needs `formatSource`. The unit half
// (directive spellings, the scan, `verbatimLines`) is in ../hatches.test.ts.
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { DEFAULT_STYLE } from '../../../../src/core/format/Style.js';
import { verify } from '../../../../src/core/format/Verify.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-28` -- the escape hatches (`P3-9`, section 5.3), ported from pssfmt
 * `tests/test_hatches.py`. The promise is **bytes**, so nearly every assertion
 * is a byte comparison against a region of the input.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const RULES_6D4 = 'needs 6d4 rules';

/** A member the formatter would certainly rewrite if it were allowed to. */
const TABLE = 'struct a { bit[8]  x;   bit[8]  y; }';

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

/** Formats `src`, and checks the output still says what the input said. */
function assertSafe(src: string): string {
  const out = formatSource(api, src);
  expect(verify(api, src, out), 'verifier rejected the output').toEqual([]);
  expect(formatSource(api, out), 'not idempotent').toBe(out);
  return out;
}

suite(title('hatches: what counts as a directive'), () => {
  it('prose about the formatter does not disable the formatter', () => {
    const src = `component c {\n    // we should turn pssfmt off for this table\n    ${TABLE}\n}\n`;
    expect(assertSafe(src)).not.toContain(TABLE);
  });
});

// ---------------------------------------------------------------------------
// off / on
// ---------------------------------------------------------------------------

suite(title('hatches: off and on'), () => {
  it('the region is reproduced byte for byte', () => {
    const src = `component c {\n    // pssfmt off\n    ${TABLE}\n    // pssfmt on\n    ${TABLE}\n}\n`;
    const out = assertSafe(src);
    expect(out, 'the hatched member was reformatted').toContain(`    ${TABLE}\n`);
    expect(count(out, TABLE), 'the member after `on` was not formatted').toBe(1);
  });

  it('a directive applies from the token it leads', () => {
    const src = `component c {\n    ${TABLE}\n    // pssfmt off\n    ${TABLE}\n}\n`;
    expect(count(assertSafe(src), TABLE), 'the member before `off` was frozen too').toBe(1);
  });

  it('a trailing directive applies from the next token', () => {
    const src = `component c {\n    struct a { bit[8]  x; } // pssfmt off\n    ${TABLE}\n}\n`;
    const out = assertSafe(src);
    expect(out, 'the member it sits on was frozen').toContain('    } // pssfmt off\n');
    expect(out, 'the member after it was not frozen').toContain(TABLE);
  });

  it('the enclosing construct is still formatted', () => {
    const src = `component  c  {\n    // pssfmt off\n    ${TABLE}\n    // pssfmt on\n}\n`;
    const out = assertSafe(src);
    expect(out.startsWith('component c {'), 'the enclosing header was frozen').toBe(true);
    expect(out, 'the hatched member was reformatted').toContain(TABLE);
  });

  it('a hatch works at the top level too', () => {
    const src = '// pssfmt off\ncomponent  c  { }\n// pssfmt on\ncomponent  d  { }\n';
    const out = assertSafe(src);
    expect(out).toContain('component  c  { }\n');
    expect(out).toContain('component d {}\n');
  });

  it.skip(`a hatch works inside a constraint (${RULES_6D4})`, () => {
    const src =
      'component c {\n    action a {\n        constraint  q  {\n            // pssfmt off\n' +
      '            x   ==   1;\n            y   ==   2;\n            // pssfmt on\n        }\n    }\n}\n';
    const out = assertSafe(src);
    expect(out).toContain('            x   ==   1;\n            y   ==   2;\n');
    expect(out, 'the constraint header was frozen').toContain('constraint q {');
  });

  it('both comment syntaxes work', () => {
    const src = `component c {\n    /* pssfmt off */\n    ${TABLE}\n    /* pssfmt on */\n    ${TABLE}\n}\n`;
    expect(count(assertSafe(src), TABLE)).toBe(1);
  });
});

suite(title('hatches: blank lines inside a region'), () => {
  it('a blank run inside the region survives the clamp', () => {
    const region = '    struct a { bit[8]  x; }\n\n\n\n    struct b { bit[8]  y; }\n';
    const src = `component c {\n    // pssfmt off\n${region}    // pssfmt on\n}\n`;
    expect(assertSafe(src)).toContain(region);
  });

  it('a blank run outside it is still clamped', () => {
    const src = `component c {\n    struct a { bit[8]  x; }\n\n\n\n    // pssfmt off\n    ${TABLE}\n    // pssfmt on\n}\n`;
    const out = assertSafe(src);
    expect(out, 'blank lines before the region were not clamped').not.toContain('\n\n\n');
    expect(out).toContain(TABLE);
  });
});

suite(title('hatches: the one thing that is not byte exact'), () => {
  it('the interior keeps its columns under a different indent width', () => {
    const src = 'component c {\n    // pssfmt off\n    struct a {\n        bit[8]  x;   bit[8]  y;\n    }\n    // pssfmt on\n}\n';
    const out = formatSource(api, src, { style: DEFAULT_STYLE.evolve({ indentWidth: 8 }) });
    expect(out, "the region's interior moved with the indent width").toContain('        bit[8]  x;   bit[8]  y;\n    }\n');
    expect(out, "the region's first line was not re-anchored").toContain('        struct a {');
  });

  it('tabs and trailing whitespace inside a region survive', () => {
    const region = '    struct a { bit[8]  x; }   \n\tstruct b { bit[8]  y; }\n';
    const src = `component c {\n    // pssfmt off\n${region}    // pssfmt on\n}\n`;
    expect(assertSafe(src)).toContain(region);
  });
});

// ---------------------------------------------------------------------------
// ignore
// ---------------------------------------------------------------------------

suite(title('hatches: ignore'), () => {
  it('it skips exactly one construct', () => {
    const src = `component c {\n    // pssfmt ignore\n    ${TABLE}\n    ${TABLE}\n}\n`;
    expect(count(assertSafe(src), TABLE), '`ignore` covered more than one construct').toBe(1);
  });

  it('it skips the construct rather than the line', () => {
    const region = '    struct a {\n        bit[8]  x;   bit[8]  y;\n    }\n';
    const src = `component c {\n    // pssfmt ignore\n${region}}\n`;
    expect(assertSafe(src)).toContain(region);
  });

  it('it covers the outermost construct starting there', () => {
    const src = '// pssfmt ignore\ncomponent  c  { struct a { bit[8]  x; } }\n';
    expect(assertSafe(src)).toContain('component  c  { struct a { bit[8]  x; } }\n');
  });

  it('an ignore with nothing after it protects nothing', () => {
    const src = `component c {\n    ${TABLE}\n}\n// pssfmt ignore\n`;
    const out = assertSafe(src);
    expect(out).not.toContain(TABLE);
    expect(out, 'the directive comment was dropped').toContain('// pssfmt ignore\n');
  });
});

// ---------------------------------------------------------------------------
// The malformed cases -- section 5.3's real user
// ---------------------------------------------------------------------------

suite(title('hatches: the ugly cases'), () => {
  it('off with no on protects to the end of the file', () => {
    const src = `component c {\n    // pssfmt off\n    ${TABLE}\n    ${TABLE}\n}\n`;
    expect(count(assertSafe(src), TABLE)).toBe(2);
  });

  it('on with no off is a no op', () => {
    const src = `component c {\n    // pssfmt on\n    ${TABLE}\n}\n`;
    expect(assertSafe(src)).not.toContain(TABLE);
  });

  it('off inside off does not nest', () => {
    const src =
      `component c {\n    // pssfmt off\n    ${TABLE}\n    // pssfmt off\n    ${TABLE}\n` +
      `    // pssfmt on\n    ${TABLE}\n}\n`;
    expect(count(assertSafe(src), TABLE)).toBe(2);
  });

  it('off immediately followed by on protects nothing', () => {
    const src = `component c {\n    // pssfmt off\n    // pssfmt on\n    ${TABLE}\n}\n`;
    const out = assertSafe(src);
    expect(out).not.toContain(TABLE);
    expect(out).toContain('// pssfmt off\n');
    expect(out).toContain('// pssfmt on\n');
  });

  it('a directive after the last code token protects nothing', () => {
    const src = `component c {\n    ${TABLE}\n}\n// pssfmt off\n`;
    const out = assertSafe(src);
    expect(out).not.toContain(TABLE);
    expect(out.endsWith('// pssfmt off\n'), 'the directive comment was dropped').toBe(true);
  });

  it('off inside an ignored construct keeps going past it', () => {
    const src =
      'component c {\n    // pssfmt ignore\n    struct a {\n        // pssfmt off\n        bit[8]  x;\n' +
      `    }\n    ${TABLE}\n}\n`;
    expect(assertSafe(src)).toContain(TABLE);
  });

  it('a directive inside an expression freezes its member', () => {
    const src =
      'component c {\n    struct a {\n        bit[8]  x = 1  +  /* pssfmt off */  2  /* pssfmt on */  + 3;\n' +
      '        bit[8]  y = 4  +  5;\n    }\n}\n';
    const out = assertSafe(src);
    expect(out).toContain('1  +  /* pssfmt off */  2  /* pssfmt on */  + 3;');
    expect(out, 'the neighbouring member was frozen too').toContain('bit[8]  y = 4 + 5;');
  });
});
