import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { join } from 'path';
import { TestProject } from '../../helpers/TestProject.js';
import {
  renderDiagnostics,
  renderDocumentSymbols,
  renderWorkspaceSymbols,
  renderSemanticTokens,
  renderFoldingRanges,
  renderInlayHints,
  renderCodeLenses,
  renderCompletions,
  renderDefinitions,
  renderHover,
  renderSignature,
} from '../../helpers/Probes.js';

/**
 * Golden-file coverage of every surface whose output a user reads directly.
 *
 * Update with `npx vitest run -u` after reviewing the diff. The renderers in
 * Probes.ts are deliberately line-oriented so that reviewing the diff is the
 * same act as reviewing the behaviour.
 */

const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), '__goldens__');
const golden = (name: string) => join(GOLDEN_DIR, `${name}.txt`);

/** Map a project URI back to a short file name so goldens stay path-independent. */
function namer(p: TestProject) {
  return (uri: string) => p.fileNames().find(n => p.uri(n) === uri) ?? uri;
}

describe('surface goldens: cross-package fixture', () => {
  const project = () => TestProject.fromFixture('cross-package');

  it('outline for a component with actions', async () => {
    await expect(renderDocumentSymbols(project().documentSymbols('dev_comp.pss')))
      .toMatchFileSnapshot(golden('outline-dev_comp'));
  });

  it('outline for a package of types', async () => {
    await expect(renderDocumentSymbols(project().documentSymbols('types_pkg.pss')))
      .toMatchFileSnapshot(golden('outline-types_pkg'));
  });

  it('workspace symbols for an empty query list every symbol with its file', async () => {
    const p = project();
    await expect(renderWorkspaceSymbols(p.workspaceSymbols(''), namer(p)))
      .toMatchFileSnapshot(golden('workspace-symbols-all'));
  });

  it('semantic token overlay', async () => {
    const p = project();
    await expect(renderSemanticTokens(p.text('types_pkg.pss'), p.semanticTokens('types_pkg.pss')))
      .toMatchFileSnapshot(golden('semantic-tokens-types_pkg'));
  });

  it('folding ranges', async () => {
    await expect(renderFoldingRanges(project().foldingRanges('dev_comp.pss')))
      .toMatchFileSnapshot(golden('folding-dev_comp'));
  });

  it('code lenses', async () => {
    await expect(renderCodeLenses(project().codeLenses('types_pkg.pss')))
      .toMatchFileSnapshot(golden('codelens-types_pkg'));
  });

  it('inlay hints', async () => {
    await expect(renderInlayHints(project().inlayHints('pss_top.pss')))
      .toMatchFileSnapshot(golden('inlay-pss_top'));
  });

  it('a clean project produces no diagnostics', async () => {
    const p = project();
    for (const name of p.fileNames()) {
      expect(renderDiagnostics(p.diagnostics(name)), name).toBe('(no diagnostics)');
    }
  });
});

describe('surface goldens: diagnostics', () => {
  /**
   * One marker per unknown name, at the column where the name starts. Before
   * pssparser 3.7 linker columns were one too far right and the unresolved
   * import was reported twice; this golden would show either coming back.
   */
  it('renders undefined types and unresolved imports', async () => {
    const p = TestProject.fromFiles({
      'broken.pss': [
        'import no_such_pkg::*;',
        '',
        'component top {',
        '    missing_t   field_a;',
        '    another_missing_t field_b;',
        '}',
      ].join('\n'),
    });
    await expect(renderDiagnostics(p.diagnostics('broken.pss')))
      .toMatchFileSnapshot(golden('diagnostics-undefined'));
  });

  it('renders syntax errors', async () => {
    const p = TestProject.fromFiles({
      'syntax.pss': 'component top {\n    int a\n',
    });
    await expect(renderDiagnostics(p.diagnostics('syntax.pss')))
      .toMatchFileSnapshot(golden('diagnostics-syntax'));
  });
});

