import { ImapFlow, type FetchMessageObject, type ListResponse, type MessageAddressObject, type MessageStructureObject } from 'imapflow';
import nodemailer from 'nodemailer';
import { simpleParser, type ParsedMail } from 'mailparser';
import type { MailConfig } from './config.ts';
import {
  MAX_ATTACHMENT_BYTES,
  MailServiceError,
  assertNoControlChars,
  assertUidValidityMatch,
  buildImapSearchQuery,
  buildOutgoingPreview,
  buildReferencesHeader,
  clampSearchLimit,
  formatHeaderMessageId,
  isProtectedSystemFolder,
  normalizeReplySubject,
  normalizeUidValidity,
  sanitizeAttachmentFilename,
  truncateBody,
  validateAddressList,
  validateFolderName,
  validateSubject,
  validateUid,
  validateTrashOperation,
  validateOutgoingAttachments,
  type NormalizedOutgoingAttachment,
  type OutgoingAttachmentInput,
  type OutgoingAttachmentSummary,
  type SearchQueryInput,
} from './mailLogic.ts';

const CONNECTION_TIMEOUT_MS = 15_000;
const GREETING_TIMEOUT_MS = 15_000;
const SOCKET_TIMEOUT_MS = 30_000;

export type SupportedFlag = 'seen' | 'flagged' | 'answered' | 'draft';

const FLAG_MAP: Record<SupportedFlag, string> = {
  seen: '\\Seen',
  flagged: '\\Flagged',
  answered: '\\Answered',
  draft: '\\Draft',
};

function createImapClient(config: MailConfig): ImapFlow {
  return new ImapFlow({
    host: config.imapHost,
    port: config.imapPort,
    secure: true,
    tls: {
      rejectUnauthorized: true,
      servername: config.imapHost,
    },
    auth: {
      user: config.email,
      pass: config.appPassword,
    },
    logger: false,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    greetingTimeout: GREETING_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS,
  });
}

function createSmtpTransporter(config: MailConfig) {
  return nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: true,
    tls: {
      rejectUnauthorized: true,
      servername: config.smtpHost,
    },
    auth: {
      user: config.email,
      pass: config.appPassword,
    },
    logger: false,
    debug: false,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    greetingTimeout: GREETING_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS,
  });
}

async function withImapClient<T>(config: MailConfig, task: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = createImapClient(config);
  let connected = false;
  try {
    await client.connect();
    connected = true;
    return await task(client);
  } finally {
    if (connected) {
      await client.logout().catch(() => {
        client.close();
      });
    } else {
      client.close();
    }
  }
}

function formatAddresses(list: MessageAddressObject[] | undefined): string[] {
  if (!list || list.length === 0) return [];
  return list
    .map((entry) => {
      const addr = entry.address?.trim();
      if (!addr) return entry.name?.trim() || '';
      return entry.name?.trim() ? `${entry.name.trim()} <${addr}>` : addr;
    })
    .filter(Boolean);
}

function hasAttachmentPart(node: MessageStructureObject | undefined): boolean {
  if (!node) return false;
  if (node.disposition?.toLowerCase() === 'attachment') {
    return true;
  }
  if (Array.isArray(node.childNodes)) {
    return node.childNodes.some((child) => hasAttachmentPart(child));
  }
  return false;
}

function normalizeFlagSet(flags: Set<string> | undefined): string[] {
  if (!flags) return [];
  return Array.from(flags).sort();
}

function normalizeInternalDate(value: Date | string | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function assertMessageFetched(msg: FetchMessageObject | false | undefined, folder: string, uid: number): FetchMessageObject {
  if (!msg || typeof msg === 'boolean' || !msg.uid) {
    throw new MailServiceError(
      'MESSAGE_NOT_FOUND',
      `Message UID ${uid} was not found in folder "${folder}". It may have been moved or deleted.`,
    );
  }
  return msg;
}

async function resolveSpecialUseFolder(client: ImapFlow, specialUse: string, fallbacks: string[]): Promise<string> {
  const folders = await client.list();
  const matched = folders.find((f: ListResponse) => f.specialUse === specialUse);
  if (matched) return matched.path;

  const byName = folders.find((f: ListResponse) =>
    fallbacks.some((candidate) => f.path.toLowerCase() === candidate.toLowerCase() || f.name.toLowerCase() === candidate.toLowerCase()),
  );
  if (byName) return byName.path;

  return fallbacks[0];
}

async function composeRfc5322Message(params: {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: NormalizedOutgoingAttachment[];
}): Promise<Buffer> {
  const compiler = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'crlf',
  });
  const info = await compiler.sendMail({
    from: params.from,
    to: params.to,
    cc: params.cc.length > 0 ? params.cc : undefined,
    bcc: params.bcc.length > 0 ? params.bcc : undefined,
    subject: params.subject,
    text: params.text,
    html: params.html || undefined,
    inReplyTo: params.inReplyTo,
    references: params.references && params.references.length > 0 ? params.references : undefined,
    attachments: params.attachments && params.attachments.length > 0
      ? params.attachments.map(({ filename, content, contentType }) => ({ filename, content, contentType }))
      : undefined,
  });
  if (Buffer.isBuffer(info.message)) {
    return info.message;
  }
  return Buffer.from(String(info.message ?? ''), 'utf8');
}

