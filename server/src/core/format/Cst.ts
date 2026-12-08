/**
 * Token stream and concrete syntax tree, as the formatter sees them.
 *
 * The TypeScript view of Python pssparser's `pssparser.tokens` and
 * `pssparser.cst`. The parser is never imported here: a caller hands in a
 * module, `cstApiOf` feature-detects `tokenize`/`parseCst` on it, and
 * everything below works on that. A pssparser without them (3.7.2) yields
 * `undefined`, so the formatter can be switched off rather than failing to
 * load.
 *
 * Offsets are UTF-16 (what VS Code positions use); `line` is 1-based.
 */

/** Code: keywords, identifiers, literals, punctuation. */
export const CHANNEL_DEFAULT = 0;
/** Whitespace, newlines included. */
export const CHANNEL_WS = 10;
/** A `//` comment, its line terminator included. */
export const CHANNEL_SL_COMMENT = 11;
/** A block comment. */
export const CHANNEL_ML_COMMENT = 12;
/** A character the lexer could not match. */
export const CHANNEL_ERROR = 13;
/** A leading byte-order mark. */
export const CHANNEL_BOM = 14;

/** A token as the parser package reports it. */
export interface RawToken {
  readonly index: number;
  readonly type: number;
  readonly channel: number;
  /** First code point, inclusive. */
  readonly start: number;
  /** Last code point, inclusive. */
  readonly stop: number;
  readonly line: number;
  /** Column in code points. */
  readonly col: number;
  readonly utf16Start: number;
  /** Exclusive. */
  readonly utf16End: number;
  readonly text: string;
}

/** A CST node as the parser package reports it. Token indices of -1 mean none. */
export type RawCstNode =
  | {
      readonly kind: 'rule';
      readonly rule: string;
      readonly ruleIndex: number;
      readonly start: number;
      readonly stop: number;
      readonly children: readonly RawCstNode[];
    }
  | { readonly kind: 'token'; readonly token: number }
  | { readonly kind: 'error'; readonly token: number };

export interface RawCst {
  readonly tokens: readonly RawToken[];
  readonly root: RawCstNode | null;
  readonly numSyntaxErrors: number;
}

/** The part of the parser package the formatter needs. */
export interface CstApi {
  tokenize(src: string): readonly RawToken[];
  parseCst(src: string): RawCst;
  /** Symbolic token type name, or `''`. Optional: names are cosmetic. */
  tokenTypeName?(type: number): string;
}

/**
 * The formatter API of a loaded parser module, or `undefined` when the module
 * predates it (no `parseCst`). The module must already be initialised.
 */
export function cstApiOf(mod: unknown): CstApi | undefined {
  if (mod === null || (typeof mod !== 'object' && typeof mod !== 'function')) {
    return undefined;
  }
  const m = mod as Record<string, unknown>;
  if (typeof m.parseCst !== 'function' || typeof m.tokenize !== 'function') {
    return undefined;
  }
  const api: CstApi = {
    tokenize: m.tokenize as CstApi['tokenize'],
    parseCst: m.parseCst as CstApi['parseCst'],
  };
  if (typeof m.tokenTypeName === 'function') {
    api.tokenTypeName = m.tokenTypeName as (type: number) => string;
  }
  return api;
}

/** One lexed token, trivia included. */
export class Token {
  /** Position in the stream, 0-based and contiguous. */
  readonly index: number;
  readonly type: number;
  readonly typeName: string;
  readonly channel: number;
  /** 1-based line of the token's first character. */
  readonly line: number;
  /** 0-based column in code points (pssparser's `col`). */
  readonly col: number;
  /** UTF-16 offset of the first character, inclusive. */
  readonly start: number;
  /** UTF-16 offset just past the token. */
  readonly end: number;
  /** The source text exactly as written. */
  readonly text: string;

  constructor(raw: RawToken, typeName = '') {
    this.index = raw.index;
    this.type = raw.type;
    this.typeName = typeName;
    this.channel = raw.channel;
    this.line = raw.line;
    this.col = raw.col;
    this.start = raw.utf16Start;
    this.end = raw.utf16End;
    this.text = raw.text;
    Object.freeze(this);
  }

  /** Whitespace, comments and byte-order marks. Error characters are not. */
  get isTrivia(): boolean {
    return (
      this.channel === CHANNEL_WS ||
      this.channel === CHANNEL_SL_COMMENT ||
      this.channel === CHANNEL_ML_COMMENT ||
      this.channel === CHANNEL_BOM
    );
  }

