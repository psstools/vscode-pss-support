PSS support for VS Code
=======================

This extension makes Visual Studio Code an editor for the Accellera Portable
Test and Stimulus Standard (PSS). It is for anyone who reads or writes ``.pss``
files, and it covers PSS 3.1:

* errors and lint findings as you type;
* outline, go to definition, find references and rename across files;
* completion, hover and signature help;
* formatting, with the layout rules of ``pssfmt``;
* activity diagrams, and a view of resource bindings.

The parser is `pssparser <https://psstools.github.io/pssparser/>`__, compiled to
WebAssembly and run inside the extension, so there is no Python, Java or native
tool to install.

.. code-block:: console

   $ code --install-extension matthew-ballance.vscode-pss-support

Then open a folder with ``.pss`` files. :doc:`getting_started` covers the first
few minutes.

.. note::

   These pages describe version 0.4.0, which is not on the Marketplace yet: the
   Marketplace has 0.3.0. :ref:`install-from-source` says how to build and
   install the current version.

The language server also works on its own with Neovim, Emacs, Helix and other
editors; see :doc:`reference/language-server`.

.. toctree::
   :maxdepth: 2
   :caption: Contents:

   getting_started
   features/index
   reference/index
   development/index

Related tools
-------------

* `pssparser <https://psstools.github.io/pssparser/>`__: the parser, with a
  command-line checker for CI.
* `pssfmt <https://psstools.github.io/pssfmt/>`__: the same formatting from the
  command line.
* `pssc <https://psstools.github.io/pssc/>`__: compiles PSS models to
  runnable tests.
* `All psstools projects <https://psstools.github.io/>`__
