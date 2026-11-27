import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { pool } from '../db.js';
import { HttpError } from '../httpError.js';

const LOGIN_REQUIRED_MESSAGE = '로그인이 필요합니다.';

export function requireUser(req, res, next) {
  authenticateRequest(req)
    .then((user) => {
      req.user = user;
      next();
    })
    .catch(next);
}

async function authenticateRequest(req) {
  if (!config.jwtSecret) {
    throw new HttpError(500, '서버 오류가 발생했습니다.');
  }
  const sessionToken = readSessionToken(req);
  if (!sessionToken) {
    throw new HttpError(401, LOGIN_REQUIRED_MESSAGE);
  }

  let payload;
  try {
    payload = jwt.verify(sessionToken, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw new HttpError(401, LOGIN_REQUIRED_MESSAGE);
  }

  const userId = Number(payload && payload.sub);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new HttpError(401, LOGIN_REQUIRED_MESSAGE);
  }

  const [rows] = await pool.query(
    'SELECT id, username, display_name FROM users WHERE id = ? LIMIT 1',
    [userId],
  );
  if (rows.length === 0) {
    throw new HttpError(401, LOGIN_REQUIRED_MESSAGE);
  }

  return {
    id: Number(rows[0].id),
    username: rows[0].username,
    displayName: rows[0].display_name,
  };
}

function readSessionToken(req) {
  const authorizationHeader = req.get('authorization');
  if (authorizationHeader && /^Bearer\s+/i.test(authorizationHeader)) {
    const matched = /^Bearer\s+(\S+)$/i.exec(authorizationHeader);
    return matched ? matched[1] : null;
  }
  const cookieValue = req.cookies ? req.cookies[config.cookieName] : '';
  if (typeof cookieValue !== 'string' || cookieValue === '') return null;
  return cookieValue;
}
