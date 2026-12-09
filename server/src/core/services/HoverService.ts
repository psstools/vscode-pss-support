import {
  ScopeChild,
  Scope,
  TypeScope,
  NamedScope,
  NamedScopeChild,
  Action,
  Component,
  Struct,
  Field,
  FieldCompRef,
  FieldRef,
  FieldClaim,
  ActionHandleField,
  EnumDecl,
  EnumItem,
  FunctionDefinition,
  FunctionPrototype,
  ActivityDecl,
  ExecBlock,
  TypedefDeclaration,
  AnnotationDecl,
  Monitor,
  PackageScope,
  DataTypeUserDefined,
  TypeIdentifier,
  ActivityActionTypeTraversal,
  RootSymbolScope,
  TemplateParamDecl,
  TemplateCategoryTypeParamDecl,
  TemplateGenericTypeParamDecl,
  TemplateValueParamDecl,
  enums,
  flags,
} from '../ast/generated/index.js';
import { HoverResult } from '../types/HoverResult.js';
import { SourcePosition } from '../types/SourcePosition.js';
import { SourceRange } from '../types/SourceRange.js';
import { WorkspaceIndex } from '../index/WorkspaceIndex.js';
import {
  execTagFieldDecl, findAnnotationAtPosition, findExprIdAtPosition, findNodeAtPosition, genericConstraintSignature,
  getDataTypeName, getNodeName, isGenericConstraint,
} from '../ast/ASTUtils.js';
import { resolveTypeAtPosition, findSymbolScope } from '../ast/SymbolLookup.js';
import { lspChar } from '../ast/SourceLoc.js';

/**
 * Given a position in a file, produce hover information including
 * signature, doc comment, type info, and annotations.
 */
export function getHover(
  uri: string,
  position: SourcePosition,
  index: WorkspaceIndex,
): HoverResult | undefined {
  const ast = index.getAST(uri);
  if (!ast) return undefined;

  const root = index.getSymbolRoot();

  // A PSS 3.1 qualifier keyword (`mutable`, `soft`, ...): say what it means.
  const keyword = keywordHover(index.getText(uri), position);
  if (keyword) return keyword;

  // A template parameter's own name: `struct S<numeric N>`.
  const tparam = findTemplateParamAtPosition(ast, position);
  if (tparam?.name) {
    const loc = tparam.name.location;
    return {
      contents: '```pss\n' + templateParamSignature(tparam) + '\n```',
      range: {
        start: { line: loc.lineno - 1, character: lspChar(loc) },
        end: { line: loc.lineno - 1, character: lspChar(loc) + (loc.extent > 0 ? loc.extent : tparam.name.id.length) },
      },
    };
  }

  // `@a` names an annotation type: show the type, ranged over the name.
  const annotation = findAnnotationAtPosition(ast, position);
  if (annotation?.type) {
    const decl = root ? resolveTypeAtPosition(annotation.type, position, root) : null;
    const contents = decl ? buildHoverContent(decl, index, uri) : null;
    if (!contents) return undefined;
    const elems = annotation.type.elems;
    const first = elems[0].id?.location;
    const last = elems[elems.length - 1].id?.location;
    const range: SourceRange | undefined = first && last && first.lineno >= 0
      ? {
          start: { line: first.lineno - 1, character: lspChar(first) - 1 },
          end: { line: last.lineno - 1, character: lspChar(last) + (last.extent > 0 ? last.extent : 1) },
        }
      : undefined;
    return { contents, range };
  }

  // A reference pssparser has linked (a generic-constraint call, a field used
  // in an expression): show the declaration it is linked to.
  const ref = findExprIdAtPosition(ast, position);
  const decl = ref ? ref.decl ?? execTagFieldDecl(ast, ref) : null;
  if (ref && decl && (isGenericConstraint(decl) || decl instanceof Field)) {
    const contents = buildHoverContent(decl, index, uri);
    if (!contents) return undefined;
    const loc = ref.location;
    return {
      contents,
      range: {
        start: { line: loc.lineno - 1, character: lspChar(loc) },
        end: { line: loc.lineno - 1, character: lspChar(loc) + (loc.extent > 0 ? loc.extent : ref.id.length) },
      },
    };
  }

  const node = findNodeAtPosition(ast, position);
  if (!node) return undefined;

  // Try resolving a type reference at the cursor position first
  const resolved = root ? resolveTypeRefForHover(node, position, root) : null;

  const contents = resolved
    ? buildHoverContent(resolved, index, uri)
    : buildHoverContent(node, index, uri);
  if (!contents) return undefined;

  // Use the reference node's location for the hover range (not the
  // resolved declaration), so the popup appears at the cursor site.
  const loc = node.location;
  const range: SourceRange | undefined = loc.lineno >= 0
    ? {
        start: { line: loc.lineno - 1, character: lspChar(loc) },
        end: { line: loc.lineno - 1, character: lspChar(loc) + (loc.extent > 0 ? loc.extent : 1) },
      }
    : undefined;

  return { contents, range };
}

