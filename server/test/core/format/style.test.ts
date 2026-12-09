// Ported from tests/test_style.py. Skipped (2): the two tests that read pssfmt's `docs/style.rst`
// (not part of this repo). The pssparser import-isolation test is adapted to a source scan of Style.ts.
// The survey's UNANIMOUS table is restated here from pssfmt `tests/corpus/test_style_survey.py`
// (the Python tree is not part of this repo); config.py / .pssfmt loading is a later item.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, it, expect } from 'vitest';

import { AlignMode, GroupBoundary } from '../../../src/core/format/layout/align.js';
import {
  BraceMode,
  BreakMode,
  Construct,
  DEFAULT_SPACING,
  DEFAULT_STYLE,
  LineEnding,
  PackMode,
  SemicolonMode,
  Site,
  Spacing,
  Style,
  type StyleInit,
} from '../../../src/core/format/Style.js';

/** `T-16` -- the resolved style policy (ported from pssfmt `tests/test_style.py`). */

const NO_DOCS = 'reads pssfmt docs/style.rst, which is not part of this repo';

const values = <T>(o: Record<string, T>): T[] => Object.values(o);

// ---------------------------------------------------------------------------
// Totality -- every key answers
// ---------------------------------------------------------------------------

describe('style: every key answers', () => {
  it.each(values(Construct))('construct questions are total: %s', (construct) => {
    const s = DEFAULT_STYLE;
    expect(typeof s.indentFor(construct)).toBe('number');
    expect(typeof s.continuationFor(construct)).toBe('number');
    expect(values(BraceMode)).toContain(s.braceFor(construct));
    expect(values(AlignMode)).toContain(s.alignmentFor(construct));
    expect(values(GroupBoundary)).toContain(s.groupBoundaryFor(construct));
    expect(values(BreakMode)).toContain(s.breakPolicyFor(construct));
  });

  it.each(values(Site))('every site has a measured default: %s', (site) => {
    expect(Object.prototype.hasOwnProperty.call(DEFAULT_SPACING, site)).toBe(true);
    expect(DEFAULT_STYLE.spacingFor(site)).toBeInstanceOf(Spacing);
  });

  it('no default without a site', () => {
    expect(new Set(Object.keys(DEFAULT_SPACING))).toEqual(new Set(values(Site)));
  });

  it('enum values are unique', () => {
    for (const e of [Construct, Site] as Record<string, string>[]) {
      expect(new Set(Object.values(e)).size).toBe(Object.keys(e).length);
    }
  });
});

// ---------------------------------------------------------------------------
// The defaults are the measured values
// ---------------------------------------------------------------------------

type Side = 'before' | 'after';

/** Each survey rule -> the policy value that carries it. */
const SURVEY_RULE_TO_POLICY: Record<string, [Site, Side[]]> = {
  "lhs -> ';'": [Site.SEMICOLON, ['before']],
  "lhs -> ','": [Site.COMMA, ['before']],
  "',' -> rhs": [Site.COMMA, ['after']],
  "around '::'": [Site.SCOPE_RESOLUTION, ['before', 'after']],
  "around '.'": [Site.MEMBER_ACCESS, ['before', 'after']],
  "'(' -> inside": [Site.CALL_PAREN_OPEN, ['after']],
  "inside -> ')'": [Site.CALL_PAREN_CLOSE, ['before']],
  "'[' -> inside": [Site.INDEX_BRACKET_OPEN, ['after']],
  "inside -> ']'": [Site.INDEX_BRACKET_CLOSE, ['before']],
  "callee -> '('": [Site.CALL_PAREN_OPEN, ['before']],
  "control keyword -> '('": [Site.CONTROL_PAREN_OPEN, ['before']],
  "'=' -> rhs": [Site.ASSIGN, ['after']],
  "lhs -> '='": [Site.ASSIGN, ['before']],
  'additive + - -> rhs': [Site.ADDITIVE, ['after']],
  'lhs -> additive + -': [Site.ADDITIVE, ['before']],
  'unary + - -> operand': [Site.UNARY, ['after']],
  "lhs -> '{'": [Site.BRACE_OPEN, ['before']],
  "':' inheritance -> rhs": [Site.COLON_INHERITANCE, ['after']],
  "lhs -> ':' inheritance": [Site.COLON_INHERITANCE, ['before']],
  "':' case/select item -> rhs": [Site.COLON_CASE_ITEM, ['after']],
  "lhs -> ':' case/select item": [Site.COLON_CASE_ITEM, ['before']],
  "type bracket '<' -> inside": [Site.TYPE_BRACKET_OPEN, ['after']],
  "inside -> type bracket '>'": [Site.TYPE_BRACKET_CLOSE, ['before']],
};

