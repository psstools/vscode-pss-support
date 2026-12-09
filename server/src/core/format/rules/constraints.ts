/**
 * Tier 2 -- constraints (`P3-5`).
 *
 * Ported from pssfmt `rules/constraints.py`. Every one of the corpus's 102
 * constraint body items is written on a single line, so a body item is a run
 * of tokens ending in `;` -- no `Fill`, no range-list breaking, no fit
 * decision anywhere in here.
 *
 * ## The two shapes of a declaration
 *
 *     constraint len in [1..4096];          20 / 20 on one line
 *     constraint checkable_c {              31 / 32 broken
 *         blk.pattern != MEM_PATTERN_UNKNOWN;
 *     }
 *
 * A named constraint is a *block* (`decls.block`, which grew a `body` option
 * for this); a one-item body is **not** collapsed onto one line. An anonymous
 * constraint is a statement: keyword, expression, semicolon.
 *
 * ## Nested braces decline, and the vocabulary does it
 *
 * `TOK_LCBRACE` is absent from `ITEM_VOCABULARY`, so an item whose body is a
 * block -- `(a > 0) -> { b > 0; c > 0; }` -- declines without this module
 * testing for it. `if`/`foreach` (`S-1`, `S-5`) and `unique` (`S-12`) admit a
 * brace through vocabularies of their own, scoped per rule. `forall` and
 * `generic_constraint_*` have no corpus instances; `dist` does not parse
 * (`U-8b`). Soft and default constraints are in because they need no decision
 * beyond sites already measured for something else.
 */

import type { CstNode } from '../Cst.js';
import { Verbatim, concat, text, type Layout } from '../layout/index.js';
import { Construct, Site } from '../Style.js';
import { block, effective, oneLine, reproduce, type Branch } from './decls.js';
import { codeSpan } from './emit.js';
import { EXPRESSION_COLON, EXPRESSION_VOCABULARY, sitesFor, type ExtraRules } from './exprs.js';
import { WORD, emitSpan, type TokenContext, type Vocabulary } from './tokens.js';
import type { BuildContext, RuleRegistry } from './index.js';

/**
 * Keywords that introduce a constraint or one of its items: word-class.
 * `->` is the one genuinely new operator, `Site.IMPLICATION` (6/6 spaced
 * across 5 files), which agrees with the general binary-operator rule.
 */
const ITEM_KEYWORDS = ['TOK_CONSTRAINT', 'TOK_SOFT', 'TOK_DEFAULT', 'TOK_DISABLE'];

const words = (names: readonly string[]): Record<string, typeof WORD> =>
  Object.fromEntries(names.map((name) => [name, WORD]));

/**
 * A constraint body item: an expression, the keywords that can introduce
 * one, and the terminator. `TOK_LCBRACE` is deliberately absent (see above).
 * `S-10`: a `:` here is a bit slice or a ternary (`EXPRESSION_COLON`).
 */
export const ITEM_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  ...words(ITEM_KEYWORDS),
  TOK_SEMICOLON: Site.SEMICOLON,
  TOK_IMPLIES: Site.IMPLICATION,
  ...EXPRESSION_COLON,
});

/** The rules emitted as a one-line `<tokens> ;` statement. */
const ITEM_RULES: readonly string[] = Object.freeze([
  'expression_constraint_item',
  'implication_constraint_item',
  'soft_constraint_item',
  'default_constraint',
  'default_disable_constraint',
]);

/**
 * What `exprs` cannot be expected to know: `default len == 64;` puts its `==`
 * directly on `default_constraint`, not inside an `eq_neq_op`. It is an
 * equality by spelling and spacing (`Site.EQUALITY`, 48/48 spaced).
 */
export const EXTRA_SITES: ExtraRules = {
  default_constraint: { TOK_DOUBLE_EQ: Site.EQUALITY },
};

/** The grammar's binary-operator rules, as `exprs` names them. Used only to count. */
const BINARY_OPS: ReadonlySet<string> = new Set([
  'add_sub_op',
  'mul_div_mod_op',
  'logical_inequality_op',
  'eq_neq_op',
  'logical_and_op',
  'logical_or_op',
  'binary_and_op',
  'binary_or_op',
  'binary_xor_op',
  'shift_op',
]);

/**
 * The column a hand-aligned constraint block lines up its operator on:
 *
 *     dst.mem.size == src.mem.size;
 *     dst.pattern  == src.pattern;
 *
 * Only when the item holds exactly one binary operator: with one there is one
 * candidate and nothing to decide. A stop is not a decision to pad -- the
 * alignment pass reads each block's own spacing and reproduces or flushes.
 */
