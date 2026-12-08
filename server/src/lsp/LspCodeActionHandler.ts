import {
  CodeActionParams,
  CodeAction as LspCodeAction,
  CodeActionKind,
  WorkspaceEdit,
} from 'vscode-languageserver/node.js';
import { getCodeActions } from '../core/services/CodeActionService.js';
import { WorkspaceIndex } from '../core/index/WorkspaceIndex.js';
import { convertDiagnostic } from './LspTypeConverters.js';
import { Diagnostic } from '../core/types/Diagnostic.js';
import { ClientSupport, FULL_SUPPORT } from './ClientSupport.js';

export function handleCodeAction(
  params: CodeActionParams,
  index: WorkspaceIndex,
  support: ClientSupport = FULL_SUPPORT,
): LspCodeAction[] {
  // Convert LSP diagnostics back to model diagnostics
  const modelDiags: Diagnostic[] = params.context.diagnostics.map(d => ({
    range: d.range,
    severity: d.severity as any,
    code: d.code as string | undefined,
    source: d.source,
    message: d.message,
  }));

  const actions = getCodeActions(
    params.textDocument.uri,
    params.range,
    modelDiags,
    index,
  );

  return actions.map(a => {
    const changes: { [uri: string]: Array<{ range: any; newText: string }> } = {};
    for (const [uri, edits] of a.edits) {
      changes[uri] = edits.map(e => ({ range: e.range, newText: e.newText }));
    }

    return {
      title: a.title,
      kind: a.kind === 'quickfix' ? CodeActionKind.QuickFix : CodeActionKind.Source,
      diagnostics: a.diagnostics?.map(d => convertDiagnostic(d, support)),
      edit: { changes },
    };
  });
}