function buildHoverContent(node: ScopeChild, index: WorkspaceIndex, uri: string): string | null {
  const parts: string[] = [];

  // Signature line
  const sig = getSignatureLine(node);
  if (sig) {
    parts.push('```pss\n' + sig + '\n```');
  }

  // Doc comment
  if (node.docstring) {
    parts.push(node.docstring.trim());
  }

  // Type information for fields
  const typeInfo = getTypeInfo(node);
  if (typeInfo) {
    parts.push('**Type:** ' + typeInfo);
  }

  // Location info for cross-file references
  const locInfo = getLocationInfo(node, index, uri);
  if (locInfo) {
    parts.push(locInfo);
  }

  // Annotations
  if (node.annotations && node.annotations.length > 0) {
    const annStrings = node.annotations.map(a => {
      const typeName = a.type?.elems.map(e => e.id?.id).join('::') ?? '?';
      return '@' + typeName;
    });
    parts.push('**Annotations:** ' + annStrings.join(', '));
  }

  return parts.length > 0 ? parts.join('\n\n') : null;
}

function getSignatureLine(node: ScopeChild): string | null {
  if (isGenericConstraint(node)) {
    return genericConstraintSignature(node);
  }

  if (node instanceof Action) {
    const abs = node.is_abstract ? 'abstract ' : '';
    const name = node.name?.id ?? '?';
    const superPart = node.super_t
      ? ' : ' + node.super_t.elems.map(e => e.id?.id).join('::')
      : '';
    return `${abs}action ${name}${superPart}`;
  }

  if (node instanceof Component) {
    const name = node.name?.id ?? '?';
    const superPart = node.super_t
      ? ' : ' + node.super_t.elems.map(e => e.id?.id).join('::')
      : '';
    return `component ${name}${superPart}`;
  }

  if (node instanceof Struct) {
    const name = node.name?.id ?? '?';
    const kind = enums.StructKind[node.kind]?.toLowerCase() ?? 'struct';
    const superPart = node.super_t
      ? ' : ' + node.super_t.elems.map(e => e.id?.id).join('::')
      : '';
    return `${kind} ${name}${superPart}`;
  }

  if (node instanceof Monitor) {
    const name = node.name?.id ?? '?';
    return `monitor ${name}`;
  }

  if (node instanceof Field) {
    return `${fieldQualifiers(node)}${getDataTypeName(node.type)} ${node.name?.id ?? '?'}`;
  }

  if (node instanceof FieldCompRef) {
    const name = node.name?.id ?? '?';
    const typeName = node.type?.type_id?.elems.map(e => e.id?.id).join('::') ?? '?';
    return `${typeName} ${name}`;
  }

  if (node instanceof FieldRef) {
    const name = node.name?.id ?? '?';
    const dir = node.is_input ? 'input' : 'output';
    const typeName = node.type?.type_id?.elems.map(e => e.id?.id).join('::') ?? '?';
    return `${dir} ${typeName} ${name}`;
  }

  if (node instanceof FieldClaim) {
    const name = node.name?.id ?? '?';
    const kind = node.is_lock ? 'lock' : 'share';
    const typeName = node.type?.type_id?.elems.map(e => e.id?.id).join('::') ?? '?';
    return `${kind} ${typeName} ${name}`;
  }

  if (node instanceof ActionHandleField) {
    const name = node.name?.id ?? '?';
    const typeName = node.type instanceof DataTypeUserDefined
      ? node.type.type_id?.elems.map(e => e.id?.id).join('::') ?? '?'
      : '?';
    return `action ${typeName} ${name}`;
  }

  if (node instanceof EnumDecl) {
    const name = node.name?.id ?? '?';
    return `enum ${name}`;
  }

  if (node instanceof EnumItem) {
    const name = node.name?.id ?? '?';
    return `enum item ${name}`;
  }

  if (node instanceof FunctionDefinition && node.proto) {
    return getFunctionSignature(node.proto);
  }

  if (node instanceof FunctionPrototype) {
    return getFunctionSignature(node);
  }

  if (node instanceof TypedefDeclaration) {
    const name = getNodeName(node) ?? '?';
    return `typedef ${name}`;
  }

  if (node instanceof AnnotationDecl) {
    // The parameters are the point of an annotation type: list them.
    const name = node.name?.id ?? '?';
    const superPart = node.super_t
      ? ' : ' + node.super_t.elems.map(e => e.id?.id).join('::')
      : '';
    const fields = node.children
      .filter((c): c is Field => c instanceof Field)
      .map(f => `    ${getDataTypeName(f.type)} ${f.name?.id ?? '?'};`);
    return fields.length > 0
      ? `annotation ${name}${superPart} {\n${fields.join('\n')}\n}`
      : `annotation ${name}${superPart} { }`;
  }

  if (node instanceof PackageScope) {
    const path = node.id.map(e => e.id).join('::');
    return `package ${path}`;
  }

  if (node instanceof ActivityDecl) {
    return 'activity';
  }

  return null;
}

