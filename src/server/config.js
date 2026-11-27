import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './cryptoBox.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: path.join(projectRoot, '.env') });

function readRaw(name) {
  const value = process.env[name];
  return typeof value === 'string' ? value : '';
}

function requireText(name) {
  const value = readRaw(name);
  if (value === '') {
    throw new Error(`${name} 환경 변수가 필요합니다.`);
  }
  return value;
}

function readInteger(name, fallbackText) {
  const text = readRaw(name) || fallbackText;
  if (!/^\d+$/.test(text)) {
    throw new Error(`${name} 환경 변수가 올바르지 않습니다.`);
  }
  return Number(text);
}

function parseSessionLifetime(value) {
  const matched = /^(\d+)([smhd])$/.exec(value);
  if (!matched) {
    return { expiresIn: '12h', maxAgeMs: 12 * 60 * 60 * 1000 };
  }
  const amount = Number(matched[1]);
  const unitMilliseconds = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  const maxAgeMs = amount * unitMilliseconds[matched[2]];
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0) {
    return { expiresIn: '12h', maxAgeMs: 12 * 60 * 60 * 1000 };
  }
  return { expiresIn: value, maxAgeMs };
}

const port = readInteger('PORT', '9220');
if (port < 1 || port > 65535) {
  throw new Error('PORT 환경 변수가 올바르지 않습니다.');
}

const dbPort = readInteger('DB_PORT', '3306');
if (dbPort < 1 || dbPort > 65535) {
  throw new Error('DB_PORT 환경 변수가 올바르지 않습니다.');
}

const maxUploadBytes = readInteger('MAX_UPLOAD_BYTES', '20971520');
if (maxUploadBytes < 1) {
  throw new Error('MAX_UPLOAD_BYTES 환경 변수가 올바르지 않습니다.');
}

const dbName = readRaw('DB_NAME') || 'docsmain';
if (!/^[A-Za-z0-9_]+$/.test(dbName)) {
  throw new Error('DB_NAME은 영문, 숫자, 밑줄만 사용할 수 있습니다.');
}

const cookieName = readRaw('COOKIE_NAME') || 'docsmain_session';
if (!/^[A-Za-z0-9_]+$/.test(cookieName)) {
  throw new Error('COOKIE_NAME은 영문, 숫자, 밑줄만 사용할 수 있습니다.');
}

const sessionLifetime = parseSessionLifetime(readRaw('JWT_EXPIRES_IN') || '12h');
const uploadDirectory = path.resolve(projectRoot, readRaw('UPLOAD_DIR') || 'uploads');

export const config = Object.freeze({
  projectRoot,
  port,
  appBaseUrl: readRaw('APP_BASE_URL'),
  dbHost: readRaw('DB_HOST') || 'localhost',
  dbPort,
  dbUser: requireText('DB_USER'),
  dbPassword: process.env.DB_PASSWORD ?? '',
  dbName,
  jwtSecret: readRaw('JWT_SECRET'),
  jwtExpiresIn: sessionLifetime.expiresIn,
  sessionMaxAgeMs: sessionLifetime.maxAgeMs,
  maxUploadBytes,
  uploadDir: uploadDirectory,
  cookieName,
  cookieSecure: readRaw('COOKIE_SECURE') || 'auto',
});
