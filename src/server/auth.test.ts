import test from 'node:test';
import assert from 'node:assert/strict';
import { authSettings, MAIL_SCOPES, scopeForTool } from './auth.ts';
import { TOOL_CATALOG } from './toolCatalog.ts';
import { validateTrashOperation } from './mailLogic.ts';

test('all registered tool names have a scope, unknown names have no implicit mapping', () => {
  assert.equal(TOOL_CATALOG.length, 17);
  assert.deepEqual(new Set(TOOL_CATALOG.map(t => scopeForTool(t.name))), new Set(MAIL_SCOPES));
  for (const name of ['unknown', 'constructor', '__proto__']) assert.equal(scopeForTool(name), undefined);
});

test('ordinary moves and soft deletions cannot substitute for one another', () => {
  validateTrashOperation('Archive', 'Trash', false);
  validateTrashOperation('垃圾箱', '垃圾箱', true);
  assert.throws(() => validateTrashOperation('Trash', 'Trash', false));
  assert.throws(() => validateTrashOperation('已删除', 'Trash', false));
  assert.throws(() => validateTrashOperation('trash', 'Trash', false));
  assert.throws(() => validateTrashOperation('Archive', 'Trash', true));
});

const env = {
  HUST_AUTH0_ISSUER: 'https://id.example.invalid/', HUST_MCP_RESOURCE: 'https://student.example.invalid/mcp',
  HUST_AUTH0_CLIENT_ID: 'student-client', HUST_AUTH0_SUB: 'auth0|fixture',
};
test('each deployment needs its own four authentication settings', () => {
  assert.equal(authSettings(env)?.resource, env.HUST_MCP_RESOURCE);
  for (const name of Object.keys(env)) assert.equal(authSettings({ ...env, [name]: '' }), undefined);
});
test('issuer and resource enforce HTTPS and exact paths without embedded credentials', () => {
  for (const issuer of ['https://id.example.invalid', 'http://id.example.invalid/', 'invalid', 'https://u@id.example.invalid/']) {
    assert.equal(authSettings({ ...env, HUST_AUTH0_ISSUER: issuer }), undefined);
  }
  for (const url of ['http://mail.example.invalid/mcp', 'https://mail.example.invalid/mcp/', 'https://mail.example.invalid/mcp?query=1', 'https://mail.example.invalid/']) {
    assert.equal(authSettings({ ...env, HUST_MCP_RESOURCE: url }), undefined);
  }
});
