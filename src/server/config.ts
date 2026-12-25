export const DEFAULT_IMAP_HOST = 'mail.hust.edu.cn';
export const DEFAULT_IMAP_PORT = 993;
export const DEFAULT_SMTP_HOST = 'mail.hust.edu.cn';
export const DEFAULT_SMTP_PORT = 465;

export const REQUIRED_SECRET_KEYS = [
  'HUST_EMAIL',
  'HUST_APP_PASSWORD',
  'HUST_IMAP_HOST',
  'HUST_IMAP_PORT',
  'HUST_SMTP_HOST',
  'HUST_SMTP_PORT',
  'HUST_AUTH0_SUB',
  'HUST_AUTH0_CLIENT_ID',
  'HUST_AUTH0_ISSUER',
  'HUST_MCP_RESOURCE',
] as const;

export type SecretKeyName = (typeof REQUIRED_SECRET_KEYS)[number];

export interface MailConfig {
  email: string;
  appPassword: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
}

export interface PartialServerConfig {
  port: number;
  host: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
}

function parsePort(raw: string | undefined, fallback: number, name: string): number {
  if (!raw || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535 || String(parsed) !== raw.trim()) {
    throw new Error(`Invalid port configuration for ${name}.`);
  }
  return parsed;
}

function sanitizeHost(raw: string | undefined, fallback: string, name: string): string {
  const value = (raw ?? '').trim() || fallback;
  if (/[\s\r\n\0\/\\]/.test(value) || value.length > 253) {
    throw new Error(`Invalid host configuration for ${name}.`);
  }
  return value;
}

export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): PartialServerConfig {
  return {
    port: parsePort(env.PORT, 8080, 'PORT'),
    host: '0.0.0.0',
    imapHost: sanitizeHost(env.HUST_IMAP_HOST, DEFAULT_IMAP_HOST, 'HUST_IMAP_HOST'),
    imapPort: parsePort(env.HUST_IMAP_PORT, DEFAULT_IMAP_PORT, 'HUST_IMAP_PORT'),
    smtpHost: sanitizeHost(env.HUST_SMTP_HOST, DEFAULT_SMTP_HOST, 'HUST_SMTP_HOST'),
    smtpPort: parsePort(env.HUST_SMTP_PORT, DEFAULT_SMTP_PORT, 'HUST_SMTP_PORT'),
  };
}

export function loadMailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  const email = (env.HUST_EMAIL ?? '').trim();
  const appPassword = env.HUST_APP_PASSWORD ?? '';
  const imapHost = sanitizeHost(env.HUST_IMAP_HOST, DEFAULT_IMAP_HOST, 'HUST_IMAP_HOST');
  const imapPort = parsePort(env.HUST_IMAP_PORT, DEFAULT_IMAP_PORT, 'HUST_IMAP_PORT');
  const smtpHost = sanitizeHost(env.HUST_SMTP_HOST, DEFAULT_SMTP_HOST, 'HUST_SMTP_HOST');
  const smtpPort = parsePort(env.HUST_SMTP_PORT, DEFAULT_SMTP_PORT, 'HUST_SMTP_PORT');

  const missing: SecretKeyName[] = [];
  if (!email) missing.push('HUST_EMAIL');
  if (!appPassword) missing.push('HUST_APP_PASSWORD');

  if (missing.length > 0) {
    throw new Error(`Missing required server environment configuration: ${missing.join(', ')}.`);
  }

  return {
    email,
    appPassword,
    imapHost,
    imapPort,
    smtpHost,
    smtpPort,
  };
}

export function collectSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  return [env.HUST_APP_PASSWORD, env.HUST_AUTH0_SUB, env.HUST_EMAIL]
    .filter((value): value is string => typeof value === 'string' && value.length >= 4);
}

export function redactSensitiveText(input: string, secrets: readonly string[]): string {
  let output = input;
  for (const secret of secrets) {
    if (!secret) continue;
    output = output.split(secret).join('[REDACTED]');
  }
  // Redact Bearer tokens in any echoed header-like fragments
  output = output.replace(/Bearer\s+[^\s"',;]+/gi, 'Bearer [REDACTED]');
  return output;
}
