// Ported from tests/test_tier1.py.
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { Construct, DEFAULT_STYLE, SemicolonMode, Style } from '../../../../src/core/format/Style.js';
import { verify } from '../../../../src/core/format/Verify.js';
import { tiles } from '../../../../src/core/format/rules/decls.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-19` -- Tier 1 declarations and their bodies (`P3-2`), ported from pssfmt
 * `tests/test_tier1.py`. Each test pins a decision rather than a rendering:
 * brace placement, where members go, blank lines, and -- most of all -- comments.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const fmt = (src: string, style: Style = DEFAULT_STYLE): string => formatSource(api, src, { style });

/** Formatting is stable and reproduces `src` exactly. */
function roundtrips(src: string, style: Style = DEFAULT_STYLE): void {
  const once = fmt(src, style);
  expect(once).toBe(src);
  expect(fmt(once, style)).toBe(once);
}

// ---------------------------------------------------------------------------
// Structure
// ---------------------------------------------------------------------------

suite(title('tier1: braces'), () => {
  it('a body breaks and members are indented', () => {
    expect(fmt('package p { struct s {} }\n')).toBe('package p {\n    struct s {}\n}\n');
  });

  it('an empty body stays flat', () => {
    for (const spelling of ['component c { }\n', 'component c {\n}\n', 'component c {}\n']) {
      expect(fmt(spelling)).toBe('component c {}\n');
    }
  });

  it('one space before the brace', () => {
    expect(fmt('component  c{}\n')).toBe('component c {}\n');
  });

  it('the closing brace returns to the construct column', () => {
    expect(fmt('package p {\n    component c {\n        action a {}\n}\n}\n')).toBe(
      'package p {\n    component c {\n        action a {}\n    }\n}\n',
    );
  });

  it.each(['struct', 'buffer', 'stream', 'state', 'resource'])('all five struct kinds: %s', (kind) => {
    expect(fmt(`package p { ${kind} s { } }\n`)).toBe(`package p {\n    ${kind} s {}\n}\n`);
  });

  it('a declaration drops its optional semicolon', () => {
    expect(fmt('package p {\n    struct s {};\n}\n')).toBe('package p {\n    struct s {}\n}\n');
  });

  it('preserve keeps it on the line it terminates', () => {
    roundtrips('package p {\n    struct s {};\n}\n', new Style({ optionalSemicolon: SemicolonMode.PRESERVE }));
  });
});

suite(title('tier1: indentation comes from the style'), () => {
  it('indent width is honoured', () => {
    const out = fmt('package p { struct s { int x; } }\n', new Style({ indentWidth: 2 }));
    expect(out).toBe('package p {\n  struct s {\n    int x;\n  }\n}\n');
  });

  it('a per construct override reaches the rule', () => {
    const style = new Style({ indentOverrides: { [Construct.STRUCT_BODY]: 8 } });
    const out = fmt('package p { struct s { int x; } }\n', style);
    expect(out).toContain('\n            int x;\n');
    expect(out).toContain('\n    struct s {\n');
  });

  it('members under indented by the author are re anchored', () => {
    expect(fmt('component c {\nint x;\n}\n')).toBe('component c {\n    int x;\n}\n');
  });

  it('relative indentation inside a moved member survives', () => {
    const src = 'struct s {\nconstraint c {\n    x < 1;\n}\n}\n';
    expect(fmt(src)).toBe('struct s {\n    constraint c {\n        x < 1;\n    }\n}\n');
  });
});

