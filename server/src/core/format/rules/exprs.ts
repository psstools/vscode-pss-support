/**
 * Tier 1 -- expressions (`P3-4`).
 *
 * Ported from pssfmt `rules/exprs.py`. 1383 expressions in the corpus and not
 * one spans a line, so an expression is a run of tokens with computed gaps:
 * no `Group`, no `Fill`, no fit decision here.
 *
 * ## Why a vocabulary is not enough
 *
 * A token type no longer answers the spacing question by itself. `-` (and
 * `+`, `&`, `|`, `^`) is unary or binary; `(` is a call, a grouping or a cast;
 * `[` is an index, a declarator dimension, a type width or a set (and
 * `bit[3] in [2..4]` writes two of them in one node); `<` is a comparison
 * (spaced) or a template angle (tight). The grammar names every one, so the
 * site comes from the **tree** through `emitSpan`'s `sitesAt`, and the
 * vocabulary is only the gate. Everything ambiguous is in `TREE_DECIDED`, and
 * an unassigned one is a refusal (`sitesFor`'s completeness check).
 *
 * ## What this module declines
 *
 * - `**` is formatted by operand shape (`S-8`, see `isSimple`).
 * - `{ "a": 1 }` and `{ .x = 1 }` -- map and struct literals, undecided.
 *
 * `>>` (`S-9`, two tokens, two sites) and `? :` (`S-10`) used to be declined
 * and are not.
 *
 * ## Authored parens are never re-derived
 *
 * A CST has `paren_expr`, so parens are copied rather than inferred from a
 * precedence table that could be wrong.
 */

import type { CstNode } from '../Cst.js';
import { Construct, Site } from '../Style.js';
import { codeSpan } from './emit.js';
import { WORD, Wrap, type TokenContext, type Vocabulary } from './tokens.js';

/** Literals and names -- the leaves of an expression. Shared with `stmts`. */
export const ATOMS: readonly string[] = Object.freeze([
  'ID',
  'ESCAPED_ID',
  'DEC_LITERAL',
  'HEX_LITERAL',
  'OCT_LITERAL',
  'BIN_LITERAL',
  'BASED_DEC_LITERAL',
  'BASED_HEX_LITERAL',
  'BASED_OCT_LITERAL',
  'BASED_BIN_LITERAL',
  'FLOAT_DEC_LITERAL',
  'FLOAT_SCI_LITERAL',
  'DOUBLE_QUOTED_STRING',
  'TOK_TRUE',
  'TOK_FALSE',
  'TOK_NULL',
]);

/** The scalar type keywords, which reach an expression through a cast. */
const CAST_TYPES = ['TOK_BIT', 'TOK_INT', 'TOK_BOOL', 'TOK_STRING', 'TOK_FLOAT32', 'TOK_FLOAT64', 'TOK_CHANDLE'];

/**
 * Punctuation whose site *is* a property of the token type. `TOK_COLON` is
 * deliberately absent (`S-10`): this vocabulary also builds
 * `activities`' block header, where `repeat (ri : 4)`'s colon is an iterator.
 * `EXPRESSION_COLON` is the opt-in version.
 */
const PUNCTUATION: Readonly<Record<string, Site>> = {
  TOK_DOUBLE_COLON: Site.SCOPE_RESOLUTION,
  TOK_DOT: Site.MEMBER_ACCESS,
  TOK_COMMA: Site.COMMA,
  TOK_ELIPSIS: Site.RANGE,
};

/** `in`, the set-membership keyword. Word-class; its bracket is the decision. */
const KEYWORDS = ['TOK_IN'];

/**
 * Token types whose site must come from the tree: the genuinely ambiguous,
 * plus the unambiguous-today ones the grammar names anyway, so the rule is one
 * rule. `?` is here so an unreached one declines; `:` is **not** -- other
 * vocabularies own a colon by closure, and a ternary's is always assigned by
 * the walk.
 */
