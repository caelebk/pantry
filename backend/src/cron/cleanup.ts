import { getDB } from '../db/client.ts';
import { digestService } from '../services/digest.service.ts';
import { mediaService } from '../services/media.service.ts';

export function startCronJobs() {
  // Deno.cron requires --unstable-cron flag; gracefully skip if unavailable
  if (typeof Deno.cron !== 'function') {
    console.warn(
      '⚠️  Deno.cron not available (needs --unstable-cron flag). Skipping scheduled cleanup jobs.',
    );
    return;
  }

  // Run cleanup every 24 hours
  Deno.cron('Session and Rate Limit Cleanup', '0 0 * * *', () => {
    console.log('Running scheduled cleanup job...');
    const db = getDB();

    const nowIso = new Date().toISOString();
    const thirtyDaysAgoSql = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19);
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    try {
      db.exec('BEGIN');

      // 1. Delete expired sessions (compare ISO strings with ISO strings)
      const sessionStmt = db.prepare(`
        DELETE FROM sessions
        WHERE expires_at <= ? OR revoked_at <= ?;
      `);
      const sessionResult = sessionStmt.run(nowIso, thirtyDaysAgoSql);
      sessionStmt.finalize();

      const deletedSessions = typeof sessionResult === 'number' ? sessionResult : 0;
      console.log(`Deleted ${deletedSessions} expired/revoked sessions.`);

      // 2. Delete expired rate limit tracking rows
      const rateLimitStmt = db.prepare(`
        DELETE FROM auth_rate_limits
        WHERE expires_at <= ?;
      `);
      const rateLimitResult = rateLimitStmt.run(nowIso);
      rateLimitStmt.finalize();

      const deletedRateLimits = typeof rateLimitResult === 'number' ? rateLimitResult : 0;
      console.log(`Deleted ${deletedRateLimits} old rate limit records.`);

      // 3. Delete expired or used email verification tokens older than 7 days
      const emailTokStmt = db.prepare(`
        DELETE FROM email_verification_tokens
        WHERE expires_at < datetime('now', '-7 days') OR used_at < datetime('now', '-7 days');
      `);
      emailTokStmt.run();
      emailTokStmt.finalize();

      // 4. Delete expired or used password reset tokens older than 7 days
      const resetTokStmt = db.prepare(`
        DELETE FROM password_reset_tokens
        WHERE expires_at < ? OR used_at < ?;
      `);
      resetTokStmt.run(sevenDaysAgoIso, sevenDaysAgoIso);
      resetTokStmt.finalize();

      // 5. Delete expired or revoked API tokens older than 30 days
      const apiTokStmt = db.prepare(`
        DELETE FROM api_tokens
        WHERE (expires_at IS NOT NULL AND expires_at < ?) OR revoked_at < ?;
      `);
      apiTokStmt.run(nowIso, thirtyDaysAgoSql);
      apiTokStmt.finalize();

      // 6. Delete expired AI pending tool calls
      const aiToolStmt = db.prepare(`
        DELETE FROM ai_pending_tool_calls
        WHERE expires_at < ?;
      `);
      aiToolStmt.run(nowIso);
      aiToolStmt.finalize();

      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      console.error('Error during scheduled cleanup:', error);
    }

    // 7. Best-effort cleanup of orphaned media assets older than 24h
    mediaService.cleanupOrphanedMedia(24).then((count) => {
      if (count > 0) {
        console.log(`Deleted ${count} orphaned media asset(s).`);
      }
    }).catch((err) => {
      console.error('Error during orphaned media cleanup:', err);
    });
  });

  // Run expiry and dinner digest checks every hour
  Deno.cron('Pantry expiry and dinner digest', '0 * * * *', async () => {
    try {
      const summary = await digestService.runDueDigests();
      if (summary.checkedCount > 0) {
        console.log(
          `Digest cron run complete: checked=${summary.checkedCount}, sent=${summary.sentCount}, skipped=${summary.skippedCount}`,
        );
      }
    } catch (error) {
      console.error('Error during scheduled digest notification job:', error);
    }
  });
}
