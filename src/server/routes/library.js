import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { config } from '../config.js';
import { asyncHandler, HttpError } from '../httpError.js';
import {
  browseLibrary,
  createDocument,
  createFolder,
  createUploadedDocument,
  getDocument,
  listTree,
  moveDocumentToTrash,
  moveFolderToTrash,
  permanentlyDeleteDocument,
  permanentlyDeleteFolder,
  readDocumentFile,
  resolveUploadMime,
  restoreDocument,
  restoreFolder,
  updateDocument,
  updateFolder,
  uploadMimeInfo,
} from '../services/library.js';

const folderNameSchema = z.string().trim().min(1, '이름을 입력해 주세요.').max(200, '이름은 200자 이하만 가능합니다.');
const optionalFolderIdSchema = z.number({ invalid_type_error: '폴더 번호가 올바르지 않습니다.' })
  .int('폴더 번호가 올바르지 않습니다.')
  .positive('폴더 번호가 올바르지 않습니다.')
  .nullable()
  .optional();
const contentTextSchema = z.string().max(1048576, '본문이 너무 깁니다.').nullable().optional();
const docTypeSchema = z.enum(
  ['markdown', 'note', 'html', 'google_doc', 'google_sheet', 'google_slide', 'google_file', 'pdf', 'image', 'file'],
  { errorMap: () => ({ message: '문서 종류가 올바르지 않습니다.' }) },
);

const createFolderSchema = z.object({
  name: folderNameSchema,
  parentId: optionalFolderIdSchema,
});
const updateFolderSchema = z.object({
  name: folderNameSchema.optional(),
  parentId: optionalFolderIdSchema,
}).refine((value) => value.name !== undefined || value.parentId !== undefined, {
  message: '수정할 값이 없습니다.',
});
const createDocumentSchema = z.object({
  title: z.string().trim().min(1, '제목을 입력해 주세요.').max(300, '제목은 300자 이하만 가능합니다.'),
  docType: docTypeSchema,
  folderId: optionalFolderIdSchema,
  contentText: contentTextSchema,
  googleUrl: z.string().max(1000, '구글 문서 주소가 너무 깁니다.').nullable().optional(),
});
const updateDocumentSchema = z.object({
  title: z.string().trim().min(1, '제목을 입력해 주세요.').max(300, '제목은 300자 이하만 가능합니다.').optional(),
  folderId: optionalFolderIdSchema,
  contentText: contentTextSchema,
  googleUrl: z.string().max(1000, '구글 문서 주소가 너무 깁니다.').nullable().optional(),
  isFavorite: z.boolean({ invalid_type_error: '즐겨찾기 값이 올바르지 않습니다.' }).optional(),
}).refine((value) => (
  value.title !== undefined
  || value.folderId !== undefined
  || value.contentText !== undefined
  || value.googleUrl !== undefined
  || value.isFavorite !== undefined
), { message: '수정할 값이 없습니다.' });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxUploadBytes,
    files: 1,
    fields: 8,
    fieldSize: 16 * 1024,
    parts: 12,
  },
  fileFilter(req, file, callback) {
    if (!uploadMimeInfo(resolveUploadMime(file.mimetype, file.originalname))) {
      callback(new HttpError(400, '허용되지 않은 파일 형식입니다.'));
      return;
    }
    callback(null, true);
  },
});

const router = Router();

router.get('/library/tree', asyncHandler(async (req, res) => {
  res.json(await listTree(req.user.id));
}));

router.get('/library/browse', asyncHandler(async (req, res) => {
  const result = await browseLibrary(req.user.id, {
    folderId: readQueryId(req.query.folderId),
    view: readQueryText(req.query.view),
    keyword: readQueryText(req.query.q),
    sort: readQueryText(req.query.sort),
  });
  res.json(result);
}));

router.post('/folders', asyncHandler(async (req, res) => {
  const input = createFolderSchema.parse(req.body ?? {});
  const folder = await createFolder(req.user.id, input);
  res.status(201).json(folder);
}));

router.patch('/folders/:id', asyncHandler(async (req, res) => {
  const input = updateFolderSchema.parse(req.body ?? {});
  const folder = await updateFolder(req.user.id, parseRouteId(req.params.id), input);
  res.json(folder);
}));

router.delete('/folders/:id/permanent', asyncHandler(async (req, res) => {
  await permanentlyDeleteFolder(req.user.id, parseRouteId(req.params.id));
  res.status(204).end();
}));

router.post('/folders/:id/restore', asyncHandler(async (req, res) => {
  const folder = await restoreFolder(req.user.id, parseRouteId(req.params.id));
  res.json(folder);
}));

router.delete('/folders/:id', asyncHandler(async (req, res) => {
  await moveFolderToTrash(req.user.id, parseRouteId(req.params.id));
  res.status(204).end();
}));