function parseSource(source: Buffer | undefined): Promise<ParsedMail> {
  if (!source) {
    throw new MailServiceError('MESSAGE_BODY_UNAVAILABLE', 'Mail server did not return message content.');
  }
  return simpleParser(source, {
    skipTextToHtml: true,
    skipImageLinks: true,
    maxHtmlLengthToParse: 500_000,
  });
}

function extractParsedAddresses(field: ParsedMail['to'] | ParsedMail['from'] | ParsedMail['cc'] | ParsedMail['replyTo']): string[] {
  if (!field) return [];
  const items = Array.isArray(field) ? field : [field];
  const results: string[] = [];
  for (const item of items) {
    for (const addr of item.value ?? []) {
      if (addr.address) {
        results.push(addr.address.trim());
      }
    }
  }
  return results;
}

export async function verifyImapAuth(config: MailConfig): Promise<{ ok: true; host: string; port: number; tls: true }> {
  return withImapClient(config, async (client) => {
    await client.noop();
    return { ok: true as const, host: config.imapHost, port: config.imapPort, tls: true as const };
  });
}

export async function verifySmtpConnectivity(config: MailConfig): Promise<{ ok: true; host: string; port: number; tls: true }> {
  const transporter = createSmtpTransporter(config);
  try {
    await transporter.verify();
    return { ok: true as const, host: config.smtpHost, port: config.smtpPort, tls: true as const };
  } finally {
    transporter.close();
  }
}

export async function getProfile(config: MailConfig) {
  return withImapClient(config, async (client) => {
    const inboxStatus = await client.status('INBOX', {
      messages: true,
      unseen: true,
      uidValidity: true,
    });
    const statusObj = inboxStatus && typeof inboxStatus === 'object' ? inboxStatus : null;
    return {
      email: config.email,
      imap: {
        host: config.imapHost,
        port: config.imapPort,
        tls: true,
        connected: true,
      },
      smtp: {
        host: config.smtpHost,
        port: config.smtpPort,
        tls: true,
      },
      inbox: {
        messages: statusObj?.messages ?? 0,
        unseen: statusObj?.unseen ?? 0,
        uidValidity: normalizeUidValidity(statusObj?.uidValidity),
      },
    };
  });
}

export async function listFolders(config: MailConfig) {
  return withImapClient(config, async (client) => {
    const entries = await client.list({
      statusQuery: {
        messages: true,
        unseen: true,
        uidValidity: true,
      },
    });
    return {
      folders: entries.map((entry) => ({
        path: entry.path,
        name: entry.name,
        delimiter: entry.delimiter,
        specialUse: entry.specialUse ?? null,
        subscribed: entry.subscribed ?? null,
        messages: entry.status?.messages ?? null,
        unseen: entry.status?.unseen ?? null,
        uidValidity: entry.status?.uidValidity !== undefined ? normalizeUidValidity(entry.status.uidValidity) : null,
      })),
    };
  });
}

