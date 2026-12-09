import { describe, it, expect } from 'vitest';
import {
  ALIGN_MARK as M,
  PAD_MARK,
  AlignMode,
  GroupBoundary,
  alignText,
  columnStop,
  stripMarks,
  widthOf,
} from '../../../../src/core/format/layout/index.js';

/**
 * `T-2` / `P2-4` / `P2-6` -- the four alignment modes (ported from pssfmt
 * `tests/layout/test_align.py`).
 *
 * `infer` carries the most weight here: it is the resolution to `Q-5`, and the
 * reason the alignment-versus-diff-size argument is a false binary. If `infer`
 * is wrong, hand-aligned register tables get destroyed or ordinary code gets
 * huge diffs, and either one loses the tool its users.
 */

const lines = (...ls: string[]): string => ls.join('\n');

const ALL_MODES = Object.values(AlignMode);
const ALL_BOUNDARIES = Object.values(GroupBoundary);

/** The set of columns `//` starts at across `ls`. */
const commentCols = (ls: string[]): Set<number> => new Set(ls.map((l) => l.indexOf('//')));

// A block the author hand-aligned: every comment starts at the same column.
const ALIGNED = lines(
  `bit[8]  addr;${M}     // offset`,
  `bit[32] data;${M}     // payload`,
  `bit     valid;${M}    // strobe`,
);

// The same declarations with nobody having aligned anything.
const UNALIGNED = lines(
  `bit[8]  addr;${M} // offset`,
  `bit[32] data;${M} // payload`,
  `bit     valid;${M} // strobe`,
);

describe('align: preserve', () => {
  it("leaves the author's spacing exactly alone", () => {
    expect(alignText(ALIGNED, { mode: AlignMode.PRESERVE })).toBe(stripMarks(ALIGNED));
    expect(alignText(UNALIGNED, { mode: AlignMode.PRESERVE })).toBe(stripMarks(UNALIGNED));
  });

  it('is a true no-op apart from removing the marks', () => {
    const messy = `a;${M}        // x\nbbbbbb;${M} // y`;
    expect(alignText(messy, { mode: AlignMode.PRESERVE })).toBe(messy.split(M).join(''));
  });
});

describe('align: flush-left', () => {
  it('collapses every stop to one space', () => {
    const got = alignText(ALIGNED, { mode: AlignMode.FLUSH_LEFT });
    expect(got).toBe(
      lines('bit[8]  addr; // offset', 'bit[32] data; // payload', 'bit     valid; // strobe'),
    );
  });
});

describe('align: align', () => {
  it('pads every stop to the widest cell', () => {
    const got = alignText(UNALIGNED, { mode: AlignMode.ALIGN });
    expect(got).toBe(
      lines('bit[8]  addr;  // offset', 'bit[32] data;  // payload', 'bit     valid; // strobe'),
    );
    expect(commentCols(got.split('\n')).size).toBe(1);
  });

  it('aligns multiple column stops independently', () => {
    const src = lines(`bit${M} a${M} = 1;`, `bit[32]${M} bbbb${M} = 2;`);
    const got = alignText(src, { mode: AlignMode.ALIGN });
    expect(got).toBe(lines('bit     a    = 1;', 'bit[32] bbbb = 2;'));
  });

  it('a wide early cell pushes every later column', () => {
    const src = lines(`a${M} x${M} 1;`, `aaaaaaaa${M} y${M} 2;`);
    const got = alignText(src, { mode: AlignMode.ALIGN }).split('\n');
    expect(got[0].indexOf('1;')).toBe(got[1].indexOf('2;'));
  });

  it('lines with fewer stops drop out of later columns', () => {
    const src = lines(`aa${M} b${M} c`, `a${M} bb`);
    const got = alignText(src, { mode: AlignMode.ALIGN });
    expect(got).toBe(lines('aa b c', 'a  bb'));
  });

  it('respects East Asian width', () => {
    // Aligning on `.length` puts CJK comments a column out; this catches it.
    const src = lines(`你好;${M} // a`, `ab;${M} // b`);
    const got = alignText(src, { mode: AlignMode.ALIGN }).split('\n');
    expect(widthOf(got[0].split('//')[0])).toBe(widthOf(got[1].split('//')[0]));
  });
});

