#!/usr/bin/env node
// Rewrites the keyword patterns of syntaxes/pss.tmLanguage.json from
// scripts/pss-keywords.json, so the grammar and its tests share one keyword
// list. Every repository entry named by a group is replaced whole. It also
// writes the language server's copy of the list (SERVER_KEYWORDS), which
// keyword completion draws from.
//
//   node scripts/gen-grammar-keywords.mjs          rewrite the grammar
//   node scripts/gen-grammar-keywords.mjs --check  exit 1 if it is out of date

import { existsSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join, relative } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GRAMMAR = join(ROOT, 'syntaxes', 'pss.tmLanguage.json');
const KEYWORDS = join(ROOT, 'scripts', 'pss-keywords.json');
const SERVER_KEYWORDS = join(ROOT, 'server', 'src', 'core', 'services', 'PssKeywords.generated.ts');

/** The TextMate pattern for one keyword group. */
export function groupPattern(group) {
  const words = group.words.join('|');
  if (group.followedBy) {
    return {
      name: group.scope,
      match: `\\b(${words})\\b(?:\\s+(${group.followedBy.join('|')})\\b)?`,
    };
  }
  return { name: group.scope, match: `\\b(${words})\\b` };
}

/** The grammar text with its keyword repository entries regenerated. */
export function generate(grammarText, keywords) {
  const grammar = JSON.parse(grammarText);
  const owned = new Map();
  for (const group of keywords.groups) {
    if (!owned.has(group.repository)) owned.set(group.repository, []);
    owned.get(group.repository).push(groupPattern(group));
  }
  for (const [key, patterns] of owned) {
    grammar.repository[key] = { patterns };
  }
  return JSON.stringify(grammar, null, '\t') + '\n';
}

/** The server's keyword module: every keyword, and the deprecated ones. */
export function generateServerKeywords(keywords) {
  const words = (pred) => JSON.stringify(
    keywords.groups.filter(pred).flatMap((g) => g.words).sort(), null, 2,
  ).replace(/\n\s*/g, ' ').replace('[ ', '[').replace(' ]', ']');
  const deprecated = (g) => g.scope.startsWith('invalid.deprecated');
  return [
    '// Generated from scripts/pss-keywords.json by scripts/gen-grammar-keywords.mjs.',
    '// Do not edit: change the JSON file and run `npm run gen:grammar-keywords`.',
    '',
    '/** Every PSS keyword the grammar colours, deprecated ones included. */',
    `export const PSS_KEYWORDS: ReadonlySet<string> = new Set(${words(() => true)});`,
    '',
    '/** Keywords the LRM deprecates; never offered by completion. */',
    `export const PSS_DEPRECATED_KEYWORDS: ReadonlySet<string> = new Set(${words(deprecated)});`,
    '',
  ].join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const current = readFileSync(GRAMMAR, 'utf-8');
  const keywords = JSON.parse(readFileSync(KEYWORDS, 'utf-8'));
  const outputs = [
    [GRAMMAR, current, generate(current, keywords)],
    [SERVER_KEYWORDS, existsSync(SERVER_KEYWORDS) ? readFileSync(SERVER_KEYWORDS, 'utf-8') : '',
      generateServerKeywords(keywords)],
  ];
  for (const [file, was, next] of outputs) {
    if (was === next) continue;
    const name = relative(ROOT, file);
    if (process.argv.includes('--check')) {
      console.error(`${name} is out of date: run \`npm run gen:grammar-keywords\``);
      process.exitCode = 1;
    } else {
      writeFileSync(file, next);
      console.log(`updated ${name}`);
    }
  }
}
