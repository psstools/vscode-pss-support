/**
 * Tier 2 -- procedural code: functions, their statements, and `exec` bodies.
 *
 * Ported from pssfmt `rules/procedural.py`: `P3-11` (the function body),
 * `P3-11a` (its header), `P3-11b` (the statements inside) and `P3-8a` (`exec`
 * bodies). `exec_stmt` is `procedural_stmt`, so an `exec` body is a function
 * body with a different header.
 *
 * ## A function is a block
 *
 * A header, indented members, a closing brace: `decls.block`, unchanged, with
 * `Construct.FUNCTION_BODY`. A one-line body is not collapsed -- 117 of the
 * corpus's 118 functions are written open, the same call `P3-5` made for
 * constraint blocks.
 *
 * ## The header (`P3-11a`)
 *
 * One vocabulary covers every production carrying a prototype; a function
 * with no body (`function_decl` ending in `;`, `import_function`) is a
 * statement rather than a block, so it has its own builder. No column stop on
 * the return-type/name seam: one padded instance in one file (149/150 write
 * one space). A wrapped prototype is joined and re-broken from its content
 * where its parameter list can break (`S-16`/`S-17`); otherwise it stands.
 * `int... args` is `Site.VARARGS` (`S-14`), argued from C's `printf`.
 *
 * ## The statements (`P3-11b`)
 *
 * A vocabulary and a floor, plus `match`, which is not a leaf and is here
 * anyway: it was hiding 195 of the corpus's 201 `return`s. Two column stops,
 * on evidence: the `=` of a run of assignments (22 padded of 93, five
 * tables) and the statement after a match arm's `:` (13 of 199, four
 * tables). The same mechanism `P3-11a` declined on one instance.
 *
 * ## Control flow (`S-1`, `S-5`)
 *
 * `if`/`else if`/`else` cuddled (`} else {`), the chain composed flat so it
 * does not staircase; `foreach`, `repeat (n)`, `repeat (i : n)` and `while`
 * as one loop shape. A bare (unbraced) branch declines -- inserting braces
 * changes the token stream. `repeat { … } while (e);` declines: its block is
 * in the middle of the statement.
 */

import type { CstNode, Token } from '../Cst.js';
import { AlignMode, Verbatim, columnStop, concat, text, type Layout } from '../layout/index.js';
import { Construct, Site } from '../Style.js';
import { block, braces, effective, oneLine, reproduce, sitesBefore, type Branch } from './decls.js';
import { codeSpan } from './emit.js';
import { EXPRESSION_COLON, EXPRESSION_VOCABULARY, TREE_DECIDED, sitesFor, wrapFor } from './exprs.js';
import { afterAWidthBracket } from './stmts.js';
import {
  WORD,
  emitSpan,
  flatWidth,
  floorGap,
  originalGap,
  type Separate,
  type TokenContext,
  type Vocabulary,
  type Wrap,
} from './tokens.js';
import type { BuildContext, RuleRegistry } from './index.js';

const words = (names: readonly string[]): Record<string, typeof WORD> =>
  Object.fromEntries(names.map((name) => [name, WORD]));

/**
 * What a prototype and its qualifiers may contain. Built from the expression
 * vocabulary: a parameter's type is a `data_type` and its default a
 * `constant_expression`, and every ambiguous token of those gets its site
 * from the tree. The keywords are word-class. `TOK_INPUT`/`TOK_OUTPUT` being
 * word-class here and in a field declaration is a coincidence, which is why
 * the vocabularies are separate objects.
 */
const PROTOTYPE_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  ...words([
    'TOK_FUNCTION',
    'TOK_PURE',
    'TOK_STATIC',
    'TOK_IMPORT',
    // `target function`, `solve function`, `target solve function`.
    'TOK_TARGET',
    'TOK_SOLVE',
    'TOK_VOID',
    // A parameter's category and direction.
    'TOK_CONST',
    'TOK_REF',
    'TOK_TYPE',
    'TOK_INPUT',
    'TOK_OUTPUT',
    'TOK_INOUT',
  ]),
  // `bit[64] offset = 0` -- a parameter's default value.
  TOK_SINGLE_EQ: Site.ASSIGN,
  // `int... args` -- the varargs parameter (`S-14`).
  TOK_TRIPLE_ELIPSIS: Site.VARARGS,
});