function operatorStop(ctx: TokenContext, node: CstNode): readonly number[] {
  const ops: CstNode[] = [];
  const stack: CstNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop() as CstNode;
    if (!cur.isRule) continue;
    if (BINARY_OPS.has(cur.ruleName)) {
      ops.push(cur);
      continue;
    }
    stack.push(...[...cur.children].reverse());
  }
  // One guard, not two: an early return on the second operator would make
  // this check unremovable without a test noticing (`P3-4`).
  if (ops.length !== 1) {
    return [];
  }
  const span = codeSpan(ctx.trivia, ops[0]);
  return span === null ? [] : [span[0]];
}

/**
 * `node` written out on one line, or reproduced if it is not ours. `unique`
 * (`S-12`) passes its own vocabulary so its brace stays out of the item one.
 */
function statement(ctx: TokenContext, node: CstNode, vocabulary: Vocabulary = ITEM_VOCABULARY): Layout {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return reproduce(ctx, node);
  }
  const sites = sitesFor(ctx, node, EXTRA_SITES);
  if (sites === null) {
    return reproduce(ctx, node);
  }
  // No `separate` callback, deliberately: a constraint item has no
  // declarator, so after a `]` the grammar allows no word.
  const emitted = emitSpan(ctx, span[0], span[1], vocabulary, {
    sitesAt: sites,
    markAt: operatorStop(ctx, node),
  });
  return emitted ?? reproduce(ctx, node);
}

/**
 * `unique {chans, addrs};` (`S-12`). `Site.LIST_BRACE_*` rather than
 * `BRACE_*`: this brace delimits a list, not a body. Its own vocabulary so
 * admitting the brace cannot un-decline the braced implication.
 */
const UNIQUE_VOCABULARY: Vocabulary = Object.freeze({
  ...ITEM_VOCABULARY,
  TOK_UNIQUE: WORD,
  TOK_LCBRACE: Site.LIST_BRACE_OPEN,
  TOK_RCBRACE: Site.LIST_BRACE_CLOSE,
});

/**
 * `if (a > 0) {` and `foreach (i : list) {` inside a constraint block. The
 * brace is admissible here and stays out of `ITEM_VOCABULARY`.
 */
const CONTROL_VOCABULARY: Vocabulary = Object.freeze({
  ...ITEM_VOCABULARY,
  ...words(['TOK_IF', 'TOK_FOREACH']),
  TOK_LCBRACE: Site.BRACE_OPEN,
});

/**
 * Each control item's own parens -- and `foreach`'s own colon, its **direct**
 * terminal, so a colon deeper in the expression keeps the bit-slice answer.
 */
const CONTROL_SITES: ExtraRules = {
  if_constraint_item: {
    TOK_LPAREN: Site.CONTROL_PAREN_OPEN,
    TOK_RPAREN: Site.CONTROL_PAREN_CLOSE,
  },
  foreach_constraint_item: {
    TOK_LPAREN: Site.CONTROL_PAREN_OPEN,
    TOK_RPAREN: Site.CONTROL_PAREN_CLOSE,
    TOK_COLON: Site.COLON_ITERATOR,
  },
};

function isElse(child: CstNode): boolean {
  return !child.isRule && child.token?.typeName === 'TOK_ELSE';
}

/**
 * The braced `constraint_set` before any `else`, or `null`. An unbraced
 * branch (`if (a) b < c;`) declines: inserting braces would change the
 * token stream.
 */
function constraintBlockOf(node: CstNode): CstNode | null {
  for (const child of node.children) {
    if (!child.isRule) {
      if (isElse(child)) return null;
      continue;
    }
    if (child.ruleName !== 'constraint_set') continue;
    const inner = effective(child);
    return inner.ruleName === 'constraint_block' ? inner : null;
  }
  return null;
}

/** Whatever follows `else`, braced or not, or `null` if there is none. */
function elseSet(node: CstNode): CstNode | null {
  let seenElse = false;
  for (const child of node.children) {
    if (!child.isRule) {
      if (isElse(child)) seenElse = true;
      continue;
    }
    if (child.ruleName === 'constraint_set' && seenElse) {
      return effective(child);
    }
  }
  return null;
}

/** Whitespace only before code position `pos` (no comment to lose). */
function cleanBefore(ctx: TokenContext, pos: number): boolean {
  const code = ctx.trivia.codeIndices;
  if (pos <= 0 || pos >= code.length) {
    return false;
  }
  const run = [...ctx.trivia.of(code[pos - 1]).rawTrailing, ...ctx.trivia.of(code[pos]).rawLeading];
  return run.every((tok) => tok.text.trim() === '');
}

