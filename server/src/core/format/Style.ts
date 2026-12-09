/**
 * The resolved style policy -- the seam every rule consults.
 *
 * Ported from pssfmt `style.py`. A rule never reads configuration and never
 * writes a whitespace constant: it asks this object, **per construct**, even
 * though v1 answers most questions with one global value. How many options are
 * exposed is reversible at any time; whether rules are written against a
 * policy at all is not.
 *
 * ## Two kinds of question, two keys
 *
 * - `Construct` -- a **node kind** (a component body, an argument list). It
 *   answers indentation, brace placement, alignment and break policy.
 * - `Site` -- a **token adjacency** (the gap around `::`, `,`, `=`). It
 *   answers spacing, and nothing else.
 *
 * Every accessor is total over its own key type: there is no
 * `indentFor(COMMA)` to answer wrongly, and no site without a measured default
 * (`DEFAULT_SPACING` is a `Record<Site, Spacing>`, so the compiler checks it).
 *
 * ## How gaps compose
 *
 * The whitespace between two adjacent tokens is `max(left.after,
 * right.before)` -- not the sum -- so composition is order-independent:
 * `x = -1` is `max(ASSIGN.after=1, UNARY.before=0)`. A single site therefore
 * cannot force tightness against a spaced neighbour; a two-token operator gets
 * **two** sites (`SHIFT_RIGHT_OPEN`/`CLOSE`) and the pair says what neither can
 * alone.
 *
 * ## Where the defaults come from
 *
 * Every default is a measured value or an explicitly *argued* one; the
 * evidence is pssfmt's `docs/style.rst` and `tools/style_survey.py`. Do not
 * change a default here without changing that page.
 */

import type { LineEnding as FinishLineEnding } from './Finish.js';
import { AlignMode, GroupBoundary } from './layout/align.js';

export { AlignMode, GroupBoundary };

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/**
 * A node kind a rule lays out.
 *
 * A member exists where a plausible house style could want a different
 * answer, which is why the declaration bodies are separate members even though
 * v1 gives them all the same indentation. Values are strings so they serve
 * directly as configuration keys and read well in a failure message.
 */
export const Construct = {
  // -- Tier 1: declarations (P3-2)
  PACKAGE_BODY: 'package_body',
  COMPONENT_BODY: 'component_body',
  ACTION_BODY: 'action_body',
  STRUCT_BODY: 'struct_body',
  BUFFER_BODY: 'buffer_body',
  STREAM_BODY: 'stream_body',
  STATE_BODY: 'state_body',
  RESOURCE_BODY: 'resource_body',
  ENUM_BODY: 'enum_body',
  EXTEND_BODY: 'extend_body',
  FUNCTION_BODY: 'function_body',

  // -- Tier 1: statements (P3-3)
  COMPOUND_STATEMENT: 'compound_statement',

  // -- Tier 1: expressions (P3-4)
  BINARY_EXPRESSION: 'binary_expression',
  PAREN_EXPRESSION: 'paren_expression',
  ARGUMENT_LIST: 'argument_list',
  PARAMETER_LIST: 'parameter_list',

  // -- Tier 2: constraints (P3-5)
  CONSTRAINT_BODY: 'constraint_body',
  CONSTRAINT_IF_BODY: 'constraint_if_body',
  RANGE_LIST: 'range_list',

  // -- Tier 2: activity (P3-6)
  ACTIVITY_BODY: 'activity_body',
  ACTIVITY_SEQUENCE: 'activity_sequence',
  ACTIVITY_PARALLEL: 'activity_parallel',
  ACTIVITY_SCHEDULE: 'activity_schedule',
  ACTIVITY_SELECT: 'activity_select',
  ACTIVITY_REPEAT: 'activity_repeat',

  // -- Tier 3: coverage and templates (P3-7)
  COVERGROUP_BODY: 'covergroup_body',
  COVERPOINT_BODY: 'coverpoint_body',
  CROSS_BODY: 'cross_body',
  BINS_BODY: 'bins_body',
  TEMPLATE_PARAMETER_LIST: 'template_parameter_list',

  // -- Tier 2: procedural statements (P3-11b)
  MATCH_BODY: 'match_body',

  // -- Tier 2: procedural control flow (S-1, S-5)
  IF_BODY: 'if_body',
  ELSE_BODY: 'else_body',
  LOOP_BODY: 'loop_body',

  // -- Tier 3: verbatim (P3-8)
  EXEC_BODY: 'exec_body',

  // -- Trivia
  TRAILING_COMMENT: 'trailing_comment',
} as const;
export type Construct = (typeof Construct)[keyof typeof Construct];

