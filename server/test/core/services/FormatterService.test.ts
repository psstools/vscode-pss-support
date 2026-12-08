import { describe, it, expect } from 'vitest';
import { formatDocument, minimalEdit } from '../../../src/core/services/FormatterService.js';
import { applyTextEdits } from '../../helpers/TestProject.js';
import { loadDevCstApi } from '../format/devParser.js';

function format(source: string): string {
  return applyTextEdits(source, formatDocument(source));
}

describe('FormatterService', () => {
  it('re-indents by brace depth', () => {
    expect(format('package p {\nstruct s {\n  rand bit[32] x;\n      }\n}\n'))
      .toBe('package p {\n    struct s {\n        rand bit[32] x;\n    }\n}\n');
  });

  it('keeps one-line declarations on one line', () => {
    expect(format('component c { action a { rand bit[32] x; } }\n'))
      .toBe('component c { action a { rand bit[32] x; } }\n');
  });

  it('strips trailing whitespace and empties blank lines', () => {
    expect(format('struct s {   \n    \n    int x;\t\n}\n')).toBe('struct s {\n\n    int x;\n}\n');
  });

  it('inserts a final newline', () => {
    expect(format('struct s { }')).toBe('struct s { }\n');
  });

  it('returns no edits for empty source', () => {
    expect(formatDocument('')).toHaveLength(0);
  });

  it('leaves continuation lines inside parentheses as written', () => {
    const src = 'struct s {\n    constraint c {\n        f(1,\n              2);\n    }\n}\n';
    expect(format(src)).toBe(src);
  });

  it('honours the configured indent size', () => {
    const config = { get: <T>(key: string, dflt: T): T => (key === 'pss.format.indentSize' ? 2 as T : dflt) };
    expect(applyTextEdits('struct s {\nint x;\n}\n', formatDocument('struct s {\nint x;\n}\n', config)))
      .toBe('struct s {\n  int x;\n}\n');
  });
});

describe('FormatterService: minimalEdit', () => {
  const roundTrip = (before: string, after: string): string => applyTextEdits(before, minimalEdit(before, after));

  it('returns no edit for unchanged text', () => {
    expect(minimalEdit('a\nb\n', 'a\nb\n')).toEqual([]);
  });

  it.each([
    ['a\n  b\nc\n', 'a\nb\nc\n'],
    ['a', 'a\n'],
    ['a\n\n\n', 'a\n'],
    ['x\r\ny\r\n', 'x\ny\n'],
    ['', 'a\n'],
    ['\ud83d\ude00a', '\ud83d\ude01a'],
  ])('one edit turns %j into %j', (before, after) => {
    const edits = minimalEdit(before, after);
    expect(edits).toHaveLength(1);
    expect(roundTrip(before, after)).toBe(after);
  });

  it('touches only the changed span', () => {
    expect(minimalEdit('a\n  b\nc\n', 'a\nb\nc\n')).toEqual([
      { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 2 } }, newText: '' },
    ]);
  });
});

const devApi = await loadDevCstApi();

(devApi ? describe : describe.skip)('FormatterService: with the pssfmt rules (dev parser)', () => {
  const formatRules = (source: string): string => applyTextEdits(source, formatDocument(source, undefined, devApi));

  it('lays out declarations and still re-indents bodies the rules copy unchanged', () => {
    const src = [
      'component pss_top {',
      '      int   a;',
      '         action A {',
      '  rand int x;',
      '     constraint {',
      '  x > 1;',
      '          x < 5;',
      '     }',
      '  }',
      '}',
      '',
    ].join('\n');
    const out = formatRules(src);
    expect(out).toContain('\n    action A {\n        rand int x;\n        constraint {\n            x > 1;\n            x < 5;\n        }\n');
    expect(formatRules(out)).toBe(out);
  });
});