describe('surface goldens: hover and completion', () => {
  it('hover over a component declaration', async () => {
    const p = TestProject.fromFiles({
      'a.pss': [
        '/** A device component. */',
        'component /*[c]*/dev_c {',
        '    int a;',
        '}',
      ].join('\n'),
    });
    await expect(renderHover(p.hoverAt('a.pss', 'c')))
      .toMatchFileSnapshot(golden('hover-component'));
  });

  it('top-level completions', async () => {
    const p = TestProject.fromFiles({ 'a.pss': '|' });
    await expect(renderCompletions(p.completionsAt('a.pss')))
      .toMatchFileSnapshot(golden('completions-toplevel'));
  });

  it('completions after a package qualifier', async () => {
    const p = TestProject.fromFiles({
      'pkg.pss': 'package p { struct s1 { } struct s2 { } enum e { A, B } }',
      'top.pss': 'component top {\n    p::|\n}',
    });
    await expect(renderCompletions(p.completionsAt('top.pss')))
      .toMatchFileSnapshot(golden('completions-qualified'));
  });
});

describe('surface goldens: definitions', () => {
  it('cross-file type reference', async () => {
    const p = TestProject.fromFiles({
      'pkg.pss': 'package p { struct my_s { } }',
      'top.pss': 'import p::*;\ncomponent top {\n    my|_s x;\n}',
    });
    await expect(renderDefinitions(p.definitionAt('top.pss'), namer(p)))
      .toMatchFileSnapshot(golden('definition-cross-file'));
  });
});

