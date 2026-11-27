import rateLimit from 'express-rate-limit';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { asyncHandler, HttpError } from '../httpError.js';
import { requireUser } from '../middleware/requireUser.js';

const PASSWORD_HASH_ROUNDS = 12;
const LOGIN_FAILED_MESSAGE = '아이디 또는 비밀번호가 올바르지 않습니다.';
const dummyPasswordHashPromise = bcrypt.hash('docsmain-invalid-password', PASSWORD_HASH_ROUNDS);

const loginSchema = z.object({
  username: z.string({ required_error: '아이디를 입력해 주세요.' })
    .min(1, '아이디를 입력해 주세요.')
    .max(64, '아이디는 64자 이하만 가능합니다.'),
  password: z.string({ required_error: '비밀번호를 입력해 주세요.' })
    .min(1, '비밀번호를 입력해 주세요.')
    .max(200, '비밀번호는 200자 이하만 가능합니다.'),
});

const limitLoginAttempts = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json({ message: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
  },
});

const router = Router();

router.post('/login', limitLoginAttempts, asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body ?? {});
  if (/[\u0000-\u001F\u007F]/.test(input.username)) {
    throw new HttpError(400, '아이디 형식이 올바르지 않습니다.');
  }
  const password = input.password;

  const [rows] = await pool.query(
    'SELECT id, username, display_name, password_hash FROM users WHERE username = ? LIMIT 1',
    [input.username],
  );
  const userRow = rows[0] || null;
  const passwordHash = userRow ? userRow.password_hash : await dummyPasswordHashPromise;
  let passwordMatches = false;
  try {
    passwordMatches = await bcrypt.compare(password, passwordHash);
  } catch {
    passwordMatches = false;
  }
  if (!userRow || !passwordMatches) {
    throw new HttpError(401, LOGIN_FAILED_MESSAGE);
  }

  if (!config.jwtSecret) {
    throw new Error('JWT_SECRET 환경 변수가 필요합니다.');
  }
  const user = {
    id: Number(userRow.id),
    username: userRow.username,
    displayName: userRow.display_name,
  };
  const sessionToken = jwt.sign(
    { sub: String(user.id), username: user.username, displayName: user.displayName },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn, algorithm: 'HS256' },
  );
  res.cookie(config.cookieName, sessionToken, sessionCookieOptions(req, config.sessionMaxAgeMs));
  res.status(200).json({ user });
}));

router.post('/logout', (req, res) => {
  res.clearCookie(config.cookieName, sessionCookieOptions(req));
  res.status(204).end();
});

router.get('/me', requireUser, (req, res) => {
  res.json({ user: req.user });
});

export default router;

function sessionCookieOptions(req, maxAge) {
  const options = {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
  };
  if (maxAge != null) options.maxAge = maxAge;
  return options;
}

function isHttpsRequest(req) {
  const mode = String(config.cookieSecure || 'auto').toLowerCase();
  if (mode === 'true') return true;
  if (mode === 'false') return false;
  const forwarded = req.headers['x-forwarded-proto'];
  const firstValue = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const protocol = typeof firstValue === 'string' ? firstValue.split(',')[0].trim().toLowerCase() : '';
  return req.secure === true || protocol === 'https';
}
