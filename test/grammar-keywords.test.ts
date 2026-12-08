import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
// @ts-expect-error -- plain ESM script, no type declarations
import { generate, generateServerKeywords, groupPattern } from '../scripts/gen-grammar-keywords.mjs';

/**
 * The grammar's keyword patterns are generated from scripts/pss-keywords.json.
 * These checks keep the two in step and the list itself sound.
 */

const ROOT = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf-8');

interface Group { repository: string; scope: string; words: string[]; followedBy?: string[] }
const keywords: { excluded: Record<string, string>; groups: Group[] } = JSON.parse(read('scripts/pss-keywords.json'));
const grammarText = read('syntaxes/pss.tmLanguage.json');
const grammar = JSON.parse(grammarText);

const allWords = keywords.groups.flatMap((g) => [...g.words, ...(g.followedBy ?? [])]);

/** Every `match` regex reachable from the grammar's top-level patterns. */
function reachableMatches(): RegExp[] {
  const seen = new Set<string>();
  const out: RegExp[] = [];
  const walk = (patterns: any[]) => {
    for (const p of patterns ?? []) {
      if (typeof p.include === 'string' && p.include.startsWith('#')) {
        const key = p.include.slice(1);
        if (!seen.has(key)) {
          seen.add(key);
          walk(grammar.repository[key]?.patterns);
        }
      }
      if (p.match) {
        // Oniguruma-only syntax (`(?i:...)`, used for TODO/FIXME in comments) is not a keyword pattern.
        try { out.push(new RegExp(p.match)); } catch { /* skip */ }
      }
      walk(p.patterns);
    }
  };
  walk(grammar.patterns);
  return out;
}

describe('grammar keywords', () => {
  it('the grammar is up to date with scripts/pss-keywords.json', () => {
    expect(generate(grammarText, keywords), 'run `npm run gen:grammar-keywords`').toBe(grammarText);
  });

  it('the server\'s keyword list (completion) is up to date with scripts/pss-keywords.json', () => {
    expect(generateServerKeywords(keywords), 'run `npm run gen:grammar-keywords`')
      .toBe(read('server/src/core/services/PssKeywords.generated.ts'));
  });

  it('no keyword is listed twice, and no excluded word is listed', () => {
    const dupes = allWords.filter((w, i) => allWords.indexOf(w) !== i);
    expect(dupes).toEqual([]);
    expect(allWords.filter((w) => w in keywords.excluded)).toEqual([]);
  });

  it('every keyword is highlighted by a reachable pattern, and `init` is not', () => {
    const matches = reachableMatches();
    const hit = (w: string) => matches.some((re) => re.exec(w)?.[0] === w);
    expect(keywords.groups.flatMap((g) => g.words).filter((w) => !hit(w))).toEqual([]);
    expect(hit('init')).toBe(false);
  });

  it('has/assert are keywords only after `compile`', () => {
    const group = keywords.groups.find((g) => g.followedBy)!;
    const re = new RegExp(groupPattern(group).match);
    expect(re.exec('compile has(x)')?.[0]).toBe('compile has');
    expect(re.exec('compile  assert(x)')?.[0]).toBe('compile  assert');
    const matches = reachableMatches();
    expect(matches.some((m) => m.exec('has')?.[0] === 'has')).toBe(false);
  });

  it('`dynamic` carries a deprecated scope', () => {
    const group = keywords.groups.find((g) => g.words.includes('dynamic'))!;
    expect(group.scope.startsWith('invalid.deprecated.')).toBe(true);
  });

  // pygments-pss classifies pssparser's reserved words against the 3.1 LRM.
  // It is an ivpm dependency, so this only runs where packages/ is populated.
  const PYGMENTS = join(ROOT, 'packages/pygments-pss/src/pygments_pss/_keywords.py');
  it.skipIf(!existsSync(PYGMENTS))('covers every standard keyword pygments-pss knows', () => {
    const text = readFileSync(PYGMENTS, 'utf-8');
    const standard = text.slice(0, text.indexOf('PSSPARSER_KEYWORDS = ('));
    const words = [...standard.matchAll(/^\s+"(\w+)",$/gm)].map((m) => m[1]);
    expect(words.length).toBeGreaterThan(90);
    expect(words.filter((w) => !allWords.includes(w))).toEqual([]);
    expect(allWords.filter((w) => !words.includes(w))).toEqual(['numeric']);
  });
});