/**
 * A token adjacency whose surrounding whitespace is a style decision.
 *
 * Named after the rules in pssfmt's `tools/style_survey.py`. Bracket pairs are
 * two members, because the survey measures the inside of each end separately
 * and a close bracket's `after` is owned by whatever follows it.
 */
export const Site = {
  // -- Punctuation
  SEMICOLON: 'semicolon',
  COMMA: 'comma',
  SCOPE_RESOLUTION: 'scope_resolution', // ::
  MEMBER_ACCESS: 'member_access', // .
  RANGE: 'range', // ..

  // -- Operators
  ASSIGN: 'assign',
  ADDITIVE: 'additive', // + -
  MULTIPLICATIVE: 'multiplicative', // * / %
  COMPARISON: 'comparison', // < <= > >=
  EQUALITY: 'equality', // == !=
  LOGICAL: 'logical', // && ||
  BITWISE: 'bitwise', // & | ^
  SHIFT: 'shift', // <<
  IMPLICATION: 'implication', // ->
  UNARY: 'unary', // + - ! ~
  // `a >> b`. PSS has no `>>` token -- `shift_op` is `TOK_GT TOK_GT` -- so one
  // operator is two sites, written touching inside an operator that is spaced.
  SHIFT_RIGHT_OPEN: 'shift_right_open', // the first `>`
  SHIFT_RIGHT_CLOSE: 'shift_right_close', // the second
  // `p ? a : b`. The colon is the second half of a ternary, not a colon construct.
  TERNARY_COND: 'ternary_cond', // ?
  COLON_TERNARY: 'colon_ternary', // :
  VARARGS: 'varargs', // int... args
  // `**`: the only pair chosen by the shape of the operands (see DEFAULT_SPACING).
  EXPONENT: 'exponent', // x**2
  EXPONENT_WIDE: 'exponent_wide', // base ** f(n)

  // -- Brackets
  CALL_PAREN_OPEN: 'call_paren_open',
  CALL_PAREN_CLOSE: 'call_paren_close',
  CONTROL_PAREN_OPEN: 'control_paren_open',
  CONTROL_PAREN_CLOSE: 'control_paren_close',
  GROUP_PAREN_OPEN: 'group_paren_open', // (a + b), (bit[32])x
  GROUP_PAREN_CLOSE: 'group_paren_close',
  INDEX_BRACKET_OPEN: 'index_bracket_open',
  INDEX_BRACKET_CLOSE: 'index_bracket_close',
  TYPE_BRACKET_OPEN: 'type_bracket_open',
  TYPE_BRACKET_CLOSE: 'type_bracket_close',
  SET_BRACKET_OPEN: 'set_bracket_open', // in [1..4096]
  SET_BRACKET_CLOSE: 'set_bracket_close',
  TEMPLATE_ANGLE_OPEN: 'template_angle_open', // packed_s<T, N>
  TEMPLATE_ANGLE_CLOSE: 'template_angle_close',
  BRACE_OPEN: 'brace_open',
  BRACE_CLOSE: 'brace_close',
  // `unique {a, b}`, `{1, 2, 3}` -- a brace delimiting a *list*, not a body.
  LIST_BRACE_OPEN: 'list_brace_open',
  LIST_BRACE_CLOSE: 'list_brace_close',
  // `} else {`, `} while (e);` -- a keyword written after a closing brace.
  BLOCK_TAIL: 'block_tail',

  // -- The colons (docs/style.rst, "Colons: five constructs, five rules")
  COLON_BIT_SLICE: 'colon_bit_slice',
  COLON_CASE_ITEM: 'colon_case_item',
  COLON_INHERITANCE: 'colon_inheritance',
  COLON_LABEL: 'colon_label',
  COLON_ITERATOR: 'colon_iterator', // foreach (i : list)
} as const;
export type Site = (typeof Site)[keyof typeof Site];

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/**
 * Columns of whitespace immediately before and after a `Site`.
 *
 * The two sides are independent; a gap is the maximum of the left token's
 * `after` and the right token's `before`.
 */
