// Ported from tests/test_semicolons.py. The config-key tests use a plain table, not a `.pssfmt` file.
import { describe, it, expect } from 'vitest';

import { ConfigError, styleFromTable } from '../../../../src/core/format/Config.js';
import type { CstApi } from '../../../../src/core/format/Cst.js';
import { Construct, DEFAULT_STYLE, SemicolonMode, Style } from '../../../../src/core/format/Style.js';
import { checkTokenEquivalence, formatSafely, verify } from '../../../../src/core/format/Verify.js';
import { SELF_TERMINATING } from '../../../../src/core/format/rules/decls.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * `T-41` -- the optional semicolon (ported from pssfmt `tests/test_semicolons.py`).
 *
 * `omit` (the default) is the only thing in this formatter that removes a token the author wrote.
 * Three questions: does the option work both ways; does it leave every *required* `;` alone (the
 * grammar makes some required terminators siblings of what they terminate); and does the
 * verifier's exemption still refuse everything but a `;`.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const PRESERVE = new Style({ optionalSemicolon: SemicolonMode.PRESERVE });
const REQUIRE = new Style({ optionalSemicolon: SemicolonMode.REQUIRE });

const fmt = (src: string, style: Style = DEFAULT_STYLE): string => formatSource(api, src, { style });

/** The lines inside the outermost `package p { ... }`. */
const body = (src: string, style: Style = DEFAULT_STYLE): string[] =>
  fmt(`package p {\n${src}\n}\n`, style).split('\n').slice(1, -2);

/** pssfmt's `check_token_equivalence(a, b, dropped, added)`. */
const equivalence = (a: string, b: string, dropped = false, added = false) =>
  checkTokenEquivalence(api, a, b, { allowDroppedSemicolons: dropped, allowAddedSemicolons: added });

// ---------------------------------------------------------------------------
// The option
// ---------------------------------------------------------------------------

suite(title('semicolons: the default omits'), () => {
  it.each(['struct s {}', 'buffer b {}', 'component c {}', 'enum e { A, B }', 'struct s : base_s {}'])(
    'a declaration loses it: %s',
    (decl) => {
      expect(body(`    ${decl};`)).toEqual([`    ${decl}`]);
    },
  );

  // `action` is not a package body item, so it needs its own case.
  it('a declaration inside a component loses it too', () => {
    expect(fmt('component c {\n    action a {};\n}\n')).toBe('component c {\n    action a {}\n}\n');
  });

  // The grammar's top level *is* `package_body_item`, empty-item alternative included.
  it('at the top level of a file too', () => {
    expect(fmt('component c {};\n')).toBe('component c {}\n');
  });

  it('a nested body too', () => {
    expect(fmt('package p {\n    component c {\n        action a {};\n    }\n}\n')).toBe(
      'package p {\n    component c {\n        action a {}\n    }\n}\n',
    );
  });

  it('the result is stable', () => {
    const once = fmt('package p {\n    struct s {};\n}\n');
    expect(fmt(once)).toBe(once);
  });
});

suite(title('semicolons: preserve keeps it'), () => {
  it('the semicolon survives', () => {
    expect(body('    struct s {};', PRESERVE)).toEqual(['    struct s {};']);
  });

  // Merged onto the line it terminates rather than left as a member of its own.
  it('it is the previous behaviour', () => {
    expect(body('    struct s {}   ;', PRESERVE)).toEqual(['    struct s {};']);
  });

  // Neither mode touches a `;` the author put on a line of its own.
  it('a semicolon on its own line is left where it is', () => {
    for (const style of [DEFAULT_STYLE, PRESERVE]) {
      expect(body('    struct s {}\n    ;', style)).toEqual(['    struct s {}', '    ;']);
    }
  });

  it('a file with none is unaffected either way', () => {
    const src = 'package p {\n    struct s {}\n}\n';
    expect(fmt(src)).toBe(src);
    expect(fmt(src, PRESERVE)).toBe(src);
  });
});

