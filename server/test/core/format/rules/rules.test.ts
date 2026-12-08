// Ported from tests/test_rules.py. Not ported: nothing. Every pssfmt rule module is ported, so the
// shipped-registry pin asserts the full pssfmt SHIPPED set.
import { describe, it, expect } from 'vitest';

import { parse, type CstApi, type CstNode } from '../../../../src/core/format/Cst.js';
import { finish } from '../../../../src/core/format/Finish.js';
import { Verbatim, concat, render, text } from '../../../../src/core/format/layout/index.js';
import { formatNull } from '../../../../src/core/format/Null.js';
import { DEFAULT_STYLE, Style } from '../../../../src/core/format/Style.js';
import { TriviaMap } from '../../../../src/core/format/Trivia.js';
import { formatSafely } from '../../../../src/core/format/Verify.js';
import {
  BuildContext,
  REGISTRY,
  RuleRegistry,
  buildTree,
  formatSource,
  type Builder,
} from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/** `T-17` -- rule dispatch and its fallback (ported from pssfmt `tests/test_rules.py`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

/** What `REGISTRY` holds with every rule module ported (pssfmt's `SHIPPED`). */
const SHIPPED_SO_FAR = new Set([
  'compilation_unit',
  'import_stmt',
  'package_declaration',
  'component_declaration',
  'action_declaration',
  'struct_declaration',
  'extend_stmt',
  'enum_declaration',
  'enum_item',
  'attr_field',
  'component_data_declaration',
  'action_field_declaration',
  'const_field_declaration',
  'object_bind_stmt',
  'procedural_data_declaration',
  'constraint_declaration',
  'unique_constraint_item',
  'if_constraint_item',
  'foreach_constraint_item',
  'expression_constraint_item',
  'implication_constraint_item',
  'soft_constraint_item',
  'default_constraint',
  'default_disable_constraint',
  'activity_declaration',
  'activity_sequence_block_stmt',
  'activity_parallel_stmt',
  'activity_schedule_stmt',
  'activity_select_stmt',
  'activity_repeat_stmt',
  'activity_bind_stmt',
  'activity_labeled_stmt',
  'activity_if_else_stmt',
  'action_handle_traversal_stmt',
  'action_type_traversal_stmt',
  'procedural_if_else_stmt',
  'procedural_foreach_stmt',
  'procedural_repeat_stmt',
  'function_decl',
  'import_function',
  'procedural_return_stmt',
  'procedural_assignment_stmt',
  'procedural_void_function_call_stmt',
  'procedural_break_stmt',
  'procedural_continue_stmt',
  'procedural_yield_stmt',
  'procedural_match_stmt',
  'procedural_match_choice',
  'exec_block',
]);

const SAMPLES: Record<string, string> = {
  package: 'package p {\n}\n',
  'component with a member': 'package p {\n    component c {\n        int x = 1;\n    }\n}\n',
  'line comment': 'package p {\n    // a note\n    int x;\n}\n',
  'block comment': 'package p {\n    /* a\n       note */\n    int x;\n}\n',
  'trailing comment': 'package p {\n    int x;  // why\n}\n',
  'hand-aligned block':
    'package p {\n    int   a = 1;    // first\n    bit   b = 2;    // second\n    int   c = 30;   // third\n}\n',
  'no final newline': 'package p {\n}',
  'blank lines kept': 'package p {\n\n    int x;\n\n}\n',
  crlf: 'package p {\r\n    int x;\r\n}\r\n',
  'leading blank lines': '\n\npackage p {\n}\n',
  'only a comment': '// nothing else at all\n',
  'empty file': '',
  'unicode identifier text': 'package p {\n    // ééé 中文\n    int x;\n}\n',
  'tabs the author chose': 'package p {\n\tint x;\n}\n',
  'trailing whitespace the author left': 'package p {\n    int x;   \n}\n',
};
const SAMPLE_CASES = Object.entries(SAMPLES);

const noop: Builder = () => text('');