export async function searchEmails(
  config: MailConfig,
  input: SearchQueryInput & { folder: string; limit?: number },
) {
  const folder = validateFolderName(input.folder);
  const limit = clampSearchLimit(input.limit);
  const criteria = buildImapSearchQuery(input);

  return withImapClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const uidValidity = normalizeUidValidity(client.mailbox ? client.mailbox.uidValidity : undefined);
      const rawUids = await client.search(criteria, { uid: true });
      const allUids = Array.isArray(rawUids) ? [...rawUids].sort((a, b) => b - a) : [];
      const totalMatches = allUids.length;
      const selectedUids = allUids.slice(0, limit);

      if (selectedUids.length === 0) {
        return {
          folder,
          uidValidity,
          totalMatches,
          returned: 0,
          messages: [],
        };
      }

      const messages: Array<{
        uid: number;
        uidValidity: string;
        subject: string;
        from: string[];
        to: string[];
        date: string | null;
        flags: string[];
        size: number;
        hasAttachments: boolean;
      }> = [];

      for await (const msg of client.fetch(
        selectedUids,
        {
          uid: true,
          envelope: true,
          flags: true,
          size: true,
          internalDate: true,
          bodyStructure: true,
        },
        { uid: true },
      )) {
        messages.push({
          uid: msg.uid,
          uidValidity,
          subject: msg.envelope?.subject ?? '(No subject)',
          from: formatAddresses(msg.envelope?.from),
          to: formatAddresses(msg.envelope?.to),
          date: normalizeInternalDate(msg.envelope?.date ?? msg.internalDate),
          flags: normalizeFlagSet(msg.flags),
          size: msg.size ?? 0,
          hasAttachments: hasAttachmentPart(msg.bodyStructure),
        });
      }

      messages.sort((a, b) => b.uid - a.uid);

      return {
        folder,
        uidValidity,
        totalMatches,
        returned: messages.length,
        messages,
      };
    } finally {
      lock.release();
    }
  });
}

export async function readEmail(
  config: MailConfig,
  input: { folder: string; uid: number; uid_validity?: string; include_html?: boolean },
) {
  const folder = validateFolderName(input.folder);
  const uid = validateUid(input.uid);

  return withImapClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      const fetched = assertMessageFetched(
        await client.fetchOne(
          uid,
          { uid: true, source: true, flags: true, internalDate: true, size: true },
          { uid: true },
        ),
        folder,
        uid,
      );
      const parsed = await parseSource(fetched.source);
      const textBody = truncateBody(parsed.text);
      const htmlBody = input.include_html ? truncateBody(typeof parsed.html === 'string' ? parsed.html : '') : undefined;

      return {
        folder,
        uid: fetched.uid,
        uidValidity,
        messageId: parsed.messageId ?? null,
        inReplyTo: typeof parsed.inReplyTo === 'string' ? parsed.inReplyTo : null,
        references: parsed.references ? (Array.isArray(parsed.references) ? parsed.references : [parsed.references]) : [],
        subject: parsed.subject ?? '(No subject)',
        from: extractParsedAddresses(parsed.from),
        to: extractParsedAddresses(parsed.to),
        cc: extractParsedAddresses(parsed.cc),
        replyTo: extractParsedAddresses(parsed.replyTo),
        date: normalizeInternalDate(parsed.date ?? fetched.internalDate),
        flags: normalizeFlagSet(fetched.flags),
        size: fetched.size ?? 0,
        text: textBody.text,
        textTruncated: textBody.truncated,
        ...(htmlBody ? { html: htmlBody.text, htmlTruncated: htmlBody.truncated } : {}),
        attachments: (parsed.attachments ?? []).map((att, index) => ({
          index,
          filename: sanitizeAttachmentFilename(att.filename, index),
          contentType: att.contentType,
          size: att.size ?? att.content.length,
          contentDisposition: att.contentDisposition ?? 'attachment',
        })),
      };
    } finally {
      lock.release();
    }
  });
}

export async function listAttachments(
  config: MailConfig,
  input: { folder: string; uid: number; uid_validity?: string },
) {
  const folder = validateFolderName(input.folder);
  const uid = validateUid(input.uid);

  return withImapClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      const fetched = assertMessageFetched(
        await client.fetchOne(uid, { uid: true, source: true }, { uid: true }),
        folder,
        uid,
      );
      const parsed = await parseSource(fetched.source);
      return {
        folder,
        uid: fetched.uid,
        uidValidity,
        attachments: (parsed.attachments ?? []).map((att, index) => ({
          index,
          filename: sanitizeAttachmentFilename(att.filename, index),
          contentType: att.contentType,
          size: att.size ?? att.content.length,
          contentId: att.contentId ?? null,
          contentDisposition: att.contentDisposition ?? 'attachment',
        })),
      };
    } finally {
      lock.release();
    }
  });
}

