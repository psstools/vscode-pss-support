Navigation
==========

These work across all ``.pss`` files of the open folder.

Outline
-------

The Outline panel, or ``Ctrl+Shift+O``, shows the declarations of the current
file as a tree: packages, components, actions, structs, enums, annotations,
fields and generic constraints. Ordinary constraints and activities are not listed.

Go to Definition
----------------

Press ``F12`` or ``Ctrl+Click`` on the name of a type, a field or an action in
an activity to jump to its declaration. It does not work on the package name in an
``import``.

Find All References
-------------------

Press ``Shift+F12`` on a **declaration** to list the places that use the
name: field types, base types, extensions.

.. warning::

   Actions traversed by type (``do my_action;``) are not in the list. Use the
   call hierarchy to find those.

Workspace Symbol Search
-----------------------

Press ``Ctrl+T`` and type any part of a name, in either case, to find a
declaration in the workspace.

Call Hierarchy
--------------

Press ``Shift+Alt+H`` on the declaration of an action. The incoming calls are
shown first; the telephone button above the list switches direction:

- **Outgoing calls**: the actions its activity traverses.
- **Incoming calls**: the actions whose activities traverse it.

.. warning::

   Both lists have only the traversals directly in an activity or inside
   ``sequence``, ``parallel`` and ``schedule``. Those inside ``repeat``,
   ``foreach``, ``if``, ``match``, ``select`` and ``replicate`` are missing.

Type Hierarchy
--------------

Right-click the declaration of a type and choose **Show Type Hierarchy**:

- **Supertypes**: the chain of base types.
- **Subtypes**: the types that inherit from it directly, and its ``extend``
  declarations.

.. _rename:

Rename Symbol
-------------

Press ``F2`` on a declaration to rename it.

.. warning::

   Rename goes by name only. It also changes declarations with the same name
   in unrelated types and files, and it misses uses of a field in constraints
   and actions traversed by type (``do my_action;``). Look at every
   change before you save: use it for names that are unique in the workspace,
   or use search and replace.

.. _code-actions:

Code Actions
------------

There is one quick fix. On an unknown type that a package in the workspace
declares, the lightbulb offers **Import 'base_s' from 'types_pkg'**, which adds
``import types_pkg::base_s;`` at the top of the file.

Hover
-----

Hover over a name to see its declaration and its doc comment, and for a name
declared in another file, which file that is. The PSS 3.1 keywords ``mutable``,
``instance``, ``numeric`` and ``soft`` are explained too. Widths are not shown:
``bit[8]`` appears as ``bit``.
