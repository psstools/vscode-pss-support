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
around operators, aligned declarations) is built in and is used when the
parser provides the syntax tree it needs; the released pssparser does not
yet, so Format stays whitespace-only for now.

Style
-----

The style comes from the ``.pssfmt`` file nearest the document, as with the
``pssfmt`` command: the document's folder and its parents are searched for
``.pssfmt``, then for a ``pyproject.toml`` with a ``[tool.pssfmt]`` table,
stopping at the repository root (the folder holding ``.git``, ``.hg`` or
``.svn``) or the workspace root. The first one found is used on its own,
over pssfmt's defaults, so Format gives what ``pssfmt`` gives in that
repository. For example::

    # .pssfmt
    indent_width = 2
    use_tabs = false
    insert_final_newline = true

Without a ``.pssfmt``, the indent width is ``format.indentSize`` and the final
newline ``format.insertFinalNewline`` in ``.pssconfig.json`` (see
:doc:`/reference/configuration`). The editor's own tab size is not used.

A ``.pssfmt`` with an unknown option or a bad value formats nothing, and the
error is shown. Only simple TOML is read in a ``.pssfmt``: ``key = value``
lines with strings, integers and booleans, plus ``[tables]``.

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
