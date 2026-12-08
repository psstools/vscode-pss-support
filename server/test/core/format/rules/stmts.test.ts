// Ported from tests/test_stmts.py. Every test formats a whole file through the shipped
// `formatSource`; the column-stop tests call `columnStops` directly, as pssfmt does.
import { describe, it, expect } from 'vitest';

import { parse, type CstApi } from '../../../../src/core/format/Cst.js';
import { AlignMode } from '../../../../src/core/format/layout/index.js';
import { DEFAULT_STYLE, Site, Spacing, Style } from '../../../../src/core/format/Style.js';
import { TriviaMap } from '../../../../src/core/format/Trivia.js';
import { verify } from '../../../../src/core/format/Verify.js';
import { BuildContext, formatSource } from '../../../../src/core/format/rules/index.js';
import { FIELD_RULES, columnStops } from '../../../../src/core/format/rules/stmts.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/** `T-22` -- field declarations and column alignment (ported from pssfmt `tests/test_stmts.py`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const RULES = [...FIELD_RULES, 'object_bind_stmt'];

const fmt = (src: string, style?: Style): string => formatSource(api, src, style ? { style } : {});

const inStruct = (...body: string[]): string => `struct s {\n${body.map((b) => `    ${b}\n`).join('')}}\n`;

const zeroEverywhere = (): Style =>
  new Style({ spacingOverrides: Object.fromEntries(Object.values(Site).map((site) => [site, new Spacing(0, 0)])) });

suite(title('stmts: normalisation'), () => {
  it.each([
    ['modifiers', 'rand  bit en ;', 'rand bit en;'],
    ['width', 'bit [ 64 ] addr ;', 'bit[64] addr;'],
    ['scoped-type', 'mem_c :: fill_a f ;', 'mem_c::fill_a f;'],
    ['const', 'static  const  int N=8 ;', 'static const int N = 8;'],
    ['two-declarators', 'int a , b ;', 'int a, b;'],
    ['array-dim', 'bit chan [ 4 ] ;', 'bit chan[4];'],
  ])('a field is written out [%s]', (_id, src, expected) => {
    expect(fmt(inStruct(src))).toBe(inStruct(expected));
  });

  // `infer` does not touch a stop it has no run to judge: one line is no evidence.
  it('a lone line keeps the padding at its column stops', () => {
    expect(fmt(inStruct('rand  bit  en ;'))).toBe(inStruct('rand bit  en;'));
  });

  it('a width bracket is tight but the name is not', () => {
    const out = fmt(inStruct('bit[64] addr;'));
    expect(out).toContain('bit[64] addr;');
    expect(out).not.toContain('bit[64]addr');
  });

  it('a bind wildcard keeps its space', () => {
    const src = 'component c {\n    bind chan_p *;\n}\n';
    expect(fmt(src)).toBe(src);
  });
});

suite(title('stmts: the gaps come from the style'), () => {
  it('the assignment gap follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.ASSIGN]: new Spacing(0, 0) } });
    expect(fmt(inStruct('int n = 8;'), style)).toBe(inStruct('int n=8;'));
  });

  it('the comma gap follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.COMMA]: new Spacing(0, 0) } });
    expect(fmt(inStruct('int a, b;'), style)).toBe(inStruct('int a,b;'));
  });

  it('a zero everywhere style still emits valid tokens', () => {
    const src = inStruct('rand bit[64] addr;', 'static const int N = 8;');
    expect(verify(api, src, fmt(src, zeroEverywhere()))).toEqual([]);
  });
});