/** pssfmt `tests/corpus/test_style_survey.py` `UNANIMOUS`, as of this port. */
const UNANIMOUS: Record<string, number> = {
  "lhs -> ';'": 0,
  "lhs -> ','": 0,
  "',' -> rhs": 1,
  "around '::'": 0,
  "around '.'": 0,
  "'(' -> inside": 0,
  "inside -> ')'": 0,
  "'[' -> inside": 0,
  "inside -> ']'": 0,
  "callee -> '('": 0,
  "control keyword -> '('": 1,
  "'=' -> rhs": 1,
  "lhs -> '='": 1,
  'additive + - -> rhs': 1,
  'lhs -> additive + -': 1,
  'unary + - -> operand': 0,
  "lhs -> '{'": 1,
  "':' inheritance -> rhs": 1,
  "lhs -> ':' inheritance": 1,
  "':' case/select item -> rhs": 1,
  "lhs -> ':' case/select item": 0,
  "type bracket '<' -> inside": 0,
  "inside -> type bracket '>'": 0,
};

describe('style: defaults match the evidence', () => {
  it('every unanimous rule is mapped', () => {
    const unmapped = Object.keys(UNANIMOUS).filter((r) => !(r in SURVEY_RULE_TO_POLICY));
    expect(unmapped).toEqual([]);
  });

  it.each(Object.entries(UNANIMOUS).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))(
    'the default is the measured value: %s',
    (rule, expected) => {
      const [site, sides] = SURVEY_RULE_TO_POLICY[rule];
      for (const side of sides) {
        expect(DEFAULT_STYLE.spacingFor(site)[side], `${rule}: ${site}.${side}`).toBe(expected);
      }
    },
  );

  it('the two argued rules went to the humans', () => {
    expect(DEFAULT_STYLE.spacingFor(Site.MULTIPLICATIVE)).toEqual(new Spacing(1, 1));
    expect(DEFAULT_STYLE.spacingFor(Site.COLON_LABEL)).toEqual(new Spacing(1, 1));
  });

  it('the argued binary operators stay spaced', () => {
    expect(DEFAULT_STYLE.spacingFor(Site.BITWISE)).toEqual(new Spacing(1, 1));
    expect(DEFAULT_STYLE.spacingFor(Site.SHIFT)).toEqual(new Spacing(1, 1));
  });

  it('implication is spaced and that one is measured', () => {
    expect(DEFAULT_STYLE.spacingFor(Site.IMPLICATION)).toEqual(new Spacing(1, 1));
  });

  it.skip(`the argued operators are labelled as argued on the page (${NO_DOCS})`, () => {});
  it.skip(`print width matches the published page (${NO_DOCS})`, () => {});

  it('print width default is 80', () => {
    // Stands in for the skipped page check: docs/style.rst states **80**.
    expect(DEFAULT_STYLE.printWidth).toBe(80);
  });

  it('layout defaults match the published page', () => {
    expect(DEFAULT_STYLE.indentWidth).toBe(4);
    expect(DEFAULT_STYLE.useTabs).toBe(false);
    expect(DEFAULT_STYLE.braceStyle).toBe(BraceMode.ATTACH);
    expect(DEFAULT_STYLE.maxBlankLines).toBe(1);
    expect(DEFAULT_STYLE.alignment).toBe(AlignMode.INFER);
  });
});

