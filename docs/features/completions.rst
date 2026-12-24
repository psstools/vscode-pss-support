Completions
===========

Completion
----------

Suggestions appear as you type, or with ``Ctrl+Space``. What is offered depends
on where the cursor is:

.. list-table::
   :header-rows: 1
   :widths: 32 68

   * - Where
     - Suggestions
   * - Top level of a file
     - Declaration keywords and the types of the workspace
   * - Body of an action, struct or component
     - The keywords allowed there and the visible types
   * - Constraint
     - The same list as the enclosing type; constraint keywords and field
       names are not offered yet
   * - ``exec`` block
     - Statement keywords, fields and the visible types
   * - Activity
     - ``do``, ``parallel``, ``select``, ``repeat``, ... and the actions
   * - After ``do``
     - Actions first, then the other types. Press ``Ctrl+Space`` after the space
   * - After ``.``
     - The members of a field's type, inside a constraint. In ``exec`` blocks
       nothing is offered yet
   * - In an action initializer (``do my_a {.``)
     - The fields of the action
   * - After ``package::``
     - The contents of the package
   * - After ``@``
     - Annotations
   * - After ``import``
     - Package names
   * - After ``<``
     - Arguments for the template parameter

The characters ``.``, ``:``, ``@`` and ``<`` open the list by themselves.

.. figure:: ../images/completion.png
   :alt: The completion list after the keyword do in an activity

   ``Ctrl+Space`` after ``do`` in an activity.

Signature Help
--------------

Inside the parentheses of a generic constraint, such as ``less_than(x, 3)``,
the editor shows its parameters and highlights the current one. Calls to
functions do not show this yet.

Snippets
--------

Type a prefix and press ``Tab``:

**Types**
  ``action``, ``abstract action``, ``template action``, ``component``,
  ``struct``, ``buffer``, ``resource``, ``stream``, ``state``, ``enum``,
  ``package``, ``import``, ``monitor``, ``annotation``, ``typedef``

**Constraints**
  ``constraint``, ``constraint foreach``, ``constraint forall``,
  ``constraint implies``, ``constraint generic``, ``constraint generic value``,
  ``soft``, ``dynamic constraint`` (deprecated in PSS 3.1)

**Exec blocks**
  ``exec body``, ``exec pre_solve``, ``exec post_solve``, ``exec init_down``,
  ``exec init_up``, ``exec tagged``, ``exec template``

**Functions and coverage**
  ``function``, ``pure function``, ``export function``, ``covergroup``

**Extensions**
  ``extend action``, ``extend component``, ``extend struct``, ``extend enum``

**Fields**
  ``rand``, ``mutable``, ``input``, ``output``, ``lock``, ``share``, ``@``

**Activities**
  ``activity``, ``parallel``, ``schedule``, ``select``, ``replicate``,
  ``repeat``, ``match``, ``do with initializer``, ``overlap``

CodeLens
--------

Small links above declarations show:

- **N references**: how often the type is used. Click to list the uses. Actions
  traversed by type (``do my_action;``) are not counted.
- **extends base**: the base type.
- **View Activity Diagram**, above an activity: see :doc:`diagrams`.
