/**
 * Tier 2 -- activities (`P3-6`).
 *
 * Ported from pssfmt `rules/activities.py`. The centerpiece of an activity is
 * the list of actions it traverses (83 of the corpus's instances, none written
 * across more than one line); the control-flow keywords are the frame around
 * it. So this module is two shapes and nothing else:
 *
 * **A statement**, written on one line: a traversal (`fill;`, `do
 * mem_copy_a;`) or a bind. Nothing to break, no fit decision.
 *
 * **A block**: a header, members one per line, a closing brace. That is
 * `decls.block`, unchanged -- an activity block is a declaration body with a
 * different keyword in front of it.
 *
 * ## Not one new spacing site
 *
 *     parallel {      BRACE_OPEN            29 / 29
 *     repeat (4)      CONTROL_PAREN_OPEN    3 / 3  (was 118/118)
 *     fill;           SEMICOLON             82 / 82
 *     do step         word-class            34 / 34
 *     pkg::a          SCOPE_RESOLUTION      6 / 6
 *     x.b             MEMBER_ACCESS         2 / 2
 *
 * ## Binds are a table, so the column survives
 *
 *     bind fill_copy.blk  copy.src;
 *     bind copy.dst       chk.blk;
 *
 * The seam is the start of `activity_bind_item_or_list`, a node boundary, so
 * it is taken from the tree.
 *
 * ## What declines, and how
 *
 * Almost all of it through a token the vocabulary does not contain:
 * `do step with { … }` (`TOK_WITH`/`TOK_LCBRACE` absent), guarded/weighted
 * `select` branches (the block opens out, its branches are reproduced).
 * `foreach`, `match`, `replicate`, `atomic`, `activity_scheduling_constraint`
 * and `monitor_activity_*` are not registered, so are reproduced whole. A
 * declined node takes its children with it, which is why `repeat` is
 * registered on three instances: the block shape needs no new decision.
 */

import type { CstNode, Token } from '../Cst.js';
import { Verbatim, concat, text, type Layout } from '../layout/index.js';
import { Construct, Site } from '../Style.js';
import { block, effective, oneLine, reproduce, type Branch } from './decls.js';
import { codeSpan } from './emit.js';
import { EXPRESSION_COLON, EXPRESSION_VOCABULARY, sitesFor, type ExtraRules } from './exprs.js';
import { WORD, emitSpan, floorGap, type TokenContext, type Vocabulary } from './tokens.js';
import type { BuildContext, RuleRegistry } from './index.js';

const words = (names: readonly string[]): Record<string, typeof WORD> =>
  Object.fromEntries(names.map((name) => [name, WORD]));

/**
 * `activity {`, `parallel {`, `schedule {`, `select {`, `sequence {`,
 * `repeat (4) {`, `if (c) {` -- and the bare `{` of an anonymous sequence.
 * `TOK_COLON` is `EXPRESSION_COLON`'s bit-slice fallback; `repeat`'s iterator
 * colon comes from the tree (`REPEAT_SITES`, `S-5`). The expression tokens are
 * for `repeat`'s count, and their ambiguities are resolved by the tree too.
 */
const BLOCK_HEADER_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  ...words([
    'TOK_ACTIVITY',
    'TOK_PARALLEL',
    'TOK_SCHEDULE',
    'TOK_SELECT',
    'TOK_SEQUENCE',
    'TOK_REPEAT',
    // `S-1`. An `if` header is this shape too.
    'TOK_IF',
  ]),
  TOK_LCBRACE: Site.BRACE_OPEN,
  ...EXPRESSION_COLON,
});

/**
 * `repeat`'s own parens (`Site.CONTROL_PAREN_*`, 118/118) and its own
 * iterator colon -- direct terminals only, so a colon deeper in the count
 * keeps the vocabulary's answer (`S-5`).
 */
const REPEAT_SITES: ExtraRules = {
  activity_repeat_stmt: {
    TOK_LPAREN: Site.CONTROL_PAREN_OPEN,
    TOK_RPAREN: Site.CONTROL_PAREN_CLOSE,
    TOK_COLON: Site.COLON_ITERATOR,
  },
};

/** The same, for `if (…)` (`S-1`). Separate so each caller gets only its rule. */
const IF_SITES: ExtraRules = {
  activity_if_else_stmt: {
    TOK_LPAREN: Site.CONTROL_PAREN_OPEN,
    TOK_RPAREN: Site.CONTROL_PAREN_CLOSE,
  },
};

