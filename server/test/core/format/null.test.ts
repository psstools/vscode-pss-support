// Not ported from tests/null/test_null_formatter.py: test_bytes_are_accepted_and_decoded and
// test_invalid_utf8_propagates_rather_than_guessing (2) -- the TypeScript port takes strings only.
import { describe, it, expect } from 'vitest';

import { parse, type CstApi } from '../../../src/core/format/Cst.js';
import { emitNull, formatNull } from '../../../src/core/format/Null.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from './devParser.js';

/** `P1-2` -- the null formatter reproduces its input (ported from pssfmt `tests/null/`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const SOURCES: Record<string, string> = {
  empty: '',
  'whitespace only': '\n\n   \n',
  'no trailing newline': 'component c { }',
  crlf: 'component c {\r\n    int x;\r\n}\r\n',
  'lone cr': 'component c {\r    int x;\r}\r',
  'tabs and spaces': 'component c {\n\t int x;  \n}\n',
  'trailing whitespace': 'component c { }   \n   \n',
  'comments only': '// a\n/* b */\n',
  'comment at end of file, no newline': 'component c { } // tail',
  'byte order mark': '\ufeffcomponent c { }\n',
  'many blank lines': 'component c { }\n\n\n\n\n\ncomponent d { }\n',
  'unlexable character': 'component c { } $ component d { }\n',
  'unterminated block comment': '/* a\ncomponent c { }\n',
  'unterminated string': 'component c { string s = "oops;\n}\n',
  'triple quoted': 'package p { component c { exec body C = """\n   verbatim // not pss  /*\n"""; } }\n',
  'escaped identifier': 'component \\c-d { }\n',
  unicode: '// caf\u00e9 \u2014 \u65e5\u672c\u8a9e\ncomponent c { }\n',
  'compile if':
    'package p {\n  compile if (X) {\n    component taken { }\n  } else {\n' +
    '    component not_taken { }\n  }\n}\n',
  'redundant parens': 'component c { int x; constraint { ((x)) > 0; } }\n',
  'syntax error': 'component c { this is not pss }\n',
  'only a brace': '}\n',
};
const cases = Object.entries(SOURCES);

suite(title('null formatter: the round trip'), () => {
  it.each(cases)('the output is the input: %s', (_name, src) => {
    expect(formatNull(api, src).text).toBe(src);
  });

  // `skipped` is the emitter's safety net: text the walk stepped past and the
  // cursor had to flush. Empty means the CST really does cover the file,
  // including the files that do not parse.
  it.each(cases)('the tree reaches every code token: %s', (_name, src) => {
    expect(formatNull(api, src).skipped).toEqual([]);
  });

  it.each(cases)('the trivia map it built is a partition: %s', (_name, src) => {
    const tm = formatNull(api, src).trivia;
    const seen = [];
    for (const trivia of tm) {
      seen.push(...trivia.rawLeading);
      if (trivia.token !== null) seen.push(trivia.token);
      seen.push(...trivia.rawTrailing);
    }
    expect(seen.map((t) => t.index)).toEqual([...Array(tm.stream.length).keys()]);
    expect(seen.map((t) => t.text).join('')).toBe(tm.stream.text);
  });

  it('a file that does not parse still round trips', () => {
    const src = 'component c { this is not pss }\n';
    const result = formatNull(api, src);
    expect(result.numSyntaxErrors).toBeGreaterThan(0);
    expect(result.text).toBe(src);
  });

  // Parsing is the expensive half; the verifier and the fail-safe both want the tree.
  it('an already parsed tree can be reused', () => {
    const src = 'component c { int x; }\n';
    expect(emitNull(parse(api, src)).text).toBe(src);
  });

  // A style knob, and the null formatter has no style.
  it('max_blank_lines does not change the output', () => {
    const src = 'component c { }\n\n\n\n\ncomponent d { }\n';
    expect(formatNull(api, src, 0).text).toBe(src);
    expect(formatNull(api, src, 9).text).toBe(src);
  });
});
