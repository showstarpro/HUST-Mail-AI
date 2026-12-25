import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MailServiceError,
  assertUidValidityMatch,
  buildImapSearchQuery,
  buildOutgoingPreview,
  buildReferencesHeader,
  clampSearchLimit,
  isProtectedSystemFolder,
  normalizeReplySubject,
  sanitizeAttachmentFilename,
  sanitizeErrorMessage,
  truncateBody,
  validateAddressList,
  validateFolderName,
  validateSubject,
  validateUid,
} from './mailLogic.ts';

test('assertUidValidityMatch validates bigint/string UIDVALIDITY and flags stale values', () => {
  assert.equal(assertUidValidityMatch('INBOX', 123456n, undefined), '123456');
  assert.equal(assertUidValidityMatch('INBOX', 123456n, '123456'), '123456');
  assert.throws(
    () => assertUidValidityMatch('INBOX', 654321n, '123456'),
    (err: unknown) => err instanceof MailServiceError && err.code === 'STALE_UIDVALIDITY',
  );
});

test('validators block CRLF header injection, bad addresses, invalid UIDs, and INBOX deletion', () => {
  assert.throws(() => validateSubject('Hello\r\nBcc: evil@example.com'), /control characters/);
  assert.throws(() => validateFolderName('Archive\nInject'), /control characters/);
  assert.throws(() => validateAddressList(['bad-address'], 'To', true), /Invalid to/);
  assert.throws(() => validateAddressList([], 'To', true), /at least one address/);
  assert.throws(() => validateUid(0), /positive integer/);
  assert.throws(() => validateUid(-5), /positive integer/);
  assert.throws(() => validateUid(1.5), /positive integer/);
  assert.equal(isProtectedSystemFolder('inbox'), true);
  assert.equal(isProtectedSystemFolder('Archive'), false);
  assert.deepEqual(validateAddressList(['alice@hust.edu.cn'], 'To', true), ['alice@hust.edu.cn']);
});

test('sanitizeAttachmentFilename strips traversal paths and control characters', () => {
  assert.equal(sanitizeAttachmentFilename('../../etc/passwd', 0), 'passwd');
  assert.equal(sanitizeAttachmentFilename('C:\\temp\\report\r\n.pdf', 0), 'report.pdf');
  assert.equal(sanitizeAttachmentFilename('..', 2), 'attachment-3');
  assert.equal(sanitizeAttachmentFilename('', 0), 'attachment-1');
});

test('buildImapSearchQuery defaults to all and validates ISO dates', () => {
  assert.deepEqual(buildImapSearchQuery({}), { all: true });
  const q = buildImapSearchQuery({ from: 'prof@hust.edu.cn', seen: false, since: '2026-01-01' });
  assert.equal(q.from, 'prof@hust.edu.cn');
  assert.equal(q.seen, false);
  assert.ok(q.since instanceof Date);
  assert.throws(() => buildImapSearchQuery({ since: 'not-a-date' }), /valid ISO date/);
});

test('compose previews require confirmation and prefer drafts', () => {
  const preview = buildOutgoingPreview({
    action: 'send_email',
    from: 'sender@hust.edu.cn',
    to: ['recipient@hust.edu.cn'],
    cc: [],
    bcc: [],
    subject: 'Test',
    text: 'Draft body',
  });
  assert.equal(preview.requiresConfirmation, true);
  assert.match(preview.recommendation, /create_draft/);
  assert.match(preview.nextStep, /confirm_send: true/);
});

test('reply subject and references helpers avoid duplicate Re: prefixes and IDs', () => {
  assert.equal(normalizeReplySubject('Meeting'), 'Re: Meeting');
  assert.equal(normalizeReplySubject('Re: Meeting'), 'Re: Meeting');
  assert.deepEqual(buildReferencesHeader('<a@hust.edu.cn> <b@hust.edu.cn>', '<b@hust.edu.cn>'), [
    '<a@hust.edu.cn>',
    '<b@hust.edu.cn>',
  ]);
  assert.deepEqual(buildReferencesHeader('<a@hust.edu.cn>', '<c@hust.edu.cn>'), [
    '<a@hust.edu.cn>',
    '<c@hust.edu.cn>',
  ]);
});

test('truncateBody and clampSearchLimit enforce safe bounds', () => {
  assert.equal(clampSearchLimit(undefined), 20);
  assert.equal(clampSearchLimit(0), 1);
  assert.equal(clampSearchLimit(500), 50);
  const res = truncateBody('abcdefghij', 4);
  assert.equal(res.truncated, true);
  assert.match(res.text, /^abcd/);
});

test('sanitizeErrorMessage maps auth failures and redacts leaked credentials', () => {
  const authErr = Object.assign(new Error('535 Login failed with my-app-password'), { code: 'EAUTH' });
  const mapped = sanitizeErrorMessage(authErr, ['my-app-password']);
  assert.equal(mapped.code, 'AUTHENTICATION_FAILED');
  assert.equal(mapped.message.includes('my-app-password'), false);

  const generic = sanitizeErrorMessage(new Error('Failed token=super-secret-token'), ['super-secret-token']);
  assert.equal(generic.message.includes('super-secret-token'), false);
});
