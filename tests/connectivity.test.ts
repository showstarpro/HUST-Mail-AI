import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server.ts';
import { loadMailConfig } from '../src/server/config.ts';
import { verifyImapAuth, verifySmtpConnectivity } from '../src/server/mailClient.ts';
import { TOOL_CATALOG } from '../src/server/toolCatalog.ts';

import { generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { MAIL_SCOPES, scopeForTool } from '../src/server/auth.ts';

const owner = 'google-oauth2|test';
const ISSUER = 'https://id.example.invalid/';
const RESOURCE = 'https://mail.example.invalid/mcp';
const CLIENT_ID = 'local-fixture-id';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const unknownSigner = await generateKeyPair('RS256');

async function sign(claims: JWTPayload = {}, key = privateKey) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: ISSUER, aud: RESOURCE, sub: owner, azp: CLIENT_ID,
    iat: now, exp: now + 180, scope: MAIL_SCOPES.join(' '), ...claims,
  }).setProtectedHeader({ alg: 'RS256', kid: 'local-check' }).sign(key);
}

async function withTestServer(run: (baseUrl: string) => Promise<void>, subject = owner) {
  const app = createApp({ authEnv: {
    HUST_AUTH0_ISSUER: ISSUER, HUST_AUTH0_CLIENT_ID: CLIENT_ID,
    HUST_MCP_RESOURCE: RESOURCE, HUST_AUTH0_SUB: subject,
  }, getKey: async () => publicKey });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('GET /health returns only service status without mailbox info', async () => {
  await withTestServer(async (baseUrl) => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.deepEqual(body, { status: 'ok' });
    assert.equal(Object.keys(body).length, 1);
  });
});

function rpc(url: string, token?: string, method = 'tools/list', params: unknown = {}) {
  return fetch(url + '/mcp', {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

test('OAuth discovery is public JSON, and a 401 points to the resource metadata', async () => {
  await withTestServer(async base => {
    for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
      const response = await fetch(base + path);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        resource: RESOURCE, authorization_servers: [ISSUER], scopes_supported: MAIL_SCOPES, bearer_methods_supported: ['header'],
      });
    }
    for (const response of [await rpc(base), await fetch(base + '/mcp'), await fetch(base + '/mcp', {method: 'DELETE'})]) {
      assert.equal(response.status, 401);
      assert.ok(response.headers.get('www-authenticate')?.includes(
        'resource_metadata="' + new URL('/.well-known/oauth-protected-resource/mcp', RESOURCE).href + '"'));
    }
  });
});

test('rejects requests when the owner is not configured', async () => {
  await withTestServer(async base => {
    assert.equal((await rpc(base, await sign())).status, 503);
    assert.equal((await fetch(base + '/.well-known/oauth-protected-resource')).status, 503);
  }, '');
});

test('rejects static tokens, incorrect signature, issuer, audience, client, subject, and invalid times', async () => {
  await withTestServer(async base => {
    const now = Math.floor(Date.now() / 1000);
    const invalid = [
      'legacy-static-token', await sign({}, unknownSigner.privateKey),
      ...await Promise.all([
        { iss: 'https://untrusted.invalid/' }, { aud: CLIENT_ID }, { azp: 'other' }, { sub: 'somebody-else' },
        { azp: undefined }, { client_id: 'other' }, { exp: 0 }, { exp: undefined }, { iat: undefined },
        { iat: now + 90 }, { nbf: now + 90 },
      ].map(c => sign(c))),
    ];
    for (const token of invalid) {
      const res = await rpc(base, token);
      assert.equal(res.status, 401);
      assert.equal((await res.text()).includes(token), false);
    }
  });
});

