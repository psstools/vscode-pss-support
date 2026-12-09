import { IFileDiscovery } from './IFileDiscovery.js';
import { IFileSystem } from './IFileSystem.js';
import { nodeFileSystem } from './NodeFileSystem.js';
import { PathFilter } from './PathFilter.js';
import { pathToUri, uriToPath, joinPath } from './UriUtils.js';
import { loadPSSConfig } from '../config/PSSConfigLoader.js';

/**
 * Directories never descended into, besides dot-directories and ivpm deps-dirs:
 * dependency trees and build output, which hold copies of the project's own
 * files or of libraries it does not link against.
 */
export const DEFAULT_EXCLUDES = ['node_modules', 'build', 'out'];

/**
 * Recursive .pss discovery over an IFileSystem.
 *
 * `pattern` is a filename **suffix** (e.g. '.pss'), not a glob -- that is all
 * any caller has ever needed, and a real glob engine would be a dependency
 * bought for nothing.
 *
 * Each root's `.pssconfig.json` may narrow the walk: `exclude` patterns are
 * skipped on top of the defaults, and if `include` is set only files it
 * matches are returned (see PathFilter for the pattern syntax).
 *
 * A file or directory reached through a symlink is returned once: links that
 * point back inside the root are not followed (the target is walked directly),
 * and every directory is entered at most once by its real path, which also
 * stops symlink loops.
 */
export class FileSystemDiscovery implements IFileDiscovery {
  private fs: IFileSystem;
  private excludeDirs: Set<string>;

  constructor(fs: IFileSystem = nodeFileSystem, excludeDirs: string[] = DEFAULT_EXCLUDES) {
    this.fs = fs;
    this.excludeDirs = new Set(excludeDirs);
  }

  /** Returns file:// URIs, sorted, so indexing order is reproducible. */
  async discoverFiles(rootUri: string, pattern: string): Promise<string[]> {
    const root = joinPath(uriToPath(rootUri));
    const realRoot = this.realPath(root);
    const walk: Walk = {
      root, realRoot, suffix: pattern, ...this.filters(root),
      out: [], seenDirs: new Set(), seenFiles: new Set(),
    };
    this.walk(walk, root, realRoot);
    return walk.out.sort().map(pathToUri);
  }

  /**
   * Would discovery under `rootUri` return `uri`? Used for files that appear
   * after the scan (file watcher events), so they obey the same rules.
   * Symlinks are not considered: the editor reports the path it saw.
   */
  accepts(rootUri: string, uri: string, pattern = '.pss'): boolean {
    const root = joinPath(uriToPath(rootUri));
    const path = joinPath(uriToPath(uri));
    if (!path.endsWith(pattern) || !path.startsWith(root + '/')) return false;
    const rel = path.slice(root.length + 1);
    const { exclude, include } = this.filters(root);
    const segments = rel.split('/');
    let dir = root;
    for (const name of segments.slice(0, -1)) {
      if (this.isExcludedDir(dir, name)) return false;
      dir = joinPath(dir, name);
    }
    return !exclude.matches(rel) && (include.isEmpty || include.matches(rel));
  }

  private filters(root: string): { exclude: PathFilter; include: PathFilter } {
    const config = loadPSSConfig(root, this.fs);
    return {
      exclude: new PathFilter(config.exclude ?? []),
      include: new PathFilter(config.include ?? []),
    };
  }

  /** Default directory excludes; `parent` is the directory holding `name`. */
  private isExcludedDir(parent: string, name: string): boolean {
    if (name.startsWith('.') || this.excludeDirs.has(name)) return true;
    // ivpm fetches dependencies into packages/ beside ivpm.yaml.
    return name === 'packages' && this.fs.exists(joinPath(parent, 'ivpm.yaml'));
  }

  private walk(w: Walk, dir: string, realDir: string): void {
    if (w.seenDirs.has(realDir)) return;
    w.seenDirs.add(realDir);

    for (const name of this.fs.readDir(dir).sort()) {
      const full = joinPath(dir, name);
      const rel = full.slice(w.root.length + 1);
      const real = this.realPath(full);
      // Reached through a link to somewhere else in the root: the real path is walked anyway.
      const linkedInside = real !== joinPath(realDir, name) && isUnder(real, w.realRoot);
      if (this.fs.isDirectory(full)) {
        if (this.isExcludedDir(dir, name) || w.exclude.matches(rel) || linkedInside) continue;
        this.walk(w, full, real);
      } else if (name.endsWith(w.suffix)) {
        if (linkedInside || w.seenFiles.has(real)) continue;
        if (w.exclude.matches(rel)) continue;
        if (!w.include.isEmpty && !w.include.matches(rel)) continue;
        w.seenFiles.add(real);
        w.out.push(full);
      }
    }
  }

  private realPath(path: string): string {
    return this.fs.realPath ? joinPath(this.fs.realPath(path).replace(/\\/g, '/')) : path;
  }
}

interface Walk {
  root: string;
  realRoot: string;
  suffix: string;
  exclude: PathFilter;
  include: PathFilter;
  out: string[];
  /** Real paths of directories entered, so a symlink loop is entered once. */
  seenDirs: Set<string>;
  /** Real paths of files returned. */
  seenFiles: Set<string>;
}

function isUnder(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir.endsWith('/') ? dir : dir + '/');
}
