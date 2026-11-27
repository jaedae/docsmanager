import { Router } from 'express';
import multer from 'multer';
import { HttpError, asyncHandler } from '../httpError.js';
import { resolveUploadMime, uploadMimeInfo } from '../services/library.js';
import { convertMeetingDocument, saveMeetingRecording, summarizeMeetingDocument } from '../services/meetings.js';

const MEETING_MAX_BYTES = 200 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MEETING_MAX_BYTES,
    files: 1,
    fields: 8,
    fieldSize: 16 * 1024,
    parts: 12,
  },
  fileFilter(req, file, callback) {
    const mimeType = resolveUploadMime(file.mimetype, file.originalname);
    const normalized = String(file.mimetype || '').split(';')[0].trim().toLowerCase();
    if (uploadMimeInfo(mimeType)?.extension || normalized === 'video/webm' || normalized === 'audio/webm') {
      callback(null, true);
      return;
    }
    callback(new HttpError(400, '녹음 파일 형식이 올바르지 않습니다.'));
  },
});

const router = Router();

router.post('/meetings', upload.single('audio'), asyncHandler(async (req, res) => {
  const file = normalizeMeetingFile(req.file);
  const title = readMeetingTitle(req.body?.title);
  const folderId = readFolderId(req.body?.folderId);
  const result = await saveMeetingRecording(req.user.id, { title, folderId }, file);
  res.status(201).json(result);
}));

router.post('/meetings/:id/summarize', asyncHandler(async (req, res) => {
  const documentId = readDocumentId(req.params.id);
  res.json(await summarizeMeetingDocument(req.user.id, documentId));
}));

router.post('/meetings/:id/convert', asyncHandler(async (req, res) => {
  const documentId = readDocumentId(req.params.id);
  res.json(await convertMeetingDocument(req.user.id, documentId));
}));

function normalizeMeetingFile(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length < 256) {
    throw new HttpError(400, '녹음이 너무 짧거나 비어 있습니다.');
  }
  const normalized = String(file.mimetype || '').split(';')[0].trim().toLowerCase();
  if (normalized === 'video/webm' || normalized === '' || normalized === 'application/octet-stream') {
    file.mimetype = 'audio/webm';
  }
  const mimeInfo = uploadMimeInfo(resolveUploadMime(file.mimetype, 'meeting.webm'));
  if (!mimeInfo) throw new HttpError(400, '녹음 파일 형식이 올바르지 않습니다.');
  file.originalname = `meeting.${mimeInfo.extension}`;
  return file;
}

function readMeetingTitle(value) {
  if (Array.isArray(value)) throw new HttpError(400, '제목이 올바르지 않습니다.');
  const title = String(value || '').trim();
  if (!title) throw new HttpError(400, '제목을 입력해 주세요.');
  if (title.length > 280) throw new HttpError(400, '제목은 280자 이하만 가능합니다.');
  return title;
}

function readFolderId(value) {
  if (Array.isArray(value)) throw new HttpError(400, '폴더 번호가 올바르지 않습니다.');
  const text = String(value || '').trim();
  if (!text) return null;
  if (!/^[1-9]\d*$/.test(text)) throw new HttpError(400, '폴더 번호가 올바르지 않습니다.');
  const id = Number(text);
  if (!Number.isSafeInteger(id)) throw new HttpError(400, '폴더 번호가 올바르지 않습니다.');
  return id;
}

function readDocumentId(value) {
  if (!/^[1-9]\d*$/.test(String(value || ''))) throw new HttpError(400, '문서 번호가 올바르지 않습니다.');
  const id = Number(value);
  if (!Number.isSafeInteger(id)) throw new HttpError(400, '문서 번호가 올바르지 않습니다.');
  return id;
}

export default router;