/** A hand-built node: pssfmt's duck-typed fakes, cast to what `build` accepts. */
const fake = (fields: { isError: boolean; ruleName: string; startToken: number; stopToken: number }): CstNode =>
  ({ isRule: true, children: [], ...fields }) as unknown as CstNode;

suite(title('rules: the empty rule set changes nothing'), () => {
  it.each(SAMPLE_CASES)('output is the input [%s]', (_id, src) => {
    expect(formatSource(api, src, { registry: new RuleRegistry() })).toBe(finish(src, DEFAULT_STYLE));
  });

  // Not implied by the above: both could be wrong in the same way.
  it.each(SAMPLE_CASES)('it agrees with the null formatter [%s]', (_id, src) => {
    expect(formatSource(api, src, { registry: new RuleRegistry() })).toBe(
      finish(formatNull(api, src).text, DEFAULT_STYLE),
    );
  });

  it('the only thing a style change can move is the emit boundary', () => {
    const src = SAMPLES['hand-aligned block'];
    const cramped = new Style({ printWidth: 20, indentWidth: 8, useTabs: true });
    expect(formatSource(api, src, { style: cramped, registry: new RuleRegistry() })).toBe(finish(src, cramped));
  });
});

function context(src: string, registry: RuleRegistry) {
  const tree = parse(api, src);
  const trivia = new TriviaMap(tree.tokens, DEFAULT_STYLE.maxBlankLines);
  return { tree, ctx: new BuildContext({ style: DEFAULT_STYLE, trivia, registry }) };
}

suite(title('rules: dispatch'), () => {
  it('a registered builder is used', () => {
    const reg = new RuleRegistry();
    const rootRule = parse(api, SAMPLES.package).root!.ruleName;
    reg.rule(rootRule)(() => text('REPLACED'));
    expect(formatSource(api, SAMPLES.package, { registry: reg })).toBe('REPLACED\n');
  });

  it('an unregistered rule falls back', () => {
    const reg = new RuleRegistry();
    reg.rule('a_rule_name_that_does_not_exist')(() => {
      throw new Error('dispatched to the wrong builder');
    });
    expect(formatSource(api, SAMPLES.package, { registry: reg })).toBe(SAMPLES.package);
  });

  // The degenerate structural rule: a rule module can be written outside-in.
  it('a builder that recurses over children is a no-op', () => {
    const reg = new RuleRegistry();
    const src = SAMPLES['component with a member'];
    reg.rule(parse(api, src).root!.ruleName)((ctx, node) => concat(node.children.map((c) => ctx.build(c))));
    expect(formatSource(api, src, { registry: reg })).toBe(src);
  });
});

describe('rules: the registry', () => {
  it('rebinding a rule name is an error', () => {
    const reg = new RuleRegistry();
    reg.rule('some_rule')(noop);
    expect(() => reg.rule('some_rule')(noop)).toThrow(/already has a builder/);
  });

  it('the decorator returns the function', () => {
    const reg = new RuleRegistry();
    expect(reg.rule('some_rule')(noop)).toBe(noop);
  });

  it('one builder may claim several rules', () => {
    const reg = new RuleRegistry();
    reg.rule('rule_a', 'rule_b')(noop);
    expect(reg.names()).toEqual(['rule_a', 'rule_b']);
    expect(reg.size).toBe(2);
  });

  it('registering nothing is an error', () => {
    expect(() => new RuleRegistry().rule()).toThrow(/at least one/);
  });

  it('a registry copies its base rather than sharing it', () => {
    const base = new RuleRegistry();
    base.register('rule_a', noop);
    const derived = new RuleRegistry(base);
    derived.register('rule_b', noop);
    expect(base.has('rule_b')).toBe(false);
    expect(derived.has('rule_a')).toBe(true);
  });

  // Isolation, asserted rather than assumed; pinned by name rather than count.
  it('the shipped registry is untouched by these tests (rules ported so far)', () => {
    expect(new Set(REGISTRY.names())).toEqual(SHIPPED_SO_FAR);
  });
  it('the shipped registry is the full pssfmt SHIPPED set', () => {
    expect(REGISTRY.names().length).toBe(SHIPPED_SO_FAR.size);
    for (const name of SHIPPED_SO_FAR) {
      expect(REGISTRY.has(name)).toBe(true);
    }
  });
});

