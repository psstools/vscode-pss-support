// Not ported from tests/trivia/*.py: none skipped (all 48 tests ported; `in`/KeyError/`code_indices.index` map to has()/Error/positionOf()).
import { describe, it, expect } from 'vitest';

import { parse, tokenize, type CstApi, type Token } from '../../../src/core/format/Cst.js';
import { Comment, DEFAULT_MAX_BLANK_LINES, Trivia, TriviaMap } from '../../../src/core/format/Trivia.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from './devParser.js';

/** `T-3` -- section 3.1 comment attachment (ported from pssfmt `tests/trivia/`). */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const tmap = (src: string, maxBlankLines?: number): TriviaMap =>
  new TriviaMap(tokenize(api, src), maxBlankLines);

const texts = (comments: readonly Comment[]): string[] => comments.map((c) => c.text);

/** The trivia of the `nth` code token whose text is `text`. */
function byText(tm: TriviaMap, text: string, nth = 0): Trivia {
  let seen = 0;
  for (const trivia of tm) {
    if (trivia.token !== null && trivia.token.text === text) {
      if (seen === nth) return trivia;
      seen++;
    }
  }
  throw new Error(`no code token ${JSON.stringify(text)} (occurrence ${nth}) in the stream`);
}

const second = (tm: TriviaMap, text: string): Trivia => byText(tm, text, 1);

function indexOf(tm: TriviaMap, text: string, nth = 0): number {
  let seen = 0;
  for (const tok of tm.stream) {
    if (tok.text === text && !tok.isTrivia) {
      if (seen === nth) return tok.index;
      seen++;
    }
  }
  throw new Error(`no ${JSON.stringify(text)} (occurrence ${nth})`);
}

const first = (tm: TriviaMap): Trivia => tm[Symbol.iterator]().next().value as Trivia;

/** Every token the map accounts for, in the order it accounts for them. */
function walkPartition(tm: TriviaMap): Token[] {
  const out: Token[] = [];
  for (const trivia of tm) {
    out.push(...trivia.rawLeading);
    if (trivia.token !== null) out.push(trivia.token);
    out.push(...trivia.rawTrailing);
  }
  return out;
}

function assertPartitionsTheStream(tm: TriviaMap): void {
  const seen = walkPartition(tm);
  expect(seen.map((t) => t.index)).toEqual([...Array(tm.stream.length).keys()]);
  expect(seen.map((t) => t.text).join('')).toBe(tm.stream.text);
}

