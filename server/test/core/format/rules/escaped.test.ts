// Ported from tests/test_escaped.py. The match-arm composition site is `it.skip`: it lives in the
// procedural rules, which are not ported yet (6d4).
import { describe, it, expect } from 'vitest';

import { parse, type CstApi } from '../../../../src/core/format/Cst.js';
import { DEFAULT_STYLE, Site, Spacing, type Style } from '../../../../src/core/format/Style.js';
import { verify } from '../../../../src/core/format/Verify.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { floorGap, mustSeparate } from '../../../../src/core/format/rules/tokens.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-29` -- escaped identifiers (`P3-10`, section 4.4), ported from pssfmt
 * `tests/test_escaped.py`.
 *
 * An escaped identifier runs from its backslash to the next whitespace
 * character, so here whitespace is the token's terminator: deleting it makes a
 * *different program* that still parses. A floor only some composition sites
 * consult is not a floor, so the sites are enumerated below.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const RULES_6D4 = 'needs procedural (6d4c)';

/** Every gap the rules can reach configured to zero, so a floor cannot hide behind the default. */
const TIGHT = DEFAULT_STYLE.evolve({
  spacingOverrides: Object.fromEntries(Object.values(Site).map((site) => [site, new Spacing(0, 0)])),
});

/** The tokens of `src` as `[type, text]` pairs. */
const lex = (src: string): [string, string][] =>
  [...parse(api, src).tokens].filter((t) => t.typeName !== 'EOF').map((t) => [t.typeName, t.text]);

/** Every escaped identifier in `src`, in order. */
const escapedIds = (src: string): string[] =>
  [...parse(api, src).tokens].filter((t) => t.typeName === 'ESCAPED_ID').map((t) => t.text);

/** Formats `src` and checks the output still says what the input said. */
function assertSafe(src: string, style: Style = DEFAULT_STYLE): string {
  const out = formatSource(api, src, { style });
  expect(verify(api, src, out), 'verifier rejected the output').toEqual([]);
  expect(formatSource(api, out, { style }), 'not idempotent').toBe(out);
  expect(escapedIds(out), 'an escaped identifier changed').toEqual(escapedIds(src));
  return out;
}

// ---------------------------------------------------------------------------
// What the lexer actually does
// ---------------------------------------------------------------------------

suite(title('escaped: the lexical facts'), () => {
  it.each([
    '{', '}', '(', ')', '[', ']', ';', ',', '.', ':', '=', '+', '-', '*',
    '/', '<', '>', '&', '|', '!', '?', '@', '#', '%', '^', '~', '$',
    'x', '0', '_', '\\y', '"s"',
  ])('no gap swallows whatever follows: %j', (follower) => {
    expect(lex(`\\esc${follower}`)).toEqual([['ESCAPED_ID', `\\esc${follower}`]]);
  });

  const gaps = [' ', '  ', '\t', '\n', '\r\n', '\n    ', ' \t ', '\n\n'];
  const followers = ['{', ';', 'x', ')', '\\y'];
  it.each(gaps.flatMap((gap) => followers.map((f) => [gap, f])))('any whitespace terminates: %j %j', (gap, f) => {
    expect(lex(`\\esc${gap}${f}`)[0]).toEqual(['ESCAPED_ID', '\\esc']);
  });

  it('the backslash is required', () => {
    expect(lex('esc')[0][0]).toBe('ID');
  });
});

// ---------------------------------------------------------------------------
// The floor
// ---------------------------------------------------------------------------

describe('escaped: the floor', () => {
  const tok = (text: string, typeName = 'ESCAPED_ID') => ({ text, typeName });

  it('separated on the right', () => {
    expect(mustSeparate(tok('\\esc'), tok('{', 'TOK_LCBRACE'))).toBe(true);
  });

  it('separated on the left', () => {
    expect(mustSeparate(tok('component', 'TOK_COMPONENT'), tok('\\esc'))).toBe(true);
  });

  it('two escaped identifiers', () => {
    expect(mustSeparate(tok('\\a'), tok('\\b'))).toBe(true);
  });

  it('floor raises zero to one', () => {
    expect(floorGap(0, tok('\\esc'), tok('{', 'TOK_LCBRACE'))).toBe(1);
  });

  it('floor never lowers', () => {
    expect(floorGap(3, tok('\\esc'), tok('{', 'TOK_LCBRACE'))).toBe(3);
  });

  it('floor leaves a harmless pair alone', () => {
    expect(floorGap(0, tok('a', 'ID'), tok(';', 'TOK_SEMI'))).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Every place two tokens are written next to each other
// ---------------------------------------------------------------------------

suite(title('escaped: every composition site'), () => {
  it('emit span', () => {
    const out = assertSafe('package p {\n    struct s {\n        int \\x ;\n    }\n}\n', TIGHT);
    expect(out).toContain('\\x ;');
  });

  it('header meets its brace', () => {
    const out = assertSafe('package p {\n    component /* c */ \\esc {\n        int x;\n    }\n}\n', TIGHT);
    expect(out).toContain('\\esc {');
  });

  it.skip(`a match arm meets its statement (${RULES_6D4})`, () => {
    const out = assertSafe(
      'component c {\n    function void f() {\n        match (n) {\n            [0]: \\esc = 1;\n' +
        '        }\n    }\n}\n',
      TIGHT,
    );
    expect(out).toContain(': \\esc');
  });

  it('declaration meets a stray semicolon', () => {
    const out = assertSafe('package p {\n    struct s {\n        \\x ;\n    }\n}\n');
    expect(out).toContain('\\x ;');
  });
});

// ---------------------------------------------------------------------------
// The identifier in each position the rules can put it
// ---------------------------------------------------------------------------

suite(title('escaped: in every position'), () => {
  it.each([
    'package \\p {\n    struct s {\n        int x;\n    }\n}\n',
    'package p {\n    component \\c {\n        int x;\n    }\n}\n',
    'package p {\n    struct \\s {\n        int x;\n    }\n}\n',
    'package p {\n    struct s {\n        int \\x;\n    }\n}\n',
    'package p {\n    struct s {\n        \\t x;\n    }\n}\n',
    'package p {\n    struct s {\n        int x = \\y;\n    }\n}\n',
    'package p {\n    struct s {\n        int x = \\a + \\b;\n    }\n}\n',
    'package p {\n    struct s {\n        constraint \\c {\n            \\x > 0;\n        }\n    }\n}\n',
    'package p {\n    component c {\n        action \\a {\n            activity {\n                \\s1;\n' +
      '            }\n        }\n    }\n}\n',
    'package p {\n    import \\pkg::*;\n}\n',
    'package p {\n    typedef int \\t;\n}\n',
    'package p {\n    struct s {\n        \\a \\b;\n    }\n}\n',
  ])('position: %j', (src) => {
    assertSafe(src, TIGHT);
  });
});

suite(title('escaped: the ones that look like other syntax'), () => {
  it.each([
    '\\busa+index', '\\-clock', '\\***error-condition***', '\\net1/\\net2',
    '\\{a,b}', '\\a*(b+c)', '\\cpu3', '\\a;b', '\\//not-a-comment',
    '\\/*not-a-comment*/', '\\"not-a-string"',
  ])('survives as one token: %s', (name) => {
    const src = `package p {\n    struct s {\n        int ${name} ;\n    }\n}\n`;
    expect(escapedIds(src), 'the sample is not what it looks like').toEqual([name]);
    assertSafe(src, TIGHT);
  });
});

// ---------------------------------------------------------------------------
// Line breaking
// ---------------------------------------------------------------------------

suite(title('escaped: breaking'), () => {
  const name = '\\a-very-long-escaped-identifier-name';
  const src = `package p {\n    struct s {\n        int x = ${name} + ${name} + ${name};\n    }\n}\n`;

  it('a long initializer still breaks', () => {
    const out = assertSafe(src);
    expect(out.split('int x =')[1].split(';')[0], `expected the initializer to break:\n${out}`).toContain('\n');
  });

  it('a broken line never splits an identifier', () => {
    const out = formatSource(api, src);
    expect(escapedIds(out)).toEqual(escapedIds(src));
    const prefix = name.replace(/e+$/, '');
    for (const line of out.split('\n')) {
      expect(!line.includes(prefix) || line.includes(name), line).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// The corpus
// ---------------------------------------------------------------------------

suite(title('escaped: the corpus sample'), () => {
  it('the fields are formatted and still spaced', () => {
    const src = 'package p {\n    struct s {\n        int \\busa+index    ;\n        int \\-clock ;\n    }\n}\n';
    const out = assertSafe(src);
    expect(out).toContain('int \\busa+index ;');
    expect(out).toContain('int \\-clock ;');
  });
});
