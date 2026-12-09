Configuration
=============

There are two independent mechanisms, and which one a setting belongs to is not
a matter of preference:

* **VS Code settings** (``File → Preferences → Settings``) — two keys, both
  about the editor integration itself.
* **A** ``.pssconfig.json`` **file** in the workspace root — everything about
  which PSS sources are indexed and how they are formatted and linted. These
  are *not* VS Code settings and do not appear in the Settings UI.

VS Code Settings
----------------

.. list-table::
   :header-rows: 1
   :widths: 32 12 14 42

   * - Setting
     - Type
     - Default
     - Description
   * - ``pss.trace.server``
     - string
     - ``"off"``
     - LSP protocol tracing level: ``"off"``, ``"messages"``, or ``"verbose"``.
       Handled by the language-client library.
   * - ``pss.maxNumberOfProblems``
     - number
     - 100
     - **Declared but not yet honoured.** The server does not read it, so
       changing it has no effect today. Wiring it is part of the diagnostics
       work (the ``PSS029`` error cap).

That is the complete list. A test asserts that
``pss.maxNumberOfProblems`` is the *only* declared-and-unread setting, so this
gap cannot quietly grow.

Project Configuration File
--------------------------

Create ``.pssconfig.json`` in your workspace root. It is read once, when the
server initializes against the first workspace root; ``include`` and
``exclude`` are read from each workspace folder's own file.

.. code-block:: json

   {
     "format": {
       "indentSize": 4,
       "insertFinalNewline": true
     },
     "lint": {
       "rules": {
         "no-empty-constraint": true,
         "no-unused-field": true,
         "naming-convention": false,
         "max-activity-depth": true,
         "no-unreachable-branch": true
       }
     }
   }

Honoured fields
^^^^^^^^^^^^^^^

.. list-table::
   :header-rows: 1
   :widths: 40 12 14 34

   * - Field
     - Type
     - Default
     - Description
   * - ``include``
     - string[]
     - (all)
     - If set, only ``.pss`` files matching one of these patterns are indexed.
   * - ``exclude``
     - string[]
     - (none)
     - Files and folders not to index, in addition to the built-in list below.
   * - ``format.indentSize``
     - number
     - 4
     - Spaces per indentation level. A ``.pssfmt`` file, when found, wins.
   * - ``format.insertFinalNewline``
     - boolean
     - true
     - Insert a newline at end of file when formatting. A ``.pssfmt`` file, when found, wins.
   * - ``lint.rules.no-empty-constraint``
     - boolean
     - true
     - Warn on empty ``constraint`` blocks.
   * - ``lint.rules.no-unused-field``
     - boolean
     - true
     - Warn on fields that are never referenced.
   * - ``lint.rules.naming-convention``
     - boolean
     - true
     - Suggest naming-convention fixes.
   * - ``lint.rules.max-activity-depth``
     - boolean
     - true
     - Warn on deeply nested activities.
   * - ``lint.rules.no-unreachable-branch``
     - boolean
     - true
     - Warn on branches that can never be taken.

Which files are indexed
^^^^^^^^^^^^^^^^^^^^^^^

Every ``.pss`` file under each workspace folder is indexed, except:

* dot-directories, ``node_modules``, ``build`` and ``out``;
* ``packages/`` next to an ``ivpm.yaml`` (installed dependencies);
* anything matched by ``exclude``, or not matched by ``include``, in that
  folder's ``.pssconfig.json``.

Patterns are written like ``.gitignore`` lines, relative to the workspace
folder: a pattern without ``/`` (``gen``) matches a name at any depth, a
pattern with ``/`` (``src/gen``) is anchored at the folder, ``*`` and ``?``
match within one name and ``**`` any number of folders. A pattern that
matches a folder matches everything in it. Symbolic links are followed once:
a file reached twice is indexed once.

A workspace file named like a standard-library file (``std_pkg.pss``,
``addr_reg_pkg.pss``, ...) that declares only that file's packages is not
indexed: the parser's built-in library is used, and the file gets one
information message saying so.

Accepted but not yet honoured
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

These keys are part of the ``.pssconfig.json`` schema and are parsed without
error, but nothing currently reads them. They are listed so that a file using
them is not mistaken for a file that is working:

.. list-table::
   :header-rows: 1
   :widths: 26 74

   * - Field
     - Intended meaning
   * - ``standardVersion``
     - PSS standard version. The parser (pssparser 3.8.0) always reads PSS 3.1.
   * - ``defines``
     - Compile-time defines for ``compile if`` expressions.
   * - ``lint.enabled``
     - Master switch for lint diagnostics. Disable rules individually under
       ``lint.rules`` instead.
