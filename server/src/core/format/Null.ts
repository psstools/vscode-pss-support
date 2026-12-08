/**
 * The null formatter: the proof of safety (`formatter.md` section 9 item 2).
 *
 * Ported from pssfmt `null.py`. Walks the concrete syntax tree and emits every
 * token with the author's original spacing, making no style decision at all.
 * Its output must equal its input for every file in the corpus. A real
 * formatter is this walk with the spacing decisions replaced; if the walk
 * cannot reach every character, no style rule will save the output.
 *
 * Tokens the tree does not reach: error recovery can drop a token rather than
 * put it in an error node, and an unlexable character was never in the
 * grammar. So the emitter keeps a cursor over the token stream and flushes
 * whatever the walk stepped past -- byte-exact by construction -- and reports
 * those tokens in `skipped`, because a file that needs them is a finding.
 */

import { parse, type Cst, type CstApi, type CstNode } from './Cst.js';
import { DEFAULT_MAX_BLANK_LINES, TriviaMap } from './Trivia.js';

/** The formatted text plus what the walk learned on the way. */
export class NullResult {
  constructor(
    /** The output. For the null formatter this equals the input. */
    readonly text: string,
    /** The parse, kept so a caller does not have to parse twice. */
    readonly tree: Cst,
    /** The trivia map built from `tree.tokens`. */
    readonly trivia: TriviaMap,
    /** Stream indices of code tokens the walk never visited, in order. Non-empty is a finding. */
    readonly skipped: readonly number[] = [],
  ) {
    Object.freeze(this);
  }

  get numSyntaxErrors(): number {
    return this.tree.numSyntaxErrors;
  }
}

/** Parses `src` and re-emits it unchanged. */
export function formatNull(api: CstApi, src: string, maxBlankLines: number = DEFAULT_MAX_BLANK_LINES): NullResult {
  return emitNull(parse(api, src), maxBlankLines);
}

/** The walk itself, over an already-parsed tree. */
export function emitNull(tree: Cst, maxBlankLines: number = DEFAULT_MAX_BLANK_LINES): NullResult {
  const trivia = new TriviaMap(tree.tokens, maxBlankLines);
  const out: string[] = [];
  const skipped: number[] = [];

  // The cursor is a position in `code`, not a token index, so "everything up
  // to here" is a range rather than a search.
  const code = trivia.codeIndices;
  let cursor = 0;

  const emit = (pos: number): void => {
    const entry = trivia.of(code[pos]);
    for (const tok of entry.rawLeading) out.push(tok.text);
    out.push(entry.token!.text);
    for (const tok of entry.rawTrailing) out.push(tok.text);
  };

  const order = new Map<number, number>();
  code.forEach((idx, pos) => order.set(idx, pos));

  for (const node of terminals(tree.root)) {
    const pos = order.get(node.tokenIndex);
    if (pos === undefined) {
      // A terminal with no token: error recovery inserts these for a token it
      // expected and did not find. Nothing in the file to emit.
      continue;
    }
    if (pos < cursor) {
      // The tree is supposed to be in source order; silently reordering the
      // user's file is the worst possible response if it ever is not.
      throw new Error(`CST terminals are out of source order at token index ${node.tokenIndex}`);
    }
    while (cursor < pos) {
      skipped.push(code[cursor]);
      emit(cursor++);
    }
    emit(cursor++);
  }

  while (cursor < code.length) {
    skipped.push(code[cursor]);
    emit(cursor++);
  }

  // Comments and whitespace after the last code token belong to nobody.
  // Forgetting them truncates the file.
  for (const tok of trivia.eof.rawLeading) out.push(tok.text);

  return new NullResult(out.join(''), tree, trivia, Object.freeze(skipped));
}

/** The terminal nodes of `node`, in source order. */
function* terminals(node: CstNode | null): IterableIterator<CstNode> {
  if (node === null) return;
  for (const cur of node.walk()) {
    if (!cur.isRule) yield cur;
  }
}
