/**
 * Workspace and document-lifecycle regression suite (plan 2c).
 *
 * Every case here is a way the set of files in the link can drift from the set
 * of files in the project: a file indexed twice under two URIs or two paths, a
 * file dropped while it is still on disk, a broken file taking its symbols with
 * it. Each drift shows up to the user as an error that is not in their code.
 *
 * Cases marked `it.fails` are known server bugs, fixed in Step 3 of
 * docs/development/pss31-plan.md; the comment on each names the item.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { DocumentSession } from '../../../src/core/index/DocumentSession.js';
import { WorkspaceIndex } from '../../../src/core/index/WorkspaceIndex.js';
import { WorkspaceLoader } from '../../../src/core/index/WorkspaceLoader.js';
import { FileSystemDiscovery } from '../../../src/core/io/FileSystemDiscovery.js';
import { MemFileSystem } from '../../../src/core/io/MemFileSystem.js';
import { nodeFileSystem } from '../../../src/core/io/NodeFileSystem.js';
import { pathToUri } from '../../../src/core/io/UriUtils.js';
import { makeIndex } from '../../helpers/Indexes.js';
import { FakeTimer } from '../../helpers/FakeTimer.js';

const PKG = 'package p { struct data_s { rand bit[32] addr; } }\n';
const TOP = 'import p::*;\ncomponent pss_top { data_s cfg; }\n';

function setup() {
  const index = makeIndex();
  const timer = new FakeTimer();
  /** Files on disk in the workspace (file:///ws/), by URI. */
  const disk = new Map<string, string>();
  const session = new DocumentSession(index, {
    debounceMs: 0, timer, readDiskText: (uri) => disk.get(uri),
  });
  return { index, timer, session, disk };
}

/** Every error in the index, as `uri: message`, sorted. */
function errorsOf(index: WorkspaceIndex): string[] {
  const out: string[] = [];
  for (const uri of index.getFileUris()) {
    for (const d of index.getDiagnostics(uri)) {
      if (d.severity === 1 /* Error */) out.push(`${uri}: ${d.message}`);
    }
  }
  return out.sort();
}

/**
 * The URI VS Code sends for `path`: every character outside [A-Za-z0-9-._~]
 * percent-encoded (so `(`, `!` and `'` are too, unlike `encodeURIComponent`),
 * and a Windows drive letter lower-cased with its colon encoded.
 */
function vscodeUri(path: string): string {
  let p = path;
  if (/^[A-Za-z]:/.test(p)) p = '/' + p[0].toLowerCase() + p.slice(1);
  const enc = (s: string) => encodeURIComponent(s)
    .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return 'file://' + p.split('/').map(enc).join('/');
}

describe('open, edit, close', () => {
  it('closing an on-disk file keeps its symbols for the files that use them', () => {
    const { index, session, disk } = setup();
    const pkg = 'file:///ws/pkg.pss';
    disk.set(pkg, PKG);
    index.addFile(pkg, PKG);                 // loaded from disk at startup
    index.addFile('file:///ws/top.pss', TOP);

    session.didChangeContent(pkg, PKG);
    session.flushAll();
    session.didClose(pkg);

    expect(index.getAST(pkg)).toBeDefined();
    expect(errorsOf(index)).toEqual([]);
  });

  it('deleting an open file on disk leaves the buffer authoritative', () => {
    const { index, session } = setup();
    const pkg = 'file:///ws/pkg.pss';
    index.addFile('file:///ws/top.pss', TOP);
    session.didChangeContent(pkg, PKG);
    session.flushAll();

    session.didDeleteOnDisk(pkg);

    expect(index.getText(pkg)).toBe(PKG);
    expect(errorsOf(index)).toEqual([]);
  });
});

describe('one file, two URIs', () => {
  // The startup scan names a file with pathToUri; the editor names it with
  // its own encoding. Both must land on one index entry, or every symbol in
  // the file is declared twice.
  const cases: Array<[string, string, boolean]> = [
    ['a space', '/ws/my proj/pkg.pss', true],
    ['a percent sign', '/ws/100%/pkg.pss', true],
    ['parentheses', '/ws/proj (copy)/pkg.pss', true],
    ["!'*", "/ws/a!b'c*/pkg.pss", true],
    ['a Windows drive letter', 'C:/ws/pkg.pss', true],
  ];

  for (const [what, path, passes] of cases) {
    (passes ? it : it.fails)(`with ${what} is indexed once`, () => {
      const { index, session } = setup();
      index.addFile(pathToUri(path), PKG);
      session.didChangeContent(vscodeUri(path), PKG);
      session.flushAll();

      expect(index.getFileUris()).toHaveLength(1);
      expect(errorsOf(index)).toEqual([]);
    });
  }
});

