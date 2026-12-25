import 'dotenv/config';
import { loadMailConfig } from '../src/server/config.ts';
import { verifyImapAuth, verifySmtpConnectivity } from '../src/server/mailClient.ts';
import { sanitizeErrorMessage } from '../src/server/mailLogic.ts';

// Manual opt-in. Limit credentials to the university's TLS endpoints and never print provider errors.
let phase = 'mail settings';
try {
  const c = loadMailConfig();
  if (c.imapHost !== 'mail.hust.edu.cn' || c.smtpHost !== 'mail.hust.edu.cn' ||
      c.imapPort !== 993 || c.smtpPort !== 465 || !/^[^@\s]+@hust\.edu\.cn$/i.test(c.email)) {
    throw new Error('Unexpected address or endpoint');
  }
  phase = 'IMAP';
  await verifyImapAuth(c);
  console.log('PASS  IMAP TLS login');
  phase = 'SMTP';
  await verifySmtpConnectivity(c);
  console.log('PASS  SMTP TLS login (no messages sent)');
} catch (error) {
  console.error('FAIL  ' + phase + ' - ' + sanitizeErrorMessage(error, []).code);
  process.exitCode = 1;
}
