// Ported from tests/test_boundaries.py. Pure source inspection, as there: the TypeScript compiler
// parses each module (pssfmt uses `ast`), so neither half needs the dev parser.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, it, expect, vi } from 'vitest';

/**
 * `T-9` and `T-13` -- the two architectural boundaries, enforced mechanically (ported from pssfmt
 * `tests/test_boundaries.py`). The layout-engine boundary must be a test, not a convention, and so
 * must the style seam: a rule that hardcodes a spacing constant is not caught by review reliably.
 */

const FORMAT_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../../src/core/format');
const LAYOUT_DIR = join(FORMAT_DIR, 'layout');
const RULES_DIR = join(FORMAT_DIR, 'rules');

function tsFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return tsFiles(path);
      return path.endsWith('.ts') && !path.endsWith('.d.ts') ? [path] : [];
    })
    .sort();
}

function parseFile(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
}

const lineOf = (sf: ts.SourceFile, node: ts.Node): number => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (c) => walk(c, visit));
}

/**
 * Every module specifier this file imports or re-exports, with its line number: static imports,
 * `export ... from`, and deferred `import()` / `require()` calls (a static-only check misses those).
 */
function importedModules(sf: ts.SourceFile): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  walk(sf, (n) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      out.push([n.moduleSpecifier.text, lineOf(sf, n)]);
    } else if (ts.isCallExpression(n) && n.arguments.length > 0 && ts.isStringLiteral(n.arguments[0])) {
      const isImport = n.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(n.expression) && n.expression.text === 'require';
      if (isImport || isRequire) out.push([n.arguments[0].text, lineOf(sf, n)]);
    }
  });
  return out;
}

// --------------------------------------------------------------------------
// T-9 -- the layout engine takes no dependencies
// --------------------------------------------------------------------------

// Nothing under `layout/` may import the rest of the formatter or pssparser: the engine stays
// testable without the token API and extractable as a standalone pretty-printer.
describe('boundaries: layout is self contained', () => {
  // A guard that silently guards nothing is worse than no guard.
  it('the directory is actually there', () => {
    expect(tsFiles(LAYOUT_DIR).length, `no modules found under ${LAYOUT_DIR}`).toBeGreaterThan(0);
  });

  it.each(tsFiles(LAYOUT_DIR).map((p) => [relative(LAYOUT_DIR, p), p]))('no forbidden import [%s]', (_name, path) => {
    const sf = parseFile(path);
    const offenders = importedModules(sf)
      .filter(([module]) => {
        // Within the directory is the point of a package; a node builtin is no dependency.
        if (module.startsWith('./')) return false;
        if (module.startsWith('node:')) return false;
        return true;
      })
      .map(([module, line]) => `${relative(LAYOUT_DIR, path)}:${line} imports ${module}`);
    expect(offenders, 'layout/ must not depend on the rest of the formatter or on pssparser').toEqual([]);
  });

  // The end-to-end version of the same claim: block pssparser outright and load the engine fresh.
  it('layout imports with pssparser unavailable', async () => {
    vi.resetModules();
    vi.doMock('@psstools/pssparser', () => {
      throw new Error('pssparser is deliberately unavailable in this test');
    });
    try {
      const layout = await import('../../../../src/core/format/layout/index.js');
      expect(layout.render(layout.text('ok'))).toBe('ok');
    } finally {
      vi.doUnmock('@psstools/pssparser');
      vi.resetModules();
    }
  });
});

// --------------------------------------------------------------------------
// T-13 -- rules consult the Style policy, never a literal
// --------------------------------------------------------------------------

/**
 * Constructors whose numeric argument is a column count -- a style decision the resolved `Style`
 * owns. `Align`'s offset is exempt at zero: "align to the current column" is structural.
 */
const COLUMN_ARGS: Record<string, number> = { Indent: 1, indent: 1, Align: 1, alignTo: 1 };

/** Constructors that take literal output text; `text(' ')` decides a question `Site` owns. */
const TEXT_CTORS = new Set(['Text', 'text']);

/** `indent(...)`, `ir.indent(...)` and `new Indent(...)` all report their bare name. */
function calledName(expr: ts.Expression): string {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return '';
}

/** `[line, description]` for every hardcoded style constant. */
function styleLiterals(sf: ts.SourceFile): Array<[number, string]> {
  const out: Array<[number, string]> = [];
  walk(sf, (n) => {
    if (!ts.isCallExpression(n) && !ts.isNewExpression(n)) return;
    const name = calledName(n.expression);
    const args = [...(n.arguments ?? [])];

    const pos = COLUMN_ARGS[name];
    if (pos !== undefined && pos < args.length) {
      const arg = args[pos];
      if (ts.isNumericLiteral(arg)) {
        const value = Number(arg.text);
        if (!((name === 'Align' || name === 'alignTo') && value === 0)) out.push([lineOf(sf, n), `${name}(..., ${arg.text})`]);
      }
    }

    if (TEXT_CTORS.has(name)) {
      for (const arg of args) {
        if ((ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) && arg.text && !arg.text.trim()) {
          out.push([lineOf(sf, n), `${name}(${JSON.stringify(arg.text)})`]);
        }
      }
    }
  });
  return out;
}

/**
 * `P3-0`: no rule module reads config or hardcodes a spacing constant. Matched on the syntax tree,
 * not a regex (pssfmt's first regex could not see `Indent(ctx.build(node), 4)`). `// T-13-allow`
 * on the line the call starts on suppresses a hit.
 */
describe('boundaries: rules use the style seam', () => {
  it('the directory is actually there', () => {
    expect(tsFiles(RULES_DIR).length, `no modules found under ${RULES_DIR}`).toBeGreaterThan(0);
  });

  it.each(tsFiles(RULES_DIR).map((p) => [relative(RULES_DIR, p), p]))('no hardcoded spacing literal [%s]', (name, path) => {
    const sf = parseFile(path);
    const lines = sf.text.split('\n');
    const hits = styleLiterals(sf)
      .filter(([line]) => !lines[line - 1].includes('T-13-allow'))
      .map(([line, what]) => `${name}:${line}: ${what}`);
    expect(
      hits,
      'rules must ask the resolved Style per construct -- e.g. style.indentFor(Construct.COMPONENT_BODY) ' +
        'or style.gap(left, right) -- rather than writing the number',
    ).toEqual([]);
  });

  it.each(tsFiles(RULES_DIR).map((p) => [relative(RULES_DIR, p), p]))('no rule reads config directly [%s]', (name, path) => {
    const offenders = importedModules(parseFile(path))
      .filter(([module]) => /config$/i.test(module.replace(/\.(js|ts)$/, '').replace(/\.+$/, '')))
      .map(([module, line]) => `${name}:${line} imports ${module}`);
    expect(offenders, 'rules see a resolved Style, never the config that produced it').toEqual([]);
  });
});
