/**
 * Tier 1 -- declarations and their bodies (`P3-2`).
 *
 * Ported from pssfmt `rules/decls.py`. `package`, `component`, `action`,
 * `struct` (all five kinds), `extend`, `enum`, `import` and the compilation
 * unit. Decides structure only:
 *
 * - `{` attaches to the opening line, one space before it.
 * - A non-empty body breaks, one member per line, indented by
 *   `style.indentFor()`; `}` returns to the construct's column.
 * - An empty body stays flat: `buffer b {}`.
 * - Blank lines between members are preserved, clamped to `maxBlankLines`.
 * - Nothing is reordered.
 *
 * Members are built by their own rule or reproduced (re-anchored, otherwise
 * untouched). An own-line comment above a member is emitted with it; a
 * trailing comment is appended here, so `} // end of c` survives.
 */

import type { CstNode, Token } from '../Cst.js';
import {
  ALIGN_MARK,
  EMPTY,
  PAD_MARK,
  AlignMode,
  Align,
  Concat,
  Fill,
  Group,
  IfBreak,
  Indent,
  Text,
  Verbatim,
  columnStop,
  concat,
  group,
  indent,
  text,
  type Layout,
} from '../layout/index.js';
import { Construct, SemicolonMode, Site } from '../Style.js';
import { codeSpan, hardline, reindentedLayout, spanText, spanTokens, verbatimLayout } from './emit.js';
import { sitesFor, wrapFor } from './exprs.js';
import {
  WORD,
  emitSpan,
  flatWidth,
  floorGap,
  type Separate,
  type TokenContext,
  type Vocabulary,
  type Wrap,
} from './tokens.js';
import type { BuildContext, RuleRegistry } from './index.js';

/** `struct_kind`'s five spellings, each its own `Construct`. */
const OBJECT_KINDS: Readonly<Record<string, Construct>> = {
  TOK_STRUCT: Construct.STRUCT_BODY,
  TOK_BUFFER: Construct.BUFFER_BODY,
  TOK_STREAM: Construct.STREAM_BODY,
  TOK_STATE: Construct.STATE_BODY,
  TOK_RESOURCE: Construct.RESOURCE_BODY,
};

/**
 * Wrapper rules between a body and its items: no text of their own, looked
 * *through* rather than registered (a passthrough builder would emit the
 * member's trivia a second time).
 */
const PASSTHROUGH: ReadonlySet<string> = new Set([
  'portable_stimulus_description',
  'package_body_item_ann',
  'package_body_item',
  'component_body_item_ann',
  'component_body_item',
  'action_body_item_ann',
  'action_body_item',
  'struct_body_item',
  // `P3-5`: constraint wrappers.
  'constraint_body_item',
  'constraint_set',
  'default_constraint_item',
  // `P3-6`: activity statement wrappers. A labelled statement has a bearing
  // `:` and so stops the walk.
  'activity_stmt_ann',
  'activity_stmt',
  'activity_labeled_stmt',
  'labeled_activity_stmt',
  // A plain `select` branch; a guarded/weighted one has bearing tokens.
  'select_branch',
  'activity_action_traversal_stmt',
  // `P3-11b`: function body members. A lone `;` has no rule child and stops.
  'procedural_stmt',
  // `P3-8a`: the exec wrappers.
  'exec_block_stmt',
  'exec_stmt',
]);

/**
 * What a declaration header may contain to be written token by token
 * (`P3-2b`). Closed: `TOK_COLON` is inheritance unconditionally only because
 * no span of these tokens can contain a `[` or a case. `<`/`>` are `WORD`;
 * their sites come from the tree via `sitesBefore` (`P3-7`).
 */
const HEADER_VOCABULARY: Vocabulary = Object.freeze({
  TOK_PACKAGE: WORD,
  TOK_COMPONENT: WORD,
  TOK_ACTION: WORD,
  TOK_STRUCT: WORD,
  TOK_BUFFER: WORD,
  TOK_STREAM: WORD,
  TOK_STATE: WORD,
  TOK_RESOURCE: WORD,
  TOK_PURE: WORD,
  TOK_CONSTRAINT: WORD,
  TOK_DYNAMIC: WORD,
  TOK_EXTEND: WORD,
  TOK_DOUBLE_COLON: Site.SCOPE_RESOLUTION,
  ID: WORD,
  ESCAPED_ID: WORD,
  TOK_COLON: Site.COLON_INHERITANCE,
  TOK_LCBRACE: Site.BRACE_OPEN,
  TOK_LT: WORD,
  TOK_GT: WORD,
  TOK_COMMA: Site.COMMA,
  // Template parameter declarations (`S-7`); a bound `:` is the same site.
  TOK_TYPE: WORD,
  TOK_MONITOR: WORD,
  TOK_NUMERIC: WORD,
  TOK_SINGLE_EQ: Site.ASSIGN,
  // Template argument literals and scalar types. `[`/`]` deliberately absent
  // (`P3-7a`): they would make a bit-slice colon reachable.
  DEC_LITERAL: WORD,
  HEX_LITERAL: WORD,
  OCT_LITERAL: WORD,
  BIN_LITERAL: WORD,
  TOK_TRUE: WORD,
  TOK_FALSE: WORD,
  TOK_BIT: WORD,
  TOK_INT: WORD,
  TOK_BOOL: WORD,
  TOK_STRING: WORD,
  TOK_FLOAT32: WORD,
  TOK_FLOAT64: WORD,
  TOK_CHANDLE: WORD,
});

/** `import pkg::*;` -- `*` is a wildcard here, so word-class, not a site. */
const IMPORT_VOCABULARY: Vocabulary = Object.freeze({
  TOK_IMPORT: WORD,
  ID: WORD,
  ESCAPED_ID: WORD,
  TOK_DOUBLE_COLON: Site.SCOPE_RESOLUTION,
  TOK_ASTERISK: WORD,
  TOK_SEMICOLON: Site.SEMICOLON,
});

