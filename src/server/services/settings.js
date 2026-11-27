import { createHash, randomBytes } from 'node:crypto';
import { pool, withTransaction } from '../db.js';
import { decryptText, encryptText } from '../cryptoBox.js';
import { HttpError } from '../httpError.js';
import { fetchGoogleFileMetadata, parseGoogleLink } from './googleLinks.js';

const SECRET_MASK_LENGTH = 4;

export function hashMcpToken(plaintextToken) {
  return createHash('sha256').update(plaintextToken, 'utf8').digest('hex');
}

export async function issueMcpToken(connection, userId) {
  await connection.query('INSERT IGNORE INTO user_settings (user_id) VALUES (?)', [userId]);
  const plaintextToken = `dsm_${randomBytes(32).toString('hex')}`;
  const tokenHash = hashMcpToken(plaintextToken);
  const tokenPrefix = plaintextToken.slice(0, 10);
  const encryptedToken = encryptText(plaintextToken);
  await connection.query(
    `INSERT INTO mcp_tokens (user_id, token_hash, token_prefix, label)
     VALUES (?, ?, ?, 'default')`,
    [userId, tokenHash, tokenPrefix],
  );
  const [updated] = await connection.query(
    `UPDATE user_settings
     SET mcp_token_enc = ?, mcp_token_prefix = ?
     WHERE user_id = ?`,
    [encryptedToken, tokenPrefix, userId],
  );
  if (Number(updated.affectedRows || 0) < 1) {
    throw new Error('MCP 토큰을 설정에 저장하지 못했습니다.');
  }
  return { plaintextToken, tokenPrefix, tokenHash };
}

export async function getSettings(userId) {
  const row = await loadSettingsRow(userId);
  return toSettingsDto(row);
}

export async function updateSettings(userId, input) {
  const googleClientId = typeof input.googleClientId === 'string' ? input.googleClientId.trim() : '';
  if (googleClientId.length > 255) {
    throw new HttpError(400, 'Google Client ID는 255자 이하만 가능합니다.');
  }
  const clientSecret = normalizeSecretInput(input.googleClientSecret);
  const apiKey = normalizeSecretInput(input.googleApiKey);

  await withTransaction(async (connection) => {
    await connection.query('INSERT IGNORE INTO user_settings (user_id) VALUES (?)', [userId]);
    const assignments = ['google_client_id = ?'];
    const params = [googleClientId === '' ? null : googleClientId];
    // 빈 문자열은 기존 암호문을 유지한다.
    if (clientSecret !== '') {
      assignments.push('google_client_secret_enc = ?');
      params.push(encryptText(clientSecret));
    }
    if (apiKey !== '') {
      assignments.push('google_api_key_enc = ?');
      params.push(encryptText(apiKey));
    }
    params.push(userId);
    await connection.query(
      `UPDATE user_settings SET ${assignments.join(', ')} WHERE user_id = ?`,
      params,
    );
  });

  return getSettings(userId);
}

export async function rotateMcpToken(userId) {
  await withTransaction(async (connection) => {
    await connection.query(
      `UPDATE mcp_tokens
       SET revoked_at = CURRENT_TIMESTAMP(3)
       WHERE user_id = ? AND revoked_at IS NULL`,
      [userId],
    );
    await issueMcpToken(connection, userId);
  });
  return getSettings(userId);
}

export async function testGoogleConnection(userId, googleUrl) {
  const parsed = parseGoogleLink(googleUrl);
  const row = await loadSettingsRow(userId);
  const apiKey = row.google_api_key_enc ? decryptText(row.google_api_key_enc) : '';
  const clientId = row.google_client_id || '';

  if (!apiKey) {
    if (clientId) {
      return { ok: true, message: '구글 클라이언트 아이디가 저장되어 있습니다.' };
    }
    return { ok: true, message: '저장된 구글 API 키가 없습니다.' };
  }

  const metadata = await fetchGoogleFileMetadata(parsed.googleFileId, apiKey);
  if (!metadata.ok) {
    throw new HttpError(400, '구글 문서 정보를 가져오지 못했습니다.');
  }
  const documentName = metadata.name.trim().slice(0, 200);
  if (documentName) {
    return { ok: true, message: `구글 문서 제목을 확인했습니다: ${documentName}` };
  }
  return { ok: true, message: '구글 문서에 연결할 수 있습니다.' };
}