/** `function void f(...) {` -- the header of a definition. */
const FUNCTION_HEADER_VOCABULARY: Vocabulary = Object.freeze({
  ...PROTOTYPE_VOCABULARY,
  TOK_LCBRACE: Site.BRACE_OPEN,
});

/**
 * `function void f(...);` -- a declaration, which is the whole statement.
 * Two vocabularies rather than one holding both terminators: a definition's
 * header cannot contain a `;` and a declaration cannot contain a `{`.
 */
const FUNCTION_DECL_VOCABULARY: Vocabulary = Object.freeze({
  ...PROTOTYPE_VOCABULARY,
  TOK_SEMICOLON: Site.SEMICOLON,
});

/**
 * The `function_prototype` child, where there is one. `import_function` has
 * an alternative without one (`import target function read;`).
 */
function prototype(node: CstNode): CstNode | null {
  for (const child of node.children) {
    if (child.isRule && child.ruleName === 'function_prototype') {
      return child;
    }
  }
  return null;
}

/**
 * Whether joining `node` produces something the engine can lay out
 * (`S-17`'s guard, about width): a construct the author wrapped, holding no
 * list to break, whose joined form is past the width, keeps the author's
 * line. Anything that fits is joined.
 */
function joinsUsefully(
  ctx: TokenContext,
  node: CstNode,
  span: readonly [number, number],
  emitted: Layout,
  wrap: Wrap | null,
): boolean {
  if (wrap !== null || !wrapped(ctx, node)) {
    return true;
  }
  const origin = (ctx.trivia.of(ctx.trivia.codeIndices[span[0]]).token as Token).col;
  return origin + flatWidth(emitted) <= ctx.style.printWidth;
}

/**
 * Whether the author broke `node` across lines. Asked of the prototype rather
 * than the header, so a brace on its own line (which `P3-11` pulls up) is not
 * read as a wrapped prototype.
 */
function wrapped(ctx: TokenContext, node: CstNode): boolean {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return false;
  }
  const code = ctx.trivia.codeIndices;
  return (
    (ctx.trivia.of(code[span[0]]).token as Token).line !== (ctx.trivia.of(code[span[1]]).token as Token).line
  );
}

/**
 * Sites for the header's tree-decided tokens, or `null` to decline (a
 * construct `exprs` declines -- a map literal in a default value).
 */
function headerSites(ctx: TokenContext, node: CstNode, limit: number): Map<number, Site> | null {
  return sitesBefore(ctx, node, limit);
}

/**
 * `function <prototype> { <statements> }`. The header declining is not the
 * construct declining: `block` is called either way, so the body is still
 * laid out under a prototype this module must not touch.
 */
export function proceduralFunction(ctx: BuildContext, node: CstNode): Layout {
  const br = braces(node);
  if (br === null) {
    return block(ctx, node, Construct.FUNCTION_BODY);
  }
  // The brace's own position: the bound `header` passes `sitesBefore`.
  const limit = ctx.trivia.positionOf(node.children[br[0]].tokenIndex);
  const sites = headerSites(ctx, node, limit);
  if (sites === null) {
    return block(ctx, node, Construct.FUNCTION_BODY);
  }
  // `S-16`/`S-17`: the parameter list may break. Asked of the prototype, so a
  // list inside the body is not offered as this header's wrap.
  const proto = prototype(node);
  const wrap = wrapFor(ctx, proto ?? node);
  return block(ctx, node, Construct.FUNCTION_BODY, {
    vocabulary: FUNCTION_HEADER_VOCABULARY,
    sites,
    separate: afterAWidthBracket,
    wrap,
  });
}

/**
 * `function void f(bit[8] x);` and `import target C function ...;`. A
 * statement rather than a block: the whole span, one vocabulary, sites from
 * the tree over the whole node.
 */
