// Ported from tests/test_finish.py. Tests that went through `format_source` before it was ported
// are adapted to call `finish` directly, or to format with the null formatter followed by `finish`
// -- the null-rule-set pipeline. The three TestWhatTheTailWasDoing symptoms and
// test_a_crlf_comment_run_does_not_crash_the_rule_layer go through `formatSource` as in pssfmt.
import { describe, it, expect } from 'vitest';

import { tokenize, type CstApi } from '../../../src/core/format/Cst.js';
import {
  DEFAULT_FINISH_OPTIONS,
  applyLineEnding,
  detectLineEnding,
  finish,
  type FinishOptions,
  type LineEnding,
} from '../../../src/core/format/Finish.js';
import { formatNull } from '../../../src/core/format/Null.js';
import { DEFAULT_STYLE, LineEnding as StyleLineEnding } from '../../../src/core/format/Style.js';
import { formatSource } from '../../../src/core/format/rules/index.js';
import { formatSafely, verify } from '../../../src/core/format/Verify.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from './devParser.js';

/** `T-31` -- the emit boundary (ported from pssfmt `tests/test_finish.py`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const CRLF = '\r\n';
const LF = '\n';

const opts = (o: Partial<FinishOptions> = {}): FinishOptions => ({ ...DEFAULT_FINISH_OPTIONS, ...o });

/** True when every terminator in `text` is the same one. */
function linesEndConsistently(text: string): boolean {
  const crlf = text.split(CRLF).length - 1;
  return crlf === 0 || crlf === text.split(LF).length - 1;
}

/** The null-rule-set pipeline: emit the tree unchanged, then apply the boundary. */
const nullThenFinish =
  (o: FinishOptions) =>
  (src: string): string =>
    finish(formatNull(api, src).text, o, src);

suite(title('finish: what the tail was doing'), () => {
  // The engine emits LF for every line it composes and the copied tail kept its CRLF.
  it('a CRLF file does not come back with two kinds of line ending', () => {
    const out = formatSource(api, `component a {${CRLF}    int x;${CRLF}}${CRLF}`);
    expect(linesEndConsistently(out), JSON.stringify(out)).toBe(true);
    expect(out.endsWith(CRLF)).toBe(true);
  });

  // The engine strips trailing whitespace from every line it renders, and the tail was not rendered.
  it('the last line has no trailing whitespace either', () => {
    expect(formatSource(api, 'component a {\n}   \n')).toBe('component a {}\n');
  });

  // Blank-line clamping happens in the trivia map, which the tail bypasses.
  it('trailing blank lines do not survive', () => {
    expect(formatSource(api, 'component a {\n}\n\n\n\n\n\n')).toBe('component a {}\n');
  });
});

describe('finish: line endings', () => {
  it.each([
    ['a\r\nb\r\n', CRLF],
    ['a\nb\n', LF],
    ['', LF],
    ['no terminator at all', LF],
    // Ties go to LF, and a tie is reachable: one line converted by an editor.
    ['a\r\nb\n', LF],
    ['a\r\nb\r\nc\n', CRLF],
  ])('detection is by majority: %j', (src, expected) => {
    expect(detectLineEnding(src)).toBe(expected);
  });

  // Adapted: through `finish` rather than `format_source`.
  it.each([
    ['lf', 'component a {\n}\n'],
    ['lf', 'component a {\r\n}\r\n'],
    ['crlf', 'component a {\n}\n'],
    ['crlf', 'component a {\r\n}\r\n'],
  ] as [LineEnding, string][])('an explicit setting (%s) overrides what the file had: %j', (ending, src) => {
    const want = ending === 'crlf' ? CRLF : LF;
    const out = finish(src, opts({ lineEnding: ending }), src);
    expect(out.endsWith(want)).toBe(true);
    expect(linesEndConsistently(out)).toBe(true);
    if (want === LF) expect(out).not.toContain(CRLF);
  });

  // `applyLineEnding` documents that its input must be LF, and normalises anyway.
  it.each([LF, CRLF])('applying an ending normalises first whatever it is given: %j', (ending) => {
    for (const given of ['a\r\nb\r\n', 'a\nb\n', 'a\r\nb\n']) {
      const out = applyLineEnding(given, ending);
      expect(out).not.toContain('\r\r');
      expect(out).toBe(`a${ending}b${ending}`);
    }
  });

  it('converting to CRLF never produces a lone CR pair', () => {
    const out = finish('a\r\nb\n', opts({ lineEnding: 'crlf' }));
    expect(out).not.toContain('\r\r');
    expect(out).toBe('a\r\nb\r\n');
  });

  // A `//` run re-indented by splitting on LF leaves a CR on every line, which `Text` rejects --
  // so the rule layer must see normalised input.
  it.each([StyleLineEnding.AUTO, StyleLineEnding.LF, StyleLineEnding.CRLF])(
    'a CRLF comment run does not crash the rule layer: %s',
    (ending) => {
      const src = `component a {${CRLF}    // one${CRLF}    // two${CRLF}    int x;${CRLF}}${CRLF}`;
      const style = DEFAULT_STYLE.evolve({ lineEnding: ending });
      const result = formatSafely(api, src, (s) => formatSource(api, s, { style }));
      expect(result.ok, result.diagnostic()).toBe(true);
      expect(result.error).toBeNull();
      expect(linesEndConsistently(result.text)).toBe(true);
    },
  );

  // A bare `\r` is likelier a stray byte in a literal than a terminator.
  it('a lone CR is not treated as a line ending', () => {
    expect(detectLineEnding('a\rb\rc')).toBe(LF);
  });
});

