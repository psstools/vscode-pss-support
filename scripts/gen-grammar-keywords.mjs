#!/usr/bin/env node
// Rewrites the keyword patterns of syntaxes/pss.tmLanguage.json from
// scripts/pss-keywords.json, so the grammar and its tests share one keyword
// list. Every repository entry named by a group is replaced whole.
//
//   node scripts/gen-grammar-keywords.mjs          rewrite the grammar
//   node scripts/gen-grammar-keywords.mjs --check  exit 1 if it is out of date

import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GRAMMAR = join(ROOT, 'syntaxes', 'pss.tmLanguage.json');
const KEYWORDS = join(ROOT, 'scripts', 'pss-keywords.json');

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

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const current = readFileSync(GRAMMAR, 'utf-8');
  const next = generate(current, JSON.parse(readFileSync(KEYWORDS, 'utf-8')));
  if (process.argv.includes('--check')) {
    if (current !== next) {
      console.error('syntaxes/pss.tmLanguage.json is out of date: run `npm run gen:grammar-keywords`');
      process.exit(1);
    }
  } else if (current !== next) {
    writeFileSync(GRAMMAR, next);
    console.log('updated syntaxes/pss.tmLanguage.json');
  }
}