/**
 * If the cursor is on a type reference (field type, activity traversal target),
 * resolve it to the declaration AST node so we can show its signature and doc
 * comment instead of the local node's info.
 */
function resolveTypeRefForHover(
  node: ScopeChild,
  position: SourcePosition,
  root: RootSymbolScope,
): ScopeChild | null {
  let typeId: TypeIdentifier | null = null;

  if (node instanceof Field && node.type instanceof DataTypeUserDefined) {
    typeId = node.type.type_id;
  } else if (node instanceof FieldCompRef && node.type) {
    typeId = node.type.type_id;
  } else if (node instanceof FieldRef && node.type) {
    typeId = node.type.type_id;
  } else if (node instanceof FieldClaim && node.type) {
    typeId = node.type.type_id;
  } else if (node instanceof ActionHandleField && node.type instanceof DataTypeUserDefined) {
    typeId = node.type.type_id;
  } else if (node instanceof ActivityActionTypeTraversal && node.target) {
    typeId = node.target.type_id;
  }

  if (!typeId) return null;

  return resolveTypeAtPosition(typeId, position, root);
}

function getFunctionSignature(proto: FunctionPrototype): string {
  const name = proto.name?.id ?? '?';
  const rtype = getDataTypeName(proto.rtype);
  const params = proto.parameters.map(p => {
    const pName = p.name?.id ?? '?';
    const pType = getDataTypeName(p.type);
    return `${pType} ${pName}`;
  }).join(', ');
  return `function ${rtype} ${name}(${params})`;
}

function getTypeInfo(node: ScopeChild): string | null {
  if (node instanceof Field && node.type) {
    return getDataTypeName(node.type);
  }
  return null;
}

