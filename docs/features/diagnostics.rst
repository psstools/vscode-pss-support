Diagnostics
===========

The extension checks your files as you edit. Problems appear as squiggles in
the editor and in the **Problems** panel (``Ctrl+Shift+M``).

All checking is done by `pssparser <https://psstools.github.io/pssparser/>`__,
on every ``.pss`` file of the workspace together, so a type declared in one
file is known in the others. For this model:

.. code-block:: text

   struct pkt_s {
     rand int size;
     constraint { sise < 4; }
   }

the editor shows ``unknown identifier 'sise'; did you mean 'size'?`` with the
code ``PSS002``.

.. figure:: ../images/diagnostics.png
   :alt: Problems marked in the editor and listed in the Problems panel

   Two unknown types and a deprecated ``dynamic constraint``, in the editor and in
   the Problems panel.

What is reported
----------------

* **Syntax errors**: unclosed braces, unexpected tokens, keywords used as names.
* **Semantic errors**: unknown types and identifiers, duplicate declarations,
  an ``extend`` of the wrong kind, circular inheritance, and the other errors
  of the parser's linker.
* **Deprecated constructs**, as warnings, struck through where the theme
  supports it: ``dynamic constraint``, ``compile if`` without braces, and
  ``.size`` or ``.sum`` without parentheses.

The code of a diagnostic is a link to its explanation in pssparser's
documentation. :doc:`/reference/diagnostics` lists the common ones.

An unknown type that a package of the workspace declares has a quick fix; see
:ref:`code-actions`.

Style rules
-----------

The extension does not run style or lint rules yet, apart from the
deprecations above. The ``lint.rules`` keys of ``.pssconfig.json`` are accepted
and have no effect. To lint a project, run
`pssparser <https://psstools.github.io/pssparser/lint.html>`__ from the command
line or in CI.

Semantic colours
----------------

Beyond the grammar's colouring, names are coloured by what they mean: types,
fields, enum members, functions, parameters, packages and annotations. Declarations,
``rand``, ``const``, ``static`` and ``mutable`` fields carry modifiers that a
theme can style.