export const TREE_DECIDED: ReadonlySet<string> = new Set([
  'TOK_LPAREN',
  'TOK_RPAREN',
  'TOK_LSBRACE',
  'TOK_RSBRACE',
  'TOK_PLUS',
  'TOK_MINUS',
  'TOK_ASTERISK',
  'TOK_DIV',
  'TOK_MOD',
  'TOK_LT',
  'TOK_LTE',
  'TOK_GT',
  'TOK_GTE',
  'TOK_DOUBLE_EQ',
  'TOK_NE',
  'TOK_DOUBLE_AND',
  'TOK_DOUBLE_OR',
  'TOK_SINGLE_AND',
  'TOK_SINGLE_OR',
  'TOK_CARET',
  'TOK_NOT',
  'TOK_NEG',
  'TOK_DOUBLE_LT',
  'TOK_EXP',
  'TOK_COND',
]);

/**
 * Everything an expression may contain. Tree-decided types map to `WORD`:
 * their real site arrives through `sitesAt`.
 */
export const EXPRESSION_VOCABULARY: Vocabulary = Object.freeze({
  ...Object.fromEntries([...ATOMS, ...CAST_TYPES, ...KEYWORDS, ...TREE_DECIDED].map((name) => [name, WORD] as const)),
  ...PUNCTUATION,
});

/**
 * The `:` entry a caller adds when its span can only hold a bit slice or a
 * ternary (`S-10`). The ternary's colon takes `COLON_TERNARY` from the tree;
 * this entry is the slice's. The closure claim is the caller's to make.
 */
export const EXPRESSION_COLON: Vocabulary = Object.freeze({ TOK_COLON: Site.COLON_BIT_SLICE });

/**
 * The list-brace entries a caller adds where a `{` in its span can only be a
 * list (`S-12`). Opt-in because `{` opens five other constructs. The braces
 * are also assigned from the tree; one the walk did not reach declines.
 */
export const EXPRESSION_LIST_BRACE: Vocabulary = Object.freeze({
  TOK_LCBRACE: Site.LIST_BRACE_OPEN,
  TOK_RCBRACE: Site.LIST_BRACE_CLOSE,
});

/**
 * Everything here that is a word rather than punctuation, for the
 * `]`-meets-a-name seam. Derived so a new keyword cannot be left out (which is
 * how `bit[3]in [2..4]` got emitted once).
 */
export const WORD_LIKE: ReadonlySet<string> = new Set([...ATOMS, ...CAST_TYPES, ...KEYWORDS]);

/**
 * Grammar rule -> the site every terminal it owns gets. A `Map` rather than a
 * frozen record so the completeness test can remove an entry and put it back
 * (pssfmt's test pops `_OPERATOR_SITES`). Nothing else may mutate it.
 */
export const OPERATOR_SITES: Map<string, Site> = new Map<string, Site>([
  ['unary_op', Site.UNARY],
  ['add_sub_op', Site.ADDITIVE],
  ['mul_div_mod_op', Site.MULTIPLICATIVE],
  ['logical_inequality_op', Site.COMPARISON],
  ['eq_neq_op', Site.EQUALITY],
  ['logical_and_op', Site.LOGICAL],
  ['logical_or_op', Site.LOGICAL],
  ['binary_and_op', Site.BITWISE],
  ['binary_or_op', Site.BITWISE],
  ['binary_xor_op', Site.BITWISE],
  // Only ever reached for `<<`, one token. `>>` is two, assigned as a pair.
  ['shift_op', Site.SHIFT],
]);

/** A terminal's token type name, or `''` for a rule or a token with no text. */
function typeOf(node: CstNode): string {
  return node.isRule ? '' : (node.token?.typeName ?? '');
}

/**
 * `a >> b` -- one operator, two tokens, two sites. `SHIFT_RIGHT_OPEN` is
 * `(1, 0)` and `SHIFT_RIGHT_CLOSE` `(0, 1)`, composing to 1, 0, 1. Nothing
 * here looks at adjacency: two touching `>` are also a nested template close,
 * which gets its sites from `ANGLE_SITES` -- both readings come from the tree.
 */
function assignRightShift(ctx: TokenContext, node: CstNode, sites: Map<number, Site>): void {
  let seen = 0;
  for (const child of node.children) {
    if (child.isRule) continue;
    assign(ctx, child, seen === 0 ? Site.SHIFT_RIGHT_OPEN : Site.SHIFT_RIGHT_CLOSE, sites);
    seen++;
  }
}

/** `p ? a : b` -- two terminals, two different sites (`S-10`). */
const CONDITIONAL_SITES: Readonly<Record<string, Site>> = {
  TOK_COND: Site.TERNARY_COND,
  TOK_COLON: Site.COLON_TERNARY,
};

