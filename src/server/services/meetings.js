import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { config } from '../config.js';
import { HttpError } from '../httpError.js';
import { summarizeMeetingUtterances } from './localLlm.js';
import { renderMinutesMarkdown } from './minutesReport.js';
import { createDocument, createFolder, createUploadedDocument, getDocument, listTree, readStoredUploadPath } from './library.js';

const MEETING_MAX_BYTES = 200 * 1024 * 1024;
const TEMP_MEETING_FOLDER_NAME = '회의록 임시';
const FFMPEG_PATH = '/usr/bin/ffmpeg';
const FFPROBE_PATH = '/usr/bin/ffprobe';
const WHISPER_MODEL = 'small';
const ENGINE_READY_MS = 120000;
const FFMPEG_TIMEOUT_MS = 180000;
const TRANSCRIBE_TIMEOUT_MS = 20 * 60 * 1000;

const pythonPath = path.join(config.projectRoot, '.venv-whisper', 'bin', 'python');
const transcribeScriptPath = path.join(config.projectRoot, 'scripts', 'meeting_transcribe.py');

let whisperWorker = null;
let readyPromise = null;
let activeJob = null;
const pendingJobs = [];

export async function saveMeetingRecording(ownerUserId, input, file) {
  const sessionFolder = await ensureRecordingFolder(ownerUserId, new Date());
  const audioDocument = await createUploadedDocument(ownerUserId, {
    title: `${input.title} 녹음`,
    folderId: sessionFolder.id,
    sizeLimit: MEETING_MAX_BYTES,
  }, file);
  return { audioDocument, sessionFolder, transcriptDocument: null, summaryDocument: null, conversionError: '' };
}

export async function convertMeetingDocument(ownerUserId, documentId) {
  const audioDocument = await getDocument(ownerUserId, documentId);
  if (!String(audioDocument.mimeType || '').startsWith('audio/')) {
    throw new HttpError(400, '녹음 파일만 텍스트로 변환할 수 있습니다.');
  }
  const title = meetingTitleFromAudio(audioDocument.title);
  const converted = await convertStoredAudio(ownerUserId, audioDocument.id, title);
  return {
    audioDocument,
    sessionFolder: { id: audioDocument.folderId, name: '', parentId: null },
    transcriptDocument: converted.transcriptDocument,
    summaryDocument: null,
    conversionError: '',
  };
}

export async function summarizeMeetingDocument(ownerUserId, documentId) {
  const transcriptDocument = await getDocument(ownerUserId, documentId);
  if (transcriptDocument.docType !== 'markdown' || !transcriptDocument.contentText) {
    throw new HttpError(400, '받아쓰기 문서만 회의록으로 변환할 수 있습니다.');
  }
  const utterances = utterancesFromTranscript(transcriptDocument.contentText);
  if (utterances.length === 0) throw new HttpError(400, '받아쓰기에서 말을 찾지 못했습니다.');
  const title = transcriptDocument.title.replace(/ 받아쓰기$/, '').trim() || transcriptDocument.title;
  const summary = await summarizeTranscript(ownerUserId, title, transcriptDocument.folderId, utterances);
  if (!summary.document) throw new HttpError(500, summary.error || '회의록 문서를 만들지 못했습니다.');
  return { summaryDocument: summary.document, conversionError: '' };
}

