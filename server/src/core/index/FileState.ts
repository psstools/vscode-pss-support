import { GlobalScope } from '../ast/generated/index.js';
import { Diagnostic } from '../types/Diagnostic.js';

/**
 * Per-file state: holds the AST, diagnostics, and dependency information
 * for a single PSS source file.
 */
export class FileState {
  public readonly uri: string;
  public version: number;
  /** The source text the current AST was built from. */
  public text: string;
  /**
   * The last text that parsed, linked in place of `text` while `text` has a
   * syntax error (see WorkspaceIndex.ensureParsed). Undefined until one has.
   */
  public lastGoodText: string | undefined;
  public ast: GlobalScope | null;
  /** The last link could not parse `text` (a syntax error). */
  public parseFailed: boolean;
  public syntaxDiagnostics: Diagnostic[];
  public semanticDiagnostics: Diagnostic[];
  /** URIs of files this file depends on (imports, type references) */
  public dependencies: Set<string>;
  /** URIs of files that depend on this file */
  public dependents: Set<string>;

  constructor(uri: string, version: number = 0) {
    this.uri = uri;
    this.version = version;
    this.text = '';
    this.lastGoodText = undefined;
    this.ast = null;
    this.parseFailed = false;
    this.syntaxDiagnostics = [];
    this.semanticDiagnostics = [];
    this.dependencies = new Set();
    this.dependents = new Set();
  }

  /** All diagnostics (syntax + semantic) for this file. */
  public get diagnostics(): Diagnostic[] {
    return [...this.syntaxDiagnostics, ...this.semanticDiagnostics];
  }
}
