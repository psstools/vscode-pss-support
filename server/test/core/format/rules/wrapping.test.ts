// Ported from tests/test_wrapping.py. Every input here is a statement inside a function body or a
// function prototype, laid out by `rules/procedural`.
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { BreakMode, Construct, DEFAULT_STYLE, PackMode, Site, Spacing, Style } from '../../../../src/core/format/Style.js';
import { formatSafely, verify } from '../../../../src/core/format/Verify.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-57`-`T-60` -- list line breaking (`S-16`) and its consumers (`S-17`),
 * ported from pssfmt `tests/test_wrapping.py`.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);


const fmt = (src: string, style: Style = DEFAULT_STYLE): string => formatSource(api, src, { style });

const inFunction = (...body: string[]): string =>
  'component c {\n    function void g() {\n' + body.map((b) => `        ${b}\n`).join('') + '    }\n}\n';

const LONG = 'message(NONE, "a call the author wrapped, which joins past the width", n, n, n);';

// ---------------------------------------------------------------------------
// T-57 -- the engine
// ---------------------------------------------------------------------------

suite(title('wrapping: a list that fits does not move'), () => {
  it.each([
    ['two', 'f(a, b);'],
    ['three', 'f(a, b, c);'],
    ['empty', 'f();'],
    ['one', 'f(a);'],
  ])('it is byte identical: %s', (_id, src) => {
    expect(fmt(inFunction(src))).toBe(inFunction(src));
  });

  it(`a comma tight style declines the wrap entirely`, () => {
    const style = new Style({ spacingOverrides: { [Site.COMMA]: new Spacing(0, 0) } });
    expect(fmt(inFunction('f(a, b);'), style)).toBe(inFunction('f(a,b);'));
  });

  it(`a style that spaces inside call parens declines too`, () => {
    const style = new Style({
      spacingOverrides: { [Site.CALL_PAREN_OPEN]: new Spacing(0, 1), [Site.CALL_PAREN_CLOSE]: new Spacing(1, 0) },
    });
    expect(fmt(inFunction('f(a, b);'), style)).toContain('        f( a, b );\n');
  });
});

