// Ported from tests/test_stmts.py. As in exprs.test.ts, a struct/component body is laid out by
// `decls` (not ported), so single-declaration output tests run against the field's own builder
// (`fmtField`) and tests about a block of members, `verify`, or idempotence are `it.skip` (DECLS).
import { describe, it, expect } from 'vitest';

import { parse, type CstApi } from '../../../../src/core/format/Cst.js';
import { AlignMode, alignText, render } from '../../../../src/core/format/layout/index.js';
import { DEFAULT_STYLE, Site, Spacing, Style } from '../../../../src/core/format/Style.js';
import { TriviaMap } from '../../../../src/core/format/Trivia.js';
import { BuildContext } from '../../../../src/core/format/rules/index.js';
import { FIELD_RULES, columnStops } from '../../../../src/core/format/rules/stmts.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/** `T-22` -- field declarations and column alignment (ported from pssfmt `tests/test_stmts.py`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const DECLS = 'needs decls rules (6d3c)';
const RULES = [...FIELD_RULES, 'object_bind_stmt'];

const inStruct = (...body: string[]): string => `struct s {\n${body.map((b) => `    ${b}\n`).join('')}}\n`;

/** The first field/bind declaration in `src`, through its own builder, render and alignment. */
function fmtField(src: string, style: Style = DEFAULT_STYLE): string {
  const tree = parse(api, src);
  const ctx = new BuildContext({ style, trivia: new TriviaMap(tree.tokens, style.maxBlankLines) });
  const node = [...tree.root!.walk()].find((n) => n.isRule && RULES.includes(n.ruleName));
  if (node === undefined) throw new Error(`no field declaration in ${JSON.stringify(src)}`);
  const out = render(ctx.build(node), { printWidth: style.printWidth, useTabs: style.useTabs, tabWidth: style.indentWidth });
  return alignText(out, {
    mode: style.alignment,
    boundary: style.alignmentGroupBoundary,
    printWidth: style.printWidth,
    commentSpacing: style.spacesBeforeTrailingComment,
  });
}

suite(title('stmts: normalisation'), () => {
  it.each([
    ['modifiers', 'rand  bit en ;', 'rand bit en;'],
    ['width', 'bit [ 64 ] addr ;', 'bit[64] addr;'],
    ['scoped-type', 'mem_c :: fill_a f ;', 'mem_c::fill_a f;'],
    ['const', 'static  const  int N=8 ;', 'static const int N = 8;'],
    ['two-declarators', 'int a , b ;', 'int a, b;'],
    ['array-dim', 'bit chan [ 4 ] ;', 'bit chan[4];'],
  ])('a field is written out [%s]', (_id, src, expected) => {
    expect(fmtField(inStruct(src))).toBe(expected);
  });

  // `infer` does not touch a stop it has no run to judge: one line is no evidence.
  it('a lone line keeps the padding at its column stops', () => {
    expect(fmtField(inStruct('rand  bit  en ;'))).toBe('rand bit  en;');
  });

  it('a width bracket is tight but the name is not', () => {
    const out = fmtField(inStruct('bit[64] addr;'));
    expect(out).toContain('bit[64] addr;');
    expect(out).not.toContain('bit[64]addr');
  });

  it('a bind wildcard keeps its space', () => {
    expect(fmtField('component c {\n    bind chan_p *;\n}\n')).toBe('bind chan_p *;');
  });
});

suite(title('stmts: the gaps come from the style'), () => {
  it('the assignment gap follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.ASSIGN]: new Spacing(0, 0) } });
    expect(fmtField(inStruct('int n = 8;'), style)).toBe('int n=8;');
  });

  it('the comma gap follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.COMMA]: new Spacing(0, 0) } });
    expect(fmtField(inStruct('int a, b;'), style)).toBe('int a,b;');
  });

  it.skip(`a zero everywhere style still emits valid tokens (${DECLS})`, () => {});
});

suite(title('stmts: it declines rather than guesses'), () => {
  it.each([
    ['inline-constraint', 'rand int in [1..4] n;'],
    ['aggregate', 'array<bit[8], 3> sizes = {1, 2, 3};'],
    ['bit-slice', 'bit[31:0] e;'],
    ['template-args', 'rand transparent_addr_claim_s<> mem;'],
  ])('it is reproduced [%s]', (_id, src) => {
    expect(fmtField(inStruct(src))).toBe(src);
  });

  it('an expression default is no longer one of these', () => {
    expect(fmtField(inStruct('static const int N = A+B*C;'))).toBe('static const int N = A + B * C;');
  });

  it('a target template default is never touched', () => {
    expect(fmtField('struct s {\n    string t = """\nliteral\n""";\n}\n')).toContain('\nliteral\n');
  });

  it.skip(`a pool declaration is not ours (${DECLS})`, () => {});

  it('an interior comment is left alone', () => {
    const src = 'static const int nbits = /* why */ 1;';
    expect(fmtField(inStruct(src))).toBe(src);
  });
});

describe('stmts: hand-built tables survive', () => {
  it.skip(`an aligned block is reproduced byte for byte (${DECLS})`, () => {});
  it.skip(`an aligned constant table keeps its equals column (${DECLS})`, () => {});
  it.skip(`an aligned trailing comment run survives (${DECLS})`, () => {});
  it.skip(`a ragged block is flattened (${DECLS})`, () => {});
  it.skip(`a lone trailing comment is left as written (${DECLS})`, () => {});
  it.skip(`a blank line separates two tables (${DECLS})`, () => {});
  it.skip(`the mode is a style value (${DECLS})`, () => {});
  it.skip(`preserve leaves even a ragged block alone (${DECLS})`, () => {});
});

suite(title('stmts: a wrapped declaration does not become a column'), () => {
  // A gap that spans lines is not a gap on any line: no `bit[64]         addr;`.
  it.each([
    ['before-name', 'struct s {\n    bit[64]\n        addr;\n}\n', 'bit[64] addr;'],
    ['before-equals', 'struct s {\n    static const int N\n        = 8;\n}\n', 'static const int N = 8;'],
    ['both', 'struct s {\n    int\n      n\n      = 8;\n}\n', 'int n = 8;'],
  ])('[%s]', (_id, src, expected) => {
    expect(fmtField(src)).toBe(expected);
    expect(fmtField(src, new Style({ alignment: AlignMode.PRESERVE }))).toBe(expected);
  });
});

suite(title('stmts: column stops'), () => {
  const stops = (src: string): readonly number[] => {
    const tree = parse(api, src);
    const ctx = new BuildContext({ style: DEFAULT_STYLE, trivia: new TriviaMap(tree.tokens) });
    const node = [...tree.root!.walk()].find((n) => n.isRule && RULES.includes(n.ruleName));
    expect(node, 'no field declaration in the sample').toBeDefined();
    return columnStops(ctx, node!);
  };

  it('a field with a default has two', () => expect(stops('struct s {\n    int n = 8;\n}\n')).toHaveLength(2));
  it('a field without one has one', () => expect(stops('struct s {\n    int n;\n}\n')).toHaveLength(1));
  it('a rule with no declarator has none', () => expect(stops('component c {\n    bind chan_p *;\n}\n')).toEqual([]));
});

describe('stmts: no token is ever lost', () => {
  for (let i = 0; i < 8; i++) it.skip(`the tokens survive [${i}] (${DECLS})`, () => {});
  for (let i = 0; i < 3; i++) it.skip(`output is stable [${i}] (${DECLS})`, () => {});
});
