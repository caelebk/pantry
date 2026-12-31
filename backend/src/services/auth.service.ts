import { getDB } from '../db/client.ts';
import { AppError } from '../middleware/errorHandler.ts';
import {
  generateAccessToken,
  generateRefreshToken,
  hashPassword,
  hashToken,
  JWTPayload,
  verifyPassword,
} from '../utils/crypto.ts';
import {
  AuthResponseDTO,
  ChangePasswordRequest,
  ColorPalette,
  LoginRequest,
  SignupRequest,
  UpdateProfileRequest,
  UserDTO,
} from '../models/data-models/auth.model.ts';
import { KitchenDTO } from '../models/data-models/kitchen.model.ts';
import {
  createSession,
  revokeAllSessionsForUser,
  revokeSessionByToken,
} from './session.service.ts';
import { createKitchen, getUserKitchens } from './kitchen.service.ts';
import { emailService, getAppBaseUrl } from './email.service.ts';
import { config } from '../config/env.ts';

// Pre-computed valid Argon2id hash for constant-time missing user timing protection
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$ecwRrGbXtNS/1SuhdXj9XQ$LOvO6rOBvt2+af7mDlXnFLYZ07o7wXPfPNIBmx2jZwE';

export async function signupUser(
  request: SignupRequest,
  userAgent?: string,
  ipAddress?: string,
): Promise<{ authResponse: AuthResponseDTO; refreshToken: string }> {
  const db = getDB();
  const normalizedEmail = request.email.trim().toLowerCase();
  const rawUsername = request.username?.trim() || request.email.split('@')[0];
  const normalizedUsername = rawUsername.toLowerCase();

  let userId: string;
  let email: string;
  let username: string;
  let globalRole: string;
  let createdAt: string;
  let updatedAt: string;
  let kitchen: KitchenDTO;

  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Check duplicate email or username
    const dupEmailQuery = `SELECT id FROM users WHERE email_normalized = ?;`;
    const dupEmailStmt = db.prepare(dupEmailQuery);
    const dupEmailRows = dupEmailStmt.values(normalizedEmail);
    dupEmailStmt.finalize();

    if (dupEmailRows.length > 0) {
      throw new AppError(409, 'An account with this email address already exists.');
    }

    const dupUserQuery = `SELECT id FROM users WHERE username_normalized = ?;`;
    const dupUserStmt = db.prepare(dupUserQuery);
    const dupUserRows = dupUserStmt.values(normalizedUsername);
    dupUserStmt.finalize();

    if (dupUserRows.length > 0) {
      throw new AppError(409, 'This username is already taken. Please choose another one.');
    }

    // 2. Create User record
    const insertUserQuery = `
      INSERT INTO users (email, email_normalized, username, username_normalized, status, global_role)
      VALUES (?, ?, ?, ?, 'active', 'user')
      RETURNING id, email, username, global_role, created_at, updated_at;
    `;
    const userStmt = db.prepare(insertUserQuery);
    const userRows = userStmt.values(
      request.email.trim(),
      normalizedEmail,
      rawUsername,
      normalizedUsername,
    );
    userStmt.finalize();

    [userId, email, username, globalRole, createdAt, updatedAt] = userRows[0] as [
      string,
      string,
      string,
      string,
      string,
      string,
    ];

    // 3. Create Credentials record
    const passwordHash = await hashPassword(request.password);
    const insertCredQuery = `
      INSERT INTO credentials (user_id, type, identifier, secret_hash)
      VALUES (?, 'password', ?, ?);
    `;
    const credStmt = db.prepare(insertCredQuery);
    credStmt.run(userId, normalizedEmail, passwordHash);
    credStmt.finalize();

    // 4. Create Profile record
    const insertProfileQuery = `
      INSERT INTO profiles (user_id, full_name, theme_preference, color_palette, locale)
      VALUES (?, ?, 'system', 'ember', 'en');
    `;
    const profStmt = db.prepare(insertProfileQuery);
    profStmt.run(userId, request.fullName.trim());
    profStmt.finalize();

    // 5. Create Default Personal Kitchen
    const kitchenName = `${request.fullName.trim()}'s Kitchen`;
    kitchen = createKitchen(kitchenName, 'Personal kitchen workspace', userId, true);

    // Set as primary kitchen
    const updatePrimaryKitchenQuery = `UPDATE users SET primary_kitchen_id = ? WHERE id = ?`;
    const pkStmt = db.prepare(updatePrimaryKitchenQuery);
    pkStmt.run(kitchen.id, userId);
    pkStmt.finalize();

    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }

  // 6. Create Session & Tokens (outside DB transaction so failures never rollback committed user)
  const refreshToken = generateRefreshToken();
  await createSession(userId, refreshToken, userAgent, ipAddress);

  const jwtPayload: JWTPayload = {
    userId,
    email,
    globalRole,
    primaryKitchenId: kitchen.id,
  };

  const accessToken = await generateAccessToken(
    jwtPayload,
    config.jwt.secret,
    config.jwt.expiresInSeconds,
  );

  const userDTO: UserDTO = {
    id: userId,
    email,
    username,
    fullName: request.fullName.trim(),
    globalRole,
    themePreference: 'system',
    colorPalette: 'ember',
    locale: 'en',
    primaryKitchenId: kitchen.id,
    emailVerified: false,
    createdAt,
    updatedAt,
  };

  // Create Email Verification Token & best-effort send verification email
  const verificationToken = generateRefreshToken();
  const tokenHash = await hashToken(verificationToken);
  const insertTokenQuery = `
    INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at, created_at)
    VALUES (hex(randomblob(16)), ?, ?, datetime('now', '+24 hours'), datetime('now'));
  `;
  const tokenStmt = db.prepare(insertTokenQuery);
  tokenStmt.run(userId, tokenHash);
  tokenStmt.finalize();

  try {
    const verifyUrl = `${getAppBaseUrl()}/auth/verify-email?token=${
      encodeURIComponent(verificationToken)
    }`;
    await emailService.sendEmail({
      to: email,
      subject: 'Verify your Pantry email address',
      text: `Verify your email address by visiting: ${verifyUrl}`,
      html: `<p>Verify your email address by clicking <a href="${verifyUrl}">this link</a>.</p>`,
    });
  } catch (emailErr) {
    console.error('Failed to send signup verification email:', emailErr);
  }

  return {
    authResponse: {
      user: userDTO,
      accessToken,
      expiresIn: config.jwt.expiresInSeconds,
    },
    refreshToken,
  };
}