suite(title('wrapping: a list that does not fit'), () => {
  it(`every element breaks`, () => {
    expect(fmt(inFunction(LONG))).toBe(
      inFunction(
        'message(',
        '    NONE,',
        '    "a call the author wrapped, which joins past the width",',
        '    n,',
        '    n,',
        '    n',
        ');',
      ),
    );
  });

  it(`the closing bracket returns to the opening line's column`, () => {
    expect(fmt(inFunction(LONG))).toContain('\n        );\n');
  });

  it(`the continuation indent is consulted`, () => {
    expect(fmt(inFunction(LONG), new Style({ continuationIndent: 2 }))).toContain('\n          NONE,\n');
  });

  it('a one item list is never broken', () => {
    const longCall = `f("${'x'.repeat(80)}");`;
    expect(fmt(inFunction(longCall))).toBe(inFunction(longCall));
  });

  it(`a nested list stays flat`, () => {
    const out = fmt(inFunction('write32(make_handle_from_handle(base, i * 4), pattern_word(pattern, seed, i));'));
    expect(out).toContain('            make_handle_from_handle(base, i * 4),\n');
    expect(out).toContain('            pattern_word(pattern, seed, i)\n');
  });

  it('two sibling lists decline', () => {
    const src = 'x = averylongfunctionname(alpha, beta) + anotherlongfunction(gamma, delta);';
    expect(fmt(inFunction(src))).toBe(inFunction(src));
  });

  it.each([40, 60, 80, 100, 200])('it is idempotent at several widths: %d', (width) => {
    const style = new Style({ printWidth: width });
    const once = fmt(inFunction(LONG), style);
    expect(fmt(once, style)).toBe(once);
  });

  it('no trailing comma is added', () => {
    expect(fmt(inFunction(LONG))).not.toContain(',\n        );');
  });

  it('no token is lost', () => {
    const src = inFunction(LONG);
    expect(verify(api, src, fmt(src))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// T-59 -- the two options
// ---------------------------------------------------------------------------

suite(title('wrapping: the options'), () => {
  it(`bin pack packs`, () => {
    const out = fmt(inFunction(LONG), new Style({ packArguments: PackMode.BIN_PACK }));
    expect(out).not.toBe(fmt(inFunction(LONG)));
    expect(out.split('\n').some((line) => line.split(',').length - 1 > 1)).toBe(true);
  });

  it(`align after open bracket aligns`, () => {
    const out = fmt(inFunction(LONG), new Style({ alignAfterOpenBracket: true }));
    expect(out).not.toBe(fmt(inFunction(LONG)));
  });

  it(`the two options are independent`, () => {
    const both = fmt(inFunction(LONG), new Style({ packArguments: PackMode.BIN_PACK, alignAfterOpenBracket: true }));
    const one = fmt(inFunction(LONG), new Style({ packArguments: PackMode.BIN_PACK }));
    expect(both).not.toBe(one);
  });

  it.each([
    ['bin-pack', { packArguments: PackMode.BIN_PACK }],
    ['align', { alignAfterOpenBracket: true }],
    ['both', { packArguments: PackMode.BIN_PACK, alignAfterOpenBracket: true }],
  ] as const)('every option is idempotent: %s', (_id, init) => {
    const style = new Style(init);
    const once = fmt(inFunction(LONG), style);
    expect(fmt(once, style)).toBe(once);
  });
});

describe('wrapping: the break policy', () => {
  it('the break policy follows pack arguments', () => {
    expect(DEFAULT_STYLE.breakPolicyFor(Construct.ARGUMENT_LIST)).toBe(BreakMode.FIT);
    const packed = new Style({ packArguments: PackMode.BIN_PACK });
    expect(packed.breakPolicyFor(Construct.ARGUMENT_LIST)).toBe(BreakMode.FILL);
  });

  it('a per construct override still wins', () => {
    const style = new Style({ breakOverrides: { [Construct.RANGE_LIST]: BreakMode.FILL } });
    expect(style.breakPolicyFor(Construct.RANGE_LIST)).toBe(BreakMode.FILL);
    expect(style.breakPolicyFor(Construct.ARGUMENT_LIST)).toBe(BreakMode.FIT);
  });
});

// ---------------------------------------------------------------------------
// T-60 -- S-17, the consumers
// ---------------------------------------------------------------------------

const WRAPPED_PROTOTYPE =
  'component c {\n    target function void check(\n        addr_handle_t  base,\n        bit[32]        nbytes,\n' +
  '        mem_pattern_e  pattern,\n        bit[32]        seed) {\n        int x;\n    }\n}\n';

suite(title('wrapping: what the author wrote does not decide the output'), () => {
  it(`one line and four produce the same output`, () => {
    const one = inFunction(LONG);
    const many = inFunction(
      'message(NONE,',
      '        "a call the author wrapped, which joins past the width",',
      '    n, n,',
      '            n);',
    );
    expect(fmt(one)).toBe(fmt(many));
  });

  it(`a wrapped prototype joins and re breaks`, () => {
    const flat =
      'component c {\n    target function void check(addr_handle_t base, bit[32] nbytes, mem_pattern_e pattern, ' +
      'bit[32] seed) {\n        int x;\n    }\n}\n';
    expect(fmt(WRAPPED_PROTOTYPE)).toBe(fmt(flat));
    expect(fmt(WRAPPED_PROTOTYPE)).toContain('        addr_handle_t base,\n');
  });

  it(`a hand aligned parameter table is lost and that is 16d`, () => {
    const out = fmt(
      'component c {\n    target function void check(\n        addr_handle_t  base,\n        bit[32]        nbytes) {\n' +
        '        int x;\n    }\n}\n',
    );
    expect(out).not.toContain('addr_handle_t  base');
  });

  it('a hatch keeps the table', () => {
    const out = fmt(
      'component c {\n    // pssfmt off\n    target function void check(\n        addr_handle_t  base,\n' +
        '        bit[32]        nbytes) { }\n    // pssfmt on\n}\n',
    );
    expect(out).toContain('addr_handle_t  base,');
  });

  it(`a wrapped statement with no list joins if it fits`, () => {
    expect(fmt(inFunction('x = alpha +', '    beta;'))).toBe(inFunction('x = alpha + beta;'));
  });

  it('a wrapped statement with no list and no room keeps its line', () => {
    const longName = `a_very_long_identifier_indeed_${'x'.repeat(20)}`;
    const src = inFunction(`q = ${longName} +`, `    ${longName};`);
    expect(fmt(src)).toBe(src);
  });

  it.each([
    ['statement', inFunction(LONG)],
    [
      'prototype',
      'component c {\n    target function void check(\n        addr_handle_t  base,\n        bit[32] n) {\n' +
        '        int x;\n    }\n}\n',
    ],
  ])('the verifier accepts it: %s', (_id, src) => {
    const result = formatSafely(api, src, (s) => fmt(s));
    expect(result.ok, result.diagnostic()).toBe(true);
  });
});
