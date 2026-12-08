// Ported from tests/test_commitments.py. The three collapse tests are `it.skip`: constraint,
// function and activity bodies are laid out by rules not ported yet (6d4).
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { DEFAULT_STYLE } from '../../../../src/core/format/Style.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-45` -- the commitments, pinned as behaviour rather than as prose (ported
 * from pssfmt `tests/test_commitments.py`). Each test names a construct that
 * could plausibly *acquire* a behaviour `docs/style.rst` rules out.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const RULES_6D4 = 'needs 6d4 rules';

const fmt = (src: string): string => formatSource(api, src);

// ---------------------------------------------------------------------------
// S-2 -- a body is never collapsed onto one line
// ---------------------------------------------------------------------------

suite(title('commitments: a body is never collapsed'), () => {
  it.skip(`a one item constraint block opens out (${RULES_6D4})`, () => {
    expect(fmt('component c {\n    action a {\n        constraint x { a == b; }\n    }\n}\n')).toBe(
      'component c {\n    action a {\n        constraint x {\n            a == b;\n        }\n    }\n}\n',
    );
  });

  it.skip(`a one line function body opens out (${RULES_6D4})`, () => {
    expect(fmt('component c {\n    function void f() { g(); }\n}\n')).toBe(
      'component c {\n    function void f() {\n        g();\n    }\n}\n',
    );
  });

  it.skip(`an activity block opens out (${RULES_6D4})`, () => {
    expect(fmt('component c {\n    action a {\n        activity { do b; }\n    }\n}\n')).toBe(
      'component c {\n    action a {\n        activity {\n            do b;\n        }\n    }\n}\n',
    );
  });

  it('width does not enter into it', () => {
    const src = 'component c {\n    function void f() { g(); }\n}\n';
    const wide = formatSource(api, src, { style: DEFAULT_STYLE.evolve({ printWidth: 400 }) });
    expect(wide).toBe(fmt(src));
  });
});

suite(title('commitments: the enum exception is not a contradiction'), () => {
  it('a bare name enum stays on one line', () => {
    expect(fmt('package p {\n    enum e { A, B }\n}\n')).toBe('package p {\n    enum e { A, B }\n}\n');
  });

  it('an enum with values is broken even though it would fit', () => {
    expect(fmt('package p {\n    enum e { A = 0, B = 1 }\n}\n')).toBe(
      'package p {\n    enum e {\n        A = 0,\n        B = 1\n    }\n}\n',
    );
  });
});
