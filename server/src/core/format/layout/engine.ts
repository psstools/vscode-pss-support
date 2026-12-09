/**
 * The layout engine: break propagation, `fits`, and `best`.
 *
 * Ported from pssfmt `layout/engine.py`. Two passes, in this order, and the
 * order is the point:
 *
 * 1. `propagateBreaks` walks the tree bottom-up and marks every group that
 *    *contains* a forced break as broken. Without it, an inner `HardLine`
 *    would be measured as zero width and the output would be
 *    flat-with-a-newline-in-it.
 *
 * 2. `render` walks top-down with an explicit command stack, choosing flat or
 *    broken per group by asking `fits` whether the group's contents -- *plus
 *    whatever must follow on the same line* -- stay inside `printWidth`.
 *
 * Column alignment is deliberately **not** here. It runs after line breaking
 * (`align.ts`), so it can never influence a fit decision.
 *
 * `render` takes an optional `trace` array and appends a `Decision` for every
 * group it resolves (and a `Visit` for every watched node it reaches). That is
 * the mechanism behind `--explain`; nothing here knows what a rule is.
 */

import {
  Align,
  BreakParent,
  Concat,
  Fill,
  Group,
  HardLine,
  IfBreak,
  Indent,
  Layout,
  Line,
  SoftLine,
  Text,
  Verbatim,
} from './ir.js';
import { expandTabs, widthOf } from './width.js';

export const MODE_BREAK = 1;
export const MODE_FLAT = 2;
export type Mode = typeof MODE_BREAK | typeof MODE_FLAT;

/** Why one group was laid out the way it was. */
export interface Decision {
  readonly kind: 'decision';
  readonly group: Group;
  /** What the engine chose. */
  readonly broke: boolean;
  /**
   * Why. `"forced"` -- the group contains a hard break, so no measuring
   * happened. `"too-wide"` -- measured and did not fit. `"fits"` -- measured
   * and did. `"inherited"` -- an enclosing group was already flat.
   */
  readonly reason: 'forced' | 'too-wide' | 'fits' | 'inherited';
  /** 1-based output line the group begins on, and the column it begins at. */
  readonly line: number;
  readonly column: number;
  /** Columns left on that line when the choice was made. */
  readonly available: number;
}

/**
 * Where a watched node started producing output. Answers *which* node was
 * producing a given line, which is the question a user actually arrives with.
 */
export interface Visit {
  readonly kind: 'visit';
  readonly node: Layout;
  readonly line: number;
  readonly column: number;
}

/**
 * Columns `doc` would occupy laid out flat.
 *
 * For explaining a decision after the fact: `fits` answers yes/no and stops
 * early; this is the "by how much". A `HardLine` cannot be flat; a document
 * containing one has its width reported up to that break.
 */
export function flatWidth(doc: Layout, tabWidth = 4): number {
  let total = 0;
  const stack: Layout[] = [doc];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node instanceof Text) {
      total += widthOf(node.value);
    } else if (node instanceof Concat || node instanceof Fill) {
      for (let i = node.parts.length - 1; i >= 0; i--) {
        stack.push(node.parts[i]);
      }
    } else if (node instanceof Group || node instanceof Indent || node instanceof Align) {
      stack.push(node.contents);
    } else if (node instanceof IfBreak) {
      stack.push(node.flatContents);
    } else if (node instanceof Line) {
      total += 1;
    } else if (node instanceof Verbatim) {
      const nl = node.value.indexOf('\n');
      if (nl >= 0) {
        return total + widthOf(expandTabs(node.value.slice(0, nl), total, tabWidth));
      }
      total += widthOf(expandTabs(node.value, total, tabWidth));
    } else if (node instanceof HardLine) {
      return total;
    }
    // SoftLine and BreakParent are zero-width when flat.
  }
  return total;
}

// --------------------------------------------------------------------------
// Pass 1 -- break propagation
// --------------------------------------------------------------------------

/**
 * Map each group to whether it must render broken.
 *
 * A group breaks if it contains a `HardLine`, a `BreakParent`, a `Verbatim`,
 * or an already-broken group -- or if it was built with `shouldBreak`.
 * `IfBreak` branches are **not** traversed. The walk is iterative, so deep
 * trees cannot overflow the stack. Keyed on node identity (pssfmt keys on
 * `id()`).
 */
