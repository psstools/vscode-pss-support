Diagrams
========

An activity can be drawn as a graph. Click **View Activity Diagram** above an
``activity`` block, or right-click below its first line and choose
**PSS: View Activity Diagram**. The command is also in the Command Palette
(``Ctrl+Shift+P``).

The diagram opens in a panel beside the editor:

.. figure:: ../images/diagram.png
   :alt: An activity in the editor and its diagram in the panel beside it

- **Boxes** are action traversals and loops.
- **Bars** are the start and end of ``parallel``, ``schedule`` and
  ``replicate``.
- **Diamonds** are ``if``, ``select``, ``match`` and ``repeat ... while``.

Click a node to go to its line. The file opens in the diagram's own column, in
front of the diagram; click the **Activity Diagram** tab to return to it.

What it does not show yet
-------------------------

.. warning::

   This is a first version. All nodes are drawn in **one column**, and lines
   between nodes that are not neighbours run behind the nodes between them. So
   read it as a list of the steps, not as a flow chart:

   - the branches of a ``parallel`` or an ``if`` are below each other, after the
     ``join`` or ``merge`` node, not side by side;
   - ``end`` is always the second node, right below ``start``;
   - the diagram is cut off at the bottom of the panel, and scrolling does not
     show the rest. Make the window taller to see more.

``bind`` statements and constraints in the activity are not drawn. The
command uses the last activity that starts at or above the cursor, so with
the cursor after an activity it still draws that one. The diagram does not
follow later edits; run the command again.