suite(title('trivia: attachment'), () => {
  it('a same-line comment trails the preceding token', () => {
    const tm = tmap('int x; // why\nint y;\n');
    expect(texts(byText(tm, ';').trailing)).toEqual(['// why\n']);
    expect(byText(tm, 'int', 1).leading).toEqual([]);
  });

  it('a comment on its own line leads the next token', () => {
    const tm = tmap('// why\nint x;\n');
    expect(texts(byText(tm, 'int').leading)).toEqual(['// why\n']);
    expect(texts(byText(tm, 'int').trailing)).toEqual([]);
  });

  it('a block comment between tokens on one line trails backwards', () => {
    const tm = tmap('f(/* name */ x);');
    expect(texts(byText(tm, '(').trailing)).toEqual(['/* name */']);
    expect(byText(tm, 'x').leading).toEqual([]);
  });

  it('commentBefore finds it on either side', () => {
    const tm = tmap('f(/* name */ x);');
    const x = [...tm.stream].find((t) => t.text === 'x')!;
    expect(texts(tm.commentBefore(x))).toEqual(['/* name */']);
  });

  it("commentBefore prefers the token's own leading block", () => {
    const tm = tmap('int x; // trailing\n// leading\nint y;\n');
    const y = [...tm.stream].filter((t) => t.text === 'int')[1];
    expect(texts(tm.commentBefore(y))).toEqual(['// leading\n']);
  });

  it('the first comment in a file leads even with no newline before it', () => {
    const tm = tmap('/* head */ component c { }');
    expect(texts(byText(tm, 'component').leading)).toEqual(['/* head */']);
  });

  it('a trailing block ends at the first own-line comment', () => {
    const tm = tmap('int x; // a\n/* b */ /* c */ int y;\n');
    expect(texts(byText(tm, ';').trailing)).toEqual(['// a\n']);
    expect(texts(byText(tm, 'int', 1).leading)).toEqual(['/* b */', '/* c */']);
  });

  it('several comments on one line all trail', () => {
    const tm = tmap('int x; /* a */ /* b */\nint y;\n');
    expect(texts(byText(tm, ';').trailing)).toEqual(['/* a */', '/* b */']);
  });

  it('a multi-line block comment ends the line it ends on', () => {
    const tm = tmap('int x; /* a\nb */ int y;\n');
    expect(texts(byText(tm, ';').trailing)).toEqual(['/* a\nb */']);
    expect(byText(tm, 'int', 1).leading).toEqual([]);
  });

  it('a comment after a line comment never trails it', () => {
    const tm = tmap('int x; // a\n/* b */ int y;\n');
    expect(texts(byText(tm, ';').trailing)).toEqual(['// a\n']);
    expect(texts(byText(tm, 'int', 1).leading)).toEqual(['/* b */']);
  });

  it('ownLine distinguishes placement', () => {
    const tm = tmap('int x; // trailing\n// own line\nint y;\n');
    expect(byText(tm, ';').trailing[0].ownLine).toBe(false);
    expect(byText(tm, 'int', 1).leading[0].ownLine).toBe(true);
  });

  it.each([
    ['// a\nint x;', false],
    ['/* a */\nint x;', true],
  ])('isBlock distinguishes the two comment forms: %j', (src, expected) => {
    expect(byText(tmap(src), 'int').leading[0].isBlock).toBe(expected);
  });

  it('lookup by token and by index agree', () => {
    const tm = tmap('int x;\n');
    const tok = [...tm.stream].find((t) => t.text === 'x')!;
    expect(tm.of(tok)).toBe(tm.of(tok.index));
  });

  it('lookup of a trivia token is an error, not an empty answer', () => {
    const tm = tmap('int x;\n');
    const ws = [...tm.stream].find((t) => t.isTrivia)!;
    expect(tm.has(ws)).toBe(false);
    expect(() => tm.of(ws)).toThrow(/not a default-channel token/);
  });

  it('iteration is source order and ends with the EOF entry', () => {
    const tm = tmap('int x;\n');
    const seen = [...tm];
    expect(seen.slice(0, -1).map((t) => t.token!.text)).toEqual(['int', 'x', ';']);
    expect(seen[seen.length - 1]).toBe(tm.eof);
    expect(seen[seen.length - 1].isDangling).toBe(true);
  });

  it('maxBlankLines must be non-negative', () => {
    expect(() => tmap('int x;', -1)).toThrow('max_blank_lines must be >= 0');
  });

  it('reports UTF-16 offsets past a non-BMP character in a comment', () => {
    const src = 'int x; // \u{1F600} smile\nint y;\n';
    const tm = tmap(src);
    const comment = byText(tm, ';').trailing[0].token;
    expect(comment.text).toBe('// \u{1F600} smile\n');
    expect(src.slice(comment.start, comment.end)).toBe(comment.text);
    expect(comment.end - comment.start).toBe(comment.text.length);
    const y = [...tm.stream].find((t) => t.text === 'y')!;
    expect(y.start).toBe(src.indexOf('y'));
    for (const t of tm.stream) expect(src.slice(t.start, t.end)).toBe(t.text);
  });
});

suite(title('trivia: blank lines'), () => {
  it.each([
    [' ', 0],
    ['\n', 0],
    ['\n\n', 1],
    ['\n\n\n', 1],
    ['\n\n\n\n\n', 1],
  ])('blank lines are counted then clamped: %j', (gap, expected) => {
    expect(second(tmap(`int x;${gap}int y;\n`), 'int').blankLinesBefore).toBe(expected);
  });

  it.each([
    ['\n', 0],
    ['\n\n', 1],
    ['\n\n\n\n', 3],
  ])('the unclamped count is kept too: %j', (gap, expected) => {
    expect(second(tmap(`int x;${gap}int y;\n`), 'int').rawBlankLinesBefore).toBe(expected);
  });

  it('the clamp is configurable', () => {
    const src = 'int x;\n\n\n\n\nint y;\n';
    expect(second(tmap(src, 2), 'int').blankLinesBefore).toBe(2);
    expect(second(tmap(src, 0), 'int').blankLinesBefore).toBe(0);
  });

  it('the default clamp is one', () => {
    expect(DEFAULT_MAX_BLANK_LINES).toBe(1);
  });

  it('the count sits in front of the leading block, not the token', () => {
    const trivia = second(tmap('int x;\n\n\n// note\nint y;\n'), 'int');
    expect(trivia.blankLinesBefore).toBe(1);
    expect(trivia.leading[0].blankLinesBefore).toBe(1);
  });

  it('a line comment supplies its own newline', () => {
    expect(second(tmap('int x; // a\n\nint y;\n'), 'int').blankLinesBefore).toBe(1);
  });

  it('a line comment directly followed by code leaves no blank line', () => {
    expect(second(tmap('int x; // a\nint y;\n'), 'int').blankLinesBefore).toBe(0);
  });

  it('blank lines between two leading comments', () => {
    const lead = second(tmap('int x;\n// a\n\n// b\nint y;\n'), 'int').leading;
    expect(lead.map((c) => c.blankLinesBefore)).toEqual([0, 1]);
  });

  it('a multi-line block comment does not count its own newlines', () => {
    const trivia = second(tmap('int x;\n/* a\n\n\nb */\nint y;\n'), 'int');
    expect(trivia.blankLinesBefore).toBe(0);
    expect(trivia.leading[0].blankLinesBefore).toBe(0);
  });

  it('blank lines at the start of a file are all blank', () => {
    const f = first(tmap('\n\n\ncomponent c { }\n'));
    expect(f.token!.text).toBe('component');
    expect(f.rawBlankLinesBefore).toBe(3);
    expect(f.blankLinesBefore).toBe(1);
  });

  it('a leading comment at the top of a file counts the same way', () => {
    const f = first(tmap('\n\n// note\ncomponent c { }\n'));
    expect(f.rawBlankLinesBefore).toBe(2);
    expect(f.leading[0].blankLinesBefore).toBe(1);
  });

  it('a file that starts with code has no blank lines before it', () => {
    expect(first(tmap('component c { }\n')).rawBlankLinesBefore).toBe(0);
  });
});