/** "Do not touch this", distinct from `null` ("there is none"). */
export const BAIL: unique symbol = Symbol('BAIL');
export type Bail = typeof BAIL;

/** A member of a body, with the vertical space the author left above it. */
export interface Member {
  readonly blanksBefore: number;
  readonly layout: Layout;
}

/** What sits between the previous member and this one's first code token. */
interface Leading {
  readonly blanksBefore: number;
  readonly comments: Layout | null;
  readonly blanksAfter: number;
}

/** Whether a run can be discarded (a lexical error token would be lost). */
function onlyWhitespace(tokens: readonly { readonly text: string }[]): boolean {
  return tokens.every((tok) => tok.text.trim() === '');
}

function terminalType(node: CstNode | null | undefined): string | null {
  if (node === null || node === undefined || node.isRule || node.token === undefined) {
    return null;
  }
  return node.token.typeName;
}

/** Child positions of the body's first `{` and last `}`. */
export function braces(node: CstNode): [number, number] | null {
  let openAt: number | null = null;
  let closeAt: number | null = null;
  node.children.forEach((child, i) => {
    const kind = terminalType(child);
    if (kind === 'TOK_LCBRACE' && openAt === null) {
      openAt = i;
    } else if (kind === 'TOK_RCBRACE') {
      closeAt = i;
    }
  });
  if (openAt === null || closeAt === null || closeAt < openAt) {
    return null;
  }
  return [openAt, closeAt];
}

/** Empty lines between `tok` and the last content above it, by line numbers. */
function blankLinesBefore(ctx: TokenContext, tok: Token): number {
  const stream = ctx.trivia.stream.tokens;
  let i = tok.index - 1;
  while (i >= 0 && stream[i].isTrivia && !stream[i].isComment) {
    i -= 1;
  }
  if (i < 0) {
    return 0;
  }
  const prev = stream[i];
  const newlines = prev.text.replace(/\n+$/, '').split('\n').length - 1;
  return Math.max(0, tok.line - (prev.line + newlines) - 1);
}

/** The comments in `lead` from `start` on, as a re-anchorable block. */
function commentRun(lead: readonly Token[], start: number): Layout {
  const run = lead.slice(start);
  const body = run.map((tok) => tok.text).join('').trimEnd();
  return reindentedLayout(run, body, lead[start].col);
}

/** `null` when the run holds something this module must not discard. */
function leading(ctx: TokenContext, tokenIndex: number): Leading | null {
  const entry = ctx.trivia.of(tokenIndex);
  const lead = entry.rawLeading;
  const start = lead.findIndex((tok) => tok.isComment);
  if (start < 0) {
    if (!onlyWhitespace(lead)) {
      return null;
    }
    return { blanksBefore: blankLinesBefore(ctx, entry.token as Token), comments: null, blanksAfter: 0 };
  }
  if (!onlyWhitespace(lead.slice(0, start))) {
    return null;
  }
  return {
    blanksBefore: blankLinesBefore(ctx, lead[start]),
    comments: commentRun(lead, start),
    blanksAfter: blankLinesBefore(ctx, entry.token as Token),
  };
}

/**
 * A same-line comment hanging off `tokenIndex`, behind a column stop with the
 * author's own gap (so the alignment pass can `infer`).
 */
export function trailing(ctx: TokenContext, tokenIndex: number): Layout | null | Bail {
  const run = ctx.trivia.of(tokenIndex).rawTrailing;
  if (!run.some((tok) => tok.isComment)) {
    return onlyWhitespace(run) ? null : BAIL;
  }
  const body = run
    .map((tok) => tok.text)
    .join('')
    .trimEnd();
  if (body.includes('\n')) {
    return BAIL;
  }
  const stripped = body.replace(/^[ \t]+/, '');
  const gap = body.length - stripped.length;
  if (body.slice(0, gap).includes('\t')) {
    // Re-anchoring a tab means guessing a tab width. Reproduced as written.
    return text(body);
  }
  const preserve = ctx.style.alignment === AlignMode.PRESERVE;
  return text(
    columnStop(Math.max(gap, 1), ctx.style.spacesBeforeTrailingComment, { measured: preserve }) + stripped,
  );
}

/** Looks through the grammar's wrapper rules to the declaration inside. */
export function effective(node: CstNode): CstNode {
  while (node.isRule && PASSTHROUGH.has(node.ruleName)) {
    const rules = node.children.filter((c) => c.isRule);
    const bearing = node.children.some((c) => !c.isRule && c.token !== undefined);
    if (rules.length !== 1 || bearing) {
      // An annotation, or other text of its own: looking through would drop it.
      return node;
    }
    node = rules[0];
  }
  return node;
}

/**
 * `node` as written, **without** the trivia its parent already emitted. Not
 * `BuildContext.verbatim`: inside a body the enclosing rule has written the
 * leading trivia as an indent and a blank-line count already.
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

/** The member itself: its own rule if it has one, reproduced if not. */
function memberBody(ctx: BuildContext, node: CstNode): Layout {
  const inner = effective(node);
  if (!inner.isError && inner.isRule && ctx.registry.get(inner.ruleName) !== undefined) {
    return ctx.build(inner);
  }
  return reproduce(ctx, node);
}

/**
 * One member of a body, with its comments. `terminator` writes a `;` between
 * the member and its trailing comment (`SemicolonMode.REQUIRE`).
 */
function member(ctx: BuildContext, node: CstNode, terminator = false): Member | null {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return null;
  }
  const [first, last] = span;
  const lead = leading(ctx, ctx.trivia.codeIndices[first]);
  if (lead === null) {
    return null;
  }
  const parts: Layout[] = [];
  if (lead.comments !== null) {
    parts.push(lead.comments, hardline(lead.blanksAfter));
  }
  parts.push(memberBody(ctx, node));
  if (terminator) {
    // Only after a `}`, which cannot swallow what follows: no lexical floor.
    parts.push(text(';'));
  }
  const tail = trailing(ctx, ctx.trivia.codeIndices[last]);
  if (tail === BAIL) {
    return null;
  }
  if (tail !== null) {
    parts.push(tail);
  }
  return { blanksBefore: lead.blanksBefore, layout: concat(parts) };
}

