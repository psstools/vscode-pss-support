// Not ported (need format_source/verify/format_safely, not yet ported): test_hatches.py TestOffAndOn, TestBlankLinesInsideARegion, TestTheOneThingThatIsNotByteExact, TestIgnore, TestTheUglyCases and the prose end-to-end test (23); test_verbatim.py all but the parse check and 4 verbatim_lines checks adapted to run on unformatted input (13).
import { describe, it, expect } from 'vitest';

import { parse, tokenize, type CstApi } from '../../../src/core/format/Cst.js';
import { Hatches, NO_HATCHES, directiveOf, scanHatches, verbatimLines } from '../../../src/core/format/Hatches.js';
import { TriviaMap } from '../../../src/core/format/Trivia.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from './devParser.js';

/** `T-28` / `T-27` -- escape hatches and copied regions (ported from pssfmt `tests/test_hatches.py`, `tests/test_verbatim.py`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const hatchesFor = (src: string): Hatches => scanHatches(new TriviaMap(parse(api, src).tokens));
const vlines = (text: string): number[] => [...verbatimLines(text, tokenize(api, text))].sort((a, b) => a - b);

describe('hatches: what counts as a directive', () => {
  it.each([
    ['// pssfmt off', 'off'],
    ['// pssfmt on', 'on'],
    ['// pssfmt ignore', 'ignore'],
    ['//pssfmt off', 'off'],
    ['//   pssfmt   off   ', 'off'],
    ['// pssfmt off\n', 'off'],
    ['/* pssfmt off */', 'off'],
    ['/*pssfmt off*/', 'off'],
  ])('%j is a directive', (comment, verb) => {
    expect(directiveOf(comment)).toBe(verb);
  });

  it.each([
    '// we should turn pssfmt off for this table',
    '// pssfmt off for now',
    '// TODO: pssfmt off',
    '// pssfmt: off',
    '// pssfmt off!',
    '// pssfmt',
    '// pssfmt disable',
    '// pssfmt OFF',
    '// PSSFMT off',
    '// off',
    '// pssfmt off on',
    'not a comment at all',
    '',
  ])('%j is not a directive', (comment) => {
    expect(directiveOf(comment)).toBeNull();
  });
});

describe('hatches: regionOf', () => {
  it('no hatches is empty and protects nothing', () => {
    expect(NO_HATCHES.isEmpty).toBe(true);
    expect(NO_HATCHES.regionOf(0, 99)).toBeNull();
  });

  it.each([
    [4, 7, 0], // exactly the range
    [5, 6, 0], // inside it
    [3, 5, 0], // straddling the start
    [6, 9, 0], // straddling the end
    [0, 3, null], // entirely before it
    [8, 9, null], // entirely after it
    [0, 9, null], // containing it -- recurse, do not freeze
  ] as [number, number, number | null][])('span %i..%i meets range 4..7 as %j', (first, last, expected) => {
    expect(new Hatches({ ranges: [[4, 7]] }).regionOf(first, last)).toBe(expected);
  });

  it('two spans in one range share an identity', () => {
    const hatches = new Hatches({ ranges: [[4, 7], [12, 15]] });
    expect(hatches.regionOf(4, 5)).toBe(hatches.regionOf(6, 7));
    expect(hatches.regionOf(6, 7)).not.toBe(hatches.regionOf(12, 13));
  });

  it('an ignore beats a range it sits inside', () => {
    const hatches = new Hatches({ ranges: [[0, 9]], ignores: [4] });
    expect(hatches.regionOf(4, 5)).toBe('ignore:4');
    expect(hatches.regionOf(5, 6)).toBe(0);
  });
});