export class Spacing {
  constructor(
    readonly before: number = 0,
    readonly after: number = 0,
  ) {
    if (before < 0 || after < 0) {
      throw new RangeError(`spacing cannot be negative: Spacing(${before}, ${after})`);
    }
    Object.freeze(this);
  }
}

/** No space on either side. */
export const TIGHT = new Spacing(0, 0);

/** Exactly one space on either side. */
export const SPACED = new Spacing(1, 1);

/** Where `{` goes relative to the line that opens the construct. */
export const BraceMode = {
  /** `component c {` -- K&R. 732 of 733 in the corpus; Allman does not occur. */
  ATTACH: 'attach',
  /** `{` on its own line. */
  BREAK: 'break',
} as const;
export type BraceMode = (typeof BraceMode)[keyof typeof BraceMode];

/**
 * How a construct's contents relate to line breaking.
 *
 * The global default is `FIT`; `RANGE_LIST` is always `FILL` (see
 * `Style.breakPolicyFor`).
 */
export const BreakMode = {
  /** Flat if the whole construct fits, otherwise broken. A `Group`. */
  FIT: 'fit',
  /** Always broken, regardless of width. */
  ALWAYS: 'always',
  /** Greedy packing: break only where the next item does not fit. A `Fill`. */
  FILL: 'fill',
  /** Never broken by this rule; width is somebody else's problem. */
  NEVER: 'never',
} as const;
export type BreakMode = (typeof BreakMode)[keyof typeof BreakMode];

/**
 * What happens to a `;` the grammar does not require (`struct s { ... };`).
 *
 * The only style option that changes the token stream rather than the
 * whitespace, which is why the verifier has to be told about it. `OMIT` and
 * `REQUIRE` are near-inverses: `omit` removes any decorative `;` (including
 * the second in `int x;;`), `require` writes one only after a `}`.
 */
export const SemicolonMode = {
  /** Drop it. The default: 27 of 728 corpus declarations carry one, in 4 of 92 files. */
  OMIT: 'omit',
  /** Leave the author's semicolons exactly where they are. */
  PRESERVE: 'preserve',
  /** Write one after every declaration that closes with `}` and can legally take one. */
  REQUIRE: 'require',
} as const;
export type SemicolonMode = (typeof SemicolonMode)[keyof typeof SemicolonMode];

/**
 * How a list that does not fit distributes its items (`S-16a`).
 *
 * `NEVER` is a `Group` (flat, or one item per line); `BIN_PACK` is a `Fill`.
 */
export const PackMode = {
  /** All or nothing: a diff touching one argument touches one line. */
  NEVER: 'never',
  /** Greedy packing -- clang-format's `BinPackArguments`. */
  BIN_PACK: 'bin_pack',
} as const;
export type PackMode = (typeof PackMode)[keyof typeof PackMode];

/** Line terminator for emitted files. The same union `Finish.ts` consumes. */
export const LineEnding = {
  /** Match the dominant ending of the input file. */
  AUTO: 'auto',
  LF: 'lf',
  CRLF: 'crlf',
} as const satisfies Record<string, FinishLineEnding>;
export type LineEnding = (typeof LineEnding)[keyof typeof LineEnding];

// ---------------------------------------------------------------------------
// The measured defaults
// ---------------------------------------------------------------------------

/**
 * Spacing for every `Site`, from pssfmt's `docs/style.rst`.
 *
 * Comment counts are votes-in-favour / instances-measured across the corpus's
 * independent voices. *argued* marks a value the corpus could not decide.
 */
