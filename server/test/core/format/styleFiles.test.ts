/**
 * `.pssfmt` style files and the format settings (plan Step 6, item 6d6):
 * the TOML subset, discovery, precedence, and the Format command honouring
 * them through the core service (TestProject), with and without the rules.
 */
import { describe, expect, it } from 'vitest';
import { parseToml } from '../../../src/core/format/Toml.js';
import { ConfigError } from '../../../src/core/format/Config.js';
import { DEFAULT_STYLE } from '../../../src/core/format/Style.js';
import { findConfig, loadTable, pssfmtSection, resolveStyle } from '../../../src/core/format/StyleFiles.js';
import { MemFileSystem } from '../../../src/core/io/MemFileSystem.js';
import { PSSConfigAdapter } from '../../../src/core/config/PSSConfigLoader.js';
import { handleFormatting } from '../../../src/lsp/LspFormattingHandler.js';
import { TestProject } from '../../helpers/TestProject.js';
import { loadDevCstApi } from './devParser.js';

const api = await loadDevCstApi();

describe('parseToml', () => {
  it('reads the scalars a .pssfmt uses', () => {
    const t = parseToml(
      [
        '# style',
        'indent_width = 2   # comment',
        'use_tabs = false',
        "brace_style = 'attach'",
        'line_ending = "lf"',
        'print_width = 1_00',
        'n = -0x1F',
        '"quoted key" = "a\\tb\\u00e9"',
        'list = [1, "two", true]',
        'inline = { a = 1, b.c = "d" }',
        '[tool.pssfmt]',
        'x.y = 3',
      ].join('\n'),
      'p',
    );
    expect(t).toEqual({
      indent_width: 2,
      use_tabs: false,
      brace_style: 'attach',
      line_ending: 'lf',
      print_width: 100,
      n: -31,
      'quoted key': 'a\tbé',
      list: [1, 'two', true],
      inline: { a: 1, b: { c: 'd' } },
      tool: { pssfmt: { x: { y: 3 } } },
    });
  });

  it('an empty file is an empty table', () => {
    expect(parseToml('\n# nothing\n', 'p')).toEqual({});
  });

  for (const [what, text] of [
    ['a float', 'indent_width = 4.0'],
    ['a duplicate key', 'a = 1\na = 2'],
    ['a multi-line string', 'a = """x'],
    ['an array of tables', '[[a]]'],
    ['an unterminated string', 'a = "x'],
    ['trailing junk', 'a = 1 2'],
    ['a missing value', 'a ='],
  ]) {
    it(`refuses ${what} with the line number`, () => {
      expect(() => parseToml(text, '/w/.pssfmt')).toThrow(ConfigError);
      expect(() => parseToml(text, '/w/.pssfmt')).toThrow(/^\/w\/\.pssfmt: line \d+: /);
    });
  }
});

describe('pyproject.toml', () => {
  const pyproject = [
    '[project]',
    'name = "x"',
    'dependencies = [',
    '  "a>=1.0",',
    ']',
    '',
    '[tool.pssfmt]',
    'indent_width = 3',
    '',
    '[tool.other]',
    'when = 1979-05-27',
  ].join('\n');

  it('only the [tool.pssfmt] section is read', () => {
    expect(pssfmtSection(pyproject)).toBe('[tool.pssfmt]\nindent_width = 3\n');
    const fs = new MemFileSystem({ '/w/pyproject.toml': pyproject });
    expect(loadTable(fs, '/w/pyproject.toml')).toEqual({ indent_width: 3 });
  });

  it('a pyproject.toml without the section is passed over', () => {
    const fs = new MemFileSystem({ '/w/pyproject.toml': '[project]\nname = "x"\n', '/.pssfmt': '' });
    expect(loadTable(fs, '/w/pyproject.toml')).toBeNull();
    expect(findConfig(fs, '/w')?.path).toBe('/.pssfmt');
  });
});

