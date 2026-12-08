// Ported from tests/test_enums.py.
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { DEFAULT_STYLE, SemicolonMode, Site, Spacing, Style } from '../../../../src/core/format/Style.js';
import { formatSafely } from '../../../../src/core/format/Verify.js';
import { REGISTRY, formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-40` -- enum declarations (`P3-12`), ported from pssfmt `tests/test_enums.py`.
 *
 * The first body that is a list: its members are separated rather than
 * terminated, and an enum of bare names stays on one line while an enum of
 * assignments is a table, one item per line -- a shape decision, not a width one.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const fmt = (src: string, style: Style = DEFAULT_STYLE): string => formatSource(api, src, { style });

/** `decl` inside a package, formatted, as the lines between the braces. */
function one(decl: string, style: Style = DEFAULT_STYLE): string[] {
  const out = fmt(`package p {\n${decl}\n}\n`, style);
  const lines = out.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  expect(lines[0], out).toBe('package p {');
  expect(lines[lines.length - 1], out).toBe('}');
  return lines.slice(1, -1);
}

describe('enums: it is reached at all', () => {
  it.each(['enum_declaration', 'enum_item'])('the rule is registered: %s', (rule) => {
    expect(REGISTRY.has(rule)).toBe(true);
  });
});

suite(title('enums: it is reached at all'), () => {
  it('an enum is no longer reproduced verbatim', () => {
    expect(one('    enum e {A,B}')).toEqual(['    enum e { A, B }']);
  });
});

suite(title('enums: the separator'), () => {
  it('the comma stays with the item before it', () => {
    expect(one('    enum e : bit[2] {A = 0,B = 1}')).toEqual([
      '    enum e : bit[2] {',
      '        A = 0,',
      '        B = 1',
      '    }',
    ]);
  });

  it('no line is a lone comma', () => {
    const out = one('    enum e : bit[8] {A = 0, B = 1, C = 2}');
    expect(out.some((line) => line.trim() === ',')).toBe(false);
  });

  it('a comment after a comma belongs to that item', () => {
    expect(one('    enum e {\nA, // first\nB\n}')).toEqual(['    enum e {', '        A, // first', '        B', '    }']);
  });

  it('a comment above an item moves with it', () => {
    const out = one('    enum e {\n// why\nA,\nB\n}');
    expect(out.slice(1, 3)).toEqual(['        // why', '        A,']);
  });

  it("the comma is written against the item's last token", () => {
    expect(one('    enum e : bit[2] { \\esc = 1, B = 2 }')).toEqual([
      '    enum e : bit[2] {',
      '        \\esc = 1,',
      '        B = 2',
      '    }',
    ]);
  });

  it('a trailing semicolon is dropped', () => {
    expect(one('    enum e {A,B} ;')).toEqual(['    enum e { A, B }']);
  });

  it('preserving it merges it onto the line', () => {
    expect(one('    enum e {A,B} ;', new Style({ optionalSemicolon: SemicolonMode.PRESERVE }))).toEqual([
      '    enum e { A, B };',
    ]);
  });
});

suite(title('enums: one line or one per line'), () => {
  it('bare names stay on one line', () => {
    expect(one('    enum op_mode_e {\nFAST,\nSLOW\n}')).toEqual(['    enum op_mode_e { FAST, SLOW }']);
  });

  it('values break it', () => {
    expect(one('    enum e { A = 0, B = 1 }')).toEqual(['    enum e {', '        A = 0,', '        B = 1', '    }']);
  });

  it('a short valued enum still breaks', () => {
    const out = one('    enum spi_dir_e : bit[1] { SPI_XFER_WRITE = 0, SPI_XFER_READ = 1 }');
    expect(out).toHaveLength(4);
    expect(out.every((line) => line.length < 80)).toBe(true);
  });

  it('a long bare enum still stays on one line', () => {
    const names = Array.from({ length: 12 }, (_, i) => `NAME_${String(i).padStart(2, '0')}`).join(', ');
    const out = one(`    enum e {${names}}`);
    expect(out).toHaveLength(1);
    expect(out[0].length).toBeGreaterThan(80);
  });

  it('an interior comment breaks it', () => {
    expect(one('    enum e { A, /* why */ B }')).toEqual(['    enum e {', '        A, /* why */', '        B', '    }']);
  });

  it('an empty enum is tight', () => {
    expect(one('    enum e {   }')).toEqual(['    enum e {}']);
  });
});

suite(title('enums: the measured gaps'), () => {
  it('the braces are spaced inside', () => {
    expect(one('    enum e {A, B}')).toEqual(['    enum e { A, B }']);
  });

  it('a comma is followed by one space', () => {
    expect(one('    enum e {A,B}')).toEqual(['    enum e { A, B }']);
    expect(one('    enum e {A ,  B}')).toEqual(['    enum e { A, B }']);
  });

  it('the base type colon is spaced', () => {
    expect(one('    enum e:bit[2] {A = 0}')[0]).toBe('    enum e : bit[2] {');
  });

  it('the width bracket stays tight', () => {
    expect(one('    enum e : bit [ 2 ] {A = 0}')[0]).toBe('    enum e : bit[2] {');
  });

  it('a value is spaced around its equals', () => {
    expect(one('    enum e {A=0}')[1]).toBe('        A = 0');
  });
});

suite(title('enums: the column stop'), () => {
  it('a hand built value table survives', () => {
    expect(one('    enum e : bit[2] {\n        DMA_ADDR_FIXED = 0,\n        DMA_ADDR_INCR  = 1\n    }')).toEqual([
      '    enum e : bit[2] {',
      '        DMA_ADDR_FIXED = 0,',
      '        DMA_ADDR_INCR  = 1',
      '    }',
    ]);
  });

  it('a ragged run is flushed', () => {
    expect(one('    enum e : bit[2] {\n        A    = 0,\n        BBBB   = 1\n    }')).toEqual([
      '    enum e : bit[2] {',
      '        A = 0,',
      '        BBBB = 1',
      '    }',
    ]);
  });
});

suite(title('enums: the style is consulted'), () => {
  it('the brace sites reach an inline enum', () => {
    const style = new Style({
      spacingOverrides: { [Site.BRACE_OPEN]: new Spacing(1, 0), [Site.BRACE_CLOSE]: new Spacing(0, 0) },
    });
    expect(one('    enum e {A, B}', style)).toEqual(['    enum e {A, B}']);
  });

  it('the comma site reaches an enum', () => {
    const style = new Style({ spacingOverrides: { [Site.COMMA]: new Spacing(0, 0) } });
    expect(one('    enum e {A, B}', style)).toEqual(['    enum e { A,B }']);
  });

  it('the type bracket site reaches the header', () => {
    const style = new Style({ spacingOverrides: { [Site.TYPE_BRACKET_OPEN]: new Spacing(1, 0) } });
    expect(one('    enum e : bit[2] {A = 0}', style)[0]).toBe('    enum e : bit [2] {');
  });

  it('indent width reaches a broken enum', () => {
    expect(one('    enum e {A = 0}', new Style({ indentWidth: 2 }))).toEqual(['  enum e {', '    A = 0', '  }']);
  });
});

const SOURCES = [
  'package p {\n    enum e {A,B}\n}\n',
  'package p {\n    enum e {}\n}\n',
  'package p {\n    enum e : bit[2] {A = 0, B = 1}\n}\n',
  'package p {\n    enum e {A, /* why */ B}\n}\n',
  'package p {\n    enum e {\nA, // first\nB\n}\n}\n',
  'package p {\n    enum e {A,B} ;\n}\n',
  'package p {\n    enum \\esc {\\a, \\b}\n}\n',
  'package p {\n    // pssfmt off\n    enum e {A,   B}\n    // pssfmt on\n}\n',
  'package p {\n    enum e : bit[2] {\n        A = 0,\n        BB  = 1\n    }\n}\n',
];

suite(title('enums: safety'), () => {
  it.each(SOURCES)('the verifier accepts it: %j', (src) => {
    const result = formatSafely(api, src, (s) => fmt(s), { allowDroppedSemicolons: true });
    expect(result.ok, result.diagnostic()).toBe(true);
  });

  it.each(SOURCES)('it is idempotent: %j', (src) => {
    const once = fmt(src);
    expect(fmt(once)).toBe(once);
  });

  it('a hatched enum is frozen', () => {
    const out = one('    // pssfmt off\n    enum e {A,   B}\n    // pssfmt on');
    expect(out).toContain('    enum e {A,   B}');
  });

  it('an escaped identifier keeps its space', () => {
    const style = new Style({
      spacingOverrides: {
        [Site.BRACE_OPEN]: new Spacing(1, 0),
        [Site.BRACE_CLOSE]: new Spacing(0, 0),
        [Site.COMMA]: new Spacing(0, 0),
      },
    });
    expect(one('    enum \\esc { \\a , \\b }', style)).toEqual(['    enum \\esc { \\a , \\b }']);
  });
});