/** `rec[key]` if `rec` itself has it (never an `Object.prototype` member). */
function own<T>(rec: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : undefined;
}

function terminalCount(node: CstNode): number {
  return node.children.filter((c) => !c.isRule).length;
}

/** Openers, so a pair is matched by shape rather than by counting children. */
const OPENERS: ReadonlySet<string> = new Set(['TOK_LPAREN', 'TOK_LSBRACE']);
const CLOSERS: ReadonlySet<string> = new Set(['TOK_RPAREN', 'TOK_RSBRACE']);

/**
 * `bit[3] in [2..4]` -- a width bracket and a domain bracket in one node.
 * Which is which is positional: everything after `in` is the domain. Getting
 * it wrong emits `int in[1..4]`, which reads as a subscript.
 */
function assignDomainBrackets(ctx: TokenContext, node: CstNode, sites: Map<number, Site>): void {
  let seenIn = false;
  for (const child of node.children) {
    if (child.isRule) continue;
    const typeName = typeOf(child);
    if (typeName === 'TOK_IN') {
      seenIn = true;
      continue;
    }
    if (!OPENERS.has(typeName) && !CLOSERS.has(typeName)) continue;
    const opener = OPENERS.has(typeName);
    const site = seenIn
      ? opener
        ? Site.SET_BRACKET_OPEN
        : Site.SET_BRACKET_CLOSE
      : opener
        ? Site.TYPE_BRACKET_OPEN
        : Site.TYPE_BRACKET_CLOSE;
    assign(ctx, child, site, sites);
  }
}

/**
 * Grammar rule -> the (open, close) sites of the bracket pair it owns.
 * `paren_expr` and `cast_expression` share one pair, as do a call and a
 * prototype (the survey cannot tell them apart). `array_dim` is the same
 * bracket as an index by shape and by evidence.
 */
const BRACKET_SITES: Readonly<Record<string, readonly [Site, Site]>> = {
  paren_expr: [Site.GROUP_PAREN_OPEN, Site.GROUP_PAREN_CLOSE],
  cast_expression: [Site.GROUP_PAREN_OPEN, Site.GROUP_PAREN_CLOSE],
  function_parameter_list: [Site.CALL_PAREN_OPEN, Site.CALL_PAREN_CLOSE],
  function_parameter_list_prototype: [Site.CALL_PAREN_OPEN, Site.CALL_PAREN_CLOSE],
  // `x in [1..4096]` (`P3-5`): the one bracket in PSS written with a space before it.
  in_expression: [Site.SET_BRACKET_OPEN, Site.SET_BRACKET_CLOSE],
  member_path_elem_index: [Site.INDEX_BRACKET_OPEN, Site.INDEX_BRACKET_CLOSE],
  array_dim: [Site.INDEX_BRACKET_OPEN, Site.INDEX_BRACKET_CLOSE],
};

/**
 * `packed_s<T, 32>` -- the angle pair (`P3-7`), matched by token type against
 * named rules only. `<` is a comparison everywhere else, so widening `OPENERS`
 * to include it would let every bracket rule claim any `<` beneath it.
 */
const ANGLE_SITES: Readonly<Record<string, readonly [Site, Site]>> = {
  template_param_value_list: [Site.TEMPLATE_ANGLE_OPEN, Site.TEMPLATE_ANGLE_CLOSE],
  // The declaring side (`S-7`): the corpus does not disagree about the angles.
  template_param_decl_list: [Site.TEMPLATE_ANGLE_OPEN, Site.TEMPLATE_ANGLE_CLOSE],
};

/** `struct TRAIT : addr_trait_s` -- a parameter's bound is an inheritance colon (`S-7`). */
const BOUND_SITES: Readonly<Record<string, Readonly<Record<string, Site>>>> = {
  type_restriction: { TOK_COLON: Site.COLON_INHERITANCE },
};

/** Rules whose brackets need `assignDomainBrackets`: one node can hold two kinds. */
const DOMAIN_BEARING: ReadonlySet<string> = new Set(['integer_type', 'string_type']);

/**
 * `node`'s rule name as this module's tables key it. Since pssparser 3.4 an
 * `expression` holding a direct `in` is what used to be an `in_expression`,
 * and is read as one.
 */
