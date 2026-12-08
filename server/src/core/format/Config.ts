/**
 * `P4-2` -- turning an option table into a `Style`.
 *
 * Ported from pssfmt `config.py` (`style_from_table` and the schema behind
 * it). The input is an already-parsed plain object -- the body of a `.pssfmt`
 * file or a `[tool.pssfmt]` table; reading and discovering those files is not
 * ported here.
 *
 * ## What is exposed is not what is implemented
 *
 * Every key in PLAN.md section 6.7 is recognised, and that is not the same as
 * every key working. `style`, `extends` and `overrides` describe behaviour this
 * version does not have and are recognised and **refused**; `brace_style` is
 * accepted only at its default (`attach`). A recognised option that silently
 * does nothing is the worst of the available behaviours: the user has written
 * down an intention, the tool has accepted it, and the output disagrees with
 * both. An unknown-key error reads as a typo; a refusal says what the key means
 * and that this version cannot honour it.
 */

import { AlignMode, GroupBoundary } from './layout/align.js';
import {
  BraceMode,
  DEFAULT_STYLE,
  LineEnding,
  PackMode,
  SemicolonMode,
  Style,
  type StyleInit,
} from './Style.js';

/**
 * A configuration that cannot be used.
 *
 * Carries the path so the message can name it. A broken `.pssfmt` is a broken
 * toolchain, not an unformatted file: callers must not treat it as "needs
 * formatting".
 */
export class ConfigError extends Error {
  constructor(
    readonly path: string,
    readonly detail: string,
  ) {
    super(`${path}: ${detail}`);
    this.name = 'ConfigError';
  }
}

/**
 * The `version` pin (`P4-12`). A file written for a later pssfmt may rely on
 * defaults this one does not have, and formatting it under the old ones is
 * exactly what the pin exists to prevent.
 */
export const SUPPORTED_VERSION = 1;

type Parse = (value: unknown, path: string) => unknown;

/**
 * One recognised configuration key.
 *
 * `field` is the `Style` field it sets, or `null` for a key that is recognised
 * and refused. Keeping refused keys in the same table as working ones is what
 * makes a typo of `extends` suggest `extends` rather than the nearest
 * *implemented* key.
 */
export interface Option {
  readonly name: string;
  readonly field: keyof StyleInit | null;
  readonly parse: Parse;
  readonly summary: string;
}

function reject(path: string, key: string, message: string): ConfigError {
  return new ConfigError(path, `${key}: ${message}`);
}

function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A value in a message, named by kind rather than dumped. */
function describe(value: unknown): string {
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'string') {
    return pyRepr(value);
  }
  if (Array.isArray(value)) {
    return 'a list';
  }
  if (isTable(value)) {
    return 'a table';
  }
  return String(value);
}

/** Python's `repr` of a string, so messages read as pssfmt's do. */
function pyRepr(s: string): string {
  return s.includes("'") && !s.includes('"') ? `"${s}"` : `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function alternatives(allowed: readonly string[]): string {
  return allowed.map((v) => `\`${v}\``).join(', ');
}