export async function downloadAttachment(
  config: MailConfig,
  input: { folder: string; uid: number; attachment_index: number; uid_validity?: string },
) {
  const folder = validateFolderName(input.folder);
  const uid = validateUid(input.uid);
  if (!Number.isInteger(input.attachment_index) || input.attachment_index < 0) {
    throw new MailServiceError('INVALID_INPUT', 'attachment_index must be a non-negative integer.');
  }

  return withImapClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      const fetched = assertMessageFetched(
        await client.fetchOne(uid, { uid: true, source: true }, { uid: true }),
        folder,
        uid,
      );
      const parsed = await parseSource(fetched.source);
      const attachments = parsed.attachments ?? [];
      const target = attachments[input.attachment_index];
      if (!target) {
        throw new MailServiceError(
          'ATTACHMENT_NOT_FOUND',
          `Attachment index ${input.attachment_index} not found on UID ${uid} (${attachments.length} attachment(s) available).`,
        );
      }

      const contentBytes = target.content;
      if (contentBytes.length > MAX_ATTACHMENT_BYTES) {
        throw new MailServiceError(
          'ATTACHMENT_TOO_LARGE',
          `Attachment exceeds maximum allowed size of ${MAX_ATTACHMENT_BYTES} bytes.`,
        );
      }

      return {
        folder,
        uid: fetched.uid,
        uidValidity,
        index: input.attachment_index,
        filename: sanitizeAttachmentFilename(target.filename, input.attachment_index),
        contentType: target.contentType,
        size: contentBytes.length,
        contentBase64: contentBytes.toString('base64'),
      };
    } finally {
      lock.release();
    }
  });
}

export async function createDraft(
  config: MailConfig,
  input: {
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    text: string;
    html?: string;
    attachments?: OutgoingAttachmentInput[];
    folder?: string;
    in_reply_to?: string;
    references?: string[];
  },
) {
  const to = validateAddressList(input.to, 'To', true);
  const cc = validateAddressList(input.cc, 'Cc', false);
  const bcc = validateAddressList(input.bcc, 'Bcc', false);
  const subject = validateSubject(input.subject);
  const attachments = validateOutgoingAttachments(input.attachments);
  const attachmentSummary: OutgoingAttachmentSummary[] = attachments.map(
    ({ filename, contentType, sizeBytes }) => ({ filename, contentType, sizeBytes }),
  );
  const inReplyTo = formatHeaderMessageId(input.in_reply_to);
  const references = input.references?.map((ref) => assertNoControlChars(ref.trim(), 'References')).filter(Boolean);

  const rawMessage = await composeRfc5322Message({
    from: config.email,
    to,
    cc,
    bcc,
    subject,
    text: input.text,
    html: input.html,
    inReplyTo,
    references,
    attachments,
  });

  return withImapClient(config, async (client) => {
    const draftFolder = input.folder?.trim()
      ? validateFolderName(input.folder)
      : await resolveSpecialUseFolder(client, '\\Drafts', ['Drafts', '草稿箱']);
    const result = await client.append(draftFolder, rawMessage, ['\\Draft', '\\Seen']);
    const appendObj = result && typeof result === 'object' ? result : null;
    return {
      saved: true,
      folder: draftFolder,
      uid: appendObj?.uid ?? null,
      uidValidity: appendObj?.uidValidity !== undefined ? normalizeUidValidity(appendObj.uidValidity) : null,
      to,
      cc,
      bcc,
      subject,
      attachmentCount: attachmentSummary.length,
      attachments: attachmentSummary,
    };
  });
}

export async function sendEmail(
  config: MailConfig,
  input: {
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    text: string;
    html?: string;
    attachments?: OutgoingAttachmentInput[];
    confirm_send?: boolean;
  },
) {
  const to = validateAddressList(input.to, 'To', true);
  const cc = validateAddressList(input.cc, 'Cc', false);
  const bcc = validateAddressList(input.bcc, 'Bcc', false);
  const subject = validateSubject(input.subject);
  const attachments = validateOutgoingAttachments(input.attachments);
  const attachmentSummary: OutgoingAttachmentSummary[] = attachments.map(
    ({ filename, contentType, sizeBytes }) => ({ filename, contentType, sizeBytes }),
  );

  if (input.confirm_send !== true) {
    return {
      sent: false,
      preview: buildOutgoingPreview({
        action: 'send_email',
        from: config.email,
        to,
        cc,
        bcc,
        subject,
        text: input.text,
        html: input.html,
        attachments: attachmentSummary,
      }),
    };
  }

  const transporter = createSmtpTransporter(config);
  try {
    const info = await transporter.sendMail({
      from: config.email,
      to,
      cc: cc.length > 0 ? cc : undefined,
      bcc: bcc.length > 0 ? bcc : undefined,
      subject,
      text: input.text,
      html: input.html || undefined,
      attachments: attachments.length > 0
        ? attachments.map(({ filename, content, contentType }) => ({ filename, content, contentType }))
        : undefined,
    });
    return {
      sent: true,
      messageId: info.messageId ?? null,
      acceptedCount: Array.isArray(info.accepted) ? info.accepted.length : 0,
      rejectedCount: Array.isArray(info.rejected) ? info.rejected.length : 0,
      attachmentCount: attachmentSummary.length,
      attachments: attachmentSummary,
    };
  } finally {
    transporter.close();
  }
}

