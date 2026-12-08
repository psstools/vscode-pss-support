// Ported from tests/test_exprs.py. Every output test formats a whole file
// (`struct s { int n = X; }`) through the shipped `formatSource`, as pssfmt
// does; the site and predicate tests call `exprs` directly.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, it, expect } from 'vitest';

import { parse, tokenize, type CstApi, type CstNode } from '../../../../src/core/format/Cst.js';
import { DEFAULT_STYLE, Site, Spacing, Style } from '../../../../src/core/format/Style.js';
import { TriviaMap } from '../../../../src/core/format/Trivia.js';
import { codeSpan } from '../../../../src/core/format/rules/emit.js';
import * as exprs from '../../../../src/core/format/rules/exprs.js';
import { BuildContext, formatSource } from '../../../../src/core/format/rules/index.js';
import { emitSpan, mustSeparate } from '../../../../src/core/format/rules/tokens.js';
import { verify } from '../../../../src/core/format/Verify.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/** `T-23` -- expressions (ported from pssfmt `tests/test_exprs.py`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const CORPUS = join(dirname(fileURLToPath(import.meta.url)), '../../../fixtures/corpus');

/** Every `.pss` file under the vendored corpus, as text. */
function corpusFiles(dir: string = CORPUS): Array<{ text: string }> {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return corpusFiles(path);
    return path.endsWith('.pss') ? [{ text: readFileSync(path, 'utf8') }] : [];
  });
}

const field = (expr: string): string => `struct s {\n    int n = ${expr};\n}\n`;

const fmt = (src: string, style?: Style): string => formatSource(api, src, style ? { style } : {});

/** `fmt(field(src)) == field(expected)`. */
const expectExpr = (src: string, expected: string, style?: Style): void => {
  expect(fmt(field(src), style)).toBe(field(expected));
};

/** `fmt(once) == once`, for `once = fmt(field(src))`. */
const expectStable = (src: string): void => {
  const once = fmt(field(src));
  expect(fmt(once)).toBe(once);
};

const zeroStyle = (sites: Partial<Record<Site, Spacing>>): Style => DEFAULT_STYLE.evolve({ spacingOverrides: sites });

suite(title('exprs: normalisation'), () => {
  it.each([
    ['additive', 'a+b', 'a + b'],
    ['multiplicative', 'a  *  b', 'a * b'],
    ['comparison', 'a<b', 'a < b'],
    ['equality', 'a!=b', 'a != b'],
    ['logical', 'a&&b', 'a && b'],
    ['bitwise', 'a|b', 'a | b'],
    ['shift', 'a<<2', 'a << 2'],
    ['path', 'a::b.c', 'a::b.c'],
    ['call', 'f( a ,b )', 'f(a, b)'],
    ['index', 'arr[ i ]', 'arr[i]'],
  ])('an expression is written out [%s]', (_id, src, expected) => expectExpr(src, expected));

  // `-` is unary 103 times and additive 49 times; `a--1` shows both in one line.
  it.each([
    ['negative', '-1', '-1'],
    ['loose-negative', '- 1', '-1'],
    ['not', '!flag', '!flag'],
    ['invert', '~mask', '~mask'],
    ['binary-then-unary', 'a - -1', 'a - -1'],
    ['tight-binary-then-unary', 'a--1', 'a - -1'],
  ])('a unary operator is not its binary twin [%s]', (_id, src, expected) => expectExpr(src, expected));

  it.each([
    ['group', '(a+b)*2', '(a + b) * 2'],
    ['loose-group', '( a + b )', '(a + b)'],
    ['cast', '(bit[32])x', '(bit[32])x'],
    ['cast-plain', '(bit)cfg.en', '(bit)cfg.en'],
    ['calls', 'f(a)+g(b)', 'f(a) + g(b)'],
  ])('the three parens are three constructs [%s]', (_id, src, expected) => expectExpr(src, expected));
});