function suggestion(value: string, allowed: readonly string[]): string {
  const near = closeMatch(value, allowed);
  return near !== null ? `; did you mean \`${near}\`?` : '';
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function integer(key: string, minimum: number): Parse {
  return (value, path) => {
    // TOML has real booleans, so `print_width = true` must not resolve to 1.
    if (!isInteger(value)) {
      throw reject(path, key, `expected an integer, got ${describe(value)}`);
    }
    if (value < minimum) {
      throw reject(path, key, `must be ${minimum} or greater, got ${value}`);
    }
    return value;
  };
}

function boolean(key: string): Parse {
  return (value, path) => {
    if (typeof value !== 'boolean') {
      throw reject(path, key, `expected true or false, got ${describe(value)}`);
    }
    return value;
  };
}

/**
 * A value from `members`, with the nearest one suggested on a miss.
 *
 * `unimplemented` names members that are spelled correctly and do not work,
 * mapping each to what to say about it: "did you mean `attach`?" is a wrong
 * answer to somebody who typed `break` and meant it.
 */
function choice(key: string, members: Record<string, string>, unimplemented: Record<string, string> = {}): Parse {
  const allowed = Object.values(members);
  return (value, path) => {
    if (typeof value !== 'string') {
      throw reject(path, key, `expected one of ${alternatives(allowed)}, got ${describe(value)}`);
    }
    if (Object.prototype.hasOwnProperty.call(unimplemented, value)) {
      throw reject(path, key, unimplemented[value]);
    }
    if (!allowed.includes(value)) {
      throw reject(path, key, `${pyRepr(value)} is not one of ${alternatives(allowed)}${suggestion(value, allowed)}`);
    }
    return value;
  };
}

function version(value: unknown, path: string): null {
  if (!isInteger(value)) {
    throw reject(path, 'version', `expected an integer, got ${describe(value)}`);
  }
  if (value !== SUPPORTED_VERSION) {
    throw reject(
      path,
      'version',
      `this pssfmt understands version ${SUPPORTED_VERSION}, not ${value}. A later version may change what ` +
        'the other keys mean, so the file is refused rather than read under the old meanings',
    );
  }
  return null;
}

function namedStyle(value: unknown, path: string): null {
  if (value !== 'pss') {
    throw reject(
      path,
      'style',
      'the only base style in this version is `pss`; named and installable base styles are not implemented yet',
    );
  }
  return null;
}

function unimplementedKey(key: string, what: string): Parse {
  return (_value, path) => {
    throw reject(path, key, `${what} is not implemented in this version`);
  };
}

/** Every key section 6.7 names, in the order that section lists them. */
export const OPTIONS: readonly Option[] = Object.freeze([
  { name: 'version', field: null, parse: version, summary: 'the default-semantics pin' },
  { name: 'style', field: null, parse: namedStyle, summary: 'the named base style to build on' },
  {
    name: 'extends',
    field: null,
    parse: unimplementedKey('extends', 'inheriting from another config file'),
    summary: 'a config file or package to inherit from',
  },

  {
    name: 'print_width',
    field: 'printWidth',
    parse: integer('print_width', 1),
    summary: 'the column the layout engine tries to stay inside',
  },
  {
    name: 'indent_width',
    field: 'indentWidth',
    parse: integer('indent_width', 0),
    summary: 'columns per level of nesting',
  },
  {
    name: 'continuation_indent',
    field: 'continuationIndent',
    parse: integer('continuation_indent', 0),
    summary: 'columns for a line continued from the one above',
  },
  { name: 'use_tabs', field: 'useTabs', parse: boolean('use_tabs'), summary: 'indent with tabs instead of spaces' },
  {
    name: 'brace_style',
    field: 'braceStyle',
    parse: choice('brace_style', BraceMode, {
      break:
        '`break` (Allman) is not implemented in this version; declarations are always written with the ' +
        'brace on the header line',
    }),
    summary: 'where `{` goes',
  },
  {
    name: 'max_blank_lines',
    field: 'maxBlankLines',
    parse: integer('max_blank_lines', 0),
    summary: 'consecutive blank lines kept between members',
  },
  {
    name: 'insert_final_newline',
    field: 'insertFinalNewline',
    parse: boolean('insert_final_newline'),
    summary: 'end the file with a newline',
  },
  {
    name: 'line_ending',
    field: 'lineEnding',
    parse: choice('line_ending', LineEnding),
    summary: 'the line terminator to emit',
  },
  {
    name: 'optional_semicolon',
    field: 'optionalSemicolon',
    parse: choice('optional_semicolon', SemicolonMode),
    summary: 'what to do with a `;` PSS does not require',
  },

  {
    name: 'spaces_before_trailing_comment',
    field: 'spacesBeforeTrailingComment',
    parse: integer('spaces_before_trailing_comment', 1),
    summary: 'the minimum columns before a trailing `// comment`',
  },

  {
    name: 'pack_arguments',
    field: 'packArguments',
    parse: choice('pack_arguments', PackMode),
    summary: 'how a list that does not fit distributes its items',
  },
  {
    name: 'align_after_open_bracket',
    field: 'alignAfterOpenBracket',
    parse: boolean('align_after_open_bracket'),
    summary: "line a broken list's items up under the open bracket",
  },

  {
    name: 'alignment',
    field: 'alignment',
    parse: choice('alignment', AlignMode),
    summary: 'how columns within a group of lines are aligned',
  },
  {
    name: 'alignment_group_boundary',
    field: 'alignmentGroupBoundary',
    parse: choice('alignment_group_boundary', GroupBoundary),
    summary: 'what ends a run of lines that align together',
  },

  {
    name: 'overrides',
    field: null,
    parse: unimplementedKey('overrides', 'per-path option overrides'),
    summary: 'per-path option overrides',
  },
] satisfies Option[]);

const BY_NAME: ReadonlyMap<string, Option> = new Map(OPTIONS.map((o) => [o.name, o]));

/**
 * Apply `table` to `base`, or throw `ConfigError`.
 *
 * Keys are applied in the schema's order rather than the table's, so two
 * files with the same keys in a different order cannot resolve differently
 * and an error message does not depend on typing order either.
 */
export function styleFromTable(
  table: Readonly<Record<string, unknown>>,
  path: string,
  base: Style = DEFAULT_STYLE,
): Style {
  const unknown = Object.keys(table)
    .filter((key) => !BY_NAME.has(key))
    .sort();
  if (unknown.length > 0) {
    const key = unknown[0];
    throw new ConfigError(path, `unknown option \`${key}\`${suggestion(key, [...BY_NAME.keys()])}`);
  }

  const changes: Record<string, unknown> = {};
  for (const option of OPTIONS) {
    if (!Object.prototype.hasOwnProperty.call(table, option.name)) {
      continue;
    }
    const value = option.parse(table[option.name], path);
    if (option.field !== null) {
      changes[option.field] = value;
    }
  }

  try {
    return base.evolve(changes as StyleInit);
  } catch (e) {
    // Style validates too, and its message is the better one -- it knows the
    // invariant. Reaching here means the schema's bound and Style's disagree.
    if (e instanceof RangeError) {
      throw new ConfigError(path, e.message);
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Misspelling suggestions: Python's `difflib.get_close_matches(word,
// possibilities, n=1, cutoff=0.6)`, so a suggestion here is the one pssfmt
// would make.
// ---------------------------------------------------------------------------

/** The best candidate scoring at least `cutoff`, or `null`. */
export function closeMatch(word: string, possibilities: Iterable<string>, cutoff = 0.6): string | null {
  let best: string | null = null;
  let bestScore = -1;
  for (const x of possibilities) {
    const score = ratio(x, word);
    // `heapq.nlargest` over `(score, x)`: ties go to the larger string.
    if (score >= cutoff && (score > bestScore || (score === bestScore && best !== null && x > best))) {
      best = x;
      bestScore = score;
    }
  }
  return best;
}

/** `SequenceMatcher(None, a, b).ratio()`: `2 * matches / (len(a) + len(b))`. */
function ratio(a: string, b: string): number {
  const total = a.length + b.length;
  return total === 0 ? 1 : (2 * matches(a, 0, a.length, b, 0, b.length)) / total;
}

/**
 * Characters in difflib's matching blocks: the longest common substring
 * (earliest in `a`, then in `b`), then the same either side of it. No junk
 * heuristic -- difflib applies it only to sequences of 200 or more.
 */
function matches(a: string, alo: number, ahi: number, b: string, blo: number, bhi: number): number {
  let besti = alo;
  let bestj = blo;
  let bestsize = 0;
  let prev = new Map<number, number>();
  for (let i = alo; i < ahi; i++) {
    const next = new Map<number, number>();
    for (let j = blo; j < bhi; j++) {
      if (a[i] !== b[j]) {
        continue;
      }
      const k = (prev.get(j - 1) ?? 0) + 1;
      next.set(j, k);
      if (k > bestsize) {
        besti = i - k + 1;
        bestj = j - k + 1;
        bestsize = k;
      }
    }
    prev = next;
  }
  if (bestsize === 0) {
    return 0;
  }
  return (
    bestsize +
    matches(a, alo, besti, b, blo, bestj) +
    matches(a, besti + bestsize, ahi, b, bestj + bestsize, bhi)
  );
}