export async function replyEmail(
  config: MailConfig,
  input: {
    folder: string;
    uid: number;
    uid_validity?: string;
    text: string;
    html?: string;
    attachments?: OutgoingAttachmentInput[];
    reply_all?: boolean;
    confirm_send?: boolean;
  },
) {
  const folder = validateFolderName(input.folder);
  const uid = validateUid(input.uid);
  const attachments = validateOutgoingAttachments(input.attachments);
  const attachmentSummary: OutgoingAttachmentSummary[] = attachments.map(
    ({ filename, contentType, sizeBytes }) => ({ filename, contentType, sizeBytes }),
  );

  const replyContext = await withImapClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      const fetched = assertMessageFetched(
        await client.fetchOne(uid, { uid: true, source: true }, { uid: true }),
        folder,
        uid,
      );
      const parsed = await parseSource(fetched.source);
      const selfLower = config.email.toLowerCase();

      const replyTargets = extractParsedAddresses(parsed.replyTo);
      const primaryFrom = extractParsedAddresses(parsed.from);
      const to = validateAddressList(
        (replyTargets.length > 0 ? replyTargets : primaryFrom).filter(Boolean),
        'Reply recipient',
        true,
      );

      let cc: string[] = [];
      if (input.reply_all) {
        const candidates = [
          ...extractParsedAddresses(parsed.to),
          ...extractParsedAddresses(parsed.cc),
        ];
        const toLower = new Set(to.map((addr) => addr.toLowerCase()));
        const uniqueCc = new Set<string>();
        for (const addr of candidates) {
          const lower = addr.toLowerCase();
          if (lower !== selfLower && !toLower.has(lower)) {
            uniqueCc.add(addr);
          }
        }
        cc = validateAddressList(Array.from(uniqueCc), 'Cc', false);
      }

      const subject = normalizeReplySubject(parsed.subject);
      const inReplyTo = formatHeaderMessageId(parsed.messageId);
      const references = buildReferencesHeader(parsed.references, parsed.messageId);

      return { uidValidity, to, cc, subject, inReplyTo, references };
    } finally {
      lock.release();
    }
  });

  if (input.confirm_send !== true) {
    return {
      sent: false,
      folder,
      uid,
      uidValidity: replyContext.uidValidity,
      preview: buildOutgoingPreview({
        action: 'reply_email',
        from: config.email,
        to: replyContext.to,
        cc: replyContext.cc,
        bcc: [],
        subject: replyContext.subject,
        text: input.text,
        html: input.html,
        inReplyTo: replyContext.inReplyTo,
        references: replyContext.references,
        attachments: attachmentSummary,
      }),
    };
  }

  const transporter = createSmtpTransporter(config);
  try {
    const info = await transporter.sendMail({
      from: config.email,
      to: replyContext.to,
      cc: replyContext.cc.length > 0 ? replyContext.cc : undefined,
      subject: replyContext.subject,
      text: input.text,
      html: input.html || undefined,
      inReplyTo: replyContext.inReplyTo,
      references: replyContext.references.length > 0 ? replyContext.references : undefined,
      attachments: attachments.length > 0
        ? attachments.map(({ filename, content, contentType }) => ({ filename, content, contentType }))
        : undefined,
    });
    return {
      sent: true,
      folder,
      uid,
      uidValidity: replyContext.uidValidity,
      messageId: info.messageId ?? null,
      acceptedCount: Array.isArray(info.accepted) ? info.accepted.length : 0,
      rejectedCount: Array.isArray(info.rejected) ? info.rejected.length : 0,
      attachmentCount: attachmentSummary.length,
      attachments: attachmentSummary,
    };
  } finally {
    transporter.close();
  }
}

