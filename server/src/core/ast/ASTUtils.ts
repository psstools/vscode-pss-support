import {
  Scope,
  ScopeChild,
  NamedScope,
  NamedScopeChild,
  Action,
  Component,
  Struct,
  Field,
  ExprId,
  GlobalScope,
  ExecBlockTag,
  SymbolScope,
  TypeIdentifier,
  PackageScope,
  TypeScope,
  enums,
  flags,
  SymbolChildrenScope,
  Annotation,
  GenericConstraintDeclBool,
  GenericConstraintDeclValue,
  GenericConstraintParam,
  DataTypeBool,
  DataTypeChandle,
  DataTypeRef,
  DataTypeInt,
  DataTypeString,
  DataTypeFloat,
  DataTypeUserDefined,
} from './generated/index.js';
import { SourcePosition } from '../types/SourcePosition.js';
import { lspChar } from './SourceLoc.js';

/**
 * Find the deepest AST node at a given source position.
 *
 * A node's `location` is its declared *name*, not the start of its
 * declaration: `rand my_s payload;` reports the column of `payload`. So a
 * node claims the text running back to the end of its previous sibling as
 * well as the name itself -- otherwise a cursor on `my_s`, which is where a
 * user asking for the definition of a type puts it, falls to the enclosing
 * component and resolves to the wrong thing entirely.
 *
 * The claim is leftward only, never crosses a line, and never crosses the
 * start of the enclosing declaration. `struct s { int x; }` written on one
 * line therefore leaves `s` to the struct rather than handing the whole line
 * to `x`, while `int x;` on a line of its own claims the qualifiers and type
 * in front of it.
 */
export function findNodeAtPosition(root: Scope, pos: SourcePosition): ScopeChild | null {
  let best: ScopeChild | null = null;

  function visit(node: ScopeChild, prevSiblingEndChar: number): void {
    const loc = node.location;
    if (loc.lineno < 0) return;

    const nodeStartLine = loc.lineno - 1; // Convert 1-indexed to 0-indexed
    const nodeStartChar = lspChar(loc);
    const claimFrom = Math.min(nodeStartChar, Math.max(prevSiblingEndChar, 0));

    // Check if position is at or after this node's start
    if (pos.line > nodeStartLine || (pos.line === nodeStartLine && pos.character >= claimFrom)) {
      best = node;
    }

    // Recurse into children if node is a scope
    if (node instanceof Scope) {
      visitSiblings(node.children, nodeStartLine);
    } else if (node instanceof SymbolChildrenScope && node.children.length > 0) {
      // ActivityDecl and similar SymbolScope subclasses hold AST children
      // but do not extend Scope; recurse into them as well.
      visitSiblings(node.children, nodeStartLine);
    }
  }

  /**
   * Walk a child list, telling each node where its leftward claim must stop.
   *
   * Three cases, in order: a previous sibling on the same line stops the
   * claim at its end, so `int a; int b;` splits between them; sharing a line
   * with the parent's own declaration stops it dead, so the parent keeps its
   * name; otherwise the node has the line to itself and claims all of it.
   */
  function visitSiblings(children: ScopeChild[], parentStartLine: number): void {
    let prevEndLine = -1;
    let prevEndChar = 0;
    for (const child of children) {
      const loc = child.location;
      if (loc.lineno < 0) continue;
      const line = loc.lineno - 1;
      const claimFrom = line === prevEndLine ? prevEndChar
        : line === parentStartLine ? lspChar(loc)
        : 0;
      visit(child, claimFrom);
      const end = child.endLocation;
      if (end.lineno >= 0) {
        prevEndLine = end.lineno - 1;
        prevEndChar = lspChar(end) + 1;
      } else {
        prevEndLine = line;
        prevEndChar = lspChar(loc) + Math.max(loc.extent, 1);
      }
    }
  }

  visitSiblings(root.children, -1);

  return best;
}

/**
 * Depth-first iterator over all nodes in a scope.
 */
export function* walkScope(scope: Scope): Generator<ScopeChild> {
  for (const child of scope.children) {
    yield child;
    if (child instanceof Scope) {
      yield* walkScope(child);
    } else if (child instanceof SymbolChildrenScope && child.children.length > 0) {
      // SymbolChildrenScope (e.g. ActivityDecl) has children but is not Scope
      yield* walkSymbolScope(child);
    }
  }
}

function* walkSymbolScope(scope: SymbolChildrenScope): Generator<ScopeChild> {
  for (const child of scope.children) {
    yield child;
    if (child instanceof Scope) {
      yield* walkScope(child);
    } else if (child instanceof SymbolChildrenScope && child.children.length > 0) {
      yield* walkSymbolScope(child);
    }
  }
}