suite(title('tier1: blank lines'), () => {
  it('a blank line between members is kept', () => {
    roundtrips('package p {\n    struct a {}\n\n    struct b {}\n}\n');
  });

  it('two blank lines are clamped to one', () => {
    expect(fmt('package p {\n    struct a {}\n\n\n\n    struct b {}\n}\n')).toBe(
      'package p {\n    struct a {}\n\n    struct b {}\n}\n',
    );
  });

  it('the clamp is the style value', () => {
    expect(fmt('package p {\n    struct a {}\n\n    struct b {}\n}\n', new Style({ maxBlankLines: 0 }))).toBe(
      'package p {\n    struct a {}\n    struct b {}\n}\n',
    );
  });

  // `T-47` -- `S-4`, reverted, and pinned so it stays reverted.
  it('a blank line at a brace is kept', () => {
    roundtrips('package p {\n\n    struct a {}\n\n}\n');
  });

  it('no blank line is invented after the opening brace', () => {
    roundtrips('package p {\n    struct a {}\n}\n');
  });

  it('blank runs are clamped wherever they are', () => {
    expect(fmt('package p {\n\n\n    struct a {}\n\n\n}\n')).toBe('package p {\n\n    struct a {}\n\n}\n');
  });
});

suite(title('tier1: nothing is reordered'), () => {
  it('members keep their order', () => {
    const src = 'package p {\n    struct z {}\n    struct a {}\n    struct m {}\n}\n';
    const lines = fmt(src).split('\n').slice(0, -1);
    expect(lines.slice(1, -1).map((l) => l.trim())).toEqual(['struct z {}', 'struct a {}', 'struct m {}']);
  });
});

// ---------------------------------------------------------------------------
// Comments -- where the data loss lives
// ---------------------------------------------------------------------------

suite(title('tier1: comments'), () => {
  it('a comment above a member stays above it', () => {
    roundtrips('package p {\n    // why\n    struct s {}\n}\n');
  });

  it('a blank line between comment and member survives', () => {
    roundtrips('package p {\n    // why\n\n    struct s {}\n}\n');
  });

  it('a comment above a member moves with it', () => {
    expect(fmt('package p {\n// why\nstruct s {}\n}\n')).toBe('package p {\n    // why\n    struct s {}\n}\n');
  });

  it('a trailing comment stays on its line', () => {
    roundtrips('package p {\n    struct s {}  // why\n}\n');
  });

  it('a trailing comment after a nested declaration survives', () => {
    roundtrips('package p {\n    struct s {\n        int x;\n    }  // end s\n}\n');
  });

  it('a trailing comment after the opening brace survives', () => {
    expect(fmt('package p { // note\n    buffer b { rand bit[8] x; }\n}\n')).toBe(
      'package p { // note\n    buffer b {\n        rand bit[8] x;\n    }\n}\n',
    );
  });

  it.each([
    ['empty body', 'component c { // note\n}\n'],
    ['block comment', 'component c { /* note */\n    action a {}\n}\n'],
    ['enum', 'enum e { // note\n    A,\n    B\n}\n'],
  ])('every opening brace keeps its trailing comment: %s', (_id, src) => {
    roundtrips(src);
  });

  it('a comment alone before the closing brace survives', () => {
    roundtrips('package p {\n    struct s {}\n\n    // TODO more\n}\n');
  });

  it('a comment in an otherwise empty body', () => {
    roundtrips('package p {\n    // nothing here yet\n}\n');
  });

  it('a block comment interior is never re anchored', () => {
    const src = 'package p {\n    /* +----+\n       | ab |\n       +----+ */\n    struct s {}\n}\n';
    expect(fmt(src)).toContain('       | ab |\n');
  });

  it('a file header comment stays at the top', () => {
    roundtrips('// SPDX-License-Identifier: Apache-2.0\n\npackage p {}\n');
  });
});

suite(title('tier1: payloads are never moved'), () => {
  it('a target template body is untouched', () => {
    const src = 'component c {\n    exec body C = """\ndo_it();\n""";\n}\n';
    expect(fmt(src)).toContain('\ndo_it();\n');
  });
});

// ---------------------------------------------------------------------------
// Bailing out
// ---------------------------------------------------------------------------