test('valid tokens allow MCP initialize and exactly 17 scopes-mapped tools', async () => {
  await withTestServer(async base => {
    const token = await sign({aud: [RESOURCE, ISSUER + 'userinfo']});
    const res = await rpc(base, token, 'initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'local-check', version: '1' },
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).result.serverInfo.name, 'hust-mail-ai');
    const listing = await rpc(base, token);
    assert.equal(listing.status, 200);
    const { result } = await listing.json();
    assert.deepEqual(result.tools.map((t: {name: string}) => t.name).sort(), TOOL_CATALOG.map(t => t.name).sort());
    for (const tool of result.tools) {
      assert.deepEqual(tool._meta.securitySchemes, [{ type: 'oauth2', scopes: [scopeForTool(tool.name)] }]);
    }
  });
});

test('a role permissions array cannot substitute for missing or partial delegated scopes', async () => {
  await withTestServer(async base => {
    for (const scope of [undefined, '', 'mail:reader', 'openid email']) {
      assert.equal((await rpc(base, await sign({scope, permissions: MAIL_SCOPES}))).status, 403);
    }
    const read = await sign({scope:'mail:read', permissions: MAIL_SCOPES});
    const unknown = await rpc(base, read, 'tools/call', { name: 'unmapped', arguments: {} });
    assert.equal(unknown.status, 403);
    const batch = await fetch(base + '/mcp', {method: 'POST', headers: {
      'content-type': 'application/json', authorization: 'Bearer ' + read,
    }, body: JSON.stringify([{method:'tools/call',params:{name:'delete_folder'}}])});
    assert.equal(batch.status, 400);
  });
});

test('each single scope sees only its own tools and cannot execute any other category', async () => {
  await withTestServer(async base => {
    for (const scope of MAIL_SCOPES) {
      const jwt = await sign({scope, permissions: MAIL_SCOPES, client_id: CLIENT_ID, azp: undefined});
      const {result} = await (await rpc(base, jwt)).json();
      const expected = TOOL_CATALOG.filter(t => scopeForTool(t.name) === scope).map(t => t.name);
      assert.deepEqual(result.tools.map((t: {name:string}) => t.name).sort(), expected.sort());
      for (const tool of TOOL_CATALOG.filter(t => scopeForTool(t.name) !== scope)) {
        const res = await rpc(base, jwt, 'tools/call', { name: tool.name, arguments: {} });
        assert.equal(res.status, 403);
        assert.ok(res.headers.get('www-authenticate')?.includes('scope="' + scopeForTool(tool.name) + '"'));
      }
    }
  });
});

test('send_email MCP tool returns preview and does not transmit without confirm_send=true', async () => {
  const prevEmail = process.env.HUST_EMAIL;
  const prevPass = process.env.HUST_APP_PASSWORD;
  const prevSmtpHost = process.env.HUST_SMTP_HOST;
  const prevSmtpPort = process.env.HUST_SMTP_PORT;

  try {
    process.env.HUST_EMAIL = 'test-user@hust.edu.cn';
    process.env.HUST_APP_PASSWORD = 'not-a-real-password';
    // Unreachable loopback port guarantees preview cannot touch SMTP
    process.env.HUST_SMTP_HOST = '127.0.0.1';
    process.env.HUST_SMTP_PORT = '1';

    await withTestServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: 'Bearer ' + await sign({ scope: 'mail:send' }),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'send_email',
            arguments: {
              to: ['colleague@hust.edu.cn'],
              subject: 'Preview Only Check',
              text: 'This message must not be sent.',
            },
          },
        }),
      });
      assert.equal(res.status, 200);
      const payload = (await res.json()) as {
        result: { isError?: boolean; content: Array<{ type: string; text: string }> };
      };
      assert.notEqual(payload.result.isError, true);
      const parsed = JSON.parse(payload.result.content[0].text) as {
        sent: boolean;
        preview: { requiresConfirmation: boolean; action: string };
      };
      assert.equal(parsed.sent, false);
      assert.equal(parsed.preview.requiresConfirmation, true);
      assert.equal(parsed.preview.action, 'send_email');
    });
  } finally {
    if (prevEmail === undefined) delete process.env.HUST_EMAIL;
    else process.env.HUST_EMAIL = prevEmail;
    if (prevPass === undefined) delete process.env.HUST_APP_PASSWORD;
    else process.env.HUST_APP_PASSWORD = prevPass;
    if (prevSmtpHost === undefined) delete process.env.HUST_SMTP_HOST;
    else process.env.HUST_SMTP_HOST = prevSmtpHost;
    if (prevSmtpPort === undefined) delete process.env.HUST_SMTP_PORT;
    else process.env.HUST_SMTP_PORT = prevSmtpPort;
  }
});