describe('align: infer', () => {
  it('keeps an already aligned block aligned', () => {
    const got = alignText(ALIGNED, { mode: AlignMode.INFER });
    expect(commentCols(got.split('\n')).size).toBe(1);
  });

  it('an aligned block comes back byte for byte', () => {
    // `infer` reproduces a table; it does not re-align one. Re-aligning
    // collapses a block of equal-width cells to exactly what flush-left
    // would produce.
    expect(alignText(ALIGNED, { mode: AlignMode.INFER })).toBe(stripMarks(ALIGNED));
  });

  it('leaves an unaligned block flush left', () => {
    const got = alignText(UNALIGNED, { mode: AlignMode.INFER });
    expect(got).toBe(alignText(UNALIGNED, { mode: AlignMode.FLUSH_LEFT }));
  });

  it('a single marked line is left exactly as written', () => {
    // One line is not a ragged block -- it is no evidence at all.
    const src = `bit a;${M}      // lonely`;
    expect(alignText(src, { mode: AlignMode.INFER })).toBe('bit a;      // lonely');
  });

  it('equal-length declarations are not read as a table', () => {
    // Identical widths align by coincidence; that is not authorial intent.
    const src = lines(`aa;${M} // x`, `bb;${M} // y`);
    expect(alignText(src, { mode: AlignMode.INFER })).toBe(lines('aa; // x', 'bb; // y'));
  });

  it('decides per group, not per file', () => {
    const src = ALIGNED + '\n\n' + UNALIGNED;
    const got = alignText(src, { mode: AlignMode.INFER }).split('\n');
    expect(commentCols(got.slice(0, 3)).size).toBe(1);
    expect(commentCols(got.slice(4)).size).toBeGreaterThan(1);
  });
});

describe('align: group boundaries', () => {
  it('blank lines separate tables by default', () => {
    const src = lines(`a;${M} // x`, `bbbbbb;${M} // y`, '', `c;${M} // z`);
    const got = alignText(src, { mode: AlignMode.ALIGN }).split('\n');
    expect(got[0].indexOf('//')).toBe(got[1].indexOf('//'));
    // The third line is its own group.
    expect(got[3]).toBe('c; // z');
  });

  it('boundary none aligns across a blank line', () => {
    const src = lines(`a;${M} // x`, '', `bbbbbb;${M} // y`);
    const got = alignText(src, { mode: AlignMode.ALIGN, boundary: GroupBoundary.NONE }).split('\n');
    expect(got[0].indexOf('//')).toBe(got[2].indexOf('//'));
  });

  it.each(['//------', '// ======', '/* ***** */'])(
    'separator comment %j splits a table when configured',
    (sep) => {
      const src = lines(`a;${M} // x`, sep, `bbbbbb;${M} // y`);
      const got = alignText(src, {
        mode: AlignMode.ALIGN,
        boundary: GroupBoundary.SEPARATOR_COMMENTS,
      }).split('\n');
      expect(got[2]).toBe('bbbbbb; // y');
    },
  );

  it('an ordinary comment is not a separator', () => {
    const src = lines(`a;${M} // x`, '// a real remark', `bbbbbb;${M} // y`);
    const got = alignText(src, {
      mode: AlignMode.ALIGN,
      boundary: GroupBoundary.SEPARATOR_COMMENTS,
    }).split('\n');
    expect(got[0].indexOf('//')).toBe(got[2].indexOf('//'));
  });

  it('an indentation change always splits', () => {
    // Members at different nesting depths are not one table, under every
    // boundary setting.
    const src = lines(`a;${M} // x`, `    bbbbbb;${M} // y`);
    for (const boundary of ALL_BOUNDARIES) {
      const got = alignText(src, { mode: AlignMode.ALIGN, boundary }).split('\n');
      expect(got[0], boundary).toBe('a; // x');
      expect(got[1], boundary).toBe('    bbbbbb; // y');
    }
  });
});

describe('align: runs within a group (P3-11c)', () => {
  it('two tables in one group both survive', () => {
    const src = lines(`aaaa${M} b;`, `aaaa${M} c;`, `d${M}    e;`, `f${M}    g;`);
    const got = alignText(src, { mode: AlignMode.INFER }).split('\n');
    expect(got).toEqual(['aaaa b;', 'aaaa c;', 'd    e;', 'f    g;']);
  });

  it('a run of one inside a group is still flushed', () => {
    // A group with one marked line is reproduced; a *run* of one inside a
    // larger group is evidence of a near-miss and is flattened.
    const src = lines(`a${M}   x;`, `bb${M}   y;`, `ccc${M}   z;`);
    const got = alignText(src, { mode: AlignMode.INFER }).split('\n');
    expect(got).toEqual(['a x;', 'bb y;', 'ccc z;']);
  });

  it('a lone marked line is still reproduced', () => {
    const src = lines(`a${M}   x;`, '// not marked');
    const got = alignText(src, { mode: AlignMode.INFER }).split('\n');
    expect(got[0]).toBe('a   x;');
  });

  it('a whole group that agrees is unaffected', () => {
    // The old rule is the special case where the group is one run.
    expect(alignText(ALIGNED, { mode: AlignMode.INFER })).toBe(stripMarks(ALIGNED));
    expect(alignText(UNALIGNED, { mode: AlignMode.INFER })).toBe(
      lines('bit[8]  addr; // offset', 'bit[32] data; // payload', 'bit     valid; // strobe'),
    );
  });
});