export function propagateBreaks(doc: Layout): Map<Layout, boolean> {
  const broken = new Map<Layout, boolean>();
  // node -> does this subtree contain a forced break
  const forces = new Map<Layout, boolean>();

  const stack: Array<[Layout, boolean]> = [[doc, false]];
  while (stack.length > 0) {
    const [node, visited] = stack.pop()!;
    if (!visited) {
      if (forces.has(node)) {
        continue;
      }
      stack.push([node, true]);
      if (node instanceof Concat || node instanceof Fill) {
        for (const child of node.parts) {
          stack.push([child, false]);
        }
      } else if (node instanceof Group || node instanceof Indent || node instanceof Align) {
        stack.push([node.contents, false]);
      }
      // IfBreak: no children, on purpose. Text/lines/Verbatim: leaves.
      continue;
    }

    if (node instanceof HardLine || node instanceof BreakParent || node instanceof Verbatim) {
      forces.set(node, true);
    } else if (node instanceof Concat || node instanceof Fill) {
      forces.set(node, node.parts.some((c) => forces.get(c) ?? false));
    } else if (node instanceof Indent || node instanceof Align) {
      forces.set(node, forces.get(node.contents) ?? false);
    } else if (node instanceof Group) {
      const isBroken = node.shouldBreak || (forces.get(node.contents) ?? false);
      broken.set(node, isBroken);
      // A broken group propagates outward: its newlines are real.
      forces.set(node, isBroken);
    } else {
      forces.set(node, false);
    }
  }

  return broken;
}

// --------------------------------------------------------------------------
// Indentation state
// --------------------------------------------------------------------------

/**
 * An indentation prefix and its display width. Both are carried because they
 * diverge under `useTabs`: the prefix is what gets written, the length is
 * what `fits` measures against.
 */
interface Ind {
  readonly value: string;
  readonly length: number;
}

const ROOT_IND: Ind = { value: '', length: 0 };

function makeIndent(ind: Ind, width: number, useTabs: boolean, tabWidth: number): Ind {
  if (width <= 0) {
    return ind;
  }
  let added: string;
  if (useTabs && tabWidth > 0) {
    added = '\t'.repeat(Math.floor(width / tabWidth)) + ' '.repeat(width % tabWidth);
  } else {
    added = ' '.repeat(width);
  }
  return { value: ind.value + added, length: ind.length + width };
}

/**
 * Indent to column `target`, padding with spaces even under `useTabs`. The
 * existing prefix is kept when it already reaches the target, so
 * tab-indented code stays tab-indented.
 */
function makeAlign(ind: Ind, target: number): Ind {
  if (target < 0) {
    target = 0;
  }
  if (target >= ind.length) {
    return { value: ind.value + ' '.repeat(target - ind.length), length: target };
  }
  return { value: ' '.repeat(target), length: target };
}

type Cmd = readonly [Ind, Mode, Layout];

// --------------------------------------------------------------------------
// Pass 2 -- fits
// --------------------------------------------------------------------------

/**
 * Does `nextCmd` -- and everything that must follow it on this line -- fit in
 * `width` remaining columns?
 *
 * Returns as soon as a newline is reached in break mode. `restCmds` is
 * consumed from its end, i.e. in the order `render` would process it.
 */
function fits(
  nextCmd: Cmd,
  restCmds: readonly Cmd[],
  width: number,
  broken: Map<Layout, boolean>,
  groupModes: Map<string, Mode>,
  mustBeFlat = false,
): boolean {
  if (width < 0) {
    return false;
  }

  let restIdx = restCmds.length;
  const cmds: Cmd[] = [nextCmd];

  while (width >= 0) {
    if (cmds.length === 0) {
      if (restIdx === 0) {
        return true;
      }
      restIdx -= 1;
      cmds.push(restCmds[restIdx]);
      continue;
    }

    const [ind, mode, doc] = cmds.pop()!;

    if (doc instanceof Text) {
      width -= widthOf(doc.value);
    } else if (doc instanceof Concat || doc instanceof Fill) {
      for (let i = doc.parts.length - 1; i >= 0; i--) {
        cmds.push([ind, mode, doc.parts[i]]);
      }
    } else if (doc instanceof Indent) {
      cmds.push([ind, mode, doc.contents]);
    } else if (doc instanceof Align) {
      cmds.push([ind, mode, doc.contents]);
    } else if (doc instanceof Group) {
      if (mustBeFlat && (broken.get(doc) ?? false)) {
        return false;
      }
      const groupMode = (broken.get(doc) ?? false) ? MODE_BREAK : mode;
      cmds.push([ind, groupMode, doc.contents]);
    } else if (doc instanceof IfBreak) {
      const groupMode =
        doc.groupId !== undefined ? (groupModes.get(doc.groupId) ?? MODE_FLAT) : mode;
      const chosen = groupMode === MODE_BREAK ? doc.breakContents : doc.flatContents;
      cmds.push([ind, mode, chosen]);
    } else if (doc instanceof HardLine) {
      return true;
    } else if (doc instanceof Line || doc instanceof SoftLine) {
      if (mode === MODE_BREAK) {
        return true;
      }
      if (doc instanceof Line) {
        width -= 1;
      }
    } else if (doc instanceof Verbatim) {
      // Exempt from width accounting. A multi-line payload ends the line; a
      // single-line one contributes nothing and cannot force a break.
      if (doc.value.includes('\n')) {
        return true;
      }
    } else if (doc instanceof BreakParent) {
      // no output
    } else {
      throw new TypeError(`unknown Layout node in fits: ${String(doc)}`);
    }
  }

  return false;
}

