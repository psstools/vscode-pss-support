// Ported from tests/test_one_line.py. Branches live in procedural code, activities and
// constraints, whose rules are not ported yet: the tests that need them are `it.skip` with a 6d4
// label, their bodies kept so they can be switched on as those rules land.
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { DEFAULT_STYLE, Style } from '../../../../src/core/format/Style.js';
import { formatSafely } from '../../../../src/core/format/Verify.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * A branch the author wrote on one line stays on one line (ported from pssfmt
 * `tests/test_one_line.py`): `if (x) { y = 0; }` is kept, in procedural code, activities and
 * constraints, and so are `foreach`/`repeat`/`while`. A body the author broke is never joined; an
 * `if`/`else` chain is kept whole or opened whole, and opens out past `printWidth`.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const PROCEDURAL = 'needs procedural rules (6d4)';
const ACTIVITIES = 'needs activity rules (6d4)';
const CONSTRAINTS = 'needs constraint rules (6d4)';

const fmt = (src: string, style: Style = DEFAULT_STYLE): string => formatSource(api, src, { style });
const formatter = (s: string): string => fmt(s);

const inFunction = (...lines: string[]): string =>
  'component c {\n    function void f(int n) {\n' + lines.map((l) => `        ${l}\n`).join('') + '    }\n}\n';

const inActivity = (...lines: string[]): string =>
  'component c {\n    action a {\n        rand int x;\n        activity {\n' +
  lines.map((l) => `            ${l}\n`).join('') +
  '        }\n    }\n}\n';

const inConstraint = (...lines: string[]): string =>
  'component c {\n    action a {\n        rand int x;\n        constraint c1 {\n' +
  lines.map((l) => `            ${l}\n`).join('') +
  '        }\n    }\n}\n';

