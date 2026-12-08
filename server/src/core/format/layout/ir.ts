/**
 * Layout IR -- the algebraic document a rule builds.
 *
 * Ported from pssfmt `layout/ir.py`. Called the **Layout IR**, not "Doc":
 * when reading the Wadler/Prettier literature, read "Doc" for "Layout".
 *
 * The node set (Wadler-style, with the usual practical extensions):
 *
 * - `Text`        literal characters; never contains a newline
 * - `Concat`      sequence
 * - `Group`       a break-together unit: flat if it fits, otherwise broken
 * - `Indent`      increase indentation by a column count
 * - `Align`       indent to the *current column* plus an offset
 * - `Line`        a space when flat, a newline when broken
 * - `SoftLine`    nothing when flat, a newline when broken
 * - `HardLine`    always a newline; forces every enclosing group to break
 * - `Fill`        greedy packing: break only where the next item does not fit
 * - `IfBreak`     choose content based on the enclosing group's mode
 * - `Verbatim`    byte-preserved text, exempt from width, forces breaks
 * - `BreakParent` a marker forcing enclosing groups to break
 *
 * Nodes are immutable (frozen) and compared by identity, so a subtree may be
 * shared freely between parents; the engine memoises break propagation on
 * node identity.
 *
 * Invariant: nothing under `format/layout/` imports the parser, the AST or
 * any other formatter module. The engine is a general-purpose pretty printer
 * testable against hand-written trees alone.
 */

/** Base for every Layout node. Not public; use `Layout`. */
abstract class LayoutNode {}

/**
 * Literal characters.
 *
 * Must not contain a newline: a newline in the output is always a layout
 * decision, never a payload. Use `HardLine` for an unconditional break and
 * `Verbatim` for text whose newlines are the author's.
 */
export class Text extends LayoutNode {
  readonly kind = 'text' as const;
  constructor(readonly value: string) {
    super();
    if (value.includes('\n') || value.includes('\r')) {
      throw new Error(
        'Text must not contain a newline; use HardLine or Verbatim ' +
          `(got ${JSON.stringify(value)})`,
      );
    }
    Object.freeze(this);
  }
}

/** An ordered sequence of nodes. */
export class Concat extends LayoutNode {
  readonly kind = 'concat' as const;
  constructor(readonly parts: readonly Layout[]) {
    super();
    Object.freeze(this);
  }
}

/**
 * A break-together unit.
 *
 * Rendered flat if its entire contents fit in the remaining width; otherwise
 * every `Line`/`SoftLine` *directly* inside it becomes a newline. Nested
 * groups are re-measured independently, which is what makes the
 * outer-breaks-first behaviour fall out rather than being coded.
 *
 * `shouldBreak` forces the broken mode without measuring. `id` names the
 * group so an `IfBreak` elsewhere can ask about *this* group's mode.
 */
export class Group extends LayoutNode {
  readonly kind = 'group' as const;
  constructor(
    readonly contents: Layout,
    readonly shouldBreak: boolean = false,
    readonly id: string | undefined = undefined,
  ) {
    super();
    Object.freeze(this);
  }
}

/**
 * Increase indentation by `width` columns for `contents`.
 *
 * `width` comes from the resolved style policy; a rule passing an integer
 * literal here is a bug, because indentation width is configurable.
 */
export class Indent extends LayoutNode {
  readonly kind = 'indent' as const;
  constructor(
    readonly contents: Layout,
    readonly width: number,
  ) {
    super();
    Object.freeze(this);
  }
}

/**
 * Indent `contents` to the current output column, plus `offset`.
 *
 * For hanging alignment, where the target depends on where the line happens
 * to have got to. Emitted with spaces even when `useTabs` is set: tabs for
 * indentation, spaces for alignment.
 */
export class Align extends LayoutNode {
  readonly kind = 'align' as const;
  constructor(
    readonly contents: Layout,
    readonly offset: number = 0,
  ) {
    super();
    Object.freeze(this);
  }
}

/** A space when flat, a newline when broken. */
export class Line extends LayoutNode {
  readonly kind = 'line' as const;
  constructor() {
    super();
    Object.freeze(this);
  }
}

/** Nothing when flat, a newline when broken. */
export class SoftLine extends LayoutNode {
  readonly kind = 'softline' as const;
  constructor() {
    super();
    Object.freeze(this);
  }
}

/**
 * Always a newline. Forces every enclosing group broken.
 *
 * `blankBefore` emits that many blank lines ahead of the break; the trivia
 * layer clamps it to `max_blank_lines` before it gets here.
 */
export class HardLine extends LayoutNode {
  readonly kind = 'hardline' as const;
  constructor(readonly blankBefore: number = 0) {
    super();
    Object.freeze(this);
  }
}

/**
 * Greedy packing: fit as many items per line as possible.
 *
 * `parts` alternates content and separator, starting and ending with content:
 * `[c0, sep0, c1, sep1, c2]`. Each separator is measured against the *next*
 * content and broken only if that pair does not fit.
 */
export class Fill extends LayoutNode {
  readonly kind = 'fill' as const;
  constructor(readonly parts: readonly Layout[]) {
    super();
    Object.freeze(this);
  }
}

