// Ported from tests/test_constraints.py. Every output test formats a whole file
// through the shipped `formatSource`; the corpus count calls `emitSpan` against
// `ITEM_VOCABULARY` directly, as pssfmt does.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, it, expect } from 'vitest';

import { parse, type CstApi, type CstNode } from '../../../../src/core/format/Cst.js';
import { DEFAULT_STYLE, Site, Spacing, Style } from '../../../../src/core/format/Style.js';
import { TriviaMap } from '../../../../src/core/format/Trivia.js';
import { verify } from '../../../../src/core/format/Verify.js';
import { EXTRA_SITES, ITEM_VOCABULARY } from '../../../../src/core/format/rules/constraints.js';
import { codeSpan } from '../../../../src/core/format/rules/emit.js';
import { sitesFor } from '../../../../src/core/format/rules/exprs.js';
import { BuildContext, formatSource } from '../../../../src/core/format/rules/index.js';
import { emitSpan } from '../../../../src/core/format/rules/tokens.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-24` -- constraints (`P3-5`). What is tested is what the corpus contains:
 * two shapes of declaration, four kinds of one-line item, and a set bracket
 * that is the only bracket in PSS with a space in front of it.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const CORPUS = join(dirname(fileURLToPath(import.meta.url)), '../../../fixtures/corpus');

/** Every `.pss` file under the vendored corpus, as text. */
function corpusFiles(dir: string = CORPUS): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return corpusFiles(path);
    return path.endsWith('.pss') ? [readFileSync(path, 'utf8')] : [];
  });
}

const fmt = (src: string, style?: Style): string => formatSource(api, src, style ? { style } : {});

const inAction = (...body: string[]): string =>
  `component c {\n    action a {\n${body.map((b) => `        ${b}\n`).join('')}    }\n}\n`;

const inConstraint = (...body: string[]): string =>
  `component c {\n    action a {\n        constraint c1 {\n${body.map((b) => `            ${b}\n`).join('')}        }\n    }\n}\n`;

suite(title('constraints: the two shapes of a declaration'), () => {
  // 20 of 20 anonymous constraints are on one line; 31 of 32 named ones are opened out.
  it('an anonymous constraint is a statement', () => {
    expect(fmt(inAction('constraint  len > 0 && len <= MAX ;'))).toBe(inAction('constraint len > 0 && len <= MAX;'));
  });

  it('a named constraint is a block', () => {
    expect(fmt(inAction('constraint  c1 { blk . pattern != X ; }'))).toBe(inConstraint('blk.pattern != X;'));
  });

  // 21 of the 31 opened-out bodies hold exactly one item.
  it('a one-item body is still opened out', () => {
    expect(fmt(inAction('constraint c1 { a > 0; }'))).toBe(inConstraint('a > 0;'));
  });

  it('dynamic is part of the header', () => {
    expect(fmt(inAction('dynamic  constraint  d1 { z > 0; }'))).toBe(
      'component c {\n    action a {\n        dynamic constraint d1 {\n            z > 0;\n        }\n    }\n}\n',
    );
  });

  it('an empty body is not opened', () => {
    expect(fmt(inAction('constraint c1 {}'))).toBe(inAction('constraint c1 {}'));
  });
});

suite(title('constraints: normalisation'), () => {
  it.each([
    ['path', 'blk . pattern != X ;', 'blk.pattern != X;'],
    ['implication', 'a>0 -> b>0 ;', 'a > 0 -> b > 0;'],
    ['tight-implication', 'a > 0->b > 0;', 'a > 0 -> b > 0;'],
    ['soft', 'soft  x==1 ;', 'soft x == 1;'],
    ['default', 'default  y==2 ;', 'default y == 2;'],
    ['default-disable', 'default  disable  z ;', 'default disable z;'],
    ['in-range', 'len in [ 1 .. 4096 ] ;', 'len in [1..4096];'],
    ['in-list', 'len in[1,2,4];', 'len in [1, 2, 4];'],
  ])('an item is written out [%s]', (_id, src, expected) => {
    expect(fmt(inConstraint(src))).toBe(inConstraint(expected));
  });
});

suite(title('constraints: the gaps come from the style'), () => {
  // 6 out of 6 across 5 files -- measured, not defaulted to the binary-operator rule.
  it('the implication gap follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.IMPLICATION]: new Spacing(0, 0) } });
    expect(fmt(inConstraint('a > 0 -> b > 0;'), style)).toBe(inConstraint('a > 0->b > 0;'));
  });

  it('the set bracket gap follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.SET_BRACKET_OPEN]: new Spacing(0, 0) } });
    expect(fmt(inConstraint('len in [1..4096];'), style)).toBe(inConstraint('len in[1..4096];'));
  });

  it('a zero everywhere style still emits valid tokens', () => {
    const style = new Style({
      spacingOverrides: Object.fromEntries(Object.values(Site).map((site) => [site, new Spacing(0, 0)])),
    });
    const src = inConstraint('a > 0 -> b > 0;', 'soft x == 1;', 'len in [1..4096];');
    expect(verify(api, src, fmt(src, style))).toEqual([]);
  });
});