function ruleOf(node: CstNode): string {
  const name = node.ruleName;
  if (name === 'expression' && node.children.some((c) => typeOf(c) === 'TOK_IN')) {
    return 'in_expression';
  }
  return name;
}

/** Constructs refused outright: map and struct literals (`S-12` decided only the list). */
const DECLINED: ReadonlySet<string> = new Set(['map_literal', 'struct_literal']);

/**
 * Grammar rules a **simple** operand may be made of, and nothing else (`S-8`).
 * An allowlist: an unknown rule makes the operand complex, so `**` comes out
 * spaced -- the visible, conventional answer. A `Set` the tests may perturb.
 */
export const SIMPLE_OPERAND_RULES: Set<string> = new Set([
  'expression',
  'primary',
  // A name, however qualified.
  'ref_path',
  'hierarchical_id',
  'member_path_elem',
  'identifier',
  'static_ref_path',
  'static_ref_path_prefix',
  'type_identifier_elem',
  // A literal, in every base the grammar spells.
  'number',
  'integer_number',
  'dec_number',
  'hex_number',
  'oct_number',
  'bin_number',
  'based_dec_number',
  'based_hex_number',
  'based_oct_number',
  'based_bin_number',
  'floating_point_number',
  'floating_point_dec_number',
  'floating_point_sci_number',
]);

/**
 * Whether `node` is an operand `**` may be written tight against. **The one
 * predicate in this codebase that asks about operand shape**, on Black's
 * precedent; kept to one function on purpose.
 */
export function isSimple(node: CstNode): boolean {
  const stack: CstNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop() as CstNode;
    if (!cur.isRule) continue;
    if (!SIMPLE_OPERAND_RULES.has(ruleOf(cur))) return false;
    stack.push(...cur.children);
  }
  return true;
}

/**
 * `x**2` or `base ** f(n)`, decided by both operands of the `expression` that
 * owns the `exp_op`. A left-recursive chain comes out `a**b ** c`, which is
 * the rule applied consistently; a unary operand is not simple.
 */
function exponentSites(ctx: TokenContext, node: CstNode, sites: Map<number, Site>): void {
  const operands = node.children.filter((c) => c.isRule && c.ruleName === 'expression');
  const simple = operands.length === 2 && operands.every(isSimple);
  const site = simple ? Site.EXPONENT : Site.EXPONENT_WIDE;
  for (const child of node.children) {
    if (child.isRule && child.ruleName === 'exp_op') {
      for (const token of child.children) {
        if (!token.isRule) assign(ctx, token, site, sites);
      }
    }
  }
}

/** The two aggregate literals `S-12` decided, and the brace pair each owns. */
const LIST_BRACE_SITES: Readonly<Record<string, readonly [Site, Site]>> = {
  value_list_literal: [Site.LIST_BRACE_OPEN, Site.LIST_BRACE_CLOSE],
  empty_aggregate_literal: [Site.LIST_BRACE_OPEN, Site.LIST_BRACE_CLOSE],
};

/**
 * Bracket owner -> `[construct, open type, close type, separator-bearing
 * child]` (`S-16`). The fourth field exists for range lists, whose commas
 * belong to a child of the bracket owner. A call's arguments and a
 * declaration's parameters are one site pair but two constructs: a break
 * policy is about a list's shape.
 */
const WRAPPED_LISTS: Readonly<Record<string, readonly [Construct, string, string, string | null]>> = {
  function_parameter_list: [Construct.ARGUMENT_LIST, 'TOK_LPAREN', 'TOK_RPAREN', null],
  function_parameter_list_prototype: [Construct.PARAMETER_LIST, 'TOK_LPAREN', 'TOK_RPAREN', null],
  template_param_value_list: [Construct.TEMPLATE_PARAMETER_LIST, 'TOK_LT', 'TOK_GT', null],
  template_param_decl_list: [Construct.TEMPLATE_PARAMETER_LIST, 'TOK_LT', 'TOK_GT', null],
  in_expression: [Construct.RANGE_LIST, 'TOK_LSBRACE', 'TOK_RSBRACE', 'open_range_list'],
  // `rand bit[8] in [1, 2, 3] v;` -- the type's domain; only the pair after `in` is a list.
  integer_type: [Construct.RANGE_LIST, 'TOK_LSBRACE', 'TOK_RSBRACE', 'domain_open_range_list'],
  string_type: [Construct.RANGE_LIST, 'TOK_LSBRACE', 'TOK_RSBRACE', 'domain_open_range_list'],
};

