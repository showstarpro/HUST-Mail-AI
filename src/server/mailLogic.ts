import path from 'node:path';
import { redactSensitiveText } from './config.ts';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MiB
export const MAX_SEARCH_LIMIT = 50;
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_BODY_CHARS = 100_000;
export const MAX_OUTGOING_ATTACHMENT_COUNT = 10;
export const MAX_OUTGOING_ATTACHMENT_TOTAL_BYTES = MAX_ATTACHMENT_BYTES;

export interface OutgoingAttachmentInput {
  filename: string;
  content_base64: string;
  content_type?: string;
}

export interface NormalizedOutgoingAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  sizeBytes: number;
}

export interface OutgoingAttachmentSummary {
  filename: string;
  contentType: string;
  sizeBytes: number;
}

export class MailServiceError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'MailServiceError';
    this.code = code;
  }
}

export function assertNoControlChars(value: string, fieldName: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new MailServiceError('INVALID_INPUT', `${fieldName} cannot contain control characters.`);
  }
  return value;
}

export function validateFolderName(folder: string): string {
  const trimmed = folder.trim();
  if (!trimmed) {
    throw new MailServiceError('INVALID_FOLDER', 'Folder name cannot be empty.');
  }
  if (trimmed.length > 255) {
    throw new MailServiceError('INVALID_FOLDER', 'Folder name exceeds maximum length.');
  }
  assertNoControlChars(trimmed, 'Folder name');
  return trimmed;
}

export function isProtectedSystemFolder(folder: string): boolean {
  const upper = folder.trim().toUpperCase();
  return upper === 'INBOX';
}

const SIMPLE_EMAIL_RE = /^[^\s@<>(),;:"'[\]\\]+@[^\s@<>(),;:"'[\]\\]+\.[^\s@<>(),;:"'[\]\\]+$/;

export function validateEmailAddress(address: string, fieldName = 'Email address'): string {
  const trimmed = address.trim();
  assertNoControlChars(trimmed, fieldName);
  if (!trimmed || trimmed.length > 320 || !SIMPLE_EMAIL_RE.test(trimmed)) {
    throw new MailServiceError('INVALID_RECIPIENT', `Invalid ${fieldName.toLowerCase()}.`);
  }
  return trimmed;
}

export function validateAddressList(
  addresses: readonly string[] | undefined,
  fieldName: string,
  required = false,
): string[] {
  const list = (addresses ?? []).map((entry) => validateEmailAddress(entry, fieldName));
  if (required && list.length === 0) {
    throw new MailServiceError('INVALID_RECIPIENT', `${fieldName} must contain at least one address.`);
  }
  if (list.length > 50) {
    throw new MailServiceError('INVALID_RECIPIENT', `${fieldName} cannot exceed 50 recipients.`);
  }
  return list;
}

export function validateSubject(subject: string): string {
  assertNoControlChars(subject, 'Subject');
  const trimmed = subject.trim();
  if (trimmed.length > 998) {
    throw new MailServiceError('INVALID_INPUT', 'Subject exceeds maximum length.');
  }
  return trimmed;
}

export function validateUid(uid: number): number {
  if (!Number.isInteger(uid) || uid < 1) {
    throw new MailServiceError('INVALID_UID', 'IMAP UID must be a positive integer.');
  }
  return uid;
}

export function normalizeUidValidity(value: bigint | number | string | undefined): string {
  if (value === undefined || value === null) {
    return '';
  }
  const str = String(value).trim();
  if (!/^\d+$/.test(str)) {
    throw new MailServiceError('INVALID_UIDVALIDITY', 'UIDVALIDITY must be an unsigned integer string.');
  }
  return str;
}

export function assertUidValidityMatch(
  folder: string,
  actual: bigint | number | string,
  expected: string | undefined,
): string {
  const current = normalizeUidValidity(actual);
  if (expected === undefined || expected.trim() === '') {
    return current;
  }
  const normalizedExpected = normalizeUidValidity(expected);
  if (current !== normalizedExpected) {
    throw new MailServiceError(
      'STALE_UIDVALIDITY',
      `Folder "${folder}" UIDVALIDITY changed (expected ${normalizedExpected}, current ${current}). Re-run search_emails to refresh UIDs before modifying messages.`,
    );
  }
  return current;
}

export function sanitizeAttachmentFilename(filename: string | undefined, fallbackIndex: number): string {
  const base = path.posix.basename((filename ?? '').replace(/\\/g, '/'));
  const cleaned = base
    .replace(/[\r\n\0\t]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `attachment-${fallbackIndex + 1}`;
  }
  return cleaned.slice(0, 180);
}