suite(title('trivia: dangling'), () => {
  it('a trailing comment at end of file dangles', () => {
    const tm = tmap('component c { }\n// afterthought\n');
    expect(texts(tm.eof.leading)).toEqual(['// afterthought\n']);
    expect(tm.eof.isDangling).toBe(true);
    expect(tm.eof.token).toBeNull();
  });

  it("a comment on the last code token's line still trails it", () => {
    const tm = tmap('component c { } // done\n');
    expect(tm.eof.leading).toEqual([]);
    expect(texts(tm.of(indexOf(tm, '}')).trailing)).toEqual(['// done\n']);
  });

  it('a file of nothing but comments dangles entirely', () => {
    const tm = tmap('// a\n// b\n');
    expect(texts(tm.eof.leading)).toEqual(['// a\n', '// b\n']);
    expect(tm.codeIndices).toEqual([]);
  });

  it('an empty file has an empty EOF entry', () => {
    const tm = tmap('');
    expect(tm.eof.leading).toEqual([]);
    expect(tm.eof.isDangling).toBe(true);
    expect(tm.eof.hasComments).toBe(false);
  });

  it('trailing whitespace after the last token is kept raw', () => {
    const tm = tmap('component c { }\n\n');
    expect(tm.eof.rawLeading.map((t) => t.text).join('')).toBe('\n\n');
  });

  it('a comment alone in a block is reported as dangling', () => {
    const tm = tmap('component c { /* nothing else */ }');
    expect(texts(tm.danglingBetween(indexOf(tm, '{'), indexOf(tm, '}'))!)).toEqual(['/* nothing else */']);
  });

  it('an own-line comment alone in a block dangles too', () => {
    const tm = tmap('component c {\n    // nothing else\n}\n');
    expect(texts(tm.danglingBetween(indexOf(tm, '{'), indexOf(tm, '}'))!)).toEqual(['// nothing else\n']);
  });

  it('a block with code in it has nothing dangling', () => {
    const tm = tmap('component c { /* a */ int x; }');
    expect(tm.danglingBetween(indexOf(tm, '{'), indexOf(tm, '}'))).toBeNull();
  });

  it('null and empty are different answers', () => {
    let tm = tmap('component c { }');
    expect(tm.danglingBetween(indexOf(tm, '{'), indexOf(tm, '}'))).toEqual([]);
    tm = tmap('component c { int x; }');
    expect(tm.danglingBetween(indexOf(tm, '{'), indexOf(tm, '}'))).toBeNull();
  });

  it('an inverted or degenerate range is not the empty-body case', () => {
    const tm = tmap('component c { }');
    expect(tm.danglingBetween(indexOf(tm, '}'), indexOf(tm, '{'))).toBeNull();
    expect(tm.danglingBetween(indexOf(tm, '{'), indexOf(tm, '{'))).toBeNull();
  });

  it("the query works from a CST node's span", () => {
    const tree = parse(api, 'component c {\n    // nothing else\n}\n');
    const node = [...tree.root!.walk()].find((n) => n.ruleName === 'component_declaration')!;
    const tm = new TriviaMap(tree.tokens);
    const inner = tm.danglingBetween(indexOf(tm, '{'), indexOf(tm, '}'));
    expect(node.startToken).toBeLessThanOrEqual(indexOf(tm, '{'));
    expect(indexOf(tm, '{')).toBeLessThanOrEqual(node.stopToken);
    expect(texts(inner!)).toEqual(['// nothing else\n']);
  });
});

