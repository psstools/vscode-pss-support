/**
 * Owns the one WASM instance in the process and hands out `Parser`s.
 *
 * The WASM module has to be loaded asynchronously, but nothing downstream of
 * here should have to be async because of it: `WorkspaceIndex` is called from
 * LSP handlers and from 75 test sites, all of which are synchronous today.
 * Making them async to accommodate a one-time load would be a wide change for
 * a startup detail.
 *
 * So the await happens exactly once, at module scope. ESM guarantees a module
 * body runs to completion before any importer's body runs, which means every
 * consumer of `newParser()` observes an initialised module without doing
 * anything to arrange it. This is the payoff for the server being ESM: the
 * same guarantee is unavailable in CommonJS, where the only route to an
 * ESM-only dependency is `await import()` at some caller's expense.
 */
import * as pssparser from '@psstools/pssparser';
import { Parser, initPssParser } from '@psstools/pssparser';

import { cstApiOf, type CstApi } from '../format/Cst.js';

const wasm = await initPssParser();

/**
 * The formatter's token/CST API, or `undefined` when the installed parser
 * predates it (3.7.2 has no `parseCst`). Read after initialisation above.
 */
export const formatterCstApi: CstApi | undefined = cstApiOf(pssparser);

/**
 * A fresh parser with its own WASM-side session.
 *
 * One per `WorkspaceIndex` rather than one shared: sessions accumulate parsed
 * units, so two indexes sharing a session would see each other's files. Tests
 * construct indexes freely and must stay independent.
 *
 * The caller owns it and must `dispose()` it -- the WASM heap is not reachable
 * by the JavaScript garbage collector.
 */
export function newParser(): Parser {
  // Doc comments are not collected by default, and this server renders them on
  // hover. Off, the feature degrades to a bare signature with no explanation
  // of why -- so it is enabled here rather than at any single call site.
  return new Parser(new wasm.ParserSession(), { collectDocstrings: true });
}

/** One file of the standard library compiled into the parser. */
export interface CoreLibraryFile {
  name: string;
  text: string;
}

let coreLibrary: CoreLibraryFile[] | undefined;

/**
 * The standard library files the parser loads on its own (`std_pkg.pss`,
 * `addr_reg_pkg.pss`, ...). Empty with a core too old to list them.
 */
export function coreLibraryFiles(): readonly CoreLibraryFile[] {
  if (coreLibrary === undefined) {
    const session = new wasm.ParserSession();
    try {
      const json = session.coreLibrarySourcesJson?.();
      coreLibrary = json ? (JSON.parse(json) as CoreLibraryFile[]).map(f => ({ name: f.name, text: f.text })) : [];
    } finally {
      session.delete();
    }
  }
  return coreLibrary;
}