function declaration(ctx: BuildContext, node: CstNode): Layout {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return reproduce(ctx, node);
  }
  // No body: the header is the whole node, bounded one past its last token.
  const sites = headerSites(ctx, node, span[1] + 1);
  if (sites === null) {
    return reproduce(ctx, node);
  }
  const wrap = wrapFor(ctx, node);
  const emitted = emitSpan(ctx, span[0], span[1], FUNCTION_DECL_VOCABULARY, {
    separate: afterAWidthBracket,
    sitesAt: sites,
    wrap,
  });
  if (emitted === null || !joinsUsefully(ctx, node, span, emitted, wrap)) {
    return reproduce(ctx, node);
  }
  return emitted;
}

// ---------------------------------------------------------------------------
// Statements (`P3-11b`)
// ---------------------------------------------------------------------------

/**
 * `assign_op`'s seven alternatives, one site (`Site.ASSIGN`) -- the grammar's
 * grouping. Written once and used twice: as vocabulary entries and as the
 * column stop's target.
 */
const ASSIGN_OPS: ReadonlySet<string> = new Set([
  'TOK_SINGLE_EQ',
  'TOK_PLUS_EQ',
  'TOK_MINUS_EQ',
  'TOK_SHL_EQ',
  'TOK_SHR_EQ',
  'TOK_OR_EQ',
  'TOK_AND_EQ',
]);

/**
 * What a procedural statement may contain: a keyword or a path in front of an
 * expression. `S-10`: a `:` here is a bit slice or a ternary; the match arm's
 * colon is a different span with its own vocabulary (`CHOICE_VOCABULARY`).
 */
const STATEMENT_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  ...words(['TOK_RETURN', 'TOK_BREAK', 'TOK_CONTINUE', 'TOK_YIELD']),
  ...Object.fromEntries([...ASSIGN_OPS].map((name) => [name, Site.ASSIGN])),
  TOK_SEMICOLON: Site.SEMICOLON,
  ...EXPRESSION_COLON,
});

/** `match (name) {` -- a keyword, a control paren and a brace. */
const MATCH_HEADER_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  TOK_MATCH: WORD,
  TOK_LCBRACE: Site.BRACE_OPEN,
});

/** `["ctrl"]:` and `default:` -- a choice's label, plus a braced choice's `{`. */
const CHOICE_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  TOK_DEFAULT: WORD,
  TOK_COLON: Site.COLON_CASE_ITEM,
  TOK_LCBRACE: Site.BRACE_OPEN,
});

/** Type -> site for a node's own terminals, which no expression rule claims. */
type OwnSites = Readonly<Record<string, Site>>;

/** `match`'s own parens: `Site.CONTROL_PAREN_*`, 118/118 and the 92 `match` headers agree. */
const MATCH_SITES: OwnSites = Object.freeze({
  TOK_LPAREN: Site.CONTROL_PAREN_OPEN,
  TOK_RPAREN: Site.CONTROL_PAREN_CLOSE,
});

/**
 * A choice's own punctuation. The brackets are `Site.SET_BRACKET_*`: the
 * grammar puts the same `open_range_list` inside them as `in [ … ]`. Its
 * `before` is never consulted (a choice starts a line), so the choice is
 * unfalsifiable by test -- recorded here for that reason.
 */
const CHOICE_SITES: OwnSites = Object.freeze({
  TOK_LSBRACE: Site.SET_BRACKET_OPEN,
  TOK_RSBRACE: Site.SET_BRACKET_CLOSE,
  TOK_COLON: Site.COLON_CASE_ITEM,
});

/**
 * Sites for `node`'s first token through `limit`, or `null` to decline. Child
 * subtrees via `sitesBefore`; the node's own terminals from `own`, by type. A
 * child's classification wins (set only where absent). The final check is
 * completeness: a tree-decided token between subtrees that nothing
 * classified declines rather than silently taking its vocabulary answer.
 */
function sitesThrough(ctx: TokenContext, node: CstNode, limit: number, own: OwnSites): Map<number, Site> | null {
  const sites = sitesBefore(ctx, node, limit);
  if (sites === null) {
    return null;
  }
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return null;
  }
  const code = ctx.trivia.codeIndices;
  for (let pos = span[0]; pos <= limit; pos++) {
    const typeName = (ctx.trivia.of(code[pos]).token as Token).typeName;
    if (Object.prototype.hasOwnProperty.call(own, typeName)) {
      if (!sites.has(pos)) {
        sites.set(pos, own[typeName]);
      }
    } else if (!sites.has(pos) && TREE_DECIDED.has(typeName)) {
      return null;
    }
  }
  return sites;
}

