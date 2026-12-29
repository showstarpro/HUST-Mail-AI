export type ToolCategory = 'Read' | 'Compose' | 'Manage' | 'Folders';

export type SafetyGate = 'Read only' | 'Draft preferred' | 'confirm_send=true' | 'confirm_delete=true' | 'Mutates state';

export interface ToolSpec {
  name: string;
  category: ToolCategory;
  safety: SafetyGate;
  usesUidValidity: boolean;
  summary: string;
  parameters: string[];
}

export const TOOL_CATALOG: ToolSpec[] = [
  {
    name: 'get_profile',
    category: 'Read',
    safety: 'Read only',
    usesUidValidity: false,
    summary: 'Returns authenticated mailbox address and live TLS connection status (never passwords or tokens).',
    parameters: [],
  },
  {
    name: 'list_folders',
    category: 'Folders',
    safety: 'Read only',
    usesUidValidity: true,
    summary: 'Lists IMAP folders with special-use roles, message counts, unseen counts, and current UIDVALIDITY.',
    parameters: [],
  },
  {
    name: 'search_emails',
    category: 'Read',
    safety: 'Read only',
    usesUidValidity: true,
    summary: 'Searches a folder using IMAP criteria and returns UIDs, UIDVALIDITY, envelopes, flags, and attachment indicator.',
    parameters: ['folder', 'query?', 'from?', 'to?', 'subject?', 'seen?', 'flagged?', 'since?', 'before?', 'limit?'],
  },
  {
    name: 'read_email',
    category: 'Read',
    safety: 'Read only',
    usesUidValidity: true,
    summary: 'Reads a single email by folder and IMAP UID, verifying UIDVALIDITY when provided and returning parsed content metadata.',
    parameters: ['folder', 'uid', 'uid_validity?', 'include_html?'],
  },
  {
    name: 'list_attachments',
    category: 'Read',
    safety: 'Read only',
    usesUidValidity: true,
    summary: 'Lists attachments for a message by UID with sanitized filenames, content types, sizes, and 0-based indices.',
    parameters: ['folder', 'uid', 'uid_validity?'],
  },
  {
    name: 'download_attachment',
    category: 'Read',
    safety: 'Read only',
    usesUidValidity: true,
    summary: 'Downloads a single attachment in memory as base64 (10 MiB limit; never written to disk).',
    parameters: ['folder', 'uid', 'attachment_index', 'uid_validity?'],
  },
  {
    name: 'create_draft',
    category: 'Compose',
    safety: 'Draft preferred',
    usesUidValidity: true,
    summary: 'Appends an RFC 5322 draft message, including optional attachments, to the Drafts folder without transmitting anything over SMTP.',
    parameters: ['to', 'cc?', 'bcc?', 'subject', 'text', 'html?', 'attachments?', 'folder?', 'in_reply_to?', 'references?'],
  },
  {
    name: 'send_email',
    category: 'Compose',
    safety: 'confirm_send=true',
    usesUidValidity: false,
    summary: 'Returns a full message preview including attachment metadata by default. Sends via SMTP TLS only when confirm_send is explicitly true.',
    parameters: ['to', 'cc?', 'bcc?', 'subject', 'text', 'html?', 'attachments?', 'confirm_send?'],
  },
  {
    name: 'reply_email',
    category: 'Compose',
    safety: 'confirm_send=true',
    usesUidValidity: true,
    summary: 'Prepares a threaded reply preview from the source UID, optionally with attachments. Sends via SMTP TLS only when confirm_send is explicitly true.',
    parameters: ['folder', 'uid', 'uid_validity?', 'text', 'html?', 'attachments?', 'reply_all?', 'confirm_send?'],
  },
  {
    name: 'mark_email',
    category: 'Manage',
    safety: 'Mutates state',
    usesUidValidity: true,
    summary: 'Adds or removes standard IMAP flags (seen, flagged, answered, draft) on a message verified by UIDVALIDITY.',
    parameters: ['folder', 'uid', 'uid_validity?', 'add_flags?', 'remove_flags?'],
  },
  {
    name: 'move_email',
    category: 'Manage',
    safety: 'Mutates state',
    usesUidValidity: true,
    summary: 'Moves a message by UID to another IMAP folder after checking UIDVALIDITY.',
    parameters: ['folder', 'uid', 'destination_folder', 'uid_validity?'],
  },
  {
    name: 'copy_email',
    category: 'Manage',
    safety: 'Mutates state',
    usesUidValidity: true,
    summary: 'Copies a message by UID to another IMAP folder after checking UIDVALIDITY.',
    parameters: ['folder', 'uid', 'destination_folder', 'uid_validity?'],
  },
  {
    name: 'soft_delete_email',
    category: 'Manage',
    safety: 'Mutates state',
    usesUidValidity: true,
    summary: 'Moves a message to the mailbox Trash folder instead of expunging it permanently.',
    parameters: ['folder', 'uid', 'uid_validity?', 'trash_folder?'],
  },
  {
    name: 'permanently_delete_email',
    category: 'Manage',
    safety: 'confirm_delete=true',
    usesUidValidity: true,
    summary: 'Returns a deletion preview by default. Permanently expunges the UID only when confirm_delete is explicitly true.',
    parameters: ['folder', 'uid', 'uid_validity?', 'confirm_delete?'],
  },
  {
    name: 'create_folder',
    category: 'Folders',
    safety: 'Mutates state',
    usesUidValidity: false,
    summary: 'Creates a new IMAP folder path after validating against control characters.',
    parameters: ['name'],
  },
  {
    name: 'rename_folder',
    category: 'Folders',
    safety: 'Mutates state',
    usesUidValidity: false,
    summary: 'Renames an existing non-INBOX IMAP folder to a new validated path.',
    parameters: ['folder', 'new_name'],
  },
  {
    name: 'delete_folder',
    category: 'Folders',
    safety: 'confirm_delete=true',
    usesUidValidity: true,
    summary: 'Returns a preview with message count by default. Deletes a non-INBOX folder only when confirm_delete is explicitly true.',
    parameters: ['folder', 'confirm_delete?'],
  },
];

export const ENV_KEYS_SPEC = [
  { key: 'HUST_AUTH0_ISSUER', defaultValue: 'Required', note: 'Auth0 HTTPS issuer ending in /' },
  { key: 'HUST_MCP_RESOURCE', defaultValue: 'Required', note: 'Public HTTPS MCP URL, ending in /mcp' },
  { key: 'HUST_AUTH0_CLIENT_ID', defaultValue: 'Required', note: 'ID of the pre-registered OAuth application' },
  { key: 'HUST_EMAIL', defaultValue: 'Required', note: 'Mailbox account identifier (server-only)' },
  { key: 'HUST_APP_PASSWORD', defaultValue: 'Required', note: 'IMAP/SMTP app password (never logged or returned)' },
  { key: 'HUST_IMAP_HOST', defaultValue: 'mail.hust.edu.cn', note: 'Verified HUST IMAP server hostname' },
  { key: 'HUST_IMAP_PORT', defaultValue: '993', note: 'IMAP over implicit TLS' },
  { key: 'HUST_SMTP_HOST', defaultValue: 'mail.hust.edu.cn', note: 'Verified HUST SMTP server hostname' },
  { key: 'HUST_SMTP_PORT', defaultValue: '465', note: 'SMTP over implicit TLS' },
  { key: 'HUST_AUTH0_SUB', defaultValue: 'Required', note: 'Auth0 user ID of the mailbox owner' },
] as const;