export async function loginUser(
  request: LoginRequest,
  userAgent?: string,
  ipAddress?: string,
): Promise<{ authResponse: AuthResponseDTO; refreshToken: string }> {
  const db = getDB();
  const rawIdentifier = (request.identifier || request.email || request.username || '').trim();
  const normalizedIdentifier = rawIdentifier.toLowerCase();

  // Find User & Credential (Search either email or username)
  const userQuery = `
    SELECT u.id, u.email, u.username, u.global_role, c.secret_hash, p.full_name, p.theme_preference, p.color_palette, p.locale, u.primary_kitchen_id, u.email_verified, u.email_verified_at, u.created_at, u.updated_at
    FROM users u
    JOIN credentials c ON u.id = c.user_id AND c.type = 'password'
    JOIN profiles p ON u.id = p.user_id
    WHERE (u.email_normalized = ? OR u.username_normalized = ?) AND u.status = 'active';
  `;

  const stmt = db.prepare(userQuery);
  const rows = stmt.values(normalizedIdentifier, normalizedIdentifier);
  stmt.finalize();

  if (rows.length === 0) {
    // Constant-time execution for missing identifier
    await verifyPassword(DUMMY_HASH, request.password);
    throw new AppError(401, 'Invalid email, username, or password.');
  }

  const [
    userId,
    email,
    username,
    globalRole,
    secretHash,
    fullName,
    themePref,
    colorPalette,
    locale,
    primaryKitchenId,
    emailVerified,
    emailVerifiedAt,
    createdAt,
    updatedAt,
  ] = rows[0] as [
    string,
    string,
    string | null,
    string,
    string,
    string,
    string,
    ColorPalette,
    string,
    string,
    number,
    string | null,
    string,
    string,
  ];

  const isValidPassword = await verifyPassword(secretHash, request.password);
  if (!isValidPassword) {
    throw new AppError(401, 'Invalid email, username, or password.');
  }

  // Fallback to first kitchen if primaryKitchenId is not set
  let activeKitchenId = primaryKitchenId;
  if (!activeKitchenId) {
    const kitchens = getUserKitchens(userId);
    activeKitchenId = kitchens[0]?.id;
  }

  // Create Session & Tokens
  const refreshToken = generateRefreshToken();
  await createSession(userId, refreshToken, userAgent, ipAddress);

  const jwtPayload: JWTPayload = {
    userId,
    email,
    globalRole,
    primaryKitchenId: activeKitchenId,
  };

  const accessToken = await generateAccessToken(
    jwtPayload,
    config.jwt.secret,
    config.jwt.expiresInSeconds,
  );

  const userDTO: UserDTO = {
    id: userId,
    email,
    username: username || undefined,
    fullName,
    globalRole,
    themePreference: themePref,
    colorPalette: colorPalette || 'ember',
    locale,
    primaryKitchenId: activeKitchenId,
    emailVerified: Boolean(emailVerified),
    emailVerifiedAt: emailVerifiedAt ?? undefined,
    createdAt,
    updatedAt,
  };

  return {
    authResponse: {
      user: userDTO,
      accessToken,
      expiresIn: config.jwt.expiresInSeconds,
    },
    refreshToken,
  };
}