describe('align: the comment column', () => {
  it('is kept where the code columns differ', () => {
    const src = lines(
      `int${M} a;${M}          // first`,
      `bit[8]${M} bb;${M}      // second`,
      `x${M} = 22;${M}         // third`,
    );
    const got = alignText(src, { mode: AlignMode.INFER }).split('\n');
    expect(got).toEqual([
      'int a;          // first',
      'bit[8] bb;      // second',
      'x = 22;         // third',
    ]);
  });

  it('is kept across nested lines', () => {
    const src = lines(
      `if (a) {${M}        // case 1`,
      `    x${M} = 0;`,
      `} else if (b) {${M} // case 2`,
      `    x${M} = 3;`,
      '}',
    );
    expect(alignText(src, { mode: AlignMode.INFER })).toBe(stripMarks(src));
  });

  it('a nested chain does not end the outer one', () => {
    const src = lines(
      `a;${M}        // one`,
      'f {',
      `    b;${M}  // inner`,
      `    cc;${M} // inner`,
      '}',
      `dd;${M}       // two`,
    );
    expect(alignText(src, { mode: AlignMode.INFER })).toBe(stripMarks(src));
  });

  it('a ragged chain is flushed', () => {
    const src = lines(
      `if (a) {${M}    // case 1`,
      `    x${M} = 0;`,
      `} else if (b) {${M}  // case 2`,
      '}',
    );
    const got = alignText(src, { mode: AlignMode.INFER }).split('\n');
    expect(got[0]).toBe('if (a) { // case 1');
    expect(got[2]).toBe('} else if (b) { // case 2');
  });

  it('a blank line ends the chain', () => {
    const src = lines(`a${M}   // one`, '', `bb${M}  // two`);
    expect(alignText(src, { mode: AlignMode.INFER })).toBe(stripMarks(src));
  });

  it('the floor does not move an authored column', () => {
    const src = lines(`x;${M}  // one`, `yy;${M} // two`);
    const got = alignText(src, { mode: AlignMode.INFER, commentSpacing: 4 });
    expect(got).toBe(stripMarks(src));
  });

  it('is kept where the code in front is flushed', () => {
    // `int a;` and `bit[8] bb;` are a ragged code run and are flushed; their
    // comments were aligned and stay where they were.
    const src = lines(`int${M}  a;${M}      // one`, `bit[8]${M} bb;${M}   // two`);
    const got = alignText(src, { mode: AlignMode.INFER }).split('\n');
    expect(got).toEqual(['int a;       // one', 'bit[8] bb;   // two']);
  });
});

describe('align: the line that ends a group (P3-8a)', () => {
  // A marked line whose indent differs opens the next group; before P3-8a it
  // opened nothing and kept the author's spacing under every mode.
  const SRC = lines(`a${M}   b;`, `    c${M}   d;`, `    e${M} f;`);

  it('flush-left reaches every stop', () => {
    const got = alignText(SRC, { mode: AlignMode.FLUSH_LEFT }).split('\n');
    expect(got).toEqual(['a b;', '    c d;', '    e f;']);
  });

  it('the deeper lines are a group of their own', () => {
    // `c` and `e` reach different columns, so under `infer` both are flushed
    // -- which can only happen if `c` is a member of something.
    const got = alignText(SRC, { mode: AlignMode.INFER }).split('\n');
    expect(got).toEqual(['a   b;', '    c d;', '    e f;']);
  });

  it('no mark survives any mode', () => {
    for (const mode of ALL_MODES) {
      expect(alignText(SRC, { mode })).not.toContain(M);
    }
  });
});