/**
 * `return -1` -- a keyword meeting the operand it returns. `return` is
 * word-class and `-` is tight, so the computed gap is zero and the output
 * would be `return-1;` (which still lexes and verifies). Two-sided because
 * `return;` has no operand and stays tight.
 */
const afterReturn: Separate = (left, right) => left.typeName === 'TOK_RETURN' && right.typeName !== 'TOK_SEMICOLON';

/**
 * `return x;`, `a.b = c;`, `f(x);`, `break;`. `S-17`: a statement the author
 * wrapped is joined only where there is somewhere to break; otherwise the
 * author's wrap stands.
 */
function statement(ctx: BuildContext, node: CstNode): Layout {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return reproduce(ctx, node);
  }
  const wrap = wrapFor(ctx, node);
  const sites = sitesFor(ctx, node);
  if (sites === null) {
    return reproduce(ctx, node);
  }
  const emitted = emitSpan(ctx, span[0], span[1], STATEMENT_VOCABULARY, {
    separate: afterReturn,
    sitesAt: sites,
    markAt: assignStop(ctx, span),
    wrap,
  });
  if (emitted === null || !joinsUsefully(ctx, node, span, emitted, wrap)) {
    return reproduce(ctx, node);
  }
  return emitted;
}

/**
 * Where a hand-aligned run of assignments puts its column: before the
 * assignment operator. Located by token type -- no expression contains one.
 */
function assignStop(ctx: TokenContext, span: readonly [number, number]): readonly number[] {
  const code = ctx.trivia.codeIndices;
  for (let pos = span[0]; pos <= span[1]; pos++) {
    if (ASSIGN_OPS.has((ctx.trivia.of(code[pos]).token as Token).typeName)) {
      return [pos];
    }
  }
  return [];
}

/** `match (name) { ["a"]: …; default: …; }` -- a block. */
function match(ctx: BuildContext, node: CstNode): Layout {
  const br = braces(node);
  if (br === null) {
    return reproduce(ctx, node);
  }
  const limit = ctx.trivia.positionOf(node.children[br[0]].tokenIndex);
  const sites = sitesThrough(ctx, node, limit, MATCH_SITES);
  if (sites === null) {
    return block(ctx, node, Construct.MATCH_BODY);
  }
  return block(ctx, node, Construct.MATCH_BODY, { vocabulary: MATCH_HEADER_VOCABULARY, sites });
}

/**
 * A choice's own `:`, among the direct terminals -- a colon deeper in is a
 * different construct (`a[3:0]`).
 */
export function colon(node: CstNode): CstNode | null {
  return directTerminal(node, 'TOK_COLON');
}

/**
 * The statement a choice labels, looked through its `procedural_stmt`
 * wrapper with `effective` -- handing dispatch the wrapper would reproduce it
 * with the leading trivia this rule already emitted as a gap.
 */
export function labelled(node: CstNode): CstNode | null {
  for (const child of node.children) {
    if (child.isRule && child.ruleName === 'procedural_stmt') {
      return effective(child);
    }
  }
  return null;
}

/**
 * `["ctrl"]: return SPI_CTRL_OFF;` and `[A]: { … }`. The braced one is a
 * block whose braces belong to a child. The inline one composes the label
 * with the statement built by its *own* rule -- a token composition site,
 * with a computed, floored gap carrying a column stop.
 */