export async function refreshUserSession(
  refreshToken: string,
  userAgent?: string,
  ipAddress?: string,
): Promise<{ accessToken: string; expiresIn: number; newRefreshToken: string }> {
  const db = getDB();
  const tokenHash = await hashToken(refreshToken);
  const newRefreshToken = generateRefreshToken();
  const newTokenHash = await hashToken(newRefreshToken);
  const newExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  let userId: string;
  let email: string;
  let globalRole: string;
  let primaryKitchenId: string;
  let reuseDetectedUserId: string | null = null;

  db.exec('BEGIN IMMEDIATE;');
  try {
    const sStmt = db.prepare(
      `SELECT id, user_id, expires_at, revoked_at FROM sessions WHERE refresh_token_hash = ?;`,
    );
    const sRows = sStmt.values(tokenHash);
    sStmt.finalize();

    if (sRows.length === 0) {
      db.exec('ROLLBACK;');
      throw new AppError(401, 'Invalid or expired session. Please log in again.');
    }

    const [_sessionId, sessionUserId, expiresAt, revokedAt] = sRows[0] as [
      string,
      string,
      string,
      string | null,
    ];

    if (revokedAt) {
      reuseDetectedUserId = sessionUserId;
      db.exec('ROLLBACK;');
    } else {
      if (new Date(expiresAt) < new Date()) {
        db.exec('ROLLBACK;');
        throw new AppError(401, 'Invalid or expired session. Please log in again.');
      }

      // Verify user is still active BEFORE revoking/creating sessions
      const uStmt = db.prepare(
        `SELECT id, email, global_role, primary_kitchen_id FROM users WHERE id = ? AND status = 'active';`,
      );
      const userRows = uStmt.values(sessionUserId);
      uStmt.finalize();

      if (userRows.length === 0) {
        db.exec('ROLLBACK;');
        throw new AppError(401, 'Session user no longer exists.');
      }

      [userId, email, globalRole, primaryKitchenId] = userRows[0] as [
        string,
        string,
        string,
        string,
      ];

      // Single-use Rotation atomically inside transaction
      const revStmt = db.prepare(
        `UPDATE sessions SET revoked_at = datetime('now') WHERE refresh_token_hash = ? AND revoked_at IS NULL;`,
      );
      revStmt.run(tokenHash);
      revStmt.finalize();

      const insStmt = db.prepare(
        `INSERT INTO sessions (user_id, refresh_token_hash, user_agent, ip_address, expires_at) VALUES (?, ?, ?, ?, ?);`,
      );
      insStmt.run(sessionUserId, newTokenHash, userAgent ?? null, ipAddress ?? null, newExpiresAt);
      insStmt.finalize();

      db.exec('COMMIT;');
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    try {
      db.exec('ROLLBACK;');
    } catch {
      // transaction already rolled back
    }
    throw err;
  }

  if (reuseDetectedUserId) {
    revokeAllSessionsForUser(reuseDetectedUserId);
    throw new AppError(
      401,
      'Security Alert: Token reuse detected. All active sessions have been terminated.',
    );
  }

  const kitchens = getUserKitchens(userId!);
  const activeKitchenId = primaryKitchenId! || kitchens[0]?.id;

  const jwtPayload: JWTPayload = {
    userId: userId!,
    email: email!,
    globalRole: globalRole!,
    primaryKitchenId: activeKitchenId,
  };

  const accessToken = await generateAccessToken(
    jwtPayload,
    config.jwt.secret,
    config.jwt.expiresInSeconds,
  );

  return {
    accessToken,
    expiresIn: config.jwt.expiresInSeconds,
    newRefreshToken,
  };
}

export async function logoutUserSession(refreshToken: string): Promise<void> {
  await revokeSessionByToken(refreshToken);
}

export function getUserProfile(userId: string): { user: UserDTO; memberships: KitchenDTO[] } {
  const db = getDB();
  const query = `
    SELECT u.id, u.email, u.username, u.global_role, p.full_name, p.avatar_url, p.theme_preference, p.color_palette, p.locale, u.created_at, u.updated_at, u.primary_kitchen_id, u.email_verified, u.email_verified_at
    FROM users u
    JOIN profiles p ON u.id = p.user_id
    WHERE u.id = ? AND u.status = 'active';
  `;

  const stmt = db.prepare(query);
  const rows = stmt.values(userId);
  stmt.finalize();

  if (rows.length === 0) {
    throw new AppError(404, 'User profile not found.');
  }

  const [
    id,
    email,
    username,
    globalRole,
    fullName,
    avatarUrl,
    themePref,
    colorPalette,
    locale,
    crAt,
    upAt,
    primaryKitchenId,
    emailVerified,
    emailVerifiedAt,
  ] = rows[0] as [
    string,
    string,
    string | null,
    string,
    string,
    string | null,
    string,
    ColorPalette,
    string,
    string,
    string,
    string,
    number,
    string | null,
  ];

  const memberships = getUserKitchens(userId);

  return {
    user: {
      id,
      email,
      username: username || undefined,
      fullName,
      avatarUrl: avatarUrl ?? undefined,
      themePreference: themePref,
      colorPalette: colorPalette || 'ember',
      locale,
      globalRole,
      primaryKitchenId: primaryKitchenId || memberships[0]?.id,
      emailVerified: Boolean(emailVerified),
      emailVerifiedAt: emailVerifiedAt ?? undefined,
      createdAt: crAt,
      updatedAt: upAt,
    },
    memberships,
  };
}

export function updateUserProfile(userId: string, request: UpdateProfileRequest): UserDTO {
  const db = getDB();

  if (request.username !== undefined) {
    const rawUsername = request.username.trim();
    const normalizedUsername = rawUsername.toLowerCase();

    // Check duplicate username if changing
    const dupUserQuery = `SELECT id FROM users WHERE username_normalized = ? AND id != ?;`;
    const dupUserStmt = db.prepare(dupUserQuery);
    const dupUserRows = dupUserStmt.values(normalizedUsername, userId);
    dupUserStmt.finalize();

    if (dupUserRows.length > 0) {
      throw new AppError(409, 'This username is already taken. Please choose another one.');
    }

    const updateUsernameQuery = `
      UPDATE users 
      SET username = ?, username_normalized = ?, updated_at = datetime('now')
      WHERE id = ?;
    `;
    const uStmt = db.prepare(updateUsernameQuery);
    uStmt.run(rawUsername, normalizedUsername, userId);
    uStmt.finalize();
  }

  const query = `
    UPDATE profiles
    SET full_name = COALESCE(?, full_name),
        avatar_url = COALESCE(?, avatar_url),
        theme_preference = COALESCE(?, theme_preference),
        color_palette = COALESCE(?, color_palette),
        locale = COALESCE(?, locale),
        updated_at = datetime('now')
    WHERE user_id = ?;
  `;

  const stmt = db.prepare(query);
  stmt.run(
    request.fullName ?? null,
    request.avatarUrl ?? null,
    request.themePreference ?? null,
    request.colorPalette ?? null,
    request.locale ?? null,
    userId,
  );
  stmt.finalize();

  return getUserProfile(userId).user;
}

export async function changeUserPassword(
  userId: string,
  request: ChangePasswordRequest,
): Promise<void> {
  const db = getDB();
  const query = `SELECT secret_hash FROM credentials WHERE user_id = ? AND type = 'password';`;
  const stmt = db.prepare(query);
  const rows = stmt.values(userId);
  stmt.finalize();

  if (rows.length === 0) {
    throw new AppError(500, 'Account credentials are missing or corrupted.');
  }

  const currentHash = rows[0][0] as string;
  const isValid = await verifyPassword(currentHash, request.currentPassword);
  if (!isValid) {
    throw new AppError(400, 'Current password specified is incorrect.');
  }

  if (request.currentPassword === request.newPassword) {
    throw new AppError(400, 'New password must be different from the current password.');
  }

  const newHash = await hashPassword(request.newPassword);
  const updateQuery = `
    UPDATE credentials
    SET secret_hash = ?, last_used_at = datetime('now'), updated_at = datetime('now')
    WHERE user_id = ? AND type = 'password';
  `;

  const uStmt = db.prepare(updateQuery);
  uStmt.run(newHash, userId);
  uStmt.finalize();

  // Revoke other sessions on password change
  revokeAllSessionsForUser(userId);
}

export async function verifyUserEmail(
  token: string,
): Promise<{ success: boolean; message: string }> {
  const db = getDB();
  const tokenHash = await hashToken(token.trim());

  const tokenQuery = `
    SELECT id, user_id, expires_at, used_at
    FROM email_verification_tokens
    WHERE token_hash = ?;
  `;
  const stmt = db.prepare(tokenQuery);
  const rows = stmt.values(tokenHash);
  stmt.finalize();

  if (rows.length === 0) {
    throw new AppError(400, 'Invalid or unrecognized verification token.');
  }

  const [tokenId, userId, expiresAt, usedAt] = rows[0] as [string, string, string, string | null];

  if (usedAt) {
    throw new AppError(400, 'This verification link has already been used.');
  }

  const normalizedExpiresAt = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(expiresAt)
    ? `${expiresAt.replace(' ', 'T')}Z`
    : expiresAt;
  if (new Date(normalizedExpiresAt) < new Date()) {
    throw new AppError(400, 'Verification link has expired. Please request a new one.');
  }

  db.exec('BEGIN TRANSACTION;');
  try {
    const markTokenUsed =
      `UPDATE email_verification_tokens SET used_at = datetime('now') WHERE id = ?;`;
    const mStmt = db.prepare(markTokenUsed);
    mStmt.run(tokenId);
    mStmt.finalize();

    const verifyUser = `
      UPDATE users
      SET email_verified = 1, email_verified_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ?;
    `;
    const uStmt = db.prepare(verifyUser);
    uStmt.run(userId);
    uStmt.finalize();

    db.exec('COMMIT;');
    return { success: true, message: 'Email verified successfully.' };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export async function resendEmailVerification(
  email: string,
): Promise<{ success: boolean; message: string }> {
  const db = getDB();
  const normalizedEmail = email.trim().toLowerCase();

  const userQuery =
    `SELECT id, email_verified FROM users WHERE email_normalized = ? AND status = 'active';`;
  const stmt = db.prepare(userQuery);
  const rows = stmt.values(normalizedEmail);
  stmt.finalize();

  if (rows.length > 0) {
    const [userId, emailVerified] = rows[0] as [string, number];

    if (!emailVerified) {
      // Invalidate existing unused tokens
      const invalidateQuery =
        `UPDATE email_verification_tokens SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL;`;
      const invStmt = db.prepare(invalidateQuery);
      invStmt.run(userId);
      invStmt.finalize();

      // Issue new token
      const verificationToken = generateRefreshToken();
      const tokenHash = await hashToken(verificationToken);
      const insertQuery = `
        INSERT INTO email_verification_tokens (id, user_id, token_hash, expires_at, created_at)
        VALUES (hex(randomblob(16)), ?, ?, datetime('now', '+24 hours'), datetime('now'));
      `;
      const insStmt = db.prepare(insertQuery);
      insStmt.run(userId, tokenHash);
      insStmt.finalize();

      try {
        const verifyUrl = `${getAppBaseUrl()}/auth/verify-email?token=${
          encodeURIComponent(verificationToken)
        }`;
        await emailService.sendEmail({
          to: email.trim(),
          subject: 'Verify your Pantry email address',
          text: `Verify your email address by visiting: ${verifyUrl}`,
          html:
            `<p>Verify your email address by clicking <a href="${verifyUrl}">this link</a>.</p>`,
        });
      } catch (emailErr) {
        console.error('Failed to send resend verification email:', emailErr);
      }
    }
  }

  // Always return generic success to prevent email enumeration
  return {
    success: true,
    message: 'If an account exists with this email, a verification link has been sent.',
  };
}

const GENERIC_PASSWORD_RESET_MESSAGE =
  'If an account with that email exists, a password reset link has been sent.';

/**
 * Initiates a password reset flow for the normalized email address.
 * Always returns the same generic message to prevent account enumeration.
 */
export async function requestPasswordReset(
  email: string,
): Promise<{ success: boolean; message: string }> {
  const db = getDB();
  const normalizedEmail = email.trim().toLowerCase();

  const userQuery = `SELECT id, email FROM users WHERE email_normalized = ? AND status = 'active';`;
  const stmt = db.prepare(userQuery);
  const rows = stmt.values(normalizedEmail);
  stmt.finalize();

  if (rows.length > 0) {
    const [userId, userEmail] = rows[0] as [string, string];

    const invalidateQuery =
      `UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL;`;
    const invStmt = db.prepare(invalidateQuery);
    invStmt.run(userId);
    invStmt.finalize();

    const rawToken = generateRefreshToken();
    const tokenHash = await hashToken(rawToken);
    const tokenId = crypto.randomUUID();

    const insertQuery = `
      INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
      VALUES (?, ?, ?, datetime('now', '+1 hour'));
    `;
    const insStmt = db.prepare(insertQuery);
    insStmt.run(tokenId, userId, tokenHash);
    insStmt.finalize();

    const resetUrl = `${getAppBaseUrl()}/auth/reset-password?token=${rawToken}`;
    try {
      await emailService.sendPasswordResetEmail(userEmail, resetUrl);
    } catch (err) {
      // Keep anti-enumeration invariant by not surfacing delivery failures per email
      console.error('Failed to send password reset email:', err);
    }
  }

  return {
    success: true,
    message: GENERIC_PASSWORD_RESET_MESSAGE,
  };
}

/**
 * Completes a password reset using a single-use token, updates the Argon2id
 * password credential, marks the token used, and revokes all active sessions.
 */
export async function resetUserPassword(
  token: string,
  newPassword: string,
): Promise<{ success: boolean; message: string }> {
  const db = getDB();
  const tokenHash = await hashToken(token.trim());

  const lookupQuery = `
    SELECT prt.id, prt.user_id, u.email_normalized
    FROM password_reset_tokens prt
    JOIN users u ON u.id = prt.user_id
    WHERE prt.token_hash = ?
      AND prt.used_at IS NULL
      AND datetime(prt.expires_at) > datetime('now')
      AND u.status = 'active';
  `;
  const stmt = db.prepare(lookupQuery);
  const rows = stmt.values(tokenHash);
  stmt.finalize();

  if (rows.length === 0) {
    throw new AppError(400, 'Invalid or expired password reset link.');
  }

  const [tokenId, userId, emailNormalized] = rows[0] as [string, string, string];
  const newHash = await hashPassword(newPassword);

  db.exec('BEGIN TRANSACTION;');
  try {
    const consumeStmt = db.prepare(
      `UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = ? AND used_at IS NULL;`,
    );
    const consumedCount = consumeStmt.run(tokenId);
    consumeStmt.finalize();

    if (consumedCount !== 1) {
      throw new AppError(400, 'Invalid or expired password reset link.');
    }

    const invalidateOthersStmt = db.prepare(
      `UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL;`,
    );
    invalidateOthersStmt.run(userId);
    invalidateOthersStmt.finalize();

    const updateCredStmt = db.prepare(`
      UPDATE credentials
      SET secret_hash = ?, last_used_at = datetime('now'), updated_at = datetime('now')
      WHERE user_id = ? AND type = 'password';
    `);
    const updatedCreds = updateCredStmt.run(newHash, userId);
    updateCredStmt.finalize();

    if (updatedCreds === 0) {
      const insertCredStmt = db.prepare(`
        INSERT INTO credentials (user_id, type, identifier, secret_hash)
        VALUES (?, 'password', ?, ?);
      `);
      insertCredStmt.run(userId, emailNormalized, newHash);
      insertCredStmt.finalize();
    }

    revokeAllSessionsForUser(userId);
    db.exec('COMMIT;');

    return {
      success: true,
      message: 'Password reset successfully. You can now sign in with your new password.',
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
