Formatting
==========

Document Formatting
-------------------

Press ``Shift+Alt+F`` (or right-click → **Format Document**) to reformat the
current file. The formatter only changes whitespace:

- it re-indents each line by its brace depth;
- it removes trailing blanks;
- it adds a final newline (``format.insertFinalNewline``).

It never changes code, comments or strings: ``"""`` template strings are kept
byte for byte, continuation lines inside ``( )`` and ``[ ]`` keep their
alignment, and regions between ``// pssfmt off`` and ``// pssfmt on`` are left
alone. A file that does not parse, or whose braces do not balance, is not
changed at all.

Layout in the style of the ``pssfmt`` formatter (line breaking, spacing
around operators, aligned declarations) is planned once the parser exposes
the syntax tree it needs.

The indent width is ``format.indentSize`` in ``.pssconfig.json``. See
:doc:`/reference/configuration` for details.

Range Formatting
----------------

**Format Selection** is accepted, but formats the whole file: the edits are
whitespace-only, so this is always safe.

Folding
-------

Brace-delimited blocks can be folded and unfolded:

- Type bodies (``action``, ``component``, ``struct``, …)
- ``constraint`` and ``activity`` blocks
- ``exec`` blocks
- Multi-line ``/* … */`` comments
- Consecutive ``import`` statements are grouped into a single foldable region

Use ``Ctrl+K Ctrl+0`` to fold all and ``Ctrl+K Ctrl+J`` to unfold all.