/** A constraint `if` chain or `foreach`, opened out or kept one line per branch. */
function control(ctx: BuildContext, node: CstNode): Layout {
  const opened = controlOpen(ctx, node);
  const branches = controlChain(ctx, node);
  return branches === null ? opened : oneLine(ctx, branches, opened);
}

/** Every branch of a constraint `if` chain or `foreach`, or `null`. */
function controlChain(ctx: TokenContext, start: CstNode): Branch[] | null {
  const branches: Branch[] = [];
  const code = ctx.trivia.codeIndices;
  let node = start;
  let elsePos: number | null = null;
  for (;;) {
    const body = constraintBlockOf(node);
    const sites = sitesFor(ctx, node, CONTROL_SITES);
    if (body === null || sites === null) {
      return null;
    }
    branches.push({
      node,
      body,
      construct: Construct.CONSTRAINT_IF_BODY,
      vocabulary: CONTROL_VOCABULARY,
      sites,
      elsePos,
    });
    const otherwise = elseSet(node);
    if (otherwise === null) {
      return branches;
    }
    const elseChild = node.children.find(isElse);
    elsePos = elseChild === undefined ? -1 : code.indexOf(elseChild.tokenIndex);
    if (elsePos < 0) {
      return null;
    }
    if (otherwise.ruleName === 'if_constraint_item') {
      node = otherwise;
      continue;
    }
    if (otherwise.ruleName === 'constraint_block') {
      branches.push({ node: otherwise, body: otherwise, construct: Construct.CONSTRAINT_IF_BODY, elsePos });
      return branches;
    }
    return null;
  }
}

/**
 * `if (…) { … } else { … }` and `foreach (…) { … }` (`S-1`, `S-5`). Where
 * `} else {` goes and what the iterator colon looks like are language-wide
 * answers in `docs/style.rst`, not decided here.
 */
function controlOpen(ctx: BuildContext, node: CstNode): Layout {
  const body = constraintBlockOf(node);
  if (body === null) {
    return reproduce(ctx, node);
  }
  const sites = sitesFor(ctx, node, CONTROL_SITES);
  if (sites === null) {
    return reproduce(ctx, node);
  }

  let tail: Layout | null = null;
  const otherwiseSet = elseSet(node);
  if (otherwiseSet !== null) {
    let otherwise: Layout;
    if (otherwiseSet.ruleName === 'if_constraint_item') {
      otherwise = controlOpen(ctx, otherwiseSet);
    } else if (otherwiseSet.ruleName === 'constraint_block') {
      otherwise = block(ctx, otherwiseSet, Construct.CONSTRAINT_IF_BODY);
    } else {
      return reproduce(ctx, node);
    }
    // `}` then `else` must have nothing but whitespace around them, or the
    // rewritten `} else ` would drop a comment.
    const span = codeSpan(ctx.trivia, body);
    if (
      span === null ||
      !cleanBefore(ctx, span[1] + 1) ||
      !cleanBefore(ctx, span[1] + 2) ||
      otherwise instanceof Verbatim
    ) {
      return reproduce(ctx, node);
    }
    tail = concat([
      text(
        ' '.repeat(ctx.style.gap(Site.BLOCK_TAIL, null)) + 'else' + ' '.repeat(ctx.style.gap(null, Site.BLOCK_TAIL)),
      ),
      otherwise,
    ]);
  }
  return block(ctx, node, Construct.CONSTRAINT_IF_BODY, {
    body,
    vocabulary: CONTROL_VOCABULARY,
    sites,
    tail,
  });
}

/** The `constraint_block` child, if this is the named form. */
function blockOf(node: CstNode): CstNode | null {
  return node.children.find((child) => child.isRule && child.ruleName === 'constraint_block') ?? null;
}

/** `constraint c { … }` as a block, `constraint e;` as a statement. */
function declaration(ctx: BuildContext, node: CstNode): Layout {
  const body = blockOf(node);
  if (body !== null) {
    return block(ctx, node, Construct.CONSTRAINT_BODY, { body });
  }
  return statement(ctx, node);
}

/** Binds this module's builders. See `decls.register` on why a function. */
export function register(registry: RuleRegistry): void {
  registry.register('constraint_declaration', declaration);
  registry.register('unique_constraint_item', (ctx, node) => statement(ctx, node, UNIQUE_VOCABULARY));
  registry.register('if_constraint_item', control);
  registry.register('foreach_constraint_item', control);
  for (const ruleName of ITEM_RULES) {
    registry.register(ruleName, (ctx, node) => statement(ctx, node));
  }
}
