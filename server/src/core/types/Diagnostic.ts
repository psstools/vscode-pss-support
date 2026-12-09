import { SourceRange } from './SourceRange.js';

export enum DiagnosticSeverity {
  Error = 1,
  Warning = 2,
  Information = 3,
  Hint = 4,
}

/** The LSP's diagnostic tags; a client may render `Deprecated` struck through. */
export enum DiagnosticTag {
  Unnecessary = 1,
  Deprecated = 2,
}

export interface Diagnostic {
  range: SourceRange;
  severity: DiagnosticSeverity;
  code?: string;
  source?: string;
  message: string;
  /** File ID from the AST -- used for routing diagnostics to the correct file. */
  fileId?: number;
  relatedInformation?: DiagnosticRelatedInformation[];
  tags?: DiagnosticTag[];
  /** The documentation page for `code` (LSP `codeDescription.href`). */
  codeDescription?: { href: string };
}

export interface DiagnosticRelatedInformation {
  location: { uri: string; range: SourceRange };
  message: string;
  /** File ID from the AST -- used for routing diagnostics to the correct file. */
  fileId?: number;
}