suite(title('semicolons: require writes it'), () => {
  it.each(['struct s {}', 'buffer b {}', 'component c {}', 'enum e { A, B }'])('a declaration gains one: %s', (decl) => {
    expect(body(`    ${decl}`, REQUIRE)).toEqual([`    ${decl};`]);
  });

  it("the file's own declarations too", () => {
    expect(fmt('component c {}\n', REQUIRE)).toBe('component c {};\n');
  });

  // The lookahead. Without it the second pass would write `};;`.
  it('one that already has it does not gain a second', () => {
    expect(body('    struct s {};', REQUIRE)).toEqual(['    struct s {};']);
  });

  it('it is idempotent', () => {
    const once = fmt('package p {\n    struct s {}\n    enum e { A }\n}\n', REQUIRE);
    expect(fmt(once, REQUIRE)).toBe(once);
  });

  // Composed onto the member: the other order puts the semicolon inside the comment.
  it('it goes before the trailing comment', () => {
    expect(body('    struct s {}  // note', REQUIRE)).toEqual(['    struct s {};  // note']);
  });

  // `int x;` must not become `int x;;`.
  it('a terminated statement does not gain one', () => {
    expect(body('    int x;', REQUIRE)).toEqual(['    int x;']);
  });

  // `enum_item` has no empty-item alternative.
  it('an enum item does not gain one', () => {
    expect(body('    enum e { A, B }', REQUIRE)).toEqual(['    enum e { A, B };']);
  });

  it('a hatched member does not gain one', () => {
    const src = 'package p {\n    // pssfmt off\n    struct s {A}\n    // pssfmt on\n}\n';
    expect(fmt(src, REQUIRE)).toBe(src);
  });

  // `pathological/lone_quote.pss`: insertion asks about the whole file; deletion does not have to.
  it('a file the parser did not understand gains nothing', () => {
    const src = "component c {\n    int x = 'ff;\n    int y = 4';\n    int z = ';\n}\n";
    expect(fmt(src, REQUIRE)).toBe(src);
  });

  it('the two modes are round trip inverses', () => {
    const src = 'package p {\n    struct s {}\n    enum e { A };\n    component c {};\n}\n';
    expect(fmt(fmt(src, REQUIRE))).toBe(fmt(src));
    expect(fmt(fmt(src), REQUIRE)).toBe(fmt(src, REQUIRE));
  });
});

suite(title('semicolons: it is a style question'), () => {
  it('a per construct override reaches the rule', () => {
    const style = new Style({
      optionalSemicolon: SemicolonMode.OMIT,
      semicolonOverrides: { [Construct.COMPONENT_BODY]: SemicolonMode.PRESERVE },
    });
    const src = 'package p {\n    component c {\n        action a {};\n    }\n\n    struct s {};\n}\n';
    let out = fmt(src);
    expect(out).toContain('action a {}\n');
    expect(out).toContain('struct s {}\n');

    out = fmt(src, style);
    expect(out).toContain('action a {};\n');
    expect(out).toContain('struct s {}\n');
  });

});

// Pure configuration: no parser needed.
describe('semicolons: the config key', () => {
  it.each([
    ['omit', SemicolonMode.OMIT],
    ['preserve', SemicolonMode.PRESERVE],
    ['require', SemicolonMode.REQUIRE],
  ])('sets it [%s]', (value, mode) => {
    expect(styleFromTable({ optional_semicolon: value }, '.pssfmt').optionalSemicolon).toBe(mode);
  });

  it('a misspelling is refused with a suggestion', () => {
    const refuse = () => styleFromTable({ optional_semicolon: 'presrve' }, '.pssfmt');
    expect(refuse).toThrow(ConfigError);
    expect(refuse).toThrow('did you mean `preserve`?');
  });
});

// ---------------------------------------------------------------------------
// The semicolons that are not optional
// ---------------------------------------------------------------------------

// Each is a lone `;` next to the member before it, on the same line -- indistinguishable by
// *position* from the decoration cases above. Only the grammar of the member separates them.
suite(title('semicolons: required semicolons stay'), () => {
  it('a local declaration keeps its terminator', () => {
    expect(fmt('package p {\n    function void f() {\n        int x = 1;\n    }\n}\n')).toContain('int x = 1;');
  });

  // `int a[4] = {1, 2};` is a lone `;` after a `}` on the same line, like `enum e {A, B};`.
  it('an aggregate initialiser keeps its terminator', () => {
    const out = fmt('package p {\n    function void f() {\n        int a[4] = {1, 2};\n    }\n}\n');
    expect(out).toContain('= {1, 2};');
  });

  it('a field declaration keeps its terminator', () => {
    expect(body('    int x;')).toEqual(['    int x;']);
  });

  // Not provably self-terminating, so it fails closed and the semicolon stays.
  it('an inline constraint traversal keeps its semicolon', () => {
    const src =
      'package p {\n    action a {\n        b x1;\n        activity {\n            x1 with { x == 1; };\n' +
      '        }\n    }\n}\n';
    expect(fmt(src)).toContain('x1 with { x == 1; };');
  });

  // `pathological/unclosed_string.pss`, reduced: the tokens say the member never ended.
  it('error recovery never loses one', () => {
    const src = 'component c {\n    string s = "never closed;\n    int x = 1;\n}\n';
    const count = (t: string): number => t.split(';').length - 1;
    expect(count(fmt(src))).toBe(count(src));
  });

  it('a hatched member is not followed into', () => {
    const src = 'package p {\n    // pssfmt off\n    struct s {A};\n    // pssfmt on\n}\n';
    expect(fmt(src)).toContain('struct s {A};');
  });
});

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