/**
 * `s_arr[2];` -- the brackets hang directly off the traversal, not off an
 * expression's index rule, so this module names them (`INDEX_BRACKET_*`,
 * 1002/1002 tight).
 */
const TRAVERSAL_EXTRA_SITES: ExtraRules = {
  action_handle_traversal_stmt: {
    TOK_LSBRACE: Site.INDEX_BRACKET_OPEN,
    TOK_RSBRACE: Site.INDEX_BRACKET_CLOSE,
  },
};

/**
 * `fill;`, `do mem_copy_a;`, `do pkg::step;`, `s_arr[2];`. `TOK_DO` is
 * word-class: the entry admits the token, and its value is inert (the space
 * in `do step` is the lexical floor). `TOK_WITH` and `TOK_LCBRACE` are
 * deliberately absent, so an inline constraint declines.
 */
const TRAVERSAL_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  TOK_DO: WORD,
  TOK_SEMICOLON: Site.SEMICOLON,
});

/**
 * `bind fill_copy.blk copy.src;`. Built from the atoms rather than the
 * expression vocabulary: a bind holds names, not arithmetic. `TOK_LCBRACE` is
 * `S-12`'s list brace.
 */
const BIND_VOCABULARY: Vocabulary = Object.freeze({
  TOK_BIND: WORD,
  ID: WORD,
  ESCAPED_ID: WORD,
  TOK_DOT: Site.MEMBER_ACCESS,
  TOK_DOUBLE_COLON: Site.SCOPE_RESOLUTION,
  TOK_COMMA: Site.COMMA,
  TOK_LSBRACE: Site.INDEX_BRACKET_OPEN,
  TOK_RSBRACE: Site.INDEX_BRACKET_CLOSE,
  TOK_SEMICOLON: Site.SEMICOLON,
  TOK_LCBRACE: Site.LIST_BRACE_OPEN,
  TOK_RCBRACE: Site.LIST_BRACE_CLOSE,
});

/**
 * Rule name -> the body construct its indentation is asked for under. One
 * member each, so a house style *could* indent `parallel` differently.
 */
const BLOCK_RULES: Readonly<Record<string, Construct>> = Object.freeze({
  activity_declaration: Construct.ACTIVITY_BODY,
  activity_sequence_block_stmt: Construct.ACTIVITY_SEQUENCE,
  activity_parallel_stmt: Construct.ACTIVITY_PARALLEL,
  activity_schedule_stmt: Construct.ACTIVITY_SCHEDULE,
  activity_select_stmt: Construct.ACTIVITY_SELECT,
});

/** The two spellings of a traversal: `fill;` and `do mem_copy_a;`. */
const TRAVERSAL_RULES: readonly string[] = Object.freeze([
  'action_handle_traversal_stmt',
  'action_type_traversal_stmt',
]);

/** `node` on one line, or reproduced unchanged if it is not ours. */
function statement(
  ctx: TokenContext,
  node: CstNode,
  vocabulary: Vocabulary,
  stops: readonly number[] = [],
  extra: ExtraRules = {},
): Layout {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return reproduce(ctx, node);
  }
  const sites = sitesFor(ctx, node, extra);
  if (sites === null) {
    return reproduce(ctx, node);
  }
  const emitted = emitSpan(ctx, span[0], span[1], vocabulary, { sitesAt: sites, markAt: stops });
  return emitted ?? reproduce(ctx, node);
}

function traversal(ctx: TokenContext, node: CstNode): Layout {
  return statement(ctx, node, TRAVERSAL_VOCABULARY, [], TRAVERSAL_EXTRA_SITES);
}

/**
 * The one column a hand-aligned bind block lines up on: the start of
 * `activity_bind_item_or_list`, a node boundary. One stop -- a bind has no
 * `=`, so there is no second column.
 */
function bindStops(ctx: TokenContext, node: CstNode): readonly number[] {
  for (const child of node.children) {
    if (child.isRule && child.ruleName === 'activity_bind_item_or_list') {
      const span = codeSpan(ctx.trivia, child);
      return span === null ? [] : [span[0]];
    }
  }
  return [];
}

function bind(ctx: TokenContext, node: CstNode): Layout {
  return statement(ctx, node, BIND_VOCABULARY, bindStops(ctx, node));
}

