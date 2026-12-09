/**
 * The formatter's token/CST API from the installed `@psstools/pssparser`.
 *
 * 3.8.0 is the first release with `tokenize`/`parseCst`; an older parser is
 * an install error, so the formatter tests fail rather than skip.
 */
import type { CstApi } from '../../../src/core/format/Cst.js';
import { formatterCstApi } from '../../../src/core/parser/ParserHost.js';

if (!formatterCstApi) {
  throw new Error('the installed @psstools/pssparser has no tokenize/parseCst (3.8.0 or later needed)');
}

export const cstApi: CstApi = formatterCstApi;
