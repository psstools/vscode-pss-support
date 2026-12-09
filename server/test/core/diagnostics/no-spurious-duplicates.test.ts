/**
 * Duplicate-definition regression suite.
 *
 * Every workspace here is legal PSS that a naive symbol table reports as a
 * duplicate: re-opened packages, prototypes, extensions, shadowed constraints,
 * merged exec blocks. Each must load with no error diagnostics at all. The
 * positive controls at the end are real duplicates, which must still be
 * reported exactly once, at the second declaration.
 */
import { describe, expect, it } from 'vitest';
import { TestProject } from '../../helpers/TestProject.js';

function errorsOf(project: TestProject): string[] {
  const out: string[] = [];
  for (const [file, diags] of project.allDiagnostics()) {
    for (const d of diags) {
      if (d.severity === 1 /* Error */) {
        out.push(`${file}:${d.range.start.line + 1}:${d.range.start.character + 1}: ${d.message}`);
      }
    }
  }
  return out;
}

function expectClean(project: TestProject): void {
  expect(errorsOf(project)).toEqual([]);
}

const isDuplicate = (message: string) => /duplicate|already (defined|declared)/i.test(message);

describe('no spurious duplicates', () => {
  it('1. a package re-opened in two files with different members (18.1.1)', () => {
    expectClean(TestProject.fromFiles({
      'a.pss': 'package p { struct s1 { rand int a; } }',
      'b.pss': 'package p { struct s2 { rand int b; } }',
      'top.pss': 'component pss_top { p::s1 x; p::s2 y; }',
    }));
  });

  it('2. a package re-opened twice in the same file', () => {
    expectClean(TestProject.fromFiles({
      'a.pss': [
        'package p { struct s1 { rand int a; } }',
        'package p { struct s2 { rand int b; } }',
        'component pss_top { p::s1 x; p::s2 y; }',
      ].join('\n'),
    }));
  });

  it('3a. a function prototype and its definition in one file', () => {
    expectClean(TestProject.fromFiles({
      'a.pss': [
        'package p {',
        '  function int f(int a);',
        '  function int f(int a) { return a + 1; }',
        '}',
      ].join('\n'),
    }));
  });

  it('3b. a function prototype and its definition in two files', () => {
    expectClean(TestProject.fromFiles({
      'a.pss': 'package p { function int f(int a); }',
      'b.pss': 'package p { function int f(int a) { return a + 1; } }',
    }));
  });

  const base = [
    'enum color_e { RED, GREEN }',
    'component pss_top {',
    '  action A { rand int x; }',
    '}',
  ].join('\n');
  const ext = [
    'extend enum color_e { BLUE }',
    'extend component pss_top {',
    '  int count;',
    '  extend action A { constraint x > 0; }',
    '}',
  ].join('\n');

  it('4a. extend component, action and enum in another file', () => {
    expectClean(TestProject.fromFiles({ 'base.pss': base, 'ext.pss': ext }));
  });

  it('4b. the same extensions after an edit and re-link', () => {
    const project = TestProject.fromFiles({ 'base.pss': base, 'ext.pss': ext });
    project.edit('ext.pss', ext + '\n');
    project.edit('base.pss', base + '\n// edited\n');
    expectClean(project);
  });

  it('5. the same short name in two packages, both imported', () => {
    expectClean(TestProject.fromFiles({
      'p1.pss': 'package p1 { struct s { rand int a; } }',
      'p2.pss': 'package p2 { struct s { rand int b; } }',
      'top.pss': [
        'component pss_top {',
        '  import p1::*;',
        '  import p2::*;',
        '  p1::s x;',
        '  p2::s y;',
        '}',
      ].join('\n'),
    }));
  });

  it('6. a constraint shadowed in a subtype (13.4), including dynamic ones', () => {
    expectClean(TestProject.fromFiles({
      'a.pss': [
        'struct base_s {',
        '  rand bit[8] x;',
        '  constraint c { x > 0; }',
        '  dynamic constraint d { x < 10; }',
        '}',
        'struct sub_s : base_s {',
        '  constraint c { x > 4; }',
        '  dynamic constraint d { x < 8; }',
        '}',
      ].join('\n'),
    }));
  });

  it('7. exec blocks of the same kind merge (20.5.4)', () => {
    expectClean(TestProject.fromFiles({
      'a.pss': [
        'component pss_top {',
        '  action A {',
        '    rand int x;',
        '    exec post_solve { x = 1; }',
        '    exec post_solve { x = 2; }',
        '  }',
        '}',
      ].join('\n'),
    }));
  });

  // Upstream: the pssparser CLI reports the same "duplicate declaration of
  // 'L'". Whether sibling branches are separate label scopes needs an LRM
  // check (plan "Upstream issues" U5).
  it.fails('8. the same label in sibling if branches', () => {
    expectClean(TestProject.fromFiles({
      'a.pss': [
        'component pss_top {',
        '  action A { }',
        '  action B {',
        '    rand bool sel;',
        '    activity {',
        '      if (sel) { L: do A; } else { L: do A; }',
        '    }',
        '  }',
        '}',
      ].join('\n'),
    }));
  });

  const def = 'package p { struct T { rand int a; } }';
  const guarded = 'package p { compile if (!compile has(T)) { struct T { rand int b; } } }';

  // Upstream: inside package p, the unqualified `has(T)` does not find p::T,
  // so T is declared twice, in either file order; the CLI reports the same.
  // The qualified form works when the definition comes first (9c). Plan "Upstream issues" U6.
  it.fails('9a. compile if (!has(T)) after the definition', () => {
    expectClean(TestProject.fromFiles({ 'a.pss': def, 'b.pss': guarded }));
  });

  it.fails('9b. compile if (!has(T)) before the definition', () => {
    expectClean(TestProject.fromFiles({ 'a.pss': guarded, 'b.pss': def }));
  });

  const guardedQualified =
    'package p { compile if (!compile has(p::T)) { struct T { rand int b; } } }';

  it('9c. compile if (!has(p::T)) after the definition', () => {
    expectClean(TestProject.fromFiles({ 'a.pss': def, 'b.pss': guardedQualified }));
  });

  // Upstream: order dependent. With the guard in the earlier file, has(p::T)
  // is false and T is declared twice; the CLI reports the same.
  it.fails('9d. compile if (!has(p::T)) before the definition', () => {
    expectClean(TestProject.fromFiles({ 'a.pss': guardedQualified, 'b.pss': def }));
  });

  // Policy (plan 2b item 10): the parser always loads its own stdlib, so a
  // workspace copy of a stdlib file stays out of the link (CoreLibraryCopy.ts).
  describe('10. a workspace copy of the stdlib', () => {
    const copy = [
      'package std_pkg {',
      '  enum endianness_e { LITTLE_ENDIAN, BIG_ENDIAN }',
      '}',
    ].join('\n');

    it('does not collide with the built-in one', () => {
      expectClean(TestProject.fromFiles({ 'std_pkg.pss': copy }));
    });

    it('says why it is not checked, and the built-in types still resolve', () => {
      const project = TestProject.fromFiles({
        'lib/std_pkg.pss': copy,
        'top.pss': 'import std_pkg::*;\ncomponent pss_top { endianness_e e; }\n',
      });
      expectClean(project);
      expect(project.diagnostics('lib/std_pkg.pss').map((d) => d.code)).toEqual(['stdlib-copy']);
    });

    it('a user extension of std_pkg under another name is still linked', () => {
      const project = TestProject.fromFiles({
        'my_ext.pss': 'package std_pkg { struct my_s { rand int a; } }',
        'top.pss': 'component pss_top { std_pkg::my_s s; }',
      });
      expectClean(project);
      expect(project.diagnostics('my_ext.pss')).toEqual([]);
    });

    it('a file named std_pkg.pss that declares anything else is still linked', () => {
      const project = TestProject.fromFiles({
        'std_pkg.pss': 'package std_pkg { struct my_s { } }\ncomponent pss_top { std_pkg::my_s s; }\n',
      });
      expectClean(project);
      expect(project.diagnostics('std_pkg.pss')).toEqual([]);
    });
  });

  describe('positive controls', () => {
    it('the same struct twice in one package is reported once, at the second', () => {
      const project = TestProject.fromFiles({
        'a.pss': [
          'package p {',
          '  struct s { rand int a; }',
          '  /*[dup]*/struct s { rand int b; }',
          '}',
        ].join('\n'),
      });
      const dups = project.diagnostics('a.pss').filter((d) => isDuplicate(d.message));
      expect(dups.map((d) => d.message)).toEqual(["duplicate declaration of 's'"]);
      expect(dups[0].range.start).toEqual(project.position('a.pss', 'dup'));
    });

    it('a function defined twice is reported once, at the second name', () => {
      const project = TestProject.fromFiles({
        'a.pss': [
          'package p {',
          '  function int f(int a) { return a; }',
          '  function int /*[dup]*/f(int a) { return a + 1; }',
          '}',
        ].join('\n'),
      });
      const dups = project.diagnostics('a.pss').filter((d) => isDuplicate(d.message));
      expect(dups).toHaveLength(1);
      expect(dups[0].range.start).toEqual(project.position('a.pss', 'dup'));
    });
  });
});