/** A field's qualifiers in source order: `private static const`, `mutable`, `instance`, `rand`. */
function fieldQualifiers(node: Field): string {
  const attrs: Array<[flags.FieldAttr, string]> = [
    [flags.FieldAttr.Private, 'private'],
    [flags.FieldAttr.Protected, 'protected'],
    [flags.FieldAttr.Static, 'static'],
    [flags.FieldAttr.Const, 'const'],
    [flags.FieldAttr.Mutable, 'mutable'],
    [flags.FieldAttr.Instance, 'instance'],
    [flags.FieldAttr.Rand, 'rand'],
  ];
  return attrs.filter(([bit]) => node.attr & bit).map(([, word]) => word + ' ').join('');
}

/** PSS 3.1 qualifiers and type categories, explained on hover over the keyword. */
const KEYWORD_DOCS: Record<string, string> = {
  mutable: 'Component data that is not structure: it may still change after `init_up`, '
    + 'during solve-time execution. (LRM 9.1.6)',
  instance: 'A component reference field that names a component instance; '
    + 'only allowed on a component reference. (LRM 9.1.5.3)',
  numeric: 'Type category of any numeric type (`int`, `bit`, enums, `float32`, `float64`), '
    + 'for template and generic-constraint parameters.',
  soft: 'A soft constraint: the solver drops it if it conflicts with the hard constraints. (LRM 13.1.12)',
};

function keywordHover(text: string | undefined, position: SourcePosition): HoverResult | null {
  if (!text) return null;
  const line = text.split(/\r?\n/)[position.line];
  if (line === undefined) return null;
  const isWord = (c: string | undefined) => !!c && /[A-Za-z0-9_]/.test(c);
  let start = position.character;
  let end = position.character;
  while (start > 0 && isWord(line[start - 1])) start--;
  while (isWord(line[end])) end++;
  const word = line.slice(start, end);
  const doc = KEYWORD_DOCS[word];
  if (!doc) return null;
  // Not inside a line comment.
  const comment = line.indexOf('//');
  if (comment >= 0 && comment < start) return null;
  return {
    contents: '```pss\n' + word + '\n```\n\n' + doc,
    range: { start: { line: position.line, character: start }, end: { line: position.line, character: end } },
  };
}

/** `numeric N`, `struct T : base`, `type T = int`, `int W = 8`. */
function templateParamSignature(p: TemplateParamDecl): string {
  const name = p.name?.id ?? '?';
  if (p instanceof TemplateCategoryTypeParamDecl) {
    const category = enums.TypeCategory[p.category]?.toLowerCase() ?? '?';
    const restriction = p.restriction
      ? ' : ' + p.restriction.elems.map(e => e.id?.id).join('::')
      : '';
    const dflt = p.dflt ? ' = ' + getDataTypeName(p.dflt) : '';
    return `${category} ${name}${restriction}${dflt}`;
  }
  if (p instanceof TemplateGenericTypeParamDecl) {
    return `type ${name}${p.dflt ? ' = ' + getDataTypeName(p.dflt) : ''}`;
  }
  if (p instanceof TemplateValueParamDecl) {
    return `${getDataTypeName(p.type)} ${name}`;
  }
  return name;
}

/** The template parameter whose name is under the cursor, in any type of the file. */
function findTemplateParamAtPosition(root: Scope, pos: SourcePosition): TemplateParamDecl | null {
  for (const child of root.children) {
    if (child instanceof TypeScope && child.params) {
      for (const p of child.params.params) {
        const loc = p.name?.location;
        if (!loc || loc.lineno - 1 !== pos.line) continue;
        const start = lspChar(loc);
        const end = start + (loc.extent > 0 ? loc.extent : p.name!.id.length);
        if (pos.character >= start && pos.character <= end) return p;
      }
    }
    if (child instanceof Scope) {
      const found = findTemplateParamAtPosition(child, pos);
      if (found) return found;
    }
  }
  return null;
}

function getLocationInfo(node: ScopeChild, index: WorkspaceIndex, currentUri: string): string | null {
  const loc = node.location;
  if (loc.fileid < 0) return null;

  const fileUri = index.getUriForFileId(loc.fileid);
  if (fileUri && fileUri !== currentUri) {
    return `*Defined in ${fileUri}*`;
  }
  return null;
}
