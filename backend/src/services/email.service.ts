/**
 * Dependency-free shared email delivery service.
 *
 * Uses optional SMTP environment variables (`SMTP_HOST`, `SMTP_PORT`,
 * `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) and `APP_BASE_URL` (defaults to
 * `http://localhost:4200`). When `SMTP_HOST` is unset, falls back to a
 * structured console preview (suppressed in `NODE_ENV=test`).
 */

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSendResult {
  delivered: boolean;
  transport: 'smtp' | 'console' | 'test';
  messageId?: string;
}

export type EmailSenderFn = (
  message: EmailMessage,
) => Promise<EmailSendResult | void> | EmailSendResult | void;

interface EmailRuntimeConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  appBaseUrl: string;
}

let testSender: EmailSenderFn | null = null;

/**
 * Registers a test hook to intercept outbound emails without network calls.
 * Pass `null` to restore default transport behavior.
 */
export function setEmailSenderForTest(fn: EmailSenderFn | null): void {
  testSender = fn;
}

/**
 * Returns the configured frontend base URL without a trailing slash.
 */
export function getAppBaseUrl(): string {
  return (Deno.env.get('APP_BASE_URL')?.trim() || 'http://localhost:4200').replace(/\/+$/, '');
}

function getEmailConfig(): EmailRuntimeConfig {
  const portValue = Number(Deno.env.get('SMTP_PORT'));
  return {
    host: Deno.env.get('SMTP_HOST')?.trim() || '',
    port: Number.isFinite(portValue) && portValue > 0 ? portValue : 587,
    user: Deno.env.get('SMTP_USER')?.trim() || '',
    pass: Deno.env.get('SMTP_PASS') || '',
    from: Deno.env.get('SMTP_FROM')?.trim() || 'Pantry <noreply@pantry.local>',
    appBaseUrl: getAppBaseUrl(),
  };
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function extractAddress(addressOrMailbox: string): string {
  const sanitized = sanitizeHeaderValue(addressOrMailbox);
  const bracketMatch = sanitized.match(/<([^<>]+)>/);
  return (bracketMatch ? bracketMatch[1] : sanitized).trim();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

async function writeAll(conn: Deno.Conn, data: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < data.length) {
    const written = await conn.write(data.subarray(offset));
    if (written <= 0) {
      throw new Error('SMTP connection closed unexpectedly during write.');
    }
    offset += written;
  }
}

class SmtpLineReader {
  private buffer = '';
  private decoder = new TextDecoder();

  constructor(private conn: Deno.Conn) {}

  async readResponse(): Promise<{ code: number; lines: string[] }> {
    const lines: string[] = [];
    while (true) {
      const line = await this.nextLine();
      lines.push(line);
      const match = line.match(/^(\d{3})([ -])/);
      if (match && match[2] === ' ') {
        return { code: Number(match[1]), lines };
      }
    }
  }

  private async nextLine(): Promise<string> {
    while (true) {
      const newlineIndex = this.buffer.indexOf('\n');
      if (newlineIndex !== -1) {
        const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, '');
        this.buffer = this.buffer.slice(newlineIndex + 1);
        return line;
      }

      const chunk = new Uint8Array(4096);
      const bytesRead = await this.conn.read(chunk);
      if (bytesRead === null) {
        throw new Error('SMTP server closed the connection unexpectedly.');
      }
      this.buffer += this.decoder.decode(chunk.subarray(0, bytesRead), { stream: true });
    }
  }
}

async function sendSmtpCommand(
  conn: Deno.Conn,
  reader: SmtpLineReader,
  command: string,
  expectedCodes: number[],
): Promise<{ code: number; lines: string[] }> {
  await writeAll(conn, new TextEncoder().encode(`${command}\r\n`));
  const response = await reader.readResponse();
  if (!expectedCodes.includes(response.code)) {
    throw new Error(`SMTP error (${response.code}): ${response.lines.join(' ')}`);
  }
  return response;
}