export function validateOutgoingAttachments(
  attachments: readonly OutgoingAttachmentInput[] | undefined,
): NormalizedOutgoingAttachment[] {
  if (!attachments || attachments.length === 0) return [];
  if (attachments.length > MAX_OUTGOING_ATTACHMENT_COUNT) {
    throw new MailServiceError(
      'TOO_MANY_ATTACHMENTS',
      \`No more than \${MAX_OUTGOING_ATTACHMENT_COUNT} attachments can be sent in one email.\`,
    );
  }

  const maxEncodedLength = Math.ceil(MAX_OUTGOING_ATTACHMENT_TOTAL_BYTES / 3) * 4;
  const base64Pattern = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
  let totalBytes = 0;

  return attachments.map((attachment, index) => {
    const encoded = attachment.content_base64;
    if (typeof encoded !== 'string' || encoded.length === 0 ||
        encoded.length % 4 !== 0 || !base64Pattern.test(encoded)) {
      throw new MailServiceError('INVALID_ATTACHMENT', 'Attachment content must be standard Base64.');
    }
    if (encoded.length > maxEncodedLength) {
      throw new MailServiceError(
        'ATTACHMENT_TOO_LARGE',
        \`Combined attachment size cannot exceed \${MAX_OUTGOING_ATTACHMENT_TOTAL_BYTES} bytes.\`,
      );
    }

    const content = Buffer.from(encoded, 'base64');
    if (content.length === 0 || content.toString('base64') !== encoded) {
      throw new MailServiceError('INVALID_ATTACHMENT', 'Attachment content must be canonical standard Base64.');
    }

    totalBytes += content.length;
    if (totalBytes > MAX_OUTGOING_ATTACHMENT_TOTAL_BYTES) {
      throw new MailServiceError(
        'ATTACHMENT_TOO_LARGE',
        \`Combined attachment size cannot exceed \${MAX_OUTGOING_ATTACHMENT_TOTAL_BYTES} bytes.\`,
      );
    }

    const filename = sanitizeAttachmentFilename(attachment.filename, index);
    const rawContentType = attachment.content_type?.trim() || 'application/octet-stream';
    assertNoControlChars(rawContentType, 'Attachment content type');
    if (!/^[A-Za-z0-9!#  return cleaned.slice(0, 180);
}

export function truncateBody^_.+-]+\/[A-Za-z0-9!#  return cleaned.slice(0, 180);
}

export function truncateBody^_.+-]+$/.test(rawContentType)) {
      throw new MailServiceError('INVALID_ATTACHMENT', 'Attachment content type must be a valid MIME type.');
    }

    return {
      filename,
      content,
      contentType: rawContentType.toLowerCase(),
      sizeBytes: content.length,
    };
  });
}

export function truncateBody(text: string | undefined, maxChars = MAX_BODY_CHARS): { text: string; truncated: boolean } {
  const value = text ?? '';
  if (value.length <= maxChars) {
    return { text: value, truncated: false };
  }
  return {
    text: `${value.slice(0, maxChars)}\n\n[Truncated at ${maxChars} characters]`,
    truncated: true,
  };
}

export function normalizeReplySubject(subject: string | undefined): string {
  const base = validateSubject(subject ?? '');
  if (!base) return 'Re:';
  return /^re\s*:/i.test(base) ? base : `Re: ${base}`;
}

export function clampSearchLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_SEARCH_LIMIT;
  }
  return Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.trunc(limit)));
}

export interface SearchQueryInput {
  query?: string;
  from?: string;
  to?: string;
  subject?: string;
  seen?: boolean;
  flagged?: boolean;
  since?: string;
  before?: string;
}

export function buildImapSearchQuery(input: SearchQueryInput): Record<string, unknown> {
  const criteria: Record<string, unknown> = {};

  if (input.query?.trim()) {
    criteria.text = assertNoControlChars(input.query.trim(), 'Search query');
  }
  if (input.from?.trim()) {
    criteria.from = assertNoControlChars(input.from.trim(), 'From filter');
  }
  if (input.to?.trim()) {
    criteria.to = assertNoControlChars(input.to.trim(), 'To filter');
  }
  if (input.subject?.trim()) {
    criteria.subject = assertNoControlChars(input.subject.trim(), 'Subject filter');
  }
  if (typeof input.seen === 'boolean') {
    criteria.seen = input.seen;
  }
  if (typeof input.flagged === 'boolean') {
    criteria.flagged = input.flagged;
  }
  if (input.since?.trim()) {
    const parsed = new Date(input.since.trim());
    if (Number.isNaN(parsed.getTime())) {
      throw new MailServiceError('INVALID_INPUT', 'since must be a valid ISO date string.');
    }
    criteria.since = parsed;
  }
  if (input.before?.trim()) {
    const parsed = new Date(input.before.trim());
    if (Number.isNaN(parsed.getTime())) {
      throw new MailServiceError('INVALID_INPUT', 'before must be a valid ISO date string.');
    }
    criteria.before = parsed;
  }

  if (Object.keys(criteria).length === 0) {
    criteria.all = true;
  }

  return criteria;
}

export interface OutgoingPreview {
  action: 'send_email' | 'reply_email';
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  textPreview: string;
  hasHtml: boolean;
  inReplyTo?: string;
  references?: string[];
  attachments?: OutgoingAttachmentSummary[];
  requiresConfirmation: true;
  recommendation: string;
  nextStep: string;
}

export function buildOutgoingPreview(params: {
  action: 'send_email' | 'reply_email';
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: OutgoingAttachmentSummary[];
}): OutgoingPreview {
  const preview = truncateBody(params.text, 2000).text;
  return {
    action: params.action,
    from: params.from,
    to: params.to,
    cc: params.cc,
    bcc: params.bcc,
    subject: params.subject,
    textPreview: preview,
    hasHtml: Boolean(params.html?.trim()),
    ...(params.inReplyTo ? { inReplyTo: params.inReplyTo } : {}),
    ...(params.references && params.references.length > 0 ? { references: params.references } : {}),
    ...(params.attachments && params.attachments.length > 0 ? { attachments: params.attachments } : {}),
    requiresConfirmation: true,
    recommendation: 'Prefer create_draft unless the user explicitly approves sending this exact message.',
    nextStep: `Re-invoke ${params.action} with confirm_send: true only after explicit user approval.`,
  };
}

export function formatHeaderMessageId(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const cleaned = assertNoControlChars(id.trim(), 'Message-ID');
  if (!cleaned) return undefined;
  return cleaned;
}

export function buildReferencesHeader(
  existingReferences: string | string[] | undefined,
  parentMessageId: string | undefined,
): string[] {
  const refs: string[] = [];
  if (Array.isArray(existingReferences)) {
    for (const item of existingReferences) {
      if (item?.trim()) refs.push(assertNoControlChars(item.trim(), 'References'));
    }
  } else if (typeof existingReferences === 'string' && existingReferences.trim()) {
    for (const token of existingReferences.trim().split(/\s+/)) {
      if (token) refs.push(assertNoControlChars(token, 'References'));
    }
  }
  const parent = formatHeaderMessageId(parentMessageId);
  if (parent && !refs.includes(parent)) {
    refs.push(parent);
  }
  return refs;
}

export function sanitizeErrorMessage(err: unknown, secrets: readonly string[]): { code: string; message: string } {
  if (err instanceof MailServiceError) {
    return {
      code: err.code,
      message: redactSensitiveText(err.message, secrets),
    };
  }

  if (err && typeof err === 'object') {
    const candidate = err as { code?: unknown; responseCode?: unknown; message?: unknown };
    const codeStr = typeof candidate.code === 'string' ? candidate.code : '';
    const responseCode = typeof candidate.responseCode === 'number' ? candidate.responseCode : undefined;

    if (codeStr === 'EAUTH' || responseCode === 535 || (typeof candidate.message === 'string' && /auth(entication)? failed|invalid credentials/i.test(candidate.message))) {
      return {
        code: 'AUTHENTICATION_FAILED',
        message: 'Mail server authentication failed. Verify HUST_EMAIL and HUST_APP_PASSWORD.',
      };
    }

    if (codeStr === 'ENOTFOUND' || codeStr === 'ECONNREFUSED' || codeStr === 'ETIMEDOUT' || codeStr === 'ECONNRESET') {
      return {
        code: 'CONNECTION_FAILED',
        message: `Unable to reach mail server over TLS (${codeStr}).`,
      };
    }

    if (codeStr === 'CERT_HAS_EXPIRED' || codeStr === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || codeStr === 'DEPTH_ZERO_SELF_SIGNED_CERT') {
      return {
        code: 'TLS_VERIFICATION_FAILED',
        message: 'Mail server TLS certificate verification failed.',
      };
    }

    const rawMsg = typeof candidate.message === 'string' ? candidate.message : 'Unexpected mail operation error.';
    // Never forward raw server banners that might contain credentials or mailbox content
    const safeMsg = rawMsg.length > 220 ? 'Mail server rejected the requested operation.' : rawMsg;
    return {
      code: codeStr ? `MAIL_${codeStr.replace(/[^A-Z0-9_]/gi, '').toUpperCase().slice(0, 32)}` : 'MAIL_OPERATION_FAILED',
      message: redactSensitiveText(safeMsg, secrets),
    };
  }

  return {
    code: 'MAIL_OPERATION_FAILED',
    message: 'Unexpected mail operation error.',
  };
}

// A move into Trash is a delete operation, even when requested through move_email.
export function validateTrashOperation(destination: string, trash: string, deleting: boolean) {
  const normalize = (value: string) => value.normalize('NFC').trim().toLowerCase();
  const target = normalize(destination);
  const actualTrash = normalize(trash);
  if (deleting && target !== actualTrash) {
    throw new MailServiceError('INVALID_FOLDER', 'Soft deletion must use the mailbox Trash folder.');
  }
  if (!deleting && (target === actualTrash || ['trash', 'deleted messages', 'deleted items', '已删除', '垃圾箱'].includes(target))) {
    throw new MailServiceError('INVALID_FOLDER', 'Use soft_delete_email for moves into Trash.');
  }
}
