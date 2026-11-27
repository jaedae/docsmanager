import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { config } from '../config.js';
import { HttpError } from '../httpError.js';
import { MINUTES_JSON_SHAPE, MINUTES_SCHEMA, MINUTES_SYSTEM_PROMPT, toMinutesReport } from './minutesReport.js';

const MODEL_FILE = 'kanana-1.5-2.1b-instruct-2505-Q5_K_M.gguf';
const MODEL_BYTES = 1_736_633_056;
const MODEL_SHA256 = 'a4b364d492a3fa6fa94206c30edc088185870861737e37aeee8f3874eafbd95f';
const SERVER_DIRECTORY = path.join(config.projectRoot, 'bin', 'llama-b12808');
const SERVER_PATH = path.join(SERVER_DIRECTORY, 'llama-server');
const READY_TIMEOUT_MS = 180000;
const COMPLETION_TIMEOUT_MS = 10 * 60 * 1000;
const OUTPUT_TOKENS = 2500;

let engine = null;
let starting = null;

export async function summarizeMeetingUtterances(utterances) {
  const prompt = buildSummaryPrompt(utterances);
  const content = await complete(prompt);
  const parsed = readJsonObject(content);
  return toMinutesReport(parsed);
}

async function complete(prompt) {
  const current = await ensureEngine();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COMPLETION_TIMEOUT_MS);
  try {
    const response = await fetch(`http://127.0.0.1:${current.port}/completion`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${current.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt,
        n_predict: OUTPUT_TOKENS,
        temperature: 0,
        cache_prompt: true,
        json_schema: MINUTES_SCHEMA,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new HttpError(500, '로컬 회의록 모델이 요약을 만들지 못했습니다.');
    }
    const body = await response.json();
    const content = typeof body?.content === 'string' ? body.content : '';
    if (!content.trim()) throw new HttpError(500, '로컬 회의록 모델의 응답이 비어 있습니다.');
    if (body?.stop_type === 'limit') throw new HttpError(500, '회의록 요약이 길어 잘렸습니다.');
    return content;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error?.name === 'AbortError') throw new HttpError(500, '회의록 요약 응답이 시간 안에 오지 않았습니다.');
    throw new HttpError(500, '로컬 회의록 모델에 연결하지 못했습니다.');
  } finally {
    clearTimeout(timer);
  }
}

function buildSummaryPrompt(utterances) {
  const lines = [];
  let used = 0;
  for (const utterance of utterances) {
    const text = String(utterance.text || '').trim();
    if (!text) continue;
    const speaker = utterance.speaker || '화자 미상';
    const line = `[${stamp(utterance.start)}] ${speaker}: ${text.slice(0, 1000)}`;
    if (used + line.length > 12000) break;
    lines.push(line);
    used += line.length;
  }
  const user = [
    '## 대화 원문',
    lines.join('\n'),
    '',
    '위 대화 원문으로 회의록 템플릿의 칸을 채워라. 대화에서 실제로 오간 내용만 쓴다.',
    '',
    '답은 아래 키만 가진 회의록 JSON 객체 하나만 출력한다. 설명, Markdown, 코드 펜스는 넣지 않는다.',
    MINUTES_JSON_SHAPE,
  ].join('\n');
  return [
    '<|begin_of_text|><|start_header_id|>system<|end_header_id|>',
    '',
    MINUTES_SYSTEM_PROMPT,
    '<|eot_id|><|start_header_id|>user<|end_header_id|>',
    '',
    user,
    '<|eot_id|><|start_header_id|>assistant<|end_header_id|>',
    '',
  ].join('\n');
}

function stamp(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minute = Math.floor(total / 60);
  const second = total % 60;
  return `${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`;
}

function readJsonObject(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const source = fenced?.[1] ?? text;
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start < 0 || end <= start) throw new HttpError(500, '회의록 모델 응답을 읽지 못했습니다.');
  try {
    return JSON.parse(source.slice(start, end + 1));
  } catch (error) {
    throw new HttpError(500, '회의록 모델 응답을 읽지 못했습니다.');
  }
}

async function ensureEngine() {
  if (engine && !engine.process.killed && engine.process.exitCode == null) return engine;
  if (starting) return starting;
  starting = startEngine().finally(() => {
    starting = null;
  });
  return starting;
}

async function startEngine() {
  const modelPath = path.join(config.projectRoot, 'models', MODEL_FILE);
  const modelStat = await stat(modelPath).catch(() => null);
  if (!modelStat || modelStat.size !== MODEL_BYTES) {
    throw new HttpError(500, '회의록 요약 모델을 아직 받지 못했습니다. 모델 받기가 끝난 뒤 다시 변환해 주세요.');
  }
  const digest = await sha256File(modelPath);
  if (digest !== MODEL_SHA256) {
    throw new HttpError(500, '회의록 요약 모델 파일이 올바르지 않습니다.');
  }
  const port = await reservePort();
  const apiKey = randomBytes(24).toString('hex');
  const child = spawn(SERVER_PATH, [
    '-m', modelPath,
    '--host', '127.0.0.1',
    '--port', String(port),
    '--api-key', apiKey,
    '-c', '8192',
    '-np', '1',
    '-ngl', '0',
    '-fa', 'on',
    '-ctk', 'q8_0',
    '-ctv', 'q8_0',
    '--no-webui',
    '--no-slots',
    '--offline',
    '--log-disable',
  ], {
    env: { ...process.env, LD_LIBRARY_PATH: SERVER_DIRECTORY },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr = `${stderr}${chunk}`.slice(-1500);
  });
  const ready = await waitUntilReady(port, child);
  if (!ready) {
    child.kill('SIGTERM');
    throw new HttpError(500, stderr.trim() || '로컬 회의록 모델을 시작하지 못했습니다.');
  }
  engine = { process: child, port, apiKey };
  child.on('exit', () => {
    if (engine?.process === child) engine = null;
  });
  return engine;
}

process.on('exit', () => {
  engine?.process.kill('SIGTERM');
});

function waitUntilReady(port, child) {
  const started = Date.now();
  return new Promise((resolve) => {
    const timer = setInterval(async () => {
      if (child.exitCode != null || Date.now() - started > READY_TIMEOUT_MS) {
        clearInterval(timer);
        resolve(false);
        return;
      }
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`);
        if (response.ok) {
          clearInterval(timer);
          resolve(true);
        }
      } catch (error) {
        // 모델이 메모리에 올라올 때까지 건강 확인을 반복한다.
      }
    }, 500);
  });
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}