function buildMimeMessage(
  fromHeader: string,
  toHeader: string,
  subjectHeader: string,
  messageId: string,
  message: EmailMessage,
): string {
  const headers = [
    `From: ${fromHeader}`,
    `To: ${toHeader}`,
    `Subject: ${subjectHeader}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
  ];

  const normalizedText = message.text.replace(/\r?\n/g, '\r\n');
  let body: string;

  if (message.html) {
    const boundary = `pantry_${crypto.randomUUID().replaceAll('-', '')}`;
    const normalizedHtml = message.html.replace(/\r?\n/g, '\r\n');
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body = [
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      normalizedText,
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      normalizedHtml,
      `--${boundary}--`,
    ].join('\r\n');
  } else {
    headers.push('Content-Type: text/plain; charset=utf-8');
    headers.push('Content-Transfer-Encoding: 8bit');
    body = normalizedText;
  }

  // RFC 5321 dot-stuffing
  const fullMessage = `${headers.join('\r\n')}\r\n\r\n${body}`;
  return fullMessage.replace(/(^|\r\n)\./g, '$1..');
}

async function deliverViaSmtp(
  cfg: EmailRuntimeConfig,
  message: EmailMessage,
): Promise<EmailSendResult> {
  const fromHeader = sanitizeHeaderValue(cfg.from);
  const toHeader = sanitizeHeaderValue(message.to);
  const subjectHeader = sanitizeHeaderValue(message.subject);
  const envelopeFrom = extractAddress(fromHeader);
  const envelopeTo = extractAddress(toHeader);
  const ehloHost = extractAddress(cfg.appBaseUrl).replace(/^https?:\/\//, '').split(/[/:]/)[0] ||
    'localhost';
  const messageId = `<${crypto.randomUUID()}@${ehloHost}>`;

  let conn: Deno.Conn = cfg.port === 465
    ? await Deno.connectTls({ hostname: cfg.host, port: cfg.port })
    : await Deno.connect({ hostname: cfg.host, port: cfg.port });

  try {
    let reader = new SmtpLineReader(conn);
    const greeting = await reader.readResponse();
    if (greeting.code !== 220) {
      throw new Error(`SMTP greeting rejected (${greeting.code}): ${greeting.lines.join(' ')}`);
    }

    let ehlo = await sendSmtpCommand(conn, reader, `EHLO ${ehloHost}`, [250]);
    const supportsStartTls = ehlo.lines.some((line) => /\bSTARTTLS\b/i.test(line));

    if (cfg.port !== 465 && supportsStartTls) {
      await sendSmtpCommand(conn, reader, 'STARTTLS', [220]);
      conn = await Deno.startTls(conn as Deno.TcpConn, { hostname: cfg.host });
      reader = new SmtpLineReader(conn);
      ehlo = await sendSmtpCommand(conn, reader, `EHLO ${ehloHost}`, [250]);
    }

    if (cfg.user && cfg.pass) {
      const authPayload = encodeBase64Utf8(`\0${cfg.user}\0${cfg.pass}`);
      await sendSmtpCommand(conn, reader, `AUTH PLAIN ${authPayload}`, [235]);
    }

    await sendSmtpCommand(conn, reader, `MAIL FROM:<${envelopeFrom}>`, [250]);
    await sendSmtpCommand(conn, reader, `RCPT TO:<${envelopeTo}>`, [250, 251]);
    await sendSmtpCommand(conn, reader, 'DATA', [354]);

    const payload = buildMimeMessage(fromHeader, toHeader, subjectHeader, messageId, message);
    await writeAll(conn, new TextEncoder().encode(`${payload}\r\n.\r\n`));
    const dataResp = await reader.readResponse();
    if (dataResp.code !== 250) {
      throw new Error(`SMTP DATA rejected (${dataResp.code}): ${dataResp.lines.join(' ')}`);
    }

    await sendSmtpCommand(conn, reader, 'QUIT', [221]).catch(() => undefined);

    return {
      delivered: true,
      transport: 'smtp',
      messageId,
    };
  } finally {
    try {
      conn.close();
    } catch {
      // ignore close errors
    }
  }
}

/**
 * Sends an email via test hook (if registered), SMTP (when `SMTP_HOST` is set),
 * or structured console preview fallback in local development.
 */
export async function sendEmail(message: EmailMessage): Promise<EmailSendResult> {
  if (testSender) {
    const result = await testSender(message);
    return result ?? { delivered: true, transport: 'test' };
  }

  const cfg = getEmailConfig();
  if (!cfg.host) {
    if (Deno.env.get('NODE_ENV') !== 'test') {
      console.info(
        `[EmailService] Console preview\n` +
          `  From: ${cfg.from}\n` +
          `  To: ${message.to}\n` +
          `  Subject: ${message.subject}\n` +
          `  Body:\n${message.text}`,
      );
    }
    return {
      delivered: true,
      transport: 'console',
    };
  }

  return await deliverViaSmtp(cfg, message);
}

/**
 * Sends a password reset email containing a single-use reset link valid for 1 hour.
 */
export async function sendPasswordResetEmail(
  to: string,
  resetUrl: string,
): Promise<EmailSendResult> {
  const safeUrl = escapeHtml(resetUrl);
  const subject = 'Reset your Pantry password';
  const text = [
    'We received a request to reset the password for your Pantry account.',
    '',
    'Open the link below to choose a new password (this link expires in 1 hour):',
    resetUrl,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const html = [
    '<div style="font-family: system-ui, -apple-system, sans-serif; color: #0f172a; line-height: 1.5; max-width: 520px;">',
    '<h2 style="margin: 0 0 12px; font-size: 20px;">Reset your Pantry password</h2>',
    '<p style="margin: 0 0 16px;">We received a request to reset the password for your Pantry account.</p>',
    `<p style="margin: 0 0 20px;"><a href="${safeUrl}" style="display: inline-block; padding: 10px 18px; background: #c2410c; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600;">Reset password</a></p>`,
    '<p style="margin: 0 0 8px; font-size: 13px; color: #475569;">This link expires in 1 hour. If the button does not work, copy and paste this URL into your browser:</p>',
    `<p style="margin: 0 0 16px; font-size: 13px; word-break: break-all;"><a href="${safeUrl}">${safeUrl}</a></p>`,
    '<p style="margin: 0; font-size: 13px; color: #64748b;">If you did not request a password reset, you can safely ignore this email.</p>',
    '</div>',
  ].join('');

  return await sendEmail({ to, subject, text, html });
}

export const emailService = {
  sendEmail,
  sendPasswordResetEmail,
  setEmailSenderForTest,
  getAppBaseUrl,
};