/**
 * Get the name string from a named scope or named scope child.
 */
export function getNodeName(node: ScopeChild): string | null {
  if (node instanceof NamedScope) {
    return node.name?.id ?? null;
  }
  if (node instanceof NamedScopeChild) {
    return node.name?.id ?? null;
  }
  if (node instanceof GenericConstraintDeclBool || node instanceof GenericConstraintDeclValue) {
    return node.name?.id ?? null;
  }
  return null;
}

/**
 * Get a human-readable signature string for a node.
 */
export function getNodeSignature(node: ScopeChild): string {
  if (node instanceof Action) {
    const name = node.name?.id ?? '?';
    const abs = node.is_abstract ? 'abstract ' : '';
    return `${abs}action ${name}`;
  }
  if (node instanceof Component) {
    const name = node.name?.id ?? '?';
    return `component ${name}`;
  }
  if (node instanceof Struct) {
    const name = node.name?.id ?? '?';
    const kind = enums.StructKind[node.kind]?.toLowerCase() ?? 'struct';
    return `${kind} ${name}`;
  }
  if (node instanceof Field) {
    const name = node.name?.id ?? '?';
    const rand = (node.attr & flags.FieldAttr.Rand) ? 'rand ' : '';
    const typeName = getTypeName(node.type);
    return `${rand}${typeName} ${name}`;
  }
  if (node instanceof PackageScope) {
    const parts = node.id.map(e => e.id);
    return `package ${parts.join('::')}`;
  }
  return getNodeName(node) ?? '(unnamed)';
}

function getTypeName(type: unknown): string {
  if (!type) return '?';
  if (typeof type === 'object' && 'id' in (type as any)) {
    return (type as any).id ?? '?';
  }
  return '?';
}

/**
 * Debug dump of the AST tree.
 */
export function prettyPrint(node: ScopeChild, indent: number = 0): string {
  const prefix = '  '.repeat(indent);
  const name = getNodeName(node) ?? '';
  const className = node.constructor.name;
  let result = `${prefix}${className}`;
  if (name) result += ` "${name}"`;
  result += '\n';

  if (node instanceof Scope) {
    for (const child of node.children) {
      result += prettyPrint(child, indent + 1);
    }
  }

  return result;
}

/**
 * The annotation application (`@a`, `@p::a {.f = 1}`) whose type name is
 * under the cursor, if any.
 *
 * Annotations hang off the element they annotate (`node.annotations`), not
 * off the scope's child list, and they sit *before* the element's name, so
 * `findNodeAtPosition` hands a cursor on `@a` to whatever was declared above
 * it. Asking here first lets definition and hover resolve the annotation
 * type instead. The `@` itself counts as part of the name.
 */
export function findAnnotationAtPosition(root: Scope, pos: SourcePosition): Annotation | null {
  function hits(a: Annotation): boolean {
    const elems = a.type?.elems ?? [];
    for (let i = 0; i < elems.length; i++) {
      const loc = elems[i].id?.location;
      if (!loc || loc.lineno < 0 || loc.lineno - 1 !== pos.line) continue;
      const start = lspChar(loc) - (i === 0 ? 1 : 0);
      const end = lspChar(loc) + (loc.extent > 0 ? loc.extent : (elems[i].id?.id?.length ?? 1));
      if (pos.character >= start && pos.character <= end) return true;
    }
    return false;
  }

  function visit(node: ScopeChild): Annotation | null {
    if (node instanceof Annotation && hits(node)) return node;
    for (const a of node.annotations ?? []) {
      if (hits(a)) return a;
    }
    const children = node instanceof Scope || node instanceof SymbolChildrenScope ? node.children : [];
    for (const child of children) {
      const found = visit(child);
      if (found) return found;
    }
    return null;
  }

  return visit(root);
}

/** A data type as the user wrote it (`int`, `p::s`); `void` when absent. */
export function getDataTypeName(dt: unknown): string {
  if (!dt) return 'void';
  if (dt instanceof DataTypeBool) return 'bool';
  if (dt instanceof DataTypeInt) return dt.is_signed ? 'int' : 'bit';
  if (dt instanceof DataTypeString) return 'string';
  if (dt instanceof DataTypeFloat) return dt.is_float64 ? 'float64' : 'float32';
  if (dt instanceof DataTypeChandle) return 'chandle';
  if (dt instanceof DataTypeRef) return 'ref ' + getDataTypeName(dt.type);
  if (dt instanceof DataTypeUserDefined) {
    return dt.type_id?.elems.map(e => e.id?.id).join('::') ?? '?';
  }
  return '?';
}