describe('discovery on disk', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'pss-lifecycle-'));
    mkdirSync(join(dir, 'parent', 'child'), { recursive: true });
    writeFileSync(join(dir, 'parent', 'top.pss'), TOP);
    writeFileSync(join(dir, 'parent', 'child', 'pkg.pss'), PKG);
    mkdirSync(join(dir, 'other'));
    writeFileSync(join(dir, 'other', 'other.pss'), 'component other_c { }\n');
    // A link to a directory inside the root, and a link back to the root.
    mkdirSync(join(dir, 'linked', 'real'), { recursive: true });
    writeFileSync(join(dir, 'linked', 'real', 'pkg.pss'), PKG);
    symlinkSync(join(dir, 'linked', 'real'), join(dir, 'linked', 'alias'), 'dir');
    mkdirSync(join(dir, 'looped'));
    writeFileSync(join(dir, 'looped', 'pkg.pss'), PKG);
    symlinkSync(join(dir, 'looped'), join(dir, 'looped', 'loop'), 'dir');
    // A link to a directory outside the root, reached twice.
    mkdirSync(join(dir, 'shared'));
    writeFileSync(join(dir, 'shared', 'lib.pss'), PKG);
    mkdirSync(join(dir, 'uses-shared'));
    symlinkSync(join(dir, 'shared'), join(dir, 'uses-shared', 'lib1'), 'dir');
    symlinkSync(join(dir, 'shared'), join(dir, 'uses-shared', 'lib2'), 'dir');
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const discover = (sub: string) =>
    new FileSystemDiscovery(nodeFileSystem).discoverFiles(pathToUri(join(dir, sub)), '.pss');

  it('a symlinked directory inside the root is indexed once', async () => {
    expect(await discover('linked')).toHaveLength(1);
  });

  it('a symlink loop does not index the same file again at every level', async () => {
    expect(await discover('looped')).toHaveLength(1);
  });

  it('a symlinked directory outside the root is followed, once', async () => {
    expect(await discover('uses-shared')).toEqual([pathToUri(join(dir, 'uses-shared', 'lib1', 'lib.pss'))]);
  });

  it('overlapping roots (a parent and its child) index each file once', async () => {
    const index = makeIndex();
    await new WorkspaceLoader().loadInto(index,
      [pathToUri(join(dir, 'parent')), pathToUri(join(dir, 'parent', 'child'))]);
    expect(index.getFileUris()).toHaveLength(2);
    expect(errorsOf(index)).toEqual([]);
  });

  it('a multi-root workspace indexes every root', async () => {
    const index = makeIndex();
    await new WorkspaceLoader().loadInto(index,
      [pathToUri(join(dir, 'parent')), pathToUri(join(dir, 'other'))]);
    expect(index.getFileUris()).toHaveLength(3);
    expect(errorsOf(index)).toEqual([]);
  });
});

describe('a file opened from outside the workspace', () => {
  // Policy: it joins the link while open, so its references resolve against
  // the workspace, and leaves the link when closed, since nothing watches it.
  it('resolves against the workspace while open and leaves on close', () => {
    const { index, session } = setup();
    index.addFile('file:///ws/pkg.pss', PKG);
    const outside = 'file:///elsewhere/top.pss';

    session.didChangeContent(outside, TOP);
    session.flushAll();
    expect(errorsOf(index)).toEqual([]);

    session.didClose(outside);
    expect(index.getFileUris()).toEqual(['file:///ws/pkg.pss']);
  });
});

describe('a file with a syntax error', () => {
  it('does not cascade unknown-type errors into the files that use it', () => {
    // The broken file's last good text stays in the link.
    const { index, session } = setup();
    const pkg = 'file:///ws/pkg.pss';
    const top = 'file:///ws/top.pss';
    index.addFile(pkg, PKG);
    index.addFile(top, TOP);
    expect(errorsOf(index)).toEqual([]);

    // Mid-edit: the struct is still there, the package is not closed.
    session.didChangeContent(pkg, 'package p { struct data_s { rand bit[32] addr; }\n  struct ');
    session.flushAll();

    expect(index.getDiagnostics(pkg).some(d => d.severity === 1)).toBe(true);
    expect(index.getDiagnostics(top)).toEqual([]);
  });

  it('stands in its last good text only until the error is fixed', () => {
    const { index, session } = setup();
    const pkg = 'file:///ws/pkg.pss';
    const top = 'file:///ws/top.pss';
    index.addFile(pkg, PKG);
    index.addFile(top, TOP);

    session.didChangeContent(pkg, 'package p { struct ');
    session.flushAll();
    expect(index.getFileUris().sort()).toEqual([pkg, top]);
    expect(index.getFileIdForUri(pkg)).toBeDefined();
    expect(index.getUriForFileId(index.getFileIdForUri(pkg)!)).toBe(pkg);

    // Fixed, but data_s is gone: top must now see the new text, not the old.
    session.didChangeContent(pkg, 'package p { struct other_s { } }\n');
    session.flushAll();
    expect(index.getDiagnostics(pkg)).toEqual([]);
    expect(index.getDiagnostics(top).some(d => d.message.includes('data_s'))).toBe(true);
  });

  it('a file that has never parsed still drops out of the link', () => {
    const index = makeIndex();
    index.addFile('file:///ws/pkg.pss', 'package p { struct data_s { ');
    index.addFile('file:///ws/top.pss', TOP);
    expect(index.getDiagnostics('file:///ws/top.pss').length).toBeGreaterThan(0);
  });
});