export async function markEmail(
  config: MailConfig,
  input: {
    folder: string;
    uid: number;
    uid_validity?: string;
    add_flags?: SupportedFlag[];
    remove_flags?: SupportedFlag[];
  },
) {
  const folder = validateFolderName(input.folder);
  const uid = validateUid(input.uid);
  const addFlags = (input.add_flags ?? []).map((f) => FLAG_MAP[f]);
  const removeFlags = (input.remove_flags ?? []).map((f) => FLAG_MAP[f]);

  if (addFlags.length === 0 && removeFlags.length === 0) {
    throw new MailServiceError('INVALID_INPUT', 'Specify at least one flag in add_flags or remove_flags.');
  }

  return withImapClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      assertMessageFetched(
        await client.fetchOne(uid, { uid: true }, { uid: true }),
        folder,
        uid,
      );
      if (addFlags.length > 0) {
        await client.messageFlagsAdd(uid, addFlags, { uid: true });
      }
      if (removeFlags.length > 0) {
        await client.messageFlagsRemove(uid, removeFlags, { uid: true });
      }
      const updated = await client.fetchOne(uid, { uid: true, flags: true }, { uid: true });
      return {
        updated: true,
        folder,
        uid,
        uidValidity,
        flags: updated && typeof updated !== 'boolean' ? normalizeFlagSet(updated.flags) : [],
      };
    } finally {
      lock.release();
    }
  });
}

export async function moveEmail(
  config: MailConfig,
  input: { folder: string; uid: number; destination_folder: string; uid_validity?: string },
) {
  const folder = validateFolderName(input.folder);
  const destination = validateFolderName(input.destination_folder);
  const uid = validateUid(input.uid);

  return withImapClient(config, async (client) => {
    const trash = await resolveSpecialUseFolder(client, '\\Trash', ['Trash', 'Deleted Messages', '已删除']);
    validateTrashOperation(destination, trash, false);
    const lock = await client.getMailboxLock(folder);
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      assertMessageFetched(
        await client.fetchOne(uid, { uid: true }, { uid: true }),
        folder,
        uid,
      );
      const result = await client.messageMove(uid, destination, { uid: true });
      const moveObj = result && typeof result === 'object' ? result : null;
      return {
        moved: true,
        fromFolder: folder,
        fromUidValidity: uidValidity,
        toFolder: destination,
        uid,
        destinationUidValidity: moveObj?.uidValidity !== undefined ? normalizeUidValidity(moveObj.uidValidity) : null,
      };
    } finally {
      lock.release();
    }
  });
}

export async function copyEmail(
  config: MailConfig,
  input: { folder: string; uid: number; destination_folder: string; uid_validity?: string },
) {
  const folder = validateFolderName(input.folder);
  const destination = validateFolderName(input.destination_folder);
  const uid = validateUid(input.uid);

  return withImapClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly: true });
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      assertMessageFetched(
        await client.fetchOne(uid, { uid: true }, { uid: true }),
        folder,
        uid,
      );
      const result = await client.messageCopy(uid, destination, { uid: true });
      const copyObj = result && typeof result === 'object' ? result : null;
      return {
        copied: true,
        fromFolder: folder,
        fromUidValidity: uidValidity,
        toFolder: destination,
        uid,
        destinationUidValidity: copyObj?.uidValidity !== undefined ? normalizeUidValidity(copyObj.uidValidity) : null,
      };
    } finally {
      lock.release();
    }
  });
}

export async function softDeleteEmail(
  config: MailConfig,
  input: { folder: string; uid: number; uid_validity?: string; trash_folder?: string },
) {
  const folder = validateFolderName(input.folder);
  const uid = validateUid(input.uid);

  return withImapClient(config, async (client) => {
    const trashFolder = await resolveSpecialUseFolder(client, '\\Trash', ['Trash', 'Deleted Messages', '已删除']);
    if (input.trash_folder?.trim()) {
      validateTrashOperation(validateFolderName(input.trash_folder), trashFolder, true);
    }

    if (folder.toLowerCase() === trashFolder.toLowerCase()) {
      throw new MailServiceError(
        'ALREADY_IN_TRASH',
        `Message UID ${uid} is already in "${trashFolder}". Use permanently_delete_email with confirm_delete=true to expunge it.`,
      );
    }

    const lock = await client.getMailboxLock(folder);
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      assertMessageFetched(
        await client.fetchOne(uid, { uid: true }, { uid: true }),
        folder,
        uid,
      );
      const result = await client.messageMove(uid, trashFolder, { uid: true });
      const moveObj = result && typeof result === 'object' ? result : null;
      return {
        softDeleted: true,
        fromFolder: folder,
        fromUidValidity: uidValidity,
        trashFolder,
        uid,
        destinationUidValidity: moveObj?.uidValidity !== undefined ? normalizeUidValidity(moveObj.uidValidity) : null,
      };
    } finally {
      lock.release();
    }
  });
}