function matchChoice(ctx: BuildContext, node: CstNode): Layout {
  const col = colon(node);
  const stmt = labelled(node);
  if (col === null || stmt === null) {
    return reproduce(ctx, node);
  }
  const trivia = ctx.trivia;
  const colonPos = trivia.positionOf(col.tokenIndex);

  if (stmt.isRule && stmt.ruleName === 'procedural_sequence_block_stmt') {
    const br = braces(stmt);
    if (br === null) {
      return reproduce(ctx, node);
    }
    const limit = trivia.positionOf(stmt.children[br[0]].tokenIndex);
    const sites = sitesThrough(ctx, node, limit, CHOICE_SITES);
    if (sites === null) {
      return reproduce(ctx, node);
    }
    return block(ctx, node, Construct.COMPOUND_STATEMENT, {
      body: stmt,
      vocabulary: CHOICE_VOCABULARY,
      sites,
    });
  }

  const span = codeSpan(trivia, node);
  if (span === null || colonPos >= span[1] || wrapped(ctx, node)) {
    // Load-bearing: a column stop before a multi-line layout is measured as
    // a cell containing a newline, and the gap grows on every pass.
    return reproduce(ctx, node);
  }
  const sites = sitesThrough(ctx, node, colonPos, CHOICE_SITES);
  if (sites === null) {
    return reproduce(ctx, node);
  }
  const label = emitSpan(ctx, span[0], colonPos, CHOICE_VOCABULARY, { sitesAt: sites });
  if (label === null) {
    return reproduce(ctx, node);
  }
  return concat([label, afterTheColon(ctx, colonPos), ctx.build(stmt)]);
}

/**
 * The gap between a choice's `:` and its statement: the computed gap
 * (`Site.COLON_CASE_ITEM`), the lexical floor, and a column stop carrying the
 * author's own spacing (13 of 199 choices are padded, in four tables).
 */
function afterTheColon(ctx: TokenContext, colonPos: number): Layout {
  const trivia = ctx.trivia;
  const code = trivia.codeIndices;
  const left = trivia.of(code[colonPos]).token as Token;
  const right = trivia.of(code[colonPos + 1]).token as Token;
  const gap = floorGap(ctx.style.gap(Site.COLON_CASE_ITEM, null), left, right);
  const original = originalGap(trivia, code, colonPos + 1);
  if (gap && original !== null) {
    return text(
      columnStop(Math.max(gap, original), gap, { measured: ctx.style.alignment === AlignMode.PRESERVE }),
    );
  }
  return text(' '.repeat(gap));
}

/**
 * `exec body {` -- a keyword, a kind and a brace (`P3-8a`). `exec_kind` is an
 * identifier. `TOK_FILE` is deliberately absent: `exec file …` is a
 * `target_file_exec_block`, which this rule never sees.
 */
const EXEC_HEADER_VOCABULARY: Vocabulary = Object.freeze({
  TOK_EXEC: WORD,
  ID: WORD,
  ESCAPED_ID: WORD,
  TOK_LCBRACE: Site.BRACE_OPEN,
});

/** `exec body { … }` -- a function body with a different header (`P3-8a`). */
function execBlock(ctx: BuildContext, node: CstNode): Layout {
  return block(ctx, node, Construct.EXEC_BODY, { vocabulary: EXEC_HEADER_VOCABULARY, sites: new Map() });
}

/**
 * `if (x) {`, `foreach (i : list) {`, `repeat (i : 4) {`, `while (x) {`,
 * `repeat {`. The `:` is `EXPRESSION_COLON`'s bit-slice fallback, **not** the
 * iterator (`S-5`): an iterator colon is a direct terminal of the loop rule
 * and is assigned from the tree in `controlSites`.
 */
const CONTROL_HEADER_VOCABULARY: Vocabulary = Object.freeze({
  ...EXPRESSION_VOCABULARY,
  ...words(['TOK_IF', 'TOK_FOREACH', 'TOK_REPEAT', 'TOK_WHILE']),
  ...EXPRESSION_COLON,
  TOK_LCBRACE: Site.BRACE_OPEN,
});

/** A control statement's own parens, unclaimed by any expression rule. */
const CONTROL_SITES: OwnSites = Object.freeze({
  TOK_LPAREN: Site.CONTROL_PAREN_OPEN,
  TOK_RPAREN: Site.CONTROL_PAREN_CLOSE,
});

/** `node`'s own terminal of `typeName`, or `null` -- direct children only. */
function directTerminal(node: CstNode, typeName: string): CstNode | null {
  for (const child of node.children) {
    if (!child.isRule && child.token !== undefined && child.token.typeName === typeName) {
      return child;
    }
  }
  return null;
}

/** Loop rules, and the body construct each is laid out under. */
const LOOP_RULES: Readonly<Record<string, Construct>> = Object.freeze({
  procedural_foreach_stmt: Construct.LOOP_BODY,
  procedural_repeat_stmt: Construct.LOOP_BODY,
});

