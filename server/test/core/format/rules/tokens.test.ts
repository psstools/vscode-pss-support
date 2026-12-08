// Ported from tests/test_tokens.py. Every test there that goes through `format_source` formats an
// import, a declaration header or a declaration body -- all `decls` rules, not ported yet -- so those
// are `it.skip` (DECLS_RULES). The driver is ported; without `decls` they would pass vacuously.
// Ported live: the `must_separate` tables and the WORD sentinel test. Added here (no Python
// counterpart): direct `emitSpan` checks over the import vocabulary, using the dev parser, so the
// emitter is exercised before the driver lands.
import { describe, it, expect } from 'vitest';

import { tokenize, type CstApi } from '../../../../src/core/format/Cst.js';
import { render } from '../../../../src/core/format/layout/index.js';
import { Site, Spacing, Style, DEFAULT_STYLE } from '../../../../src/core/format/Style.js';
import { TriviaMap } from '../../../../src/core/format/Trivia.js';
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

const DECLS_RULES = 'needs decls rules (6d3c)';

/** The two attributes `mustSeparate` reads. */
const tok = (text: string, typeName = 'ID'): TokenLike => ({ text, typeName });

// ---------------------------------------------------------------------------
// What the style decides (all through format_source)
// ---------------------------------------------------------------------------

describe('tokens: normalisation', () => {
  for (const id of ['already-canonical', 'spaced-out', 'wildcard', 'wrapped']) {
    it.skip(`an import is written out [${id}] (${DECLS_RULES})`, () => {});
  }
  it.skip(`the wildcard is not multiplication (${DECLS_RULES})`, () => {});
  for (const id of ['extra-space', 'tight-colon', 'spaced-out', 'pure', 'wrapped', 'action']) {
    it.skip(`a header is written out [${id}] (${DECLS_RULES})`, () => {});
  }
});

describe('tokens: the gaps come from the style', () => {
  it.skip(`the inheritance colon follows its site (${DECLS_RULES})`, () => {});
  it.skip(`the scope resolution gap follows its site (${DECLS_RULES})`, () => {});
  it.skip(`the semicolon gap follows its site (${DECLS_RULES})`, () => {});
  it.skip(`a gap is the maximum not the sum (${DECLS_RULES})`, () => {});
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

  it.skip(`an escaped identifier survives a zero gap style (${DECLS_RULES})`, () => {});
  it.skip(`an escaped identifier is delimited on the left too (${DECLS_RULES})`, () => {});
  for (let i = 0; i < 4; i++) {
    it.skip(`a zero everywhere style still emits valid tokens [${i}] (${DECLS_RULES})`, () => {});
  }
});

// ---------------------------------------------------------------------------
// What it declines
// ---------------------------------------------------------------------------

describe('tokens: it declines rather than guesses', () => {
  for (const id of ['declaration', 'import']) {
    it.skip(`a same line comment is left alone [${id}] (${DECLS_RULES})`, () => {});
  }
  for (const id of ['before-brace', 'mid-header', 'block-before-brace', 'import-before-scope', 'import-after-keyword']) {
    it.skip(`an own line comment is left alone [${id}] (${DECLS_RULES})`, () => {});
  }
  it.skip(`an import function is not an import statement (${DECLS_RULES})`, () => {});
});

describe('tokens: no token is ever lost', () => {
  for (let i = 0; i < 7; i++) {
    it.skip(`the tokens survive [${i}] (${DECLS_RULES})`, () => {});
  }
  for (let i = 0; i < 3; i++) {
    it.skip(`output is stable [${i}] (${DECLS_RULES})`, () => {});
  }
});

describe('tokens: the caller can override a site', () => {
  it.skip(`one token type two gaps (${DECLS_RULES})`, () => {});
  it.skip(`an override beats the vocabulary entry (${DECLS_RULES})`, () => {});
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