suite(title('finish: line endings, with the parser'), () => {
  it('detection agrees whether given text or tokens', () => {
    for (const src of ['component a {\r\n}\r\n', 'component a {\n}\n', 'component a {}']) {
      expect(detectLineEnding(src)).toBe(detectLineEnding(tokenize(api, src)));
    }
  });

  /** Constructs whose *token text* spans lines. */
  const SPANS_LINES: Record<string, (n: string) => string> = {
    'block comment': (n) => `component a {${n}/* one${n}   two */${n}    int x;${n}}${n}`,
    'exec template': (n) => `component a {${n}    exec body C = """${n}  raw${n}""";${n}}${n}`,
  };
  const spanCases: [string, string, LineEnding][] = [];
  for (const name of Object.keys(SPANS_LINES)) {
    for (const was of [LF, CRLF]) {
      for (const ending of ['lf', 'crlf'] as LineEnding[]) spanCases.push([name, was, ending]);
    }
  }

  // Adapted: the null formatter plus `finish` instead of `format_source`. The
  // symptom was never wrong output but the fail-safe declining correct output.
  it.each(spanCases)('a token that spans lines converts without tripping the fail-safe: %s from %j to %s', (name, was, ending) => {
    const want = ending === 'crlf' ? CRLF : LF;
    const result = formatSafely(api, SPANS_LINES[name](was), nullThenFinish(opts({ lineEnding: ending })));
    expect(result.ok, result.diagnostic()).toBe(true);
    expect(linesEndConsistently(result.text)).toBe(true);
    expect(result.text.endsWith(want)).toBe(true);
  });

  // The verifier's line-ending exemption is that and nothing else.
  it('the exemption the verifier grants is only line endings', () => {
    expect(verify(api, '/* a\r\nb */\n', '/* a\nb */\n')).toEqual([]);
    expect(verify(api, '/* a\nb */\n', '/* a\nc */\n')).not.toEqual([]);
    expect(verify(api, '/* a */\n', '\n')).not.toEqual([]);
  });
});

describe('finish: the final newline', () => {
  // Adapted: through `finish`, so `{\n}` stays as written.
  it('it is added when missing', () => {
    expect(finish('component a {\n}')).toBe('component a {\n}\n');
  });

  // A file with no content does not begin; a newline would invent a byte.
  it('an empty file stays empty', () => {
    expect(finish('', DEFAULT_FINISH_OPTIONS)).toBe('');
  });

  it('a whitespace-only file becomes empty', () => {
    expect(finish('\n\n\n')).toBe('');
    expect(finish('   \n  \t\n', DEFAULT_FINISH_OPTIONS)).toBe('');
  });

  // EditorConfig: false means "ensure it does not end with a newline".
  it('false removes it rather than preserving it', () => {
    const o = opts({ insertFinalNewline: false });
    expect(finish('component a {\n}\n', o)).toBe('component a {\n}');
    expect(finish('component a {\n}', o)).toBe('component a {\n}');
  });
});

const OPTIONS: [string, FinishOptions][] = [
  ['default', DEFAULT_FINISH_OPTIONS],
  ['crlf', opts({ lineEnding: 'crlf' })],
  ['lf', opts({ lineEnding: 'lf' })],
  ['no final newline', opts({ insertFinalNewline: false })],
  ['crlf, no final newline', opts({ lineEnding: 'crlf', insertFinalNewline: false })],
];

const SOURCES: Record<string, string> = {
  lf: 'component a {\n    int x;\n}\n',
  crlf: 'component a {\r\n    int x;\r\n}\r\n',
  mixed: 'component a {\r\n    int x;\n}\r\n',
  'no final newline': 'component a {\n    int x;\n}',
  'trailing blanks': 'component a {\n}\n\n\n\n',
  'trailing whitespace': 'component a {\n}  \t \n',
  'comment at eof': 'component a {\n}\n// tail\n',
  empty: '',
  'whitespace only': '\n  \n',
  broken: 'component {{{ \n',
};

const grid: [string, string, FinishOptions][] = [];
for (const [sname, src] of Object.entries(SOURCES)) {
  for (const [oname, o] of OPTIONS) grid.push([`${sname} / ${oname}`, src, o]);
}

// Adapted: these three ran `format_source`; here they run `finish` over the
// source, which is what `format_source` would do with no rule registered.
describe('finish: the properties that make it safe to run on every file', () => {
  // The fail-safe formats twice and compares, so a non-idempotent step here
  // would reject every file it touched.
  it.each(grid)('it is idempotent: %s', (_name, src, o) => {
    const once = finish(src, o, src);
    expect(finish(once, o, once)).toBe(once);
  });

  it.each(grid)('the result has one kind of line ending: %s', (_name, src, o) => {
    expect(linesEndConsistently(finish(src, o, src))).toBe(true);
  });

  // Adapted: `finish` takes only the options it reads, so a style varying the
  // others cannot reach it; extra fields on the object are ignored.
  it('a cramped style still cannot reach past the boundary', () => {
    const cramped = { ...DEFAULT_FINISH_OPTIONS, printWidth: 20, indentWidth: 8, useTabs: true, maxBlankLines: 0 };
    expect(finish('component a {}\n', cramped)).toBe(finish('component a {}\n', DEFAULT_FINISH_OPTIONS));
  });
});

suite(title('finish: the properties that need the parser'), () => {
  // `finish` rewrites `\r\n`, and one inside a literal is part of a token.
  it.each(grid)('it only ever moves whitespace: %s', (_name, src, o) => {
    expect(verify(api, src, finish(src, o, src))).toEqual([]);
  });

  // Adapted: the null formatter stands in for `format_source` with an empty registry.
  it('finish runs even with no rule registered', () => {
    const out = nullThenFinish(DEFAULT_FINISH_OPTIONS)('component a {\r\n}\r\n');
    expect(linesEndConsistently(out) && out.endsWith(CRLF)).toBe(true);
  });
});