describe('align: abandon over limit', () => {
  it('alignment never causes an overflow', () => {
    // Padding the *short* line out to the long line's column is what
    // overflows; the long line itself was always fine.
    const src = lines(`a;${M} // ${'y'.repeat(60)}`, `${'x'.repeat(60)};${M} // ok`);
    const got = alignText(src, { mode: AlignMode.ALIGN, printWidth: 80 });
    expect(got.split('\n').every((l) => l.length <= 80)).toBe(true);
    // The group fell back to flush-left.
    expect(got.split('\n')[0].startsWith('a; //')).toBe(true);
  });

  it('an inherently long line does not cost the block its alignment', () => {
    const src = lines(
      `short;${M} // ok`,
      `${'x'.repeat(60)};${M} // this one is very long indeed`,
    );
    const got = alignText(src, { mode: AlignMode.ALIGN, printWidth: 80 }).split('\n');
    expect(got[0].indexOf('//')).toBe(got[1].indexOf('//'));
  });

  it('a group that fits is still aligned', () => {
    const got = alignText(UNALIGNED, { mode: AlignMode.ALIGN, printWidth: 80 });
    expect(commentCols(got.split('\n')).size).toBe(1);
  });

  it('infer also abandons rather than overflowing', () => {
    const src = lines(
      `a;${M}                          // ${'y'.repeat(40)}`,
      `${'x'.repeat(40)};${M}  // ok`,
    );
    const got = alignText(src, { mode: AlignMode.INFER, printWidth: 70 });
    expect(got.split('\n').every((l) => l.length <= 70)).toBe(true);
  });
});

describe('align: hygiene', () => {
  it('text without marks is returned untouched', () => {
    const src = 'component c {\n    action a {}\n}';
    for (const mode of ALL_MODES) {
      expect(alignText(src, { mode })).toBe(src);
    }
  });

  it('no mark survives any mode or boundary', () => {
    for (const mode of ALL_MODES) {
      for (const boundary of ALL_BOUNDARIES) {
        expect(alignText(ALIGNED, { mode, boundary }), `${mode}/${boundary}`).not.toContain(M);
      }
    }
  });

  it('line count is preserved', () => {
    const count = (s: string): number => s.split('\n').length - 1;
    for (const mode of ALL_MODES) {
      const src = ALIGNED + '\n\n' + UNALIGNED;
      expect(count(alignText(src, { mode }))).toBe(count(src));
    }
  });

  it('alignment is idempotent', () => {
    for (const mode of ALL_MODES) {
      const once = alignText(ALIGNED, { mode });
      expect(alignText(once, { mode })).toBe(once);
    }
  });

  it('unmarked lines pass through a group unchanged', () => {
    const src = lines(`a;${M} // x`, '    continued', `bbbbbb;${M} // y`);
    const got = alignText(src, { mode: AlignMode.ALIGN, boundary: GroupBoundary.NONE }).split('\n');
    expect(got[1]).toBe('    continued');
  });
});

describe('align: columnStop', () => {
  // The author's padding reaches this pass without the engine measuring it.

  it('the engine sees only the floor', () => {
    const stop = columnStop(7, 1);
    expect(widthOf(stop)).toBe(1);
    expect(stripMarks(stop)).toBe(' '.repeat(7));
  });

  it('a gap below the floor is not widened', () => {
    expect(stripMarks(columnStop(1, 2))).toBe(' ');
    expect(widthOf(columnStop(1, 2))).toBe(1);
  });

  it('measured stops carry real spaces', () => {
    expect(columnStop(7, 1, { measured: true })).toBe(M + ' '.repeat(7));
    expect(widthOf(columnStop(7, 1, { measured: true }))).toBe(7);
  });

  it.each(ALL_MODES)('padding comes out as spaces in mode %s', (mode) => {
    const src = lines(
      `bit[8]  addr;${columnStop(5, 1)}// offset`,
      `bit[32] data;${columnStop(5, 1)}// payload`,
      `bit     valid;${columnStop(4, 1)}// strobe`,
    );
    const got = alignText(src, { mode });
    expect(got).not.toContain(M);
    expect(got).not.toContain(PAD_MARK);
    if (mode === AlignMode.PRESERVE || mode === AlignMode.INFER) {
      expect(got).toBe(stripMarks(ALIGNED));
    }
  });

  it("infer reads padding as the author's columns", () => {
    const src = lines(
      `bit[8]  addr;${columnStop(5, 1)}// offset`,
      `bit[32] data;${columnStop(5, 1)}// payload`,
      `bit     valid;${columnStop(4, 1)}// strobe`,
    );
    const got = alignText(src, { mode: AlignMode.INFER }).split('\n');
    expect(commentCols(got).size).toBe(1);
  });

  it('a pad character away from a stop is left alone', () => {
    // Only the spacing after a mark is padding. A `Verbatim` payload may hold
    // the same character for reasons of its own.
    const src = `a${PAD_MARK}b;${columnStop(3, 1)}// c`;
    expect(alignText(src, { mode: AlignMode.PRESERVE })).toBe(`a${PAD_MARK}b;   // c`);
  });
});
