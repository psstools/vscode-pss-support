/**
 * Tier 1 -- field declarations (`P3-3`).
 *
 * Ported from pssfmt `rules/stmts.py`. The most common statement in PSS:
 *
 *     rand bit en;
 *     static const bit[64] DMA_CH_BASE = 0x40;
 *     bind chan_p *;
 *
 * Written out token by token through `emitSpan`, so the gaps come from the
 * style. Initializers merge `EXPRESSION_VOCABULARY` and take the ambiguous
 * tokens' sites from the tree (`P3-4`); what `exprs` declines, a field holding
 * it declines with it.
 *
 * ## Two-token facts the style cannot express
 *
 * `max(left.after, right.before)` cannot say "a space here but not there" for
 * one token. Two grammatical seams need exactly that, and live here:
 *
 * - `]` before a name -- `bit[64] x` (an `after` on `]` would space `a[i];`).
 * - a name before `*` -- `bind chan_p *` (the wildcard has no site).
 *
 * Both are sound only because the vocabularies are closed.
 */

import type { Token } from '../Cst.js';
import type { CstNode } from '../Cst.js';
import { text, type Layout } from '../layout/index.js';
import { Site } from '../Style.js';
import { codeSpan, reindentedLayout, spanText, spanTokens } from './emit.js';
import {
  ATOMS,
  EXPRESSION_COLON,
  EXPRESSION_LIST_BRACE,
  EXPRESSION_VOCABULARY,
  WORD_LIKE,
  sitesFor,
  wrapFor,
} from './exprs.js';
import { WORD, emitSpan, type Separate, type TokenContext, type Vocabulary } from './tokens.js';
import type { Builder, RuleRegistry } from './index.js';

/** Field modifiers and the built-in scalar types: word-class. */
const MODIFIERS_AND_TYPES = [
  'TOK_RAND',
  'TOK_STATIC',
  'TOK_CONST',
  'TOK_INPUT',
  'TOK_OUTPUT',
  'TOK_LOCK',
  'TOK_SHARE',
  'TOK_POOL',
  'TOK_ACTION',
  'TOK_BIT',
  'TOK_INT',
  'TOK_BOOL',
  'TOK_STRING',
  'TOK_FLOAT32',
  'TOK_FLOAT64',
  'TOK_CHANDLE',
  'TOK_VOID',
];

/** The punctuation a declaration owns, as opposed to what its initializer does. */
const DECLARATION_PUNCTUATION: Readonly<Record<string, Site>> = {
  TOK_DOUBLE_COLON: Site.SCOPE_RESOLUTION,
  TOK_LSBRACE: Site.INDEX_BRACKET_OPEN,
  TOK_RSBRACE: Site.INDEX_BRACKET_CLOSE,
  TOK_COMMA: Site.COMMA,
  TOK_SINGLE_EQ: Site.ASSIGN,
  TOK_SEMICOLON: Site.SEMICOLON,
};

const words = (names: readonly string[]): Record<string, typeof WORD> =>
  Object.fromEntries(names.map((name) => [name, WORD]));

/**
 * `rand bit[64] x = DMA_BASE + n * STRIDE;` -- the declaration's own tokens
 * and everything an expression may contain. Safe because every ambiguous
 * token is tree-decided and `sitesFor` refuses one the tree did not classify.
 * `S-10` adds the slice/ternary colon and `S-12` the list brace: in a field
 * declaration neither character can mean anything else.
 */
export const FIELD_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  ...words(MODIFIERS_AND_TYPES),
  ...DECLARATION_PUNCTUATION,
  ...EXPRESSION_COLON,
  ...EXPRESSION_LIST_BRACE,
});

/**
 * `bind chan_p *;` -- `*` is a wildcard here, so word-class, and the
 * vocabulary is built from the atoms rather than the field one (which would
 * put `*` in two roles at once).
 */
export const BIND_VOCABULARY: Vocabulary = Object.freeze({
  ...words([...ATOMS, ...MODIFIERS_AND_TYPES]),
  ...DECLARATION_PUNCTUATION,
  TOK_BIND: WORD,
  TOK_ASTERISK: WORD,
  TOK_DOT: Site.MEMBER_ACCESS,
});

const WORD_LIKE_HERE: ReadonlySet<string> = new Set([...WORD_LIKE, ...MODIFIERS_AND_TYPES]);

/**
 * The seam between a type and the name it declares; shared with prototypes
 * (`P3-11a`). `bit[64] x` is asked by token type (`]` then a word); for
 * `packed_s<T, 32> hdr` the `>` is also a comparison, so the resolved **site**
 * is asked instead. Without it: `packed_s<T, 32>hdr`, which still verifies.
 */
export const afterAWidthBracket: Separate = (left, right, leftSite) => {
  if (leftSite === Site.TEMPLATE_ANGLE_CLOSE) {
    return WORD_LIKE_HERE.has(right.typeName);
  }
  return left.typeName === 'TOK_RSBRACE' && WORD_LIKE_HERE.has(right.typeName);
};

/** `bind chan_p *` -- the seam between the path and the bind item. */
function aroundABindWildcard(left: Token, right: Token): boolean {
  return right.typeName === 'TOK_ASTERISK' && WORD_LIKE_HERE.has(left.typeName);
}

/**
 * The rule boundaries a hand-aligned field declaration lines up on. Each
 * production that spells a declaration needs its seam here, or any column an
 * author built in it is collapsed (`P3-6`, `P3-11b`).
 */
