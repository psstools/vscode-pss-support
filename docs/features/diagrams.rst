Diagrams
========

An activity can be drawn as a graph. Click **View Activity Diagram** above an
``activity`` block, or right-click below its first line and choose
**PSS: View Activity Diagram**. The command is also in the Command Palette
(``Ctrl+Shift+P``).

The diagram opens in a panel of its own:

- **Boxes** are action traversals, joined in the order they run.
- **Fork and join bars** surround the branches of ``parallel``, ``schedule``
  and ``replicate``.
- **Diamonds** are ``if``, ``select``, ``match`` and ``repeat ... while``.
- **Dashed edges** lead back to the start of a ``repeat`` or ``foreach``.

Click a node to jump to its line in the editor.

``bind`` statements and constraints in the activity are not drawn. The
command uses the last activity that starts at or above the cursor, so with
the cursor after an activity it still draws that one. The diagram does not
follow later edits; run the command again.
