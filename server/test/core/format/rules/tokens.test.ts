// Ported from tests/test_tokens.py, through the shipped `formatSource` (imports and declaration
// headers are `decls` rules). Added here (no Python counterpart): direct `emitSpan` checks over the
// import vocabulary, so the emitter is exercised on its own as well as through the driver.
import { describe, it, expect } from 'vitest';

import { tokenize, type CstApi } from '../../../../src/core/format/Cst.js';
import { render } from '../../../../src/core/format/layout/index.js';
import { Site, Spacing, Style, DEFAULT_STYLE } from '../../../../src/core/format/Style.js';
import { TriviaMap } from '../../../../src/core/format/Trivia.js';
import { verify } from '../../../../src/core/format/Verify.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import {
  WORD,
  Wrap,
  emitSpan,
  floorGap,
  mustSeparate,
  originalGap,
  type TokenLike,
  type Vocabulary,
} from '../../../../src/core/format/rules/tokens.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/** `T-21` -- emitting tokens with computed spacing (ported from pssfmt `tests/test_tokens.py`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

/** The two attributes `mustSeparate` reads. */
const tok = (text: string, typeName = 'ID'): TokenLike => ({ text, typeName });

const fmt = (src: string, style?: Style): string => formatSource(api, src, style ? { style } : {});

// ---------------------------------------------------------------------------
// What the style decides
// ---------------------------------------------------------------------------

suite(title('tokens: normalisation'), () => {
  it.each([
    ['already-canonical', 'import a::b;\n', 'import a::b;\n'],
    ['spaced-out', 'import  a :: b ;\n', 'import a::b;\n'],
    ['wildcard', 'import a::*  ;\n', 'import a::*;\n'],
    ['wrapped', 'import\na::b;\n', 'import a::b;\n'],
  ])('an import is written out [%s]', (_id, src, expected) => {
    expect(fmt(src)).toBe(expected);
  });

  // The same character, two sites: picking MULTIPLICATIVE would emit `import pkg:: * ;`.
  it('the wildcard is not multiplication', () => {
    expect(fmt('import pkg::*;\n')).toBe('import pkg::*;\n');
  });

  it.each([
    ['extra-space', 'struct  s {}\n', 'struct s {}\n'],
    ['tight-colon', 'struct s:base_s {}\n', 'struct s : base_s {}\n'],
    ['spaced-out', 'component  c  :  b  {}\n', 'component c : b {}\n'],
    ['pure', 'pure  component c {}\n', 'pure component c {}\n'],
    ['wrapped', 'component\nc\n:\nb {}\n', 'component c : b {}\n'],
    ['action', 'component c {\n    action  a:b {}\n}\n', 'component c {\n    action a : b {}\n}\n'],
  ])('a header is written out [%s]', (_id, src, expected) => {
    expect(fmt(src)).toBe(expected);
  });
});

suite(title('tokens: the gaps come from the style'), () => {
  it('the inheritance colon follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.COLON_INHERITANCE]: new Spacing(0, 0) } });
    expect(fmt('struct s : base_s {}\n', style)).toBe('struct s:base_s {}\n');
  });

  it('the scope resolution gap follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.SCOPE_RESOLUTION]: new Spacing(1, 1) } });
    expect(fmt('import a::b;\n', style)).toBe('import a :: b;\n');
  });

  it('the semicolon gap follows its site', () => {
    const style = new Style({ spacingOverrides: { [Site.SEMICOLON]: new Spacing(1, 0) } });
    expect(fmt('import a::b;\n', style)).toBe('import a::b ;\n');
  });

  // Composition is order-independent: one space between `b` and `;`, not two.
  it('a gap is the maximum not the sum', () => {
    const style = new Style({
      spacingOverrides: { [Site.SCOPE_RESOLUTION]: new Spacing(1, 1), [Site.SEMICOLON]: new Spacing(1, 1) },
    });
    expect(fmt('import a::b;\n', style)).toBe('import a :: b ;\n');
  });
});

// ---------------------------------------------------------------------------
// What the style must not be allowed to decide
// ---------------------------------------------------------------------------