/**
 * The one bracketed list in `node` that may break, or `null`: when there is
 * none, and when there are two at the **outermost** level (`emitSpan` takes a
 * single wrap, and choosing would answer an undecided policy question). A
 * nested list is not a refusal: the walk stops descending at the first list,
 * and only that list's own terminals become breaks.
 *
 * `limit` skips lists starting at or after that code position -- a header's
 * body holding a call must not read as a second list.
 */
export function wrapFor(ctx: TokenContext, node: CstNode, limit: number | null = null): Wrap | null {
  const code = ctx.trivia.codeIndices;
  const found: CstNode[] = [];
  const stack: CstNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop() as CstNode;
    if (!cur.isRule) continue;
    if (isAList(cur)) {
      if (limit !== null && !startsBefore(ctx, cur, limit)) {
        continue;
      }
      found.push(cur);
      continue; // outermost only: do not descend
    }
    stack.push(...cur.children);
  }
  // One guard for both refusals (no list, more than one), so it cannot be
  // removed without a test noticing.
  if (found.length !== 1) {
    return null;
  }

  const listed = found[0];
  const [construct, openType, closeType, sepRule] = WRAPPED_LISTS[ruleOf(listed)];
  let openAt: number | null = null;
  let closeAt: number | null = null;
  // Only `integer_type`/`string_type` carry two pairs; for every other rule
  // the flag starts on and the first pair is taken.
  let inDomain = !DOMAIN_BEARING.has(listed.ruleName);
  for (const child of listed.children) {
    if (child.isRule || child.token === undefined) continue;
    const name = child.token.typeName;
    if (name === 'TOK_IN') {
      inDomain = true;
      continue;
    }
    if (!inDomain) continue;
    const pos = positionOf(code, child);
    if (pos === null) return null;
    if (name === openType && openAt === null) {
      openAt = pos;
    } else if (name === closeType) {
      closeAt = pos;
    }
  }
  if (openAt === null || closeAt === null || closeAt <= openAt) {
    return null;
  }

  let bearer: CstNode | undefined = listed;
  if (sepRule !== null) {
    bearer = listed.children.find((c) => c.isRule && c.ruleName === sepRule);
    if (bearer === undefined) return null;
  }
  const separators: number[] = [];
  for (const child of bearer.children) {
    if (child.isRule || child.token === undefined) continue;
    if (child.token.typeName !== 'TOK_COMMA') continue;
    const pos = positionOf(code, child);
    if (pos === null) return null;
    separators.push(pos);
  }
  if (separators.length === 0) {
    // A one-item list has nothing to distribute.
    return null;
  }
  return new Wrap(construct, openAt, closeAt, Object.freeze(separators));
}

/**
 * Whether `node` is a list a wrap can break. `integer_type` is `bit[32]` far
 * more often than a domain; only the domain makes it a list.
 */
function isAList(node: CstNode): boolean {
  if (!node.isRule || own(WRAPPED_LISTS, ruleOf(node)) === undefined) {
    return false;
  }
  if (!DOMAIN_BEARING.has(node.ruleName)) {
    return true;
  }
  return node.children.some((c) => typeOf(c) === 'TOK_IN');
}

function startsBefore(ctx: TokenContext, node: CstNode, limit: number): boolean {
  const span = codeSpan(ctx.trivia, node);
  return span !== null && span[0] < limit;
}