suite(title('exprs: authored parens survive'), () => {
  it.each(['(a + b) * c', 'a * (b + c)', '((a))', '(a) + (b)', '(a + b) * (c + d)'])(
    'a written paren is copied: %s',
    (src) => expectExpr(src, src),
  );

  it.each(['a + b * c', 'a * b + c', 'a && b || c', 'a + b + c'])('a paren that was not written is never added: %s', (src) => {
    expectExpr(src, src);
    expect(fmt(field(src))).not.toContain('(');
  });

  it("removing a redundant paren is not this formatter's job", () => expectExpr('(a) + b', '(a) + b'));
});

suite(title('exprs: the gaps come from the style'), () => {
  it('the additive gap follows its site', () => {
    expectExpr('a + b', 'a+b', new Style({ spacingOverrides: { [Site.ADDITIVE]: new Spacing(0, 0) } }));
  });

  it('the grouping paren is not the call paren', () => {
    const style = new Style({
      spacingOverrides: { [Site.GROUP_PAREN_OPEN]: new Spacing(0, 1), [Site.GROUP_PAREN_CLOSE]: new Spacing(1, 0) },
    });
    expectExpr('(a + b) * f(c)', '( a + b ) * f(c)', style);
  });

  it('the unary gap follows its site', () => {
    expectExpr('-a + b', '- a + b', new Style({ spacingOverrides: { [Site.UNARY]: new Spacing(0, 1) } }));
  });
});

/** One text per vocabulary token type, each of which must lex as exactly that one token. */
const LEXEMES: Record<string, string> = {
  ID: 'a', ESCAPED_ID: '\\x',
  DEC_LITERAL: '1', HEX_LITERAL: '0x1', OCT_LITERAL: '07', BIN_LITERAL: '0b1',
  BASED_DEC_LITERAL: "'d1", BASED_HEX_LITERAL: "'hF", BASED_OCT_LITERAL: "'o7", BASED_BIN_LITERAL: "'b1",
  FLOAT_DEC_LITERAL: '1.5', FLOAT_SCI_LITERAL: '1e5', DOUBLE_QUOTED_STRING: '"s"',
  TOK_TRUE: 'true', TOK_FALSE: 'false', TOK_NULL: 'null',
  TOK_BIT: 'bit', TOK_INT: 'int', TOK_BOOL: 'bool', TOK_STRING: 'string',
  TOK_FLOAT32: 'float32', TOK_FLOAT64: 'float64', TOK_CHANDLE: 'chandle',
  TOK_LPAREN: '(', TOK_RPAREN: ')', TOK_LSBRACE: '[', TOK_RSBRACE: ']',
  TOK_PLUS: '+', TOK_MINUS: '-', TOK_ASTERISK: '*', TOK_DIV: '/', TOK_MOD: '%',
  TOK_LT: '<', TOK_LTE: '<=', TOK_GT: '>', TOK_GTE: '>=', TOK_DOUBLE_EQ: '==', TOK_NE: '!=',
  TOK_DOUBLE_AND: '&&', TOK_DOUBLE_OR: '||', TOK_SINGLE_AND: '&', TOK_SINGLE_OR: '|', TOK_CARET: '^',
  TOK_NOT: '!', TOK_NEG: '~', TOK_DOUBLE_LT: '<<',
  TOK_DOUBLE_COLON: '::', TOK_DOT: '.', TOK_COMMA: ',', TOK_IN: 'in', TOK_ELIPSIS: '..',
  TOK_COND: '?', TOK_EXP: '**',
}; // prettier-ignore

const lex = (src: string): Array<[string, string]> =>
  tokenize(api, src)
    .tokens.filter((t) => !t.isTrivia)
    .map((t) => [t.typeName, t.text]);

const tok = (typeName: string, text: string) => ({ typeName, text });

