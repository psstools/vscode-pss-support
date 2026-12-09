/**
 * The layout engine -- Layout IR, line breaking, and column alignment.
 *
 * Ported from pssfmt `layout/`. **Dependency-free by construction**: nothing
 * under this directory imports the parser, the AST or any other formatter
 * module, so it can be built and tested against hand-written trees alone.
 */

export {
  ALIGN_MARK,
  PAD_MARK,
  AlignMode,
  GroupBoundary,
  alignText,
  columnStop,
  stripMarks,
} from './align.js';
export type { AlignOptions } from './align.js';
export { MODE_BREAK, MODE_FLAT, propagateBreaks, render } from './engine.js';
export {
  BREAK_PARENT,
  EMPTY,
  HARDLINE,
  LINE,
  SOFTLINE,
  SPACE,
  Align,
  BreakParent,
  Concat,
  Fill,
  Group,
  HardLine,
  IfBreak,
  Indent,
  Line,
  SoftLine,
  Text,
  Verbatim,
  alignTo,
  childrenOf,
  concat,
  fillWith,
  group,
  indent,
  join,
  text,
} from './ir.js';
export type { Layout } from './ir.js';
export { widthOf } from './width.js';
