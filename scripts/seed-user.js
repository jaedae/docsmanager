import fs from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { config } from '../src/server/config.js';
import { pool, withTransaction } from '../src/server/db.js';
import { issueMcpToken } from '../src/server/services/settings.js';

const PASSWORD_HASH_ROUNDS = 12;
const ROOT_FOLDER_NAMES = ['고정된 핵심 문서', '참고 자료', '자료 보관'];
const tokenFilePath = path.join(config.projectRoot, '.mcp-token');

let exitCode = 0;
try {
  await seedUser();
} catch (error) {
  exitCode = 1;
  process.stderr.write(`사용자 시드에 실패했습니다. (${safeErrorCode(error)})\n`);
} finally {
  await pool.end().catch(() => {});
}
process.exitCode = exitCode;

async function seedUser() {
  const seed = readSeedConfig();
  const passwordHash = await bcrypt.hash(seed.password, PASSWORD_HASH_ROUNDS);
  let issuedToken = null;
  let tokenPrefix = '';

  const userId = await withTransaction(async (connection) => {
    const savedUserId = await upsertUser(connection, seed, passwordHash);
    await connection.query('INSERT IGNORE INTO user_settings (user_id) VALUES (?)', [savedUserId]);
    await ensureRootFolders(connection, savedUserId);
    const activePrefix = await findActiveTokenPrefix(connection, savedUserId);
    if (activePrefix !== null) {
      tokenPrefix = activePrefix;
      return savedUserId;
    }
    issuedToken = await issueMcpToken(connection, savedUserId);
    tokenPrefix = issuedToken.tokenPrefix;
    return savedUserId;
  });

  if (issuedToken) {
    try {
      await writeMcpTokenFile(issuedToken.plaintextToken);
    } catch (error) {
      await fs.unlink(tokenFilePath).catch(() => {});
      await pool.query(
        'DELETE FROM mcp_tokens WHERE user_id = ? AND token_hash = ?',
        [userId, issuedToken.tokenHash],
      ).catch(() => {});
      await pool.query(
        'UPDATE user_settings SET mcp_token_enc = NULL, mcp_token_prefix = NULL WHERE user_id = ?',
        [userId],
      ).catch(() => {});
      throw error;
    }
  }

  if (!/^[A-Za-z0-9_]{1,16}$/.test(tokenPrefix)) {
    throw errorWithCode('MCP_PREFIX');
  }
  process.stdout.write(`${seed.username} ${tokenPrefix}\n`);
}

function readSeedConfig() {
  const username = process.env.SEED_USERNAME ?? '';
  const password = process.env.SEED_PASSWORD ?? '';
  const displayName = process.env.SEED_DISPLAY_NAME ?? '';
  if (!username || username.length > 64 || /[\u0000-\u001F\u007F]/.test(username)) {
    throw errorWithCode('SEED_USERNAME');
  }
  if (!password || password.length > 200) {
    throw errorWithCode('SEED_PASSWORD');
  }
  if (!displayName || displayName.length > 100 || /[\u0000-\u001F\u007F]/.test(displayName)) {
    throw errorWithCode('SEED_DISPLAY_NAME');
  }
  return { username, password, displayName };
}

async function upsertUser(connection, seed, passwordHash) {
  const [rows] = await connection.query(
    'SELECT id FROM users WHERE username = ? LIMIT 1',
    [seed.username],
  );
  if (rows.length === 0) {
    const [inserted] = await connection.query(
      'INSERT INTO users (username, password_hash, display_name) VALUES (?, ?, ?)',
      [seed.username, passwordHash, seed.displayName],
    );
    return Number(inserted.insertId);
  }
  const userId = Number(rows[0].id);
  await connection.query(
    'UPDATE users SET password_hash = ?, display_name = ? WHERE id = ?',
    [passwordHash, seed.displayName, userId],
  );
  return userId;
}

async function ensureRootFolders(connection, userId) {
  const [countRows] = await connection.query(
    `SELECT COUNT(*) AS folder_count
     FROM folders
     WHERE owner_user_id = ? AND parent_id IS NULL AND deleted_at IS NULL`,
    [userId],
  );
  if (Number(countRows[0].folder_count) > 0) return;
  for (let index = 0; index < ROOT_FOLDER_NAMES.length; index += 1) {
    await connection.query(
      `INSERT INTO folders (owner_user_id, parent_id, name, sort_order)
       VALUES (?, NULL, ?, ?)`,
      [userId, ROOT_FOLDER_NAMES[index], index],
    );
  }
}

async function findActiveTokenPrefix(connection, userId) {
  const [rows] = await connection.query(
    `SELECT token_prefix
     FROM mcp_tokens
     WHERE user_id = ? AND revoked_at IS NULL
     ORDER BY id DESC
     LIMIT 1`,
    [userId],
  );
  if (rows.length === 0) return null;
  return typeof rows[0].token_prefix === 'string' ? rows[0].token_prefix : '';
}

async function writeMcpTokenFile(plaintextToken) {
  const directory = path.dirname(tokenFilePath);
  const resolvedFile = path.resolve(tokenFilePath);
  const relativePath = path.relative(path.resolve(directory), resolvedFile);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw errorWithCode('TOKEN_PATH');
  }
  await fs.writeFile(resolvedFile, `${plaintextToken}\n`, {
    encoding: 'utf8',
    mode: 0o600,
    flag: 'w',
  });
  await fs.chmod(resolvedFile, 0o600);
}

function errorWithCode(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function safeErrorCode(error) {
  if (error && typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code)) {
    return error.code;
  }
  return 'SEED_ERROR';
}