function bisectLeft(xs: readonly number[], v: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** `terminal`'s index in `codeIndices`, or `null` if it is not code. */
function positionOf(code: readonly number[], terminal: CstNode): number | null {
  const pos = bisectLeft(code, terminal.tokenIndex);
  return pos < code.length && code[pos] === terminal.tokenIndex ? pos : null;
}

/** `{ rule name: { token type: site } }` for a caller's extra direct terminals. */
export type ExtraRules = Readonly<Record<string, Readonly<Record<string, Site>>>>;

/**
 * Sites for every tree-decided token under `node`, or `null` to decline --
 * for a declined construct, and for any `TREE_DECIDED` token the walk did not
 * reach (the completeness check: an unthought-of construct declines rather
 * than picking up its token type's meaning elsewhere).
 *
 * `extraRules` teaches the walk a construct outside expressions, e.g.
 * `default len == 64;` whose `==` belongs to `default_constraint` itself.
 */
export function sitesFor(ctx: TokenContext, node: CstNode, extraRules: ExtraRules = {}): Map<number, Site> | null {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return null;
  }
  const sites = new Map<number, Site>();
  if (!walk(ctx, node, sites, extraRules)) {
    return null;
  }
  const code = ctx.trivia.codeIndices;
  for (let pos = span[0]; pos <= span[1]; pos++) {
    if (sites.has(pos)) continue;
    if (TREE_DECIDED.has(ctx.trivia.of(code[pos]).token?.typeName ?? '')) {
      return null;
    }
  }
  return sites;
}

/** Assign `site` to each direct terminal of `node` whose type is in `byType`. */
function assignByType(
  ctx: TokenContext,
  node: CstNode,
  byType: Readonly<Record<string, Site>>,
  sites: Map<number, Site>,
): void {
  for (const [tokenType, site] of Object.entries(byType)) {
    for (const child of node.children) {
      if (!child.isRule && typeOf(child) === tokenType) {
        assign(ctx, child, site, sites);
      }
    }
  }
}

/** Depth-first assignment. `false` means a declined construct was met. */
function walk(ctx: TokenContext, node: CstNode, sites: Map<number, Site>, extraRules: ExtraRules): boolean {
  if (!node.isRule) {
    return true;
  }
  const name = ruleOf(node);
  if (DECLINED.has(name)) {
    return false;
  }
  const operatorSite = OPERATOR_SITES.get(name);
  if (name === 'shift_op' && terminalCount(node) !== 1) {
    // `<<` is one token and takes `SHIFT`; `>>` is two, and one site for both
    // would emit `a > > b`. The token count *is* the difference.
    assignRightShift(ctx, node, sites);
  } else if (operatorSite !== undefined) {
    for (const child of node.children) {
      if (!child.isRule) assign(ctx, child, operatorSite, sites);
    }
  }
  if (node.children.some((c) => c.isRule && c.ruleName === 'exp_op')) {
    exponentSites(ctx, node, sites);
  }
  const listBraces = own(LIST_BRACE_SITES, name);
  if (listBraces !== undefined) {
    assignByType(ctx, node, { TOK_LCBRACE: listBraces[0], TOK_RCBRACE: listBraces[1] }, sites);
  }
  if (name === 'conditional_expr') {
    for (const child of node.children) {
      if (child.isRule) continue;
      const site = own(CONDITIONAL_SITES, typeOf(child));
      if (site !== undefined) assign(ctx, child, site, sites);
    }
  }
  const bound = own(BOUND_SITES, name);
  if (bound !== undefined) {
    assignByType(ctx, node, bound, sites);
  }
  const angles = own(ANGLE_SITES, name);
  if (angles !== undefined) {
    assignByType(ctx, node, { TOK_LT: angles[0], TOK_GT: angles[1] }, sites);
  }
  if (DOMAIN_BEARING.has(name)) {
    assignDomainBrackets(ctx, node, sites);
  } else if (own(BRACKET_SITES, name) !== undefined) {
    const [openSite, closeSite] = BRACKET_SITES[name];
    for (const child of node.children) {
      if (child.isRule) continue;
      const typeName = typeOf(child);
      if (OPENERS.has(typeName)) {
        assign(ctx, child, openSite, sites);
      } else if (CLOSERS.has(typeName)) {
        assign(ctx, child, closeSite, sites);
      }
    }
  }
  const extra = own(extraRules, name);
  if (extra !== undefined) {
    assignByType(ctx, node, extra, sites);
  }
  return node.children.every((child) => walk(ctx, child, sites, extraRules));
}

/**
 * Records `site` at the code position of `terminal` (a stream index, so the
 * translation is a search). The guard is unreachable by construction and
 * stays: not recording is the safe failure, since the completeness check then
 * declines the span.
 */
function assign(ctx: TokenContext, terminal: CstNode, site: Site, sites: Map<number, Site>): void {
  const pos = positionOf(ctx.trivia.codeIndices, terminal);
  if (pos !== null) {
    sites.set(pos, site);
  }
}