suite(title('oneLine: procedural'), () => {
  // Split from pssfmt's one parametrized test: the already-canonical cases pass today.
  it.each([
    ['if-else', 'if (n > 0) { n = 0; } else { n = 1; }', 'if (n > 0) { n = 0; } else { n = 1; }'],
    ['repeat', 'repeat (4) { n = n + 1; }', 'repeat (4) { n = n + 1; }'],
  ])('kept and normalised [%s]', (_id, src, expected) => {
    expect(fmt(inFunction(src))).toBe(inFunction(expected));
  });

  it.skip.each([
    ['if', 'if(n>0){n=0;}', 'if (n > 0) { n = 0; }'],
    ['foreach', 'foreach(i:arr){n+=i;}', 'foreach (i : arr) { n += i; }'],
    ['while', 'while(n<4){n+=1;}', 'while (n < 4) { n += 1; }'],
  ])(`kept and normalised [%s] (${PROCEDURAL})`, (_id, src, expected) => {
    expect(fmt(inFunction(src))).toBe(inFunction(expected));
  });

  it('else stays on its own line', () => {
    const src = inFunction('if (n == 1) { n = 0; }', 'else if (n == 2) { n = 3; }', 'else { n = 9; }');
    expect(fmt(src)).toBe(src);
  });

  it.skip(`an aligned brace column is kept (${PROCEDURAL})`, () => {
    const src = inFunction('if(n==1)          {n = 0;}', 'else if (n == 22) { n = 3; }', 'else              { n = 9; }');
    expect(fmt(src)).toBe(
      inFunction('if (n == 1)       { n = 0; }', 'else if (n == 22) { n = 3; }', 'else              { n = 9; }'),
    );
  });

  it.skip(`an unaligned brace column is not invented (${PROCEDURAL})`, () => {
    const src = inFunction('if (n == 1)  { n = 0; }', 'else if (n == 22) { n = 3; }');
    expect(fmt(src)).toBe(inFunction('if (n == 1) { n = 0; }', 'else if (n == 22) { n = 3; }'));
  });

  it.skip(`an assignment column is not carried inline (${PROCEDURAL})`, () => {
    expect(fmt(inFunction('if (n > 0) { n  -=  1; }'))).toBe(inFunction('if (n > 0) { n -= 1; }'));
  });

  it.skip.each([
    ['broken-body', 'if (n > 0) {\n            n = 0; }'],
    ['broken-header', 'if (n > 0)\n        { n = 0; }'],
  ])(`a broken branch opens out [%s] (${PROCEDURAL})`, (_id, src) => {
    expect(fmt(inFunction(src))).toBe(inFunction('if (n > 0) {', '    n = 0;', '}'));
  });

  it.skip(`two statements open out (${PROCEDURAL})`, () => {
    expect(fmt(inFunction('if (n > 0) { n = 0; n = 1; }'))).toBe(
      inFunction('if (n > 0) {', '    n = 0;', '    n = 1;', '}'),
    );
  });

  it.skip(`a comment inside opens out (${PROCEDURAL})`, () => {
    const out = fmt(inFunction('if (n > 0) { /* why */ n = 0; }'));
    expect(out).not.toContain('if (n > 0) { /* why */ n = 0; }');
    expect(out).toContain('/* why */');
  });

  it('a comment before else is kept', () => {
    const src = inFunction('if (n > 0) { n = 0; } /* why */ else { n = 1; }');
    const result = formatSafely(api, src, formatter);
    expect(result.ok, result.diagnostic()).toBe(true);
    expect(result.text).toContain('/* why */');
  });

  it.skip(`a mixed chain opens whole (${PROCEDURAL})`, () => {
    const src = inFunction('if (n == 1) { n = 0; }', 'else {', '    n = 9;', '}');
    expect(fmt(src)).toBe(inFunction('if (n == 1) {', '    n = 0;', '} else {', '    n = 9;', '}'));
  });

  // The *second* line is the wide one, so this fails if only the group's first line is measured.
  it.skip(`too wide opens the whole chain (${PROCEDURAL})`, () => {
    const src = inFunction('if (n == 1) { n = 0; }', 'else { n = 1234567890 + 1234567890; }');
    const narrow = new Style({ printWidth: 40 });
    expect(fmt(src, narrow)).toBe(
      inFunction('if (n == 1) {', '    n = 0;', '} else {', '    n = 1234567890 + 1234567890;', '}'),
    );
    expect(fmt(src)).toBe(src);
  });

  it('width never joins', () => {
    const src = inFunction('if (n > 0) {', '    n = 0;', '}');
    expect(fmt(src, new Style({ printWidth: 400 }))).toBe(src);
  });

  it.each([
    ['aligned-chain', inFunction('if (n == 1)      { n = 0; }', 'else if (n == 2) { n = 3; }')],
    ['one-line', inFunction('if(n>0){n=0;}else{n=1;}', 'foreach(i:arr){n+=i;}')],
    ['assignment-run', inFunction('if (n > 0) { n  =  0; }', 'm   = 1;')],
  ])('idempotent and verified [%s]', (_id, src) => {
    const result = formatSafely(api, src, formatter);
    expect(result.ok, result.diagnostic()).toBe(true);
    expect(fmt(result.text)).toBe(result.text);
  });
});

suite(title('oneLine: activity'), () => {
  it('kept', () => {
    const src = inActivity(
      'if (x == 1)      { do a; }',
      'else if (x == 2) { do a; }',
      'else             { do a; }',
      'repeat (4) { do a; }',
    );
    expect(fmt(src)).toBe(src);
  });

  it.skip(`two traversals open out (${ACTIVITIES})`, () => {
    expect(fmt(inActivity('repeat (4) { do a; do a; }'))).toBe(
      inActivity('repeat (4) {', '    do a;', '    do a;', '}'),
    );
  });
});

suite(title('oneLine: constraint'), () => {
  it('kept', () => {
    const src = inConstraint('if (x == 1) { x < 2; } else { x > 3; }', 'foreach (arr[i]) { arr[i] < 5; }');
    expect(fmt(src)).toBe(src);
  });

  it.skip(`a broken branch opens the chain (${CONSTRAINTS})`, () => {
    const src = inConstraint('if (x == 1) { x < 2; }', 'else {', '    x > 3;', '}');
    expect(fmt(src)).toBe(inConstraint('if (x == 1) {', '    x < 2;', '} else {', '    x > 3;', '}'));
  });
});