/** Comments with nothing after them but the closing brace. */
function dangling(ctx: TokenContext, closeIndex: number): Member | null | Bail {
  const lead = ctx.trivia.of(closeIndex).rawLeading;
  const start = lead.findIndex((tok) => tok.isComment);
  if (start < 0) {
    return onlyWhitespace(lead) ? null : BAIL;
  }
  if (!onlyWhitespace(lead.slice(0, start))) {
    return BAIL;
  }
  return { blanksBefore: blankLinesBefore(ctx, lead[start]), layout: commentRun(lead, start) };
}

/** Members one per line, blank lines clamped; `leadBreak` breaks before the first. */
function stack(ctx: TokenContext, members: readonly Member[], leadBreak: boolean): Layout {
  const limit = ctx.style.maxBlankLines;
  const parts: Layout[] = [];
  members.forEach((m, i) => {
    if (i > 0 || leadBreak) {
      parts.push(hardline(Math.min(m.blanksBefore, limit)));
    }
    parts.push(m.layout);
  });
  return concat(parts);
}

/**
 * Whether `spans` cover `first..last` exactly, in order, with no gap -- a
 * code token between members would otherwise silently vanish (`T-19`).
 */
export function tiles(spans: readonly (readonly [number, number])[], first: number, last: number): boolean {
  if (spans.length === 0) {
    return first > last;
  }
  if (spans[0][0] !== first || spans[spans.length - 1][1] !== last) {
    return false;
  }
  for (let i = 1; i < spans.length; i++) {
    if (spans[i][0] !== spans[i - 1][1] + 1) return false;
  }
  return true;
}

/**
 * Rules after which a sibling `;` is decoration: every alternative ends in its
 * own `;` or `}`. Derived from the grammar by `tools/semicolon_survey.py`.
 */
export const SELF_TERMINATING: ReadonlySet<string> = new Set([
  'abstract_action_declaration',
  'abstract_monitor_declaration',
  'action_declaration',
  'action_field_declaration',
  'action_handle_declaration',
  'action_initializer_list',
  'activity_atomic_block_stmt',
  'activity_bind_stmt',
  'activity_data_field',
  'activity_declaration',
  'activity_match_stmt',
  'activity_parallel_stmt',
  'activity_schedule_stmt',
  'activity_scheduling_constraint',
  'activity_select_stmt',
  'activity_sequence_block_stmt',
  'activity_super_stmt',
  'aggregate_literal',
  'annotation_attr_field',
  'annotation_declaration',
  'annotation_params_list',
  'attr_field',
  'bins_or_empty',
  'compile_assert_stmt',
  'component_data_declaration',
  'component_declaration',
  'component_pool_declaration',
  'const_field_declaration',
  'constraint_block',
  'cover_stmt',
  'covergroup_coverpoint',
  'covergroup_coverpoint_binspec',
  'covergroup_coverpoint_body_item',
  'covergroup_cross',
  'covergroup_cross_binspec',
  'covergroup_cross_body_item',
  'covergroup_declaration',
  'covergroup_instantiation',
  'covergroup_option',
  'covergroup_options_or_empty',
  'covergroup_type_instantiation',
  'coverpoint_bins',
  'cross_item_or_null',
  'data_declaration',
  'default_constraint',
  'default_constraint_item',
  'default_disable_constraint',
  'dist_directive',
  'empty_aggregate_literal',
  'enum_declaration',
  'exec_block',
  'exec_block_stmt',
  'exec_super_stmt',
  'export_action',
  'export_function',
  'expression_constraint_item',
  'extend_stmt',
  'flow_ref_field_declaration',
  'function_decl',
  'generic_constraint_value',
  'import_class_decl',
  'import_class_function_decl',
  'import_function',
  'import_stmt',
  'inline_covergroup',
  'instance_override',
  'map_literal',
  'monitor_activity_concat_stmt',
  'monitor_activity_declaration',
  'monitor_activity_overlap_stmt',
  'monitor_activity_schedule_stmt',
  'monitor_activity_select_stmt',
  'monitor_activity_sequence_block_stmt',
  'monitor_constraint_block',
  'monitor_declaration',
  'monitor_field_declaration',
  'object_bind_stmt',
  'object_ref_field_declaration',
  'override_action_declaration',
  'override_declaration',
  'package_declaration',
  'procedural_assignment_stmt',
  'procedural_break_stmt',
  'procedural_continue_stmt',
  'procedural_data_declaration',
  'procedural_match_stmt',
  'procedural_return_stmt',
  'procedural_sequence_block_stmt',
  'procedural_void_function_call_stmt',
  'procedural_yield_stmt',
  'pyimport_from_module',
  'pyimport_single_module',
  'pyimport_stmt',
  'resource_ref_field_declaration',
  'soft_constraint_item',
  'struct_declaration',
  'struct_literal',
  'symbol_call',
  'symbol_declaration',
  'target_code_exec_block',
  'target_file_exec_block',
  'target_template_function',
  'type_override',
  'typedef_declaration',
  'unique_constraint_item',
  'value_list_literal',
]);

/**
 * Rules admitting a bare `;` alternative -- the only places `REQUIRE` may
 * write one. Derived by `tools/semicolon_survey.py --empty-items`.
 */
