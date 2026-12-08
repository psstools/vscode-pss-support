import { describe, it, expect } from 'vitest';
import {
  BREAK_PARENT,
  EMPTY,
  HARDLINE,
  LINE,
  SOFTLINE,
  Fill,
  Group,
  HardLine,
  IfBreak,
  Text,
  Verbatim,
  alignTo,
  concat,
  fillWith,
  group,
  indent,
  join,
  propagateBreaks,
  render,
  text,
} from '../../../../src/core/format/layout/index.js';
import type { Layout } from '../../../../src/core/format/layout/index.js';

/**
 * The layout engine, tested against hand-built IR only (ported from pssfmt
 * `tests/layout/test_engine.py`). No PSS and no parser appear here, by design.
 */

/** `[ inner ]` -- the canonical break-together shape. */
function brackets(inner: Layout, sep: Layout = SOFTLINE, open = '[', close = ']', width = 4): Layout {
  return group(concat(text(open), indent(concat(sep, inner), width), sep, text(close)));
}

const longestLine = (s: string): number => Math.max(...s.split('\n').map((l) => l.length));

// --------------------------------------------------------------------------
// fits boundaries
// --------------------------------------------------------------------------

describe('fits boundary', () => {
  // printWidth is inclusive: a line of exactly N columns fits in N.
  // Flat form is "[xxxxxxxx]" -- exactly 10 columns.
  const make = (): Layout => brackets(text('x'.repeat(8)));

  it('exactly at width stays flat', () => {
    expect(render(make(), { printWidth: 10 })).toBe('[xxxxxxxx]');
  });

  it('one under width stays flat', () => {
    expect(render(make(), { printWidth: 11 })).toBe('[xxxxxxxx]');
  });

  it('one over width breaks', () => {
    expect(render(make(), { printWidth: 9 })).toBe('[\n    xxxxxxxx\n]');
  });

  it('zero width still terminates', () => {
    // A degenerate width must not loop or throw; it just breaks everything.
    expect(render(make(), { printWidth: 0 })).toBe('[\n    xxxxxxxx\n]');
  });
});

describe('layout engine', () => {
  it('fits accounts for what follows on the same line', () => {
    // The trailing text is part of this line and must be measured with it.
    const doc = concat(brackets(text('x'.repeat(8))), text(';;;'));
    // Flat is "[xxxxxxxx];;;" = 13 columns.
    expect(render(doc, { printWidth: 13 })).toBe('[xxxxxxxx];;;');
    expect(render(doc, { printWidth: 12 })).toBe('[\n    xxxxxxxx\n];;;');
  });

  // ------------------------------------------------------------------------
  // Nesting
  // ------------------------------------------------------------------------

  it('outer group breaks before inner', () => {
    const inner = brackets(text('abc')); // flat: "[abc]" (5)
    const outer = group(
      concat(
        text('('),
        indent(concat(SOFTLINE, text('a'.repeat(10)), text(','), LINE, inner), 4),
        SOFTLINE,
        text(')'),
      ),
    ); // flat: "(aaaaaaaaaa, [abc])" (19)

    expect(render(outer, { printWidth: 19 })).toBe('(aaaaaaaaaa, [abc])');

    const got = render(outer, { printWidth: 16 });
    expect(got).toBe('(\n    aaaaaaaaaa,\n    [abc]\n)');
    // inner group should still fit flat once outer broke
    expect(got).toContain('[abc]');
  });

  it('hardline propagates through three levels', () => {
    const deep = group(concat(text('c'), HARDLINE, text('d')));
    const mid = group(concat(text('b'), LINE, deep));
    const top = group(concat(text('a'), LINE, mid));

    const broken = propagateBreaks(top);
    expect(broken.get(deep)).toBe(true);
    expect(broken.get(mid)).toBe(true);
    expect(broken.get(top)).toBe(true);

    // Every enclosing Line becomes a newline even though the text is tiny.
    expect(render(top, { printWidth: 200 })).toBe('a\nb\nc\nd');
  });

  it('break parent forces without emitting', () => {
    const g = group(concat(text('a'), LINE, text('b'), BREAK_PARENT));
    expect(propagateBreaks(g).get(g)).toBe(true);
    expect(render(g, { printWidth: 200 })).toBe('a\nb');
  });

  it('sibling group unaffected by a forced break', () => {
    const forced = group(concat(text('x'), HARDLINE, text('y')));
    const quiet = group(concat(text('p'), LINE, text('q')));
    const doc = concat(forced, text(' '), quiet);
    const broken = propagateBreaks(doc);
    expect(broken.get(forced)).toBe(true);
    expect(broken.get(quiet)).toBe(false);
  });

  it('shouldBreak forces without a hardline', () => {
    const g = new Group(concat(text('a'), LINE, text('b')), true);
    expect(render(g, { printWidth: 200 })).toBe('a\nb');
  });

  // ------------------------------------------------------------------------
  // Indent and Align
  // ------------------------------------------------------------------------

  it('indent is a column count, not a level', () => {
    const doc = group(
      concat(text('{'), indent(concat(HARDLINE, text('body')), 2), HARDLINE, text('}')),
    );
    expect(render(doc)).toBe('{\n  body\n}');
  });

  it('nested indent accumulates', () => {
    const doc = concat(
      text('a'),
      indent(concat(HARDLINE, text('b'), indent(concat(HARDLINE, text('c')), 4)), 4),
    );
    expect(render(doc)).toBe('a\n    b\n        c');
  });

  it('align targets the current column', () => {
    // Align hangs under wherever the line has got to, unlike Indent.
    const doc = concat(text('call('), alignTo(concat(text('a'), HARDLINE, text('b'))), text(')'));
    expect(render(doc)).toBe('call(a\n     b)');
  });

  it('align offset is relative to the current column', () => {
    const doc = concat(text('ab'), alignTo(concat(text('x'), HARDLINE, text('y')), 2));
    expect(render(doc)).toBe('abx\n    y');
  });

  it('align inside indent wins for its subtree', () => {
    const doc = indent(
      concat(HARDLINE, text('f('), alignTo(concat(text('1'), HARDLINE, text('2')))),
      4,
    );
    expect(render(doc)).toBe('\n    f(1\n      2');
  });

  it('indent inside align adds to it', () => {
    const doc = concat(
      text('f('),
      alignTo(concat(text('1'), indent(concat(HARDLINE, text('2')), 4))),
      text(')'),
    );
    expect(render(doc)).toBe('f(1\n      2)');
  });

  it('useTabs indents with tabs but aligns with spaces', () => {
    const doc = concat(
      text('a'),
      indent(
        concat(HARDLINE, text('f('), alignTo(concat(text('1'), HARDLINE, text('2')))),
        4,
      ),
    );
    const got = render(doc, { useTabs: true, tabWidth: 4 });
    const lines = got.split('\n');
    // indentation should use a tab
    expect(lines[1].startsWith('\t')).toBe(true);
    // The alignment column (6) is past the tab's 4, so the remainder is spaces.
    expect(lines[2]).toBe('\t  2');
  });
});

