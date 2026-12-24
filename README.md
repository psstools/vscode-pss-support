# VSCode PSS Support

Language support for the Accellera Portable Test and Stimulus Standard (PSS) 3.1.

**Documentation: <https://psstools.github.io/vscode-pss-support/>**

Files are parsed by [pssparser](https://github.com/PSSTools/pssparser) 3.8.0,
compiled to WebAssembly and run inside the extension: no Python, Java or
native build is needed.

![A PSS model in VS Code: the outline on the left, and the hover text of an action](https://raw.githubusercontent.com/PSSTools/vscode-pss-support/master/docs/images/overview.png)

## PSS 3.1

- Every 3.1 keyword is coloured; annotations (`@name`), template regions in
  `"""` strings (`{{ }}`, `{% %}`), exec tags and 3.1 number literals too.
- Annotations, generic constraints, `mutable`/`instance`/`numeric`/`soft`,
  action initializers (`{.f = v}`) and names inside template regions get
  outline entries, hover, completion and go-to-definition.
- Deprecated constructs (`dynamic constraint`, brace-less `compile if`,
  `.size`/`.sum` without parentheses) are warnings, and diagnostics link to
  their documentation and cite the LRM sections.

## Features

**Navigation**
- Outline view with full declaration hierarchy
- Go to Definition (`F12`) -- across files
- Find All References (`Shift+F12`), except actions traversed with `do`
- Call Hierarchy -- action composition via `do` traversals
- Type Hierarchy -- inheritance chains and extensions
- Workspace Symbol Search (`Ctrl+T`)

**Editing**
- Context-sensitive completions with trigger characters `.` `:` `@` `<`
- Signature help for generic constraints
- Rename (`F2`) by name: check the changes, see
  [the limits](https://psstools.github.io/vscode-pss-support/features/navigation.html#rename)
- Code actions -- import suggestions for unresolved types
- 54 snippets
- Document formatting: the layout rules of `pssfmt`, styled by the nearest
  `.pssfmt` file; comments and strings are kept as written, and a file that
  does not parse is left alone

**Analysis**
- Syntax and semantic diagnostics from pssparser as you type (unknown types,
  duplicates, circular inheritance, deprecations)
- Semantic tokens for AST-aware syntax highlighting

![Two unknown types and a deprecated constraint, marked in the editor and listed in the Problems panel](https://raw.githubusercontent.com/PSSTools/vscode-pss-support/master/docs/images/diagnostics.png)

**Visualization**
- Activity diagrams with click-to-navigate: a first version that draws all steps
  in one column, see [what it shows](https://psstools.github.io/vscode-pss-support/features/diagrams.html)
- CodeLens showing reference counts and base types

## Quick Start

1. Install the extension
2. Open a folder with `.pss` files
3. Outline, diagnostics, and completions activate automatically

## Keyboard Shortcuts

| Action | Shortcut |
|--------|----------|
| Go to Definition | `F12` |
| Find All References | `Shift+F12` |
| Rename | `F2` |
| Go to Symbol in File | `Ctrl+Shift+O` |
| Workspace Symbols | `Ctrl+T` |
| Trigger Completions | `Ctrl+Space` |
| Format Document | `Shift+Alt+F` (Linux: `Ctrl+Shift+I`) |

## Configuration

Create `.pssconfig.json` in your workspace root for project settings
(which files to index, and formatting). See
[the configuration page](https://psstools.github.io/vscode-pss-support/reference/configuration.html).

## Other editors

The language server behind this extension is a package of its own,
`@psstools/pss-language-server`. It works with any LSP client, including
Neovim, Emacs and Helix. It is not on npm yet; the
[language server page](https://psstools.github.io/vscode-pss-support/reference/language-server.html)
says how to install it from a checkout.

It provides the command `pss-ls`; have your editor start `pss-ls --stdio` for `*.pss`
files. The [package README](server/README.md) has the setup for each editor.

## Command-line checking

To check PSS files from the command line or in CI, use the `pssparser`
command from the pssparser Python package (`pip install pssparser`).

## Development

`npm run bootstrap` installs the prebuilt pssparser package (the default);
`npm run bootstrap:source` builds the parser from source instead (needs Java
and a C++ toolchain). See
[the contributing page](https://psstools.github.io/vscode-pss-support/development/contributing.html) for build instructions.

## Requirements

- VS Code >= 1.75.0
- Node.js >= 18 (development only)

## License

Apache 2.0 -- see [LICENSE](LICENSE).
