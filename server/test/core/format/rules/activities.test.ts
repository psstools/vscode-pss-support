// Ported from tests/test_activities.py. Every test formats a whole file through
// the shipped `formatSource`.
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { Site, Spacing, Style } from '../../../../src/core/format/Style.js';
import { verify } from '../../../../src/core/format/Verify.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-25` -- activities and `extend` (`P3-6`). The corpus says the centerpiece
 * of an activity is the list of actions it traverses, so what is tested is
 * two shapes: a one-line statement and a block. The other half is `extend`,
 * which gated most of `P3-6` (a rule cannot lay out a node whose parent has
 * none).
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const fmt = (src: string, style?: Style): string => formatSource(api, src, style ? { style } : {});

const override = (overrides: Partial<Record<Site, Spacing>>): Style => new Style({ spacingOverrides: overrides });

/** `body` inside `component c { action a { activity { … } } }`. */
const inActivity = (...body: string[]): string =>
  `component c {\n    action a {\n        activity {\n${body.map((b) => `            ${b}\n`).join('')}        }\n    }\n}\n`;

suite(title('activities: traversals are the common case'), () => {
  // 83 of the corpus's ~120 activity nodes, in 13 files, none multi-line.
  it('a bare traversal', () => {
    expect(fmt(inActivity('fill ;'))).toBe(inActivity('fill;'));
  });

  it('a do traversal', () => {
    // `do` is word-class: 34 of 34 corpus instances write one space.
    expect(fmt(inActivity('do   mem_copy_a ;'))).toBe(inActivity('do mem_copy_a;'));
  });

  it('a scoped type is tight', () => {
    expect(fmt(inActivity('do mem_c :: fill_a ;'))).toBe(inActivity('do mem_c::fill_a;'));
  });

  it('an indexed traversal uses the index bracket', () => {
    expect(fmt(inActivity('s_arr [ 2 ] ;'))).toBe(inActivity('s_arr[2];'));
  });

  it('an index expression gets its sites from the tree', () => {
    // Without the tree sites `+` would carry its ambiguous placeholder spacing.
    expect(fmt(inActivity('s_arr[ i+1 ];'))).toBe(inActivity('s_arr[i + 1];'));
  });
});

suite(title('activities: a block is a declaration body with a different keyword'), () => {
  // 29 of 29 activity blocks write exactly one space before `{` (`Site.BRACE_OPEN`).
  it.each(['parallel', 'schedule', 'select'])('the keyword blocks [%s]', (keyword) => {
    const src = inActivity(`${keyword}{ a ; b ; }`);
    expect(fmt(src)).toBe(inActivity(`${keyword} {`, '    a;', '    b;', '}'));
  });

  it('a named sequence block', () => {
    const src = inActivity('sequence   { s1 ; s2 ; }');
    expect(fmt(src)).toBe(inActivity('sequence {', '    s1;', '    s2;', '}'));
  });

  it('repeat takes a control paren', () => {
    // `Site.CONTROL_PAREN_*`, 118/118 elsewhere; the corpus `repeat`s agree.
    const src = inActivity('repeat( 4 ){\n do step ; }');
    expect(fmt(src)).toBe(inActivity('repeat (4) {', '    do step;', '}'));
  });

  it('a block nests', () => {
    const src = inActivity('parallel { schedule { a ; b ; } c ; }');
    expect(fmt(src)).toBe(
      inActivity('parallel {', '    schedule {', '        a;', '        b;', '    }', '    c;', '}'),
    );
  });
});

suite(title('activities: binds keep their column'), () => {
  // The seam is the start of `activity_bind_item_or_list`, a node boundary.
  it('an aligned bind block survives', () => {
    const src = inActivity('bind fill_copy.blk  copy.src;', 'bind copy.dst       chk.blk;');
    expect(fmt(src)).toBe(src);
  });

  it('a ragged bind block is flushed', () => {
    // `infer`: the block was not a table, so it is not made into one.
    const src = inActivity('bind fill_copy.blk   copy.src;', 'bind copy.dst  chk.blk;');
    expect(fmt(src)).toBe(inActivity('bind fill_copy.blk copy.src;', 'bind copy.dst chk.blk;'));
  });

  it('a bind normalises its punctuation', () => {
    expect(fmt(inActivity('bind  x . b y . c ;'))).toBe(inActivity('bind x.b y.c;'));
  });

  it('a lone padded bind keeps its padding', () => {
    // One line is no evidence, so `infer` reproduces it rather than flattening.
    const src = inActivity('bind x.b   y.c;');
    expect(fmt(src)).toBe(src);
  });
});