export async function readDecryptedGoogleApiKey(userId) {
  const [rows] = await pool.query(
    'SELECT google_api_key_enc FROM user_settings WHERE user_id = ? LIMIT 1',
    [userId],
  );
  if (rows.length === 0 || !rows[0].google_api_key_enc) return '';
  return decryptText(rows[0].google_api_key_enc);
}

export async function authenticateMcpBearer(authorizationHeader) {
  if (typeof authorizationHeader !== 'string') return null;
  const matched = /^Bearer\s+(\S+)$/i.exec(authorizationHeader);
  if (!matched) return null;
  const plaintextToken = matched[1];
  if (!/^dsm_[0-9a-f]{64}$/.test(plaintextToken)) return null;

  const tokenHash = hashMcpToken(plaintextToken);
  const [rows] = await pool.query(
    `SELECT t.id AS token_id, u.id AS user_id, u.username, u.display_name
     FROM mcp_tokens t
     INNER JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ? AND t.revoked_at IS NULL
     LIMIT 1`,
    [tokenHash],
  );
  if (rows.length === 0) return null;

  const tokenId = Number(rows[0].token_id);
  const userId = Number(rows[0].user_id);
  const [updated] = await pool.query(
    `UPDATE mcp_tokens
     SET last_used_at = CURRENT_TIMESTAMP(3)
     WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
    [tokenId, userId],
  );
  if (updated.affectedRows !== 1) return null;

  return {
    id: userId,
    username: rows[0].username,
    displayName: rows[0].display_name,
  };
}

async function loadSettingsRow(userId) {
  await pool.query('INSERT IGNORE INTO user_settings (user_id) VALUES (?)', [userId]);
  const [rows] = await pool.query(
    `SELECT google_client_id, google_client_secret_enc, google_api_key_enc,
            mcp_token_enc, mcp_token_prefix
     FROM user_settings
     WHERE user_id = ?
     LIMIT 1`,
    [userId],
  );
  if (rows.length === 0) {
    throw new Error('사용자 설정 행을 만들지 못했습니다.');
  }
  return rows[0];
}

function toSettingsDto(row) {
  const clientSecret = row.google_client_secret_enc ? decryptText(row.google_client_secret_enc) : '';
  const apiKey = row.google_api_key_enc ? decryptText(row.google_api_key_enc) : '';
  const mcpToken = row.mcp_token_enc ? decryptText(row.mcp_token_enc) : '';
  const mcpTokenPrefix = mcpToken ? mcpToken.slice(0, 10) : (row.mcp_token_prefix || '');
  return {
    googleClientId: row.google_client_id || '',
    hasGoogleClientSecret: Boolean(row.google_client_secret_enc),
    googleClientSecretMask: maskSecret(clientSecret),
    hasGoogleApiKey: Boolean(row.google_api_key_enc),
    googleApiKeyMask: maskSecret(apiKey),
    mcpTokenPrefix,
    mcpToken,
  };
}

function maskSecret(secret) {
  if (!secret) return '';
  return secret.slice(0, SECRET_MASK_LENGTH);
}

function normalizeSecretInput(value) {
  if (value == null) return '';
  if (typeof value !== 'string') {
    throw new HttpError(400, '비밀 값 형식이 올바르지 않습니다.');
  }
  if (value.length > 2000) {
    throw new HttpError(400, '비밀 값은 2000자 이하만 가능합니다.');
  }
  return value;
}