  get isComment(): boolean {
    return this.channel === CHANNEL_SL_COMMENT || this.channel === CHANNEL_ML_COMMENT;
  }

  get isError(): boolean {
    return this.channel === CHANNEL_ERROR;
  }
}

/** Every token of a source, in order; concatenated they are the source. */
export class TokenStream implements Iterable<Token> {
  readonly tokens: readonly Token[];

  constructor(tokens: readonly Token[]) {
    this.tokens = Object.freeze([...tokens]);
  }

  get length(): number {
    return this.tokens.length;
  }

  at(index: number): Token | undefined {
    return this.tokens[index];
  }

  [Symbol.iterator](): Iterator<Token> {
    return this.tokens[Symbol.iterator]();
  }

  get text(): string {
    return this.tokens.map((t) => t.text).join('');
  }

  /**
   * Characters the lexer could not match. Lexer errors only: an unterminated
   * construct can lex cleanly, so this is never a substitute for
   * `Cst.numSyntaxErrors`.
   */
  get numErrors(): number {
    return this.tokens.reduce((n, t) => n + (t.isError ? 1 : 0), 0);
  }

  /** The default-channel tokens. */
  code(): Token[] {
    return this.tokens.filter((t) => t.channel === CHANNEL_DEFAULT);
  }
}

/** One node of a concrete syntax tree: a rule, a matched token, or an error token. */
export class CstNode {
  private kids: readonly CstNode[] | undefined;

  constructor(
    private readonly raw: RawCstNode,
    private readonly stream: TokenStream,
  ) {}

  get isRule(): boolean {
    return this.raw.kind === 'rule';
  }

  get isError(): boolean {
    return this.raw.kind === 'error';
  }

  /** The grammar rule name, or `''` for a terminal. */
  get ruleName(): string {
    return this.raw.kind === 'rule' ? this.raw.rule : '';
  }

  /** A terminal's stream index; -1 for a rule or a token with no text (EOF, missing). */
  get tokenIndex(): number {
    return this.raw.kind === 'rule' ? -1 : this.raw.token;
  }

  get token(): Token | undefined {
    const i = this.tokenIndex;
    return i < 0 ? undefined : this.stream.at(i);
  }

  get children(): readonly CstNode[] {
    if (this.kids === undefined) {
      this.kids =
        this.raw.kind === 'rule'
          ? Object.freeze(this.raw.children.map((c) => new CstNode(c, this.stream)))
          : Object.freeze([]);
    }
    return this.kids;
  }

  /** First stream index spanned, inclusive. */
  get startToken(): number {
    return this.raw.kind === 'rule' ? this.raw.start : this.raw.token;
  }

  /** Last stream index spanned, inclusive. */
  get stopToken(): number {
    return this.raw.kind === 'rule' ? this.raw.stop : this.raw.token;
  }

  /** This node and its descendants, pre-order. */
  *walk(): IterableIterator<CstNode> {
    const stack: CstNode[] = [this];
    while (stack.length > 0) {
      const node = stack.pop()!;
      yield node;
      const kids = node.children;
      for (let i = kids.length - 1; i >= 0; i--) {
        stack.push(kids[i]);
      }
    }
  }
}

/** A parse: the tree and the token stream it indexes. */
export interface Cst {
  readonly tokens: TokenStream;
  /** `null` only when the source could not be decoded. */
  readonly root: CstNode | null;
  /** Zero when the source matched the grammar. */
  readonly numSyntaxErrors: number;
}

function streamOf(api: CstApi, raws: readonly RawToken[]): TokenStream {
  const name = api.tokenTypeName;
  return new TokenStream(raws.map((r) => new Token(r, name ? name(r.type) : '')));
}

/** Lossless tokenization of `src`. */
export function tokenize(api: CstApi, src: string): TokenStream {
  return streamOf(api, api.tokenize(src));
}

/** Parse-only CST of `src`. Syntax errors are counted, not thrown. */
export function parse(api: CstApi, src: string): Cst {
  const raw = api.parseCst(src);
  const tokens = streamOf(api, raw.tokens);
  return Object.freeze({
    tokens,
    root: raw.root ? new CstNode(raw.root, tokens) : null,
    numSyntaxErrors: raw.numSyntaxErrors,
  });
}