suite(title('hatches: the scan resolves positions'), () => {
  it('a file with no directives has no hatches', () => {
    expect(hatchesFor('component c { struct a { bit[8] x; } }\n')).toBe(NO_HATCHES);
  });

  it('the range starts at the token the off leads', () => {
    // Code tokens: component c { }  component d { }  -> positions 0..7.
    expect(hatchesFor('component c { }\n// pssfmt off\ncomponent d { }\n').ranges).toEqual([[4, 7]]);
  });

  it('the range ends at the token before the one on leads', () => {
    const src = 'component c { }\n// pssfmt off\ncomponent d { }\n// pssfmt on\ncomponent e { }\n';
    expect(hatchesFor(src).ranges).toEqual([[4, 7]]);
  });

  it('an empty region is not recorded', () => {
    expect(hatchesFor('// pssfmt off\n// pssfmt on\ncomponent c { }\n')).toBe(NO_HATCHES);
  });

  it('an ignore is an anchor rather than a range', () => {
    const hatches = hatchesFor('component c { }\n// pssfmt ignore\ncomponent d { }\n');
    expect(hatches.ranges).toEqual([]);
    expect([...hatches.ignores]).toEqual([4]);
  });
});

suite(title('hatches: style properties do not apply to a hatch'), () => {
  it('the lines of a region are reported as copied', () => {
    const out =
      'component c {\n' + //            1
      '    // pssfmt off\n' + //        2
      '    struct a { }   \n' + //      3  trailing whitespace
      '\tstruct b { }\n' + //           4  tab indentation
      '    // pssfmt on\n' + //         5
      '    struct d { }\n' + //         6
      '}\n'; //                         7
    expect(vlines(out)).toEqual([2, 3, 4, 5]);
  });

  it('an unmatched region runs to the last line', () => {
    expect(vlines('component c {\n    // pssfmt off\n    struct a { }   \n}\n')).toEqual([2, 3, 4]);
  });

  it('a file with no directives is unaffected', () => {
    expect(vlines('component c {\n    struct a { }\n}\n')).toEqual([]);
  });

  it('a hatch and a target template are both reported', () => {
    const out =
      'component c {\n' + //            1
      '    action a {\n' + //           2
      '        exec body C = """\n' + // 3
      '            foo();\n' + //       4
      '        """;\n' + //             5
      '    }\n' + //                    6
      '    // pssfmt off\n' + //        7
      '    struct s { }\n' + //         8
      '    // pssfmt on\n' + //         9
      '}\n'; //                         10
    expect(vlines(out)).toEqual([4, 5, 7, 8, 9]);
  });
});

const TEMPLATE = (interior: string): string =>
  'component c {\n    action a {\n        exec body C = """\n' + interior + '        """;\n    }\n}\n';

suite(title('verbatim: target templates'), () => {
  it.each([
    '            int x = 1;   \n',
    '\tint x = 1;\n',
    '            if (y)\n            {\n            }\n',
    '            a();\n\n\n\n            b();\n',
    '\n',
    '',
    '            func_{{func_id}}({{arg}});   {#} a mustache\n',
    '            {# a template comment #}\n',
    '            char *s = "a string inside the string";\n',
  ])('every sample actually parses: %j', (interior) => {
    expect(parse(api, TEMPLATE(interior)).numSyntaxErrors).toBe(0);
  });

  // Adapted: Python runs these on format_source output; the formatter returns
  // these inputs unchanged (pinned there), so they run on the input here.
  it('a tab-indented closing delimiter is exempt too', () => {
    const src = 'component c {\n    action a {\n        exec body C = """\n            f();\n\t""";\n    }\n}\n';
    expect(vlines(src)).toEqual([4, 5]);
  });

  it('the line the template opens on is not exempt', () => {
    const hostile = TEMPLATE('\tint x = 1;   \n            if (y)\n            {\n            }\n');
    const opener = hostile.split('\n').findIndex((l) => l.includes('exec body')) + 1;
    expect(opener).toBe(3);
    expect(vlines(hostile)).toEqual([4, 5, 6, 7, 8]);
  });

  it('a file with no foreign text exempts nothing', () => {
    expect(vlines('component c {\n    int x;\n}\n')).toEqual([]);
  });

  it('a comment is not made exempt by its own newline', () => {
    expect(vlines('component c {\n    // note\n    int x;\n}\n')).toEqual([]);
  });
});
