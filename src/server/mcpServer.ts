import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { scopeForTool, type MailScope } from './auth.ts';
import { z } from 'zod';
import { collectSecrets, loadMailConfig } from './config.ts';
import {
  copyEmail,
  createDraft,
  createFolder,
  deleteFolder,
  downloadAttachment,
  getProfile,
  listAttachments,
  listFolders,
  markEmail,
  moveEmail,
  permanentlyDeleteEmail,
  readEmail,
  renameFolder,
  replyEmail,
  searchEmails,
  sendEmail,
  softDeleteEmail,
} from './mailClient.ts';
import { MAX_OUTGOING_ATTACHMENT_COUNT, sanitizeErrorMessage } from './mailLogic.ts';

function jsonResult(data: Record<string, unknown>) {
  // Give ChatGPT typed fields and keep the text representation for other MCP clients.
  return {
    structuredContent: data,
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

function errorResult(err: unknown) {
  const safe = sanitizeErrorMessage(err, collectSecrets());
  return { isError: true, ...jsonResult({ error: safe.code, message: safe.message }) };
}

async function runTool(operation: () => Promise<Record<string, unknown>>) {
  try {
    const result = await operation();
    return jsonResult(result);
  } catch (err) {
    return errorResult(err);
  }
}

const flagEnum = z.enum(['seen', 'flagged', 'answered', 'draft']);
const outgoingAttachmentSchema = z.object({
  filename: z.string().min(1).max(512).describe('Attachment filename. Directory components are stripped.'),
  content_base64: z.string().min(4).describe('Standard Base64-encoded file content.'),
  content_type: z.string().max(127).optional().describe('MIME type, e.g. application/pdf. Defaults to application/octet-stream.'),
});

export function createHustMailMcpServer(scopes: ReadonlySet<MailScope>): McpServer {
  const server = new McpServer({
    name: 'hust-mail-ai',
    version: '1.1.0',
  });

  // One MCP server per HTTP request. The SDK also rejects calls to disabled tools.
  const register: McpServer['registerTool'] = (name, config, callback) => {
    const scope = scopeForTool(name);
    if (!scope) throw new Error('Unmapped MCP tool');
    const tool = server.registerTool(name, {
      ...config,
      _meta: { ...config._meta, securitySchemes: [{ type: 'oauth2', scopes: [scope] }] },
    }, callback);
    if (!scopes.has(scope)) tool.disable();
    return tool;
  };

  register(
    'get_profile',
    {
      description: 'Return authenticated HUST mailbox address and live IMAP status and configured SMTP metadata without exposing credentials.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => runTool(() => getProfile(loadMailConfig())),
  );

  register(
    'list_folders',
    {
      description: 'List IMAP folders with special-use attributes, message counts, unseen counts, and current UIDVALIDITY.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => runTool(() => listFolders(loadMailConfig())),
  );

  register(
    'search_emails',
    {
      description: 'Search messages inside a folder and return IMAP UIDs, UIDVALIDITY, envelopes, flags, and attachment indicator.',
      inputSchema: {
        folder: z.string().min(1).default('INBOX').describe('IMAP folder path, e.g. INBOX.'),
        query: z.string().optional().describe('Full-text IMAP search string.'),
        from: z.string().optional().describe('Filter by sender address or name.'),
        to: z.string().optional().describe('Filter by recipient address or name.'),
        subject: z.string().optional().describe('Filter by subject text.'),
        seen: z.boolean().optional().describe('Filter by read (true) or unread (false) state.'),
        flagged: z.boolean().optional().describe('Filter by flagged/starred state.'),
        since: z.string().optional().describe('ISO date string lower bound (inclusive).'),
        before: z.string().optional().describe('ISO date string upper bound.'),
        limit: z.number().int().min(1).max(50).default(20).describe('Maximum messages to return (1-50).'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool(() => searchEmails(loadMailConfig(), args)),
  );

  register(
    'read_email',
    {
      description: 'Read a single email by folder and IMAP UID. Pass uid_validity from search_emails to guard against stale UIDs.',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
        include_html: z.boolean().optional().default(false).describe('Include raw HTML body (truncated if large).'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool(() => readEmail(loadMailConfig(), args)),
  );

  register(
    'list_attachments',
    {
      description: 'List attachments for an email by folder and IMAP UID with sanitized filenames and 0-based indices.',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool(() => listAttachments(loadMailConfig(), args)),
  );

  register(
    'download_attachment',
    {
      description: 'Download a single email attachment in memory as base64 (max 10 MiB; never stored on disk).',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        attachment_index: z.number().int().min(0),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => runTool(() => downloadAttachment(loadMailConfig(), args)),
  );

  register(
    'create_draft',
    {
      description: 'Preferred compose action: save an RFC 5322 draft, optionally including up to 10 attachments (10 MiB total), without sending over SMTP.',
      inputSchema: {
        to: z.array(z.string().min(1)).min(1),
        cc: z.array(z.string().min(1)).optional(),
        bcc: z.array(z.string().min(1)).optional(),
        subject: z.string(),
        text: z.string(),
        html: z.string().optional(),
        attachments: z.array(outgoingAttachmentSchema).max(MAX_OUTGOING_ATTACHMENT_COUNT).optional()
          .describe('Optional files; each item contains filename, Base64 content, and optional MIME type. 10 MiB total maximum.'),
        folder: z.string().optional().describe('Optional draft folder override.'),
        in_reply_to: z.string().optional(),
        references: z.array(z.string()).optional(),
      },
      annotations: { destructiveHint: false },
    },
    async (args) => runTool(() => createDraft(loadMailConfig(), args)),
  );

  register(
    'send_email',
    {
      description: 'Returns a preview by default. Supports optional attachments (up to 10 files, 10 MiB total). Sends via SMTP TLS only when confirm_send is explicitly true. Prefer create_draft.',
      inputSchema: {
        to: z.array(z.string().min(1)).min(1),
        cc: z.array(z.string().min(1)).optional(),
        bcc: z.array(z.string().min(1)).optional(),
        subject: z.string(),
        text: z.string(),
        html: z.string().optional(),
        attachments: z.array(outgoingAttachmentSchema).max(MAX_OUTGOING_ATTACHMENT_COUNT).optional()
          .describe('Optional files; each item contains filename, Base64 content, and optional MIME type. 10 MiB total maximum.'),
        confirm_send: z.boolean().optional().default(false).describe('Must be explicitly true to transmit over SMTP.'),
      },
      annotations: { destructiveHint: true },
    },
    async (args) => runTool(() => sendEmail(loadMailConfig(), args)),
  );

  register(
    'reply_email',
    {
      description: 'Prepares a threaded reply preview for a source UID, optionally with attachments (up to 10 files, 10 MiB total). Sends via SMTP TLS only when confirm_send is explicitly true.',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
        text: z.string(),
        html: z.string().optional(),
        attachments: z.array(outgoingAttachmentSchema).max(MAX_OUTGOING_ATTACHMENT_COUNT).optional()
          .describe('Optional files; each item contains filename, Base64 content, and optional MIME type. 10 MiB total maximum.'),
        reply_all: z.boolean().optional().default(false),
        confirm_send: z.boolean().optional().default(false).describe('Must be explicitly true to transmit over SMTP.'),
      },
      annotations: { destructiveHint: true },
    },
    async (args) => runTool(() => replyEmail(loadMailConfig(), args)),
  );

  register(
    'mark_email',
    {
      description: 'Add or remove standard IMAP flags (seen, flagged, answered, draft) on a message verified by UIDVALIDITY.',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
        add_flags: z.array(flagEnum).optional(),
        remove_flags: z.array(flagEnum).optional(),
      },
      annotations: { destructiveHint: false },
    },
    async (args) => runTool(() => markEmail(loadMailConfig(), args)),
  );

  register(
    'move_email',
    {
      description: 'Move a message by IMAP UID to a non-Trash folder after verifying UIDVALIDITY.',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        destination_folder: z.string().min(1),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
      },
      annotations: { destructiveHint: false },
    },
    async (args) => runTool(() => moveEmail(loadMailConfig(), args)),
  );

  register(
    'copy_email',
    {
      description: 'Copy a message by IMAP UID to another folder after verifying UIDVALIDITY.',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        destination_folder: z.string().min(1),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
      },
      annotations: { destructiveHint: false },
    },
    async (args) => runTool(() => copyEmail(loadMailConfig(), args)),
  );

  register(
    'soft_delete_email',
    {
      description: 'Move a message to the mailbox Trash folder instead of permanently deleting it.',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
        trash_folder: z.string().optional().describe('Optional path that must match the mailbox Trash folder.'),
      },
      annotations: { destructiveHint: false },
    },
    async (args) => runTool(() => softDeleteEmail(loadMailConfig(), args)),
  );

  register(
    'permanently_delete_email',
    {
      description: 'Returns a deletion preview by default. Permanently expunges the UID only when confirm_delete is explicitly true.',
      inputSchema: {
        folder: z.string().min(1),
        uid: z.number().int().positive(),
        uid_validity: z.string().optional().describe('Expected UIDVALIDITY returned by search_emails.'),
        confirm_delete: z.boolean().optional().default(false).describe('Must be explicitly true to permanently delete.'),
      },
      annotations: { destructiveHint: true },
    },
    async (args) => runTool(() => permanentlyDeleteEmail(loadMailConfig(), args)),
  );

  register(
    'create_folder',
    {
      description: 'Create a new IMAP folder.',
      inputSchema: {
        name: z.string().min(1),
      },
      annotations: { destructiveHint: false },
    },
    async (args) => runTool(() => createFolder(loadMailConfig(), args)),
  );

  register(
    'rename_folder',
    {
      description: 'Rename an existing non-INBOX IMAP folder.',
      inputSchema: {
        folder: z.string().min(1),
        new_name: z.string().min(1),
      },
      annotations: { destructiveHint: false },
    },
    async (args) => runTool(() => renameFolder(loadMailConfig(), args)),
  );

  register(
    'delete_folder',
    {
      description: 'Returns a preview with message count by default. Deletes a non-INBOX folder only when confirm_delete is explicitly true.',
      inputSchema: {
        folder: z.string().min(1),
        confirm_delete: z.boolean().optional().default(false).describe('Must be explicitly true to delete the folder.'),
      },
      annotations: { destructiveHint: true },
    },
    async (args) => runTool(() => deleteFolder(loadMailConfig(), args)),
  );

  return server;
}
