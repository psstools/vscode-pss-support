import {
  ScopeChild,
  Scope,
  FunctionDefinition,
  FunctionPrototype,
  FunctionParamDecl,
  DataTypeBool,
  DataTypeInt,
  DataTypeString,
  DataTypeFloat,
  DataTypeUserDefined,
} from '../ast/generated/index.js';
import { SourcePosition } from '../types/SourcePosition.js';
import { WorkspaceIndex } from '../index/WorkspaceIndex.js';
import {
  findExprIdAtPosition,
  findNodeAtPosition,
  genericConstraintParamLabel,
  genericConstraintSignature,
  GenericConstraint,
  isGenericConstraint,
} from '../ast/ASTUtils.js';

export interface SignatureResult {
  label: string;
  documentation?: string;
  parameters: ParameterInfo[];
  activeParameter: number;
}

export interface ParameterInfo {
  label: string;
  documentation?: string;
}

/**
 * Detect if cursor is inside a function parameter list and return
 * signature help with active parameter tracking.
 */
export function getSignatureHelp(
  uri: string,
  position: SourcePosition,
  index: WorkspaceIndex,
): SignatureResult | undefined {
  const ast = index.getAST(uri);
  if (!ast) return undefined;

  // Inside the argument list of a call to a generic constraint.
  const call = findEnclosingCall(index.getText(uri), position);
  if (call) {
    const ref = findExprIdAtPosition(ast, call.callee);
    if (ref && isGenericConstraint(ref.decl)) {
      return buildSignatureFromGenericConstraint(ref.decl, call.activeParameter);
    }
  }

  const node = findNodeAtPosition(ast, position);
  if (!node) return undefined;

  // Walk up to find an enclosing function call or definition
  let current: ScopeChild | null = node;
  while (current) {
    if (current instanceof FunctionDefinition && current.proto) {
      return buildSignatureFromProto(current.proto, 0);
    }
    current = current.parent;
  }

  return undefined;
}

/**
 * Scan back from the cursor to the unclosed `(` it sits in, counting the
 * commas at that depth. Returns the position of the name before the `(` and
 * the index of the argument under the cursor; null outside a call. The scan
 * stops at a `;`, `{` or `}` at call depth, which no argument list contains.
 */
export function findEnclosingCall(
  text: string | undefined,
  position: SourcePosition,
): { callee: SourcePosition; activeParameter: number } | null {
  if (!text) return null;
  const lines = text.split('\n');
  if (position.line >= lines.length) return null;
  let line = position.line;
  let ch = Math.min(position.character, lines[line].length) - 1;
  let depth = 0;
  let commas = 0;
  for (;;) {
    if (ch < 0) {
      if (--line < 0) return null;
      ch = lines[line].length - 1;
      continue;
    }
    const c = lines[line][ch];
    if (c === ')' || c === ']') depth++;
    else if (c === '[') depth--;
    else if (c === '(') {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && c === ',') commas++;
    else if (depth === 0 && (c === ';' || c === '{' || c === '}')) return null;
    ch--;
  }
  // `(` found at (line, ch); the callee name ends just before it.
  let end = ch - 1;
  while (end >= 0 && /\s/.test(lines[line][end])) end--;
  if (end < 0 || !/\w/.test(lines[line][end])) return null;
  return { callee: { line, character: end }, activeParameter: commas };
}

function buildSignatureFromGenericConstraint(
  node: GenericConstraint,
  activeParam: number,
): SignatureResult {
  return {
    label: genericConstraintSignature(node),
    documentation: node.docstring?.trim() || undefined,
    parameters: node.parameters.map(p => ({ label: genericConstraintParamLabel(p) })),
    activeParameter: Math.max(0, Math.min(activeParam, node.parameters.length - 1)),
  };
}

function buildSignatureFromProto(
  proto: FunctionPrototype,
  activeParam: number,
): SignatureResult {
  const name = proto.name?.id ?? '?';
  const rtype = getDataTypeName(proto.rtype);
  const params = proto.parameters.map(p => {
    const pName = p.name?.id ?? '?';
    const pType = getDataTypeName(p.type);
    return { label: `${pType} ${pName}`, documentation: undefined };
  });

  const paramLabels = params.map(p => p.label).join(', ');
  const label = `${rtype} ${name}(${paramLabels})`;

  return {
    label,
    documentation: proto.docstring?.trim() || undefined,
    parameters: params,
    activeParameter: Math.min(activeParam, params.length - 1),
  };
}

function getDataTypeName(dt: unknown): string {
  if (!dt) return 'void';
  if (dt instanceof DataTypeBool) return 'bool';
  if (dt instanceof DataTypeInt) return dt.is_signed ? 'int' : 'bit';
  if (dt instanceof DataTypeString) return 'string';
  if (dt instanceof DataTypeFloat) return dt.is_float64 ? 'float64' : 'float32';
  if (dt instanceof DataTypeUserDefined) {
    return dt.type_id?.elems.map(e => e.id?.id).join('::') ?? '?';
  }
  return '?';
}