suite(title('constraints: the set bracket is not the index bracket'), () => {
  // `bit[3] in [2..4]` -- both brackets inside a single `integer_type`; only
  // their position relative to `in` tells them apart. One space before `n`:
  // that gap is a column stop, and two would test `infer` instead.
  it('a width and a domain in one declaration', () => {
    expect(fmt(inAction('rand  bit[3]  in [ 2 .. 4 ] n ;'))).toBe(inAction('rand bit[3] in [2..4] n;'));
  });

  it('a field domain is spaced', () => {
    expect(fmt(inAction('rand int in[1..4] n;'))).toBe(inAction('rand int in [1..4] n;'));
  });

  it('an index is still tight', () => {
    expect(fmt(inConstraint('chans[i] < 8;'))).toBe(inConstraint('chans[i] < 8;'));
  });

  it('a string domain is spaced too', () => {
    expect(fmt(inAction('rand string in["a","b"] t;'))).toBe(inAction('rand string in ["a", "b"] t;'));
  });

  // A field declaration, so `stmts` supplies this seam, not the constraint rules.
  it('the closing bracket still separates from a name', () => {
    const out = fmt(inAction('rand int in [1..4] n;'));
    expect(out).toContain('[1..4] n;');
    expect(out).not.toContain(']n');
  });
});

suite(title('constraints: it declines rather than guesses'), () => {
  // Braces cannot be inserted, and the bare item needs a decision nobody made.
  it('an unbraced if constraint is left alone', () => {
    const src = inConstraint('if (len > 1024)  addr % 64 == 0;');
    expect(fmt(src)).toBe(src);
  });

  it('a unique constraint is left alone', () => {
    const src = inConstraint('unique {chans};');
    expect(fmt(src)).toBe(src);
  });

  // `TOK_LCBRACE` is simply absent from the item vocabulary.
  it('a braced implication is left alone', () => {
    const src = inConstraint('(a > 0) -> { b > 0; c > 0; }');
    expect(fmt(src)).toBe(src);
  });

  it('an exponent still declines inside a constraint', () => {
    const src = inConstraint('a == b**2;');
    expect(fmt(src)).toBe(src);
  });

  it('a comment inside an item is left alone', () => {
    const src = inConstraint('a > /* why */ 0;');
    expect(fmt(src)).toBe(src);
  });
});

suite(title('constraints: no token is ever lost'), () => {
  it.each([
    [inAction('constraint len in [1..4096];')],
    [inAction('constraint c1 { a > 0; }')],
    [inAction('dynamic constraint d1 { z > 0; }')],
    [inConstraint('a > 0 -> b > 0;', 'soft x == 1;', 'default y == 2;')],
    [inConstraint('if (a) { b; } else { c; }')],
    [inConstraint('unique {chans};')],
    [inAction('rand bit[3] in [2..4] n;')],
  ])('the tokens survive [%#]', (src) => {
    expect(verify(api, src, fmt(src))).toEqual([]);
  });

  it.each([
    [inAction('constraint c1 { a > 0; }')],
    [inConstraint('len in [1..4096];')],
    [inConstraint('if (a) { b; } else { c; }')],
  ])('output is stable [%#]', (src) => {
    const once = fmt(src);
    expect(fmt(once)).toBe(once);
  });

  it('a trailing comment stays on its item', () => {
    const src = inConstraint('st.cfg.dma_en;    // must be raising DMA');
    expect(fmt(src)).toBe(src);
  });
});

suite(title('constraints: the corpus constraints format'), () => {
  // Coverage on the one-line *item* path only (`ITEM_VOCABULARY`, not dispatch),
  // so `if`/`foreach`/`unique` count as declines here even though their own
  // rules format them. The nine declines are new vocabulary (struct literals, a
  // braced `in` set, `super`) plus the braced implication, `dist`, and the
  // `if`/`foreach`/`unique` above. Asserted on the count so a *new* kind of
  // decline shows up as a failure.
  it('the item path declines only what it should', () => {
    const items = new Set([
      'expression_constraint_item',
      'foreach_constraint_item',
      'forall_constraint_item',
      'if_constraint_item',
      'implication_constraint_item',
      'unique_constraint_item',
      'soft_constraint_item',
      'default_constraint',
      'default_disable_constraint',
      'dist_directive',
    ]);
    let formatted = 0;
    let declined = 0;
    for (const text of corpusFiles()) {
      const tree = parse(api, text);
      if (tree.root === null) continue;
      const ctx = new BuildContext({ style: DEFAULT_STYLE, trivia: new TriviaMap(tree.tokens) });
      const stack: CstNode[] = [tree.root];
      while (stack.length > 0) {
        const node = stack.pop() as CstNode;
        if (!node.isRule) continue;
        if (items.has(node.ruleName)) {
          const span = codeSpan(ctx.trivia, node);
          // `!== null`, not truthiness: an empty site map is a complete answer.
          const sites = span !== null ? sitesFor(ctx, node, EXTRA_SITES) : null;
          const built =
            sites !== null && span !== null
              ? emitSpan(ctx, span[0], span[1], ITEM_VOCABULARY, { sitesAt: sites })
              : null;
          if (built === null) declined++;
          else formatted++;
        }
        stack.push(...[...node.children].reverse());
      }
    }
    expect(formatted + declined).toBe(133);
    expect(declined).toBe(9);
  });
});