describe('re-link idempotence', () => {
  it('N edits ending at the starting text give the cold-load diagnostics', () => {
    const files: Record<string, string> = {
      'file:///ws/pkg.pss': PKG,
      'file:///ws/top.pss': 'import p::*;\ncomponent pss_top { data_s cfg; nowhere_s bad; }\n',
    };
    const cold = makeIndex();
    for (const [uri, text] of Object.entries(files)) cold.addFile(uri, text);
    const expected = errorsOf(cold);
    expect(expected).toHaveLength(1);

    const { index, session } = setup();
    for (const [uri, text] of Object.entries(files)) index.addFile(uri, text);
    for (let i = 0; i < 5; i++) {
      session.didChangeContent('file:///ws/pkg.pss', 'package p { }');
      session.flushAll();
      session.didChangeContent('file:///ws/pkg.pss', 'package p { struct data_s { ');
      session.flushAll();
      session.didChangeContent('file:///ws/pkg.pss', PKG);
      session.flushAll();
    }

    expect(errorsOf(index)).toEqual(expected);
  });
});

describe('startup cost', () => {
  it('loading N files parses each file once, not once per file loaded', async () => {
    // loadInto once called getAST per file, which re-parsed the whole
    // workspace after every addFile -- N(N-1)/2 file parses.
    const N = 10;
    const fs = new MemFileSystem();
    for (let i = 0; i < N; i++) fs.addFile(`/ws/f${i}.pss`, `component c${i} { }\n`);
    const index = makeIndex();
    const parser = (index as unknown as { parser: { parseSources: (...a: unknown[]) => unknown } }).parser;
    let parses = 0;
    const original = parser.parseSources.bind(parser);
    parser.parseSources = (...a: unknown[]) => { parses++; return original(...a); };

    await new WorkspaceLoader({ fs }).loadInto(index, ['file:///ws']);
    index.getDiagnostics('file:///ws/f0.pss');

    expect(parses).toBeLessThanOrEqual(N);
  });
});

describe('open order', () => {
  // Link order decides which of two clashing declarations is "the" one and
  // which is the duplicate, and how `compile if` sees constants from other
  // files. It must follow the files, not the order the editor opened them.
  const files: Record<string, string> = {
    'file:///ws/a.pss': 'component dup_c { }\npackage cfg { const int MODE = 1; }\n',
    'file:///ws/b.pss': 'component dup_c { int x; }\n',
    'file:///ws/c.pss':
      'import cfg::*;\ncomponent pss_top {\n  compile if (MODE == 1) { int on; } else { nowhere_s off; }\n}\n',
    'file:///ws/d.pss': PKG + 'component user_c { p::data_s d; missing_s m; }\n',
  };
  const uris = Object.keys(files);

  function permutations<T>(xs: T[]): T[][] {
    if (xs.length <= 1) return [xs];
    return xs.flatMap((x, i) =>
      permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map(p => [x, ...p]));
  }

  function outcome(order: string[]) {
    const index = makeIndex();
    for (const uri of order) index.addFile(uri, files[uri]);
    const dup = index.findType('dup_c');
    return {
      errors: errorsOf(index),
      dup: dup ? JSON.stringify((dup as unknown as { name?: string }).name) + ':' + dup.children.length : null,
      top: index.findType('pss_top') !== null,
      data: index.findType('p::data_s') !== null,
    };
  }

  it('every open order gives the same diagnostics and symbols', () => {
    const expected = outcome([...uris].sort());
    expect(expected.errors.length).toBeGreaterThan(0);
    for (const order of permutations(uris)) {
      expect(outcome(order), order.join(' ')).toEqual(expected);
    }
  });
});