describe('tokens: tokens never merge', () => {
  it.each([
    ['keyword-ident', tok('package', 'TOK_PACKAGE'), tok('p'), true],
    ['ident-digit', tok('a'), tok('1', 'DEC_LITERAL'), true],
    ['ident-scope', tok('a'), tok('::', 'TOK_DOUBLE_COLON'), false],
    ['scope-star', tok('::', 'TOK_DOUBLE_COLON'), tok('*', 'TOK_ASTERISK'), false],
    ['star-semi', tok('*', 'TOK_ASTERISK'), tok(';', 'TOK_SEMICOLON'), false],
    ['ident-brace', tok('c'), tok('{', 'TOK_LCBRACE'), false],
    ['escaped-brace', tok('\\esc', 'ESCAPED_ID'), tok('{', 'TOK_LCBRACE'), true],
    ['keyword-escaped', tok('component', 'TOK_COMPONENT'), tok('\\esc', 'ESCAPED_ID'), true],
    ['escaped-escaped', tok('\\a', 'ESCAPED_ID'), tok('\\b', 'ESCAPED_ID'), true],
  ] as const)('must separate [%s]', (_id, left, right, expected) => {
    expect(mustSeparate(left, right)).toBe(expected);
  });

  // P3-4: `&&` and `<<` are tokens, `>>` and `--` are not.
  it.each([
    ['and-and', tok('&', 'TOK_SINGLE_AND'), tok('&', 'TOK_SINGLE_AND'), true],
    ['lt-lt', tok('<', 'TOK_LT'), tok('<', 'TOK_LT'), true],
    ['gt-gt', tok('>', 'TOK_GT'), tok('>', 'TOK_GT'), false],
    ['minus-minus', tok('-', 'TOK_MINUS'), tok('-', 'TOK_MINUS'), false],
  ] as const)('operator pairs are a lexical question now [%s]', (_id, left, right, expected) => {
    expect(mustSeparate(left, right)).toBe(expected);
  });
});

suite(title('tokens: tokens never merge (whole file)'), () => {
  // `ESCAPED_ID` runs to the next whitespace, so `\esc{` would be one token.
  it('an escaped identifier survives a zero gap style', () => {
    const style = new Style({ spacingOverrides: { [Site.BRACE_OPEN]: new Spacing(0, 0) } });
    const out = fmt('component \\top-level_c {}\n', style);
    expect(out).toBe('component \\top-level_c {}\n');
    expect(verify(api, 'component \\top-level_c {}\n', out)).toEqual([]);
  });

  // `component\esc` lexes as two tokens, so only the floor catches it.
  it('an escaped identifier is delimited on the left too', () => {
    expect(fmt('component \\esc {}\n')).toBe('component \\esc {}\n');
  });

  // Every site tightened at once -- the worst a style can do.
  it.each(['import a::b;\n', 'struct s : base_s {}\n', 'component \\esc {}\n', 'pure component c : b {}\n'])(
    'a zero everywhere style still emits valid tokens: %j',
    (src) => {
      const style = new Style({
        spacingOverrides: Object.fromEntries(Object.values(Site).map((site) => [site, new Spacing(0, 0)])),
      });
      expect(verify(api, src, fmt(src, style))).toEqual([]);
    },
  );
});

// ---------------------------------------------------------------------------
// What it declines
// ---------------------------------------------------------------------------

suite(title('tokens: it declines rather than guesses'), () => {
  it.each([
    ['declaration', 'struct s : b {} // why\n'],
    ['import', 'package p {\n    import a::b; // why\n}\n'],
  ])('a same line comment is left alone [%s]', (_id, src) => {
    expect(fmt(src)).toBe(src);
  });

  // A leading own-line comment would be dropped, not just misplaced, if not declined.
  it.each([
    ['before-brace', 'component c\n    // why\n{}\n'],
    ['mid-header', 'component\n// why\nc {}\n'],
    ['block-before-brace', 'component c\n/* why */\n{}\n'],
    ['import-before-scope', 'package p {\n    import a\n    // why\n    ::b;\n}\n'],
    ['import-after-keyword', 'package p {\n    import\n    // why\n    a::b;\n}\n'],
  ])('an own line comment is left alone [%s]', (_id, src) => {
    expect(fmt(src)).toBe(src);
  });

  it('an import function is not an import statement', () => {
    const src = 'component c {\n    import target function read;\n}\n';
    expect(fmt(src)).toBe(src);
  });
});

suite(title('tokens: no token is ever lost'), () => {
  it.each([
    'import a::b;\n',
    'import  a :: * ;\n',
    'struct s:base_s {}\n',
    'component \\top-level_c {}\n',
    'package p {\n    import a::*;\n    struct s : b {}\n}\n',
    'struct s<int W=8> : base_s {}\n',
    'component c /* why */ {}\n',
  ])('the tokens survive: %j', (src) => {
    expect(verify(api, src, fmt(src))).toEqual([]);
  });

  it.each(['import  a :: b ;\n', 'component\nc\n:\nb {}\n', 'component \\esc {}\n'])('output is stable: %j', (src) => {
    const once = fmt(src);
    expect(fmt(once)).toBe(once);
  });
});

// `sitesAt` through its real consumer: the same token type comes out two ways in one span.
suite(title('tokens: the caller can override a site'), () => {
  it('one token type two gaps', () => {
    expect(fmt('struct s {\n    int n = a--1;\n}\n')).toBe('struct s {\n    int n = a - -1;\n}\n');
  });

  // `(` is WORD in the expression vocabulary and is still spaced right: only the override can do that.
  it('an override beats the vocabulary entry', () => {
    expect(fmt('struct s {\n    int n = f( a );\n}\n')).toBe('struct s {\n    int n = f(a);\n}\n');
  });
});