export const PERMITS_EMPTY_ITEM: ReadonlySet<string> = new Set([
  'action_body_item',
  'activity_stmt',
  'annotation_body_item',
  'bins_or_empty',
  'component_body_item',
  'constraint_body_item',
  'covergroup_body_item',
  'covergroup_options_or_empty',
  'cross_item_or_null',
  'exec_block_stmt',
  'inline_constraints_or_empty',
  'monitor_activity_stmt',
  'monitor_body_item',
  'monitor_constraint_body_item',
  'override_stmt',
  'package_body_item',
  'procedural_randomization_term',
  'procedural_stmt',
  'struct_body_item',
]);

type Span = readonly [number, number];

/** Whether `span` is a lone `;` on the same line closing the member before it. */
export function isTrailingSemicolon(ctx: TokenContext, span: Span, prev: Span | null): boolean {
  if (prev === null || span[0] !== span[1]) {
    return false;
  }
  const code = ctx.trivia.codeIndices;
  const tok = ctx.trivia.of(code[span[0]]).token as Token;
  if (tok.text !== ';') {
    return false;
  }
  const prevEntry = ctx.trivia.of(code[prev[1]]);
  if (prevEntry.rawTrailing.some((t) => t.isComment)) {
    return false;
  }
  return tok.line === (prevEntry.token as Token).line;
}

/** Code positions `first..last` as one byte-for-byte block (`P3-9`). */
function hatched(ctx: TokenContext, first: number, last: number): Member | null {
  const trivia = ctx.trivia;
  const lead = leading(ctx, trivia.codeIndices[first]);
  if (lead === null) {
    return null;
  }
  const parts: Layout[] = [];
  if (lead.comments !== null) {
    parts.push(lead.comments, hardline(lead.blanksAfter));
  }
  parts.push(verbatimLayout(spanText(trivia, first, last, { leading: false, trailing: false })));
  const tail = trailing(ctx, trivia.codeIndices[last]);
  if (tail === BAIL) {
    return null;
  }
  if (tail !== null) {
    parts.push(tail);
  }
  return { blanksBefore: lead.blanksBefore, layout: concat(parts) };
}

/** Writes the code token at `at` tight onto the end of the previous member. */
function mergeTerminal(ctx: TokenContext, members: Member[], spans: [number, number][], at: number): boolean {
  const code = ctx.trivia.codeIndices;
  const tail = trailing(ctx, code[at]);
  if (tail === BAIL) {
    return false;
  }
  const token = ctx.trivia.of(code[at]).token as Token;
  const prevLast = ctx.trivia.of(code[spans[spans.length - 1][1]]).token as Token;
  const lastMember = members[members.length - 1];
  const parts: Layout[] = [lastMember.layout, text(' '.repeat(floorGap(0, prevLast, token)) + token.text)];
  if (tail !== null) {
    parts.push(tail);
  }
  members[members.length - 1] = { blanksBefore: lastMember.blanksBefore, layout: concat(parts) };
  spans[spans.length - 1] = [spans[spans.length - 1][0], at];
  return true;
}

/** Deletes the code token at `at`, keeping its trailing comment. */
function dropTerminal(ctx: TokenContext, members: Member[], spans: [number, number][], at: number): boolean {
  const tail = trailing(ctx, ctx.trivia.codeIndices[at]);
  if (tail === BAIL) {
    return false;
  }
  if (tail !== null) {
    const lastMember = members[members.length - 1];
    members[members.length - 1] = {
      blanksBefore: lastMember.blanksBefore,
      layout: concat([lastMember.layout, tail]),
    };
  }
  spans[spans.length - 1] = [spans[spans.length - 1][0], at];
  return true;
}

/**
 * Disposes of the optional `;` at `at`: dropped under `omit` when the
 * previous member self-terminates and really ended in `;`/`}` (error recovery
 * can truncate it), merged onto the line above otherwise.
 */
function semicolonMember(
  ctx: TokenContext,
  members: Member[],
  spans: [number, number][],
  at: number,
  construct: Construct | null,
  prevRule: string | null,
): boolean {
  if (
    construct !== null &&
    prevRule !== null &&
    SELF_TERMINATING.has(prevRule) &&
    endsWithATerminator(ctx, spans[spans.length - 1]) &&
    ctx.style.optionalSemicolonFor(construct) === SemicolonMode.OMIT &&
    dropTerminal(ctx, members, spans, at)
  ) {
    return true;
  }
  return mergeTerminal(ctx, members, spans, at);
}

function endsWithATerminator(ctx: TokenContext, span: Span): boolean {
  const last = ctx.trivia.of(ctx.trivia.codeIndices[span[1]]).token as Token;
  return last.text === ';' || last.text === '}';
}

/** Whether the wrapper chain above this member admits a bare `;` beside it. */
function permitsANullItem(node: CstNode, inner: CstNode): boolean {
  for (;;) {
    if (node.isRule && PERMITS_EMPTY_ITEM.has(node.ruleName)) {
      return true;
    }
    if (node === inner || !node.isRule || !PASSTHROUGH.has(node.ruleName)) {
      return false;
    }
    const rules = node.children.filter((c) => c.isRule);
    if (rules.length !== 1) {
      return false;
    }
    node = rules[0];
  }
}

/**
 * Whether `require` should write a `;` after this member: clean parse,
 * `require` style, self-terminating rule ending in `}`, and a grammar that
 * admits an empty item here. Insertion needs the whole file parsed.
 */
function wantsATerminator(
  ctx: BuildContext,
  node: CstNode,
  inner: CstNode,
  span: Span,
  construct: Construct | null,
): boolean {
  return (
    ctx.parsedCleanly &&
    construct !== null &&
    ctx.style.optionalSemicolonFor(construct) === SemicolonMode.REQUIRE &&
    inner.isRule &&
    !inner.isError &&
    SELF_TERMINATING.has(inner.ruleName) &&
    (ctx.trivia.of(ctx.trivia.codeIndices[span[1]]).token as Token).text === '}' &&
    permitsANullItem(node, inner)
  );
}