// ---------------------------------------------------------------------------
// Gap composition
// ---------------------------------------------------------------------------

describe('style: gap composition', () => {
  it('a non-site token contributes nothing', () => {
    expect(DEFAULT_STYLE.gap(null, null)).toBe(0);
    expect(DEFAULT_STYLE.gap(null, Site.ASSIGN)).toBe(1);
    expect(DEFAULT_STYLE.gap(Site.ASSIGN, null)).toBe(1);
  });

  it('spaced beside tight stays spaced', () => {
    // `x = -1`: the unary minus must not eat the space after `=`.
    expect(DEFAULT_STYLE.gap(Site.ASSIGN, Site.UNARY)).toBe(1);
  });

  it('tight beside tight is tight', () => {
    expect(DEFAULT_STYLE.gap(Site.CALL_PAREN_CLOSE, Site.SEMICOLON)).toBe(0);
  });

  it('the two paren rules differ', () => {
    expect(DEFAULT_STYLE.gap(null, Site.CONTROL_PAREN_OPEN)).toBe(1);
    expect(DEFAULT_STYLE.gap(null, Site.CALL_PAREN_OPEN)).toBe(0);
  });

  it('gap is symmetric under swapping equal sites', () => {
    for (const site of values(Site)) {
      const sp = DEFAULT_STYLE.spacingFor(site);
      expect(DEFAULT_STYLE.gap(site, site)).toBe(Math.max(sp.after, sp.before));
    }
  });

  it('shift right composes from its two sites', () => {
    expect(DEFAULT_STYLE.gap(null, Site.SHIFT_RIGHT_OPEN)).toBe(1);
    expect(DEFAULT_STYLE.gap(Site.SHIFT_RIGHT_OPEN, Site.SHIFT_RIGHT_CLOSE)).toBe(0);
    expect(DEFAULT_STYLE.gap(Site.SHIFT_RIGHT_CLOSE, null)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// The object itself
// ---------------------------------------------------------------------------

describe('style: resolved and immutable', () => {
  it('fields cannot be assigned', () => {
    expect(() => {
      (DEFAULT_STYLE as { printWidth: number }).printWidth = 100;
    }).toThrow(TypeError);
  });

  it("overrides cannot be mutated through the caller's table", () => {
    const mutable: Partial<Record<Construct, number>> = { [Construct.COMPONENT_BODY]: 2 };
    const style = new Style({ indentOverrides: mutable });
    mutable[Construct.ACTION_BODY] = 8;
    expect(style.indentFor(Construct.COMPONENT_BODY)).toBe(2);
    expect(style.indentFor(Construct.ACTION_BODY)).toBe(4);
  });

  it('overrides cannot be mutated through the style', () => {
    expect(() => {
      (DEFAULT_STYLE.indentOverrides as Record<string, number>)[Construct.ACTION_BODY] = 8;
    }).toThrow(TypeError);
  });

  it('an override wins over the global', () => {
    const style = DEFAULT_STYLE.evolve({ braceOverrides: { [Construct.CONSTRAINT_BODY]: BraceMode.BREAK } });
    expect(style.braceFor(Construct.CONSTRAINT_BODY)).toBe(BraceMode.BREAK);
    expect(style.braceFor(Construct.COMPONENT_BODY)).toBe(BraceMode.ATTACH);
  });

  it('evolve leaves the original alone', () => {
    const narrow = DEFAULT_STYLE.evolve({ printWidth: 60 });
    expect(narrow.printWidth).toBe(60);
    expect(DEFAULT_STYLE.printWidth).toBe(80);
  });

  it('evolve keeps the fields it was not given', () => {
    const a = DEFAULT_STYLE.evolve({ indentOverrides: { [Construct.ENUM_BODY]: 2 }, useTabs: true });
    const b = a.evolve({ printWidth: 60 });
    expect(b.useTabs).toBe(true);
    expect(b.indentFor(Construct.ENUM_BODY)).toBe(2);
  });

  it('spacing override wins', () => {
    const style = DEFAULT_STYLE.evolve({ spacingOverrides: { [Site.MULTIPLICATIVE]: new Spacing(0, 0) } });
    expect(style.spacingFor(Site.MULTIPLICATIVE)).toEqual(new Spacing(0, 0));
    expect(style.spacingFor(Site.ADDITIVE)).toEqual(new Spacing(1, 1));
  });

  it.each<StyleInit>([
    { printWidth: 0 },
    { printWidth: -1 },
    { indentWidth: -1 },
    { continuationIndent: -1 },
    { maxBlankLines: -1 },
    { spacesBeforeTrailingComment: 0 },
  ])('a nonsensical value is rejected at construction: %j', (init) => {
    expect(() => new Style(init)).toThrow(RangeError);
  });

  it('negative spacing is rejected', () => {
    expect(() => new Spacing(-1, 0)).toThrow(RangeError);
  });

  it('enums are string valued for config and diagnostics', () => {
    expect(BraceMode.ATTACH).toBe('attach');
    expect(LineEnding.AUTO).toBe('auto');
    expect(Construct.COMPONENT_BODY).toBe('component_body');
    expect(Site.COLON_LABEL).toBe('colon_label');
  });
});

// ---------------------------------------------------------------------------
// Accessors not covered by the Python file's tests, ported with their semantics
// ---------------------------------------------------------------------------

describe('style: break policy and optional semicolons', () => {
  it('break policy follows packArguments, except the range list', () => {
    expect(DEFAULT_STYLE.breakPolicyFor(Construct.ARGUMENT_LIST)).toBe(BreakMode.FIT);
    expect(DEFAULT_STYLE.breakPolicyFor(Construct.RANGE_LIST)).toBe(BreakMode.FILL);
    const packed = DEFAULT_STYLE.evolve({ packArguments: PackMode.BIN_PACK });
    expect(packed.breakPolicyFor(Construct.ARGUMENT_LIST)).toBe(BreakMode.FILL);
    const overridden = packed.evolve({ breakOverrides: { [Construct.ARGUMENT_LIST]: BreakMode.ALWAYS } });
    expect(overridden.breakPolicyFor(Construct.ARGUMENT_LIST)).toBe(BreakMode.ALWAYS);
  });

  it('optional semicolon modes are asked of the whole style', () => {
    expect(DEFAULT_STYLE.dropsOptionalSemicolons()).toBe(true);
    expect(DEFAULT_STYLE.addsOptionalSemicolons()).toBe(false);
    const preserve = DEFAULT_STYLE.evolve({ optionalSemicolon: SemicolonMode.PRESERVE });
    expect(preserve.rewritesOptionalSemicolons()).toBe(false);
    const oneRequires = preserve.evolve({ semicolonOverrides: { [Construct.STRUCT_BODY]: SemicolonMode.REQUIRE } });
    expect(oneRequires.addsOptionalSemicolons()).toBe(true);
    expect(oneRequires.dropsOptionalSemicolons()).toBe(false);
    expect(oneRequires.optionalSemicolonFor(Construct.STRUCT_BODY)).toBe(SemicolonMode.REQUIRE);
    expect(oneRequires.optionalSemicolonFor(Construct.ACTION_BODY)).toBe(SemicolonMode.PRESERVE);
  });
});

describe('style: the style does not import the world', () => {
  it('Style.ts imports nothing but the layout alignment module (and a Finish type)', () => {
    // Adapted from test_style_imports_without_pssparser: the policy object must
    // not drag in the parser, since every rule imports both.
    const src = readFileSync(fileURLToPath(new URL('../../../src/core/format/Style.ts', import.meta.url)), 'utf8');
    const imports = [...src.matchAll(/^import\s+(type\s+)?[^;]*?from\s+'([^']+)'/gms)].map((m) =>
      m[1] ? `type ${m[2]}` : m[2],
    );
    expect(imports.sort()).toEqual(['./layout/align.js', 'type ./Finish.js']);
  });
});