export async function permanentlyDeleteEmail(
  config: MailConfig,
  input: { folder: string; uid: number; uid_validity?: string; confirm_delete?: boolean },
) {
  const folder = validateFolderName(input.folder);
  const uid = validateUid(input.uid);
  const readOnly = input.confirm_delete !== true;

  return withImapClient(config, async (client) => {
    const lock = await client.getMailboxLock(folder, { readOnly });
    try {
      const uidValidity = assertUidValidityMatch(
        folder,
        client.mailbox ? client.mailbox.uidValidity : '',
        input.uid_validity,
      );
      const fetched = assertMessageFetched(
        await client.fetchOne(uid, { uid: true, envelope: true, flags: true, internalDate: true }, { uid: true }),
        folder,
        uid,
      );

      if (input.confirm_delete !== true) {
        return {
          deleted: false,
          preview: {
            action: 'permanently_delete_email',
            folder,
            uid: fetched.uid,
            uidValidity,
            subject: fetched.envelope?.subject ?? '(No subject)',
            from: formatAddresses(fetched.envelope?.from),
            date: normalizeInternalDate(fetched.envelope?.date ?? fetched.internalDate),
            requiresConfirmation: true,
            warning: 'Permanent deletion cannot be undone. Prefer soft_delete_email when possible.',
            nextStep: 'Re-invoke permanently_delete_email with confirm_delete: true only after explicit user approval.',
          },
        };
      }

      const deleted = await client.messageDelete(uid, { uid: true });
      if (!deleted) {
        throw new MailServiceError('DELETE_FAILED', `Mail server did not confirm deletion of UID ${uid} in "${folder}".`);
      }

      return {
        deleted: true,
        folder,
        uid,
        uidValidity,
      };
    } finally {
      lock.release();
    }
  });
}

export async function createFolder(config: MailConfig, input: { name: string }) {
  const name = validateFolderName(input.name);
  return withImapClient(config, async (client) => {
    const result = await client.mailboxCreate(name);
    return {
      created: result.created,
      path: result.path,
    };
  });
}

export async function renameFolder(config: MailConfig, input: { folder: string; new_name: string }) {
  const folder = validateFolderName(input.folder);
  const newName = validateFolderName(input.new_name);
  if (isProtectedSystemFolder(folder)) {
    throw new MailServiceError('PROTECTED_FOLDER', 'Renaming INBOX is not allowed.');
  }
  return withImapClient(config, async (client) => {
    const result = await client.mailboxRename(folder, newName);
    return {
      renamed: true,
      previousPath: result.path,
      newPath: result.newPath,
    };
  });
}

export async function deleteFolder(
  config: MailConfig,
  input: { folder: string; confirm_delete?: boolean },
) {
  const folder = validateFolderName(input.folder);
  if (isProtectedSystemFolder(folder)) {
    throw new MailServiceError('PROTECTED_FOLDER', 'Deleting INBOX is not allowed.');
  }

  return withImapClient(config, async (client) => {
    const status = await client.status(folder, {
      messages: true,
      unseen: true,
      uidValidity: true,
    });

    const statusObj = status && typeof status === 'object' ? status : null;
    if (input.confirm_delete !== true) {
      return {
        deleted: false,
        preview: {
          action: 'delete_folder',
          folder,
          uidValidity: normalizeUidValidity(statusObj?.uidValidity),
          messageCount: statusObj?.messages ?? 0,
          unseenCount: statusObj?.unseen ?? 0,
          requiresConfirmation: true,
          warning: 'Deleting a folder removes it and any messages inside it permanently.',
          nextStep: 'Re-invoke delete_folder with confirm_delete: true only after explicit user approval.',
        },
      };
    }

    const result = await client.mailboxDelete(folder);
    return {
      deleted: true,
      path: result.path,
    };
  });
}