const SEAM_RULES: ReadonlySet<string> = new Set([
  'data_instantiation',
  'procedural_data_instantiation',
  'flow_object_type',
  'resource_object_type',
  'object_ref_field',
]);

/**
 * Where a hand-aligned field declaration puts its columns: the seam between
 * type and declarator, and the gap before `=`. Both are needed -- with equal
 * type widths the first column is already consistent, and marking only it
 * flattens the `=` column silently. Empty for `pool` and `bind`.
 */
export function columnStops(ctx: TokenContext, node: CstNode): readonly number[] {
  const code = ctx.trivia.codeIndices;
  const stops: number[] = [];
  const stack: CstNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop() as CstNode;
    if (!cur.isRule) continue;
    if (SEAM_RULES.has(cur.ruleName)) {
      const span = codeSpan(ctx.trivia, cur);
      if (span === null) {
        return [];
      }
      stops.push(span[0]);
      for (let pos = span[0] + 1; pos <= span[1]; pos++) {
        if (ctx.trivia.of(code[pos]).token?.typeName === 'TOK_SINGLE_EQ') {
          stops.push(pos);
          break;
        }
      }
      // A seam's subtree holds no further seam; a nested declaration must
      // not contribute a column to the statement containing it.
      continue;
    }
    stack.push(...[...cur.children].reverse());
  }
  return stops;
}

/** `node` written out, or reproduced unchanged if it is not ours. */
function statement(
  ctx: TokenContext,
  node: CstNode,
  vocabulary: Vocabulary,
  separate: Separate,
  treeSites: boolean,
): Layout {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return reproduce(ctx, node);
  }
  let sites: ReadonlyMap<number, Site> = new Map();
  if (treeSites) {
    // Over the whole statement, not its initializer: `bit[64]`'s brackets are
    // `integer_type`'s, so the tree knows they are TYPE_BRACKET.
    const found = sitesFor(ctx, node);
    if (found === null) {
      return reproduce(ctx, node);
    }
    sites = found;
  }
  // No `S-17` guard here, deliberately: a wrapped field declaration joins to
  // a line that fits. `procedural` needs one; same-looking, opposite evidence.
  const emitted = emitSpan(ctx, span[0], span[1], vocabulary, {
    separate,
    markAt: columnStops(ctx, node),
    sitesAt: sites,
    breakAt: breakAfterAssign(ctx, span),
    // `S-16`: an initializer holding a call may break its argument list as
    // well as after the `=`; the wrap is its own group, so it breaks only if
    // the line still does not fit once the `=` break is taken.
    wrap: wrapFor(ctx, node),
  });
  return emitted ?? reproduce(ctx, node);
}

/**
 * The one place a field declaration may split: just after its `=`, indented
 * by the continuation (the corpus's single instance). Located by token type,
 * not by column stop: `output spi_data_s data;` has two stops and no `=`.
 */
function breakAfterAssign(ctx: TokenContext, span: readonly [number, number]): number | null {
  const code = ctx.trivia.codeIndices;
  for (let pos = span[0]; pos <= span[1]; pos++) {
    if (ctx.trivia.of(code[pos]).token?.typeName === 'TOK_SINGLE_EQ') {
      return pos + 1;
    }
  }
  return null;
}

/**
 * `node` as written, **without** the trivia its parent already emitted
 * (pssfmt `decls._reproduce`). Not `BuildContext.verbatim`: inside a body the
 * enclosing rule has already written the leading trivia as an indent and a
 * blank-line count, and writing it again doubles it.
 *
 * TODO(6d3c): pssfmt keeps this in `decls`, which owns the body layout; move
 * it there when `decls` is ported and import it here.
 */
export function reproduce(ctx: TokenContext, node: CstNode): Layout {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return text('');
  }
  const [first, last] = span;
  const ends = { leading: false, trailing: false };
  const body = spanText(ctx.trivia, first, last, ends);
  const tokens = spanTokens(ctx.trivia, first, last, ends);
  const origin = (ctx.trivia.of(ctx.trivia.codeIndices[first]).token as Token).col;
  return reindentedLayout(tokens, body, origin);
}

/**
 * The rules sharing the field vocabulary. `component_pool_declaration` is
 * deliberately absent: the corpus writes `pool [4]` unanimously, and
 * `INDEX_BRACKET_OPEN` was measured on index expressions, not pool sizes.
 * `procedural_data_declaration` is a local variable -- the same statement in
 * another production, so it shares this vocabulary rather than copying it.
 */
export const FIELD_RULES: readonly string[] = Object.freeze([
  'attr_field',
  'component_data_declaration',
  'action_field_declaration',
  'const_field_declaration',
  'procedural_data_declaration',
]);

/** Binds this module's builders. A function rather than an import side effect. */
export function register(registry: RuleRegistry): void {
  const make =
    (vocabulary: Vocabulary, separate: Separate, treeSites = true): Builder =>
    (ctx, node) =>
      statement(ctx, node, vocabulary, separate, treeSites);

  for (const ruleName of FIELD_RULES) {
    registry.register(ruleName, make(FIELD_VOCABULARY, afterAWidthBracket));
  }

  // `bind` opts out of tree sites for the reason it has its own vocabulary:
  // its `*` is a wildcard, and an operator walk would have an opinion on it.
  registry.register(
    'object_bind_stmt',
    make(
      BIND_VOCABULARY,
      (left, right, leftSite, rightSite) =>
        afterAWidthBracket(left, right, leftSite, rightSite) || aroundABindWildcard(left, right),
      false,
    ),
  );
}
