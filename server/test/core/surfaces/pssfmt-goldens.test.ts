import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, type CstApi } from '../../../src/core/format/Cst.js';
import { verify } from '../../../src/core/format/Verify.js';
import { formatSource } from '../../../src/core/format/rules/index.js';
import { TestProject, applyTextEdits } from '../../helpers/TestProject.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../format/devParser.js';

/**
 * pssfmt's own golden cases (plan Step 6, items 6c/6d).
 *
 * Today's formatter is whitespace-only (6a), so on these inputs it must only
 * change whitespace at line ends and starts. Matching pssfmt's `expected.pss`
 * needs the pssfmt port (docs/development/formatter-design.md), which waits on
 * pssparser exposing its token stream and CST to TypeScript (plan upstream
 * issue U3); those cases are skipped until then.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(HERE, '../../fixtures/pssfmt-golden');

const CASES = readdirSync(GOLDEN).filter(name => statSync(join(GOLDEN, name)).isDirectory()).sort();

function read(name: string, file: 'input.pss' | 'expected.pss'): string {
  return readFileSync(join(GOLDEN, name, file), 'utf8');
}

const api = (await loadDevCstApi()) as CstApi;

/** Cases that need rules not ported yet, with the reason they are skipped. */
const PENDING: Record<string, string> = {
  tier2_activities: 'needs 6d4/6d5 rules',
  tier2_constraints: 'needs 6d4/6d5 rules',
  tier2_functions: 'needs 6d4/6d5 rules',
  tier3_exec: 'needs 6d4/6d5 rules',
  tier3_templates: 'needs 6d4/6d5 rules',
};

/**
 * Cases whose expected output is a fixed point today but whose input still needs an unported
 * rule. `escaped_identifiers` writes `constraint \c1 { \busa+index > 0 ; }` on one line; breaking
 * it into a block is the tier-2 constraint rule (P3-5).
 */
const PENDING_MATCH: Record<string, string> = {
  escaped_identifiers: 'needs 6d4/6d5 rules: tier-2 constraint body layout',
};

function trimmedLines(text: string): string[] {
  return text.replace(/\n$/, '').split('\n').map(l => l.trim());
}

describe('pssfmt goldens', () => {
  it('vendors every case', () => {
    expect(CASES).toHaveLength(11);
  });

  describe('whitespace-only formatter keeps the input', () => {
    for (const name of CASES) {
      it(name, () => {
        const source = read(name, 'input.pss');
        const p = TestProject.fromFiles({ 'a.pss': source });
        const once = applyTextEdits(source, p.format('a.pss'));
        expect(trimmedLines(once)).toEqual(trimmedLines(source));
      });
    }
  });

  // The editor's Format command (whitespace pass, then the rules, behind the fail-safe) with the
  // dev parser's CST API. The index still parses with the released parser, which must accept the file.
  const EDITOR_PENDING: Record<string, string> = {
    tier1_expressions: "pssparser 3.7.2 rejects `a<<2 | b>>1` (expected ';'), so Format refuses the file",
  };
  (api ? describe : describe.skip)(`Format command matches pssfmt${api ? '' : ` (skipped: ${DEV_PARSER_SKIP_REASON})`}`, () => {
    for (const name of CASES) {
      const pending = PENDING[name] ?? PENDING_MATCH[name] ?? EDITOR_PENDING[name];
      (pending ? it.skip : it)(`${name}${pending ? ` (${pending})` : ''}`, () => {
        const p = TestProject.fromFiles({ 'a.pss': read(name, 'input.pss') });
        expect(p.formatted('a.pss', api)).toBe(read(name, 'expected.pss'));
      });
    }
  });

  // pssfmt's own `tests/test_golden.py`, run on the ported rules directly (default style, no
  // per-case config): the output matches, the expected file is a fixed point, and the expected
  // file says what the input said (semicolons may drop, as at the default style).
  const suite = api ? describe : describe.skip;
  suite(`formatSource matches pssfmt${api ? '' : ` (skipped: ${DEV_PARSER_SKIP_REASON})`}`, () => {
    for (const name of CASES) {
      const pending = PENDING[name];
      const test = pending ? it.skip : it;
      const label = pending ? ` (${pending})` : '';
      test(`${name}: input parses cleanly${label}`, () => {
        expect(parse(api, read(name, 'input.pss')).numSyntaxErrors).toBe(0);
      });
      const matchPending = PENDING_MATCH[name];
      (matchPending ? it.skip : test)(`${name}: matches expected${matchPending ? ` (${matchPending})` : label}`, () => {
        expect(formatSource(api, read(name, 'input.pss'))).toBe(read(name, 'expected.pss'));
      });
      test(`${name}: expected is idempotent${label}`, () => {
        const expected = read(name, 'expected.pss');
        expect(formatSource(api, expected)).toBe(expected);
      });
      test(`${name}: expected says what the input said${label}`, () => {
        const violations = verify(api, read(name, 'input.pss'), read(name, 'expected.pss'), {
          allowDroppedSemicolons: true,
        });
        expect(violations).toEqual([]);
      });
    }
  });
});
