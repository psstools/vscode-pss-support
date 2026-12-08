// Ported from tests/test_alignment_fit.py. `ASSIGNMENTS` is a function body, laid out by the
// procedural rules (6d4): the test that needs it *formatted* is `it.skip`; the safety and
// idempotence checks on it run now, against the verbatim fallback.
import { describe, it, expect } from 'vitest';

import type { CstApi } from '../../../../src/core/format/Cst.js';
import { AlignMode, Style, type StyleInit } from '../../../../src/core/format/Style.js';
import { formatSafely } from '../../../../src/core/format/Verify.js';
import { formatSource } from '../../../../src/core/format/rules/index.js';
import { DEV_PARSER_SKIP_REASON, loadDevCstApi } from '../devParser.js';

/**
 * Line breaking does not count the padding the alignment pass may remove
 * (ported from pssfmt `tests/test_alignment_fit.py`). A hand-aligned block whose
 * padding pushed one line past `printWidth` used to be declined as
 * non-idempotent; see `layout/align.ts` `columnStop` for the fix.
 */

const api = (await loadDevCstApi()) as CstApi;
const suite = api ? describe : describe.skip;
const title = (name: string): string => (api ? name : `${name} (skipped: ${DEV_PARSER_SKIP_REASON})`);

const RULES_6D4 = 'needs procedural (6d4c)';

// The reported shape. The second line is 83 columns with its padding and 66 flush-left.
const TABLE = `package p {
    component fab_c {
        array<bit[1], NUM_PORTS>     port_is_client;          // CLIENT_PORT?
        array<bit[1], NUM_PORTS>     port_check_on_reset;     // trust-level check
    }
}
`;

// The same table without its padding.
const FLUSH = `package p {
    component fab_c {
        array<bit[1], NUM_PORTS> port_is_client; // CLIENT_PORT?
        array<bit[1], NUM_PORTS> port_check_on_reset; // trust-level check
    }
}
`;

// Aligned assignments: the column stop is a token seam. Second line 82 padded, 80 flush-left.
const ASSIGNMENTS = `component c {
    function void g() {
        xfer.src                       = make_handle(src.mem_region, 4, 8);
        xfer.destination_address_reg   = make_handle(dst.region, 4, 8, 16, 32, 1);
    }
}
`;

const MODES = Object.values(AlignMode) as AlignMode[];
const SOURCES: [string, string][] = [
  ['table', TABLE],
  ['flush', FLUSH],
  ['assignments', ASSIGNMENTS],
];
const WIDTHS = Array.from({ length: Math.ceil((101 - 40) / 3) }, (_, i) => 40 + 3 * i);

const style = (mode: AlignMode, init: StyleInit = {}): Style => new Style({ ...init, alignment: mode });
const fmt = (src: string, st: Style): string => formatSource(api, src, { style: st });

suite(title('alignment fit'), () => {
  it.each(SOURCES.flatMap(([id, src]) => MODES.map((mode) => [id, mode, src])))(
    'the output is accepted: %s %s',
    (_id, mode, src) => {
      const result = formatSafely(api, src, (s) => fmt(s, style(mode as AlignMode)));
      expect(result.ok, result.diagnostic()).toBe(true);
    },
  );

  it.each(SOURCES.flatMap(([id, src]) => MODES.flatMap((mode) => WIDTHS.map((w) => [id, mode, w, src]))))(
    'it is idempotent at every width: %s %s %d',
    (_id, mode, width, src) => {
      const st = style(mode as AlignMode, { printWidth: width as number });
      const once = fmt(src as string, st);
      expect(fmt(once, st)).toBe(once);
    },
  );

  it.each([1, 2, 3])('it is idempotent with a wider comment gap: %d', (spacing) => {
    const st = new Style({ spacesBeforeTrailingComment: spacing });
    const once = fmt(TABLE, st);
    expect(fmt(once, st)).toBe(once);
  });

  it.each([
    ['table', TABLE],
    ['assignments', ASSIGNMENTS],
  ])("infer keeps the author's table: %s", (_id, src) => {
    expect(fmt(src, style(AlignMode.INFER))).toBe(src);
  });

  it('flush left breaks nothing once the padding is gone', () => {
    expect(fmt(TABLE, style(AlignMode.FLUSH_LEFT))).toBe(FLUSH);
  });

  it.skip(`flush left joins the assignment at exactly the width (${RULES_6D4})`, () => {
    const got = fmt(ASSIGNMENTS, style(AlignMode.FLUSH_LEFT));
    expect(Math.max(...got.split('\n').map((l) => l.length)), got).toBe(80);
  });

  it('the unpadded table is already formatted', () => {
    expect(fmt(FLUSH, style(AlignMode.INFER))).toBe(FLUSH);
  });

  it('preserve still measures the padding', () => {
    const once = fmt(TABLE, style(AlignMode.PRESERVE));
    expect(once.split('\n').every((l) => l.length <= 80), once).toBe(true);
  });
});
