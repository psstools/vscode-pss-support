import { coreLibraryFiles } from './ParserHost.js';

/**
 * Recognising a workspace copy of the standard library.
 *
 * The parser always loads its own standard library, and offers no way to
 * swap in another. A copy of, say, `std_pkg.pss` checked into a workspace
 * (pss-corpus has one, as do vendored parser sources) therefore declares
 * every stdlib type a second time, and every one of them is reported as a
 * duplicate. The policy is to leave such a copy out of the link: the built-in
 * library is the one the parser checks against, so it is the one used.
 *
 * A copy is recognised conservatively, so that a user's own extension of a
 * stdlib package (`package std_pkg { struct my_s { } }` in `my_ext.pss`) is
 * never mistaken for one: the file must carry the name of a core library file,
 * and at its top level declare nothing but that file's packages and imports.
 */

/** Text with comments and string literals blanked out; line structure kept. */
function stripCommentsAndStrings(text: string): string {
  return text.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"/g,
    m => m.replace(/[^\n]/g, ' '),
  );
}

/** The top-level text of a file: everything outside braces. */
function topLevel(text: string): string {
  let depth = 0;
  let out = '';
  for (const c of stripCommentsAndStrings(text)) {
    if (c === '{') { if (depth++ === 0) out += ' { '; continue; }
    if (c === '}') { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0) out += c;
  }
  return out;
}

/** The packages a file declares at its top level, or null if it declares anything else. */
function onlyPackages(text: string): string[] | null {
  const rest = topLevel(text)
    .replace(/\bimport\b[^;{]*;/g, ' ');
  const names: string[] = [];
  const leftover = rest.replace(/\bpackage\s+([A-Za-z_]\w*)\s*\{/g, (_, name: string) => {
    names.push(name);
    return ' ';
  });
  return leftover.trim() === '' ? names : null;
}

let corePackages: Map<string, Set<string>> | undefined;

/** Core library file name -> the packages it declares. */
function corePackagesByFile(): Map<string, Set<string>> {
  if (corePackages === undefined) {
    corePackages = new Map();
    for (const f of coreLibraryFiles()) {
      corePackages.set(f.name, new Set(onlyPackages(f.text) ?? []));
    }
  }
  return corePackages;
}

/**
 * The name of the core library file `uri` is a copy of (`std_pkg.pss`), or
 * undefined if it is not one.
 */
export function coreLibraryCopyOf(uri: string, text: string): string | undefined {
  const base = decodeURIComponent(uri.slice(uri.lastIndexOf('/') + 1));
  const packages = corePackagesByFile().get(base);
  if (!packages || packages.size === 0) return undefined;
  const declared = onlyPackages(text);
  if (!declared || declared.length === 0) return undefined;
  return declared.every(p => packages.has(p)) ? base : undefined;
}
