/**
 * Clean-corpus test: the main net for spurious diagnostics.
 *
 * Every file under `test/fixtures/corpus/` comes from a pss-corpus bucket that
 * the corpus marks as "parses = true" (see PROVENANCE.md there). Valid PSS must
 * load through the real WorkspaceLoader/WorkspaceIndex with no error
 * diagnostics, both as a workspace of its own and together with the rest of
 * its bucket, since a real workspace puts many independent models in one
 * global namespace.
 *
 * Errors that are real and not yet fixed are listed in `known-failures.json`.
 * The test compares the exact set: a new error fails, and so does a listed
 * error that no longer appears, so the list can only shrink.
 *
 * To regenerate the list after a deliberate change, run with
 * `PSS_CORPUS_WRITE_KNOWN=1`, then give every new entry a reason by hand.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { TestProject } from '../../helpers/TestProject.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS = join(HERE, '../../fixtures/corpus');
const KNOWN_FILE = join(HERE, 'known-failures.json');
const WRITE_KNOWN = process.env.PSS_CORPUS_WRITE_KNOWN === '1';

/** One error diagnostic the corpus is known to produce today. */
interface KnownFailure {
  /** 'file': the file loaded alone; 'bucket': the whole bucket loaded at once. */
  scope: 'file' | 'bucket';
  /** Corpus-relative path of the file that carries the error. */
  file: string;
  /** 1-based line of the error. */
  line: number;
  message: string;
  /** Why this is a failure and where it is tracked (Step 3, upstream issue). */
  reason: string;
  issue?: string;
}

const known: KnownFailure[] = JSON.parse(readFileSync(KNOWN_FILE, 'utf8'));
const observed: KnownFailure[] = [];

/** Bucket name to sorted list of corpus-relative .pss paths. */
function buckets(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const bucket of readdirSync(CORPUS).sort()) {
    const dir = join(CORPUS, bucket);
    if (!statSync(dir).isDirectory()) continue;
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.pss'))
      .sort()
      .map((f) => `${bucket}/${f}`);
    out.set(bucket, files);
  }
  return out;
}

function source(rel: string): string {
  return readFileSync(join(CORPUS, rel), 'utf8');
}

/** Error diagnostics of a loaded project, as `file:line: message` keys. */
function errors(project: TestProject): Array<{ file: string; line: number; message: string }> {
  const out: Array<{ file: string; line: number; message: string }> = [];
  for (const [file, diags] of project.allDiagnostics()) {
    for (const d of diags) {
      if (d.severity === 1 /* Error */) {
        out.push({ file, line: d.range.start.line + 1, message: d.message });
      }
    }
  }
  return out;
}

const key = (e: { file: string; line: number; message: string }) =>
  `${e.file}:${e.line}: ${e.message}`;

function check(
  scope: 'file' | 'bucket',
  files: string[],
  actual: Array<{ file: string; line: number; message: string }>,
): void {
  const inScope = new Set(files);
  const expected = known.filter((k) => k.scope === scope && inScope.has(k.file));
  for (const e of actual) {
    const prior = expected.find((k) => key(k) === key(e));
    observed.push({ scope, ...e, reason: prior?.reason ?? 'TODO: triage', issue: prior?.issue });
  }
  if (WRITE_KNOWN) return;
  const got = actual.map(key).sort();
  const want = expected.map(key).sort();
  const added = got.filter((k) => !want.includes(k));
  const gone = want.filter((k) => !got.includes(k));
  expect(
    { newErrors: added, fixedButStillListed: gone },
    `${scope} errors differ from known-failures.json` +
      (gone.length ? ' (remove fixed entries from the list)' : ''),
  ).toEqual({ newErrors: [], fixedButStillListed: [] });
}

const all = buckets();

/**
 * Buckets that hold one model split over many files. Their files are not
 * meant to load alone, so only the whole-bucket test applies.
 */
const WHOLE_MODEL_BUCKETS = new Set(['example2']);

/** Files that need sibling files to load; errors are checked in the file only. */
const COMPANIONS: Record<string, string[]> = {
  'peakrdl/scalar_regs__base_address_top.pss': ['peakrdl/scalar_regs__base_address.pss'],
};

describe('clean corpus', () => {
  it('has the vendored buckets', () => {
    expect([...all.keys()]).toEqual(
      ['example2', 'language-ref', 'lexical', 'lrm31', 'peakrdl', 'pss31', 'stdlib'],
    );
  });

  for (const [bucket, files] of all) {
    describe(bucket, () => {
      const alone = WHOLE_MODEL_BUCKETS.has(bucket) ? [] : files;
      it.skipIf(alone.length === 0).each(alone)(
        '%s alone has no unexpected errors',
        async (rel) => {
          const unit = [rel, ...(COMPANIONS[rel] ?? [])];
          const project = await TestProject.loaded(
            Object.fromEntries(unit.map((f) => [f, source(f)])),
          );
          check('file', [rel], errors(project).filter((e) => e.file === rel));
        },
      );

      it('the whole bucket as one workspace has no unexpected errors', async () => {
        const project = await TestProject.loaded(
          Object.fromEntries(files.map((rel) => [rel, source(rel)])),
        );
        check('bucket', files, errors(project));
      });
    });
  }

  afterAll(() => {
    if (!WRITE_KNOWN) return;
    observed.sort((a, b) =>
      a.scope.localeCompare(b.scope) || a.file.localeCompare(b.file) || a.line - b.line);
    writeFileSync(KNOWN_FILE, JSON.stringify(observed, null, 2) + '\n');
  });
});