router.post('/documents/upload', upload.single('file'), asyncHandler(async (req, res) => {
  const document = await createUploadedDocument(req.user.id, {
    title: formText(req.body?.title),
    folderId: formFolderId(req.body?.folderId),
  }, req.file);
  res.status(201).json(document);
}));

router.post('/documents', asyncHandler(async (req, res) => {
  const input = createDocumentSchema.parse(req.body ?? {});
  const document = await createDocument(req.user.id, input);
  res.status(201).json(document);
}));

router.get('/documents/:id/file', asyncHandler(async (req, res) => {
  const fileInfo = await readDocumentFile(req.user.id, parseRouteId(req.params.id));
  await sendDiskFile(res, fileInfo.absolutePath, fileHeaders(fileInfo));
}));

router.get('/documents/:id', asyncHandler(async (req, res) => {
  res.json(await getDocument(req.user.id, parseRouteId(req.params.id)));
}));

router.patch('/documents/:id', asyncHandler(async (req, res) => {
  const input = updateDocumentSchema.parse(req.body ?? {});
  const document = await updateDocument(req.user.id, parseRouteId(req.params.id), input);
  res.json(document);
}));

router.delete('/documents/:id/permanent', asyncHandler(async (req, res) => {
  await permanentlyDeleteDocument(req.user.id, parseRouteId(req.params.id));
  res.status(204).end();
}));

router.post('/documents/:id/restore', asyncHandler(async (req, res) => {
  const document = await restoreDocument(req.user.id, parseRouteId(req.params.id));
  res.json(document);
}));

router.delete('/documents/:id', asyncHandler(async (req, res) => {
  await moveDocumentToTrash(req.user.id, parseRouteId(req.params.id));
  res.status(204).end();
}));

export default router;

function parseRouteId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new HttpError(400, '번호가 올바르지 않습니다.');
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id)) {
    throw new HttpError(400, '번호가 올바르지 않습니다.');
  }
  return id;
}

function readQueryText(value) {
  if (value == null) return '';
  if (Array.isArray(value) || typeof value !== 'string') {
    throw new HttpError(400, '쿼리 값이 올바르지 않습니다.');
  }
  return value;
}

function readQueryId(value) {
  const text = readQueryText(value).trim();
  if (!text) return null;
  if (!/^[1-9]\d*$/.test(text)) {
    throw new HttpError(400, '폴더 번호가 올바르지 않습니다.');
  }
  const id = Number(text);
  if (!Number.isSafeInteger(id)) {
    throw new HttpError(400, '폴더 번호가 올바르지 않습니다.');
  }
  return id;
}

function formText(value) {
  if (value == null) return '';
  if (Array.isArray(value)) throw new HttpError(400, '요청 값이 올바르지 않습니다.');
  return String(value);
}

function formFolderId(value) {
  const text = formText(value).trim();
  if (!text) return null;
  if (!/^[1-9]\d*$/.test(text)) {
    throw new HttpError(400, '폴더 번호가 올바르지 않습니다.');
  }
  const id = Number(text);
  if (!Number.isSafeInteger(id)) {
    throw new HttpError(400, '폴더 번호가 올바르지 않습니다.');
  }
  return id;
}

function fileHeaders(fileInfo) {
  const mimeType = allowedResponseMime(fileInfo.mimeType);
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Content-Type': mimeType.startsWith('text/') ? `${mimeType}; charset=utf-8` : mimeType,
    'Cache-Control': 'private, no-store',
  };
  if (mimeType === 'text/html' || fileInfo.docType === 'html') {
    headers['Content-Security-Policy'] = "sandbox; default-src 'none'";
    headers['Content-Disposition'] = contentDisposition('inline', fileInfo.originalName);
    return headers;
  }
  if (mimeType === 'image/svg+xml') {
    headers['Content-Security-Policy'] = "default-src 'none'";
    headers['Content-Disposition'] = contentDisposition('inline', fileInfo.originalName);
    return headers;
  }
  const inline = mimeType === 'application/pdf' || mimeType.startsWith('image/') || mimeType.startsWith('audio/');
  headers['Content-Disposition'] = contentDisposition(inline ? 'inline' : 'attachment', fileInfo.originalName);
  return headers;
}

function allowedResponseMime(mimeType) {
  if (uploadMimeInfo(mimeType)) return mimeType;
  return 'application/octet-stream';
}

function contentDisposition(kind, originalName) {
  const cleaned = String(originalName || 'download').replace(/[\r\n";\\]/g, '').slice(0, 300) || 'download';
  const asciiName = cleaned.replace(/[^\x20-\x7E]/g, '_') || 'download';
  return `${kind}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(cleaned)}`;
}

function sendDiskFile(res, absolutePath, headers) {
  return new Promise((resolve, reject) => {
    res.sendFile(absolutePath, { headers, dotfiles: 'deny' }, (error) => {
      if (!error) {
        resolve();
        return;
      }
      if (error.status === 404) {
        reject(new HttpError(404, '파일을 찾을 수 없습니다.'));
        return;
      }
      reject(error);
    });
  });
}
