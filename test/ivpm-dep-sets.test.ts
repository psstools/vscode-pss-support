import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import yaml from 'js-yaml';

/**
 * The two ivpm dep-sets differ only in where pssparser comes from.
 *
 * default-dev takes the prebuilt wheel from PyPI; source-dev clones and builds
 * it. Everything else must match, or the two bootstraps test against different
 * environments and a contributor's result depends on which one they ran.
 */

interface Dep {
  name: string;
  [key: string]: unknown;
}

interface DepSet {
  name: string;
  deps: Dep[];
}

const ROOT = join(__dirname, '..');
const manifest = yaml.load(readFileSync(join(ROOT, 'ivpm.yaml'), 'utf-8')) as {
  package: { 'default-dep-set': string; 'dep-sets': DepSet[] };
};

const PARSER = 'pssparser';

function depSet(name: string): DepSet {
  const set = manifest.package['dep-sets'].find(s => s.name === name);
  if (!set) throw new Error(`no dep-set '${name}' in ivpm.yaml`);
  return set;
}

/** Every dep except the parser, sorted by name so order does not matter. */
function nonParserDeps(name: string): Dep[] {
  return depSet(name)
    .deps.filter(d => d.name !== PARSER)
    .sort((a, b) => a.name.localeCompare(b.name));
}

describe('ivpm dep-sets', () => {
  it('defaults to the prebuilt set', () => {
    expect(manifest.package['default-dep-set']).toBe('default-dev');
  });

  it('declares the same non-parser deps in both sets', () => {
    expect(nonParserDeps('source-dev')).toEqual(nonParserDeps('default-dev'));
  });

  it('takes pssparser from PyPI in default-dev and from source in source-dev', () => {
    expect(depSet('default-dev').deps.find(d => d.name === PARSER)?.src).toBe('pypi');
    expect(depSet('source-dev').deps.find(d => d.name === PARSER)?.url).toMatch(/pssparser\.git$/);
  });
});