// --------------------------------------------------------------------------
// Pass 2 -- render
// --------------------------------------------------------------------------

/**
 * Drop trailing spaces and tabs from the emitted output. Called before every
 * newline, so a line that turns out to hold nothing does not leave its
 * eagerly-emitted indentation behind as trailing whitespace.
 */
function trimTrailingSpace(out: string[]): void {
  while (out.length > 0) {
    const stripped = out[out.length - 1].replace(/[ \t]+$/, '');
    if (stripped) {
      out[out.length - 1] = stripped;
      return;
    }
    out.pop();
  }
}

export interface RenderOptions {
  /** Default 100. */
  printWidth?: number;
  /** Default false. */
  useTabs?: boolean;
  /** Default 4. */
  tabWidth?: number;
  /**
   * If given, one `Decision` is appended per group resolved and one `Visit`
   * per watched node reached, in the order the engine reached them. Never
   * consulted by the layout itself.
   */
  trace?: Array<Decision | Visit>;
  /**
   * Nodes to record a `Visit` for (pssfmt: a container of `id()`s). Anything
   * with `has`, so a live `Map` can be handed in before it has been filled.
   * Requires `trace`.
   */
  watch?: { has(node: Layout): boolean };
}

/**
 * Lay `doc` out into text.
 *
 * The result uses `\n` throughout; translating to CRLF belongs to the
 * `line_ending` option at the emit boundary, not to the engine.
 */
export function render(doc: Layout, options: RenderOptions = {}): string {
  const printWidth = options.printWidth ?? 100;
  const useTabs = options.useTabs ?? false;
  const tabWidth = options.tabWidth ?? 4;
  const trace = options.trace;
  const watch = options.watch;

  const broken = propagateBreaks(doc);
  const groupModes = new Map<string, Mode>();

  const out: string[] = [];
  let pos = 0;
  let line = 1;
  let shouldRemeasure = false;

  const cmds: Cmd[] = [[ROOT_IND, MODE_BREAK, doc]];

  while (cmds.length > 0) {
    const [ind, mode, node] = cmds.pop()!;

    if (watch !== undefined && watch.has(node)) {
      trace!.push({ kind: 'visit', node, line, column: pos });
    }

    if (node instanceof Text) {
      out.push(node.value);
      pos += widthOf(node.value);
    } else if (node instanceof Concat) {
      for (let i = node.parts.length - 1; i >= 0; i--) {
        cmds.push([ind, mode, node.parts[i]]);
      }
    } else if (node instanceof Indent) {
      cmds.push([makeIndent(ind, node.width, useTabs, tabWidth), mode, node.contents]);
    } else if (node instanceof Align) {
      cmds.push([makeAlign(ind, pos + node.offset), mode, node.contents]);
    } else if (node instanceof BreakParent) {
      // no output
    } else if (node instanceof Verbatim) {
      out.push(node.value);
      // Measured through `expandTabs`: a Verbatim holds the author's bytes,
      // which may contain a tab that `widthOf` would reject.
      const nl = node.value.lastIndexOf('\n');
      if (nl >= 0) {
        const tail = node.value.slice(nl + 1);
        pos = widthOf(expandTabs(tail, 0, tabWidth));
        line += node.value.split('\n').length - 1;
      } else {
        pos += widthOf(expandTabs(node.value, pos, tabWidth));
      }
    } else if (node instanceof Group) {
      const isBroken = broken.get(node) ?? false;
      if (mode === MODE_FLAT && !shouldRemeasure) {
        const inner: Mode = isBroken ? MODE_BREAK : MODE_FLAT;
        cmds.push([ind, inner, node.contents]);
        if (node.id !== undefined) {
          groupModes.set(node.id, inner);
        }
        if (trace !== undefined) {
          trace.push({
            kind: 'decision',
            group: node,
            broke: inner === MODE_BREAK,
            reason: isBroken ? 'forced' : 'inherited',
            line,
            column: pos,
            available: printWidth - pos,
          });
        }
        continue;
      }
      shouldRemeasure = false;
      let chosen: Mode;
      let why: Decision['reason'];
      if (isBroken) {
        chosen = MODE_BREAK;
        why = 'forced';
      } else {
        const flatCmd: Cmd = [ind, MODE_FLAT, node.contents];
        const ok = fits(flatCmd, cmds, printWidth - pos, broken, groupModes);
        chosen = ok ? MODE_FLAT : MODE_BREAK;
        why = ok ? 'fits' : 'too-wide';
      }
      if (node.id !== undefined) {
        groupModes.set(node.id, chosen);
      }
      if (trace !== undefined) {
        trace.push({
          kind: 'decision',
          group: node,
          broke: chosen === MODE_BREAK,
          reason: why,
          line,
          column: pos,
          available: printWidth - pos,
        });
      }
      cmds.push([ind, chosen, node.contents]);
    } else if (node instanceof IfBreak) {
      const groupMode =
        node.groupId !== undefined ? (groupModes.get(node.groupId) ?? MODE_FLAT) : mode;
      const chosen = groupMode === MODE_BREAK ? node.breakContents : node.flatContents;
      cmds.push([ind, mode, chosen]);
    } else if (node instanceof Fill) {
      pushFill(node, ind, mode, cmds, broken, groupModes, printWidth - pos);
    } else if (node instanceof Line || node instanceof SoftLine || node instanceof HardLine) {
      const hard = node instanceof HardLine;
      if (mode === MODE_FLAT && !hard) {
        if (node instanceof Line) {
          out.push(' ');
          pos += 1;
        }
        continue;
      }
      if (hard) {
        // A hard break inside an otherwise-flat region means every later
        // group on this stack was measured against a line that no longer
        // exists. Re-measure the next one.
        shouldRemeasure = true;
      }
      trimTrailingSpace(out);
      const blanks = node instanceof HardLine ? node.blankBefore : 0;
      out.push('\n'.repeat(1 + blanks));
      out.push(ind.value);
      pos = ind.length;
      line += 1 + blanks;
    } else {
      throw new TypeError(`unknown Layout node in render: ${String(node)}`);
    }
  }

  trimTrailingSpace(out);
  return out.join('');
}

