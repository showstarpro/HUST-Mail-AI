import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_IMAP_HOST,
  DEFAULT_IMAP_PORT,
  DEFAULT_SMTP_HOST,
  DEFAULT_SMTP_PORT,
  loadMailConfig,
  loadServerConfig,
  redactSensitiveText,
} from './config.ts';

test('loadServerConfig uses HUST TLS defaults and binds to 0.0.0.0:8080', () => {
  const cfg = loadServerConfig({});
  assert.equal(cfg.host, '0.0.0.0');
  assert.equal(cfg.port, 8080);
  assert.equal(cfg.imapHost, DEFAULT_IMAP_HOST);
  assert.equal(cfg.imapPort, DEFAULT_IMAP_PORT);
  assert.equal(cfg.smtpHost, DEFAULT_SMTP_HOST);
  assert.equal(cfg.smtpHost, 'mail.hust.edu.cn');
  assert.equal(cfg.smtpPort, DEFAULT_SMTP_PORT);
});

test('loadServerConfig honors PORT env override and rejects invalid ports', () => {
  assert.equal(loadServerConfig({ PORT: '3000' }).port, 3000);
  assert.throws(() => loadServerConfig({ PORT: '0' }), /Invalid port/);
  assert.throws(() => loadServerConfig({ HUST_IMAP_PORT: '99999' }), /Invalid port/);
  assert.throws(() => loadServerConfig({ HUST_SMTP_PORT: 'abc' }), /Invalid port/);
});

test('loadServerConfig rejects hosts with whitespace or control characters', () => {
  assert.throws(() => loadServerConfig({ HUST_IMAP_HOST: 'mail.hust.edu.cn\r\nX-Test: 1' }), /Invalid host/);
  assert.throws(() => loadServerConfig({ HUST_SMTP_HOST: 'bad host' }), /Invalid host/);
});

test('loadMailConfig fails clearly when required secrets are missing', () => {
  assert.throws(() => loadMailConfig({}), /HUST_EMAIL/);
  assert.throws(() => loadMailConfig({ HUST_EMAIL: 'student@hust.edu.cn' }), /HUST_APP_PASSWORD/);
});

test('redactSensitiveText masks secrets and Bearer tokens', () => {
  const raw = 'Error connecting with super-secret-pw and Authorization: Bearer abc.def.ghi for alice@hust.edu.cn';
  const redacted = redactSensitiveText(raw, ['super-secret-pw', 'alice@hust.edu.cn']);
  assert.equal(redacted.includes('super-secret-pw'), false);
  assert.equal(redacted.includes('abc.def.ghi'), false);
  assert.equal(redacted.includes('alice@hust.edu.cn'), false);
  assert.match(redacted, /\[REDACTED\]/);
});