suite(title('constraints: control items'), () => {
  // `S-1` and `S-5`: `} else {` and the iterator colon are language-wide answers.
  it('an if constraint cuddles its else', () => {
    expect(fmt(inConstraint('if(len>1024){\naddr%64==0;}else{x<2;}'))).toBe(
      inConstraint('if (len > 1024) {', '    addr % 64 == 0;', '} else {', '    x < 2;', '}'),
    );
  });

  it('a chain does not staircase', () => {
    const out = fmt(inConstraint('if(a){\nx<1;}else if(b){x<2;}else{x<3;}'));
    expect(out).toContain('            } else if (b) {');
    expect(out).not.toContain('                } else if (b) {');
  });

  it('a foreach constraint spaces its iterator', () => {
    expect(fmt(inConstraint('foreach(i:chans){\nchans[i]<8;}'))).toBe(
      inConstraint('foreach (i : chans) {', '    chans[i] < 8;', '}'),
    );
  });

  // The corpus's only `foreach` is this spelling; the colon is optional.
  it('the colon-less foreach still works', () => {
    expect(fmt(inConstraint('foreach(chans[i]){\nchans[i]<8;}'))).toBe(
      inConstraint('foreach (chans[i]) {', '    chans[i] < 8;', '}'),
    );
  });

  // The brace is scoped to the control vocabulary, not added to the item one.
  it('a braced implication still declines', () => {
    const src = inConstraint('(x > 0) -> { y > 0; }');
    expect(fmt(src)).toBe(src);
  });

  it('it is idempotent', () => {
    const once = fmt(inConstraint('if(a){x<1;}else{foreach(i:c){c[i]<2;}}'));
    expect(fmt(once)).toBe(once);
  });
});

suite(title('constraints: the list brace'), () => {
  // `S-12`: argued from every list-like construct PSS measures, all tight inside.
  it.each([
    ['canonical', 'unique {chans, addrs};'],
    ['spaced', 'unique { chans, addrs };'],
    ['tight', 'unique{chans,addrs};'],
  ])('every spelling lands on the canonical one [%s]', (_id, src) => {
    expect(fmt(inConstraint(src))).toBe(inConstraint('unique {chans, addrs};'));
  });

  it('the unbraced spelling still works', () => {
    expect(fmt(inConstraint('unique  chans ;'))).toBe(inConstraint('unique chans;'));
  });

  // `Site.BRACE_OPEN`'s after is 1 and the list brace's is 0: one file, both braces.
  it('a body brace in the same file keeps the body rule', () => {
    const src =
      'package p {\n' +
      '    enum e { A, B }\n' +
      '    struct s {\n' +
      '        constraint k {\n' +
      '            unique {x, y};\n' +
      '        }\n' +
      '    }\n' +
      '}\n';
    const out = fmt(src);
    expect(out).toContain('enum e { A, B }');
    expect(out).toContain('unique {x, y};');
  });

  it('the gaps come from the style', () => {
    const style = new Style({
      spacingOverrides: {
        [Site.LIST_BRACE_OPEN]: new Spacing(1, 1),
        [Site.LIST_BRACE_CLOSE]: new Spacing(1, 0),
      },
    });
    expect(fmt(inConstraint('unique {chans};'), style)).toContain('unique { chans };');
  });

  it('it is idempotent', () => {
    const once = fmt(inConstraint('unique{a,b};'));
    expect(fmt(once)).toBe(once);
  });
});

suite(title('constraints: in at relational precedence'), () => {
  // `in` is an alternative of `expression`; the set bracket and wrap still find it.
  it('two tests joined by and', () => {
    expect(fmt(inConstraint('x in[1..4]&&y in[2,3];'))).toBe(inConstraint('x in [1..4] && y in [2, 3];'));
  });

  it('the collection form', () => {
    expect(fmt(inConstraint('x  in  coll;'))).toBe(inConstraint('x in coll;'));
  });
});