export const DEFAULT_SPACING: Readonly<Record<Site, Spacing>> = Object.freeze({
  [Site.SEMICOLON]: new Spacing(0, 0), // before: 1242/1243
  [Site.COMMA]: new Spacing(0, 1), // 355/362, 312/318
  [Site.SCOPE_RESOLUTION]: TIGHT, // 392/392
  [Site.MEMBER_ACCESS]: TIGHT, // 531/532
  [Site.RANGE]: TIGHT, // 18/18

  [Site.ASSIGN]: SPACED, // 271/319; the rest is alignment
  [Site.ADDITIVE]: SPACED, // 94/94
  [Site.MULTIPLICATIVE]: SPACED, // split; decided for the humans
  [Site.COMPARISON]: SPACED, // 128/130
  [Site.EQUALITY]: SPACED, // 48/48
  [Site.LOGICAL]: SPACED, // 14/14
  // S-11: argued from lowRISC's "whitespace on both sides of all binary
  // operators", not measured -- 14 instances between them.
  [Site.BITWISE]: SPACED, // argued: binary-operator rule
  [Site.SHIFT]: SPACED, // argued: binary-operator rule
  [Site.IMPLICATION]: SPACED, // 6/6, across 5 files
  [Site.UNARY]: new Spacing(0, 0), // after: 92/92

  // `a >> b`, spaced outside and tight between, from two sites:
  //   gap(None, OPEN) = 1, gap(OPEN, CLOSE) = 0, gap(CLOSE, None) = 1.
  [Site.SHIFT_RIGHT_OPEN]: new Spacing(1, 0), // argued; see Site.SHIFT
  [Site.SHIFT_RIGHT_CLOSE]: new Spacing(0, 1), // argued; see Site.SHIFT

  // `p ? a : b` -- the binary-operator rule; the corpus has no ternary.
  [Site.TERNARY_COND]: SPACED, // argued; no corpus instances
  [Site.COLON_TERNARY]: SPACED, // argued; no corpus instances

  // `function void f(int... args)` -- C's `printf(const char *fmt, ...)`.
  [Site.VARARGS]: new Spacing(0, 1), // argued; 1 corpus instance

  // `x**2` tight, `base ** f(n)` spaced -- Black's rule. Which applies comes
  // from the tree via `sitesAt`.
  [Site.EXPONENT]: TIGHT, // argued; 65/65 with simple operands
  [Site.EXPONENT_WIDE]: SPACED, // argued; 0 corpus instances

  // `foo(a, b)` -- tight against the callee, tight inside.
  [Site.CALL_PAREN_OPEN]: new Spacing(0, 0), // 241/244, 765/767
  [Site.CALL_PAREN_CLOSE]: new Spacing(0, 0), // 765/767
  // `if (x)` -- one space after the keyword.
  [Site.CONTROL_PAREN_OPEN]: new Spacing(1, 0), // 118/118
  [Site.CONTROL_PAREN_CLOSE]: new Spacing(0, 0),
  // `(a + b)` and `(bit[32])x` -- tight inside.
  [Site.GROUP_PAREN_OPEN]: new Spacing(0, 0), // 12/12 + 13/13
  [Site.GROUP_PAREN_CLOSE]: new Spacing(0, 0), // 12/12 + 13/13
  [Site.INDEX_BRACKET_OPEN]: new Spacing(0, 0), // 1002/1002
  [Site.INDEX_BRACKET_CLOSE]: new Spacing(0, 0),
  [Site.TYPE_BRACKET_OPEN]: new Spacing(0, 0), // 296/299
  [Site.TYPE_BRACKET_CLOSE]: new Spacing(0, 0),
  // `len in [1..4096]` -- the only bracket in PSS with a space before it.
  [Site.SET_BRACKET_OPEN]: new Spacing(1, 0), // 14/16, 11 files against 2
  [Site.SET_BRACKET_CLOSE]: new Spacing(0, 0),
  // `packed_s<T, 32>`. Deliberately not shared with COMPARISON: `<` is
  // TOK_LT either way, with the opposite answer; which one comes from the tree.
  [Site.TEMPLATE_ANGLE_OPEN]: new Spacing(0, 0), // before: 135/137; after: 137/137
  [Site.TEMPLATE_ANGLE_CLOSE]: new Spacing(0, 0), // before: 137/137
  // `component c {` and `enum e { A, B }`.
  [Site.BRACE_OPEN]: new Spacing(1, 1), // before: 725/732; after: 7/10
  [Site.BRACE_CLOSE]: new Spacing(1, 0), // before: 7/10
  // `unique {a, b};` and `{1, 2, 3}` -- tight inside, like every other list.
  [Site.LIST_BRACE_OPEN]: new Spacing(1, 0), // argued; 3 corpus instances
  [Site.LIST_BRACE_CLOSE]: new Spacing(0, 0), // argued; 3 corpus instances
  // `} else {` -- cuddled (K&R, Linux, Google C++, lowRISC).
  [Site.BLOCK_TAIL]: SPACED, // argued; 5 corpus instances

  [Site.COLON_BIT_SLICE]: TIGHT, // by guide: lowRISC, Verible
  [Site.COLON_CASE_ITEM]: new Spacing(0, 1), // 214/224
  [Site.COLON_INHERITANCE]: SPACED, // 355/358
  [Site.COLON_LABEL]: SPACED, // by preference; humans over generator
  // `foreach (i : list)` -- C++ range-for; no corpus instance.
  [Site.COLON_ITERATOR]: SPACED, // argued; 0 corpus instances
});