/**
 * The `{ … }` a control statement wraps, or `null` for a bare statement
 * (`if (x) y;`), which every caller declines: inserting braces changes the
 * token stream.
 */
function bracedBody(node: CstNode): CstNode | null {
  for (const child of node.children) {
    if (child.isRule && child.ruleName === 'procedural_stmt') {
      return blockOf(effective(child));
    }
  }
  return null;
}

/**
 * `[thenStmt, clauses, elseStmt]` of a `procedural_if_else_stmt`. pssparser
 * 3.4 parses a chain flat: `if (e) stmt procedural_else_if_clause* (else
 * stmt)?`. The `else` statement is found by position relative to the node's
 * own `TOK_ELSE` (each clause owns its own).
 */
function parts(node: CstNode): [CstNode | null, CstNode[], CstNode | null] {
  let seenElse = false;
  let thenStmt: CstNode | null = null;
  let elseStmt: CstNode | null = null;
  const clauses: CstNode[] = [];
  for (const child of node.children) {
    if (!child.isRule) {
      if (child.token?.typeName === 'TOK_ELSE') {
        seenElse = true;
      }
      continue;
    }
    if (child.ruleName === 'procedural_else_if_clause') {
      clauses.push(child);
    } else if (child.ruleName === 'procedural_stmt') {
      if (seenElse) {
        elseStmt = effective(child);
      } else {
        thenStmt = effective(child);
      }
    }
  }
  return [thenStmt, clauses, elseStmt];
}

/** `stmt` if it is a braced block, else `null`. */
function blockOf(stmt: CstNode | null): CstNode | null {
  return stmt !== null && stmt.isRule && stmt.ruleName === 'procedural_sequence_block_stmt' ? stmt : null;
}

/** The braced block of an `else if` clause, or `null`. */
function clauseBody(clause: CstNode): CstNode | null {
  for (const child of clause.children) {
    if (child.isRule && child.ruleName === 'procedural_stmt') {
      return blockOf(effective(child));
    }
  }
  return null;
}

/**
 * An `else if` clause seen from its `if`: the clause without its own `else`
 * (written by the link before as the tail after its `}`), so the header this
 * link contributes starts at `if`. A view rather than a parameter: `block`,
 * `header` and the site walk read only a node's span and children. `null`
 * where the clause has no terminal left to start at (Python would raise).
 */
function fromIf(clause: CstNode): CstNode | null {
  const children = clause.children.filter((c) => c.isRule || c.token?.typeName !== 'TOK_ELSE');
  const first = children.find((c) => !c.isRule);
  if (first === undefined) {
    return null;
  }
  const view = {
    isRule: true,
    isError: false,
    ruleName: 'procedural_else_if_clause',
    tokenIndex: -1,
    token: undefined,
    children: Object.freeze(children),
    startToken: first.tokenIndex,
    stopToken: clause.stopToken,
    *walk(): IterableIterator<CstNode> {
      yield view as unknown as CstNode;
      for (const child of children) {
        yield* child.walk();
      }
    },
  };
  return view as unknown as CstNode;
}

/** `<header> { … }` with `tail` after the brace, or `null` to decline. */
function controlBlock(
  ctx: BuildContext,
  node: CstNode,
  body: CstNode,
  construct: Construct,
  tail: Layout | null = null,
): Layout | null {
  const sites = controlSites(ctx, node, body);
  if (sites === null) {
    return null;
  }
  return block(ctx, node, construct, { body, vocabulary: CONTROL_HEADER_VOCABULARY, sites, tail });
}

/** The sites of a control header, up to `body`'s `{`; `null` declines. */
function controlSites(ctx: TokenContext, node: CstNode, body: CstNode): Map<number, Site> | null {
  const br = braces(body);
  if (br === null) {
    return null;
  }
  const limit = ctx.trivia.positionOf(body.children[br[0]].tokenIndex);
  const sites = sitesThrough(ctx, node, limit, CONTROL_SITES);
  if (sites === null) {
    return null;
  }
  const iterator = directTerminal(node, 'TOK_COLON');
  if (iterator !== null) {
    sites.set(ctx.trivia.positionOf(iterator.tokenIndex), Site.COLON_ITERATOR);
  }
  return sites;
}