// A comment after a branch's `}` is that row's trailing comment, and its column is inferred.
suite(title('oneLine: trailing comments'), () => {
  it('an aligned comment column is kept', () => {
    const src = inFunction(
      'if (n == 1) { n = 0; }      // case 1',
      'else if (n == 2) { n = 3; } // case 2',
      'else { ; }                  // case 3',
    );
    expect(fmt(src)).toBe(src);
  });

  it.skip(`a ragged comment column is flushed (${PROCEDURAL})`, () => {
    const src = inFunction(
      'if (n == 1) { n = 0; } // case 1',
      'else if (n == 2) { n = 3; }   // case 2',
      'else { ; }    // case 3',
    );
    expect(fmt(src)).toBe(
      inFunction('if (n == 1) { n = 0; } // case 1', 'else if (n == 2) { n = 3; } // case 2', 'else { ; } // case 3'),
    );
  });

  it('a comment before else on its own line opens nothing', () => {
    const src = inFunction('if (n == 1) { n = 0; }', '// why', 'else { n = 3; }');
    const result = formatSafely(api, src, formatter);
    expect(result.ok, result.diagnostic()).toBe(true);
    expect(result.text).toContain('// why');
  });

  it('idempotent and verified', () => {
    const src = inFunction(
      'int r = 0;',
      'if (n == 1) { r = 0; }      // case 1',
      'else if (n == 2) { r = 3; } // case 2',
      'else if (n == 3) { ; }        // case 3',
      '// ...',
    );
    const result = formatSafely(api, src, formatter);
    expect(result.ok, result.diagnostic()).toBe(true);
    expect(fmt(result.text)).toBe(result.text);
  });
});

// Comments on the `{` of each branch of an opened chain, separated by the bodies between them.
const CHAIN = [
  'if (n == 1) {        // case 1',
  '    n = 0;',
  '} else if (n == 2) { // case 2',
  '    n = 3;',
  '} else if (n == 3) { // case 3',
  '    ;',
  '}',
];

suite(title('oneLine: comment column across constructs'), () => {
  it('an aligned column is kept', () => {
    const src = inFunction(...CHAIN);
    expect(fmt(src)).toBe(src);
  });

  // `int r = 0;` joins the first `{` line's alignment group, which once flushed that line alone.
  it('kept with a marked line directly above', () => {
    const src = inFunction('int r = 0;', ...CHAIN);
    expect(fmt(src)).toBe(src);
  });

  it.skip(`a ragged column is flushed (${PROCEDURAL})`, () => {
    const src = inFunction(
      'if (n == 1) {      // case 1',
      '    n = 0;',
      '} else if (n == 2) { // case 2',
      '    n = 3;',
      '} else if (n == 3) {   // case 3',
      '    ;',
      '}',
    );
    expect(fmt(src)).toBe(
      inFunction(
        'if (n == 1) { // case 1',
        '    n = 0;',
        '} else if (n == 2) { // case 2',
        '    n = 3;',
        '} else if (n == 3) { // case 3',
        '    ;',
        '}',
      ),
    );
  });

  it('idempotent and verified', () => {
    const src = inFunction('int r = 0;', ...CHAIN, '// ...');
    const result = formatSafely(api, src, formatter);
    expect(result.ok, result.diagnostic()).toBe(true);
    expect(fmt(result.text)).toBe(result.text);
  });
});

// Comments the author lined up stay lined up when the code in front of them is not a table.
suite(title('oneLine: comment column over differing code'), () => {
  it('fields', () => {
    const src = 'component c {\n    int a;          // first\n    bit[8] bb;      // second\n}\n';
    expect(fmt(src)).toBe(src);
  });

  it('a declaration and assignments', () => {
    const src = inFunction('int x = 1;      // one', 'x = 22;         // two', 'x = 333;        // three');
    expect(fmt(src)).toBe(src);
  });
});
