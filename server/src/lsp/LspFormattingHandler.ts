import {
  DocumentFormattingParams,
  DocumentRangeFormattingParams,
  TextEdit as LspTextEdit,
} from 'vscode-languageserver/node.js';
import { formatFile, type StyleFileSource } from '../core/services/FormatterService.js';
import { ConfigError } from '../core/format/Config.js';
import { WorkspaceIndex } from '../core/index/WorkspaceIndex.js';
import { IConfiguration } from '../core/io/IConfiguration.js';

/**
 * Format with the `.pssfmt` found through `files`. A broken one formats
 * nothing and is reported through `onConfigError` (the server shows it).
 */
export function handleFormatting(
  params: DocumentFormattingParams,
  index: WorkspaceIndex,
  config?: IConfiguration,
  files?: StyleFileSource,
  onConfigError?: (message: string) => void,
): LspTextEdit[] {
  try {
    const edits = formatFile(params.textDocument.uri, index, config, undefined, files);
    return edits.map(e => ({ range: e.range, newText: e.newText }));
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    onConfigError?.(`PSS format: ${e.message}`);
    return [];
  }
}

export function handleRangeFormatting(
  params: DocumentRangeFormattingParams,
  index: WorkspaceIndex,
  config?: IConfiguration,
  files?: StyleFileSource,
  onConfigError?: (message: string) => void,
): LspTextEdit[] {
  // The range is not narrowed yet: the whole file is formatted.
  return handleFormatting(params, index, config, files, onConfigError);
}