/**
 * Content chosen by mode: `breakContents` when broken, else `flatContents`.
 *
 * With `groupId` set, the mode consulted is that of the named group rather
 * than the enclosing one. A forced break *inside* `breakContents` does not
 * propagate outward, or the node would be self-fulfilling and useless.
 */
export class IfBreak extends LayoutNode {
  readonly kind = 'ifbreak' as const;
  constructor(
    readonly breakContents: Layout,
    readonly flatContents: Layout = EMPTY,
    readonly groupId: string | undefined = undefined,
  ) {
    super();
    Object.freeze(this);
  }
}

/**
 * Text reproduced byte for byte, exempt from width accounting.
 *
 * Its enclosing groups are forced broken. The `value` is emitted exactly as
 * given, including newlines and original indentation; the engine does not
 * re-indent it (for a target template that would be a semantic change).
 */
export class Verbatim extends LayoutNode {
  readonly kind = 'verbatim' as const;
  constructor(readonly value: string) {
    super();
    Object.freeze(this);
  }
}

/** A marker with no output that forces enclosing groups broken. */
export class BreakParent extends LayoutNode {
  readonly kind = 'breakparent' as const;
  constructor() {
    super();
    Object.freeze(this);
  }
}

export type Layout =
  | Text
  | Concat
  | Group
  | Indent
  | Align
  | Line
  | SoftLine
  | HardLine
  | Fill
  | IfBreak
  | Verbatim
  | BreakParent;

// Singletons for the nullary nodes; sharing one instance keeps the
// propagation memo small.
export const LINE = new Line();
export const SOFTLINE = new SoftLine();
export const HARDLINE = new HardLine();
export const BREAK_PARENT = new BreakParent();
export const EMPTY = new Text('');
export const SPACE = new Text(' ');

// --------------------------------------------------------------------------
// Constructors. They do the small normalisations (flattening, empty elision)
// that keep the tree the engine walks smaller than the tree a rule describes.
// --------------------------------------------------------------------------

/** What `concat` accepts: nodes, (nested) sequences of them, or nothing. */
export type LayoutLike = Layout | Iterable<LayoutLike> | null | undefined;

/** `Text`, with the empty string folded to the shared `EMPTY`. */
export function text(value: string): Text {
  return value === '' ? EMPTY : new Text(value);
}

/**
 * Concatenate, accepting either varargs or a single sequence.
 *
 * Flattens nested `Concat` and drops empty text, so the engine never walks
 * structure that cannot produce output.
 */
export function concat(...parts: LayoutLike[]): Layout {
  const flat: Layout[] = [];
  flatten(parts, flat);
  if (flat.length === 0) {
    return EMPTY;
  }
  if (flat.length === 1) {
    return flat[0];
  }
  return new Concat(flat);
}

function flatten(items: Iterable<LayoutLike>, out: Layout[]): void {
  for (const item of items) {
    if (item instanceof LayoutNode) {
      if (item instanceof Concat) {
        flatten(item.parts, out);
      } else if (item === EMPTY || (item instanceof Text && item.value === '')) {
        continue;
      } else {
        out.push(item as Layout);
      }
    } else if (item === null || item === undefined) {
      continue;
    } else if (
      typeof item === 'object' &&
      typeof (item as Iterable<LayoutLike>)[Symbol.iterator] === 'function'
    ) {
      flatten(item as Iterable<LayoutLike>, out);
    } else {
      throw new TypeError(`not a Layout node and not a sequence of them: ${String(item)}`);
    }
  }
}

export function group(
  contents: Layout,
  opts: { shouldBreak?: boolean; id?: string } = {},
): Group {
  return new Group(contents, opts.shouldBreak ?? false, opts.id);
}

export function indent(contents: Layout, width: number): Indent {
  return new Indent(contents, width);
}

export function alignTo(contents: Layout, offset = 0): Align {
  return new Align(contents, offset);
}

/** `parts` interleaved with `separator`. */
export function join(separator: Layout, parts: Iterable<Layout>): Layout {
  const out: Layout[] = [];
  let i = 0;
  for (const part of parts) {
    if (i++) {
      out.push(separator);
    }
    out.push(part);
  }
  return concat(out);
}

/**
 * A `Fill` over `items`, interleaving `separator`, so callers do not have to
 * remember the alternating content/separator shape.
 */
export function fillWith(separator: Layout, items: Iterable<Layout>): Layout {
  const list = [...items];
  if (list.length === 0) {
    return EMPTY;
  }
  if (list.length === 1) {
    return list[0];
  }
  const parts: Layout[] = [list[0]];
  for (const item of list.slice(1)) {
    parts.push(separator);
    parts.push(item);
  }
  return new Fill(parts);
}

/**
 * Direct children, for generic traversal.
 *
 * `IfBreak` reports **no** children: its branches are reachable only through
 * the mode that selects them, and traversals that treat them as
 * unconditional children -- break propagation above all -- get it wrong.
 */
export function childrenOf(node: Layout): readonly Layout[] {
  if (node instanceof Concat || node instanceof Fill) {
    return node.parts;
  }
  if (node instanceof Group || node instanceof Indent || node instanceof Align) {
    return [node.contents];
  }
  return [];
}