suite(title('exprs: tokens never merge'), () => {
  it('every vocabulary entry has a single token sample', () => {
    expect(new Set(Object.keys(exprs.EXPRESSION_VOCABULARY))).toEqual(new Set(Object.keys(LEXEMES)));
    const wrong = Object.entries(LEXEMES).filter(([name, text]) => JSON.stringify(lex(text)) !== JSON.stringify([[name, text]]));
    expect(wrong).toEqual([]);
  });

  // Every ordered pair, against the real lexer. Conservative is allowed; permissive never.
  it('no pair the lexer would join is left unseparated', () => {
    const names = Object.keys(LEXEMES).sort();
    const missed: unknown[] = [];
    for (const left of names) {
      for (const right of names) {
        const lt = LEXEMES[left];
        const rt = LEXEMES[right];
        const joins = JSON.stringify(lex(lt + rt)) !== JSON.stringify([[left, lt], [right, rt]]);
        if (joins && !mustSeparate(tok(left, lt), tok(right, rt))) missed.push([lt, rt, lex(lt + rt)]);
      }
    }
    expect(missed).toEqual([]);
  });

  it.each([
    ['and', '&', '&', '&&'],
    ['or', '|', '|', '||'],
    ['shift', '<', '<', '<<'],
    ['shift-assign', '<', '<=', '<<='],
    ['rshift-assign', '>', '>=', '>>='],
    ['implies', '-', '>', '->'],
    ['not-equal', '!', '=', '!='],
  ])('the pairs that forced the rule [%s]', (_id, left, right, joined) => {
    expect(mustSeparate(tok('', left), tok('', right))).toBe(true);
    expect(lex(joined)[0][1]).toBe(joined);
  });

  // PSS has no `>>`, `--` or `++` token.
  it.each([
    ['gt-gt', '>', '>'],
    ['minus-minus', '-', '-'],
    ['plus-plus', '+', '+'],
  ])('the pairs that look like they would and do not [%s]', (_id, left, right) => {
    expect(mustSeparate(tok('', left), tok('', right))).toBe(false);
  });

  it('a zero everywhere style cannot change the program', () => {
    const style = new Style({
      spacingOverrides: Object.fromEntries(Object.values(Site).map((site) => [site, new Spacing(0, 0)])),
    });
    for (const src of ['a & &b', 'a | |b', 'a - -1', 'a < <b', '(a + b) * -c', 'f(a, -b) + arr[i]']) {
      const source = field(src);
      expect(verify(api, source, fmt(source, style)), src).toEqual([]);
    }
  });
});

/** The first `constant_expression` in `src`, and a context over it. */
function expressionOf(src: string): { ctx: BuildContext; node: CstNode } {
  const tree = parse(api, src);
  const ctx = new BuildContext({ style: DEFAULT_STYLE, trivia: new TriviaMap(tree.tokens) });
  const node = [...tree.root!.walk()].find((n) => n.isRule && n.ruleName === 'constant_expression');
  if (node === undefined) throw new Error(`no expression in ${JSON.stringify(src)}`);
  return { ctx, node };
}

suite(title('exprs: it declines rather than guesses'), () => {
  it.each([
    ['in-set', 'a in [1..4]'],
    ['aggregate', '{1, 2, 3}'],
  ])('the constructs owned by a later item [%s]', (_id, src) => expectExpr(src, src));

  // The completeness check: an unreached TREE_DECIDED token declines the whole span.
  it('an unclassified operator declines rather than defaulting', () => {
    const { ctx, node } = expressionOf('struct s {\n    int n = a + b;\n}\n');
    expect(exprs.sitesFor(ctx, node)).not.toBeNull();
    exprs.OPERATOR_SITES.delete('add_sub_op');
    try {
      expect(exprs.sitesFor(ctx, node)).toBeNull();
    } finally {
      exprs.OPERATOR_SITES.set('add_sub_op', Site.ADDITIVE);
    }
  });
});