/** A PSS 3.1 generic constraint: `constraint c(int x) {...}` or `constraint int c(int x) x + 1;`. */
export type GenericConstraint = GenericConstraintDeclBool | GenericConstraintDeclValue;

export function isGenericConstraint(node: unknown): node is GenericConstraint {
  return node instanceof GenericConstraintDeclBool || node instanceof GenericConstraintDeclValue;
}

/** One generic-constraint parameter: `const int lim`, `numeric x`. */
export function genericConstraintParamLabel(p: GenericConstraintParam): string {
  const type = p.is_numeric ? 'numeric' : getDataTypeName(p.type);
  return `${p.is_const ? 'const ' : ''}${type} ${p.name?.id ?? '?'}`;
}

/**
 * The declaration line of a generic constraint, without its body:
 * `static constraint bool gt_zero(int v)`, `constraint numeric plus1(numeric x)`.
 */
export function genericConstraintSignature(node: GenericConstraint): string {
  const stat = node.is_static ? 'static ' : '';
  const ret = node instanceof GenericConstraintDeclValue
    ? (node.is_return_numeric ? 'numeric' : getDataTypeName(node.return_type))
    : 'bool';
  const params = node.parameters.map(genericConstraintParamLabel).join(', ');
  return `${stat}constraint ${ret} ${node.name?.id ?? '?'}(${params})`;
}

/**
 * Find the identifier reference (`ExprId`) under the cursor, anywhere in the
 * file's AST: inside constraint bodies, call arguments, expressions.
 *
 * pssparser links each reference to its declaration (`ExprId.decl`), so this
 * is the way from a use site to what it names. Expressions have no common
 * child list, so the walk is over object fields; `parent` and `decl` point
 * back up or across the tree and are not followed.
 */
export function findExprIdAtPosition(root: Scope, pos: SourcePosition): ExprId | null {
  const seen = new Set<object>();
  let found: ExprId | null = null;
  // The walk can leave the file through symbol links (into the core
  // library, say); only an id in this file is under the cursor.
  const fileid = root instanceof GlobalScope ? root.fileid : undefined;

  function hits(id: ExprId): boolean {
    const loc = id.location;
    if (!loc || loc.lineno - 1 !== pos.line) return false;
    if (fileid !== undefined && loc.fileid !== fileid) return false;
    const start = lspChar(loc);
    const end = start + (loc.extent > 0 ? loc.extent : id.id.length);
    return pos.character >= start && pos.character <= end;
  }

  function visit(o: unknown): void {
    if (found || !o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    if (o instanceof ExprId) {
      if (hits(o)) found = o;
      return;
    }
    if (Array.isArray(o)) {
      for (const e of o) visit(e);
      return;
    }
    for (const [k, v] of Object.entries(o)) {
      if (k === 'parent' || k === 'decl' || k === 'location' || k === 'endLocation') continue;
      visit(v);
    }
  }

  visit(root);
  return found;
}

/**
 * The field a `.name` in an exec tag (`= tag_s{.f = v} :`) sets.
 *
 * pssparser leaves these names unresolved (`decl` is null), unlike the same
 * names in an action initializer; look the name up in the tag's struct type
 * and its supertypes.
 */
export function execTagFieldDecl(root: Scope, ref: ExprId): Field | null {
  const seen = new Set<object>();
  let tag: ExecBlockTag | null = null;
  const visit = (o: unknown): void => {
    if (tag || !o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    if (o instanceof ExecBlockTag) {
      if (o.literal?.elems.some(e => e.name?.id === ref)) tag = o;
      return;
    }
    if (Array.isArray(o)) {
      for (const e of o) visit(e);
      return;
    }
    for (const [k, v] of Object.entries(o)) {
      if (k === 'parent' || k === 'decl' || k === 'location' || k === 'endLocation' || k === 'upper') continue;
      visit(v);
    }
  };
  visit(root);
  let type = typeTarget((tag as ExecBlockTag | null)?.type ?? null);
  const visited = new Set<object>();
  while (type && !visited.has(type)) {
    visited.add(type);
    for (const child of type.children) {
      if (child instanceof Field && child.name?.id === ref.id) return child;
    }
    type = type instanceof TypeScope ? typeTarget(type.super_t) : null;
  }
  return null;
}

function typeTarget(typeId: TypeIdentifier | null): Scope | null {
  const last = typeId?.elems[typeId.elems.length - 1]?.id?.decl as unknown;
  return last instanceof SymbolScope && last.target instanceof Scope ? last.target : null;
}