suite(title('activities: it declines rather than guesses'), () => {
  it('an inline constraint declines', () => {
    // `TOK_WITH`/`TOK_LCBRACE` are absent from the vocabulary.
    const src = inActivity('do step with { id == ri; };');
    expect(fmt(src)).toBe(src);
  });

  it('an anonymous block is laid out', () => {
    // `T-46` -- `S-3`. A headerless brace has no header to be attached to.
    const out = fmt(inActivity('parallel {', '    { copy; chk; }', '    other;', '}'));
    expect(out).toBe(
      inActivity('parallel {', '    {', '        copy;', '        chk;', '    }', '    other;', '}'),
    );
  });

  it('the keyword spelling is unaffected', () => {
    const out = fmt(inActivity('sequence { copy; chk; }'));
    expect(out).toBe(inActivity('sequence {', '    copy;', '    chk;', '}'));
  });

  it('an anonymous block nests', () => {
    const out = fmt(inActivity('parallel {', '    { { copy; } }', '}'));
    expect(out).toContain('                    {\n');
  });

  it('an anonymous block is idempotent', () => {
    const once = fmt(inActivity('parallel {', '    { copy; chk; }', '}'));
    expect(fmt(once)).toBe(once);
  });

  it('the declining construct does not take its neighbours with it', () => {
    const src = inActivity('do step with { id == ri; };', 'do   other ;');
    expect(fmt(src)).toBe(inActivity('do step with { id == ri; };', 'do other;'));
  });
});

suite(title('activities: the iterator colon'), () => {
  // `T-48` -- `S-5`. `repeat (i : 4)`, spaced; argued, not measured.
  it.each([
    ['canonical', 'repeat (ri : 4) {'],
    ['tight', 'repeat (ri:4) {'],
    ['wide', 'repeat ( ri  :  4 ) {'],
  ])('every spelling lands on the canonical one [%s]', (_id, header) => {
    const out = fmt(inActivity(header, '    do step;', '}'));
    expect(out).toContain('repeat (ri : 4) {');
  });

  it('the body is laid out too', () => {
    const out = fmt(inActivity('repeat (ri : 4) {\n do   step ; }'));
    expect(out).toContain('                do step;');
  });

  it('a repeat without an iterator still works', () => {
    const out = fmt(inActivity('repeat (4) { do step; }'));
    expect(out).toContain('repeat (4) {');
  });

  it('the gap comes from the style', () => {
    const out = fmt(
      inActivity('repeat (ri : 4) { do step; }'),
      override({ [Site.COLON_ITERATOR]: new Spacing(0, 0) }),
    );
    expect(out).toContain('repeat (ri:4) {');
  });

  it('it is idempotent', () => {
    const once = fmt(inActivity('repeat (ri:4) { do step; }'));
    expect(fmt(once)).toBe(once);
  });
});

suite(title('activities: the label colon'), () => {
  // `T-49` -- `S-6`. `a : do step;`. This decided nothing; it granted standing.
  it.each([
    ['c-style', 'a: do step;'],
    ['canonical', 'a : do step;'],
    ['tight', 'a:do step;'],
    ['wide', 'a  :  do step;'],
  ])('every spelling lands on the canonical one [%s]', (_id, src) => {
    expect(fmt(inActivity(src))).toBe(inActivity('a : do step;'));
  });

  it('a label on a block keeps the block', () => {
    const out = fmt(inActivity('b:parallel { do x; }'));
    expect(out).toContain('            b : parallel {\n');
    expect(out).toContain('                do x;\n');
  });

  it('an unlabelled statement is untouched', () => {
    expect(fmt(inActivity('do  step ;'))).toBe(inActivity('do step;'));
  });

  it('the gap comes from the style', () => {
    expect(fmt(inActivity('a : do step;'), override({ [Site.COLON_LABEL]: new Spacing(0, 0) }))).toBe(
      inActivity('a:do step;'),
    );
  });

  it('the match arm colon is a different site', () => {
    // `Site.COLON_CASE_ITEM` must not move when the label colon does.
    const style = override({ [Site.COLON_LABEL]: new Spacing(3, 3) });
    const src =
      'component c {\n' +
      '    function int f(string n) {\n' +
      '        match (n) {\n' +
      '            ["a"]: return 1;\n' +
      '            default: return 0;\n' +
      '        }\n' +
      '    }\n' +
      '}\n';
    expect(fmt(src, style)).toContain('["a"]: return 1;');
  });

  it('it is idempotent', () => {
    const once = fmt(inActivity('a:do step;'));
    expect(fmt(once)).toBe(once);
  });

  it('no token is lost', () => {
    const src = inActivity('a:do step;');
    expect(verify(api, src, fmt(src))).toEqual([]);
  });
});

