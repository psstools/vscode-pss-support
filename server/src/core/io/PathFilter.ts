/**
 * The `include` / `exclude` rules of `.pssconfig.json`, applied to paths
 * relative to a workspace root.
 *
 * Patterns follow .gitignore's shape, which is what users will expect:
 * - '/'-separated, relative to the root; a trailing '/' is ignored.
 * - A pattern with no '/' matches a single path segment at any depth
 *   ('build' matches 'build', 'a/build', 'a/build/x.pss').
 * - A pattern with a '/' is anchored at the root ('src/gen' matches 'src/gen/x.pss',
 *   not 'lib/src/gen/x.pss'); so is a name with a leading '/' ('/gen').
 * - '*' matches within one segment, '?' one character, '**' any number of segments.
 * - A pattern that matches a directory matches everything under it.
 */
export class PathFilter {
  private patterns: RegExp[];

  constructor(patterns: string[]) {
    this.patterns = patterns
      .map(p => p.trim().replace(/\\/g, '/').replace(/\/+$/, ''))
      .filter(p => p.replace(/^\/+/, '').length > 0)
      .map(compile);
  }

  get isEmpty(): boolean {
    return this.patterns.length === 0;
  }

  /** True if `relPath`, or any directory above it, matches a pattern. */
  matches(relPath: string): boolean {
    const segments = relPath.split('/').filter(s => s.length > 0);
    for (let n = 1; n <= segments.length; n++) {
      const prefix = segments.slice(0, n).join('/');
      if (this.patterns.some(re => re.test(prefix))) return true;
    }
    return false;
  }
}

function compile(pattern: string): RegExp {
  // A bare name matches that segment at any depth.
  const anchored = pattern.startsWith('/') ? pattern.replace(/^\/+/, '')
    : pattern.includes('/') ? pattern : '**/' + pattern;
  let re = '';
  const segments = anchored.split('/');
  segments.forEach((segment, i) => {
    const last = i === segments.length - 1;
    if (segment === '**') {
      // Zero or more whole segments, each followed by '/' unless it is the end.
      re += last ? '.*' : '(?:[^/]+/)*';
      return;
    }
    for (const ch of segment) {
      if (ch === '*') re += '[^/]*';
      else if (ch === '?') re += '[^/]';
      else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
    if (!last) re += '/';
  });
  return new RegExp('^' + re + '$');
}