/** Whether the member at `index` is already followed by its optional `;`. */
function alreadyTerminated(ctx: TokenContext, children: readonly CstNode[], index: number, span: Span): boolean {
  for (const later of children.slice(index + 1)) {
    if (!later.isRule) {
      return false;
    }
    const nxt = codeSpan(ctx.trivia, later);
    if (nxt === null) {
      continue;
    }
    return isTrailingSemicolon(ctx, nxt, span);
  }
  return false;
}

/**
 * Members and their spans, or `null` if this body should not be touched. The
 * one place members are gathered, so escape hatches (`P3-9`) are checked
 * here; consecutive members in one hatch are reproduced as one block.
 */
export function collect(
  ctx: BuildContext,
  childrenIn: Iterable<CstNode>,
  separator: string | null = null,
  construct: Construct | null = null,
): [Member[], [number, number][]] | null {
  const members: Member[] = [];
  const spans: [number, number][] = [];
  // Identity of the hatch the previous member belonged to, if any.
  let hatch: number | string | null = null;
  // Rule of the member a trailing `;` would attach to; `null` keeps the `;`.
  let prevRule: string | null = null;
  const children = [...childrenIn];
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    if (!child.isRule) {
      // A terminal at member level: only the declared separator (an enum's
      // `,`) is accepted, joining the member before it.
      if (separator !== null && child.token !== undefined && child.token.typeName === separator && spans.length > 0) {
        const at = ctx.trivia.positionOf(child.tokenIndex);
        if (!mergeTerminal(ctx, members, spans, at)) {
          return null;
        }
        continue;
      }
      return null;
    }
    const span = codeSpan(ctx.trivia, child);
    if (span === null) {
      continue;
    }
    // Before the semicolon merge, so a hatched `;` is copied with its member.
    const covering = ctx.hatches.regionOf(span[0], span[1]);
    if (covering !== null) {
      let start = span[0];
      if (covering === hatch) {
        start = (spans.pop() as [number, number])[0];
        members.pop();
      }
      const built = hatched(ctx, start, span[1]);
      if (built === null) {
        return null;
      }
      members.push(built);
      spans.push([start, span[1]]);
      hatch = covering;
      prevRule = null;
      continue;
    }
    if (isTrailingSemicolon(ctx, span, spans.length > 0 ? spans[spans.length - 1] : null)) {
      if (!semicolonMember(ctx, members, spans, span[0], construct, prevRule)) {
        return null;
      }
      continue;
    }
    // The grammar shape of the member; an error node's name is not trusted.
    const inner = effective(child);
    const built = member(
      ctx,
      child,
      wantsATerminator(ctx, child, inner, span, construct) && !alreadyTerminated(ctx, children, index, span),
    );
    if (built === null) {
      return null;
    }
    members.push(built);
    spans.push(span);
    prevRule = inner.isRule && !inner.isError ? inner.ruleName : null;
  }
  return [members, spans];
}

/** The body's members, or `null` if this body should not be touched. */
function membersOf(
  ctx: BuildContext,
  node: CstNode,
  openAt: number,
  closeAt: number,
  separator: string | null = null,
  construct: Construct | null = null,
): Member[] | null {
  const openPos = ctx.trivia.positionOf(node.children[openAt].tokenIndex);
  const closePos = ctx.trivia.positionOf(node.children[closeAt].tokenIndex);
  const collected = collect(ctx, node.children.slice(openAt + 1, closeAt), separator, construct);
  if (collected === null) {
    return null;
  }
  const [members, spans] = collected;
  if (!tiles(spans, openPos + 1, closePos - 1)) {
    return null;
  }
  const dang = dangling(ctx, node.children[closeAt].tokenIndex);
  if (dang === BAIL) {
    return null;
  }
  if (dang !== null) {
    members.push(dang);
  }
  return members;
}

/**
 * Tree-decided sites for every rule child of `node` starting before `last`
 * (the `{` position), or `null` to decline the header. Children are asked one
 * at a time so nothing in the body can refuse the header; `>=` because a
 * child owning the braces starts exactly at `last`.
 */
export function sitesBefore(ctx: TokenContext, node: CstNode, last: number): Map<number, Site> | null {
  const sites = new Map<number, Site>();
  for (const child of node.children) {
    if (!child.isRule) {
      continue;
    }
    const span = codeSpan(ctx.trivia, child);
    if (span === null || span[0] >= last) {
      continue;
    }
    const found = sitesFor(ctx, child);
    if (found === null) {
      return null;
    }
    for (const [k, v] of found) sites.set(k, v);
  }
  return sites;
}

/** Whether the author wrote code positions `first..last` across lines. */
function spansLines(ctx: TokenContext, first: number, last: number): boolean {
  const code = ctx.trivia.codeIndices;
  if (first > last || last >= code.length) {
    return false;
  }
  return (ctx.trivia.of(code[first]).token as Token).line !== (ctx.trivia.of(code[last]).token as Token).line;
}

/** The parts of `header`/`block` a caller may supply. */
export interface HeaderOptions {
  /** Header vocabulary; absent means the declaration one (sites from the tree). */
  vocabulary?: Vocabulary | null;
  /** With `vocabulary`: tree sites, `null`/absent declines the header. */
  sites?: ReadonlyMap<number, Site> | null;
  separate?: Separate;
  wrap?: Wrap | null;
}

/**
 * Everything up to and including `{`: written token by token when the header
 * fits the vocabulary, otherwise reproduced with only the gap before `{`
 * normalised (`Site.BRACE_OPEN`).
 */