suite(title('semicolons: comments survive the deletion'), () => {
  it('a trailing comment moves to the brace', () => {
    expect(body('    struct s {};  // done')).toEqual(['    struct s {}  // done']);
  });

  // Nothing for the comment to hang off if the `;` goes, so it stays.
  it('a comment between the brace and the semicolon stops it', () => {
    const out = fmt('package p {\n    struct s {} /* why */ ;\n}\n');
    expect(out).toContain('/* why */');
    expect(out).toContain(';');
  });

  it('the comment above the member is untouched', () => {
    expect(body('    // why\n    struct s {};')).toEqual(['    // why', '    struct s {}']);
  });
});

// ---------------------------------------------------------------------------
// The safety net
// ---------------------------------------------------------------------------

const SOURCES = [
  'package p {\n    struct s {};\n}\n',
  'package p {\n    enum e {A, B};\n}\n',
  'package p {\n    struct s {};  // done\n}\n',
  'component c {};\n',
  'package p {\n    function void f() {\n        int a[4] = {1, 2};\n    }\n}\n',
  'component c {\n    string s = "never closed;\n    int x = 1;\n}\n',
];

suite(title('semicolons: the verifier'), () => {
  it.each(SOURCES)('the fail safe accepts the default style: %j', (src) => {
    const result = formatSafely(api, src, (s) => fmt(s), { allowDroppedSemicolons: true });
    expect(result.ok, result.diagnostic()).toBe(true);
  });

  // The strict check still passes when nothing is dropped: the exemption is an opt-in, not a hole.
  it.each(SOURCES)('preserve needs no exemption: %j', (src) => {
    const result = formatSafely(api, src, (s) => fmt(s, PRESERVE));
    expect(result.ok, result.diagnostic()).toBe(true);
  });

  it('forgetting the exemption rejects the format', () => {
    const result = formatSafely(api, 'package p {\n    struct s {};\n}\n', (s) => fmt(s));
    expect(result.ok).toBe(false);
    expect(result.text).toBe('package p {\n    struct s {};\n}\n');
  });

  it.each(SOURCES)('the fail safe accepts require: %j', (src) => {
    const result = formatSafely(api, src, (s) => fmt(s, REQUIRE), { allowAddedSemicolons: true });
    expect(result.ok, result.diagnostic()).toBe(true);
  });

  // Each direction is opted into separately.
  it('the exemption refuses an inserted semicolon', () => {
    expect(equivalence('int x\n', 'int x;\n', true)).not.toEqual([]);
  });

  it('the other exemption refuses a dropped one', () => {
    expect(equivalence('int x;\n', 'int x\n', false, true)).not.toEqual([]);
  });

  it('the other exemption allows an inserted one', () => {
    expect(equivalence('int x\n', 'int x;\n', false, true)).toEqual([]);
  });

  // Recorded rather than hidden: with both on, a moved `;` passes check 1.
  it('both directions together forgive a moved semicolon', () => {
    expect(equivalence('a; b\n', 'a b;\n', true, true)).toEqual([]);
    expect(equivalence('a; b\n', 'a b;\n', true, false)).not.toEqual([]);
  });

  it('the exemption refuses any other deletion', () => {
    expect(equivalence('int x;\n', 'x;\n', true)).not.toEqual([]);
  });

  // The forward walk only ever skips on the input side.
  it('the exemption refuses a moved semicolon', () => {
    expect(equivalence('a; b\n', 'a b;\n', true)).not.toEqual([]);
  });

  it('the exemption allows only semicolons', () => {
    expect(equivalence('a; b;\n', 'a b;\n', true)).toEqual([]);
  });

  it('a dropped comment still fails', () => {
    const violations = equivalence('struct s {}; // why\n', 'struct s {}\n', true);
    expect(violations.some((v) => v.kind === 'comments')).toBe(true);
  });

  it('verify defaults to strict', () => {
    const a = 'package p {\n    struct s {};\n}\n';
    const b = 'package p {\n    struct s {}\n}\n';
    expect(verify(api, a, b)).not.toEqual([]);
    expect(verify(api, a, b, { allowDroppedSemicolons: true })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The derived set
// ---------------------------------------------------------------------------

describe('semicolons: the self terminating set', () => {
  it('the rules this option was written for are in it', () => {
    for (const name of [
      'struct_declaration',
      'component_declaration',
      'action_declaration',
      'package_declaration',
      'enum_declaration',
      'extend_stmt',
      'data_declaration',
    ]) {
      expect(SELF_TERMINATING.has(name), name).toBe(true);
    }
  });

  // pssparser's Q1 moved this rule's `;` inside the rule.
  it('the rule pssparser q1 fixed now is', () => {
    expect(SELF_TERMINATING.has('procedural_data_declaration')).toBe(true);
  });
});
