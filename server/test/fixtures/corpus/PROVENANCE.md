# Vendored pss-corpus subset

Frozen test input for `test/core/corpus/clean-corpus.test.ts`. Do not edit,
reformat or "fix" these files; re-vendor deliberately instead.

- Source: pss-corpus (`git.dvkit.org` psstools/pss-corpus), Apache 2.0 (`LICENSE` here).
- Commit: `c8d5f37400fa77fde22a1a52455936f990c142a1` (2026-12-04).
- Copied: `curated/<bucket>/` for every bucket that the corpus `manifest.toml`
  marks `parses = true`: example2, language-ref, lexical, lrm31, peakrdl,
  pss31, stdlib. Not copied: `pathological` (`parses = false`) and
  `compliance/`.

To re-vendor: check out the new commit of pss-corpus, replace each bucket
directory here with `curated/<bucket>/`, update the commit above, run
`PSS_CORPUS_WRITE_KNOWN=1 npx vitest run test/core/corpus` in `server/`, and
give every new entry of `known-failures.json` a reason.
