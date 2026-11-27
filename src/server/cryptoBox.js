import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// 다른 모듈보다 먼저 비밀 키를 읽도록 이 파일에서 .env 를 로드한다.
dotenv.config({ path: path.join(projectRoot, '.env') });

const INITIAL_VECTOR_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

function readSettingsKey() {
  const settingsSecretHex = process.env.SETTINGS_SECRET ?? '';
  if (!/^[0-9a-fA-F]{64}$/.test(settingsSecretHex)) {
    throw new Error('SETTINGS_SECRET은 64자리 hex(32바이트)여야 합니다.');
  }
  return Buffer.from(settingsSecretHex, 'hex');
}

// 프로세스 시작 시 형식이 잘못되면 여기서 바로 실패한다.
const settingsKey = readSettingsKey();

export function encryptText(plainText) {
  if (typeof plainText !== 'string') {
    throw new Error('암호화할 값이 문자열이 아닙니다.');
  }
  const initialVector = randomBytes(INITIAL_VECTOR_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', settingsKey, initialVector);
  const ciphertext = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  if (authTag.length !== AUTH_TAG_LENGTH) {
    throw new Error('암호화 인증 태그 길이가 올바르지 않습니다.');
  }
  return Buffer.concat([initialVector, authTag, ciphertext]).toString('base64');
}

export function decryptText(encodedText) {
  if (typeof encodedText !== 'string' || encodedText.length === 0) {
    throw new Error('암호문이 비어 있습니다.');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encodedText)) {
    throw new Error('암호문 형식이 올바르지 않습니다.');
  }
  const packed = Buffer.from(encodedText, 'base64');
  if (packed.length < INITIAL_VECTOR_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error('암호문 길이가 올바르지 않습니다.');
  }
  const initialVector = packed.subarray(0, INITIAL_VECTOR_LENGTH);
  const authTag = packed.subarray(INITIAL_VECTOR_LENGTH, INITIAL_VECTOR_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = packed.subarray(INITIAL_VECTOR_LENGTH + AUTH_TAG_LENGTH);
  const decipher = createDecipheriv('aes-256-gcm', settingsKey, initialVector);
  decipher.setAuthTag(authTag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('암호문을 복호화할 수 없습니다.');
  }
}
