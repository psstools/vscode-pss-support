Diagnostic Reference
====================

Diagnostics come from pssparser and keep its codes. In the editor the code is a
link to the explanation; the full list is in
`pssparser's rule reference <https://psstools.github.io/pssparser/lint-rules.html>`__.

Common codes
------------

.. list-table::
   :header-rows: 1
   :widths: 14 14 32 40

   * - Code
     - Severity
     - Meaning
     - Example message
   * - ``PSS002``
     - Error
     - Unknown type, identifier or package
     - ``unknown type 'nope_t'``
   * - ``PSS003``
     - Error
     - Two declarations with one name in the same scope, or in a type and
       its extension
     - ``duplicate declaration of 's_a'``
   * - ``PSS021``
     - Error
     - The file ends too early
     - ``unclosed '{' for component 'c'``
   * - ``PSS022``
     - Error
     - A name is missing
     - ``expected identifier before 'int' in component 'c'``
   * - ``PSS058``
     - Error
     - ``extend`` names the wrong kind of type
     - ``'extend struct' names 'k_a', which is an action; write 'extend
       action k_a' (17.2)``
   * - ``PSS059``
     - Error
     - Circular inheritance
     - ``cyclic inheritance: 'a_s' -> 'b_s' -> 'a_s'``
   * - ``LINT601``
     - Warning
     - Deprecated ``compile if`` without braces
     -
   * - ``LINT602``
     - Warning
     - Use of a deprecated ``dynamic`` constraint
     -
   * - ``LINT603``
     - Warning
     - Another deprecated construct
     - ``dynamic constraints are deprecated; write 'constraint d()', ...``

One code is the extension's own: ``stdlib-copy`` (information) marks a workspace
file that is a copy of a standard-library file. The file is not checked; the
parser's built-in library is used. See :doc:`configuration`.

What a diagnostic carries
-------------------------

For those who write an LSP client:

* ``source`` is ``"pss"``;
* ``code`` is one of the codes above. A few messages have none;
* ``codeDescription.href`` is the link to the explanation;
* ``tags`` holds ``Deprecated`` for the three ``LINT60x`` codes;
* ``relatedInformation`` holds other places involved, when the parser gives
  them.