suite(title('tier1: it declines rather than guesses'), () => {
  it.each([
    ['lone backslash', 'component c {\n    int x = 1;\n    \\\n}\n'],
    ['unclosed string', 'package p {\n    string s = "never closed;\n    int x = 1;\n}\n'],
  ])('a lexical error in a body is reproduced not deleted: %s', (_id, src) => {
    const out = fmt(src);
    for (const fragment of ['\\', '"never closed']) {
      if (src.includes(fragment)) {
        expect(out).toContain(fragment);
      }
    }
  });

  it('output is stable', () => {
    for (const src of [
      'component c {\n    int x = 1;\n    \\\n}\n',
      'package p {\n    struct s {};\n}\n',
      'package p {\n\n\n    struct s {}\n\n\n}\n',
    ]) {
      const once = fmt(src);
      expect(fmt(once), once).toBe(once);
    }
  });
});

// ---------------------------------------------------------------------------
// The tiling invariant
// ---------------------------------------------------------------------------

describe('tier1: members must tile the body', () => {
  it.each([
    ['contiguous', [[0, 2], [3, 5]], 0, 5, true],
    ['single', [[0, 5]], 0, 5, true],
    ['empty-range', [], 3, 2, true],
    ['empty-but-tokens', [], 0, 5, false],
    ['gap', [[0, 2], [4, 5]], 0, 5, false],
    ['short-at-start', [[1, 5]], 0, 5, false],
    ['short-at-end', [[0, 4]], 0, 5, false],
    ['overlap', [[0, 3], [2, 5]], 0, 5, false],
  ] as [string, [number, number][], number, number, boolean][])('tiles: %s', (_id, spans, first, last, expected) => {
    expect(tiles(spans, first, last)).toBe(expected);
  });
});

suite(title('tier1: no token is ever lost'), () => {
  it.each([
    ['stray semicolon', 'package p {\n    struct s {}\n    ;\n}\n'],
    ['annotation', 'package p {\n    @foo struct s {}\n}\n'],
    ['incomplete member', 'component c {\n    int x = ;\n}\n'],
    ['keyword with no name', 'package p {\n    struct }\n}\n'],
    ['unbalanced inner', 'package p {\n    struct s { int } }\n}\n'],
    ['two on one line', 'component c {\n    action a {} action b {}\n}\n'],
  ])('the tokens survive: %s', (_id, src) => {
    expect(verify(api, src, fmt(src))).toEqual([]);
  });
});

suite(title('tier1: the trailing comment floor'), () => {
  const RAGGED = 'component a {\n    int x; // one\n    int yy;   // two\n}\n';
  const ALIGNED = 'component a {\n    int x;   // one\n    int yy;  // two\n}\n';

  it('the default is the status quo', () => {
    expect(fmt(RAGGED)).toBe('component a {\n    int x; // one\n    int yy; // two\n}\n');
  });

  it('a wider floor widens a ragged run', () => {
    expect(fmt(RAGGED, new Style({ spacesBeforeTrailingComment: 4 }))).toBe(
      'component a {\n    int x;    // one\n    int yy;    // two\n}\n',
    );
  });

  it.each([1, 4])('an aligned run keeps its own columns under either value: %d', (floor) => {
    expect(fmt(ALIGNED, new Style({ spacesBeforeTrailingComment: floor }))).toBe(ALIGNED);
  });

  it('it does not widen the other columns', () => {
    const src = 'component a {\n    int x = 1; // one\n    int y = 2; // two\n}\n';
    const out = fmt(src, new Style({ spacesBeforeTrailingComment: 4 }));
    expect(out).toContain('int x = 1;    // one');
    expect(out).not.toContain('int x  = 1');
  });

  it('zero is refused', () => {
    expect(() => new Style({ spacesBeforeTrailingComment: 0 })).toThrow(RangeError);
  });

  it('it is idempotent', () => {
    const style = new Style({ spacesBeforeTrailingComment: 4 });
    const once = fmt(RAGGED, style);
    expect(fmt(once, style)).toBe(once);
  });
});
