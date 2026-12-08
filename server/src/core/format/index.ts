/**
 * The PSS formatter, ported from pssfmt. Work in progress: the layout engine,
 * the token/CST view, comment attachment, the escape hatches, the null
 * formatter, the emit boundary, the verifier/fail-safe, the style policy and
 * option tables (`styleFromTable`) so far. The rule layer lives under `rules/`
 * and is not re-exported yet.
 */

export * from './layout/index.js';
export {
  CHANNEL_BOM,
  CHANNEL_DEFAULT,
  CHANNEL_ERROR,
  CHANNEL_ML_COMMENT,
  CHANNEL_SL_COMMENT,
  CHANNEL_WS,
  CstNode,
  Token,
  TokenStream,
  cstApiOf,
  parse,
  tokenize,
} from './Cst.js';
export type { Cst, CstApi, RawCst, RawCstNode, RawToken } from './Cst.js';
export { Comment, DEFAULT_MAX_BLANK_LINES, Trivia, TriviaMap } from './Trivia.js';
export { DIRECTIVES, Hatches, NO_HATCHES, directiveOf, scanHatches, verbatimLines } from './Hatches.js';
export type { Directive, HatchRegion } from './Hatches.js';
export { NullResult, emitNull, formatNull } from './Null.js';
export {
  DEFAULT_FINISH_OPTIONS,
  applyLineEnding,
  detectLineEnding,
  finish,
  normalize,
  resolveLineEnding,
} from './Finish.js';
export type { FinishOptions, LineEndingSource } from './Finish.js';
export {
  BraceMode,
  BreakMode,
  Construct,
  DEFAULT_SPACING,
  DEFAULT_STYLE,
  LineEnding,
  PackMode,
  SPACED,
  SemicolonMode,
  Site,
  Spacing,
  Style,
  TIGHT,
} from './Style.js';
export type { Overrides, StyleInit } from './Style.js';
export { ConfigError, OPTIONS, SUPPORTED_VERSION, closeMatch, styleFromTable } from './Config.js';
export type { Option } from './Config.js';
export {
  SafeResult,
  Violation,
  checkParseErrors,
  checkTokenEquivalence,
  formatSafely,
  nullFormatter,
  verify,
} from './Verify.js';
export type { FormatSafelyOptions, Formatter, SemicolonAllowance, VerifyOptions, ViolationKind } from './Verify.js';