/** `node`'s header and `body` as `oneLine` reads them; `null` where the header declines. */
function controlBranch(
  ctx: TokenContext,
  node: CstNode,
  body: CstNode,
  construct: Construct,
  elsePos: number | null = null,
): Branch | null {
  const sites = controlSites(ctx, node, body);
  if (sites === null) {
    return null;
  }
  return { node, body, construct, vocabulary: CONTROL_HEADER_VOCABULARY, sites, elsePos };
}

/** Code position of `node`'s own `else`. */
function elsePosOf(ctx: TokenContext, node: CstNode): number | null {
  const keyword = directTerminal(node, 'TOK_ELSE');
  return keyword === null ? null : ctx.trivia.positionOf(keyword.tokenIndex);
}

/** Every branch of an `if`/`else if`/`else` chain, or `null`. */
function branches(ctx: TokenContext, node: CstNode): Branch[] | null {
  const [thenStmt, clauses, elseStmt] = parts(node);
  const thenBlock = blockOf(thenStmt);
  if (thenBlock === null) {
    return null;
  }
  const first = controlBranch(ctx, node, thenBlock, Construct.IF_BODY);
  if (first === null) {
    return null;
  }
  const result: Branch[] = [first];
  for (const clause of clauses) {
    const body = clauseBody(clause);
    const view = fromIf(clause);
    if (body === null || view === null) {
      return null;
    }
    const branch = controlBranch(ctx, view, body, Construct.IF_BODY, elsePosOf(ctx, clause));
    if (branch === null) {
      return null;
    }
    result.push(branch);
  }
  if (elseStmt !== null) {
    const otherwise = blockOf(elseStmt);
    if (otherwise === null) {
      return null;
    }
    result.push({ node: otherwise, body: otherwise, construct: Construct.ELSE_BODY, elsePos: elsePosOf(ctx, node) });
  }
  return result;
}

/**
 * Whether the gap before code position `pos` holds only whitespace -- the
 * check `emitSpan` makes inside a span, applied at the two seams a tail
 * creates. `} /* why *\/ else {` would otherwise drop the comment.
 */
export function nothingButWhitespaceBefore(ctx: TokenContext, pos: number): boolean {
  const code = ctx.trivia.codeIndices;
  if (pos <= 0 || pos >= code.length) {
    return false;
  }
  const run = [...ctx.trivia.of(code[pos - 1]).rawTrailing, ...ctx.trivia.of(code[pos]).rawLeading];
  return run.every((tok) => tok.text.trim() === '');
}

/** The gap between a `}` and the keyword cuddled against it (`Site.BLOCK_TAIL`). */
function afterTheBrace(ctx: TokenContext, keyword: string): Layout {
  return text(
    ' '.repeat(ctx.style.gap(Site.BLOCK_TAIL, null)) + keyword + ' '.repeat(ctx.style.gap(null, Site.BLOCK_TAIL)),
  );
}

/** An `if` chain, opened out or kept one line per branch. */
export function ifElse(ctx: BuildContext, node: CstNode): Layout {
  const opened = ifOpen(ctx, node);
  const chain = branches(ctx, node);
  return chain === null ? opened : oneLine(ctx, chain, opened);
}

/**
 * `if (x) { … }`, `} else { … }`, `} else if (y) { … }` (`S-1`), cuddled.
 * Each `else if` link is composed flat -- no indent, no break -- which is what
 * keeps `} else if (b) {` on one line rather than a staircase. A branch that
 * is not braced declines the whole statement.
 */
