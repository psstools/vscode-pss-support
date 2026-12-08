import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { DidCloseTextDocumentNotification } from 'vscode-languageserver-protocol/node.js';
import { pathToUri } from '../../src/core/io/UriUtils.js';
import {
  startTestServer,
  initialize,
  openDoc,
  settle,
  waitForDiagnostics,
  TestServer,
} from './harness.js';

/**
 * Document lifecycle through the real server (plan 2c). The same cases at the
 * DocumentSession level are in test/core/index/workspace-lifecycle.test.ts;
 * these check that the server's wiring does not undo them.
 *
 * Cases marked `it.fails` are known server bugs, fixed in Step 3 of
 * docs/development/pss31-plan.md; the comment on each names the item.
 */

const PKG_TEXT = 'package p {\n    struct data_s { rand bit[32] addr; }\n}\n';
const TOP_TEXT = 'import p::*;\ncomponent pss_top {\n    data_s cfg;\n}\n';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pss-lifecycle-'));
  for (const sub of ['plain', 'proj (copy)']) {
    mkdirSync(join(dir, sub));
    writeFileSync(join(dir, sub, 'pkg.pss'), PKG_TEXT);
    writeFileSync(join(dir, sub, 'top.pss'), TOP_TEXT);
  }
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

let server: TestServer | undefined;

afterEach(() => {
  server?.dispose();
  server = undefined;
});

async function start(sub: string): Promise<TestServer> {
  const s = startTestServer();
  const rootUri = pathToUri(join(dir, sub));
  await initialize(s, { rootUri, workspaceFolders: [{ uri: rootUri, name: sub }] });
  // The scan publishes for every file it indexed; top.pss is the last.
  await waitForDiagnostics(s, pathToUri(join(dir, sub, 'top.pss')));
  return s;
}

/** Errors in the most recent publication for `uri`. */
function lastErrors(s: TestServer, uri: string): string[] {
  const last = s.diagnostics.filter(d => d.uri === uri).at(-1);
  return (last?.diagnostics ?? []).filter(d => d.severity === 1).map(d => d.message);
}

describe('workspace lifecycle through the server', () => {
  it('a clean workspace loads without errors', async () => {
    server = await start('plain');
    expect(lastErrors(server, pathToUri(join(dir, 'plain', 'top.pss')))).toEqual([]);
  });

  it('closing an on-disk file does not give its users "unknown type"', async () => {
    server = await start('plain');
    const pkgUri = pathToUri(join(dir, 'plain', 'pkg.pss'));
    const topUri = pathToUri(join(dir, 'plain', 'top.pss'));

    await openDoc(server, pkgUri, PKG_TEXT);
    await server.client.sendNotification(DidCloseTextDocumentNotification.type,
      { textDocument: { uri: pkgUri } });
    // Re-diagnose top.pss by opening it.
    await openDoc(server, topUri, TOP_TEXT);
    await settle(server);

    expect(lastErrors(server, topUri)).toEqual([]);
  });

  it('a file in "proj (copy)" opened under the editor\'s URI is not a duplicate', async () => {
    // VS Code encodes "(" and ")"; the scan must name the file the same way,
    // or the open buffer is indexed beside the scanned copy and data_s is
    // defined twice. Spelled out here rather than with pathToUri, which is
    // what is under test.
    server = await start('proj (copy)');
    const editorUri = 'file://' + join(dir, 'proj (copy)', 'pkg.pss')
      .split('/').map(encodeURIComponent).join('/')
      .replace(/\(/g, '%28').replace(/\)/g, '%29');

    await openDoc(server, editorUri, PKG_TEXT);
    await settle(server);

    expect(lastErrors(server, editorUri)).toEqual([]);
  });
});