/**
 * One step of greedy fill.
 *
 * Measures the *pair* (this item, separator, next item) rather than the item
 * alone -- measuring the item alone overflows by exactly the separator's
 * width. Only two items are decided per step; the rest is pushed back as a
 * smaller `Fill` and re-measured against the width remaining *then*.
 */
function pushFill(
  node: Fill,
  ind: Ind,
  mode: Mode,
  cmds: Cmd[],
  broken: Map<Layout, boolean>,
  groupModes: Map<string, Mode>,
  rem: number,
): void {
  const parts = node.parts;
  if (parts.length === 0) {
    return;
  }

  const content = parts[0];
  const contentFlat: Cmd = [ind, MODE_FLAT, content];
  const contentBreak: Cmd = [ind, MODE_BREAK, content];

  if (parts.length === 1) {
    const contentFits = fits(contentFlat, [], rem, broken, groupModes, true);
    cmds.push(contentFits ? contentFlat : contentBreak);
    return;
  }

  const separator = parts[1];
  const sepFlat: Cmd = [ind, MODE_FLAT, separator];
  const sepBreak: Cmd = [ind, MODE_BREAK, separator];

  // The common separator is `Text(",") + Line`, and that comma lands on the
  // line the item ends even when the Line breaks. Passing the separator as a
  // *rest* command in break mode charges it and then stops at its newline.
  const tailBreak: Cmd[] = [[ind, MODE_BREAK, separator]];
  const contentFits = fits(contentFlat, tailBreak, rem, broken, groupModes, true);

  if (parts.length === 2) {
    if (contentFits) {
      cmds.push(sepFlat);
      cmds.push(contentFlat);
    } else {
      cmds.push(sepBreak);
      cmds.push(contentBreak);
    }
    return;
  }

  const remaining: Cmd = [ind, mode, new Fill(parts.slice(2))];
  const pair = new Concat([content, separator, parts[2]]);
  // Same accounting one item further along.
  const pairTail: Cmd[] = parts.length > 3 ? [[ind, MODE_BREAK, parts[3]]] : [];
  const pairFits = fits([ind, MODE_FLAT, pair], pairTail, rem, broken, groupModes, true);

  // Pushed in reverse: content is processed first.
  cmds.push(remaining);
  if (pairFits) {
    cmds.push(sepFlat);
    cmds.push(contentFlat);
  } else if (contentFits) {
    cmds.push(sepBreak);
    cmds.push(contentFlat);
  } else {
    cmds.push(sepBreak);
    cmds.push(contentBreak);
  }
}