suite(title('stmts: it declines rather than guesses'), () => {
  it.each([
    ['inline-constraint', 'rand int in [1..4] n;'],
    ['aggregate', 'array<bit[8], 3> sizes = {1, 2, 3};'],
    ['bit-slice', 'bit[31:0] e;'],
    ['template-args', 'rand transparent_addr_claim_s<> mem;'],
  ])('it is reproduced [%s]', (_id, src) => {
    expect(fmt(inStruct(src))).toBe(inStruct(src));
  });

  it('an expression default is no longer one of these', () => {
    expect(fmt(inStruct('static const int N = A+B*C;'))).toBe(inStruct('static const int N = A + B * C;'));
  });

  it('a target template default is never touched', () => {
    expect(fmt('struct s {\n    string t = """\nliteral\n""";\n}\n')).toContain('\nliteral\n');
  });

  // `pool [4]` is unanimous in the corpus; INDEX_BRACKET_OPEN would overrule it.
  it('a pool declaration is not ours', () => {
    const src = 'component c {\n    pool [4] dma_chan_s chan_p;\n}\n';
    expect(fmt(src)).toBe(src);
  });

  it('an interior comment is left alone', () => {
    const src = inStruct('static const int nbits = /* why */ 1;');
    expect(fmt(src)).toBe(src);
  });
});

const ALIGNED = inStruct('bit[8]  addr;', 'bit[32] data;', 'bit     valid;');
const RAGGED = inStruct('bit[8] addr;', 'bit[32]   data;', 'bit valid;');

suite(title('stmts: hand-built tables survive'), () => {
  it('an aligned block is reproduced byte for byte', () => {
    expect(fmt(ALIGNED)).toBe(ALIGNED);
  });

  // Two stops are needed; marking only the first would flatten the `=` column.
  it('an aligned constant table keeps its equals column', () => {
    const src = inStruct('static const bit[64] A_LONG_NAME = 0x00;', 'static const bit[64] B           = 0x08;');
    expect(fmt(src)).toBe(src);
  });

  it('an aligned trailing comment run survives', () => {
    const src = inStruct('bit[8]  addr;    // where', 'bit[32] data;    // what', 'bit     valid;   // when');
    expect(fmt(src)).toBe(src);
  });

  // A gap that spans lines is not a gap on any line: no `bit[64]         addr;`.
  it.each([
    ['before-name', 'struct s {\n    bit[64]\n        addr;\n}\n', 'struct s {\n    bit[64] addr;\n}\n'],
    ['before-equals', 'struct s {\n    static const int N\n        = 8;\n}\n', 'struct s {\n    static const int N = 8;\n}\n'],
    ['both', 'struct s {\n    int\n      n\n      = 8;\n}\n', 'struct s {\n    int n = 8;\n}\n'],
  ])('a wrapped declaration does not become a column [%s]', (_id, src, expected) => {
    expect(fmt(src)).toBe(expected);
  });

  it('a ragged block is flattened', () => {
    expect(fmt(RAGGED)).toBe(inStruct('bit[8] addr;', 'bit[32] data;', 'bit valid;'));
  });

  it('a lone trailing comment is left as written', () => {
    const src = inStruct('bit[8] addr;    // where');
    expect(fmt(src)).toBe(src);
  });

  it('a blank line separates two tables', () => {
    const src = 'struct s {\n    bit[8]  addr;\n    bit[32] data;\n\n    bit a;\n    bit b;\n}\n';
    expect(fmt(src)).toBe(src);
  });

  it('the mode is a style value', () => {
    expect(fmt(ALIGNED, new Style({ alignment: AlignMode.FLUSH_LEFT }))).toBe(
      inStruct('bit[8] addr;', 'bit[32] data;', 'bit valid;'),
    );
  });

  it('preserve leaves even a ragged block alone', () => {
    expect(fmt(RAGGED, new Style({ alignment: AlignMode.PRESERVE }))).toBe(RAGGED);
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

suite(title('stmts: no token is ever lost'), () => {
  it.each([
    inStruct('rand bit[64] addr;'),
    inStruct('static const int N = 8;'),
    ALIGNED,
    RAGGED,
    inStruct('int a, b;', 'int c;'),
    'component c {\n    bind chan_p *;\n}\n',
    inStruct('static const int N = A + B;'),
    inStruct('bit chan[4];'),
  ])('the tokens survive: %j', (src) => {
    expect(verify(api, src, fmt(src))).toEqual([]);
  });

  it.each([ALIGNED, RAGGED, inStruct('bit[8] a;    // c')])('output is stable: %j', (src) => {
    const once = fmt(src);
    expect(fmt(once)).toBe(once);
  });
});
