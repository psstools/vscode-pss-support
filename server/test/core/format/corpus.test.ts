import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse, type CstApi } from '../../../src/core/format/Cst.js';
import { emitNull } from '../../../src/core/format/Null.js';
import { formatSafely, verify } from '../../../src/core/format/Verify.js';
import { formatDocument, formatWithRules } from '../../../src/core/services/FormatterService.js';
import { applyTextEdits } from '../../helpers/TestProject.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from './devParser.js';

/**
 * `P1-2` over the vendored corpus: the null formatter reproduces every file,
 * its tree walk reaches every code token, the verifier accepts the output and
 * the fail-safe passes it through. The pssfmt corpus sweep, in TypeScript.
 * Then the same for the editor's Format command, which does change files.
 *
 * Files with syntax errors are included on purpose: the null formatter must
 * round-trip them too, and the fail-safe only requires "no new errors". With
 * the dev parser one file has them: `lexical/operators.pss` (10, operator
 * soup the grammar does not fully accept). It still passes every check here.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(HERE, '../../fixtures/corpus');

function corpusFiles(dir: string = CORPUS): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return corpusFiles(path);
      return name.endsWith('.pss') ? [path] : [];
    });
}

const files = corpusFiles().map((path) => [relative(CORPUS, path), path] as const);

suite(title('null formatter over the corpus'), () => {
  it('finds the corpus', () => {
    expect(files.length).toBeGreaterThan(90);
  });

  it.each(files)('%s formats unchanged and verifies', (_name, path) => {
    const src = readFileSync(path, 'utf-8');
    const tree = parse(api, src);
    const result = emitNull(tree);
    expect(result.text).toBe(src);
    expect(result.skipped).toEqual([]);
    expect(verify(api, src, result.text, { originalErrors: tree.numSyntaxErrors })).toEqual([]);

    const safe = formatSafely(api, src);
    expect(safe.ok, safe.diagnostic(path)).toBe(true);
    expect(safe.text).toBe(src);
    expect(safe.changed).toBe(false);
  });
});

// The editor's Format command over the corpus: the rules' output passes the fail-safe (so the
// whitespace-only fallback is never what the user gets), and formatting again changes nothing.
suite(title('Format command over the corpus'), () => {
  it.each(files)('%s is accepted by the fail-safe and idempotent', (_name, path) => {
    const src = readFileSync(path, 'utf-8');
    const safe = formatWithRules(api, src);
    expect(safe.ok, safe.diagnostic(path)).toBe(true);
    const once = applyTextEdits(src, formatDocument(src, undefined, api));
    expect(once).toBe(safe.text);
    expect(formatDocument(once, undefined, api)).toEqual([]);
  });
});