suite(title('activities: no token is ever lost'), () => {
  it.each([
    'fill;',
    'do mem_c::fill_a;',
    'bind a.b  c.d;',
    'parallel { x; y; }',
    'repeat (4) { do step; }',
    'select { do a; do b; }',
    'schedule { a; b; }',
    'sequence { a; b; }',
    'do step with { id == ri; };',
    'a: do step;',
    '{ copy; chk; }',
  ])('it round-trips [%s]', (body) => {
    const src = inActivity(body);
    expect(verify(api, src, fmt(src))).toEqual([]);
  });
});

suite(title('activities: the gaps come from the style'), () => {
  it("the brace gap is the style's", () => {
    const style = override({ [Site.BRACE_OPEN]: new Spacing(3, 0) });
    expect(fmt(inActivity('parallel { a; }'), style)).toContain('parallel   {');
  });

  it("the control paren gap is the style's", () => {
    const style = override({ [Site.CONTROL_PAREN_OPEN]: new Spacing(0, 1) });
    expect(fmt(inActivity('repeat (4) { a; }'), style)).toContain('repeat( 4) {');
  });

  it("the semicolon gap is the style's", () => {
    const style = override({ [Site.SEMICOLON]: new Spacing(2, 0) });
    expect(fmt(inActivity('do step;'), style)).toContain('do step  ;');
  });
});

suite(title('activities: extend is a body like any other'), () => {
  it('a component extension', () => {
    const src = 'extend  component   pss_top{\n int x ;\n}\n';
    expect(fmt(src)).toBe('extend component pss_top {\n    int x;\n}\n');
  });

  it('a scoped action extension', () => {
    // `::` in a declaration header, which `P3-2b`'s set lacked.
    const src = 'extend action dma_c :: xfer {\n int y ;\n}\n';
    expect(fmt(src)).toBe('extend action dma_c::xfer {\n    int y;\n}\n');
  });

  it('the scope operator is not split', () => {
    // `a : :b` would re-lex differently -- `P3-4`'s munch check.
    const style = override({
      [Site.SCOPE_RESOLUTION]: new Spacing(0, 0),
      [Site.COLON_INHERITANCE]: new Spacing(0, 0),
    });
    const src = 'extend action dma_c::xfer {\n int y ;\n}\n';
    expect(verify(api, src, fmt(src, style))).toEqual([]);
  });
});

suite(title('activities: extend made the alignment gap visible'), () => {
  it('an aligned flow field block survives', () => {
    const src =
      'extend component c {\n' +
      '    action a {\n' +
      '        input  mem_blk_s   src;\n' +
      '        output spi_data_s  data;\n' +
      '    }\n}\n';
    expect(fmt(src)).toBe(src);
  });

  it('a lock field does not collapse its neighbours', () => {
    const src =
      'extend component c {\n' +
      '    action a {\n' +
      '        input  mem_blk_s     src;\n' +
      '        output mem_blk_s     dst;\n' +
      '        lock   dma_chan_s    ch;\n' +
      '    }\n}\n';
    expect(fmt(src)).toBe(src);
  });

  it('a flow field with no assignment is not offered a break', () => {
    const src = 'extend component c {\n    action a {\n        output spi_data_s data;\n    }\n}\n';
    expect(fmt(src)).toBe(src);
  });
});

suite(title('activities: constraint columns survive too'), () => {
  it('an aligned constraint block survives', () => {
    const src =
      'component c {\n    action a {\n        constraint copy_c {\n' +
      '            dst.mem.size == src.mem.size;\n' +
      '            dst.pattern  == src.pattern;\n' +
      '            dst.seed     == src.seed;\n' +
      '        }\n    }\n}\n';
    expect(fmt(src)).toBe(src);
  });

  it('a tight constraint block is unchanged', () => {
    const src =
      'component c {\n    action a {\n        constraint copy_c {\n' +
      '            a == b;\n            c == d;\n' +
      '        }\n    }\n}\n';
    expect(fmt(src)).toBe(src);
  });

  it('a nested expression offers no column', () => {
    // Two operators: aligning on the first would reproduce this exactly.
    const src =
      'component c {\n    action a {\n        constraint k {\n' +
      '            aa && b == c;\n            b  && c == d;\n' +
      '        }\n    }\n}\n';
    expect(fmt(src)).toBe(
      'component c {\n    action a {\n        constraint k {\n' +
        '            aa && b == c;\n            b && c == d;\n' +
        '        }\n    }\n}\n',
    );
  });
});