suite(title('exprs: the right shift'), () => {
  it.each([
    ['spaced', 'a >> b'],
    ['tight', 'a>>b'],
    ['ragged', 'a >>b'],
  ])('every spelling lands on the canonical one [%s]', (_id, src) => expectExpr(src, 'a >> b'));

  it('the two angles still touch', () => expect(fmt(field('a >> b'))).not.toContain('> >'));
  it('a left shift is a different operator', () => expectExpr('a<<b', 'a << b'));
  it('it is idempotent', () => expectStable('a>>b'));

  const nested = 'package p {\n    struct s {\n        packed_s<foo_s<int>> h;\n    }\n}\n';
  it('a nested template close is not a shift', () => expect(fmt(nested)).toContain('packed_s<foo_s<int>> h;'));

  it('the two readings move independently', () => {
    const style = zeroStyle({
      [Site.TEMPLATE_ANGLE_OPEN]: new Spacing(1, 1),
      [Site.TEMPLATE_ANGLE_CLOSE]: new Spacing(1, 1),
      [Site.COMPARISON]: new Spacing(0, 0),
    });
    expect(fmt(nested, style)).toContain('packed_s < foo_s < int > > h;');
    expectExpr('a>>b', 'a >> b', style);
    expectExpr('a > b', 'a>b', style);
  });

  it('the sites are what the style says', () => {
    expect(DEFAULT_STYLE.spacingFor(Site.SHIFT_RIGHT_OPEN)).toEqual(new Spacing(1, 0));
    expect(DEFAULT_STYLE.spacingFor(Site.SHIFT_RIGHT_CLOSE)).toEqual(new Spacing(0, 1));
    expect(DEFAULT_STYLE.gap(Site.SHIFT_RIGHT_OPEN, Site.SHIFT_RIGHT_CLOSE)).toBe(0);
  });

  it('the gaps come from the style', () => {
    const style = zeroStyle({ [Site.SHIFT_RIGHT_OPEN]: new Spacing(0, 0), [Site.SHIFT_RIGHT_CLOSE]: new Spacing(0, 0) });
    expectExpr('a >> b', 'a>>b', style);
  });
});

suite(title('exprs: the ternary'), () => {
  it.each([
    ['canonical', 'p ? 1 : 2'],
    ['tight', 'p?1:2'],
    ['ragged', 'p ?1: 2'],
    ['wide', 'p  ?  1  :  2'],
  ])('every spelling lands on the canonical one [%s]', (_id, src) => expectExpr(src, 'p ? 1 : 2'));

  it('it nests', () => expectExpr('a?b?1:2:3', 'a ? b ? 1 : 2 : 3'));
  it('it survives inside a call argument', () => expectExpr('f(p?1:2, 3)', 'f(p ? 1 : 2, 3)'));
  it('it is idempotent', () => expectStable('p?1:2'));

  it('the gaps come from the style', () => {
    const style = zeroStyle({ [Site.TERNARY_COND]: new Spacing(0, 0), [Site.COLON_TERNARY]: new Spacing(0, 0) });
    expectExpr('p ? 1 : 2', 'p?1:2', style);
  });

  // A match arm colon and an inheritance colon are other sites: moving the ternary's moves neither.
  it('the other colons are a different site', () => {
    const style = zeroStyle({ [Site.COLON_TERNARY]: new Spacing(3, 3) });
    const src = 'package p {\n    struct s : base_s {\n        int n = 1;\n    }\n}\n';
    expect(fmt(src, style)).toContain('struct s : base_s {');
  });
});

suite(title('exprs: sites come from the tree'), () => {
  it('the same token gets two sites in one expression', () => {
    const { ctx, node } = expressionOf('struct s {\n    int n = a - -1;\n}\n');
    expect([...exprs.sitesFor(ctx, node)!.values()].sort()).toEqual([Site.ADDITIVE, Site.UNARY].sort());
  });

  it('every paren is classified', () => {
    const { ctx, node } = expressionOf('struct s {\n    int n = f((bit[8])(a + b));\n}\n');
    const found = new Set(exprs.sitesFor(ctx, node)!.values());
    expect(found.has(Site.CALL_PAREN_OPEN)).toBe(true);
    expect(found.has(Site.GROUP_PAREN_OPEN)).toBe(true);
  });

  it('a declined construct returns null', () => {
    const { ctx, node } = expressionOf('struct s {\n    int n = {"a": 1};\n}\n');
    expect(exprs.sitesFor(ctx, node)).toBeNull();
  });
});