suite(title('rules: error nodes are never formatted'), () => {
  it('a builder is not called for an error node', () => {
    const reg = new RuleRegistry();
    const calls: CstNode[] = [];
    reg.rule('some_rule')((_ctx, node) => {
      calls.push(node);
      return text('REPLACED');
    });
    const { ctx } = context(SAMPLES.package, reg);
    const out = render(ctx.build(fake({ isError: true, ruleName: 'some_rule', startToken: 0, stopToken: 0 })));
    expect(calls).toEqual([]);
    expect(out).toBe('package');
  });

  // The case that matters: a file the user is halfway through editing.
  it('broken source still comes back unchanged', () => {
    for (const src of ['package p { int x = ; }\n', 'component {{{ \n', 'package p {\n    int x = 1\n}\n']) {
      expect(formatSource(api, src, { registry: new RuleRegistry() })).toBe(finish(src, DEFAULT_STYLE));
    }
  });
});

suite(title('rules: verbatim spans'), () => {
  it('a node reproduces its own source exactly', () => {
    const src = SAMPLES['component with a member'];
    const { tree, ctx } = context(src, new RuleRegistry());
    const seen = [...tree.root!.walk()].filter((n) => n.isRule).map((n) => ctx.sourceOf(n));
    expect(seen.length).toBeGreaterThan(0);
    for (const span of seen) {
      expect(src).toContain(span);
    }
  });

  // An empty rule node: a span leaking outwards would emit a neighbour twice.
  it('a node spanning no code tokens is empty', () => {
    const { ctx } = context(SAMPLES.package, new RuleRegistry());
    const empty = fake({ isError: false, ruleName: 'empty', startToken: -1, stopToken: -1 });
    expect(ctx.sourceOf(empty)).toBe('');
    expect(ctx.build(empty)).toEqual(new Verbatim(''));
  });

  // `package p {` / `int x;` / `}`: index 5 is the WS before `int`, 10 the newline after `;`.
  it('a span whose bounds land on trivia stays inside', () => {
    const { ctx } = context('package p {\n    int x;\n}\n', new RuleRegistry());
    const span = ctx.sourceOf(fake({ isError: false, ruleName: 'spans_trivia', startToken: 5, stopToken: 10 }));
    expect(span).toContain('int');
    expect(span).toContain('x');
    expect(span).toContain(';');
    expect(span).not.toContain('{');
    expect(span).not.toContain('}');
  });

  it('null builds to nothing', () => {
    const { ctx } = context(SAMPLES.package, new RuleRegistry());
    expect(ctx.build(null)).toEqual(new Verbatim(''));
  });

  it('the doc is kept for explain', () => {
    const built = buildTree(parse(api, SAMPLES.package), { registry: new RuleRegistry() });
    expect(built.doc).toBeDefined();
    expect(built.trivia).toBeDefined();
  });
});

suite(title('rules: the fail-safe still wraps'), () => {
  it('formatSafely accepts the rule formatter', () => {
    const src = SAMPLES['component with a member'];
    const result = formatSafely(api, src, (s) => formatSource(api, s, { registry: new RuleRegistry() }));
    expect(result.ok).toBe(true);
    expect(result.text).toBe(src);
  });

  it('a corrupting rule is caught and the file survives', () => {
    const reg = new RuleRegistry();
    const src = SAMPLES['component with a member'];
    reg.rule(parse(api, src).root!.ruleName)(() => text('package p { }'));
    const result = formatSafely(api, src, (s) => formatSource(api, s, { registry: reg }));
    expect(result.ok).toBe(false);
    expect(result.text).toBe(src);
  });
});
