// Ported from tests/test_config.py: the tests that exercise `style_from_table` on a table. Each
// TOML snippet is restated as the plain object it parses to. Not ported: `TestDiscovery`, the
// malformed-TOML and `[tool.pssfmt]` tests -- file discovery and TOML reading are a later item.
// test_style.py has no `style_from_table` tests.
import { describe, it, expect } from 'vitest';

import { ConfigError, OPTIONS, closeMatch, styleFromTable } from '../../../src/core/format/Config.js';
import type { CstApi } from '../../../src/core/format/Cst.js';
import { AlignMode, GroupBoundary } from '../../../src/core/format/layout/align.js';
import { formatSource } from '../../../src/core/format/rules/index.js';
import { BraceMode, DEFAULT_STYLE, LineEnding, SemicolonMode, Style } from '../../../src/core/format/Style.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from './devParser.js';

const api = (await loadDevCstApi()) as CstApi;

type Table = Record<string, unknown>;

/** A `.pssfmt` body straight to a Style, bypassing discovery. */
const parse = (table: Table, path = '<test>'): Style => styleFromTable(table, path);

/** The ConfigError message `table` raises; fails if it raises nothing. */
function refusal(table: Table): string {
  try {
    parse(table);
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return String((e as ConfigError).message);
  }
  throw new Error(`expected ${JSON.stringify(table)} to be refused`);
}

// ---------------------------------------------------------------------------
// Every option does something
// ---------------------------------------------------------------------------

const LONG = 'component a {\n    int x = aaaaaaaa + bbbbbbbb + cccccccc + dddddddd;\n}\n';
const BLANKS = 'component a {\n    int x;\n\n\n\n    int y;\n}\n';
const SEMICOLON = 'package p {\n    struct s {};\n}\n';
const TABLE = 'component a {\n    int    x;\n    bit[8] yy;\n\n    bit[128] zzz;\n    int      w;\n}\n';
// With the blank line as a boundary `int   x;` is alone in its group and reproduced; without it,
// it joins a group whose other members reach a different column and is flushed.
const BOUNDARY = 'component a {\n    int   x;\n\n    bit[8]  yy;\n    int     zz;\n}\n';
// Ragged on purpose: on an aligned run `infer` reproduces the author's columns and the option (a
// floor, not a target) is correctly invisible.
const COMMENTS = 'component a {\n    int x; // one\n    int yy;   // two\n}\n';
// A list that does not fit: one that fits is byte-identical under every S-16 option.
const WRAPPED =
  'component a {\n    function void g() {\n' +
  '        message(NONE, "a call long enough to need breaking across lines", n, n, n);\n    }\n}\n';

/** `[key, table, source, options both sides share]`. */
const PROBES: [string, Table, string, Table][] = [
  ['print_width', { print_width: 24 }, LONG, {}],
  ['indent_width', { indent_width: 2 }, LONG, {}],
  // Unobservable until something is continued, so both sides need the narrow width.
  ['continuation_indent', { continuation_indent: 9 }, LONG, { print_width: 24 }],
  ['use_tabs', { use_tabs: true }, LONG, {}],
  ['max_blank_lines', { max_blank_lines: 0 }, BLANKS, {}],
  ['insert_final_newline', { insert_final_newline: false }, LONG, {}],
  ['line_ending', { line_ending: 'crlf' }, LONG, {}],
  ['optional_semicolon', { optional_semicolon: 'preserve' }, SEMICOLON, {}],
  ['spaces_before_trailing_comment', { spaces_before_trailing_comment: 4 }, COMMENTS, {}],
  ['pack_arguments', { pack_arguments: 'bin_pack' }, WRAPPED, {}],
  ['align_after_open_bracket', { align_after_open_bracket: true }, WRAPPED, {}],
  ['alignment', { alignment: 'flush-left' }, TABLE, {}],
  ['alignment_group_boundary', { alignment_group_boundary: 'none' }, BOUNDARY, {}],
];

/**
 * Probes whose source is a statement in a function body: laid out by the 6d4 rules, verbatim
 * until then, so the option is wired (see wrapping.test.ts) but not yet observable here.
 */
const PENDING_PROBES: Record<string, string> = {
  pack_arguments: 'needs 6d4 rules',
  align_after_open_bracket: 'needs 6d4 rules',
};

describe('config: every option does something', () => {
  for (const [key, reason] of Object.entries(PENDING_PROBES)) {
    it.skip(`setting ${key} changes the output (${reason})`, () => {});
  }
  const live = PROBES.filter((p) => !(p[0] in PENDING_PROBES));
  const probe = api ? it.each(live) : it.skip.each(live);
  const skipped = api ? '' : ` (skipped: ${DEV_PARSER_SKIP_REASON})`;
  probe(`setting %s changes the output${skipped}`, (key, table, src, shared) => {
    const base = formatSource(api, src, { style: parse(shared) });
    const changed = formatSource(api, src, { style: parse({ ...shared, ...table }) });
    expect(changed, `\`${key}\` is accepted by the schema and changes nothing`).not.toBe(base);
  });

  // The probe list is hand-written, the shape that goes stale; pinning it to the schema keeps it honest.
  it('every settable option is probed', () => {
    const probed = new Set(PROBES.map((p) => p[0]));
    const unprobed = OPTIONS.filter((o) => o.field !== null && !probed.has(o.name)).map((o) => o.name);
    expect(unprobed).toEqual(['brace_style']);
  });

  // Settable only to its default: `attach` is what the formatter does, `break` is refused.
  it('brace_style is the documented exception', () => {
    expect(parse({ brace_style: 'attach' }).braceStyle).toBe(BraceMode.ATTACH);
    const message = refusal({ brace_style: 'break' });
    expect(message).toContain('not implemented');
    expect(message).not.toContain('did you mean');
  });
});