async function convertStoredAudio(ownerUserId, documentId, title) {
  const sourcePath = await readStoredUploadPath(ownerUserId, documentId);
  const folderId = (await getDocument(ownerUserId, documentId)).folderId;
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'docsmain-meeting-'));
  try {
    const channelCount = await countAudioChannels(sourcePath);
    const segments = channelCount >= 2
      ? await transcribeStereoMeeting(sourcePath, temporary)
      : await transcribeMonoMeeting(sourcePath, temporary);
    const transcriptDocument = await createDocument(ownerUserId, {
      title: `${title} 받아쓰기`,
      docType: 'markdown',
      folderId,
      contentText: buildMinutesMarkdown(title, segments, channelCount >= 2),
    });
    return { transcriptDocument };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

// 녹음은 항상 회의록 임시 폴더 아래 년월일시분 폴더에 둔다.
async function ensureRecordingFolder(ownerUserId, recordedAt) {
  const tempFolder = await ensureNamedFolder(ownerUserId, TEMP_MEETING_FOLDER_NAME, null);
  const baseName = formatRecordingFolderName(recordedAt);
  const tree = await listTree(ownerUserId);
  const siblingNames = new Set(
    tree.folders.filter((folder) => folder.parentId === tempFolder.id).map((folder) => folder.name),
  );
  let folderName = baseName;
  let sequence = 2;
  while (siblingNames.has(folderName)) {
    folderName = `${baseName}-${sequence}`;
    sequence += 1;
  }
  return createFolder(ownerUserId, { name: folderName, parentId: tempFolder.id });
}

async function ensureNamedFolder(ownerUserId, name, parentId) {
  const tree = await listTree(ownerUserId);
  const existing = tree.folders.find((folder) => folder.parentId === parentId && folder.name === name);
  if (existing) return existing;
  try {
    return await createFolder(ownerUserId, { name, parentId });
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error;
    const again = await listTree(ownerUserId);
    const created = again.folders.find((folder) => folder.parentId === parentId && folder.name === name);
    if (!created) throw error;
    return created;
  }
}

function formatRecordingFolderName(recordedAt) {
  const year = recordedAt.getFullYear();
  const month = pad(recordedAt.getMonth() + 1);
  const day = pad(recordedAt.getDate());
  const hour = pad(recordedAt.getHours());
  const minute = pad(recordedAt.getMinutes());
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

function utterancesFromTranscript(markdown) {
  const utterances = [];
  for (const line of String(markdown || '').split('\n')) {
    const matched = /^- (\d{2}:\d{2}(?::\d{2})?)(?: (나|스피커))? (.+)$/.exec(line.trim());
    if (!matched) continue;
    const parts = matched[1].split(':').map((part) => Number(part));
    const start = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
    utterances.push({ start, speaker: matched[2] || '', text: matched[3].trim() });
  }
  return utterances;
}

async function summarizeTranscript(ownerUserId, title, folderId, segments) {
  const utterances = segments.filter((segment) => segment.text);
  if (utterances.length === 0) return { document: null, error: '' };
  try {
    const report = await summarizeMeetingUtterances(utterances);
    const document = await createDocument(ownerUserId, {
      title: `${title} 회의록`,
      docType: 'markdown',
      folderId,
      contentText: renderMinutesMarkdown(report),
    });
    return { document, error: '' };
  } catch (error) {
    const message = error instanceof HttpError && error.message
      ? error.message
      : '회의록 요약에 실패했습니다.';
    return { document: null, error: `${message} 받아쓰기 문서는 저장되었습니다.` };
  }
}

async function transcribeMonoMeeting(sourcePath, temporary) {
  const wavPath = path.join(temporary, 'speech.wav');
  await runCommand(FFMPEG_PATH, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    sourcePath,
    '-ac',
    '1',
    '-ar',
    '16000',
    wavPath,
  ], FFMPEG_TIMEOUT_MS, '음성 변환');
  return labeledSegments(await transcribeWav(wavPath), '');
}

async function transcribeStereoMeeting(sourcePath, temporary) {
  const microphoneWav = path.join(temporary, 'microphone.wav');
  const speakerWav = path.join(temporary, 'speaker.wav');
  await runCommand(FFMPEG_PATH, [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    sourcePath,
    '-filter_complex',
    'channelsplit=channel_layout=stereo[mic][speaker]',
    '-map',
    '[mic]',
    '-ac',
    '1',
    '-ar',
    '16000',
    microphoneWav,
    '-map',
    '[speaker]',
    '-ac',
    '1',
    '-ar',
    '16000',
    speakerWav,
  ], FFMPEG_TIMEOUT_MS, '음성 변환');
  const microphoneSegments = labeledSegments(await transcribeWav(microphoneWav), '나');
  const speakerSegments = labeledSegments(await transcribeWav(speakerWav), '스피커');
  return [...microphoneSegments, ...speakerSegments].sort((left, right) => left.start - right.start);
}

async function countAudioChannels(sourcePath) {
  const output = await runCommandCapture(FFPROBE_PATH, [
    '-v',
    'error',
    '-select_streams',
    'a:0',
    '-show_entries',
    'stream=channels',
    '-of',
    'csv=p=0',
    sourcePath,
  ], 30000, '음성 정보 확인');
  const channelCount = Number(String(output).trim().split('\n')[0]);
  if (!Number.isInteger(channelCount) || channelCount < 1) return 1;
  return channelCount;
}

function labeledSegments(result, speaker) {
  const segments = Array.isArray(result?.segments) ? result.segments : [];
  return segments.flatMap((segment) => {
    const text = typeof segment.text === 'string' ? segment.text.trim() : '';
    const start = Number(segment.start);
    if (!text) return [];
    return [{ start: Number.isFinite(start) ? start : 0, speaker, text }];
  });
}

function buildMinutesMarkdown(title, segments, separateSources) {
  const recordedAt = new Date();
  const stamp = `${recordedAt.getFullYear()}-${pad(recordedAt.getMonth() + 1)}-${pad(recordedAt.getDate())} ${pad(recordedAt.getHours())}:${pad(recordedAt.getMinutes())}`;
  const sourceLine = separateSources ? '- 녹음: 마이크와 스피커' : '- 녹음: 마이크';
  const lines = [`# ${title}`, '', `- 변환 시각: ${stamp}`, sourceLine, '', '## 받아쓰기', ''];
  const spoken = segments.filter((segment) => segment.text);
  if (spoken.length === 0) {
    lines.push('인식된 말이 없습니다.');
  } else {
    for (const segment of spoken) {
      const speaker = segment.speaker ? `${segment.speaker} ` : '';
      lines.push(`- ${formatClock(segment.start)} ${speaker}${segment.text}`);
    }
  }
  const markdown = lines.join('\n');
  if (markdown.length <= 1048576) return markdown;
  return `${markdown.slice(0, 1048500)}\n\n받아쓰기가 길어 여기서 잘렸습니다.`;
}

function transcribeWav(wavPath) {
  if (wavPath.includes('\n') || wavPath.includes('\r')) {
    return Promise.reject(new HttpError(500, '변환할 음성 경로가 올바르지 않습니다.'));
  }
  return new Promise((resolve, reject) => {
    pendingJobs.push({ wavPath, resolve, reject });
    pumpTranscriptionQueue().catch((error) => {
      reject(error);
    });
  });
}

async function pumpTranscriptionQueue() {
  if (activeJob || pendingJobs.length === 0) return;
  const job = pendingJobs.shift();
  activeJob = job;
  try {
    await ensureWhisperWorker();
    if (!whisperWorker) throw new HttpError(500, '텍스트 변환 엔진을 시작하지 못했습니다.');
    const timer = setTimeout(() => {
      job.reject(new HttpError(500, '텍스트 변환 시간이 너무 오래 걸립니다.'));
      stopWhisperWorker();
    }, TRANSCRIBE_TIMEOUT_MS);
    job.timer = timer;
    whisperWorker.process.stdin.write(`${job.wavPath}\n`);
  } catch (error) {
    activeJob = null;
    job.reject(error instanceof HttpError ? error : new HttpError(500, '텍스트 변환 엔진을 시작하지 못했습니다.'));
    pumpTranscriptionQueue().catch(() => {});
  }
}

function ensureWhisperWorker() {
  if (whisperWorker?.ready) return Promise.resolve();
  if (readyPromise) return readyPromise;

  readyPromise = new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(readyTimer);
      callback(value);
    };
    const readyTimer = setTimeout(() => {
      stopWhisperWorker();
      finish(reject, new HttpError(500, '텍스트 변환 엔진을 준비하지 못했습니다.'));
    }, ENGINE_READY_MS);

    let child;
    try {
      child = spawn(pythonPath, [transcribeScriptPath, WHISPER_MODEL], {
        env: {
          ...process.env,
          HF_HOME: path.join(config.projectRoot, '.cache', 'huggingface'),
          PYTHONUNBUFFERED: '1',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish(reject, new HttpError(500, '텍스트 변환 엔진을 시작하지 못했습니다.'));
      return;
    }

    const worker = { process: child, ready: false, stderr: '' };
    whisperWorker = worker;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      worker.stderr = `${worker.stderr}${chunk}`.slice(-2000);
    });
    const reader = readline.createInterface({ input: child.stdout });
    reader.on('line', (line) => {
      let payload = null;
      try {
        payload = JSON.parse(line);
      } catch (error) {
        return;
      }
      if (!worker.ready) {
        if (payload.error) {
          finish(reject, new HttpError(500, String(payload.error)));
          stopWhisperWorker();
          return;
        }
        if (payload.ready) {
          worker.ready = true;
          finish(resolve);
          pumpTranscriptionQueue().catch(() => {});
        }
        return;
      }
      if (activeJob) {
        const job = activeJob;
        activeJob = null;
        clearTimeout(job.timer);
        if (payload.error) job.reject(new HttpError(500, String(payload.error)));
        else job.resolve(payload);
        pumpTranscriptionQueue().catch(() => {});
      }
    });
    child.on('error', () => {
      finish(reject, new HttpError(500, '텍스트 변환 엔진을 시작하지 못했습니다.'));
      failActiveJob('텍스트 변환이 중단되었습니다.');
      whisperWorker = null;
    });
    child.on('exit', () => {
      finish(reject, new HttpError(500, '텍스트 변환 엔진이 종료되었습니다.'));
      failActiveJob('텍스트 변환이 중단되었습니다.');
      if (whisperWorker === worker) whisperWorker = null;
    });
  }).finally(() => {
    readyPromise = null;
  });

  return readyPromise;
}

