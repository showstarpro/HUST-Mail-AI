// Check only public endpoints. This script never loads .env, mail credentials, or OAuth tokens.
const [base, issuer] = process.argv.slice(2);
const expected = ['mail:read', 'mail:draft', 'mail:send', 'mail:manage', 'mail:delete'].sort();
const paths = ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'];
function expect(condition, hint) {
  if (!condition) throw new Error(hint);
}
async function request(url, method = 'GET') {
  const post = method === 'POST';
  return fetch(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { Accept: 'application/json, text/event-stream', 'Cache-Control': 'no-cache',
      ...(post ? {'Content-Type':'application/json'} : {}) },
    body: post ? JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/list'}) : undefined,
  });
}
async function json(url) {
  const res = await request(url);
  expect(res.status === 200, 'HTTP ' + res.status + ' (expected 200)');
  expect(res.headers.get('content-type')?.includes('application/json'), 'Expected JSON');
  return res.json().catch(() => { throw new Error('Invalid JSON'); });
}
function canonical(value, path) {
  try { const u = new URL(value); return u.protocol === 'https:' && value === u.origin + path; }
  catch { return false; }
}
let phase = 'arguments';
try {
  expect(process.argv.length === 4 && canonical(base, '') && canonical(issuer, '/'),
    'Use: npm run check:public -- https://app.example.org https://tenant.region.auth0.com/');
  phase = '/health';
  const health = await json(base + phase);
  expect(health?.status === 'ok' && Object.keys(health).length === 1, 'Unexpected health response');
  console.log('PASS  /health');
  for (const path of paths) {
    phase = path;
    const meta = await json(base + path);
    expect(meta.resource === base + '/mcp', 'Check HUST_MCP_RESOURCE');
    expect(meta.authorization_servers?.length === 1 && meta.authorization_servers[0] === issuer, 'Check HUST_AUTH0_ISSUER');
    expect(Array.isArray(meta.scopes_supported) && meta.scopes_supported.sort().join(' ') === expected.join(' '), 'Expected five mail scopes');
    console.log('PASS  ' + path);
  }
  for (const method of ['GET','POST']) {
    phase = method + ' /mcp';
    const res = await request(base + '/mcp', method);
    expect(res.status === 401, 'HTTP ' + res.status + ' (expected 401 when anonymous)');
    expect(res.headers.get('www-authenticate')?.includes('resource_metadata="' + base + paths[0] + '"'), 'Check WWW-Authenticate');
    console.log('PASS  ' + phase + ' -> 401');
  }
  phase = 'Auth0 discovery';
  const oidc = await json(issuer + '.well-known/openid-configuration');
  expect(oidc.issuer === issuer && oidc.jwks_uri === issuer + '.well-known/jwks.json', 'Check issuer and JWKS URL');
  for (const [field, value] of [['scopes_supported','offline_access'], ['code_challenge_methods_supported','S256'],
      ['token_endpoint_auth_methods_supported','client_secret_post'], ['response_types_supported', 'code']]) {
    expect(oidc[field]?.includes(value), 'Missing ' + value + ' in ' + field);
  }
  console.log('PASS  Auth0 discovery (capabilities only, not authorization)');
} catch (err) {
  console.error('FAIL  ' + phase + ' - ' + (err.cause?.code ?? err.message));
  process.exitCode = 1;
}