suite(title('exprs: no token is ever lost'), () => {
  it.each(['a + b * c', '(a + b) * c', '(bit[32])x.y', 'f(a, b) + arr[i]', '-1', 'a != b && c < d', 'a**2', 'a >> b'])(
    'the tokens survive: %s',
    (src) => {
      const source = field(src);
      expect(verify(api, source, fmt(source))).toEqual([]);
    },
  );

  it.each(['a + b * c', '(a + b) * c', 'a**2'])('output is stable: %s', (src) => expectStable(src));
});

suite(title('exprs: wrapping is not undone'), () => {
  // An initializer is any length: joining it would pass print_width, a wall authors wrap to.
  it('a declaration that no longer fits keeps its break', () => {
    const src =
      'package p {\n    static const bit[64] DMA_REG_SPAN =\n        DMA_CH_BASE + DMA_NUM_CH * DMA_CH_STRIDE;\n}\n';
    expect(fmt(src)).toBe(src);
  });

  it('a declaration that does fit is still joined', () => {
    expect(fmt('struct s {\n    static const int N\n        = 8;\n}\n')).toBe('struct s {\n    static const int N = 8;\n}\n');
  });

  it('the break respects a zero assignment gap', () => {
    expect(fmt(field('8'), new Style({ spacingOverrides: { [Site.ASSIGN]: new Spacing(0, 0) } }))).toBe(
      'struct s {\n    int n=8;\n}\n',
    );
  });
});

suite(title('exprs: the corpus expressions format'), () => {
  // Coverage, computed rather than quoted, over the vendored corpus.
  it('more than 90% of over 1000 expressions format', () => {
    let formatted = 0;
    let declined = 0;
    for (const path of corpusFiles()) {
      const tree = parse(api, path.text);
      if (tree.root === null) continue;
      const ctx = new BuildContext({ style: DEFAULT_STYLE, trivia: new TriviaMap(tree.tokens) });
      const stack: Array<[CstNode, boolean]> = [[tree.root, false]];
      while (stack.length > 0) {
        const [node, inside] = stack.pop()!;
        if (!node.isRule) continue;
        const isExpr = node.ruleName === 'expression' || node.ruleName === 'constant_expression';
        if (isExpr && !inside) {
          const sites = exprs.sitesFor(ctx, node);
          const span = codeSpan(ctx.trivia, node);
          const built =
            sites !== null && span !== null
              ? emitSpan(ctx, span[0], span[1], exprs.EXPRESSION_VOCABULARY, { sitesAt: sites })
              : null;
          if (built === null) declined++;
          else formatted++;
        }
        for (const c of [...node.children].reverse()) stack.push([c, inside || isExpr]);
      }
    }
    const total = formatted + declined;
    expect(total).toBeGreaterThan(1000);
    expect(formatted / total).toBeGreaterThan(0.9);
  });
});

