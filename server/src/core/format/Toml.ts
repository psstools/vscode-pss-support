/**
 * Just enough TOML to read a `.pssfmt` file or a `pyproject.toml`'s
 * `[tool.pssfmt]` table, without a dependency (pssfmt reads them with
 * Python's `tomllib`).
 *
 * Supported: comments, `[table]` headers, bare / quoted / dotted keys, basic
 * and literal strings, integers (decimal, `0x`/`0o`/`0b`, `_` separators),
 * booleans, and one-line arrays and inline tables of those. Everything else --
 * multi-line strings and arrays, `[[array tables]]`, floats, dates -- is
 * refused with a `ConfigError` naming the line, never misread: no pssfmt
 * option takes such a value. Of a `pyproject.toml` only the `[tool.pssfmt]`
 * section is handed in (`pssfmtSection`), so the rest of it may use anything.
 */

import { ConfigError } from './Config.js';

export type TomlValue = string | number | boolean | TomlValue[] | TomlTable;
export interface TomlTable {
  [key: string]: TomlValue;
}

class Cursor {
  pos = 0;
  constructor(
    readonly text: string,
    readonly fail: (message: string) => never,
  ) {}

  get done(): boolean {
    return this.pos >= this.text.length;
  }
  peek(): string {
    return this.text[this.pos] ?? '';
  }
  skipSpace(): void {
    while (this.peek() === ' ' || this.peek() === '\t') this.pos++;
  }
  /** Skip spaces and a trailing comment; anything else left on the line is an error. */
  endOfLine(): void {
    this.skipSpace();
    if (this.peek() === '#') this.pos = this.text.length;
    if (!this.done) this.fail(`unexpected \`${this.text.slice(this.pos)}\``);
  }
  expect(c: string): void {
    if (this.peek() !== c) this.fail(`expected \`${c}\``);
    this.pos++;
  }
}

const BARE_KEY = /^[A-Za-z0-9_-]+/;
const INTEGER = /^[+-]?(0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+|[0-9][0-9_]*)/;

function key(c: Cursor): string[] {
  const parts: string[] = [];
  for (;;) {
    c.skipSpace();
    const q = c.peek();
    if (q === '"' || q === "'") {
      parts.push(string(c));
    } else {
      const m = BARE_KEY.exec(c.text.slice(c.pos));
      if (!m) c.fail('expected a key');
      parts.push(m[0]);
      c.pos += m[0].length;
    }
    c.skipSpace();
    if (c.peek() !== '.') return parts;
    c.pos++;
  }
}

function string(c: Cursor): string {
  const quote = c.peek();
  if (c.text.startsWith(quote.repeat(3), c.pos)) c.fail('multi-line strings are not supported');
  c.pos++;
  let out = '';
  for (;;) {
    if (c.done) c.fail('unterminated string');
    const ch = c.text[c.pos++];
    if (ch === quote) return out;
    if (ch !== '\\' || quote === "'") {
      out += ch;
      continue;
    }
    const e = c.text[c.pos++];
    const simple: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
    if (e in simple) {
      out += simple[e];
    } else if (e === 'u' || e === 'U') {
      const n = e === 'u' ? 4 : 8;
      const hex = c.text.slice(c.pos, c.pos + n);
      if (!new RegExp(`^[0-9A-Fa-f]{${n}}$`).test(hex)) c.fail('bad unicode escape');
      out += String.fromCodePoint(parseInt(hex, 16));
      c.pos += n;
    } else {
      c.fail(`bad escape \`\\${e ?? ''}\``);
    }
  }
}

function value(c: Cursor): TomlValue {
  c.skipSpace();
  const ch = c.peek();
  if (ch === '"' || ch === "'") return string(c);
  if (ch === '[') {
    c.pos++;
    const items: TomlValue[] = [];
    c.skipSpace();
    while (c.peek() !== ']') {
      if (c.done || c.peek() === '#') c.fail('multi-line arrays are not supported');
      items.push(value(c));
      c.skipSpace();
      if (c.peek() === ',') {
        c.pos++;
        c.skipSpace();
      } else if (c.peek() !== ']') {
        c.fail('expected `,` or `]`');
      }
    }
    c.pos++;
    return items;
  }
  if (ch === '{') {
    c.pos++;
    const table: TomlTable = {};
    c.skipSpace();
    while (c.peek() !== '}') {
      assign(c, table);
      c.skipSpace();
      if (c.peek() === ',') c.pos++;
      else if (c.peek() !== '}') c.fail('expected `,` or `}`');
    }
    c.pos++;
    return table;
  }
  const rest = c.text.slice(c.pos);
  const word = /^(true|false)(?![A-Za-z0-9_-])/.exec(rest);
  if (word) {
    c.pos += word[0].length;
    return word[1] === 'true';
  }
  const m = INTEGER.exec(rest);
  if (m && !/^[.eE:-]/.test(rest.slice(m[0].length))) {
    c.pos += m[0].length;
    const digits = m[0].replace(/_/g, '');
    const sign = digits.startsWith('-') ? -1 : 1;
    const body = digits.replace(/^[+-]/, '');
    const radix = { x: 16, o: 8, b: 2 }[body[1] as 'x' | 'o' | 'b'];
    return sign * (radix ? parseInt(body.slice(2), radix) : parseInt(body, 10));
  }
  return c.fail(`unsupported value \`${rest}\` (floats, dates and multi-line values are not read)`);
}

/** Descend `path` from `table`, creating tables; a non-table on the way is an error. */
function descend(table: TomlTable, path: string[], fail: (m: string) => never): TomlTable {
  let t = table;
  for (const part of path) {
    const next = Object.prototype.hasOwnProperty.call(t, part) ? t[part] : (t[part] = {});
    if (typeof next !== 'object' || Array.isArray(next)) fail(`\`${part}\` is not a table`);
    t = next as TomlTable;
  }
  return t;
}

function assign(c: Cursor, table: TomlTable): void {
  const path = key(c);
  c.expect('=');
  const v = value(c);
  const target = descend(table, path.slice(0, -1), c.fail);
  const last = path[path.length - 1];
  if (Object.prototype.hasOwnProperty.call(target, last)) c.fail(`duplicate key \`${path.join('.')}\``);
  target[last] = v;
}

/** The document in `text` as a table, or a `ConfigError` against `path`. */
export function parseToml(text: string, path: string): TomlTable {
  const root: TomlTable = {};
  let current = root;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  lines.forEach((line, i) => {
    const fail = (message: string): never => {
      throw new ConfigError(path, `line ${i + 1}: ${message}`);
    };
    const c = new Cursor(line, fail);
    c.skipSpace();
    if (c.done || c.peek() === '#') return;
    if (c.peek() === '[') {
      if (line.trimStart().startsWith('[[')) fail('arrays of tables are not supported');
      c.pos++;
      const header = key(c);
      c.expect(']');
      c.endOfLine();
      current = descend(root, header, fail);
      return;
    }
    assign(c, current);
    c.endOfLine();
  });
  return root;
}