describe('discovery', () => {
  it('the nearest file wins and the chain is not merged', () => {
    const fs = new MemFileSystem({
      '/w/.pssfmt': 'indent_width = 2\nuse_tabs = true',
      '/w/sub/.pssfmt': 'print_width = 60',
      '/w/sub/a.pss': '',
    });
    const r = resolveStyle(fs, '/w/sub/a.pss', DEFAULT_STYLE);
    expect(r.origin).toBe('/w/sub/.pssfmt');
    expect(r.style.printWidth).toBe(60);
    expect(r.style.indentWidth).toBe(DEFAULT_STYLE.indentWidth);
    expect(r.style.useTabs).toBe(false);
  });

  it('.pssfmt is read before pyproject.toml in one directory', () => {
    const fs = new MemFileSystem({
      '/w/.pssfmt': 'indent_width = 2',
      '/w/pyproject.toml': '[tool.pssfmt]\nindent_width = 3',
    });
    expect(findConfig(fs, '/w')?.path).toBe('/w/.pssfmt');
  });

  it('stops at a VCS root, inclusively', () => {
    const fs = new MemFileSystem({
      '/.pssfmt': 'indent_width = 2',
      '/w/.git/HEAD': 'ref',
      '/w/a/a.pss': '',
    });
    expect(findConfig(fs, '/w/a')).toBeUndefined();
    fs.addFile('/w/.pssfmt', 'indent_width = 3');
    expect(findConfig(fs, '/w/a')?.path).toBe('/w/.pssfmt');
  });

  it('stops at a workspace root', () => {
    const fs = new MemFileSystem({ '/home/.pssfmt': 'indent_width = 2', '/home/ws/a.pss': '' });
    expect(findConfig(fs, '/home/ws')?.path).toBe('/home/.pssfmt');
    expect(findConfig(fs, '/home/ws', ['/home/ws'])).toBeUndefined();
  });

  it('no file means the fallback (the editor settings)', () => {
    const fallback = DEFAULT_STYLE.evolve({ indentWidth: 7 });
    const r = resolveStyle(new MemFileSystem({}), '/w/a.pss', fallback);
    expect(r).toEqual({ style: fallback });
  });

  it('a file applies over pssfmt defaults, not over the settings', () => {
    const fs = new MemFileSystem({ '/w/.pssfmt': 'print_width = 60' });
    const r = resolveStyle(fs, '/w/a.pss', DEFAULT_STYLE.evolve({ indentWidth: 7 }));
    expect(r.style.indentWidth).toBe(DEFAULT_STYLE.indentWidth);
  });
});

const SOURCE = 'component c {\nint a;\nfunction void f() {\nif (a > 0) {\na = 1;\n}\n}\n}\n';

describe('Format command: settings and .pssfmt (whitespace path)', () => {
  it('pss.format.indentSize sets the indent', () => {
    const p = TestProject.fromFiles({ 'a.pss': SOURCE }, { config: new PSSConfigAdapter({ format: { indentSize: 2 } }) });
    expect(p.formatted('a.pss', undefined)).toBe(
      'component c {\n  int a;\n  function void f() {\n    if (a > 0) {\n      a = 1;\n    }\n  }\n}\n',
    );
  });

  it('a .pssfmt beats pss.format.*', () => {
    const p = TestProject.fromFiles(
      { 'a.pss': SOURCE.trimEnd() },
      {
        config: new PSSConfigAdapter({ format: { indentSize: 8, insertFinalNewline: true } }),
        extraFiles: { '/ws/.pssfmt': 'indent_width = 3\ninsert_final_newline = false\n' },
      },
    );
    expect(p.formatted('a.pss', undefined)).toBe(
      'component c {\n   int a;\n   function void f() {\n      if (a > 0) {\n         a = 1;\n      }\n   }\n}',
    );
  });

  it('use_tabs indents with tabs', () => {
    const p = TestProject.fromFiles({ 'a.pss': SOURCE }, { extraFiles: { '/ws/.pssfmt': 'use_tabs = true' } });
    expect(p.formatted('a.pss', undefined)).toBe(
      'component c {\n\tint a;\n\tfunction void f() {\n\t\tif (a > 0) {\n\t\t\ta = 1;\n\t\t}\n\t}\n}\n',
    );
  });

  it('a broken .pssfmt formats nothing and says why', () => {
    const p = TestProject.fromFiles({ 'a.pss': SOURCE }, { extraFiles: { '/ws/.pssfmt': 'indent_widht = 2' } });
    expect(() => p.format('a.pss')).toThrow(/\/ws\/\.pssfmt: unknown option `indent_widht`.*indent_width/);

    const messages: string[] = [];
    const edits = handleFormatting(
      { textDocument: { uri: p.uri('a.pss') }, options: { tabSize: 4, insertSpaces: true } },
      p.index,
      undefined,
      { fs: p.fs, roots: ['/ws'] },
      (m) => messages.push(m),
    );
    expect(edits).toEqual([]);
    expect(messages).toEqual([expect.stringMatching(/^PSS format: \/ws\/\.pssfmt: unknown option/)]);
  });
});

(api ? describe : describe.skip)('Format command: one indent for the whitespace pass and the rules', () => {
  it('pss.format.indentSize 2 indents rule-built and copied bodies alike', () => {
    const p = TestProject.fromFiles({ 'a.pss': SOURCE }, { config: new PSSConfigAdapter({ format: { indentSize: 2 } }) });
    const out = p.formatted('a.pss', api);
    expect(out).toBe('component c {\n  int a;\n  function void f() {\n    if (a > 0) {\n      a = 1;\n    }\n  }\n}\n');
    const again = TestProject.fromFiles({ 'a.pss': out }, { config: new PSSConfigAdapter({ format: { indentSize: 2 } }) });
    expect(again.formatted('a.pss', api)).toBe(out);
  });

  it('a .pssfmt sets the rules\' style', () => {
    const p = TestProject.fromFiles({ 'a.pss': SOURCE }, { extraFiles: { '/ws/.pssfmt': 'indent_width = 3' } });
    expect(p.formatted('a.pss', api)).toMatch(/^ {3}int a;$/m);
    expect(p.formatted('a.pss', api)).toMatch(/^ {9}a = 1;$/m);
  });
});