suite(title('exprs: aggregate literals'), () => {
  it.each([
    ['tight', '{1,2,3}', '{1, 2, 3}'],
    ['spaced', '{ 1, 2, 3 }', '{1, 2, 3}'],
    ['empty', '{ }', '{}'],
  ])('a value list is tight inside [%s]', (_id, src, expected) => expectExpr(src, expected));

  it('a map literal still declines', () => expectExpr('{ "a" : 1 }', '{ "a" : 1 }'));
  it('a struct literal still declines', () => expectExpr('{ .x  =  1 }', '{ .x  =  1 }'));

  it('the gaps come from the style', () => {
    const style = zeroStyle({ [Site.LIST_BRACE_OPEN]: new Spacing(1, 1), [Site.LIST_BRACE_CLOSE]: new Spacing(1, 0) });
    expectExpr('{1, 2}', '{ 1, 2 }', style);
  });

  // One file, both braces, opposite answers: the two sites are separate, not equal by coincidence.
  it('a body brace is not affected', () => {
    const style = zeroStyle({ [Site.LIST_BRACE_OPEN]: new Spacing(1, 1), [Site.LIST_BRACE_CLOSE]: new Spacing(1, 0) });
    const src = 'package p {\n    enum e { A, B }\n    struct s {\n        int n[2] = {1, 2};\n    }\n}\n';
    const out = fmt(src, style);
    expect(out).toContain('enum e { A, B }');
    expect(out).toContain('int n[2] = { 1, 2 };');
  });

  it('it is idempotent', () => expectStable('{1,2,3}'));
});

suite(title('exprs: the exponent'), () => {
  it.each([
    ['tight', 'a**2', 'a**2'],
    ['spaced', 'a ** 2', 'a**2'],
    ['wide', 'a  **  2', 'a**2'],
    ['dotted', 'p.q.r**2', 'p.q.r**2'],
    ['scoped', 'pkg::C**2', 'pkg::C**2'],
    ['hex', '2**0xff', '2**0xff'],
    ['float', 'x**2.5', 'x**2.5'],
  ])('simple operands are tight [%s]', (_id, src, expected) => expectExpr(src, expected));

  it.each([
    ['call-rhs', 'base**f(n)', 'base ** f(n)'],
    ['call-already-spaced', 'base ** f(n)', 'base ** f(n)'],
    ['paren', 'x**(a + b)', 'x ** (a + b)'],
    ['index', 'a[i]**2', 'a[i] ** 2'],
    ['unary', '-a**2', '-a ** 2'],
    ['both-calls', 'f(x)**g(y)', 'f(x) ** g(y)'],
  ])('a complex operand spaces it [%s]', (_id, src, expected) => expectExpr(src, expected));

  it('a chain is asymmetric and that is the rule', () => expectExpr('a**b**c', 'a**b ** c'));

  it.each([
    ['a', true], ['2', true], ['0xff', true], ['2.5', true], ['p.q.r', true], ['pkg::C', true], ['\\esc', true],
    ['f(x)', false], ['a[i]', false], ['(b + 1)', false], ['-a', false],
  ] as const)('the predicate directly [%s]', (operand, simple) => {
    const { node } = expressionOf(`struct s {\n    int n = ${operand} ** 2;\n}\n`);
    const owner = [...node.walk()].find((cur) => cur.isRule && cur.children.some((c) => c.isRule && c.ruleName === 'exp_op'));
    expect(owner).toBeDefined();
    const lhs = owner!.children.filter((c) => c.isRule && c.ruleName === 'expression')[0];
    expect(exprs.isSimple(lhs)).toBe(simple);
  }); // prettier-ignore

  // The allowlist's direction: an unknown rule makes the operand complex.
  it('an unknown rule is not simple', () => {
    exprs.SIMPLE_OPERAND_RULES.delete('identifier');
    try {
      expectExpr('a**2', 'a ** 2');
    } finally {
      exprs.SIMPLE_OPERAND_RULES.add('identifier');
    }
  });

  it('the gaps come from the style', () => {
    const style = zeroStyle({ [Site.EXPONENT]: new Spacing(1, 1), [Site.EXPONENT_WIDE]: new Spacing(0, 0) });
    expectExpr('a**2', 'a ** 2', style);
    expectExpr('a ** f(n)', 'a**f(n)', style);
  });

  it.each(['a**2', 'base ** f(n)', 'a**b**c', '-a**2', 'x**(a + b)'])('it is idempotent: %s', (src) => expectStable(src));
});
