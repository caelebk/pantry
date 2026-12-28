import { assertEquals, assertExists, assertNotEquals, assertStringIncludes } from '@std/assert';
import { Database } from '@db/sqlite';
import app from '../src/app.ts';
import { closeDB, setDB } from '../src/db/client.ts';
import {
  EmailMessage,
  sendEmail,
  sendPasswordResetEmail,
  setEmailSenderForTest,
} from '../src/services/email.service.ts';

function createMigratedTestDB(): { db: Database; cleanup: () => void } {
  const dir = Deno.makeTempDirSync({ prefix: 'pantry_pw_reset_test_' });
  const db = new Database(`${dir}/test.db`);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  setDB(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      applied_at TEXT DEFAULT (datetime('now'))
    );
  `);

  const files = [...Deno.readDirSync('migrations')]
    .filter((e) => e.isFile && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();

  for (const file of files) {
    db.exec(Deno.readTextFileSync(`migrations/${file}`));
    db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  }

  return {
    db,
    cleanup: () => {
      closeDB();
      try {
        Deno.removeSync(dir, { recursive: true });
      } catch {
        // ignore temp cleanup errors
      }
    },
  };
}

function extractTokenFromText(text: string): string {
  const match = text.match(/\/auth\/reset-password\?token=([A-Za-z0-9_-]+)/);
  if (!match) {
    throw new Error(`Reset token URL not found in email body: ${text}`);
  }
  return match[1];
}

Deno.test('Email Service - Console transport default and test sender hook', async () => {
  const prevSmtpHost = Deno.env.get('SMTP_HOST');
  Deno.env.delete('SMTP_HOST');

  try {
    setEmailSenderForTest(null);
    const consoleRes = await sendEmail({
      to: 'chef@pantry.app',
      subject: 'Test Subject',
      text: 'Hello kitchen',
    });
    assertEquals(consoleRes, { delivered: true, transport: 'console' });

    const captured: EmailMessage[] = [];
    setEmailSenderForTest((msg) => {
      captured.push(msg);
      return { delivered: true, transport: 'test', messageId: 'msg-1' };
    });

    const hookRes = await sendPasswordResetEmail(
      'chef@pantry.app',
      'http://localhost:4200/auth/reset-password?token=abc123',
    );
    assertEquals(hookRes.delivered, true);
    assertEquals(captured.length, 1);
    assertEquals(captured[0].to, 'chef@pantry.app');
    assertStringIncludes(
      captured[0].text,
      'http://localhost:4200/auth/reset-password?token=abc123',
    );
    assertExists(captured[0].html);
    assertStringIncludes(
      captured[0].html!,
      'http://localhost:4200/auth/reset-password?token=abc123',
    );
  } finally {
    setEmailSenderForTest(null);
    if (prevSmtpHost !== undefined) {
      Deno.env.set('SMTP_HOST', prevSmtpHost);
    }
  }
});

Deno.test('Password Reset Lifecycle - Anti-enumeration, validation, reset, session revocation, expiry, and replay', async () => {
  const { db, cleanup } = createMigratedTestDB();
  const capturedEmails: EmailMessage[] = [];
  const prevBaseUrl = Deno.env.get('APP_BASE_URL');
  Deno.env.set('APP_BASE_URL', 'https://pantry.example.com');

  setEmailSenderForTest((msg) => {
    capturedEmails.push(msg);
    return { delivered: true, transport: 'test' };
  });

  try {
    const email = `reset_chef_${Date.now()}@pantry.app`;
    const oldPassword = 'OldStrongPassword123!';
    const newPassword = 'NewStrongPassword456!';

    // 1. Signup & verify initial active session exists
    const signupRes = await app.request('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        username: `reset_chef_${Date.now()}`,
        password: oldPassword,
        fullName: 'Reset Test Chef',
      }),
    });
    assertEquals(signupRes.status, 201);
    const signupData = await signupRes.json();
    const userId = signupData.data.user.id as string;
    const signupCookie = signupRes.headers.get('Set-Cookie') ?? '';
    assertStringIncludes(signupCookie, 'pantry_refresh=');
    // Clear signup verification email before testing password reset emails
    capturedEmails.length = 0;

    // 2. Anti-enumeration: unknown email returns identical 200 without sending email
    const unknownRes = await app.request('/api/v1/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'does-not-exist@pantry.app' }),
    });
    assertEquals(unknownRes.status, 200);
    const unknownBody = await unknownRes.json();
    assertEquals(unknownBody.status, 'success');
    assertEquals(capturedEmails.length, 0);

    // Invalid email validation check (400)
    const invalidEmailRes = await app.request('/api/v1/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    assertEquals(invalidEmailRes.status, 400);

    // 3. Request password reset for real user (with mixed case + whitespace)
    const forgotRes1 = await app.request('/api/v1/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `  ${email.toUpperCase()}  ` }),
    });
    assertEquals(forgotRes1.status, 200);
    const forgotBody1 = await forgotRes1.json();
    assertEquals(forgotBody1.status, 'success');
    assertEquals(forgotBody1.message, unknownBody.message);
    assertEquals(capturedEmails.length, 1);
    assertEquals(capturedEmails[0].to, email);
    assertStringIncludes(
      capturedEmails[0].text,
      'https://pantry.example.com/auth/reset-password?token=',
    );

    const firstToken = extractTokenFromText(capturedEmails[0].text);

    // Verify stored token is hashed, not plaintext
    const storedRows1 = db.prepare(
      'SELECT token_hash, used_at FROM password_reset_tokens WHERE user_id = ?;',
    ).all(userId) as { token_hash: string; used_at: string | null }[];
    assertEquals(storedRows1.length, 1);
    assertNotEquals(storedRows1[0].token_hash, firstToken);
    assertEquals(storedRows1[0].used_at, null);

    // 4. Issuing a second reset invalidates the first unused token
    const forgotRes2 = await app.request('/api/v1/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assertEquals(forgotRes2.status, 200);
    assertEquals(capturedEmails.length, 2);
    const secondToken = extractTokenFromText(capturedEmails[1].text);
    assertNotEquals(secondToken, firstToken);

    // First token is now invalidated and rejected
    const staleTokenRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: firstToken, newPassword }),
    });
    assertEquals(staleTokenRes.status, 400);
    const staleBody = await staleTokenRes.json();
    assertEquals(staleBody.message, 'Invalid or expired password reset link.');

    // 5. Weak password validation returns 400 and does NOT consume the valid token
    const weakPwRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: secondToken, newPassword: 'weak' }),
    });
    assertEquals(weakPwRes.status, 400);

    const missingTokenRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: '', newPassword }),
    });
    assertEquals(missingTokenRes.status, 400);

    // 6. Successful reset with valid second token
    const resetRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: secondToken, newPassword }),
    });
    assertEquals(resetRes.status, 200);
    const resetBody = await resetRes.json();
    assertEquals(resetBody.status, 'success');

    // 7. Single-use replay rejection
    const replayRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: secondToken, newPassword: 'AnotherPassword789!' }),
    });
    assertEquals(replayRes.status, 400);
    const replayBody = await replayRes.json();
    assertEquals(replayBody.message, 'Invalid or expired password reset link.');

    // 8. Old password rejected, new password accepted
    const oldLoginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: oldPassword }),
    });
    assertEquals(oldLoginRes.status, 401);

    // 9. Prior active sessions were revoked on reset
    const activeSessionsBeforeNewLogin = db.prepare(
      'SELECT COUNT(*) as count FROM sessions WHERE user_id = ? AND revoked_at IS NULL;',
    ).get(userId) as { count: number };
    assertEquals(activeSessionsBeforeNewLogin.count, 0);

    const oldRefreshRes = await app.request('/api/v1/auth/refresh', {
      method: 'POST',
      headers: { Cookie: signupCookie },
    });
    assertEquals(oldRefreshRes.status, 401);

    const newLoginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: newPassword }),
    });
    assertEquals(newLoginRes.status, 200);
    const newLoginBody = await newLoginRes.json();
    assertExists(newLoginBody.data.accessToken);

    // 10. Expired token rejection
    const forgotRes3 = await app.request('/api/v1/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    assertEquals(forgotRes3.status, 200);
    assertEquals(capturedEmails.length, 3);
    const expiredToken = extractTokenFromText(capturedEmails[2].text);

    db.prepare(
      `UPDATE password_reset_tokens SET expires_at = datetime('now', '-1 hour') WHERE user_id = ? AND used_at IS NULL;`,
    ).run(userId);

    const expiredRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: expiredToken, newPassword: 'ThirdPassword999!' }),
    });
    assertEquals(expiredRes.status, 400);
    const expiredBody = await expiredRes.json();
    assertEquals(expiredBody.message, 'Invalid or expired password reset link.');

    // Unknown token rejection
    const unknownTokenRes = await app.request('/api/v1/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'nonexistent-token-value', newPassword: 'ThirdPassword999!' }),
    });
    assertEquals(unknownTokenRes.status, 400);
  } finally {
    setEmailSenderForTest(null);
    if (prevBaseUrl === undefined) {
      Deno.env.delete('APP_BASE_URL');
    } else {
      Deno.env.set('APP_BASE_URL', prevBaseUrl);
    }
    cleanup();
  }
});
