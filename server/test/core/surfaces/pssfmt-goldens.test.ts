import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestProject, applyTextEdits } from '../../helpers/TestProject.js';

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

  describe('matches pssfmt (pending: needs the pssparser CST in TypeScript, upstream U3)', () => {
    for (const name of CASES) {
      it.skip(name, () => {
        const p = TestProject.fromFiles({ 'a.pss': read(name, 'input.pss') });
        expect(p.formatted('a.pss')).toBe(read(name, 'expected.pss'));
      });
    }
  });
});