export function header(ctx: TokenContext, node: CstNode, openChild: CstNode, options: HeaderOptions = {}): Layout {
  const trivia = ctx.trivia;
  const span = codeSpan(trivia, node);
  const bracePos = trivia.positionOf(openChild.tokenIndex);
  if (span === null || bracePos <= span[0]) {
    return text('{');
  }
  const first = span[0];

  let vocabulary = options.vocabulary ?? null;
  let sites = options.sites ?? null;
  let wrap = options.wrap ?? null;
  if (vocabulary === null) {
    vocabulary = HEADER_VOCABULARY;
    sites = sitesBefore(ctx, node, bracePos);
    // `S-16`/`S-7`: a template parameter list may break; bounded by the brace.
    wrap = wrapFor(ctx, node, bracePos);
  }

  let emitted =
    sites === null
      ? null
      : emitSpan(ctx, first, bracePos, vocabulary, { separate: options.separate, sitesAt: sites, wrap });

  const origin = (trivia.of(trivia.codeIndices[first]).token as Token).col;
  if (
    emitted !== null &&
    wrap === null &&
    spansLines(ctx, first, bracePos) &&
    origin + flatWidth(emitted) > ctx.style.printWidth
  ) {
    // `S-17`: join a wrapped header only where the joined line fits.
    emitted = null;
  }
  if (emitted !== null) {
    return emitted;
  }

  const braceLead = trivia.of(openChild.tokenIndex).rawLeading;
  if (!onlyWhitespace(braceLead)) {
    return reindentedLayout(
      spanTokens(trivia, first, bracePos, { leading: false }),
      spanText(trivia, first, bracePos, { leading: false }),
      origin,
    );
  }
  const head = spanText(trivia, first, bracePos - 1, { leading: false });
  const tokens = spanTokens(trivia, first, bracePos - 1, { leading: false });
  // The lexical floor still applies to the brace (`\esc{` would merge, P3-10).
  const last = trivia.of(trivia.codeIndices[bracePos - 1]).token as Token;
  const brace = trivia.of(openChild.tokenIndex).token as Token;
  const gap = ' '.repeat(floorGap(ctx.style.gap(null, Site.BRACE_OPEN), last, brace));
  return concat([reindentedLayout(tokens, head, origin), text(gap + '{')]);
}

/** `block`'s optional parameters. */
export interface BlockOptions extends HeaderOptions {
  /** The node holding the braces, where that is not `node` itself. */
  body?: CstNode;
  /** The member separator the parent owns (an enum's `TOK_COMMA`). */
  separator?: string | null;
  /** Emitted right after `}`, on the same line (`} else {`, `} while (x);`). */
  tail?: Layout | null;
}

/** A braced declaration: header, indented members, closing brace, tail. */
export function block(ctx: BuildContext, node: CstNode, construct: Construct, options: BlockOptions = {}): Layout {
  const body = options.body ?? node;
  const br = braces(body);
  if (br === null) {
    return reproduce(ctx, node);
  }
  const [openAt, closeAt] = br;

  const members = membersOf(ctx, body, openAt, closeAt, options.separator ?? null, construct);
  if (members === null) {
    return reproduce(ctx, node);
  }

  // A same-line comment after `{` is trailing trivia on the brace itself.
  const opener = trailing(ctx, body.children[openAt].tokenIndex);
  if (opener === BAIL) {
    return reproduce(ctx, node);
  }

  const parts: Layout[] = [header(ctx, node, body.children[openAt], options)];
  if (opener !== null) {
    parts.push(opener);
  }
  if (members.length > 0) {
    // A blank line before `}` is kept, clamped (`S-4` was reverted).
    const closeToken = ctx.trivia.of(body.children[closeAt].tokenIndex).token as Token;
    const blanks = blankLinesBefore(ctx, closeToken);
    parts.push(indent(stack(ctx, members, true), ctx.style.indentFor(construct)));
    parts.push(hardline(Math.min(blanks, ctx.style.maxBlankLines)));
  } else if (opener !== null) {
    // `{ // note` then `}`: the comment ends the line.
    parts.push(hardline(0));
  }
  parts.push(text('}'));
  if (options.tail !== undefined && options.tail !== null) {
    parts.push(options.tail);
  }
  return concat(parts);
}

/**
 * One braced branch of a control statement, for `oneLine`. `node` is what
 * the header is read from, `body` holds the braces, `elsePos` is the code
 * position of the introducing `else` (absent for the first branch).
 */
export interface Branch {
  readonly node: CstNode;
  readonly body: CstNode;
  readonly construct: Construct;
  readonly vocabulary?: Vocabulary | null;
  readonly sites?: ReadonlyMap<number, Site> | null;
  readonly elsePos?: number | null;
}

/** Whether a comment sits between code positions `first` and `last` (exclusive of the ends' outer runs). */
function commentInside(ctx: TokenContext, first: number, last: number): boolean {
  const code = ctx.trivia.codeIndices;
  for (let pos = first; pos <= last; pos++) {
    const entry = ctx.trivia.of(code[pos]);
    if (pos > first && entry.rawLeading.some((t) => t.isComment)) return true;
    if (pos < last && entry.rawTrailing.some((t) => t.isComment)) return true;
  }
  return false;
}

function lineOf(ctx: TokenContext, pos: number): number {
  return (ctx.trivia.of(ctx.trivia.codeIndices[pos]).token as Token).line;
}

function colOf(ctx: TokenContext, pos: number): number {
  return (ctx.trivia.of(ctx.trivia.codeIndices[pos]).token as Token).col;
}

/** `if (x)` and the brace, with `pad` extra columns before the brace; `null` declines. */
function inlineHeader(ctx: TokenContext, branch: Branch, openChild: CstNode, pad: number): Layout | null {
  const trivia = ctx.trivia;
  const bracePos = trivia.positionOf(openChild.tokenIndex);
  const span = codeSpan(trivia, branch.node);
  if (span === null) {
    return null;
  }
  if (span[0] >= bracePos) {
    return text(' '.repeat(pad) + '{');
  }
  if (branch.vocabulary === undefined || branch.vocabulary === null) {
    return null;
  }
  const emitted = emitSpan(ctx, span[0], bracePos - 1, branch.vocabulary, {
    sitesAt: branch.sites ?? undefined,
  });
  if (emitted === null) {
    return null;
  }
  const last = trivia.of(trivia.codeIndices[bracePos - 1]).token as Token;
  const brace = trivia.of(openChild.tokenIndex).token as Token;
  const gap = floorGap(ctx.style.gap(null, Site.BRACE_OPEN), last, brace);
  return concat([emitted, text(' '.repeat(gap + pad) + '{')]);
}

