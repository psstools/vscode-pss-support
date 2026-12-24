Getting Started
===============

Installation
------------

The extension needs VS Code 1.75.0 or newer. Install it from the VS Code
Marketplace: search for "PSS" in the Extensions view, or run

.. code-block:: console

   $ code --install-extension matthew-ballance.vscode-pss-support

.. _install-from-source:

Installing the current version from source
------------------------------------------

The Marketplace has version 0.3.0. To use what these pages describe before
0.4.0 is released, build a ``.vsix`` file and install it. This needs Node.js
and npm:

.. code-block:: console

   $ git clone https://github.com/PSSTools/vscode-pss-support
   $ cd vscode-pss-support
   $ npm install
   $ npm run package:vsix
   $ code --install-extension vscode-pss-support-0.0.0.vsix

A build from a checkout is always numbered 0.0.0.

First Steps
-----------

1. Open a folder containing ``.pss`` files
2. The extension activates automatically for ``.pss`` files
3. The Outline panel shows your declarations
4. Hover, go to definition and completion work once the folder is indexed

To try it on the model in these pages, open the folder ``docs/examples`` of the
`repository <https://github.com/PSSTools/vscode-pss-support/tree/master/docs/examples>`__.
Its ``uart.pss`` has errors on purpose.