// ---------------------------------------------------------------------------
// Refusal
// ---------------------------------------------------------------------------

describe('config: recognised, and refused', () => {
  it.each<[Table, string]>([
    [{ extends: '../base.pssfmt' }, 'extends'],
    [{ overrides: {} }, 'overrides'],
    [{ style: 'google' }, 'style'],
    [{ version: 2 }, 'version'],
  ])('%j', (table, expected) => {
    const message = refusal(table);
    expect(message).toContain(expected);
    // A key section 6.7 names must never be reported as a typo.
    expect(message).not.toContain('unknown option');
  });

  it('the supported version is accepted', () => {
    expect(parse({ version: 1, indent_width: 2 }).indentWidth).toBe(2);
  });

  it('a later version says why rather than just refusing', () => {
    expect(refusal({ version: 9 })).toContain('what the other keys mean');
  });
});

// ---------------------------------------------------------------------------
// Bad input
// ---------------------------------------------------------------------------

describe('config: bad input', () => {
  // Without an explicit check `print_width = true` would resolve to a width of 1.
  it('a bool is not an integer', () => {
    expect(refusal({ print_width: true })).toContain('expected an integer');
  });

  it('a string is not an integer', () => {
    expect(refusal({ print_width: '80' })).toContain('expected an integer');
  });

  it('an integer is not a boolean', () => {
    expect(refusal({ use_tabs: 1 })).toContain('expected true or false');
  });

  it('bounds are enforced', () => {
    expect(refusal({ print_width: 0 })).toContain('1 or greater');
  });

  it('a negative indent is refused', () => {
    expect(() => parse({ indent_width: -1 })).toThrow(ConfigError);
  });

  it('an unknown key suggests the nearest one', () => {
    const message = refusal({ indent_widht: 2 });
    expect(message).toContain('unknown option `indent_widht`');
    expect(message).toContain('did you mean `indent_width`?');
  });

  // A wrong suggestion is worse than none.
  it('an unrecognisable key gets no guess', () => {
    expect(refusal({ banana: 2 })).not.toContain('did you mean');
  });

  it('a bad enum value suggests the nearest value', () => {
    expect(refusal({ line_ending: 'clrf' })).toContain('did you mean `crlf`?');
  });

  it('a bad enum value lists the alternatives', () => {
    const message = refusal({ alignment: 'sideways' });
    for (const value of Object.values(AlignMode)) {
      expect(message).toContain(value);
    }
  });

  it('the error names the key', () => {
    expect(refusal({ max_blank_lines: 'lots' })).toContain('max_blank_lines');
  });

  it('the error names the file', () => {
    expect(() => parse({ use_tabs: 1 }, '/x/.pssfmt')).toThrow(/^\/x\/\.pssfmt: use_tabs: /);
  });

  it('suggestions match difflib', () => {
    expect(closeMatch('presrve', ['omit', 'preserve', 'require'])).toBe('preserve');
    expect(closeMatch('banana', ['omit', 'preserve', 'require'])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The schema matches Style
// ---------------------------------------------------------------------------

describe('config: the schema matches Style', () => {
  it('every settable option names a real Style field', () => {
    for (const option of OPTIONS) {
      if (option.field !== null) {
        expect(option.field in DEFAULT_STYLE, option.name).toBe(true);
      }
    }
  });

  it('every option has a summary', () => {
    for (const option of OPTIONS) {
      expect(option.summary.trim(), option.name).not.toBe('');
    }
  });

  it('the schema covers the section 6.7 key set', () => {
    expect(new Set(OPTIONS.map((o) => o.name))).toEqual(
      new Set([
        'version',
        'style',
        'extends',
        'print_width',
        'indent_width',
        'continuation_indent',
        'use_tabs',
        'brace_style',
        'max_blank_lines',
        'insert_final_newline',
        'line_ending',
        'optional_semicolon',
        'spaces_before_trailing_comment',
        'pack_arguments',
        'align_after_open_bracket',
        'alignment',
        'alignment_group_boundary',
        'overrides',
      ]),
    );
  });

  it('values round trip through their enums', () => {
    expect(parse({ line_ending: 'crlf' }).lineEnding).toBe(LineEnding.CRLF);
    expect(parse({ alignment: 'preserve' }).alignment).toBe(AlignMode.PRESERVE);
    expect(parse({ alignment_group_boundary: 'none' }).alignmentGroupBoundary).toBe(GroupBoundary.NONE);
    expect(parse({ optional_semicolon: 'require' }).optionalSemicolon).toBe(SemicolonMode.REQUIRE);
  });

  it('an empty table is the default style', () => {
    expect(parse({})).toEqual(DEFAULT_STYLE);
  });

  it('key order in the table does not matter', () => {
    expect(parse({ indent_width: 2, print_width: 60 })).toEqual(parse({ print_width: 60, indent_width: 2 }));
  });

  it('a base style is built on, not replaced', () => {
    const base = new Style({ indentWidth: 2 });
    const style = styleFromTable({ print_width: 60 }, '<test>', base);
    expect([style.indentWidth, style.printWidth]).toEqual([2, 60]);
  });
});