/** A per-key override table. Partial: a missing key falls back to the global. */
export type Overrides<K extends string, V> = Readonly<Partial<Record<K, V>>>;

/** Everything a `Style` is built from; every field optional, defaulting as pssfmt does. */
export interface StyleInit {
  // -- Global options (PLAN.md section 6.7)
  printWidth?: number;
  indentWidth?: number;
  continuationIndent?: number;
  useTabs?: boolean;
  braceStyle?: BraceMode;
  maxBlankLines?: number;
  insertFinalNewline?: boolean;
  lineEnding?: LineEnding;
  optionalSemicolon?: SemicolonMode;
  alignment?: AlignMode;
  alignmentGroupBoundary?: GroupBoundary;
  packArguments?: PackMode;
  alignAfterOpenBracket?: boolean;
  spacesBeforeTrailingComment?: number;
  // -- Per-construct overrides
  indentOverrides?: Overrides<Construct, number>;
  continuationOverrides?: Overrides<Construct, number>;
  braceOverrides?: Overrides<Construct, BraceMode>;
  alignmentOverrides?: Overrides<Construct, AlignMode>;
  boundaryOverrides?: Overrides<Construct, GroupBoundary>;
  breakOverrides?: Overrides<Construct, BreakMode>;
  semicolonOverrides?: Overrides<Construct, SemicolonMode>;
  spacingOverrides?: Overrides<Site, Spacing>;
}

/** A defensive frozen copy, so a Style never changes when the caller's table does. */
function frozen<K extends string, V>(m: Overrides<K, V> | undefined): Overrides<K, V> {
  return Object.freeze({ ...(m ?? {}) });
}

/** `table[key]` if the key is present (own property), else `fallback`. */
function lookup<K extends string, V>(table: Overrides<K, V>, key: K, fallback: V): V {
  return Object.prototype.hasOwnProperty.call(table, key) ? (table[key] as V) : fallback;
}

/**
 * A fully resolved style policy.
 *
 * Immutable (frozen), and constructed once per run: by the time a rule sees
 * it every configuration file has been read and every question has an answer.
 * The global fields mirror the v1 configuration keys; the `*Overrides` tables
 * are the per-construct machinery behind them, empty in v1.
 */
