import { describe, it, expect } from 'vitest';
import { MemFileSystem } from '../../../src/core/io/MemFileSystem.js';
import { FileSystemDiscovery } from '../../../src/core/io/FileSystemDiscovery.js';
import { WorkspaceLoader } from '../../../src/core/index/WorkspaceLoader.js';
import { makeIndex, trackIndex } from '../../helpers/Indexes.js';
import { pathToUri } from '../../../src/core/io/UriUtils.js';

function projectFs(): MemFileSystem {
  return new MemFileSystem({
    '/ws/top.pss': 'component top { }',
    '/ws/pkg/a.pss': 'package a { struct s { } }',
    '/ws/pkg/nested/b.pss': 'package b { }',
    '/ws/notes.md': '# not pss',
    '/ws/node_modules/dep/x.pss': 'component should_not_be_indexed { }',
    '/ws/.hidden/y.pss': 'component also_skipped { }',
  });
}

describe('FileSystemDiscovery', () => {
  it('finds .pss files recursively and returns sorted URIs', async () => {
    const uris = await new FileSystemDiscovery(projectFs()).discoverFiles('file:///ws', '.pss');
    expect(uris).toEqual([
      pathToUri('/ws/pkg/a.pss'),
      pathToUri('/ws/pkg/nested/b.pss'),
      pathToUri('/ws/top.pss'),
    ]);
  });

  it('skips node_modules and dot-directories', async () => {
    const uris = await new FileSystemDiscovery(projectFs()).discoverFiles('file:///ws', '.pss');
    expect(uris.some(u => u.includes('node_modules'))).toBe(false);
    expect(uris.some(u => u.includes('.hidden'))).toBe(false);
  });

  it('ignores files that do not match the suffix', async () => {
    const uris = await new FileSystemDiscovery(projectFs()).discoverFiles('file:///ws', '.pss');
    expect(uris.some(u => u.endsWith('.md'))).toBe(false);
  });

  it('returns empty for a root that does not exist', async () => {
    const uris = await new FileSystemDiscovery(projectFs()).discoverFiles('file:///nope', '.pss');
    expect(uris).toEqual([]);
  });
});

describe('FileSystemDiscovery excludes and includes', () => {
  const discover = (files: Record<string, string>) =>
    new FileSystemDiscovery(new MemFileSystem(files)).discoverFiles('file:///ws', '.pss');
  const rel = (uris: string[]) => uris.map(u => u.slice('file:///ws/'.length));

  it('skips build and out directories at any depth', async () => {
    expect(rel(await discover({
      '/ws/a.pss': '',
      '/ws/build/gen.pss': '',
      '/ws/sub/out/gen.pss': '',
      '/ws/builder/b.pss': '',
    }))).toEqual(['a.pss', 'builder/b.pss']);
  });

  it('skips an ivpm packages/ deps-dir but not an ordinary packages/ directory', async () => {
    expect(rel(await discover({
      '/ws/ivpm.yaml': 'package: { name: x }',
      '/ws/packages/dep/std.pss': '',
      '/ws/src/packages/mine.pss': '',
    }))).toEqual(['src/packages/mine.pss']);
  });

  it('honours exclude patterns from .pssconfig.json', async () => {
    expect(rel(await discover({
      '/ws/.pssconfig.json': JSON.stringify({ exclude: ['gen', 'tests/*_old.pss', '/vendor/'] }),
      '/ws/a.pss': '',
      '/ws/x/gen/g.pss': '',
      '/ws/tests/t.pss': '',
      '/ws/tests/t_old.pss': '',
      '/ws/vendor/v.pss': '',
      '/ws/x/vendor/v.pss': '',
    }))).toEqual(['a.pss', 'tests/t.pss', 'x/vendor/v.pss']);
  });

  it('keeps only included files when include is set', async () => {
    expect(rel(await discover({
      '/ws/.pssconfig.json': JSON.stringify({ include: ['src', 'lib/**/*_pkg.pss'] }),
      '/ws/top.pss': '',
      '/ws/src/a.pss': '',
      '/ws/src/deep/b.pss': '',
      '/ws/lib/x/y_pkg.pss': '',
      '/ws/lib/x/y.pss': '',
    }))).toEqual(['lib/x/y_pkg.pss', 'src/a.pss', 'src/deep/b.pss']);
  });

  it('accepts() applies the same rules to a single file', () => {
    const d = new FileSystemDiscovery(new MemFileSystem({
      '/ws/.pssconfig.json': JSON.stringify({ exclude: ['gen'] }),
      '/ws/ivpm.yaml': '',
    }));
    expect(d.accepts('file:///ws', 'file:///ws/a/b.pss')).toBe(true);
    expect(d.accepts('file:///ws', 'file:///ws/a/gen/b.pss')).toBe(false);
    expect(d.accepts('file:///ws', 'file:///ws/build/b.pss')).toBe(false);
    expect(d.accepts('file:///ws', 'file:///ws/packages/dep/b.pss')).toBe(false);
    expect(d.accepts('file:///ws', 'file:///ws/.git/b.pss')).toBe(false);
    expect(d.accepts('file:///ws', 'file:///elsewhere/b.pss')).toBe(false);
    expect(d.accepts('file:///ws', 'file:///ws/a/b.txt')).toBe(false);
  });
});

describe('WorkspaceLoader', () => {
  it('populates an index from a filesystem root', async () => {
    const fs = projectFs();
    const index = trackIndex(await WorkspaceLoader.load(['file:///ws'], { fs }));

    expect(index.getFileUris().sort()).toEqual([
      pathToUri('/ws/pkg/a.pss'),
      pathToUri('/ws/pkg/nested/b.pss'),
      pathToUri('/ws/top.pss'),
    ]);
    expect(index.getAST(pathToUri('/ws/top.pss'))).toBeDefined();
  });

  it('keeps the source text alongside the AST', async () => {
    const fs = projectFs();
    const index = trackIndex(await WorkspaceLoader.load(['file:///ws'], { fs }));
    expect(index.getText(pathToUri('/ws/top.pss'))).toBe('component top { }');
  });

  it('does not clobber a file already in the index', async () => {
    const fs = projectFs();
    const index = makeIndex();
    const uri = pathToUri('/ws/top.pss');

    // Simulate an open, edited buffer that differs from disk.
    index.addFile(uri, 'component edited_in_buffer { }');

    const added = await new WorkspaceLoader({ fs }).loadInto(index, ['file:///ws']);

    expect(added).not.toContain(uri);
    expect(index.getText(uri)).toBe('component edited_in_buffer { }');
  });

  it('resolves symbols across files discovered from disk', async () => {
    const fs = new MemFileSystem({
      '/ws/pkg.pss': 'package p { struct s { } }',
      '/ws/top.pss': 'component top { p::s x; }',
    });
    const index = trackIndex(await WorkspaceLoader.load(['file:///ws'], { fs }));

    const diags = index.getDiagnostics(pathToUri('/ws/top.pss'));
    expect(diags.filter(d => d.code === 'PSS002')).toHaveLength(0);
  });

  it('loads multiple roots into one index', async () => {
    const fs = new MemFileSystem({
      '/a/one.pss': 'component one { }',
      '/b/two.pss': 'component two { }',
    });
    const index = trackIndex(await WorkspaceLoader.load(['file:///a', 'file:///b'], { fs }));
    expect(index.getFileUris()).toHaveLength(2);
  });
});
