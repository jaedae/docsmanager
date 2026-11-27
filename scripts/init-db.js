import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(projectRoot, '.env') });

try {
  await initDatabase();
} catch (error) {
  process.stderr.write(`데이터베이스 초기화에 실패했습니다. (${safeErrorCode(error)})\n`);
  process.exitCode = 1;
}

async function initDatabase() {
  const dbName = process.env.DB_NAME || 'docsmain';
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) {
    throw errorWithCode('DB_NAME');
  }
  const dbUser = process.env.DB_USER ?? '';
  if (!dbUser) throw errorWithCode('DB_USER');
  const dbPort = parsePort(process.env.DB_PORT || '3306');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: dbPort,
    user: dbUser,
    password: process.env.DB_PASSWORD ?? '',
    multipleStatements: true,
    charset: 'utf8mb4',
    dateStrings: true,
  });

  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    await connection.query(`USE \`${dbName}\``);
    const schemaPath = path.join(projectRoot, 'documents', 'database', 'schema.sql');
    const schemaSql = await fs.readFile(schemaPath, 'utf8');
    if (!schemaSql.trim()) throw errorWithCode('SCHEMA_EMPTY');
    await connection.query(schemaSql);
    process.stdout.write('데이터베이스 스키마를 적용했습니다.\n');
  } finally {
    await connection.end();
  }
}

function parsePort(value) {
  if (!/^\d+$/.test(String(value))) throw errorWithCode('DB_PORT');
  const port = Number(value);
  if (port < 1 || port > 65535) throw errorWithCode('DB_PORT');
  return port;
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
  return 'DB_INIT_ERROR';
}
