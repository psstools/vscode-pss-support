/**
 * Convert a parser `Marker` into the server's `Diagnostic`.
 *
 * The two disagree on two conventions and this is the only place that knows
 * it: markers are 1-based in both line and column (LSP is 0-based in both),
 * and a marker's `extent` is -1 when the core did not supply a span rather
 * than 0. A -1 passed through arithmetic unnoticed produces a range that ends
 * before it starts, which some clients render as a whole-line squiggle and
 * others drop silently.
 */
import { Catalog, Marker, MarkerSeverity } from '@psstools/pssparser';

import { Diagnostic, DiagnosticSeverity, DiagnosticTag } from '../types/Diagnostic.js';

function severityOf(s: MarkerSeverity): DiagnosticSeverity {
  switch (s) {
    case 'error':
      return DiagnosticSeverity.Error;
    case 'warning':
      return DiagnosticSeverity.Warning;
    case 'info':
      return DiagnosticSeverity.Information;
    case 'hint':
      return DiagnosticSeverity.Hint;
  }
}

/**
 * The catalogue id of an unknown-symbol marker ("unknown type 'foo'").
 *
 * A code is not decoration here: the "add the missing import" quick fix
 * triggers on exactly this classification, and without it the fix silently
 * stops being offered. `Parser.catalog()` documents it.
 */
export const UNKNOWN_SYMBOL = 'PSS002';

/**
 * Recover `UNKNOWN_SYMBOL` from a marker the core left unclassified.
 *
 * `Marker.code` is optional: the core takes it from the catalogue's message
 * patterns, and a message no pattern claims has none. Matching message text is
 * the same second source of truth the Python API resorts to; it is confined to
 * the one boundary that already translates markers, and should be deleted
 * once `Marker.code` becomes required.
 */
/**
 * The catalogue's deprecation markers (family `evolution`): constructs the LRM
 * still accepts but has replaced. LINT601 (brace-less `compile if`) and LINT602
 * (traversing a `dynamic` constraint) are core markers and arrive with the
 * link; LINT603 (`dynamic constraint`, `.size`/`.sum` without parentheses) is
 * a loaded rule, which only `Parser.runLint` evaluates: `DEPRECATION_RULES`.
 * Each gets the `Deprecated` tag, so the editor can strike the text through.
 */
const DEPRECATION_CODES = new Set(['LINT601', 'LINT602', 'LINT603']);

/** The lint rules the server runs after every link (see `DEPRECATION_CODES`). */
export const DEPRECATION_RULES = ['LINT603'];

const UNDEFINED_TYPE = /^unknown (type|identifier) '/;

/** What the catalogue says about one marker id, for the diagnostic built from it. */
export interface MarkerDoc {
  docUrl?: string;
  /** PSS 3.1 LRM sections, e.g. `13.1.1`. */
  lrm: readonly string[];
}

/** The catalogue's documentation link and LRM sections, by marker id. */
export function markerDocs(catalog: Catalog): ReadonlyMap<string, MarkerDoc> {
  return new Map(catalog.markers.map(m => [m.id, { docUrl: m.doc_url || undefined, lrm: m.lrm }]));
}

/**
 * The message, citing the LRM sections the catalogue gives for its marker when
 * the message cites none of them (LINT602 does, LINT603 does not).
 */
function withLrm(message: string, lrm: readonly string[]): string {
  if (lrm.length === 0 || lrm.some(section => message.includes(section))) return message;
  return `${message} (LRM ${lrm.join(', ')})`;
}

export function markerToDiagnostic(marker: Marker, docs?: ReadonlyMap<string, MarkerDoc>): Diagnostic {
  const line = Math.max(0, marker.line - 1);
  const character = Math.max(0, marker.col - 1);
  // "Unknown extent" becomes a one-character span, which is what a caret
  // diagnostic looks like; it is never allowed to become a negative width.
  const width = marker.extent > 0 ? marker.extent : 1;

  const diagnostic: Diagnostic = {
    range: {
      start: { line, character },
      end: { line, character: character + width },
    },
    severity: severityOf(marker.severity),
    source: 'pss',
    message: marker.message,
  };

  if (marker.code !== undefined) {
    diagnostic.code = marker.code;
  } else if (UNDEFINED_TYPE.test(marker.message)) {
    diagnostic.code = UNKNOWN_SYMBOL;
  }

  if (diagnostic.code !== undefined && DEPRECATION_CODES.has(diagnostic.code)) {
    diagnostic.tags = [DiagnosticTag.Deprecated];
  }

  const doc = diagnostic.code !== undefined ? docs?.get(diagnostic.code) : undefined;
  if (doc) {
    diagnostic.message = withLrm(diagnostic.message, doc.lrm);
    if (doc.docUrl) diagnostic.codeDescription = { href: doc.docUrl };
  }

  if (marker.related.length > 0) {
    diagnostic.relatedInformation = marker.related.map((r) => ({
      location: {
        uri: r.file,
        range: {
          start: { line: Math.max(0, r.line - 1), character: Math.max(0, r.col - 1) },
          end: { line: Math.max(0, r.line - 1), character: Math.max(0, r.col - 1) + 1 },
        },
      },
      message: r.label,
    }));
  }

  return diagnostic;
}