const SOURCES: Record<string, string> = {
  empty: '',
  'whitespace only': '\n\n   \n',
  'no trailing newline': 'component c { }',
  crlf: 'component c {\r\n    int x;\r\n}\r\n',
  'lone cr': 'component c {\r    int x;\r}\r',
  tabs: 'component c {\n\tint x;\n}\n',
  'comments only': '// a\n/* b */\n',
  'leading and trailing comments': '// head\ncomponent c { } // tail\n// foot\n',
  'byte order mark': '\ufeffcomponent c { }\n',
  'unlexable character': 'component c { } $ component d { }\n',
  'unterminated block comment': '/* a\ncomponent c { }\n',
  'unterminated string': 'component c { string s = "oops;\n}\n',
  'nested-looking block comment': '/* a /* b */ c */\ncomponent c { }\n',
  'triple quoted': 'component c { exec body C = """\n  not // pss at all /*\n"""; }\n',
  'escaped identifier': 'component \\c-d { }\n',
  unicode: '// caf\u00e9 \u2014 \u65e5\u672c\u8a9e\ncomponent c { }\n',
  'syntax error': 'component c { this is not pss }',
};
const CASES = Object.entries(SOURCES);

suite(title('trivia: partition'), () => {
  it.each(CASES)('the map partitions the stream: %s', (_name, src) => {
    assertPartitionsTheStream(tmap(src));
  });

  it.each(CASES)('the map reproduces the source: %s', (_name, src) => {
    const out: string[] = [];
    for (const trivia of tmap(src)) {
      out.push(...trivia.rawLeading.map((t) => t.text));
      if (trivia.token !== null) out.push(trivia.token.text);
      out.push(...trivia.rawTrailing.map((t) => t.text));
    }
    expect(out.join('')).toBe(src);
  });

  it.each(CASES)('the clamp never affects the partition: %s', (_name, src) => {
    const a = [...tmap(src, 0)];
    const b = [...tmap(src, 99)];
    expect(a.length).toBe(b.length);
    a.forEach((x, i) => {
      expect(x.rawLeading.map((t) => t.index)).toEqual(b[i].rawLeading.map((t) => t.index));
      expect(x.rawTrailing.map((t) => t.index)).toEqual(b[i].rawTrailing.map((t) => t.index));
    });
  });

  it('every comment in the stream is attached exactly once', () => {
    const tm = tmap('// a\nint x; // b\n/* c */ int y; /* d */\n// e\n');
    const attached: number[] = [];
    for (const trivia of tm) {
      attached.push(...trivia.leading.map((c) => c.token.index));
      attached.push(...trivia.trailing.map((c) => c.token.index));
    }
    const inStream = [...tm.stream].filter((t) => t.isComment).map((t) => t.index);
    expect([...attached].sort((p, q) => p - q)).toEqual(inStream);
    expect(new Set(attached).size).toBe(attached.length);
  });

  it('an error token is carried in the raw runs', () => {
    const tm = tmap('component c { } $ int x;\n');
    const raw = [...tm].flatMap((t) => [...t.rawLeading, ...t.rawTrailing]);
    expect(raw.filter((t) => t.isError).map((t) => t.text)).toEqual(['$']);
  });
});

suite(title('trivia: code positions'), () => {
  const SRC = 'component c { // note\n    int a; /* x */ int b;\n}\n';

  it('codeIndices is built once', () => {
    const tm = tmap(SRC);
    expect(tm.codeIndices).toBe(tm.codeIndices);
  });

  it('positionOf agrees with a scan', () => {
    const tm = tmap(SRC);
    const code = tm.codeIndices;
    expect([...code]).toEqual([...code].sort((p, q) => p - q));
    code.forEach((idx, pos) => {
      expect(tm.positionOf(idx)).toBe(pos);
      expect(code.indexOf(idx)).toBe(pos);
    });
  });

  it('a trivia token is not found', () => {
    const tm = tmap(SRC);
    const trivia = [...tm.stream].filter((t) => t.isTrivia).map((t) => t.index);
    expect(trivia.length).toBeGreaterThan(0);
    for (const idx of trivia) {
      expect(() => tm.positionOf(idx)).toThrow('is not a code token');
    }
  });
});