/** `layout` with every column stop resolved flush-left. */
function flush(layout: Layout): Layout {
  if (layout instanceof Text) {
    if (layout.value.includes(ALIGN_MARK) || layout.value.includes(PAD_MARK)) {
      return text(layout.value.split(ALIGN_MARK).join('').split(PAD_MARK).join(''));
    }
    return layout;
  }
  if (layout instanceof Concat) return new Concat(layout.parts.map(flush));
  if (layout instanceof Fill) return new Fill(layout.parts.map(flush));
  if (layout instanceof Group) return new Group(flush(layout.contents), layout.shouldBreak, layout.id);
  if (layout instanceof Indent) return new Indent(flush(layout.contents), layout.width);
  if (layout instanceof Align) return new Align(flush(layout.contents), layout.offset);
  if (layout instanceof IfBreak) {
    return new IfBreak(flush(layout.breakContents), flush(layout.flatContents), layout.groupId);
  }
  return layout;
}

interface Row {
  readonly newLine: boolean;
  readonly openChild: CstNode;
  readonly closePos: number;
  readonly member: Layout;
  tail: Layout | null;
}

/**
 * `opened`, or the statement kept on one line per branch where the author
 * wrote each branch (header, `{`, one statement, `}`) on one source line with
 * no comment inside. All or nothing; opens out if any line passes
 * `printWidth`. `else` stays where the author put it.
 */
export function oneLine(ctx: BuildContext, branches: readonly Branch[], opened: Layout): Layout {
  if (opened instanceof Verbatim) {
    return opened;
  }
  const rows: Row[] = [];
  let prevClose: number | null = null;
  for (const branch of branches) {
    const br = braces(branch.body);
    if (br === null) {
      return opened;
    }
    const [openAt, closeAt] = br;
    const span = codeSpan(ctx.trivia, branch.node);
    if (span === null) {
      return opened;
    }
    const start = branch.elsePos ?? span[0];
    const closePos = ctx.trivia.positionOf(branch.body.children[closeAt].tokenIndex);
    if (lineOf(ctx, start) !== lineOf(ctx, closePos) || commentInside(ctx, start, closePos)) {
      return opened;
    }
    const newLine = prevClose !== null && lineOf(ctx, start) !== lineOf(ctx, prevClose);
    if (prevClose !== null) {
      // A same-line comment on the previous `}` is that row's trailing comment.
      if (ctx.trivia.of(ctx.trivia.codeIndices[start]).rawLeading.some((t) => t.isComment)) {
        return opened;
      }
      const tail = trailing(ctx, ctx.trivia.codeIndices[prevClose]);
      if (tail === BAIL || (tail !== null && !newLine)) {
        return opened;
      }
      if (tail !== null) {
        rows[rows.length - 1].tail = tail;
      }
    }
    const members = membersOf(ctx, branch.body, openAt, closeAt, null, branch.construct);
    if (members === null || members.length !== 1) {
      return opened;
    }
    rows.push({
      newLine,
      openChild: branch.body.children[openAt],
      closePos,
      member: flush(members[0].layout),
      tail: null,
    });
    prevClose = closePos;
  }

  const keyword = 'else' + ' '.repeat(ctx.style.gap(null, Site.BLOCK_TAIL));
  const cuddle = ' '.repeat(ctx.style.gap(Site.BLOCK_TAIL, null));
  const lead = rows.map((_, i) => (i > 0 ? text(keyword) : EMPTY));

  // The brace column, kept only where the author lined the braces up.
  let pads = rows.map(() => 0);
  const columns = new Set(rows.map((row) => colOf(ctx, ctx.trivia.positionOf(row.openChild.tokenIndex))));
  if (rows.length > 1 && rows.slice(1).every((row) => row.newLine) && columns.size === 1) {
    const headers = rows.map((row, i) => inlineHeader(ctx, branches[i], row.openChild, 0));
    if (headers.some((h) => h === null)) {
      return opened;
    }
    const widths = headers.map((h, i) => flatWidth(lead[i]) + flatWidth(h as Layout));
    const widest = Math.max(...widths);
    pads = widths.map((w) => widest - w);
  }

  const afterOpen = ' '.repeat(ctx.style.gap(Site.BRACE_OPEN, null));
  const beforeClose = ' '.repeat(ctx.style.gap(null, Site.BRACE_CLOSE));
  const lines: Layout[][] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const head = inlineHeader(ctx, branches[i], row.openChild, pads[i]);
    if (head === null) {
      return opened;
    }
    if (i === 0 || row.newLine) {
      lines.push([]);
    } else {
      lines[lines.length - 1].push(text(cuddle));
    }
    const line = lines[lines.length - 1];
    line.push(lead[i], head, text(afterOpen), row.member, text(beforeClose + '}'));
    if (row.tail !== null) {
      line.push(row.tail);
    }
  }

  const widths = lines.map((line) => line.reduce((sum, part) => sum + flatWidth(part), 0));
  const widest = Math.max(...widths);
  const parts: Layout[] = [...lines[0]];
  if (widest > widths[0]) {
    parts.push(text(' '.repeat(widest - widths[0])));
  }
  for (const line of lines.slice(1)) {
    parts.push(hardline());
    parts.push(...line);
  }
  return group(new IfBreak(opened, concat(parts)));
}

/**
 * `enum spi_mode_e : bit[2] { SPI_MODE_0 = 0, ... }` (`P3-12`). Separate from
 * the header vocabulary: its `[` would break that one's colon closure.
 */
