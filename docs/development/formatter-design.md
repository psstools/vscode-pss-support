# Formatter design: porting pssfmt to TypeScript

Status: design only. The port waits on pssparser exposing its token stream and
CST to TypeScript (plan `pss31-plan.md`, upstream issue U3). Until then the
extension ships the whitespace-only formatter (Step 6a,
`server/src/core/services/FormatterService.ts`).

## Goal

"Format Document" in VS Code gives the same text as `pssfmt` (Python, psstools/pssfmt,
release 0.5.1) with the same style options, and never changes the meaning of a file.
pssfmt is not a dependency of this repo (see the note in `ivpm.yaml`): it is the
source the TypeScript formatter is derived from, and its golden cases are the tests.

## What pssfmt does (0.5.1, ~13 kLOC Python)

Pipeline in `pssfmt/rules/__init__.py` (`format_source` -> `build_tree`):

1. `finish.normalize`: line endings to LF; the style's line ending (`auto` = the input's)
   is applied again at the end.
2. `pssparser.cst.parse(text)`: the lossless CST (`IFmtCst`) with its token stream
   (`IFmtTokenStream`: every character in some token; whitespace, `//`, `/* */` on
   their own channels).
3. `trivia.TriviaMap`: attaches each run of whitespace and comments to the code token
   before or after it (leading / trailing comments, blank-line counts capped at
   `max_blank_lines`).
4. `ignore.scan_hatches`: `// pssfmt off` / `on` / `ignore` regions, emitted verbatim.
5. Rule builders (`rules/decls.py`, `procedural.py`, `stmts.py`, `constraints.py`,
   `activities.py`, `exprs.py`, `tokens.py`), registered by CST rule name
   (`registry.register("enum_declaration", _enum)`). A rule with no builder, and any
   node holding a syntax error, is emitted verbatim (`verbatim.py`), so unknown
   constructs (3.1 templates included) pass through unchanged.
6. `layout/`: a Wadler-style document IR (`Text`, `Group`, `Indent`, `Align`, `Line`,
   `SoftLine`, `HardLine`, `Fill`, `IfBreak`, `Verbatim`) and `engine.render`
   (fits within `print_width`, else breaks). `layout/` imports nothing from pssparser
   by design.
7. `layout/align.align_text`: column alignment on the finished lines (tables of
   declarations, enum values, trailing comments), `alignment = infer` by default.
8. `finish`: final newline, trailing blanks, line endings.
9. `verify.format_safely`: the fail-safe. Formats, then checks the significant tokens
   (modulo optional semicolons) and the comments are unchanged and no parse error was
   added; on any violation returns the input.

Style (`style.py`, `Style`): `print_width` 80, `indent_width` 4, `continuation_indent` 4,
`use_tabs`, `brace_style` attach, `max_blank_lines` 1, `insert_final_newline`,
`line_ending`, `optional_semicolon`, `alignment`, `alignment_group_boundary`,
`pack_arguments`, `align_after_open_bracket`, `spaces_before_trailing_comment`, plus
per-construct overrides. Read from `.pssfmt` files (`config.py`); `.pssfmtignore`
excludes files.

## TypeScript port

Layout under `server/src/core/format/`:

| Module | From pssfmt | Notes |
|---|---|---|
| `layout/ir.ts`, `layout/engine.ts`, `layout/align.ts` | `layout/` | Port first: no parser needed, own unit tests from pssfmt `tests/layout`. |
| `Tokens.ts` | `pssparser.tokens` | Thin wrapper over `@psstools/pssparser` `tokenize` (U3). Convert code-point offsets to UTF-16 if the binding does not. |
| `Trivia.ts`, `Hatches.ts`, `Verbatim.ts` | `trivia.py`, `ignore.py`, `verbatim.py` | |
| `rules/*.ts` | `rules/*.py` | One module per pssfmt module, same rule names, ported in the golden tiers' order: tier1 (declarations, enums, fields, expressions), tier2 (activities, constraints, functions), tier3 (exec, templates). |
| `Style.ts` | `style.py`, `config.py` | `.pssfmt` read through `IFileSystem`; VS Code settings `pss.format.indentSize`, `insertFinalNewline` map onto `indent_width`, `insert_final_newline`; `.pssfmt` wins when present. |
| `Verify.ts` | `verify.py` | Same fail-safe: on any token/comment/parse-error difference, return no edits and log why. |

`FormatterService.formatFile` keeps its signature. It calls the new formatter when the
pssparser build has `parseCst`, and falls back to today's whitespace-only formatter
otherwise (older prebuilt WASM, source builds without the bindings). Edits: a minimal
line diff of input vs output, so the cursor and undo stay local. Range formatting:
port `ranges.py` (format the enclosing nodes), whole file until then.

Order of work (6d), each a step ending in a commit with tests:

1. Layout engine + alignment, unit tests ported from pssfmt `tests/layout`.
2. Token/CST wrapper, trivia, hatches, verbatim fallback, verify: a formatter with no
   rules that returns its input unchanged for every corpus file (the verbatim path).
3. Tier-1 rules; `escaped_identifiers`, `escape_hatches`, `tier1_*` goldens un-skipped.
4. Tier-2 rules; `tier2_*` goldens.
5. Tier-3 rules; `tier3_*` goldens. 3.1 template strings stay verbatim.
6. `.pssfmt` style files and settings mapping.

## Tests

- `server/test/core/surfaces/pssfmt-goldens.test.ts` over the 11 vendored cases
  (`server/test/fixtures/pssfmt-golden/`, pssfmt 3f7f4b1). Today it checks the
  whitespace-only formatter keeps each input's line contents; the "matches pssfmt"
  cases are `it.skip` and are turned on tier by tier.
- `formatter-safety.test.ts` (corpus: no token change, idempotent, outline and
  diagnostics kept) keeps running unchanged against the new formatter, with "only
  whitespace changed" relaxed to "same significant tokens modulo optional semicolons,
  same comments" once rules can move tokens across lines.
- `formatter-properties.test.ts` (idempotence) stays.

## Risks

- Offsets: pssparser counts code points; VS Code positions are UTF-16. One conversion,
  in `Tokens.ts`, tested with a non-BMP character in a comment.
- Drift: pssfmt keeps changing. Re-vendor the goldens deliberately and note the
  commit in `PROVENANCE.md`; do not chase pssfmt's main branch.
- Size: ~10 kLOC of rules. If the port stalls, steps 1-2 alone are still useful (verbatim
  + verify = today's safety, with real trivia handling).