export class Style {
  readonly printWidth: number;
  readonly indentWidth: number;
  readonly continuationIndent: number;
  readonly useTabs: boolean;
  readonly braceStyle: BraceMode;
  readonly maxBlankLines: number;
  readonly insertFinalNewline: boolean;
  readonly lineEnding: LineEnding;
  readonly optionalSemicolon: SemicolonMode;
  readonly alignment: AlignMode;
  readonly alignmentGroupBoundary: GroupBoundary;
  /**
   * How a list that does not fit distributes its items (`S-16a`). `never` is
   * argued, about diffs: an all-or-nothing list changes one line when one
   * argument changes.
   */
  readonly packArguments: PackMode;
  /**
   * Where a broken list's items line up (`S-16b`): `false` indents them by
   * `continuationIndent`, `true` aligns them after the open bracket.
   */
  readonly alignAfterOpenBracket: boolean;
  /**
   * Columns before a trailing `// comment` (`S-18`). A **floor** under the
   * author's gap, never a replacement -- overwriting would leave `infer`
   * nothing to infer from.
   */
  readonly spacesBeforeTrailingComment: number;

  readonly indentOverrides: Overrides<Construct, number>;
  readonly continuationOverrides: Overrides<Construct, number>;
  readonly braceOverrides: Overrides<Construct, BraceMode>;
  readonly alignmentOverrides: Overrides<Construct, AlignMode>;
  readonly boundaryOverrides: Overrides<Construct, GroupBoundary>;
  readonly breakOverrides: Overrides<Construct, BreakMode>;
  readonly semicolonOverrides: Overrides<Construct, SemicolonMode>;
  readonly spacingOverrides: Overrides<Site, Spacing>;

  constructor(init: StyleInit = {}) {
    this.printWidth = init.printWidth ?? 80;
    this.indentWidth = init.indentWidth ?? 4;
    this.continuationIndent = init.continuationIndent ?? 4;
    this.useTabs = init.useTabs ?? false;
    this.braceStyle = init.braceStyle ?? BraceMode.ATTACH;
    this.maxBlankLines = init.maxBlankLines ?? 1;
    this.insertFinalNewline = init.insertFinalNewline ?? true;
    this.lineEnding = init.lineEnding ?? LineEnding.AUTO;
    this.optionalSemicolon = init.optionalSemicolon ?? SemicolonMode.OMIT;
    this.alignment = init.alignment ?? AlignMode.INFER;
    this.alignmentGroupBoundary = init.alignmentGroupBoundary ?? GroupBoundary.BLANK_LINES;
    this.packArguments = init.packArguments ?? PackMode.NEVER;
    this.alignAfterOpenBracket = init.alignAfterOpenBracket ?? false;
    this.spacesBeforeTrailingComment = init.spacesBeforeTrailingComment ?? 1;

    if (this.printWidth < 1) {
      throw new RangeError(`printWidth must be positive, got ${this.printWidth}`);
    }
    if (this.indentWidth < 0) {
      throw new RangeError(`indentWidth cannot be negative, got ${this.indentWidth}`);
    }
    if (this.continuationIndent < 0) {
      throw new RangeError(`continuationIndent cannot be negative, got ${this.continuationIndent}`);
    }
    if (this.maxBlankLines < 0) {
      throw new RangeError(`maxBlankLines cannot be negative, got ${this.maxBlankLines}`);
    }
    if (this.spacesBeforeTrailingComment < 1) {
      // One, not zero: `int x;// why` is legal and unreadable.
      throw new RangeError(
        `spacesBeforeTrailingComment must be at least 1, got ${this.spacesBeforeTrailingComment}`,
      );
    }

    this.indentOverrides = frozen(init.indentOverrides);
    this.continuationOverrides = frozen(init.continuationOverrides);
    this.braceOverrides = frozen(init.braceOverrides);
    this.alignmentOverrides = frozen(init.alignmentOverrides);
    this.boundaryOverrides = frozen(init.boundaryOverrides);
    this.breakOverrides = frozen(init.breakOverrides);
    this.semicolonOverrides = frozen(init.semicolonOverrides);
    this.spacingOverrides = frozen(init.spacingOverrides);
    Object.freeze(this);
  }

  // -- Accessors. Total over their key type: a rule never branches on whether
  //    the policy happens to know.

