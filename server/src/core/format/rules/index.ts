/**
 * The rule layer -- `P3-1`, dispatch and the fallback that makes it safe.
 *
 * Ported from pssfmt `rules/__init__.py`. The layer is *incomplete on
 * purpose*: a node with a registered builder is formatted, and a node without
 * one is emitted exactly as the author wrote it -- the null formatter's
 * emission, node-scoped, byte for byte. So the empty rule set is already
 * correct, and adding a rule cannot make an unrelated construct worse.
 *
 * Error nodes are never formatted: a recovery artifact is not a parse. This is
 * checked before the registry is consulted, so no registration overrides it.
 *
 * There is deliberately no `ctx.token()`: emitting a token means owning its
 * comments, which is the rule modules' business. `BuildContext.build` has one
 * emission path, which is what makes the round-trip claim checkable.
 */

import { parse, type Cst, type CstApi, type CstNode } from '../Cst.js';
import { finish, normalize, resolveLineEnding } from '../Finish.js';
import { NO_HATCHES, scanHatches, type Hatches } from '../Hatches.js';
import { Verbatim, alignText, render, type Layout } from '../layout/index.js';
import type { RenderOptions } from '../layout/engine.js';
import { DEFAULT_STYLE, LineEnding, type Style } from '../Style.js';
import { TriviaMap } from '../Trivia.js';
import { codeSpan, spanText, type Spanned } from './emit.js';
import * as activities from './activities.js';
import * as constraints from './constraints.js';
import * as decls from './decls.js';
import * as procedural from './procedural.js';
import * as stmts from './stmts.js';
import type { TokenContext } from './tokens.js';

/**
 * A rule builder: given the build context and a CST node, return a Layout.
 * Builders recurse through `ctx.build(child)` rather than calling each other,
 * so a child with no builder still falls back correctly.
 */
export type Builder = (ctx: BuildContext, node: CstNode) => Layout;

/**
 * A mapping from CST rule name to the builder that lays it out. A class rather
 * than a module-level map so a test can register a builder without leaking it
 * into every later test.
 */
export class RuleRegistry implements Iterable<string> {
  private readonly builders: Map<string, Builder>;

  constructor(base?: RuleRegistry) {
    this.builders = new Map(base ? base.builders : []);
  }

  /**
   * Binds `ruleName` to `builder`. Rebinding is an error: two modules quietly
   * claiming one construct means one of them silently never runs.
   */
  register(ruleName: string, builder: Builder): void {
    const existing = this.builders.get(ruleName);
    if (existing !== undefined) {
      throw new Error(
        `'${ruleName}' already has a builder (${existing.name || 'anonymous'}); two rules cannot claim one construct`,
      );
    }
    this.builders.set(ruleName, builder);
  }

  /** Decorator form (pssfmt `@rule(...)`). Returns the builder unchanged, so it stays testable. */
  rule(...ruleNames: string[]): (builder: Builder) => Builder {
    if (ruleNames.length === 0) {
      throw new Error('rule() needs at least one CST rule name');
    }
    return (builder) => {
      for (const name of ruleNames) {
        this.register(name, builder);
      }
      return builder;
    };
  }

  get(ruleName: string): Builder | undefined {
    return this.builders.get(ruleName);
  }

  /** The registered rule names, sorted. */
  names(): readonly string[] {
    return Object.freeze([...this.builders.keys()].sort());
  }

  /** pssfmt `rule_name in registry`. */
  has(ruleName: string): boolean {
    return this.builders.has(ruleName);
  }

  /** pssfmt `len(registry)`. */
  get size(): number {
    return this.builders.size;
  }

  [Symbol.iterator](): Iterator<string> {
    return this.names()[Symbol.iterator]();
  }
}

/** The registry the rule modules populate (see the registration list at the bottom). */
export const REGISTRY = new RuleRegistry();

/** Convenience alias, so a rule module writes `rule('component_declaration')(builder)`. */
export const rule = REGISTRY.rule.bind(REGISTRY);

/** What a `BuildContext` is made from; everything but `style` and `trivia` has a default. */
export interface BuildContextInit {
  readonly style: Style;
  readonly trivia: TriviaMap;
  readonly registry?: RuleRegistry;
  readonly hatches?: Hatches;
  readonly parsedCleanly?: boolean;
}

/**
 * Everything a builder is allowed to consult: the resolved policy, what the
 * author wrote (trivia, and `// pssfmt off` as `hatches`, `P3-9`), which rules
 * are in play, and -- for the one rule that *adds* tokens (`P4-13`,
 * `optional_semicolon = "require"`) -- whether the parse was clean. Deletion
 * needs no such guard: it is checked per member, locally.
 */
export class BuildContext implements TokenContext {
  /** The resolved policy. Never configuration. */
  readonly style: Style;
  /** Comment attachment and the original whitespace (`P1-1`). */
  readonly trivia: TriviaMap;
  /** Which builders are in play. */
  readonly registry: RuleRegistry;
  /** Where the author has switched the formatter off (`P3-9`). */
  readonly hatches: Hatches;
  /** Whether the parser reported no syntax errors. Only a token-adding rule may consult it. */
  readonly parsedCleanly: boolean;