it('the WORD sentinel is not a site', () => {
  // Three states -- a site, no site, not expected -- kept distinct.
  expect(WORD).not.toBeNull();
  expect(WORD).not.toBeUndefined();
  expect(Object.values(Site) as unknown[]).not.toContain(WORD);
});

// ---------------------------------------------------------------------------
// Additions: emitSpan driven directly (no Python counterpart)
// ---------------------------------------------------------------------------

it('floorGap raises a zero gap only where the tokens would relex', () => {
  expect(floorGap(0, tok('a'), tok('b'))).toBe(1);
  expect(floorGap(0, tok('a'), tok(';', 'TOK_SEMICOLON'))).toBe(0);
  expect(floorGap(3, tok('a'), tok('b'))).toBe(3);
});

/** pssfmt `decls._IMPORT_VOCABULARY`. */
const IMPORT_VOCABULARY: Vocabulary = {
  TOK_IMPORT: WORD,
  ID: WORD,
  ESCAPED_ID: WORD,
  TOK_DOUBLE_COLON: Site.SCOPE_RESOLUTION,
  TOK_ASTERISK: WORD,
  TOK_SEMICOLON: Site.SEMICOLON,
};

suite(title('tokens: emitSpan'), () => {
  const ctxOf = (src: string, style: Style = DEFAULT_STYLE) => ({
    style,
    trivia: new TriviaMap(tokenize(api, src)),
  });

  /** Emit every code token of `src` and render it, or `null` on decline. */
  function emitAll(src: string, style: Style = DEFAULT_STYLE, vocab = IMPORT_VOCABULARY): string | null {
    const ctx = ctxOf(src, style);
    const out = emitSpan(ctx, 0, ctx.trivia.codeIndices.length - 1, vocab);
    return out === null ? null : render(out);
  }

  it.each([
    ['import a::b;', 'import a::b;'],
    ['import  a :: b ;', 'import a::b;'],
    ['import a::*  ;', 'import a::*;'],
    ['import\na::b;', 'import a::b;'],
  ])('an import is written out: %j', (src, expected) => {
    expect(emitAll(src)).toBe(expected);
  });

  it('the gaps come from the style, as a maximum not a sum', () => {
    const style = new Style({
      spacingOverrides: { [Site.SCOPE_RESOLUTION]: new Spacing(1, 1), [Site.SEMICOLON]: new Spacing(1, 1) },
    });
    expect(emitAll('import a::b;', style)).toBe('import a :: b ;');
  });

  it('a zero gap never merges two words', () => {
    const style = new Style({ spacingOverrides: { [Site.SCOPE_RESOLUTION]: new Spacing(0, 0) } });
    expect(emitAll('import a::b;', style)).toBe('import a::b;');
    expect(emitAll('import \\esc ::b;', style)).toBe('import \\esc ::b;');
  });

  it('declines a token type the vocabulary does not name', () => {
    const { TOK_DOUBLE_COLON: _drop, ...noScope } = IMPORT_VOCABULARY;
    expect(emitAll('import a::b;', DEFAULT_STYLE, noScope)).toBeNull();
  });

  it.each(['import a // why\n::b;', 'import a /* why */ ::b;', 'import\n// why\na::b;'])(
    'declines a comment between two tokens: %j',
    (src) => {
      expect(emitAll(src)).toBeNull();
    },
  );

  it('sitesAt overrides the vocabulary for one position', () => {
    const ctx = ctxOf('import a::b;');
    const out = emitSpan(ctx, 0, ctx.trivia.codeIndices.length - 1, IMPORT_VOCABULARY, {
      sitesAt: new Map([[1, Site.ASSIGN]]),
    });
    expect(render(out!)).toBe('import a ::b;');
  });

  it('breakAt breaks with a continuation indent only when it must', () => {
    const ctx = ctxOf('import aaaaaaaa::bbbbbbbb;');
    const out = emitSpan(ctx, 0, ctx.trivia.codeIndices.length - 1, IMPORT_VOCABULARY, { breakAt: 3 })!;
    expect(render(out)).toBe('import aaaaaaaa::bbbbbbbb;');
    expect(render(out, { printWidth: 12 })).toBe('import aaaaaaaa::\n    bbbbbbbb;');
  });

  it('a wrap outside the span is refused rather than sliced', () => {
    const ctx = ctxOf('import a::b;');
    const out = emitSpan(ctx, 0, ctx.trivia.codeIndices.length - 1, IMPORT_VOCABULARY, {
      wrap: new Wrap('argument_list', 0, 99),
    });
    expect(render(out!)).toBe('import a::b;');
  });

  it('originalGap measures the author spacing on one line, and null across lines', () => {
    const one = ctxOf('import a  ::b;').trivia;
    expect(originalGap(one, one.codeIndices, 2)).toBe(2);
    const two = ctxOf('import\na::b;').trivia;
    expect(originalGap(two, two.codeIndices, 1)).toBeNull();
  });
});