/** Wrappers looked through to find `repeat`'s braced body. */
const REPEAT_WRAPPERS: ReadonlySet<string> = new Set([
  'activity_stmt_ann',
  'activity_stmt',
  'activity_labeled_stmt',
  'labeled_activity_stmt',
]);

/**
 * The `{ … }` a `repeat` wraps: the braces belong to the sequence block one
 * statement down. `repeat (4) do step;` has none and returns `null`
 * (reproduced -- a block layout is the wrong shape for it).
 */
function repeatBody(node: CstNode): CstNode | null {
  const queue: CstNode[] = [...node.children];
  while (queue.length > 0) {
    const cur = queue.shift() as CstNode;
    if (!cur.isRule) continue;
    if (cur.ruleName === 'activity_sequence_block_stmt') {
      return cur;
    }
    if (REPEAT_WRAPPERS.has(cur.ruleName)) {
      queue.push(...cur.children);
    }
  }
  return null;
}

/** `repeat (4) { … }`, opened out or kept on one line. */
function repeat(ctx: BuildContext, node: CstNode): Layout {
  const body = repeatBody(node);
  if (body === null) {
    return reproduce(ctx, node);
  }
  const sites = sitesFor(ctx, node, REPEAT_SITES);
  if (sites === null) {
    return reproduce(ctx, node);
  }
  const opened = block(ctx, node, Construct.ACTIVITY_REPEAT, {
    body,
    vocabulary: BLOCK_HEADER_VOCABULARY,
    sites,
  });
  return oneLine(
    ctx,
    [{ node, body, construct: Construct.ACTIVITY_REPEAT, vocabulary: BLOCK_HEADER_VOCABULARY, sites }],
    opened,
  );
}

/**
 * `a: do step;` -- a label, its colon, and nothing else (`S-6`). A label is
 * an identifier then `:`, so the colon can be named by type here.
 */
const LABEL_VOCABULARY: Vocabulary = Object.freeze({
  ID: WORD,
  ESCAPED_ID: WORD,
  TOK_COLON: Site.COLON_LABEL,
});

/** The label's own `:`, from among the direct terminals. */
function labelColon(node: CstNode): CstNode | null {
  return node.children.find((child) => !child.isRule && child.token?.typeName === 'TOK_COLON') ?? null;
}

/**
 * The statement a label introduces, looked through its wrapper with
 * `effective` -- handing dispatch the wrapper would reproduce it *with* the
 * leading trivia this rule already emitted as a gap.
 */
function labelledStatement(node: CstNode): CstNode | null {
  for (const child of node.children) {
    if (child.isRule && child.ruleName === 'labeled_activity_stmt') {
      return effective(child);
    }
  }
  return null;
}

/**
 * `a: do step;` and `a: parallel { … }` (`S-6`). `Site.COLON_LABEL` is
 * spaced both sides. The statement after the colon is built by its own rule,
 * not emitted as part of this span, so its builder is actually reached; that
 * makes this a token composition site, with the lexical floor that entails.
 */
function labelled(ctx: BuildContext, node: CstNode): Layout {
  const colon = labelColon(node);
  const stmt = labelledStatement(node);
  if (colon === null || stmt === null) {
    return reproduce(ctx, node);
  }
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return reproduce(ctx, node);
  }
  const trivia = ctx.trivia;
  const code = trivia.codeIndices;
  const colonPos = code.indexOf(colon.tokenIndex);
  if (colonPos < 0 || colonPos >= span[1]) {
    return reproduce(ctx, node);
  }
  const label = emitSpan(ctx, span[0], colonPos, LABEL_VOCABULARY);
  if (label === null) {
    return reproduce(ctx, node);
  }
  const gap = floorGap(
    ctx.style.gap(Site.COLON_LABEL, null),
    trivia.of(code[colonPos]).token as Token,
    trivia.of(code[colonPos + 1]).token as Token,
  );
  return concat([label, text(' '.repeat(gap)), ctx.build(stmt)]);
}

function isElse(child: CstNode): boolean {
  return !child.isRule && child.token?.typeName === 'TOK_ELSE';
}

/**
 * `[thenBlock, elseStmt]` for an activity `if`. The braces are one level
 * down, inside an `activity_sequence_block_stmt`; an unbraced then-branch
 * gives `thenBlock === null`.
 */