describe('surface goldens: annotations (PSS 3.1)', () => {
  const source = [
    'package p {',
    '    /// Describes an element.',
    '    annotation desc_c {',
    '        string text;',
    '        int priority = 0;',
    '    }',
    '    annotation owner_c : desc_c {',
    '        string team;',
    '    }',
    '    @desc_c {.text = "bytes", .priority = 3}',
    '    buffer data_b {',
    '        @/*[use]*/owner_c {.text = "size", .team = "dv"}',
    '        rand int size;',
    '        @p::/*[qual]*/desc_c {.text = "flag"}',
    '        rand bool flag;',
    '    }',
    '}',
  ].join('\n');
  const project = () => TestProject.fromFiles({ 'a.pss': source });

  it('annotation types appear in the outline', async () => {
    await expect(renderDocumentSymbols(project().documentSymbols('a.pss')))
      .toMatchFileSnapshot(golden('outline-annotations'));
  });

  it('the annotated file has no diagnostics', () => {
    expect(renderDiagnostics(project().diagnostics('a.pss'))).toBe('(no diagnostics)');
  });

  // The LRM has tools ignore annotations they do not recognise. pssparser
  // says so with a LINT403 warning ("annotation disregarded"); never an error.
  it('an unknown annotation is at most a warning, never an error', () => {
    const p = TestProject.fromFiles({
      'a.pss': 'package p {\n    struct s {\n        @no_such_annotation {.x = 1}\n        int f;\n    }\n}',
    });
    expect(renderDiagnostics(p.diagnostics('a.pss'))).not.toMatch(/error\[/);
  });

  it('@name goes to the annotation declaration', async () => {
    const p = project();
    const defs = [
      ...p.definitionAt('a.pss', 'use'),
      ...p.definitionAt('a.pss', 'qual'),
    ];
    await expect(renderDefinitions(defs, namer(p)))
      .toMatchFileSnapshot(golden('definition-annotation'));
  });

  it('hover over @name shows the annotation type and its fields', async () => {
    const p = project();
    await expect([renderHover(p.hoverAt('a.pss', 'use')), renderHover(p.hoverAt('a.pss', 'qual'))].join('\n\n'))
      .toMatchFileSnapshot(golden('hover-annotation'));
  });

  it('completion after @ offers annotation types, including the standard library ones', async () => {
    const p = project();
    p.edit('a.pss', source
      .replace('@/*[use]*/owner_c {.text = "size", .team = "dv"}', '@|')
      .replace('/*[qual]*/', ''));
    await expect(renderCompletions(p.completionsAt('a.pss')))
      .toMatchFileSnapshot(golden('completions-annotation'));
  });
});

describe('surface goldens: generic constraints (PSS 3.1)', () => {
  const lib = [
    'package p {',
    '    /// v is positive',
    '    static constraint gt_zero(int v) { v > 0; }',
    '    static constraint numeric plus1(numeric x) x + 1;',
    '    struct s {',
    '        rand int x;',
    '        constraint lim_lt(int lim, const int hi) { x < lim; }',
    '        constraint c { /*[call]*/lim_lt(20, /*[arg]*/3); p::/*[qual]*/gt_zero(x); }',
    '    }',
    '    struct t : s {',
    '        constraint lim_lt(int lim, const int hi) { x <= lim; }',
    '        constraint d { /*[shadow]*/lim_lt(5, 1); }',
    '    }',
    '}',
  ].join('\n');
  const user = [
    'package q {',
    '    import p::*;',
    '    struct u {',
    '        rand int y;',
    '        constraint e { /*[other]*/gt_zero(/*[oarg]*/y); }',
    '    }',
    '}',
  ].join('\n');
  const project = () => TestProject.fromFiles({ 'a.pss': lib, 'b.pss': user });

  it('the files have no diagnostics', () => {
    const p = project();
    expect(renderDiagnostics(p.diagnostics('a.pss'))).toBe('(no diagnostics)');
    expect(renderDiagnostics(p.diagnostics('b.pss'))).toBe('(no diagnostics)');
  });

  it('generic constraints appear in the outline as callables with their parameters', async () => {
    await expect(renderDocumentSymbols(project().documentSymbols('a.pss')))
      .toMatchFileSnapshot(golden('outline-generic-constraints'));
  });

  // `shadow` calls lim_lt in t, which overrides s's: it must go to t's.
  it('a call goes to the constraint it names, through packages, files and overrides', async () => {
    const p = project();
    const at = (file: string, label: string) =>
      `${label}: ${renderDefinitions(p.definitionAt(file, label), namer(p))}`;
    await expect([
      at('a.pss', 'call'), at('a.pss', 'qual'), at('a.pss', 'shadow'), at('b.pss', 'other'),
    ].join('\n')).toMatchFileSnapshot(golden('definition-generic-constraint'));
  });

  it('hover over a call shows the constraint declaration and its doc comment', async () => {
    const p = project();
    await expect([renderHover(p.hoverAt('a.pss', 'call')), renderHover(p.hoverAt('a.pss', 'qual'))].join('\n\n'))
      .toMatchFileSnapshot(golden('hover-generic-constraint'));
  });

  it('signature help inside a call marks the argument under the cursor', async () => {
    const p = project();
    const inFirst = TestProject.fromFiles({ 'a.pss': lib.replace('lim_lt(20, ', 'lim_lt(2|0, ').replace(/\/\*\[\w+\]\*\//g, '') });
    await expect([
      renderSignature(p.signatureAt('a.pss', 'arg')),
      renderSignature(inFirst.signatureAt('a.pss')),
      renderSignature(p.signatureAt('b.pss', 'oarg')),
    ].join('\n\n')).toMatchFileSnapshot(golden('signature-generic-constraint'));
  });
});

describe('surface goldens: 3.1 qualifiers (PSS 3.1)', () => {
  const src = [
    'package p {',
    '    struct S</*[num]*/numeric /*[tp]*/N> { }',
    '    static constraint numeric plus1(numeric x) x + 1;',
    '    component sub_c { }',
    '    component C {',
    '        /*[mut]*/mutable int /*[mf]*/total;',
    '        /*[inst]*/instance ref sub_c /*[if]*/sub;',
    '        static const int K = 3;',
    '        action A {',
    '            rand int x;',
    '            constraint c { /*[soft]*/soft x < /*[ref]*/K; }',
    '        }',
    '    }',
    '}',
  ].join('\n');
  const project = () => TestProject.fromFiles({ 'a.pss': src });

  it('the file has no diagnostics', () => {
    expect(renderDiagnostics(project().diagnostics('a.pss'))).toBe('(no diagnostics)');
  });

  // `mutable` fields carry the `mutable` modifier; template and
  // generic-constraint parameters are coloured as such.
  it('qualified fields, template parameters and generic constraints get semantic tokens', async () => {
    const p = project();
    await expect(renderSemanticTokens(p.text('a.pss'), p.semanticTokens('a.pss')))
      .toMatchFileSnapshot(golden('tokens-31-qualifiers'));
  });

  it('hover explains each qualifier keyword and shows it on the field it qualifies', async () => {
    const p = project();
    await expect(['num', 'tp', 'mut', 'mf', 'inst', 'if', 'soft', 'ref']
      .map(l => `[${l}] ${renderHover(p.hoverAt('a.pss', l))}`)
      .join('\n\n')).toMatchFileSnapshot(golden('hover-31-qualifiers'));
  });
});

describe('surface goldens: action initializers (PSS 3.1)', () => {
  const src = [
    'package p {',
    '    component pss_top {',
    '        action Base { rand int b; }',
    '        action Inner : Base { rand int x; rand int y; }',
    '        action Outer {',
    '            Inner a1 { ./*[d1]*/x = 1, ./*[d2]*/y = 2 };',
    '            Inner a2[2][3];',
    '            activity {',
    '                a1 { ./*[t1]*/x = 3 };',
    '                a2[1][2] { ./*[t2]*/y = 3 };',
    '                do Inner { ./*[t3]*/b = 4 };',
    '            }',
    '        }',
    '    }',
    '}',
  ].join('\n');
  const project = () => TestProject.fromFiles({ 'a.pss': src });
  const labels = ['d1', 'd2', 't1', 't2', 't3'];

  it('the file has no diagnostics', () => {
    expect(renderDiagnostics(project().diagnostics('a.pss'))).toBe('(no diagnostics)');
  });

  // `.x` goes to the field of the initialized action type, inherited
  // fields (`.b`, from Base) included.
  it('go-to-definition and hover on `.field` reach the initialized type\'s field', async () => {
    const p = project();
    await expect(labels
      .map(l => `[${l}] ${renderDefinitions(p.definitionAt('a.pss', l), namer(p))}\n`
        + renderHover(p.hoverAt('a.pss', l)))
      .join('\n\n')).toMatchFileSnapshot(golden('definition-31-initializers'));
  });

  it('completion after `.` offers the fields of the initialized type', async () => {
    const p = project();
    await expect(labels
      .map(l => `[${l}]\n${renderCompletions(p.completionsAt('a.pss', l))}`)
      .join('\n\n')).toMatchFileSnapshot(golden('completion-31-initializers'));
  });

  // While typing, the line is incomplete and the file does not parse:
  // the handle's type then comes from its declaration in the text.
  it('completion works on a half-typed initializer', async () => {
    const p = project();
    const lines = p.text('a.pss').split('\n');
    const out: string[] = [];
    for (const [i, typed] of [
      [8, '                a1 { .x = 3, .|'],
      [9, '                a2[1][2] { .|'],
      [10, '                do Inner { .|'],
    ] as const) {
      const edited = [...lines];
      edited[i] = typed;
      p.edit('a.pss', edited.join('\n'));
      out.push(`${typed.trim()}\n${renderCompletions(p.completionsAt('a.pss'))}`);
    }
    await expect(out.join('\n\n')).toMatchFileSnapshot(golden('completion-31-initializers-typing'));
  });
});

describe('surface goldens: template regions (PSS 3.1)', () => {
  const src = [
    'package p {',
    '    struct tag_base { int core; }',
    '    struct boot_tag : tag_base { int target_id; }',
    '    enum mode_e { FAST, SLOW }',
    '    component pss_top {',
    '        int target_id;',
    '        int base;',
    '        mode_e mode;',
    '        exec file """boot_{{/*[f1]*/target_id}}.S""" = boot_tag{./*[g1]*/target_id = /*[g2]*/target_id, ./*[g3]*/core = 0} : """',
    '    li a0, {{/*[e1]*/base + target_id}}',
    '    {% if (/*[e2]*/mode == FAST) %}fast{%%}',
    '    {% repeat (i : 4) %}.word {{/*[e3]*/i}}{%%}',
    '""";',
    '        exec header C = """int v = {{/*[e4]*/base}};""";',
    '    }',
    '}',
  ].join('\n');
  const project = () => TestProject.fromFiles({ 'a.pss': src });
  const labels = ['f1', 'g1', 'g2', 'g3', 'e1', 'e2', 'e3', 'e4'];

  it('the file has no diagnostics', () => {
    expect(renderDiagnostics(project().diagnostics('a.pss'))).toBe('(no diagnostics)');
  });

  // Identifiers inside `{{ }}` / `{% %}` are coloured by what they name;
  // the exec tag colours its type and its field names.
  it('semantic tokens inside template regions and exec tags', async () => {
    const p = project();
    await expect(renderSemanticTokens(p.text('a.pss'), p.semanticTokens('a.pss')))
      .toMatchFileSnapshot(golden('tokens-31-templates'));
  });

  it('go-to-definition and hover on identifiers in template regions', async () => {
    const p = project();
    await expect(labels
      .map(l => `[${l}] ${renderDefinitions(p.definitionAt('a.pss', l), namer(p))}\n`
        + renderHover(p.hoverAt('a.pss', l)))
      .join('\n\n')).toMatchFileSnapshot(golden('definition-31-templates'));
  });

  // pssparser leaves `.f` in an exec tag unresolved; the server looks it
  // up in the tag's struct and its supertypes.
  it('completion after `.` in an exec tag offers the tag struct\'s fields', async () => {
    const p = project();
    await expect(renderCompletions(p.completionsAt('a.pss', 'g1')))
      .toMatchFileSnapshot(golden('completion-31-templates'));
  });
});

describe('surface goldens: deprecations (PSS 3.1)', () => {
  // pssparser reports each deprecated form: LINT601/602 with the link, LINT603
  // from its rule engine, which the server runs after every link.
  const src = [
    'component pss_top {',
    '    list<int> l;',
    '    int arr[4];',
    '    compile if (1) struct S { }',
    '    action A {',
    '        rand int x;',
    '        dynamic constraint dc { x > 2; }',
    '        constraint c1 { l.size > 0; }',
    '        constraint c2 { arr.sum > 0; }',
    '        activity { dc; }',
    '    }',
    '}',
  ].join('\n');

  it('deprecated constructs are warnings tagged deprecated', async () => {
    await expect(renderDiagnostics(TestProject.fromFiles({ 'a.pss': src }).diagnostics('a.pss')))
      .toMatchFileSnapshot(golden('diagnostics-31-deprecations'));
  });

  // The catalogue gives each id a documentation page and, for LINT603, the
  // LRM sections its messages do not cite themselves.
  it('deprecations link their documentation and cite the LRM', () => {
    const diags = TestProject.fromFiles({ 'a.pss': src }).diagnostics('a.pss');
    for (const d of diags) {
      expect(d.codeDescription?.href).toBe(`https://psstools.github.io/pssparser/lint-rules.html#${d.code!.toLowerCase()}`);
    }
    const lint603 = diags.filter(d => d.code === 'LINT603');
    expect(lint603.every(d => d.message.endsWith('(LRM 7.9.2.4, 13.1.1)'))).toBe(true);
    // LINT602 cites its section already and is left as it is.
    expect(diags.find(d => d.code === 'LINT602')!.message).not.toContain('LRM');
  });

  // The pssparser lint gate would skip every rule while any file has an
  // error; deprecations are reported regardless.
  it('an error in another file does not hide them', () => {
    const p = TestProject.fromFiles({ 'a.pss': src, 'b.pss': 'struct T { foo_t f; }' });
    expect(p.diagnostics('b.pss').map(d => d.code)).toEqual(['PSS002']);
    expect(p.diagnostics('a.pss').filter(d => d.code === 'LINT603')).toHaveLength(3);
  });

  // Keyword completion comes from the shared list (scripts/pss-keywords.json):
  // 3.1 keywords are offered, the deprecated `dynamic` never is.
  it('keyword completion in an action body offers 3.1 keywords, not deprecated ones', () => {
    const p = TestProject.fromFiles({ 'k.pss': 'component pss_top {\n    action A {\n        |\n    }\n}\n' });
    const labels = p.completionsAt('k.pss').map(c => c.label);
    expect(labels).toEqual(expect.arrayContaining(['mutable', 'instance', 'rand', 'constraint']));
    expect(labels).not.toContain('dynamic');
  });
});
