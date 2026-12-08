/**
 * Loads the unreleased pssparser build that has `tokenize`/`parseCst`.
 *
 * The installed `@psstools/pssparser` predates the formatter API, so the
 * formatter tests load a dev dist by absolute path. When it is absent the
 * suites skip with `DEV_PARSER_SKIP_REASON`.
 */
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { cstApiOf, type CstApi } from '../../../src/core/format/Cst.js';

/** The dev dist's entry point. Override with `PSSPARSER_DEV_DIST`. */
export const DEV_PSSPARSER_PATH =
  process.env.PSSPARSER_DEV_DIST ??
  '/packets/psstools/pssparser-wasm-fmt-cst/packets/b3ba4434-10e1-4794-b7a3-232110b2c6b9/work/pssparser/ts/dist/index.js';

export const DEV_PARSER_SKIP_REASON = `dev pssparser with tokenize/parseCst not found at ${DEV_PSSPARSER_PATH}`;

let loaded: Promise<CstApi | undefined> | undefined;

/** The dev parser's `CstApi`, initialised; `undefined` when the dist is absent or lacks the API. */
export function loadDevCstApi(): Promise<CstApi | undefined> {
  loaded ??= (async () => {
    if (!existsSync(DEV_PSSPARSER_PATH)) return undefined;
    const mod = (await import(/* @vite-ignore */ pathToFileURL(DEV_PSSPARSER_PATH).href)) as {
      initPssParser?: () => Promise<unknown>;
    };
    await mod.initPssParser?.();
    return cstApiOf(mod);
  })();
  return loaded;
}
