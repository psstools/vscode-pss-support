import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestProject, applyTextEdits } from '../../helpers/TestProject.js';
import { renderDocumentSymbols } from '../../helpers/Probes.js';
import { formatDocument } from '../../../src/core/services/FormatterService.js';

/**
 * Safety of the whitespace-only formatter (plan Step 6a): the whitespace pass
 * alone (`cstApi` = `null`); the pssfmt rules have their own checks.
 *
 * The formatter may only change whitespace at the start and end of lines.
 * Over every corpus file and every PSS 3.1 construct it must keep:
 *   - the text with all whitespace removed (so no token is added, dropped,
 *     reordered or merged), and every line's trimmed content;
 *   - every `"""` string and block comment byte for byte;
 *   - the outline and the diagnostics;
 * and it must be idempotent. Files that do not parse get no edits.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(HERE, '../../fixtures/corpus');

function corpusFiles(dir: string = CORPUS): string[] {
  return readdirSync(dir).sort().flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return corpusFiles(path);
    return name.endsWith('.pss') ? [path] : [];
  });
}

/** Raw strings and block comments, in order: the formatter must not touch them. */
function verbatimRegions(text: string): string[] {
  const tokens = text.match(/"""[\s\S]*?"""|\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"/g) ?? [];
  return tokens.filter(t => t.startsWith('"""') || t.startsWith('/*'));
}

function expectOnlyWhitespaceChanged(before: string, after: string): void {
  expect(after.replace(/\s+/g, ''), 'non-whitespace changed').toBe(before.replace(/\s+/g, ''));
  const lines = (s: string) => s.replace(/\n$/, '').split('\n').map(l => l.trim());
  expect(lines(after), 'line contents changed').toEqual(lines(before));
  expect(verbatimRegions(after), 'a string or block comment changed').toEqual(verbatimRegions(before));
}

/** Diagnostics without columns: indentation legitimately moves them sideways. */
function diagnosticLines(p: TestProject, name: string): string[] {
  return p.diagnostics(name).map(d => `${d.range.start.line} ${d.code ?? ''} ${d.message}`);
}

function stripPositions(rendered: string): string {
  return rendered.replace(/ @\d+:\d+/g, '');
}

/**
 * Damage the indentation of a well-indented sample: shift every code line by
 * two spaces and add trailing blanks. Lines inside a `"""` string and
 * continuation lines inside `( )` are left alone, as the formatter leaves them.
 */
function mangle(text: string): string {
  let inTriple = false;
  let parens = 0;
  return text.split('\n').map(line => {
    const keep = inTriple || parens > 0;
    if (((line.match(/"""/g) ?? []).length) % 2 === 1) inTriple = !inTriple;
    parens += (line.match(/\(/g) ?? []).length - (line.match(/\)/g) ?? []).length;
    if (keep) return line;
    const trailing = inTriple ? '' : '  ';
    return line.trim() === '' ? '   ' : `  ${line.trimStart()}${trailing}`;
  }).join('\n');
}

describe('formatter safety: corpus', () => {
  for (const path of corpusFiles()) {
    const name = relative(CORPUS, path);
    it(name, () => {
      const source = readFileSync(path, 'utf8');
      const p = TestProject.fromFiles({ 'a.pss': source });
      const edits = p.format('a.pss', null);
      if (!p.index.parses(p.uri('a.pss'))) {
        expect(edits, 'a file that does not parse was formatted').toEqual([]);
        return;
      }

      const once = applyTextEdits(source, edits);
      expectOnlyWhitespaceChanged(source, once);

      const symbols = stripPositions(renderDocumentSymbols(p.documentSymbols('a.pss')));
      const diagnostics = diagnosticLines(p, 'a.pss');
      p.edit('a.pss', once);
      expect(stripPositions(renderDocumentSymbols(p.documentSymbols('a.pss')))).toBe(symbols);
      expect(diagnosticLines(p, 'a.pss')).toEqual(diagnostics);
      expect(p.format('a.pss', null), 'formatting is not idempotent').toEqual([]);
    });
  }
});

const PSS31: Record<string, string> = {
  annotations: [
    'package p {',
    '    annotation desc_c {',
    '        string text;',
    '        int priority = 0;',
    '    }',
    '    @desc_c {.text = "bytes", .priority = 3}',
    '    buffer data_b {',
    '        @p::desc_c {.text = "size"}',
    '        rand int size;',
    '    }',
    '}',
  ].join('\n'),

  'generic constraints': [
    'package p {',
    '    static constraint gt_zero(int v) { v > 0; }',
    '    static constraint numeric plus1(numeric x) x + 1;',
    '    struct s {',
    '        rand int x;',
    '        constraint lim_lt(int lim, const int hi) { x < lim; }',
    '        constraint c {',
    '            lim_lt(20,',
    '                   3);',
    '            p::gt_zero(x);',
    '        }',
    '    }',
    '}',
  ].join('\n'),

  'qualifiers and soft constraints': [
    'package p {',
    '    struct S<numeric N> { }',
    '    component sub_c { }',
    '    component C {',
    '        mutable int total;',
    '        instance ref sub_c sub;',
    '        static const int K = 3;',
    '        action A {',
    '            rand int x;',
    '            constraint c { soft x < K; }',
    '        }',
    '    }',
    '}',
  ].join('\n'),

  'templates, exec tags and initializers': [
    'package p {',
    '    struct tag_base { int core; }',
    '    struct boot_tag : tag_base { int target_id; }',
    '    enum mode_e { FAST, SLOW }',
    '    component pss_top {',
    '        int target_id;',
    '        int base;',
    '        mode_e mode;',
    '        exec file """boot_{{target_id}}.S""" = boot_tag{.target_id = target_id, .core = 0} : """',
    '    li a0, {{base + target_id}}   ',
    '        {% if (mode == FAST) %}fast{%%}',
    '  {% repeat (i : 4) %}.word {{i}}{%%}',
    '""";',
    '        exec header C = """int v = {{base}};""";',
    '    }',
    '}',
  ].join('\n'),

  'comments and pssfmt off': [
    'package p {',
    '    /* a block comment',
    '          keeps its own layout   ',
    '     */',
    '    // pssfmt off',
    '    struct   s {',
    '     int x;   ',
    '        }',
    '    // pssfmt on',
    '    struct t {',
    '        int y; // { not a brace',
    '        string q = "}";',
    '    }',
    '}',
  ].join('\n'),
};

describe('formatter safety: PSS 3.1 constructs', () => {
  for (const [label, source] of Object.entries(PSS31)) {
    describe(label, () => {
      it('the sample has no diagnostics', () => {
        const p = TestProject.fromFiles({ 'a.pss': source });
        expect(p.diagnostics('a.pss').map(d => d.message)).toEqual([]);
      });

      it('a well-indented sample only gains its final newline', () => {
        const p = TestProject.fromFiles({ 'a.pss': source });
        expect(p.formatted('a.pss', null)).toBe(`${source}\n`);
      });

      it('damaged indentation is restored, strings and off regions untouched', () => {
        const damaged = label === 'comments and pssfmt off' ? source.replace('struct t', '      struct t') : mangle(source);
        const p = TestProject.fromFiles({ 'a.pss': damaged });
        const formatted = p.formatted('a.pss', null);
        expectOnlyWhitespaceChanged(damaged, formatted);
        expect(formatted).toBe(`${source}\n`);
      });
    });
  }
});

describe('formatter safety: refusals', () => {
  it('a file with a syntax error gets no edits', () => {
    const p = TestProject.fromFiles({ 'a.pss': 'component c {\n int a\n}' });
    expect(p.index.parses(p.uri('a.pss'))).toBe(false);
    expect(p.format('a.pss', null)).toEqual([]);
  });

  it('a file that parses again is formatted again', () => {
    const p = TestProject.fromFiles({ 'a.pss': 'component c {\n int a\n}' });
    p.edit('a.pss', 'component c {\n int a;\n}');
    expect(p.formatted('a.pss', null)).toBe('component c {\n    int a;\n}\n');
  });

  it('unbalanced braces get no edits even without a parser', () => {
    expect(formatDocument('component c {\n int a;\n', undefined, null)).toEqual([]);
    expect(formatDocument('}\n', undefined, null)).toEqual([]);
  });

  it('CRLF line endings are kept', () => {
    const out = applyTextEdits('component c {\r\n int a;  \r\n}\r\n', formatDocument('component c {\r\n int a;  \r\n}\r\n', undefined, null));
    expect(out).toBe('component c {\r\n    int a;\r\n}\r\n');
  });
});