function ifOpen(ctx: BuildContext, node: CstNode): Layout {
  const [thenStmt, clauses, elseStmt] = parts(node);
  const thenBlock = blockOf(thenStmt);
  if (thenBlock === null) {
    return reproduce(ctx, node);
  }

  // One layout per link, joined by `} else` in a single concat (linear: a
  // nested tail would be flattened again at every level).
  const links: Layout[] = [];
  const closes: CstNode[] = [thenBlock];
  for (const clause of clauses) {
    const body = clauseBody(clause);
    const view = fromIf(clause);
    if (body === null || view === null) {
      return reproduce(ctx, node);
    }
    const laid = controlBlock(ctx, view, body, Construct.IF_BODY);
    if (laid === null) {
      return reproduce(ctx, node);
    }
    links.push(laid);
    closes.push(body);
  }
  if (elseStmt !== null) {
    const otherwise = blockOf(elseStmt);
    if (otherwise === null) {
      return reproduce(ctx, node);
    }
    links.push(block(ctx, otherwise, Construct.ELSE_BODY));
  }
  if (links.some((link) => link instanceof Verbatim)) {
    // A later link declined; reproduced text after a composed gap is what
    // `reproduce` exists to prevent mid-construct.
    return reproduce(ctx, node);
  }
  // The two seams each `} else` creates, outside any span.
  for (const closed of closes.slice(0, links.length)) {
    const span = codeSpan(ctx.trivia, closed);
    if (
      span === null ||
      !nothingButWhitespaceBefore(ctx, span[1] + 1) ||
      !nothingButWhitespaceBefore(ctx, span[1] + 2)
    ) {
      return reproduce(ctx, node);
    }
  }
  const first = controlBlock(ctx, node, thenBlock, Construct.IF_BODY);
  if (first === null) {
    return reproduce(ctx, node);
  }
  if (links.length === 0) {
    return first;
  }
  const out: Layout[] = [first];
  for (const link of links) {
    out.push(afterTheBrace(ctx, 'else'));
    out.push(link);
  }
  return concat(out);
}

/**
 * `foreach (i : list) { … }`, `repeat (i : 4) { … }`, `while (x) { … }`.
 * `repeat { … } while (e);` declines: its block is mid-statement.
 */
function loop(ctx: BuildContext, node: CstNode): Layout {
  const body = bracedBody(node);
  if (body === null || hasATail(ctx, node, body)) {
    return reproduce(ctx, node);
  }
  const construct = LOOP_RULES[node.ruleName];
  const laid = controlBlock(ctx, node, body, construct);
  if (laid === null) {
    return reproduce(ctx, node);
  }
  const branch = controlBranch(ctx, node, body, construct);
  return branch === null ? laid : oneLine(ctx, [branch], laid);
}

/**
 * Whether anything of `node`'s follows `body`'s closing brace -- the
 * repeat-while form. Asked about shape, not `TOK_WHILE`, which is also the
 * first token of `while (x) { … }`.
 */
function hasATail(ctx: TokenContext, node: CstNode, body: CstNode): boolean {
  const span = codeSpan(ctx.trivia, node);
  const bodySpan = codeSpan(ctx.trivia, body);
  return span === null || bodySpan === null || bodySpan[1] < span[1];
}

/**
 * The leaf statements, all one vocabulary and no layout.
 * `procedural_data_declaration` is registered in `stmts` instead -- it is a
 * field declaration in everything but name.
 */
const STATEMENT_RULES: readonly string[] = Object.freeze([
  'procedural_return_stmt',
  'procedural_assignment_stmt',
  'procedural_void_function_call_stmt',
  'procedural_break_stmt',
  'procedural_continue_stmt',
  'procedural_yield_stmt',
]);

/**
 * `function_decl` -- a prototype-only declaration *or* a definition.
 * pssparser factored the two into one rule with a trailing `;`-or-`{`
 * choice, so the choice is made here: a body means the block builder.
 */
function functionDecl(ctx: BuildContext, node: CstNode): Layout {
  return braces(node) !== null ? proceduralFunction(ctx, node) : declaration(ctx, node);
}

/** Binds this module's builders. See `decls.register` on why a function. */
export function register(registry: RuleRegistry): void {
  registry.register('function_decl', functionDecl);
  registry.register('import_function', declaration);
  for (const ruleName of STATEMENT_RULES) {
    registry.register(ruleName, statement);
  }
  registry.register('procedural_match_stmt', match);
  registry.register('procedural_match_choice', matchChoice);
  registry.register('exec_block', execBlock);
  registry.register('procedural_if_else_stmt', ifElse);
  for (const ruleName of Object.keys(LOOP_RULES)) {
    registry.register(ruleName, loop);
  }
}