function ifBranches(node: CstNode): [CstNode | null, CstNode | null] {
  let seenElse = false;
  let thenBlock: CstNode | null = null;
  let elseStmt: CstNode | null = null;
  for (const child of node.children) {
    if (!child.isRule) {
      if (isElse(child)) seenElse = true;
      continue;
    }
    if (child.ruleName !== 'activity_stmt_ann') continue;
    const inner = effective(child);
    if (seenElse) {
      elseStmt = inner;
    } else if (inner.isRule && inner.ruleName === 'activity_sequence_block_stmt') {
      thenBlock = inner;
    }
  }
  return [thenBlock, elseStmt];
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

/** An activity `if` chain, opened out or kept one line per branch. */
function ifElse(ctx: BuildContext, node: CstNode): Layout {
  const opened = ifOpen(ctx, node);
  const branches = ifChain(ctx, node);
  return branches === null ? opened : oneLine(ctx, branches, opened);
}

/** Every branch of an activity `if` chain, or `null`. */
function ifChain(ctx: TokenContext, start: CstNode): Branch[] | null {
  const branches: Branch[] = [];
  const code = ctx.trivia.codeIndices;
  let node = start;
  let elsePos: number | null = null;
  for (;;) {
    const [thenBlock, elseStmt] = ifBranches(node);
    const sites = sitesFor(ctx, node, IF_SITES);
    if (thenBlock === null || sites === null) {
      return null;
    }
    branches.push({
      node,
      body: thenBlock,
      construct: Construct.IF_BODY,
      vocabulary: BLOCK_HEADER_VOCABULARY,
      sites,
      elsePos,
    });
    if (elseStmt === null) {
      return branches;
    }
    const elseChild = node.children.find(isElse);
    elsePos = elseChild === undefined ? -1 : code.indexOf(elseChild.tokenIndex);
    if (elsePos < 0) {
      return null;
    }
    const name = elseStmt.isRule ? elseStmt.ruleName : null;
    if (name === 'activity_if_else_stmt') {
      node = elseStmt;
      continue;
    }
    if (name === 'activity_sequence_block_stmt') {
      branches.push({ node: elseStmt, body: elseStmt, construct: Construct.ELSE_BODY, elsePos });
      return branches;
    }
    return null;
  }
}

/**
 * `if (use_dma) { … } else { … }` in an activity (`S-1`): the language-wide
 * `} else {` decision, with an activity body. Deliberately not shared with
 * procedural's: the two differ in every node name they touch.
 */
function ifOpen(ctx: BuildContext, node: CstNode): Layout {
  const [thenBlock, elseStmt] = ifBranches(node);
  if (thenBlock === null) {
    return reproduce(ctx, node);
  }
  const sites = sitesFor(ctx, node, IF_SITES);
  if (sites === null) {
    return reproduce(ctx, node);
  }

  let tail: Layout | null = null;
  if (elseStmt !== null) {
    const name = elseStmt.isRule ? elseStmt.ruleName : null;
    let otherwise: Layout;
    if (name === 'activity_if_else_stmt') {
      otherwise = ifOpen(ctx, elseStmt);
    } else if (name === 'activity_sequence_block_stmt') {
      otherwise = block(ctx, elseStmt, Construct.ELSE_BODY);
    } else {
      return reproduce(ctx, node);
    }
    // `}` then `else` must have nothing but whitespace around them, or the
    // rewritten `} else ` would drop a comment.
    const span = codeSpan(ctx.trivia, thenBlock);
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
  return block(ctx, node, Construct.IF_BODY, {
    body: thenBlock,
    vocabulary: BLOCK_HEADER_VOCABULARY,
    sites,
    tail,
  });
}

/** Binds this module's builders. See `decls.register` on why a function. */
export function register(registry: RuleRegistry): void {
  for (const [ruleName, construct] of Object.entries(BLOCK_RULES)) {
    // `sites: new Map()` rather than absent (`P3-11a`): `null` declines, and
    // these headers are a keyword and a brace -- nothing for the tree to
    // classify, which is a different statement from "do not touch this".
    registry.register(ruleName, (ctx, node) =>
      block(ctx, node, construct, { vocabulary: BLOCK_HEADER_VOCABULARY, sites: new Map() }),
    );
  }
  registry.register('activity_repeat_stmt', repeat);
  registry.register('activity_bind_stmt', bind);
  registry.register('activity_labeled_stmt', labelled);
  registry.register('activity_if_else_stmt', ifElse);
  for (const ruleName of TRAVERSAL_RULES) {
    registry.register(ruleName, traversal);
  }
}
