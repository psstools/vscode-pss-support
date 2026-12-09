# Vendored pssfmt golden cases

Frozen test input for `test/core/surfaces/pssfmt-goldens.test.ts`. Do not edit,
reformat or "fix" these files; re-vendor deliberately instead.

- Source: pssfmt (`psstools/pssfmt`), Apache 2.0 (`LICENSE` here).
- Commit: `3f7f4b1a3c7d72ad230b45e09ffec3289df22c69` (Release 0.5.1, 2026-10-21).
- Copied: `tests/golden/<case>/{input,expected}.pss`, all 11 cases.
  `expected.pss` is pssfmt's output for `input.pss` with the default style.

pssfmt is not a dependency of this repo (see `ivpm.yaml`): its rules are to be
ported to TypeScript (`docs/development/formatter-design.md`). To re-vendor:
replace each case directory with the new commit's `tests/golden/<case>/`, and
update the commit above.
