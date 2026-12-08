import {
  DocumentFormattingParams,
  DocumentRangeFormattingParams,
  TextEdit as LspTextEdit,
} from 'vscode-languageserver/node.js';
import { formatFile } from '../core/services/FormatterService.js';
import { WorkspaceIndex } from '../core/index/WorkspaceIndex.js';
import { IConfiguration } from '../core/io/IConfiguration.js';

export function handleFormatting(
  params: DocumentFormattingParams,
  index: WorkspaceIndex,
  config?: IConfiguration,
): LspTextEdit[] {
  const edits = formatFile(params.textDocument.uri, index, config);
  return edits.map(e => ({ range: e.range, newText: e.newText }));
}

export function handleRangeFormatting(
  params: DocumentRangeFormattingParams,
  index: WorkspaceIndex,
  config?: IConfiguration,
): LspTextEdit[] {
  // Whitespace-only edits are cheap and safe file-wide; the range is not narrowed yet.
  const edits = formatFile(params.textDocument.uri, index, config);
  return edits.map(e => ({ range: e.range, newText: e.newText }));
}
