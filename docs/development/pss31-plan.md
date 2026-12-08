# PSS 3.1 support — plan and status

Branch: `mballance/3.1-support` (this packet: `/packets/psstools/vscode-pss-support-3-1`).
Goal: bring the VS Code extension, the language server (`@psstools/pss-language-server`), the TextMate
grammar/snippets and the formatter up to PSS 3.1, on top of the WASM pssparser. Kill the spurious
diagnostics (e.g. "duplicate declaration") and build tests that keep them dead.

## Status (update as each step finishes)

| Step | State | Note |
|---|---|---|
| 0. Integrate `wasm-parser` work | done | 8 commits rebased with sign-off (3b37ad7..38cd3fb) + ivpm pssfmt removal (c36160c). Build green; lsp 168, client 23, contrib 24, grammar pass. Core 426/428: the 2 `differential.test.ts` failures (`undefined-type`, `missing-semicolon`) are version drift — the reference CLI in `packages/python` is pssparser 3.7.2 (prior checkout: 3.1.1), the in-process WASM is still 3.1.3, and 3.7.2 reports better positions (e.g. 2:10 "expected ';' after 'a'" vs 3:1). Expected to clear with Step 1's bump. |
| 1. ivpm: prebuilt WASM default, source opt-in | done | pssparser ^3.7.2 (2037345): markers now carry catalogue ids (unknown symbol = `PSS002`, was `undefined-type`; `UNKNOWN_SYMBOL` in MarkerDiagnostics.ts); annotation param names and `ConstraintBlock.name` are `ExprId`. Goldens: linker columns now correct, unresolved import reported once, unclosed `{` reported at the `{`, constraint blocks fold, +47 stdlib completions. New 3.1 check: element annotation with nothing after it is an error (7.13). PyPI pssparser added to default-dev so the differential suite runs (fb8f2fa). Clean worktrees: prebuilt bootstrap ~5 s (warm ivpm cache), all green incl. differential; source bootstrap 510 s, no missing host prereq, all green, differential skips (no Python CLI in source-dev). Drift test `test/ivpm-dep-sets.test.ts` (f28e289). contributing.rst documents both modes. |
| 2. Test infrastructure for false positives | done | 2a: `clean-corpus.test.ts` over 7 vendored pss-corpus buckets (c8d5f37), 191 known errors with reasons; all match the pssparser CLI (2 first thought server-only are upstream: U10, U11). 2b: `no-spurious-duplicates.test.ts`, 17 cases; failures are all upstream (U5, U6) or the stdlib-copy policy (item 10). 2c: `core/index/workspace-lifecycle.test.ts` and `lsp/workspace-lifecycle.test.ts`; `DocumentSession.test.ts` close test inverted. Known failures (`it.fails`, all server-side): close/delete of an on-disk file (item 1), `(`, `!'*` and drive-letter URIs indexed twice (item 2), symlinked dir and symlink loop (item 3; a loop indexes a file 41 times), syntax-error cascade (item 5), 55 file parses to load 10 files (item 7). Policy: a file opened from outside the workspace joins the link while open and leaves on close. 2d: `differential.test.ts` compares the server with the headless WASM parser on every corpus bucket (no differences: the server's own analysis adds no corpus errors); the CLI comparison fails instead of skipping when `PSS_REQUIRE_REFERENCE_CLI=1` (not `CI`: GitHub's test-core job has no CLI). |
| 3. Fix spurious diagnostics | done | Item 1: a closed workspace file reverts to its disk text (`DocumentSession` option `readDiskText`, wired to the workspace roots in the server); a file outside the workspace or untitled still leaves on close; deleting an open file on disk keeps the buffer until close; close and delete re-publish dependents. Item 2: `pathToUri` spells URIs as VS Code does (encodes `!'()*`, lower-case drive letter, `%3A`), written by hand rather than adding `vscode-uri`; `WorkspaceIndex` keys every file on `canonicalUri(uri)`, so any spelling reaches one entry. Item 3: discovery enters each directory once by real path (stops symlink loops), does not follow links back inside the root, and returns a file once by real path; `IFileSystem.realPath` is optional (Node: `realpathSync`). Default excludes: dot-dirs, `node_modules`, `build`, `out`, and `packages/` beside an `ivpm.yaml`. Each root's `.pssconfig.json` `exclude` adds to these and `include` restricts files (gitignore-shaped patterns, `PathFilter.ts`); file-watcher events and close-revert use the same rules (`FileSystemDiscovery.accepts`). Item 5: a file with a syntax error links its last text that parsed (`FileState.lastGoodText`), under a shadow parser name whose markers are dropped; its own syntax errors are still reported, and its tree and file id come from that text. A file that has never parsed still drops out. Item 7: `WorkspaceLoader.loadInto` checks for an already-indexed file with `getText`, not `getAST` (which re-parsed the whole index after every add); loading N files is N parses. Item 6: `WorkspaceIndex.ensureParsed` hands files to the parser sorted by canonical URI, not in open order; a permutation test (duplicate component, `compile if` on a constant from another file, an unknown type) gives identical diagnostics and symbols for every order, and fails without the sort. Item 4, policy for 2b(10): exclude. pssparser always loads its own stdlib and cannot swap in another, so a workspace file named like a core library file (`std_pkg.pss`, `addr_reg_pkg.pss`, ...) that declares only that file's packages (and imports) is left out of the link and gets one information diagnostic (`stdlib-copy`) saying the built-in file is used; a user's own `package std_pkg { ... }` under any other name, or with anything else at top level, still links (`CoreLibraryCopy.ts`, names from `coreLibrarySourcesJson`). The corpus stdlib bucket's 84 known errors are gone (incl. U9, U11); the differential's headless side applies the same rule. Item 8, measured and not done: the corpus whole-bucket runs have 69 errors that loading each file alone does not (language-ref 16, lrm31 14, peakrdl 39), all duplicate `pss_top`s and the like between unrelated example models in one folder; the CLI reports the same. A user's project is normally one model, and splitting the link needs a project boundary (a marker file per model) that no one has asked for, so the workspace stays one link; per-project linking is a follow-up if users hit it. Remaining Step 3 corpus entries: example2 `DMA_NUM_CH` used before its declaration in a file that sorts later (link order now fixed to URI order; CLI agrees), example2 `wait_done` unknown (CLI agrees, not triaged). |
| 4. TextMate grammar / snippets / lang-config for 3.1 | done (screenshot check open) | Keywords: `scripts/pss-keywords.json` is the one keyword list (pssparser's reserved words as classified by pygments-pss against 3.1 Draft 19, plus `numeric`; `init`, `implies` and pssparser-only words excluded, with reasons); `npm run gen:grammar-keywords` writes the grammar's keyword repository entries from it (`--check` for drift). All 3.1 keywords added; `dynamic` scoped `invalid.deprecated.dynamic.pss`; `this`/`super` `variable.language.pss`; `has`/`assert` only after `compile`; `init_up`/`init_down`/`pre_body` are exec kinds. `test/grammar-keywords.test.ts` (in `test:contrib`) checks the grammar is generated, every word reachable, `init` not, and coverage of pygments-pss's list when present. Hand-written entries (4b): `annotations` (`@name`, `@pkg::name` -> `storage.type.annotation.pss`), `templates` (`{{ }}` expression, `{% %}` statement, `{%%}`, `{# #}` comment) in triple-quoted strings and both C/SV exec strings, plus a grammar injection so they also apply inside nested embedded C/SV scopes (unchecked in tests: the embedded grammars are not loaded there); `exec-tag` scopes the 3.1 tag in `exec k L = tag {..} : "..."` (`entity.name.tag.exec.pss`), and `exec file "f" = ...` is its own block. Test: `test/grammar/templates.pss`. Grammar tests (4c): `test/grammar/pss31.pss` asserts each new 3.1 keyword in context (`init` not an exec kind, `dynamic` deprecated) and the 3.1 number literals; the `numbers` entry now scopes float (`1.5`, `2.0e-3`), based (`32'hFF`, `'sb1010`), hex, binary and `_`-separated decimals, and no longer swallows `1..2`. Snippets (4d): added annotation use (`@name {.f = v}`), generic constraint (bool and value forms), `soft`, `mutable` field, `export target function`, tagged exec (choice of `declaration`/`header`/`run_start`/`run_end`: pssparser rejects tags on `body` and solve execs), `"""` template exec, monitor `overlap`, `do T {.f = v}` initializer; `dynamic constraint` kept (still parses) but described as deprecated; there was no `exec init` snippet. Each expanded body was checked with the pssparser CLI by hand (no automated parse test); `test/contributions.test.ts` now also accepts `${1|a,b|}` choice placeholders. Language configuration (4e): left unchanged on purpose. `"""`, `{%`, `{#` as auto-closing pairs start with characters that are already pairs (`"`, `{`), and how VS Code combines those can't be checked by the headless tests; a wrong guess double-closes what the user types. The `exec template` snippet gives the `"""` block instead. Open: the manual screenshot check of a 3.1 sample file. |
| 5. Language-server 3.1 features | done | 5a: annotation types are outline symbols (own kind, detail `annotation`); `@a`/`@p::a` go to the declaration and hover lists its fields; `@` completion already offered workspace and stdlib annotations (std_pkg `doc`/`code_doc`, lint_pkg `waive`). Unknown annotations get pssparser's LINT403 warning, never an error. Goldens `*-annotation*.txt`. 5b: generic constraints are outline symbols (Function kind, detail `constraint(params)`); a call goes to the declaration pssparser linked it to (`ExprId.decl`: the override in a subtype, `p::c`, other files), hover shows `[static] constraint <ret> name(params)` and the doc comment, signature help marks the argument under the cursor. Goldens `*-generic-constraint*.txt`. 5c: hover on `mutable`, `instance`, `numeric`, `soft` explains the keyword (LRM 9.1.6, 9.1.5.3, 13.1.12); field hover shows its qualifiers (`mutable int total`, `instance ref sub_c sub`); a field used in an expression hovers to its declaration (`ExprId.decl`); template parameters hover as `numeric N`. Semantic tokens: `mutable` modifier (contributed in package.json), `typeParameter` for template parameters, generic constraints as functions with their parameters. The keywords themselves stay TextMate-coloured. Goldens `*-31-qualifiers.txt`. 5d: `.f` in action initializers (`Inner a1 {.x = 1}`, `a1 {.x}`, `a[i][j] {.x}`, `do Inner {.x}`) completes the initialized type's fields (inherited included; a half-typed line resolves the handle from its declaration text) and goes to / hovers the field via pssparser's `ExprId.decl`; definition now follows every linked field reference, so the cross-package `payload.addr` gap is closed. 5e: identifiers inside `{{ }}`/`{% %}` of `"""` strings (exec bodies, `exec file` names, any template string) get semantic tokens by what pssparser resolved them to (field, enum item, loop variable, ...), plus go-to-definition and hover; exec tags colour their type and `.f` names, and `.f` (unresolved by pssparser) is looked up in the tag struct and its supertypes; `findExprIdAtPosition` no longer matches ids in other files (core library) at the same line/column. 5f: deprecations come from pssparser, no server-side detection: LINT601 (brace-less `compile if`) and LINT602 (traversing a `dynamic` constraint) arrive with the link; LINT603 (`dynamic constraint`, `.size`/`.sum` without parentheses) is a pssparser lint rule the server now runs after every link with the lint gate off (`DEPRECATION_RULES`, WorkspaceIndex.ensureParsed), so an error elsewhere does not hide it; all three are warnings with the LSP `Deprecated` tag. `exec init` is not flagged by pssparser 3.7.2 (it accepts it; PSS 3.1 has only init_up/init_down): upstream issue to raise. Keyword completion lists are checked at load against `PssKeywords.generated.ts`, written from scripts/pss-keywords.json by `npm run gen:grammar-keywords`; `implies` (not a keyword) dropped, 3.1 words added (`mutable`, `instance`, `join_*`, `disable`, `randomize`, `compile`, ...); `dynamic` is never offered. 5g: diagnostics carry the catalogue's doc page as `codeDescription.href` and, when the message cites none, its LRM sections (LINT603 gets "(LRM 7.9.2.4, 13.1.1)", the rule's whole list: pssparser gives sections per rule, not per message); tags and links are sent only to clients that declare `tagSupport` / `codeDescriptionSupport` (ClientSupport). Hover keyword docs checked against pssparser's 3.1 references (mutable 9.1.6, instance 9.1.5.3, soft 13.1.12; `numeric` has no cited section). Client-profile matrix opens a 3.1 file in every profile: no false errors, deprecation reported, `@`/initializer completion, keyword hover, signature help and semantic tokens only when advertised. |
| 6. Formatter: safety first, then CST-based | done (rules used only with a parser that has the U3 API, unreleased) | 6a: the AST-rebuilding formatter (dropped constraints, execs, comments, annotations) is replaced by a whitespace-only one (`FormatterService.ts`): re-indents by brace depth, strips trailing blanks, adds the final newline; never touches comments, strings (`"""` templates byte for byte), continuation lines inside `( )`/`[ ]`, or `// pssfmt off`..`on` regions. No edits when the file does not parse (`WorkspaceIndex.parses`) or braces do not balance; it reads only the live text, so no stale AST. Per-line edits; range formatting formats the whole file. `formatter-safety.test.ts`: every vendored corpus file keeps its non-whitespace text, trimmed lines, strings/comments, outline and diagnostics, and is idempotent; each 3.1 construct round-trips and has damaged indentation restored. No `pss.format.enable` switch: the formatter cannot change tokens. 6b: upstream request for the token stream / CST sent to project pssparser-wasm-fmt-cst on 2026-12-08 (U3); the pssfmt port waits on it. 6c: design for the TypeScript port of pssfmt in `formatter-design.md` (layout engine first, then a verbatim+verify formatter, then rules tier by tier; whitespace-only fallback when the bindings are missing); pssfmt's 11 golden cases vendored (`server/test/fixtures/pssfmt-golden`, pssfmt 3f7f4b1) and wired in `pssfmt-goldens.test.ts`: the whitespace-only formatter keeps each input, the "matches pssfmt" cases are skipped until the port. 6d: every pssfmt rule module ported (`server/src/core/format/`, rules/) with pssfmt's unit tests; all goldens pass through `formatSource` and the Format command (except `tier1_expressions` through Format: the released parser rejects it). With a CST-capable parser Format runs the whitespace pass then the rules behind the fail-safe. 6d6: `.pssfmt` / `pyproject.toml [tool.pssfmt]` found upward from the document, stopping at a VCS or workspace root (`StyleFiles.ts`, minimal TOML reader `Toml.ts`, no dependency); a file found wins outright over pssfmt defaults (CLI parity), else `.pssconfig.json` `format.indentSize`/`insertFinalNewline` map onto the Style; one Style drives both passes (fixes the indent mismatch); LSP tabSize/insertSpaces ignored (VS Code guesses them per file); a broken `.pssfmt` formats nothing and the server shows the error. No cache: lookup per Format. Tests `styleFiles.test.ts`. |
| 7. Docs, changelog, LRM links | done | 7a: CHANGELOG.md and docs/development/changelog.rst list the 3.1 features, the false-error fixes and the whitespace-only formatter (Sphinx builds without warnings). 7b: README states 3.1 support via pssparser 3.7.2 WASM, the 3.1 features, the whitespace-only formatter and both bootstrap modes; `features/formatting.rst` describes the whitespace-only formatter (range formatting formats the whole file); `reference/configuration.rst` moves `include`/`exclude` to honoured fields and documents the default excludes, pattern syntax and stdlib-copy rule. No `pss.format.enable` setting exists (the formatter cannot change tokens), so none is documented. 7c: this table brought up to date. LRM sections are cited in hover and diagnostics since 5c/5g. Left to the owner: the prior split plan's Phase 5 exit criteria (CI runs, tag publish) and Step 4's manual screenshot check. |

Next action: none in Steps 0-7. Owner: release a pssparser with `tokenize`/`parseCst` (U3) so Format uses the pssfmt rules, then bump the dependency; the manual screenshot check of Step 4; CI/tag steps.

## Ground rules

- **Commits:** commit locally on `mballance/3.1-support` as each step goes green, with
  `git commit -s` (the DCO gate needs a `Signed-off-by` on every commit). **Never push.** The user
  handles pushes, PRs and CI.
- **Logs:** send build and test output to `build/logs/*.log` (gitignored). Report pass/fail and a
  `tail`, not the full log.
- **Upstream (pssparser) defects:** this repo consumes pssparser; it does not fix it in place.
  Record each pssparser-side bug in "Upstream issues" below, with a minimal `.pss` reproducer and
  the test here that exercises it. Mark that test `it.fails`/`todo` with a link to the entry, and
  capture it as a wpk to-do (`/wpk-todo`). A fix may be *prototyped* in a `source-dev` checkout
  (`packages/pssparser`) to prove the diagnosis, but nothing here may depend on an unreleased
  pssparser.
- **Tests first:** in Steps 2–6, write the failing test before the fix.

## Reference material

- **3.1 LRM:**
  - Draft 22: `~/projects/psstools/PSS 3.1 Draft 22 2026.08.18 clean.pdf` (and `.md`).
  - Public Review Draft: `~/projects/psstools/pssunit/PSS 3.1 Public Review Draft 2026.08.28 (2).md`.
- **3.0 LRM:** `~/projects/psstools/pssunit/packages/pssc/resources/Portable_Test_Stimulus_Standard_v3.0.pdf`.
- **Delta summary:** `~/projects/psstools/agent-skills-pss/skills/pss-language-ref/reference/3.1-deltas.md`.
- **Prior work:** `~/projects/psstools/parser_refactor/vscode-pss-support`, branch `wasm-parser`
  (also `origin/wasm-parser`). Its plan is `docs/development/lsp-package-split-plan.md`.
- **pssfmt (Python):** `github.com/psstools/pssfmt`. It is the upstream to port formatter rules
  from. It is **not** a dependency.

### 3.1 language deltas (what each layer must handle)

**Keywords (§4.4)**
- Added: `numeric`, `overlap`.
- Removed: `init`. It is gone from `exec_kind`; `exec init` is now invalid.
- Effectively reserved by the grammar: `soft`, `mutable`, `annotation`.

**New constructs**

| Construct | § |
|---|---|
| `annotation` declarations and `@ann {…}` uses, attached to the next element or standalone (`;`) | 7.13 |
| `mutable` component fields; `instance` in the same qualifier list | 9.1.6 |
| Action initializer lists `do B {.v=5};` and `B b {.v=3};` | 11.3.1.2 |
| Multidimensional action-handle arrays and sub-array traversal | 11.3.2 |
| Generic constraints, including `constraint numeric f(numeric a) expr;` at package scope | 13.1.2 |
| `soft` inside constraint bodies | 13.1.12 |
| `export target function f;` | 20.4.2 |
| Exec block tags `exec header C = tag_s{…}: """…""";` | 20.5.4 |
| Mustache-style templates in `"""…"""`: `{{e}}`, `{% if/else/foreach/repeat %}…{%%}`, `{# #}` | 4.7.1 |
| Monitor `overlap { … }` | 15 |

**Deprecated**
- `dynamic constraint`.
- `.size` and `.sum` without parentheses.
- An unbraced `compile if` branch.

**Standard library**
- std_pkg: `message()` without a qualifier; `annotation doc` and `annotation code_doc`.
- sync_pkg: `channel_c`.
- addr_reg_pkg: alloc modes, `mem_access_desc_s`, `reg_base_c`/`reg_sized_c`, mnemonic functions.

**Name resolution (§18.3)**
- Unchanged from 3.0 §21.3. A package may be declared many times and its members are the union.
- There is no function overloading.
- A generic or named constraint in a subtype shadows the base one with the same name.
- Equal-tag exec blocks merge.

**Clause renumbering:** 3.1 moved packages to §18, extensions to §17.2 and execs to §20. Update any
LRM § references in diagnostics, hover text and docs.

pssparser 3.7.2 already parses all of the constructs above and bundles the 3.1 stdlib. Its gaps:
- No diagnostic for `exec init`.
- No deprecation diagnostic for `dynamic constraint`.

---

## Step 0 — Integrate the `wasm-parser` work

The target branch is still on the old ANTLR-in-TypeScript front end. `wasm-parser` (8 commits on
5217a3e) replaces it with `@psstools/pssparser` from npm, splits the server into
`@psstools/pss-language-server` (bin `pss-ls`), and adds the client-profile and package tests. None of
its files overlap with the 3 commits here (NOTICE, dco/icla workflows).

1. `git rebase --signoff` the commits of `origin/wasm-parser` (5217a3e..4650e27) onto `2178c6e` and
   fast-forward `mballance/3.1-support` to the result. Cherry-picking with `-s` is equivalent. Five
   of the eight commits lack a sign-off. Keep the commit messages; the three "Checkpoint" commits
   may be squashed together.
2. Bring over the prior checkout's **uncommitted** `ivpm.yaml` change, which removes pssfmt from
   both dep-sets and explains why. Commit it separately.
3. Do not copy the stray untracked file `out` (a pasted `git status`).
4. `npm run bootstrap`, then `npm run build` and `npm test`, logging to `build/logs/`.

**Exit:** test counts match the prior plan's record (core 428, lsp 168, client 23, contrib 24, plus
grammar), or every difference is explained in the status note.

## Step 1 — ivpm: prebuilt WASM by default, source build opt-in

Much of this already exists after Step 0: `default-dep-set: default-dev` (PyPI only, no parser
build), `source-dev` (pssparser from git with `dep-set: ts-build`, `type: [raw, {node: {subdir: ts}}]`),
and the npm scripts `bootstrap`, `bootstrap:source`, `use:source`, `use:prebuilt` and `which:parser`.

1. Bump `server/package.json` from `@psstools/pssparser` `^3.1.3` (locked at 3.1.3) to `^3.7.2`
   and refresh the lockfile. Fix any API drift in `ParserHost.ts`, `MarkerDiagnostics.ts` and
   `WorkspaceIndex.ts`. Re-bless the surface goldens, and review every golden diff: the diffs are
   the signal.
2. Check that both paths work from a clean clone, in a scratch worktree:
   - `npm run bootstrap` → `which:parser` reports "prebuilt, from registry" and the tests pass.
   - `npm run bootstrap:source` → "source build" (a symlink), the WASM is built in place under
     `packages/pssparser/ts`, and the tests pass.
   - The source build needs emsdk and a JDK, which arrive through pssparser's own dep-sets. Record
     the wall-clock time and any missing host prerequisite.
3. Add a check that fails if the two dep-sets drift apart in their non-parser deps (a small
   script, or a `test/` vitest test that parses `ivpm.yaml`).
4. Document both modes in `docs/development/contributing.rst` (how to switch, how to tell which is
   active, and how to iterate on a local pssparser change).

**Exit:** both bootstraps are green and documented.

## Step 2 — Test infrastructure for false positives

All diagnostics are pssparser markers mapped by `WorkspaceIndex.ensureParsed`. Most spurious errors
come from **what the server feeds the linker**, not from the linker itself. The tests must exercise
the real `WorkspaceIndex`, `DocumentSession` and LSP paths, not single-file parses.

### 2a. Clean-corpus test (the main net)

Add `server/test/core/corpus/clean-corpus.test.ts`:
- Use the pss-corpus buckets that `manifest.toml` marks as "should parse". Get them as a test
  fixture: copy a pinned subset into `server/test/fixtures/corpus/` with PROVENANCE, or add
  pss-corpus to both ivpm dep-sets and skip loudly when it is absent. Prefer vendoring a pinned
  subset, so CI needs no extra fetch.
- Load each file (or each multi-file example) as a workspace through `TestProject`/`WorkspaceIndex`.
- Assert **zero error diagnostics**, as a parameterised test per file.
- Load the **whole bucket at once** as one workspace as well. This is how real workspaces fail,
  since many independent `pss_top`s end up in one global namespace.
- Keep a known-failures list (`known-failures.json`: file, expected message, upstream-issue
  link), so new regressions fail while existing ones stay tracked. The list may only shrink.

### 2b. Duplicate-definition regression suite

Add `server/test/core/diagnostics/no-spurious-duplicates.test.ts`. Each case is a multi-file
workspace that must produce no `duplicate`/`already defined` diagnostics:

1. Package re-opened in two files with different members (§18.1.1).
2. Package re-opened in the same file twice.
3. Function prototype plus definition, in the same file and across files.
4. `extend component`/`extend action`/`extend enum` in another file, and the same extension
   seen after an edit and re-link.
5. Same short name in different packages or scopes, used via `import p::*` from both.
6. Constraint shadowing in a subtype (3.1 §13.4), including generic constraints.
7. Equal-tag exec blocks (§20.5.4), which merge and are not duplicates.
8. Same label in sibling `if`/`select` branches. Check the LRM first; if it really is legal and
   pssparser rejects it, that is an upstream issue.
9. `compile if (!has(T)) { struct T … }`, with files presented in both orders (order
   independence).
10. A workspace containing a copy of the stdlib sources (`std_pkg` etc.) next to the built-in one.
    Decide the policy (exclude by default, or prefer the workspace copy) and test it.

Positive controls: real duplicates (the same struct twice in one package, a function defined
twice) **must** still be reported, exactly once each and at the right location.

### 2c. Workspace and lifecycle tests (through `DocumentSession` and the LSP harness)

- **open/edit/close:** with a file still on disk, `didClose` must not drop its symbols. Other
  files must not gain "unknown type". Today `DocumentSession.test.ts:91` asserts the drop; that
  test is the bug and must be inverted.
- **Disk delete while open:** the open buffer stays authoritative.
- **Same file through two URIs:** a disk scan versus an editor-opened URI with special
  characters (`proj (copy)/`, spaces, `!'()*`, `%`, a Windows drive letter). It must be indexed
  exactly once.
- **Symlinks:** a symlinked directory and a symlink loop, so files are not indexed twice.
- **Overlapping workspace roots** (a parent and a child folder) and a multi-root workspace.
- **A file opened from outside the workspace:** does it join the link? Decide the policy and
  test it.
- **A file with a syntax error:** other files must not cascade "unknown type" for the symbols it
  declared. At minimum, only the broken file gets errors.
- **Re-link idempotence:** N edits followed by a re-link give the same diagnostics as a cold load.
- **Startup cost:** a regression test that the load does not re-parse per file (the quadratic
  `WorkspaceLoader.loadInto` → `getAST` behaviour). Count parse calls.

### 2d. Differential test hardening

`differential.test.ts` compares against the pssparser CLI and skips when it is missing. Make the
default path compare against the same WASM run headless on the corpus. Fail rather than skip in CI.

**Exit:** the suites exist and run in `npm test`. Every currently failing case is either fixed in
Step 3 or listed as a known failure with a reason.

## Step 3 — Fix spurious diagnostics (server side)

Address these in order. Each one is driven by a failing test from Step 2.

1. **`didClose` drops on-disk files** (`DocumentSession.ts:109-117`): revert to the disk contents;
   remove the file only if it is not on disk or is outside the workspace.
   Likewise `didDeleteOnDisk` must not remove a file that is open in the editor.
2. **URI normalisation:** `pathToUri` (`UriUtils.ts:11-15`) must round-trip with VS Code's URI
   encoding. Use `vscode-uri` (`URI.file(p).toString()`) everywhere. Key the index on a
   normalised form, the real path where possible.
3. **Discovery:** dedupe by `realpath`, guard against symlink loops, and honour the `include` and
   `exclude` config (`PSSConfigLoader.ts:6-7`, currently ignored). Default excludes: `node_modules`,
   dot-dirs, `build`, `out`, and **ivpm `packages/` deps-dirs** (this repo itself vendors two
   copies of pss-corpus and pssparser's stdlib).
4. **Stdlib copies in the workspace:** apply the policy chosen in 2b(10).
5. **Syntax-error files:** keep the last good unit in the link, or otherwise stop the cascade.
   Fix the file-id collision at `WorkspaceIndex.ts:314-316`.
6. **Deterministic unit order:** sort by normalised path before linking, so `compile if`/`has`
   and import-alias outcomes do not depend on open order.
7. **Loader:** a single parse per file at startup.
8. **Workspace scoping (optional; decide after measuring):** link independent "projects"
   separately, for example per `.pssparser.toml` or per root. Only do this if the corpus
   whole-bucket test shows false collisions between unrelated models that legitimately reuse
   names (such as many `pss_top`s).

pssparser-side defects found here go under "Upstream issues". Candidates:
- The null dereference in `visitPackageScope` when a package name matches a type name.
- Hoisting of sibling-branch labels.
- Order dependence in `has`.

**Exit:** the Step 2 suites are green apart from listed upstream known-failures. Corpus
whole-bucket noise is at zero or explained.

## Step 4 — TextMate grammar, snippets, language configuration

1. `syntaxes/pss.tmLanguage.json`:
   - Add every missing keyword. Generate the keyword list from the LRM Table 3 (3.1), plus
     `soft`/`mutable`/`annotation`, so the grammar and a test share one source.
   - Missing today: `numeric`, `overlap`, `soft`, `mutable`, `annotation`, `export`, `instance`,
     `yield`, `extend`, `init_up`, `init_down`, `pre_body`, `solve`, `target`, `pure`, `ref`,
     `type`, `void`, `float32`, `float64`, `symbol`, `override`, `monitor`, `eventually`, `concat`,
     `randomize`, `has`, `iff`, `implies`, `dist`, `disable`, `cover`, `compile`, `assert`,
     `atomic`, `class`, `as`, `null`, `this`, `super`.
   - Remove `init` as a keyword.
   - Give `dynamic` a deprecated scope.
   - New patterns: `@name` annotation uses; `annotation` declarations; the mustache template
     regions inside `"""…"""` (`{{…}}` embedded expression, `{% … %}` control, `{%%}`,
     `{# … #}` comment); exec-block tag prefix `= expr :` before the string.
2. **Grammar tests:**
   - Make `test/grammar/keywords.pss` actually cover 3.1.
   - Add scope-assertion tests (vscode-tmgrammar-test style) for each new construct.
   - Add a test that every LRM keyword is highlighted and that `init` is not.
3. **Snippets:**
   - Add: annotation declaration and use, generic constraint (bool and value forms), soft
     constraint, mutable field, export function, tagged exec, triple-quoted template blocks,
     monitor overlap, action initializer.
   - Remove or adjust: `exec init`, `dynamic constraint` (point to the replacement).
   - The existing `test/contributions.test.ts` structure checks should keep passing.
4. **language-configuration:** check the auto-closing and surrounding pairs for `"""` and for the
   template delimiters, if practical.

**Exit:** the grammar and contribution tests are green, and a manual screenshot check on a 3.1
sample file shows the highlighting.

## Step 5 — Language-server 3.1 features

For each 3.1 construct, add surface tests (goldens) for: outline/document symbols, semantic tokens,
hover, go-to-definition/references, completion and folding. Specifically:

- **Annotations:**
  - Annotation types appear as symbols.
  - `@ann` resolves to its declaration, with hover showing its fields.
  - Completion after `@` offers the annotation types in scope, including `std_pkg::doc`/`code_doc`.
  - Unknown annotations are ignored, with no error (LRM: tools ignore unrecognised annotations).
- **Generic constraints:** show as callable symbols, with signature help in calls, and
  go-to-definition from a call site and through shadowing.
- **`mutable`/`instance` qualifiers, `numeric` type, `soft`:** semantic tokens and hover.
- **Action initializers and multidimensional handle arrays:** field-name completion inside
  `{. }` and definition of `.field`.
- **Exec tags and template strings:** semantic tokens inside `{{ }}` and go-to-definition of the
  identifiers they contain (if pssparser exposes them; otherwise record an upstream issue).
- **Deprecations:**
  - Surface `dynamic constraint`, `.size`/`.sum` without parentheses and `exec init` as warnings
    or hints, with LRM § references.
  - Prefer pssparser diagnostics. Raise an upstream issue for each one that is missing.
  - A TS-side check is acceptable only as a clearly marked stop-gap, behind
    `LintService` (wire it in; it is currently never called).
- **Keyword completion lists** come from the same keyword source as Step 4.
- **Updates:** LRM § references in hover and diagnostics use the 3.1 numbering.
- **Client profiles:** extend `server/test/lsp/client-profiles.test.ts` so that the new surfaces
  behave for every client profile.

**Exit:** the goldens are reviewed and blessed, and the 3.1 sample workspace shows no errors and
working navigation.

## Step 6 — Formatter

The current `FormatterService.ts` rebuilds the file from the AST and **deletes** anything it has no
case for: constraints, activities, execs, function bodies, comments, annotations. It also loses bit
widths and typedef targets, and it pairs a possibly stale AST with the live text
(`LspFormattingHandler.ts:15-19`). That is data loss, so fix safety first.

1. **6a. Safety, ships first.**
   - Refuse to format (return no edits) when the file has syntax errors or the AST is stale
     relative to the document version.
   - Add a **content-preservation invariant** test: across the corpus,
     `tokens(format(x)) == tokens(x)` once whitespace and comments are normalised, and comments
     are preserved.
   - Until a node-preserving formatter exists, restrict formatting to whitespace-only edits:
     indentation and trailing whitespace from the token stream, or disable the provider by
     default behind `pss.format.enable`.
   - Test: formatting never changes the token sequence.
2. **6b. CST-based formatter.**
   - Port pssfmt's rules and layout engine to TypeScript, over the CST and token stream.
   - This needs pssparser to bind `FmtCst.cpp`/`FmtTokenStream.cpp` in `wasm/bindings.cpp`, which
     is upstream work. Record it under "Upstream issues", and prototype against a `source-dev`
     build if that helps the design.
   - Golden tests are pssfmt's own test cases (expected outputs), so behaviour matches the Python
     tool.
   - Cover every 3.1 construct, including template strings, which must pass through untouched.
   - Idempotence and token-preservation properties run over the corpus.
   - If the bindings are not released yet when Steps 0–5 and 6a are done, stop 6b at a design
     note and leave the safety version in place.

**Exit:** 6a is merged locally with corpus property tests green. 6b is either done or blocked
with a written design note and an upstream issue.

## Step 7 — Docs, changelog, release prep

- **README and `docs/`:**
  - 3.1 support statement.
  - Prebuilt/source parser modes.
  - Formatter status.
  - Settings (`include`/`exclude`, `pss.format.enable`).
- **CHANGELOG:** user-visible changes, especially the fixes for spurious duplicate and unknown-type
  errors.
- **Plan wrap-up:** update this plan's status table. Leave the prior split plan's Phase 5 exit
  criteria (CI runs, tag publish) to the user.

---

## Upstream issues (pssparser)

Record each issue as it is found: id, minimal `.pss`, expected vs actual, the test here that
covers it.

- U1. `exec init` accepted. 3.1 removed `init` (§4.4, §20.1). Expected: error or deprecation
  diagnostic.
- U2. `dynamic constraint` has no deprecation diagnostic (§13.1.1).
- U3. FmtCst/FmtTokenStream are not exposed in `wasm/bindings.cpp`, and `@psstools/pssparser`
  (`ts/src/index.ts`) exports no token stream or CST. Needed for Step 6b (pssfmt port).
  Request sent 2026-12-08 (`pssparser-fmt-cst`, project pssparser-wasm-fmt-cst): bind `IFactory::mkTokenizer` / `mkCstParser` and export
  `tokenize(src)` / `parseCst(src)`. Done when `tokenize('component c { int a; } // tail\n')`
  round-trips byte for byte with the comment on channel 11, and `parseCst` of it has 0 syntax
  errors and a root rule node. Meanwhile the whitespace-only formatter (6a) stays.
  Came back 2026-12-08: pssparser commit c94372d (branch `wpk/pssparser-wasm-fmt-cst`, on v3.6.0)
  exports `tokenize`, `parseCst`, `tokenTypeName`, `ruleNames`; positions are code points plus
  `utf16Start`/`utf16End`; root rule `compilation_unit`. The "Done when" check against that build
  prints `true true 0 compilation_unit`, broken input round-trips. Not yet merged onto 3.7.x,
  released or published: owner step. Until then the extension keeps 3.7.2 and the port
  feature-detects `parseCst` (whitespace-only fallback).
- U4. (to check) Null dereference in `TaskBuildSymbolTree::visitPackageScope` when a package name
  matches a type name (around 373-375).
- U5. The same label in sibling `if`/`select` branches is reported as a duplicate (CLI agrees;
  `if (sel) { L: do A; } else { L: do A; }`). LRM check still open: are branches label scopes?
  Test: `no-spurious-duplicates.test.ts` case 8 (`it.fails`).
- U6. `compile has` depends on unit order and scope. Inside `package p`, unqualified
  `compile if (!compile has(T)) { struct T {} }` declares T twice in either order;
  `has(p::T)` works only when the definition's file comes first. CLI agrees.
  Test: `no-spurious-duplicates.test.ts` cases 9a, 9b, 9d (`it.fails`).
- U7. Ruling R22: unqualified enum items outside an enum context are errors in 3.7.2 (18 in
  corpus `example2`, e.g. `csr.src_mode = DMA_ADDR_INCR;`). Corpus or pssparser to settle.
  Test: `clean-corpus.test.ts` (known failures).
- U8. Corpus `lexical/operators.pss` does not parse (`a = -b;`, `iff`, `dist ... :=` in
  constraints). Corpus or pssparser to settle. Test: `clean-corpus.test.ts`.
- U9. LRM 20.2.2 check fires on the corpus stdlib's `add_executor(executor_base_c exe)` (no
  `ref`). Seen with the CLI only: the server leaves stdlib copies out of the link (Step 3 item 4).
- U10. An escaped identifier containing `+` does not resolve: `int \busa+index ;` then
  `constraint { \busa+index > 0; }` gives "unknown identifier 'busa+index'" (CLI and WASM agree).
  Test: `clean-corpus.test.ts` (`lexical/escaped_identifiers.pss`).
- U11. A duplicate diagnostic with an empty name: loading the corpus stdlib copy beside the
  built-in one gives "duplicate declaration of ''" at `struct addr_handle_t { }`
  (`stdlib/addr_reg_pkg.pss:17`; CLI and WASM agree). Seen with the CLI only: the server leaves
  stdlib copies out of the link (Step 3 item 4).