// --------------------------------------------------------------------------
// IfBreak
// --------------------------------------------------------------------------

describe('IfBreak', () => {
  const make = (): Layout => {
    // A trailing comma that exists only in the exploded form.
    const items = join(concat(text(','), LINE), [text('aa'), text('bb')]);
    return group(
      concat(
        text('('),
        indent(concat(SOFTLINE, items, new IfBreak(text(','))), 4),
        SOFTLINE,
        text(')'),
      ),
    );
  };

  it('flat state omits the trailing comma', () => {
    expect(render(make(), { printWidth: 40 })).toBe('(aa, bb)');
  });

  it('broken state emits it', () => {
    expect(render(make(), { printWidth: 6 })).toBe('(\n    aa,\n    bb,\n)');
  });

  it('groupId consults a named group, not the enclosing one', () => {
    const named = new Group(concat(text('x'), LINE, text('y')), true, 'outer');
    const doc = concat(named, text('|'), new IfBreak(text('B'), text('F'), 'outer'));
    expect(render(doc, { printWidth: 200 })).toBe('x\ny|B');
  });

  it('unknown groupId reads as flat', () => {
    const doc = new IfBreak(text('B'), text('F'), 'never-defined');
    expect(render(doc)).toBe('F');
  });

  it('a hardline in breakContents does not make its own condition true', () => {
    // Otherwise IfBreak would be self-fulfilling and therefore useless.
    const g = group(concat(text('a'), LINE, new IfBreak(HARDLINE, text('!'))));
    expect(propagateBreaks(g).get(g)).toBe(false);
    expect(render(g, { printWidth: 200 })).toBe('a !');
  });
});

// --------------------------------------------------------------------------
// Fill
// --------------------------------------------------------------------------

describe('Fill', () => {
  const items = (...names: string[]): Layout =>
    fillWith(
      concat(text(','), LINE),
      names.map((n) => text(n)),
    );

  it('packs greedily rather than one per line', () => {
    const doc = items('aa', 'bb', 'cc', 'dd', 'ee');
    // Flat is "aa, bb, cc, dd, ee" (18). At 10 columns it should pack.
    expect(render(doc, { printWidth: 10 })).toBe('aa, bb,\ncc, dd, ee');
  });

  it('everything on one line when it fits', () => {
    expect(render(items('aa', 'bb', 'cc'), { printWidth: 40 })).toBe('aa, bb, cc');
  });

  it('separator width is charged to the line it ends', () => {
    // `aaa` plus `,` is exactly 4, so at width 4 it may be packed; at 3 not.
    const doc = items('aaa', 'bbb');
    expect(longestLine(render(doc, { printWidth: 4 }))).toBeLessThanOrEqual(4);
  });

  it('single item fill', () => {
    expect(render(fillWith(concat(text(','), LINE), [text('only')]))).toBe('only');
  });

  it('empty fill', () => {
    expect(render(new Fill([]))).toBe('');
  });

  it('fill never exceeds the width it was given', () => {
    const doc = items(...Array.from({ length: 20 }, (_, i) => `item${i}`));
    for (const width of [8, 12, 20, 33, 60]) {
      const longest = longestLine(render(doc, { printWidth: width }));
      expect(longest, `width=${width} produced a ${longest}-column line`).toBeLessThanOrEqual(width);
    }
  });
});