function failActiveJob(message) {
  if (!activeJob) return;
  const job = activeJob;
  activeJob = null;
  clearTimeout(job.timer);
  job.reject(new HttpError(500, message));
}

function stopWhisperWorker() {
  const worker = whisperWorker;
  whisperWorker = null;
  if (!worker) return;
  worker.process.kill('SIGTERM');
}

function runCommand(command, args, timeoutMs, label) {
  return runProcess(command, args, timeoutMs, label).then(() => undefined);
}

function runCommandCapture(command, args, timeoutMs, label) {
  return runProcess(command, args, timeoutMs, label);
}

function runProcess(command, args, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new HttpError(500, `${label} 시간이 너무 오래 걸립니다.`));
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout = `${stdout}${chunk}`.slice(-2000);
    });
    child.stderr.on('data', (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-1000);
    });
    child.on('error', () => {
      clearTimeout(timer);
      reject(new HttpError(500, `${label} 프로그램을 실행하지 못했습니다.`));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve(stdout);
        return;
      }
      reject(new HttpError(500, stderr.trim() || `${label}에 실패했습니다.`));
    });
  });
}

function conversionFailureMessage(error) {
  if (error instanceof HttpError && error.message) return `${error.message} 녹음 파일은 저장되었습니다.`;
  return '텍스트 변환에 실패했습니다. 녹음 파일은 저장되었습니다.';
}

function meetingTitleFromAudio(title) {
  const text = String(title || '').trim();
  if (text.endsWith(' 녹음')) return text.slice(0, -3).trim() || text;
  return text || '회의록';
}

function formatClock(value) {
  const seconds = Number(value);
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remain = safeSeconds % 60;
  if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(remain)}`;
  return `${pad(minutes)}:${pad(remain)}`;
}

function pad(value) {
  return String(value).padStart(2, '0');
}