  /** Columns to indent the body of `construct`. */
  indentFor(construct: Construct): number {
    return lookup(this.indentOverrides, construct, this.indentWidth);
  }

  /** Columns to indent a continuation line within `construct`. */
  continuationFor(construct: Construct): number {
    return lookup(this.continuationOverrides, construct, this.continuationIndent);
  }

  /** Where `{` goes for `construct`. */
  braceFor(construct: Construct): BraceMode {
    return lookup(this.braceOverrides, construct, this.braceStyle);
  }

  /** How columns within `construct` are aligned. */
  alignmentFor(construct: Construct): AlignMode {
    return lookup(this.alignmentOverrides, construct, this.alignment);
  }

  /** What ends an alignment group within `construct`. */
  groupBoundaryFor(construct: Construct): GroupBoundary {
    return lookup(this.boundaryOverrides, construct, this.alignmentGroupBoundary);
  }

  /**
   * How `construct` relates to line breaking.
   *
   * The global default follows `packArguments` (`never` -> `FIT`, `bin_pack`
   * -> `FILL`); per-construct overrides still win. `RANGE_LIST` is always
   * `FILL`: one number per line would turn a 64-constant range into 64 lines.
   */
  breakPolicyFor(construct: Construct): BreakMode {
    const fallback = FILLED.has(construct)
      ? BreakMode.FILL
      : this.packArguments === PackMode.BIN_PACK
        ? BreakMode.FILL
        : BreakMode.FIT;
    return lookup(this.breakOverrides, construct, fallback);
  }

  /** What to do with a `;` this body does not require. */
  optionalSemicolonFor(construct: Construct): SemicolonMode {
    return lookup(this.semicolonOverrides, construct, this.optionalSemicolon);
  }

  private anySemicolonMode(mode: SemicolonMode): boolean {
    return this.optionalSemicolon === mode || Object.values(this.semicolonOverrides).some((m) => m === mode);
  }

  /**
   * Whether *any* body may lose a `;`. The verifier's question, asked of the
   * whole style because token equivalence is checked over the whole file.
   */
  dropsOptionalSemicolons(): boolean {
    return this.anySemicolonMode(SemicolonMode.OMIT);
  }

  /** Whether *any* body may gain a `;`. The other half of the above. */
  addsOptionalSemicolons(): boolean {
    return this.anySemicolonMode(SemicolonMode.REQUIRE);
  }

  /** Whether the two texts may differ in `;` at all, either way. */
  rewritesOptionalSemicolons(): boolean {
    return this.dropsOptionalSemicolons() || this.addsOptionalSemicolons();
  }

  /**
   * Whitespace immediately around `site`.
   *
   * Throws for a site with no default, which `DEFAULT_SPACING`'s type makes
   * reachable only from an untyped caller.
   */
  spacingFor(site: Site): Spacing {
    const override = this.spacingOverrides[site];
    if (override !== undefined) {
      return override;
    }
    const found = DEFAULT_SPACING[site];
    if (found === undefined) {
      throw new Error(`no spacing default for site ${JSON.stringify(site)}`);
    }
    return found;
  }

  /**
   * Columns of whitespace between two adjacent tokens: `max(left.after,
   * right.before)`, with `null` for a token that is not a style site (an
   * identifier or a literal), which contributes nothing.
   */
  gap(left: Site | null, right: Site | null): number {
    const after = left !== null ? this.spacingFor(left).after : 0;
    const before = right !== null ? this.spacingFor(right).before : 0;
    return Math.max(after, before);
  }

  /** A copy with `changes` applied. The only way to vary a Style. */
  evolve(changes: StyleInit): Style {
    return new Style({ ...this.toInit(), ...changes });
  }

  /** This style's fields as a `StyleInit`. */
  toInit(): StyleInit {
    return { ...this };
  }
}

/** Constructs whose break policy is `FILL` regardless of `packArguments`. */
const FILLED: ReadonlySet<Construct> = new Set<Construct>([Construct.RANGE_LIST]);

/** The canonical style: what the formatter produces with no configuration. */
export const DEFAULT_STYLE = new Style();
