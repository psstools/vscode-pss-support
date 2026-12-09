Changelog
=========

Unreleased
----------

PSS 3.1
^^^^^^^
- Parsing uses pssparser 3.8.0 (PSS 3.1), run in-process as WebAssembly. The
  prebuilt package is the default; ``npm run bootstrap:source`` builds the
  parser from source instead.
- Syntax colouring knows every 3.1 keyword, from one shared keyword list.
  Annotations (``@name``), template regions in ``"""`` strings (``{{ }}``, ``{% %}``,
  ``{# #}``), exec tags and 3.1 number literals (floats, ``32'hFF``, ``1_000``) are
  coloured; ``dynamic`` is shown as deprecated.
- Snippets for annotations, generic constraints, ``soft``, ``mutable`` fields,
  ``export target function``, tagged execs, ``"""`` template execs, monitor
  ``overlap`` and ``do T {.f = v}`` initializers.
- Annotations show in the outline, go to their declaration, hover their
  fields and complete after ``@``.
- Generic constraints are outline symbols with hover and signature help; a
  call goes to the constraint it resolves to, including subtype overrides.
- Hover explains ``mutable``, ``instance``, ``numeric`` and ``soft`` (with their LRM
  sections), and a field's hover shows its qualifiers. Semantic colours for
  mutable fields, template parameters and generic constraints.
- Field names complete in action initializers (``{.f = v}``, ``do T {.f}``), and
  go to / hover the field.
- Names inside template regions and exec tags get semantic colours,
  go-to-definition and hover.
- Deprecated constructs (brace-less ``compile if``, ``dynamic constraint``,
  ``.size``/``.sum`` without parentheses) are warnings, struck through where the
  editor supports it. Diagnostics link to their documentation page and cite
  the PSS 3.1 LRM sections.

Fewer false errors
^^^^^^^^^^^^^^^^^^
- No more false "duplicate declaration" errors from:

  - a file indexed twice under different URI spellings (``%3A``, drive-letter
    case, ``!'()*``) or through a symlink;
  - copies of the standard library in the workspace (``std_pkg.pss`` and the
    like): the built-in library is used and the copy gets one information
    message.

- No more false "unknown type" errors from:

  - closing or deleting an open file (a closed workspace file reverts to its
    text on disk);
  - a syntax error in another file: that file's last good text stays linked
    while you edit it.

- Results no longer depend on the order files were opened in.
- The workspace scan skips ``node_modules``, ``build``, ``out``, dot-directories,
  ivpm ``packages/`` and symlink loops, and honours ``include``/``exclude`` in
  ``.pssconfig.json``.
- Startup parses each file once (it used to re-parse the whole workspace
  after every file).

Formatter
^^^^^^^^^
- Format Document re-indents by brace depth, removes trailing blanks and adds
  the final newline, then applies pssfmt's layout rules. It never drops code,
  comments or strings (``"""`` templates are kept byte for byte), skips
  ``// pssfmt off`` ... ``// pssfmt on`` regions, and does nothing to a file
  that does not parse. The previous formatter could drop constraints, execs,
  comments and annotations.
- pssfmt's layout rules (declarations, expressions, constraints, activities,
  functions, exec blocks, templates) are ported to the language server and
  pass pssfmt's golden cases. They work on the formatting syntax tree of
  pssparser 3.8.0, which the extension now uses. If their output fails the
  formatter's safety check, Format Document applies the whitespace edits
  alone.
- Format Document reads the ``.pssfmt`` file (or ``pyproject.toml``
  ``[tool.pssfmt]`` table) nearest the document, as pssfmt does, stopping at
  the repository or workspace root. When one is found it wins over
  ``format.indentSize`` / ``format.insertFinalNewline`` in ``.pssconfig.json``;
  ``use_tabs`` indents with tabs. A broken ``.pssfmt`` formats nothing and
  shows the error.

The language server as an npm package
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
- The language server is published on its own as
  ``@psstools/pss-language-server``, for any editor with an LSP client.
  ``npm install -g @psstools/pss-language-server`` installs ``pss-ls``;
  editors start ``pss-ls --stdio``. See :doc:`../reference/language-server`.
- The extension runs the same package, so the extension and npm ship
  identical server code, released together from one tag.
- The server no longer assumes VS Code:

  - it uses ``rootUri`` when the client sends no workspace folders, and
    serves open files when there is no root at all;
  - it asks the client to watch ``*.pss`` files, so changes made outside the
    editor are seen in every editor;
  - hover, document symbols and symbol and completion kinds follow what the
    client says it supports;
  - code lenses, which run VS Code commands, are offered only to VS Code.

0.3.0
-----

Phase 5 — Polish & Extensions
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
- Document formatting (AST-driven, configurable indent).
- Lint service with configurable rules.
- Monitor activity diagram builder.
- Project configuration via ``.pssconfig.json``.
- Resource binding analysis and tree view.
- CodeLens for references and inheritance counts.
- Edit debouncing (300 ms).
- Sphinx documentation site skeleton.
- Condensed README for the VS Code Marketplace.
- Configuration reference docs.

Phase 4 — Advanced Features
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
- Activity diagram visualisation (webview with SVG rendering via ELK.js).
- Rename symbol across workspace.
- Code actions — import suggestions for unresolved types.
- Call hierarchy (action composition via ``do`` traversals).
- Type hierarchy (super/subtypes and extensions).
- Inlay hints (template parameters, action types).
- CodeLens for references and inheritance.
- Diagram generation benchmarks.

Phase 3 — Productivity
^^^^^^^^^^^^^^^^^^^^^^^
- Context-sensitive completions (10 context categories).
- Completion item resolve with lazy documentation loading.
- Signature help for function parameters.
- Workspace symbol search with fuzzy matching.
- Semantic tokens (12 token types, 7 modifiers).
- Folding ranges (brace blocks, import groups).
- 44 code snippets covering all PSS constructs.
- User guide documentation.

Phase 2 — Core Intelligence
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
- Pass 2: type extension application (``extend action``/``struct``/``enum``).
- Pass 2: import resolution.
- Pass 3: reference resolution with cross-file tracking.
- Semantic diagnostics (undefined types, duplicates, circular inheritance).
- Workspace index with dependency graph.
- Hover information (signature, docs, type info).
- Go to Definition (cross-file).
- Find All References.

Phase 1 — Foundation
^^^^^^^^^^^^^^^^^^^^^
- Full PSS 3.1 grammar parsing via ANTLR4.
- TypeScript AST with generated classes from pyastbuilder.
- AST builder covering all grammar productions.
- Pass 1 semantic analysis (symbol table construction).
- Document symbols (outline view).
- Standard library loading.
- MVC architecture with testable core layer.