test('IMAP authentication over TLS succeeds when HUST secrets are configured', async (t) => {
  if (process.env.RUN_LIVE_MAIL_TESTS !== '1' || !process.env.HUST_EMAIL || !process.env.HUST_APP_PASSWORD) {
    t.skip('Live mailbox tests require explicit opt-in and credentials.');
    return;
  }
  const config = loadMailConfig(process.env);
  const result = await verifyImapAuth(config);
  assert.equal(result.ok, true);
  assert.equal(result.tls, true);
});

test('SMTP TLS connectivity and authentication succeed without sending any email', async (t) => {
  if (process.env.RUN_LIVE_MAIL_TESTS !== '1' || !process.env.HUST_EMAIL || !process.env.HUST_APP_PASSWORD) {
    t.skip('Live mailbox tests require explicit opt-in and credentials.');
    return;
  }
  const config = loadMailConfig(process.env);
  const result = await verifySmtpConnectivity(config);
  assert.equal(result.ok, true);
  assert.equal(result.tls, true);
});

test('official MCP client can initialize and list tools over stateless HTTP without accessing mail', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  await withTestServer(async base => {
    const client = new Client({ name: 'local-oauth-check', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ' + await sign() } },
    });
    try {
      await client.connect(transport);
      const listing = await client.listTools();
      assert.equal(listing.tools.length, 17);
      assert.deepEqual(listing.tools.map(t => t.name).sort(), TOOL_CATALOG.map(t => t.name).sort());
    } finally {
      await client.close();
    }
  });
});

test('read-only tool responses expose structured fields and compatible text without credentials', async t => {
  const { ImapFlow } = await import('imapflow');
  const old = { HUST_EMAIL: process.env.HUST_EMAIL, HUST_APP_PASSWORD: process.env.HUST_APP_PASSWORD };
  t.after(() => {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  process.env.HUST_EMAIL = 'fixture@example.invalid';
  process.env.HUST_APP_PASSWORD = 'fake-local-only';
  t.mock.method(ImapFlow.prototype, 'connect', async () => {});
  t.mock.method(ImapFlow.prototype, 'logout', async () => {});
  t.mock.method(ImapFlow.prototype, 'status', async () => ({messages: 3, unseen: 2, uidValidity: 1n}));
  t.mock.method(ImapFlow.prototype, 'list', async () => [
    {name: 'INBOX', path: 'INBOX', delimiter: '/', status: {messages: 3, unseen: 2, uidValidity: 1n}},
  ]);
  await withTestServer(async base => {
    const token = await sign({scope: 'mail:read'});
    for (const name of ['get_profile', 'list_folders']) {
      const response = await rpc(base, token, 'tools/call', {name, arguments: {}});
      assert.equal(response.status, 200);
      const {result} = await response.json();
      assert.notEqual(result.isError, true);
      assert.equal(JSON.stringify(result).includes('fake-local-only'), false);
      assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
      if (name === 'get_profile') {
        assert.equal(result.structuredContent.imap.connected, true);
        assert.equal(result.structuredContent.imap.tls, true);
      } else {
        assert.equal(result.structuredContent.folders.length, 1);
        assert.equal(result.structuredContent.folders[0].path, 'INBOX');
      }
    }
    delete process.env.HUST_APP_PASSWORD;
    const {result} = await (await rpc(base, token, 'tools/call', {name: 'get_profile', arguments: {}})).json();
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error, 'MAIL_OPERATION_FAILED');
    assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
  });
});