const ENUM_VOCABULARY: Vocabulary = Object.freeze({
  TOK_ENUM: WORD,
  ID: WORD,
  ESCAPED_ID: WORD,
  TOK_COLON: Site.COLON_INHERITANCE,
  TOK_LCBRACE: Site.BRACE_OPEN,
  TOK_RCBRACE: Site.BRACE_CLOSE,
  TOK_COMMA: Site.COMMA,
  TOK_SINGLE_EQ: Site.ASSIGN,
  TOK_BIT: WORD,
  TOK_INT: WORD,
  DEC_LITERAL: WORD,
  HEX_LITERAL: WORD,
  OCT_LITERAL: WORD,
  BIN_LITERAL: WORD,
  TOK_LSBRACE: WORD,
  TOK_RSBRACE: WORD,
});

function enumItems(node: CstNode): CstNode[] {
  return node.children.filter((c) => c.isRule && c.ruleName === 'enum_item');
}

/** Whether any item is written `NAME = value`. */
function hasValues(node: CstNode): boolean {
  return enumItems(node).some((item) =>
    item.children.some((k) => !k.isRule && k.token !== undefined && k.token.typeName === 'TOK_SINGLE_EQ'),
  );
}

/** The gap before `=` in a hand-aligned enum: a column stop for `infer`. */
function enumColumnStop(ctx: TokenContext, node: CstNode): number[] {
  const code = ctx.trivia.codeIndices;
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return [];
  }
  for (let pos = span[0]; pos <= span[1]; pos++) {
    if (ctx.trivia.of(code[pos]).token?.typeName === 'TOK_SINGLE_EQ') {
      return [pos];
    }
  }
  return [];
}

/** `SPI_MODE_0 = 0` -- a name, optionally with a value. */
function enumItem(ctx: BuildContext, node: CstNode): Layout {
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return reproduce(ctx, node);
  }
  const emitted = emitSpan(ctx, span[0], span[1], ENUM_VOCABULARY, { markAt: enumColumnStop(ctx, node) });
  return emitted ?? reproduce(ctx, node);
}

/**
 * `enum e { A, B }` stays on one line; valued items (a table) or an interior
 * comment go one per line. Decided by shape, not width.
 */
function enumDecl(ctx: BuildContext, node: CstNode): Layout {
  const br = braces(node);
  if (br === null) {
    return reproduce(ctx, node);
  }
  const [openAt] = br;
  const span = codeSpan(ctx.trivia, node);
  if (span === null) {
    return reproduce(ctx, node);
  }
  const sites = (): Map<number, Site> | null => sitesBefore(ctx, node, bracePos(ctx, node, openAt));
  if (enumItems(node).length === 0) {
    // `enum e {}`: flat and tight, like every empty body here.
    return block(ctx, node, Construct.ENUM_BODY, { vocabulary: ENUM_VOCABULARY, sites: sites() });
  }
  if (!hasValues(node)) {
    const emitted = emitSpan(ctx, span[0], span[1], ENUM_VOCABULARY);
    if (emitted !== null) {
      return emitted;
    }
  }
  return block(ctx, node, Construct.ENUM_BODY, {
    vocabulary: ENUM_VOCABULARY,
    sites: sites(),
    separator: 'TOK_COMMA',
  });
}

function bracePos(ctx: TokenContext, node: CstNode, openAt: number): number {
  return ctx.trivia.positionOf(node.children[openAt].tokenIndex);
}

/** Which of the five `struct_kind` spellings this declaration uses. */
function structConstruct(node: CstNode): Construct {
  for (const child of node.children) {
    if (child.isRule && child.ruleName === 'struct_kind') {
      for (const term of terminals(child)) {
        const mapped = OBJECT_KINDS[(term.token as Token).typeName];
        if (mapped !== undefined) {
          return mapped;
        }
      }
    }
  }
  return Construct.STRUCT_BODY;
}

function* terminals(node: CstNode): Generator<CstNode> {
  const pending: CstNode[] = [node];
  while (pending.length > 0) {
    const cur = pending.pop() as CstNode;
    if (cur.isRule) {
      pending.push(...[...cur.children].reverse());
    } else if (cur.token !== undefined) {
      yield cur;
    }
  }
}

/** Binds this module's builders. A function rather than an import side effect. */
export function register(registry: RuleRegistry): void {
  // The file itself: a body with no braces and no indentation.
  registry.register('compilation_unit', (ctx, node) => {
    const collected = collect(
      ctx,
      node.children.filter((c) => c.isRule),
      null,
      Construct.PACKAGE_BODY,
    );
    if (collected === null) {
      return ctx.verbatim(node);
    }
    const [members, spans] = collected;
    if (members.length === 0 || !tiles(spans, 0, ctx.trivia.codeIndices.length - 1)) {
      // Top level: nothing above emitted the file's leading trivia.
      return ctx.verbatim(node);
    }
    return stack(ctx, members, false);
  });

  // `import pkg::*;`
  registry.register('import_stmt', (ctx, node) => {
    const span = codeSpan(ctx.trivia, node);
    if (span === null) {
      return reproduce(ctx, node);
    }
    return emitSpan(ctx, span[0], span[1], IMPORT_VOCABULARY) ?? reproduce(ctx, node);
  });

  registry.register('package_declaration', (ctx, node) => block(ctx, node, Construct.PACKAGE_BODY));
  registry.register('component_declaration', (ctx, node) => block(ctx, node, Construct.COMPONENT_BODY));
  registry.register('action_declaration', (ctx, node) => block(ctx, node, Construct.ACTION_BODY));
  registry.register('struct_declaration', (ctx, node) => block(ctx, node, structConstruct(node)));
  // `extend component spi_c { ... }` -- one Construct for all five spellings.
  registry.register('extend_stmt', (ctx, node) => block(ctx, node, Construct.EXTEND_BODY));
  registry.register('enum_declaration', enumDecl);
  registry.register('enum_item', enumItem);
}