  constructor(init: BuildContextInit) {
    this.style = init.style;
    this.trivia = init.trivia;
    this.registry = init.registry ?? REGISTRY;
    this.hatches = init.hatches ?? NO_HATCHES;
    this.parsedCleanly = init.parsedCleanly ?? true;
    Object.freeze(this);
  }

  /** Lays out `node`: its builder if it has one, verbatim if it does not. */
  build(node: CstNode | null | undefined): Layout {
    if (node === null || node === undefined) {
      return new Verbatim('');
    }
    if (node.isError || !node.isRule) {
      return this.verbatim(node);
    }
    const builder = this.registry.get(node.ruleName);
    if (builder === undefined) {
      return this.verbatim(node);
    }
    return builder(this, node);
  }

  /** `node` exactly as the author wrote it, comments and spacing intact. */
  verbatim(node: Spanned): Layout {
    return new Verbatim(this.sourceOf(node));
  }

  /**
   * The original text spanned by `node`, reconstructed from the trivia map
   * (a proven partition of the token stream) rather than sliced by offset.
   */
  sourceOf(node: Spanned): string {
    const span = codeSpan(this.trivia, node);
    if (span === null) {
      return '';
    }
    return spanText(this.trivia, span[0], span[1]);
  }
}

/** A formatted tree: the text, and the Layout it came from. */
export class Built {
  constructor(
    /** The output. */
    readonly text: string,
    /** The Layout IR that produced it, kept for `--explain` (`P4-5`). */
    readonly doc: Layout,
    /** The trivia map built for this tree. */
    readonly trivia: TriviaMap,
  ) {
    Object.freeze(this);
  }
}

/** Options for `buildTree` / `formatTree` / `formatSource` (pssfmt keyword arguments). */
export interface BuildOptions {
  readonly style?: Style;
  readonly registry?: RuleRegistry;
  /** Passed straight to `render`: one decision per group, one visit per watched node (`P4-5`). */
  readonly trace?: RenderOptions['trace'];
  /** Also passed straight through. Absent means the engine does not know it is watched. */
  readonly watch?: RenderOptions['watch'];
}

/** Formats an already-parsed tree. */
export function buildTree(tree: Cst, options: BuildOptions = {}): Built {
  const style = options.style ?? DEFAULT_STYLE;
  const trivia = new TriviaMap(tree.tokens, style.maxBlankLines);
  const ctx = new BuildContext({
    style,
    trivia,
    registry: options.registry ?? REGISTRY,
    hatches: scanHatches(trivia),
    parsedCleanly: tree.numSyntaxErrors === 0,
  });
  const doc = ctx.build(tree.root);
  let out = render(doc, {
    printWidth: style.printWidth,
    useTabs: style.useTabs,
    tabWidth: style.indentWidth,
    trace: options.trace,
    watch: options.watch,
  });
  // Column alignment runs on finished lines, after line breaking, so it can
  // never influence a fit decision. A no-op on text with no column stop.
  out = alignText(out, {
    mode: style.alignment,
    boundary: style.alignmentGroupBoundary,
    printWidth: style.printWidth,
    commentSpacing: style.spacesBeforeTrailingComment,
  });
  // Trivia after the last code token belongs to no node, so no builder can
  // emit it; dropping it truncates the file (usually by the final newline).
  out += trivia.eof.rawLeading.map((tok) => tok.text).join('');
  // ...and because it is copied rather than composed, the file-level
  // properties are applied here. See `Finish.ts`.
  return new Built(finish(out, style, trivia.stream), doc, trivia);
}

/** `buildTree`, keeping only the text. */
export function formatTree(tree: Cst, options: BuildOptions = {}): string {
  return buildTree(tree, { style: options.style, registry: options.registry }).text;
}

/**
 * Parses `src` and formats it. Wrap it as `(s) => formatSource(api, s)` to
 * hand it to `formatSafely`; nothing here verifies anything, so no rule can
 * bypass the fail-safe.
 *
 * Line endings are handled only at the two ends: normalised before the parser
 * sees the text, applied again by `finish`. `auto` is resolved here, against
 * the input, since after normalisation every file reports LF. Strings only:
 * the bytes/decoding path of pssfmt is not ported.
 */
export function formatSource(api: CstApi, src: string, options: BuildOptions = {}): string {
  const style = options.style ?? DEFAULT_STYLE;
  const resolved = style.evolve({
    lineEnding: resolveLineEnding(style, src) === '\r\n' ? LineEnding.CRLF : LineEnding.LF,
  });
  return formatTree(parse(api, normalize(src)), { style: resolved, registry: options.registry });
}

// Registered last, by an explicit call rather than by import side effect, so
// the shipped formatter's contents never depend on import order. pssfmt
// registers, in this order: decls, procedural, stmts, constraints, activities.
// Every pssfmt rule module is now ported: `exprs` (no builders of its own -- a
// helper for the others), `decls`, `procedural`, `stmts`, `constraints` and
// `activities`.
decls.register(REGISTRY);
procedural.register(REGISTRY);
stmts.register(REGISTRY);
constraints.register(REGISTRY);
activities.register(REGISTRY);
