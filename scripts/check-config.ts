import 'dotenv/config';
import { authSettings } from '../src/server/auth.ts';
import { loadMailConfig } from '../src/server/config.ts';

const keys = ['HUST_EMAIL', 'HUST_APP_PASSWORD', 'HUST_AUTH0_ISSUER',
  'HUST_MCP_RESOURCE', 'HUST_AUTH0_CLIENT_ID', 'HUST_AUTH0_SUB'];
const missing = keys.filter(k => !process.env[k]?.trim());
function fail(reason: string) {
  console.error('FAIL  ' + reason);
  process.exitCode = 1;
}
if (missing.length) {
  fail('Missing: ' + missing.join(', '));
} else {
  if (!authSettings()) fail('Use an HTTPS issuer ending in / and resource ending in /mcp. Check client ID and user ID.');
  if (!process.env.HUST_AUTH0_SUB?.includes('|')) fail('Use the full Auth0 user ID including its provider prefix.');
  try {
    const c = loadMailConfig();
    if (!/^[^@\s]+@hust\.edu\.cn$/i.test(c.email)) fail('Use a full @hust.edu.cn address.');
    if (c.imapHost !== 'mail.hust.edu.cn' || c.smtpHost !== 'mail.hust.edu.cn' ||
        c.imapPort !== 993 || c.smtpPort !== 465) fail('Expected mail.hust.edu.cn on ports 993/465.');
  } catch { fail('Check IMAP and SMTP settings.'); }
  if (!process.exitCode) console.log('PASS  Local configuration format only. No network calls.');
}
