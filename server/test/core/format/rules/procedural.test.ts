// Ported from tests/test_procedural.py. Every test formats a whole file through
// the shipped `formatSource`.
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { Style } from '../../../../src/core/format/Style.js';
import { formatSafely } from '../../../../src/core/format/Verify.js';
import { REGISTRY, formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-36` -- function bodies (`P3-11`).
 *
 * Every test here works from **deliberately mis-indented input**: the corpus is
 * hand-written in the house style and its function bodies already look like
 * what the rule produces, so it can only show that the rule does no harm. What
 * is left to test is that a function nobody has formatted comes out formatted.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const fmt = (src: string, style?: Style): string => formatSource(api, src, style ? { style } : {});
const lines = (s: string): string[] => s.split('\n');

suite(title('procedural: it is reached at all'), () => {
  it('the rule is registered', () => {
    // A rule that is not registered formats nothing and fails no test.
    expect(REGISTRY.has('function_decl')).toBe(true);
  });

  it('a function body is no longer reproduced verbatim', () => {
    const out = fmt('component c {\nfunction void f() {\nint x;\n}\n}\n');
    expect(out).toBe('component c {\n    function void f() {\n        int x;\n    }\n}\n');
  });
});

suite(title('procedural: the block'), () => {
  it('the brace moves onto the header line', () => {
    const out = fmt('component c {\n    function void f()\n    {\n        int x;\n    }\n}\n');
    expect(out).toContain('function void f() {');
    expect(out).not.toContain('\n    {\n');
  });

  it('the body is indented one level', () => {
    const out = fmt('component c {\nfunction void f() {\nint x;\nint y;\n}\n}\n');
    expect(lines(out).slice(2, 4)).toEqual(['        int x;', '        int y;']);
  });

  it('indent width reaches it', () => {
    const out = fmt('component c {\nfunction void f() {\nint x;\n}\n}\n', new Style({ indentWidth: 2 }));
    expect(lines(out)[2]).toBe('    int x;');
  });

  it('a blank run is collapsed to the limit', () => {
    const out = fmt('component c {\n    function void f() {\n        int x;\n\n\n\n\n        int y;\n    }\n}\n');
    expect(out).not.toContain('\n\n\n');
    expect(out).toContain('        int x;\n\n        int y;');
  });

  it('blank lines between statements survive', () => {
    // A blank line is the author grouping things.
    const out = fmt('component c {\n    function void f() {\n        int x;\n\n        int y;\n    }\n}\n');
    expect(out).toContain('        int x;\n\n        int y;');
  });

  it('an empty body closes immediately', () => {
    const out = fmt('component c {\n    function void f() {   }\n}\n');
    expect(out).toBe('component c {\n    function void f() {}\n}\n');
  });
});

suite(title('procedural: one-line bodies'), () => {
  it('a one-line body is opened', () => {
    // 117 of the corpus's 118 functions are written open.
    const out = fmt('component c {\n    function bit[32] g(int ch) { return ch * 4; }\n}\n');
    expect(out).toBe(
      'component c {\n    function bit[32] g(int ch) {\n        return ch * 4;\n    }\n}\n',
    );
  });
});

suite(title('procedural: comments'), () => {
  it('a comment above a statement moves with it', () => {
    const out = fmt('component c {\nfunction void f() {\n// why\nint x;\n}\n}\n');
    expect(out).toContain('        // why\n        int x;');
  });

  it('a trailing comment stays on its line', () => {
    const out = fmt('component c {\nfunction void f() {\nint x; // why\n}\n}\n');
    expect(out).toContain('        int x; // why');
  });

  it('a comment alone in a body survives', () => {
    const out = fmt('component c {\nfunction void f() {\n// nothing yet\n}\n}\n');
    expect(out).toContain('// nothing yet');
  });
});

suite(title('procedural: what is left alone'), () => {
  it('a hand-built table inside a body survives', () => {
    const out = fmt(
      'component c {\n    function void f() {\n        bit[32]  expected;\n        bit[32]  actual;\n    }\n}\n',
    );
    expect(out).toContain('        bit[32]  expected;\n        bit[32]  actual;');
  });
});

suite(title('procedural: the trailing semicolon merge'), () => {
  it('a declaration keeps its semicolon on its line', () => {
    const out = fmt('component c {\n    function void f() {\n        int x;\n        int y;\n    }\n}\n');
    expect(lines(out).slice(2, 4)).toEqual(['        int x;', '        int y;']);
  });

  it('no line is a lone semicolon', () => {
    const out = fmt(
      'component c {\n    function void f() {\n        int a;\n        int b;\n        int c;\n    }\n}\n',
    );
    expect(lines(out).some((l) => l.trim() === ';')).toBe(false);
  });
});

// Not in pssfmt's tests: the extension's own pin that a PSS 3.1 template
// string (`{{ }}` and `{% %}` regions) inside an exec block is never re-laid out.
suite(title('procedural: 3.1 template strings stay verbatim'), () => {
  it('an exec target template keeps its regions byte for byte', () => {
    const body = '   do_it( {{ x }} );\n  {% if x %}  y();{% endif %}\n';
    const out = fmt(`component c {\nint  x;\nexec body C = """\n${body}""";\n}\n`);
    expect(out).toBe(`component c {\n    int  x;\n    exec body C = """\n${body}""";\n}\n`);
  });
});

const SOURCES = [
  'component c {\nfunction void f() {\nint x;\n}\n}\n',
  'component c {\n    function bit[32] g(int ch) { return ch * 4; }\n}\n',
  'component c {\n    function void f() {   }\n}\n',
  'component c {\n    function void f() {\n        // only a comment\n    }\n}\n',
  'package p {\n    pure component c {}\n}\n',
];

suite(title('procedural: safety'), () => {
  it.each(SOURCES)('the verifier accepts it [%#]', (src) => {
    const result = formatSafely(api, src, (s) => fmt(s));
    expect(result.ok, result.diagnostic()).toBe(true);
  });

  it.each(SOURCES)('it is idempotent [%#]', (src) => {
    const once = fmt(src);
    expect(fmt(once)).toBe(once);
  });

  it('a function with no braces is reproduced', () => {
    // A prototype-only declaration reaches no block; `block` falls back to
    // reproducing the whole node when it finds no braces.
    const src = 'component c {\n    function void f();\n}\n';
    const result = formatSafely(api, src, (s) => fmt(s));
    expect(result.ok).toBe(true);
    expect(result.text).toContain('function void f();');
  });
});