// --------------------------------------------------------------------------
// Verbatim
// --------------------------------------------------------------------------

describe('Verbatim', () => {
  it('bytes are preserved including interior indentation', () => {
    const payload = '  line one\n      line two\n';
    expect(render(new Verbatim(payload))).toContain(payload);
  });

  it('forces enclosing groups broken', () => {
    const g = group(concat(text('a'), LINE, new Verbatim('x')));
    expect(propagateBreaks(g).get(g)).toBe(true);
  });

  it('is exempt from width accounting while being measured', () => {
    // A Verbatim forces its enclosing groups broken, so its width can reach a
    // fit decision only through a mustBeFlat measurement -- a Fill item.
    const longPayload = 'z'.repeat(500);
    const doc = fillWith(concat(text(','), LINE), [
      new Verbatim(longPayload),
      text('aa'),
      text('bb'),
    ]);
    const got = render(doc, { printWidth: 20 });
    expect(got.startsWith(longPayload + ', aa'), JSON.stringify(got.slice(-40))).toBe(true);
  });

  it('a payload does not leak into the next line', () => {
    const longPayload = 'z'.repeat(500);
    const doc = concat(
      new Verbatim(longPayload),
      HARDLINE,
      group(concat(text('a'), LINE, text('b'))),
    );
    expect(render(doc, { printWidth: 20 }).endsWith('\na b')).toBe(true);
  });

  it('column tracking resumes after a multiline payload', () => {
    const doc = concat(
      new Verbatim('aa\nbbbb'),
      alignTo(concat(text('!'), HARDLINE, text('?'))),
    );
    // Align targets the column where it is *entered* -- 4, after "bbbb".
    expect(render(doc)).toBe('aa\nbbbb!\n    ?');
  });
});

// --------------------------------------------------------------------------
// Whitespace hygiene
// --------------------------------------------------------------------------

describe('whitespace hygiene', () => {
  it('no trailing whitespace on a line that ends up empty', () => {
    const doc = indent(concat(HARDLINE, HARDLINE, text('x')), 4);
    const got = render(doc);
    expect(got).toBe('\n\n    x');
    expect(got.split('\n').some((l) => l !== l.trimEnd())).toBe(false);
  });

  it('blank lines before a hard break', () => {
    const doc = concat(text('a'), new HardLine(2), text('b'));
    expect(render(doc)).toBe('a\n\n\nb');
  });

  it('output never ends in trailing whitespace', () => {
    const doc = concat(text('a'), indent(HARDLINE, 8));
    expect(render(doc)).toBe('a\n');
  });

  it('rendering is pure', () => {
    // Rendering twice gives the same answer -- no state leaks between calls.
    const doc = brackets(
      fillWith(
        concat(text(','), LINE),
        Array.from({ length: 12 }, (_, i) => text(`n${i}`)),
      ),
    );
    expect(render(doc, { printWidth: 21 })).toBe(render(doc, { printWidth: 21 }));
  });

  it('shared subtree is laid out consistently', () => {
    const shared = group(concat(text('['), SOFTLINE, text('shared'), SOFTLINE, text(']')));
    const doc = concat(shared, text(' '), shared);
    expect(render(doc, { printWidth: 200 })).toBe('[shared] [shared]');
  });
});

// --------------------------------------------------------------------------
// Node hygiene
// --------------------------------------------------------------------------

describe('node hygiene', () => {
  it('Text rejects newlines', () => {
    expect(() => new Text('a\nb')).toThrow(/must not contain a newline/);
  });

  it('concat flattens and drops empties', () => {
    const doc = concat(text('a'), concat(EMPTY, text('b')), EMPTY, [text('c')]);
    expect(render(doc)).toBe('abc');
    // pssfmt: `not isinstance(doc.parts[0], Text) or doc.parts[0].value == "a"`
    const parts = (doc as { parts: readonly Layout[] }).parts;
    const first = parts[0];
    expect(!(first instanceof Text) || first.value === 'a').toBe(true);
  });

  it('concat of nothing is empty', () => {
    expect(render(concat())).toBe('');
  });

  it('unknown node is rejected rather than ignored', () => {
    class Bogus {}
    expect(() => render(new Bogus() as unknown as Layout)).toThrow(TypeError);
    expect(() => render(new Bogus() as unknown as Layout)).toThrow(/unknown Layout node/);

    expect(() => concat(text('a'), new Bogus() as unknown as Layout)).toThrow(TypeError);
    expect(() => concat(text('a'), new Bogus() as unknown as Layout)).toThrow(
      /not a Layout node/,
    );
  });

  it('deep nesting does not recurse', () => {
    // A formatter that overflows the stack on a big file is not usable.
    let doc: Layout = text('leaf');
    for (let i = 0; i < 5000; i++) {
      doc = group(indent(concat(SOFTLINE, doc), 0));
    }
    expect(render(doc, { printWidth: 100 })).toBe('leaf');
  });
});
