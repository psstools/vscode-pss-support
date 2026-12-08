// Not ported from tests/verify/test_fail_safe.py: test_bytes_input_is_decoded and
// test_invalid_utf8_is_the_one_thing_that_propagates (2) -- the TypeScript port takes strings only.
import { describe, it, expect } from 'vitest';

import { tokenize, type CstApi } from '../../../src/core/format/Cst.js';
import {
  checkParseErrors,
  checkTokenEquivalence,
  formatSafely,
  verify,
  type Formatter,
  type SafeResult,
} from '../../../src/core/format/Verify.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from './devParser.js';

/** `P1-3` -- the verifier and the fail-safe (ported from pssfmt `tests/verify/`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const SRC = 'component c {\n    int x; // note\n    /* block */\n}\n';

const kinds = (result: SafeResult): string[] => [...new Set(result.violations.map((v) => v.kind))].sort();
const safely = (src: string, fmt?: Formatter, opts?: { checkIdempotence?: boolean }): SafeResult =>
  formatSafely(api, src, fmt, opts);

suite(title('fail-safe: the happy path'), () => {
  it('the null formatter passes every check', () => {
    const result = safely(SRC);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.text).toBe(SRC);
    expect(result.changed).toBe(false);
  });

  // The whole point: reformatting is legal, changing content is not.
  it('a whitespace-only change is allowed', () => {
    const result = safely(SRC, (s) => s.split('    ').join('  '));
    expect(result.ok, result.diagnostic()).toBe(true);
    expect(result.changed).toBe(true);
    expect(result.text).toBe(SRC.split('    ').join('  '));
  });

  it('stripping trailing whitespace inside a comment is allowed', () => {
    const result = safely('int x; // note   \n', (s) => s.replace('note   ', 'note'));
    expect(result.ok, result.diagnostic()).toBe(true);
  });
});

suite(title('fail-safe: check 1, token equivalence'), () => {
  it('a dropped code token is caught', () => {
    const result = safely(SRC, (s) => s.replace('int x; ', ''));
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('tokens');
    expect(result.text).toBe(SRC);
  });

  it('an invented code token is caught', () => {
    const result = safely(SRC, (s) => s.replace('int x;', 'int x, y;'));
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('tokens');
  });

  it('renaming an identifier is caught', () => {
    const result = safely(SRC, (s) => s.replace('int x', 'int y'));
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('tokens');
  });

  it('a dropped comment is caught', () => {
    const result = safely(SRC, (s) => s.replace('/* block */', ''));
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('comments');
    expect(result.text).toBe(SRC);
  });

  it('rewriting comment content is caught', () => {
    const result = safely(SRC, (s) => s.replace('// note', '// NOTE'));
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('comments');
  });

  // Error tokens stand for bytes no lexer rule matched; deleting them silently
  // is the failure this layer exists to prevent, so they are compared too.
  it('a dropped error token is caught', () => {
    const result = safely('component c { } $ component d { }\n', (s) => s.replace(' $', ''));
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('tokens');
  });

  it('the diagnostic names the first divergence', () => {
    const text = safely(SRC, (s) => s.replace('int x', 'int y')).diagnostic('c.pss');
    expect(text).toContain('c.pss');
    expect(text).toContain("'x'");
    expect(text).toContain("'y'");
    expect(text).toContain('has not been modified');
  });
});

suite(title('fail-safe: check 2, idempotence'), () => {
  it('a formatter that never settles is caught', () => {
    const result = safely(SRC, (s) => s + '\n');
    expect(result.ok).toBe(false);
    expect(kinds(result)).toEqual(['idempotence']);
    expect(result.text).toBe(SRC);
  });

  // Wanted by a corpus sweep, which pays for a second pass on every file.
  it('idempotence can be switched off', () => {
    expect(safely(SRC, (s) => s + '\n', { checkIdempotence: false }).ok).toBe(true);
  });

  it('the rejected output is kept for debugging', () => {
    expect(safely(SRC, (s) => s + '\n').rejected).toBe(SRC + '\n');
  });
});

suite(title('fail-safe: check 3, parse errors'), () => {
  // PLAN.md R10: `/*` becoming `/ *` turns a comment into code. Check 3 counts
  // the parser's syntax errors, not the lexer's.
  it('uncommenting a block by splitting its opener is caught', () => {
    const src = 'component c { /* int x; */ }\n';
    const result = safely(src, (s) => s.replace('/*', '/ *'));
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('parse-errors');
    expect(result.text).toBe(src);
  });

  // The sentinel for R10: the lexer reports the unterminated opener as clean.
  it('the lexer reports that hazard as clean', () => {
    expect(tokenize(api, '/* a').numErrors).toBe(0);
  });

  // "At least as well as the input", not "cleanly".
  it('a file that already does not parse may still be formatted', () => {
    const result = safely('component c { this is not pss }\n', (s) => s.replace('  ', ' '));
    expect(result.ok, result.diagnostic()).toBe(true);
  });

  it('making a parsing file stop parsing is caught', () => {
    const result = safely(SRC, (s) => s.replace('{', '{{'));
    expect(result.ok).toBe(false);
    expect(kinds(result)).toContain('parse-errors');
  });
});

suite(title('fail-safe: the formatter itself failing'), () => {
  it('a crash still returns the input', () => {
    const result = safely(SRC, () => {
      throw new Error('rule for `activity` is not written yet');
    });
    expect(result.ok).toBe(false);
    expect(result.text).toBe(SRC);
    expect(result.error).toBeInstanceOf(Error);
    expect(result.diagnostic()).toContain('not written yet');
  });

  it('a crash on the second pass still returns the input', () => {
    let calls = 0;
    const result = safely(SRC, (s) => {
      if (++calls > 1) throw new Error('second pass');
      return s;
    });
    expect(result.ok).toBe(false);
    expect(result.text).toBe(SRC);
  });

  it('a formatter that returns the wrong type is caught', () => {
    const result = safely(SRC, ((s: string) => new TextEncoder().encode(s)) as unknown as Formatter);
    expect(result.ok).toBe(false);
    expect(result.text).toBe(SRC);
  });

  it('a non-source argument is a type error', () => {
    expect(() => formatSafely(api, 42 as unknown as string)).toThrow(TypeError);
  });
});

suite(title('fail-safe: the checks on their own'), () => {
  it('check functions are usable directly', () => {
    expect(checkTokenEquivalence(api, SRC, SRC)).toEqual([]);
    expect(checkParseErrors(api, SRC, SRC)).toEqual([]);
    expect(verify(api, SRC, SRC)).toEqual([]);
  });

  // The caller usually parsed the input already.
  it('check_parse_errors accepts a precomputed count', () => {
    const src = 'component c { this is not pss }\n';
    expect(checkParseErrors(api, src, src, 99)).toEqual([]);
  });
});
