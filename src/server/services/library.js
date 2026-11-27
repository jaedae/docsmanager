import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { formatDateTime, pool, withTransaction } from '../db.js';
import { HttpError } from '../httpError.js';
import {
  buildPreviewUrl,
  docTypeFromGoogleMime,
  fetchGoogleFileMetadata,
  parseGoogleLink,
} from './googleLinks.js';
import { readDecryptedGoogleApiKey } from './settings.js';

const FOLDER_COLUMNS = 'id, parent_id, name, sort_order, deleted_at, created_at, updated_at';
const DOCUMENT_SUMMARY_COLUMNS = `id, folder_id, title, doc_type, google_url, google_file_id,
  mime_type, file_size, original_name, is_favorite, sort_order, deleted_at, created_at, updated_at`;
const DOCUMENT_DETAIL_COLUMNS = `${DOCUMENT_SUMMARY_COLUMNS}, content_text, storage_name`;

const CREATABLE_DOC_TYPES = new Set([
  'markdown',
  'note',
  'html',
  'google_doc',
  'google_sheet',
  'google_slide',
  'google_file',
]);
const TEXT_DOC_TYPES = new Set(['markdown', 'note', 'html']);
const BROWSE_VIEWS = new Set(['all', 'favorites', 'trash']);
const FOLDER_ORDER_SQL = {
  updated: 'updated_at DESC, id DESC',
  name: 'name ASC, id ASC',
};
const DOCUMENT_ORDER_SQL = {
  updated: 'updated_at DESC, id DESC',
  name: 'title ASC, id ASC',
};
const UPLOAD_MIME = {
  'application/pdf': { docType: 'pdf', extension: 'pdf' },
  'image/png': { docType: 'image', extension: 'png' },
  'image/jpeg': { docType: 'image', extension: 'jpg' },
  'image/gif': { docType: 'image', extension: 'gif' },
  'image/webp': { docType: 'image', extension: 'webp' },
  'image/svg+xml': { docType: 'image', extension: 'svg' },
  'text/html': { docType: 'html', extension: 'html' },
  'text/markdown': { docType: 'markdown', extension: 'md' },
  'text/plain': { docType: 'file', extension: 'txt' },
  'text/csv': { docType: 'file', extension: 'csv' },
  'audio/webm': { docType: 'file', extension: 'webm' },
  'audio/ogg': { docType: 'file', extension: 'ogg' },
  'audio/wav': { docType: 'file', extension: 'wav' },
  'audio/wave': { docType: 'file', extension: 'wav' },
  'audio/x-wav': { docType: 'file', extension: 'wav' },
  'audio/mpeg': { docType: 'file', extension: 'mp3' },
  'audio/mp4': { docType: 'file', extension: 'm4a' },
};
const EXTENSION_MIME = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  html: 'text/html',
  htm: 'text/html',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
};
const TEXT_CONTENT_MIME = new Set(['text/html', 'text/markdown', 'text/plain']);
const MAX_TEXT_BYTES = 512 * 1024;
const MAX_CONTENT_CHARS = 1048576;
const SAFE_STORAGE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|gif|webp|svg|html|md|txt|csv|webm|ogg|wav|mp3|m4a)$/;
// LIKE 와일드카드는 ! 로 이스케이프한다. 역슬래시 SQL 모드에 의존하지 않는다.
const LIKE_ESCAPE = "ESCAPE '!'";

export function uploadMimeInfo(mimeType) {
  return UPLOAD_MIME[normalizeMime(mimeType)] || null;
}

// 브라우저가 md/html을 octet-stream이나 text/plain으로 보내는 경우를 확장자로 보정한다.
export function resolveUploadMime(mimeType, originalName) {
  const normalized = normalizeMime(mimeType);
  if (normalized === 'text/x-markdown') return 'text/markdown';
  const extension = path.extname(String(originalName || '')).slice(1).toLowerCase();
  const extensionMime = EXTENSION_MIME[extension] || '';
  const mimeIsGeneric = normalized === '' || normalized === 'application/octet-stream' || normalized === 'text/plain';
  if (mimeIsGeneric && extensionMime) return extensionMime;
  if (UPLOAD_MIME[normalized]) return normalized;
  return normalized;
}

export async function listTree(ownerUserId) {
  const [folderRows] = await pool.query(
    `SELECT ${FOLDER_COLUMNS}
     FROM folders
     WHERE owner_user_id = ? AND deleted_at IS NULL
     ORDER BY sort_order ASC, name ASC, id ASC`,
    [ownerUserId],
  );
  const [documentRows] = await pool.query(
    `SELECT ${DOCUMENT_SUMMARY_COLUMNS}
     FROM documents
     WHERE owner_user_id = ? AND deleted_at IS NULL
     ORDER BY sort_order ASC, title ASC, id ASC`,
    [ownerUserId],
  );
  return {
    folders: folderRows.map(toFolderDto),
    documents: documentRows.map(toDocumentSummary),
  };
}

export async function listChildren(ownerUserId, parentId) {
  const folderId = parentId == null ? null : normalizeFolderId(parentId);
  if (folderId != null) await requireActiveFolder(ownerUserId, folderId);
  const [folderRows] = await pool.query(
    `SELECT ${FOLDER_COLUMNS}
     FROM folders
     WHERE owner_user_id = ? AND deleted_at IS NULL AND parent_id <=> ?
     ORDER BY sort_order ASC, name ASC, id ASC`,
    [ownerUserId, folderId],
  );
  const [documentRows] = await pool.query(
    `SELECT ${DOCUMENT_SUMMARY_COLUMNS}
     FROM documents
     WHERE owner_user_id = ? AND deleted_at IS NULL AND folder_id <=> ?
     ORDER BY sort_order ASC, title ASC, id ASC`,
    [ownerUserId, folderId],
  );
  return {
    folders: folderRows.map(toFolderDto),
    documents: documentRows.map(toDocumentSummary),
  };
}

export async function browseLibrary(ownerUserId, query) {
  const view = query.view || 'all';
  const sort = query.sort || 'updated';
  if (!BROWSE_VIEWS.has(view)) {
    throw new HttpError(400, '보기 값이 올바르지 않습니다.');
  }
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : '';
  if (keyword.length > 200) {
    throw new HttpError(400, '검색어는 200자 이하만 가능합니다.');
  }

  if (view === 'favorites') {
    return {
      breadcrumb: [],
      folders: [],
      documents: await queryFavoriteDocuments(ownerUserId, keyword, sort),
    };
  }
  if (view === 'trash') {
    return {
      breadcrumb: [],
      folders: await queryTrashFolders(ownerUserId, keyword, sort),
      documents: await queryTrashDocuments(ownerUserId, keyword, sort),
    };
  }

  const folderId = query.folderId == null || query.folderId === '' ? null : normalizeFolderId(query.folderId);
  const breadcrumb = folderId == null ? [] : await buildBreadcrumb(ownerUserId, folderId);
  return {
    breadcrumb,
    folders: await queryChildFolders(ownerUserId, folderId, keyword, sort),
    documents: await queryChildDocuments(ownerUserId, folderId, keyword, sort),
  };
}

export async function searchDocuments(ownerUserId, keyword) {
  const cleaned = typeof keyword === 'string' ? keyword.trim() : '';
  if (!cleaned) throw new HttpError(400, '검색어를 입력해 주세요.');
  if (cleaned.length > 200) throw new HttpError(400, '검색어는 200자 이하만 가능합니다.');
  const pattern = `%${escapeLike(cleaned)}%`;
  const [rows] = await pool.query(
    `SELECT ${DOCUMENT_SUMMARY_COLUMNS}
     FROM documents
     WHERE owner_user_id = ?
       AND deleted_at IS NULL
       AND (title LIKE ? ${LIKE_ESCAPE} OR content_text LIKE ? ${LIKE_ESCAPE})
     ORDER BY updated_at DESC, id DESC`,
    [ownerUserId, pattern, pattern],
  );
  return { documents: rows.map(toDocumentSummary) };
}

export async function createFolder(ownerUserId, input) {
  const name = requireFolderName(input.name);
  const parentId = normalizeFolderId(input.parentId);
  await requireActiveFolder(ownerUserId, parentId);
  await assertFolderNameAvailable(pool, ownerUserId, parentId, name, 0);
  const [result] = await pool.query(
    `INSERT INTO folders (owner_user_id, parent_id, name, sort_order)
     VALUES (?, ?, ?, 0)`,
    [ownerUserId, parentId, name],
  );
  return requireFolderDto(ownerUserId, Number(result.insertId));
}

export async function updateFolder(ownerUserId, folderId, input) {
  const existing = await findFolder(pool, ownerUserId, folderId);
  if (!existing) throw new HttpError(404, '폴더를 찾을 수 없습니다.');
  if (existing.deleted_at != null) {
    throw new HttpError(409, '휴지통에 있는 폴더는 수정할 수 없습니다.');
  }
  if (input.name === undefined && input.parentId === undefined) {
    throw new HttpError(400, '수정할 값이 없습니다.');
  }

  const nextName = input.name === undefined ? existing.name : requireFolderName(input.name);
  const nextParentId = input.parentId === undefined
    ? nullableId(existing.parent_id)
    : normalizeFolderId(input.parentId);
  if (input.parentId !== undefined && nextParentId != null) {
    await requireActiveFolder(ownerUserId, nextParentId);
  }
  if (input.parentId !== undefined) {
    await assertNoFolderCycle(ownerUserId, folderId, nextParentId);
  }
  await assertFolderNameAvailable(pool, ownerUserId, nextParentId, nextName, folderId);
  await pool.query(
    `UPDATE folders
     SET name = ?, parent_id = ?
     WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL`,
    [nextName, nextParentId, folderId, ownerUserId],
  );
  return requireFolderDto(ownerUserId, folderId);
}

export async function moveFolderToTrash(ownerUserId, folderId) {
  await withTransaction(async (connection) => {
    const folder = await lockFolder(connection, ownerUserId, folderId);
    if (!folder || folder.deleted_at != null) {
      throw new HttpError(404, '폴더를 찾을 수 없습니다.');
    }
    const folderIds = await listDescendantFolderIds(connection, ownerUserId, folderId);
    const [stampRows] = await connection.query('SELECT CURRENT_TIMESTAMP(3) AS deleted_at');
    const deletedAt = stampRows[0].deleted_at;
    const marks = sqlPlaceholders(folderIds);
    await connection.query(
      `UPDATE folders
       SET deleted_at = ?
       WHERE owner_user_id = ? AND deleted_at IS NULL AND id IN (${marks})`,
      [deletedAt, ownerUserId, ...folderIds],
    );
    await connection.query(
      `UPDATE documents
       SET deleted_at = ?
       WHERE owner_user_id = ? AND deleted_at IS NULL AND folder_id IN (${marks})`,
      [deletedAt, ownerUserId, ...folderIds],
    );
  });
}

export async function restoreFolder(ownerUserId, folderId) {
  return withTransaction(async (connection) => {
    const folder = await lockFolder(connection, ownerUserId, folderId);
    if (!folder || folder.deleted_at == null) {
      throw new HttpError(404, '폴더를 찾을 수 없습니다.');
    }
    if (folder.parent_id != null) {
      const parent = await findFolder(connection, ownerUserId, Number(folder.parent_id));
      if (!parent) throw new HttpError(404, '폴더를 찾을 수 없습니다.');
      if (parent.deleted_at != null) {
        throw new HttpError(409, '상위 폴더가 휴지통에 있어 먼저 상위 폴더를 복원해야 합니다.');
      }
    }

    const subtreeIds = await listDescendantFolderIds(connection, ownerUserId, folderId);
    const subtreeMarks = sqlPlaceholders(subtreeIds);
    const [restoreRows] = await connection.query(
      `SELECT id, parent_id, name
       FROM folders
       WHERE owner_user_id = ?
         AND id IN (${subtreeMarks})
         AND (id = ? OR deleted_at = ?)`,
      [ownerUserId, ...subtreeIds, folderId, folder.deleted_at],
    );

    const seenNames = new Set();
    for (const row of restoreRows) {
      const parentKey = row.parent_id == null ? 'root' : String(row.parent_id);
      const nameKey = `${parentKey}\0${row.name}`;
      if (seenNames.has(nameKey)) {
        throw new HttpError(409, '같은 위치에 같은 이름의 폴더가 있습니다.');
      }
      seenNames.add(nameKey);
      await assertFolderNameAvailable(connection, ownerUserId, row.parent_id, row.name, Number(row.id));
    }

    const restoreIds = restoreRows.map((row) => Number(row.id));
    if (!restoreIds.includes(folderId)) {
      throw new HttpError(404, '폴더를 찾을 수 없습니다.');
    }
    const restoreMarks = sqlPlaceholders(restoreIds);
    await connection.query(
      `UPDATE folders
       SET deleted_at = NULL
       WHERE owner_user_id = ? AND id IN (${restoreMarks})`,
      [ownerUserId, ...restoreIds],
    );
    await connection.query(
      `UPDATE documents
       SET deleted_at = NULL
       WHERE owner_user_id = ?
         AND folder_id IN (${restoreMarks})
         AND deleted_at = ?`,
      [ownerUserId, ...restoreIds, folder.deleted_at],
    );
    const restored = await findFolder(connection, ownerUserId, folderId);
    if (!restored) throw new HttpError(404, '폴더를 찾을 수 없습니다.');
    return toFolderDto(restored);
  });
}

export async function permanentlyDeleteFolder(ownerUserId, folderId) {
  await withTransaction(async (connection) => {
    const folder = await lockFolder(connection, ownerUserId, folderId);
    if (!folder) throw new HttpError(404, '폴더를 찾을 수 없습니다.');
    const folderIds = await listDescendantFolderIds(connection, ownerUserId, folderId);
    await deleteFolderTreeFromLeaves(connection, ownerUserId, folderIds);
  });
}

export async function createDocument(ownerUserId, input) {
  const requestedType = requireCreatableDocType(input.docType);
  let title = requireDocumentTitle(input.title);
  const folderId = normalizeFolderId(input.folderId);
  await requireActiveFolder(ownerUserId, folderId);

  let docType = requestedType;
  let googleUrl = null;
  let googleFileId = null;
  if (isGoogleDocType(requestedType)) {
    const resolved = await resolveGoogleDocument(ownerUserId, input.googleUrl, title, true);
    title = resolved.title;
    docType = resolved.docType;
    googleUrl = resolved.googleUrl;
    googleFileId = resolved.googleFileId;
  } else if (typeof input.googleUrl === 'string' && input.googleUrl.trim() !== '') {
    throw new HttpError(400, '구글 문서 주소는 구글 문서에만 사용할 수 있습니다.');
  }

  const contentText = input.contentText === undefined ? null : input.contentText;
  assertContentText(contentText);
  const [result] = await pool.query(
    `INSERT INTO documents
      (owner_user_id, folder_id, title, doc_type, google_url, google_file_id, content_text)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [ownerUserId, folderId, title, docType, googleUrl, googleFileId, contentText],
  );
  return getDocument(ownerUserId, Number(result.insertId));
}

export async function createUploadedDocument(ownerUserId, input, file) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new HttpError(400, '파일이 필요합니다.');
  }
  const mimeType = resolveUploadMime(file.mimetype, file.originalname);
  const mimeInfo = uploadMimeInfo(mimeType);
  if (!mimeInfo) throw new HttpError(400, '허용되지 않은 파일 형식입니다.');
  const sizeLimit = Number.isSafeInteger(input.sizeLimit) && input.sizeLimit > 0
    ? input.sizeLimit
    : config.maxUploadBytes;
  if (file.buffer.length > sizeLimit) {
    throw new HttpError(400, '업로드 파일이 너무 큽니다.');
  }

  const folderId = normalizeFolderId(input.folderId);
  await requireActiveFolder(ownerUserId, folderId);
  const originalName = originalBaseName(file.originalname);
  const title = typeof input.title === 'string' && input.title.trim()
    ? requireDocumentTitle(input.title)
    : titleFromOriginalName(originalName);
  const storageName = `${randomUUID()}.${mimeInfo.extension}`;
  const contentText = TEXT_CONTENT_MIME.has(mimeType) && file.buffer.length <= MAX_TEXT_BYTES
    ? file.buffer.toString('utf8')
    : null;
  const absolutePath = await writeOwnedUpload(ownerUserId, storageName, file.buffer);

  let documentId;
  try {
    const [result] = await pool.query(
      `INSERT INTO documents
        (owner_user_id, folder_id, title, doc_type, storage_name, original_name,
         mime_type, file_size, content_text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ownerUserId,
        folderId,
        title,
        mimeInfo.docType,
        storageName,
        originalName,
        mimeType,
        file.buffer.length,
        contentText,
      ],
    );
    documentId = Number(result.insertId);
  } catch (error) {
    await fs.unlink(absolutePath).catch(() => {});
    throw error;
  }
  return getDocument(ownerUserId, documentId);
}

export async function readStoredUploadPath(ownerUserId, documentId) {
  const row = await findDocument(pool, ownerUserId, documentId);
  if (!row) throw new HttpError(404, '문서를 찾을 수 없습니다.');
  if (!row.storage_name) throw new HttpError(400, '저장된 파일이 없습니다.');
  const absolutePath = resolveOwnedUploadPath(ownerUserId, row.storage_name);
  return assertRealFileInsideUpload(absolutePath);
}

export async function getDocument(ownerUserId, documentId) {
  const row = await findDocument(pool, ownerUserId, documentId);
  if (!row) throw new HttpError(404, '문서를 찾을 수 없습니다.');
  return toDocumentDetail(row);
}

export async function updateDocument(ownerUserId, documentId, input) {
  const existing = await findDocument(pool, ownerUserId, documentId);
  if (!existing) throw new HttpError(404, '문서를 찾을 수 없습니다.');
  if (existing.deleted_at != null) {
    throw new HttpError(409, '휴지통에 있는 문서는 수정할 수 없습니다.');
  }

  const assignments = [];
  const params = [];
  const assign = (column, value) => {
    assignments.push(`${column} = ?`);
    params.push(value);
  };

  if (input.title !== undefined) assign('title', requireDocumentTitle(input.title));
  if (input.folderId !== undefined) {
    const folderId = normalizeFolderId(input.folderId);
    await requireActiveFolder(ownerUserId, folderId);
    assign('folder_id', folderId);
  }
  if (input.contentText !== undefined) {
    if (!TEXT_DOC_TYPES.has(existing.doc_type)) {
      throw new HttpError(400, '이 문서 종류는 본문을 저장할 수 없습니다.');
    }
    assertContentText(input.contentText);
    assign('content_text', input.contentText);
  }
  if (input.isFavorite !== undefined) {
    if (typeof input.isFavorite !== 'boolean') {
      throw new HttpError(400, '즐겨찾기 값이 올바르지 않습니다.');
    }
    assign('is_favorite', input.isFavorite ? 1 : 0);
  }
  if (input.googleUrl !== undefined) {
    if (!isGoogleDocType(existing.doc_type)) {
      throw new HttpError(400, '구글 문서 주소는 구글 문서에서만 수정할 수 있습니다.');
    }
    const resolved = await resolveGoogleDocument(ownerUserId, input.googleUrl, existing.title, false);
    assign('doc_type', resolved.docType);
    assign('google_url', resolved.googleUrl);
    assign('google_file_id', resolved.googleFileId);
  }
  if (assignments.length === 0) {
    throw new HttpError(400, '수정할 값이 없습니다.');
  }

  params.push(documentId, ownerUserId);
  await pool.query(
    `UPDATE documents
     SET ${assignments.join(', ')}
     WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL`,
    params,
  );
  return getDocument(ownerUserId, documentId);
}

export async function moveDocumentToTrash(ownerUserId, documentId) {
  const [result] = await pool.query(
    `UPDATE documents
     SET deleted_at = CURRENT_TIMESTAMP(3)
     WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL`,
    [documentId, ownerUserId],
  );
  if (result.affectedRows !== 1) {
    throw new HttpError(404, '문서를 찾을 수 없습니다.');
  }
}

export async function restoreDocument(ownerUserId, documentId) {
  const existing = await findDocument(pool, ownerUserId, documentId);
  if (!existing || existing.deleted_at == null) {
    throw new HttpError(404, '문서를 찾을 수 없습니다.');
  }
  if (existing.folder_id != null) {
    const folder = await findFolder(pool, ownerUserId, Number(existing.folder_id));
    if (!folder) throw new HttpError(404, '문서를 찾을 수 없습니다.');
    if (folder.deleted_at != null) {
      throw new HttpError(409, '상위 폴더가 휴지통에 있어 먼저 상위 폴더를 복원해야 합니다.');
    }
  }
  await pool.query(
    `UPDATE documents
     SET deleted_at = NULL
     WHERE id = ? AND owner_user_id = ? AND deleted_at IS NOT NULL`,
    [documentId, ownerUserId],
  );
  return getDocument(ownerUserId, documentId);
}

export async function permanentlyDeleteDocument(ownerUserId, documentId) {
  const existing = await findDocument(pool, ownerUserId, documentId);
  if (!existing) throw new HttpError(404, '문서를 찾을 수 없습니다.');
  await removeOwnedUpload(ownerUserId, existing.storage_name);
  const [result] = await pool.query(
    'DELETE FROM documents WHERE id = ? AND owner_user_id = ?',
    [documentId, ownerUserId],
  );
  if (result.affectedRows !== 1) {
    throw new HttpError(404, '문서를 찾을 수 없습니다.');
  }
}

export async function readDocumentFile(ownerUserId, documentId) {
  const document = await findDocument(pool, ownerUserId, documentId);
  if (!document) throw new HttpError(404, '문서를 찾을 수 없습니다.');
  if (!document.storage_name) throw new HttpError(404, '파일을 찾을 수 없습니다.');
  const absolutePath = resolveOwnedUploadPath(ownerUserId, document.storage_name);
  const realPath = await assertRealFileInsideUpload(absolutePath);
  return {
    absolutePath: realPath,
    mimeType: document.mime_type || 'application/octet-stream',
    originalName: document.original_name || 'download',
    docType: document.doc_type,
  };
}

async function queryChildFolders(ownerUserId, parentId, keyword, sort) {
  const conditions = ['owner_user_id = ?', 'deleted_at IS NULL', 'parent_id <=> ?'];
  const params = [ownerUserId, parentId];
  if (keyword) {
    conditions.push(`name LIKE ? ${LIKE_ESCAPE}`);
    params.push(`%${escapeLike(keyword)}%`);
  }
  const [rows] = await pool.query(
    `SELECT ${FOLDER_COLUMNS}
     FROM folders
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${folderOrderSql(sort)}`,
    params,
  );
  return rows.map(toFolderDto);
}

async function queryChildDocuments(ownerUserId, folderId, keyword, sort) {
  const conditions = ['owner_user_id = ?', 'deleted_at IS NULL', 'folder_id <=> ?'];
  const params = [ownerUserId, folderId];
  appendDocumentKeyword(conditions, params, keyword);
  const [rows] = await pool.query(
    `SELECT ${DOCUMENT_SUMMARY_COLUMNS}
     FROM documents
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${documentOrderSql(sort)}`,
    params,
  );
  return rows.map(toDocumentSummary);
}

async function queryFavoriteDocuments(ownerUserId, keyword, sort) {
  const conditions = ['owner_user_id = ?', 'deleted_at IS NULL', 'is_favorite = 1'];
  const params = [ownerUserId];
  appendDocumentKeyword(conditions, params, keyword);
  const [rows] = await pool.query(
    `SELECT ${DOCUMENT_SUMMARY_COLUMNS}
     FROM documents
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${documentOrderSql(sort)}`,
    params,
  );
  return rows.map(toDocumentSummary);
}

async function queryTrashFolders(ownerUserId, keyword, sort) {
  const conditions = ['owner_user_id = ?', 'deleted_at IS NOT NULL'];
  const params = [ownerUserId];
  if (keyword) {
    conditions.push(`name LIKE ? ${LIKE_ESCAPE}`);
    params.push(`%${escapeLike(keyword)}%`);
  }
  const [rows] = await pool.query(
    `SELECT ${FOLDER_COLUMNS}
     FROM folders
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${folderOrderSql(sort)}`,
    params,
  );
  return rows.map(toFolderDto);
}

async function queryTrashDocuments(ownerUserId, keyword, sort) {
  const conditions = ['owner_user_id = ?', 'deleted_at IS NOT NULL'];
  const params = [ownerUserId];
  appendDocumentKeyword(conditions, params, keyword);
  const [rows] = await pool.query(
    `SELECT ${DOCUMENT_SUMMARY_COLUMNS}
     FROM documents
     WHERE ${conditions.join(' AND ')}
     ORDER BY ${documentOrderSql(sort)}`,
    params,
  );
  return rows.map(toDocumentSummary);
}

function appendDocumentKeyword(conditions, params, keyword) {
  if (!keyword) return;
  conditions.push(`(title LIKE ? ${LIKE_ESCAPE} OR content_text LIKE ? ${LIKE_ESCAPE})`);
  const pattern = `%${escapeLike(keyword)}%`;
  params.push(pattern, pattern);
}

function folderOrderSql(sort) {
  const orderSql = FOLDER_ORDER_SQL[sort];
  if (!orderSql) throw new HttpError(400, '정렬 값이 올바르지 않습니다.');
  return orderSql;
}

function documentOrderSql(sort) {
  const orderSql = DOCUMENT_ORDER_SQL[sort];
  if (!orderSql) throw new HttpError(400, '정렬 값이 올바르지 않습니다.');
  return orderSql;
}

async function buildBreadcrumb(ownerUserId, folderId) {
  const crumbs = [];
  let currentId = folderId;
  const seen = new Set();
  while (currentId != null) {
    if (seen.has(currentId) || seen.size > 200) {
      throw new HttpError(400, '폴더 계층이 순환합니다.');
    }
    seen.add(currentId);
    const folder = await findFolder(pool, ownerUserId, currentId);
    if (!folder || folder.deleted_at != null) {
      throw new HttpError(404, '폴더를 찾을 수 없습니다.');
    }
    crumbs.push({ id: Number(folder.id), name: folder.name });
    currentId = folder.parent_id == null ? null : Number(folder.parent_id);
  }
  crumbs.reverse();
  return crumbs;
}

async function resolveGoogleDocument(ownerUserId, googleUrl, fallbackTitle, fillTitleFromApi) {
  const parsed = parseGoogleLink(googleUrl);
  let docType = parsed.docType;
  let title = requireDocumentTitle(fallbackTitle);
  const apiKey = await readDecryptedGoogleApiKey(ownerUserId);
  if (apiKey) {
    const metadata = await fetchGoogleFileMetadata(parsed.googleFileId, apiKey);
    if (metadata.ok) {
      const mimeDocType = docTypeFromGoogleMime(metadata.mimeType);
      if (mimeDocType) docType = mimeDocType;
      if (fillTitleFromApi && metadata.name.trim()) {
        title = requireDocumentTitle(metadata.name);
      }
    }
  }
  return {
    title,
    docType,
    googleUrl: parsed.googleUrl,
    googleFileId: parsed.googleFileId,
  };
}

async function requireFolderDto(ownerUserId, folderId) {
  const folder = await findFolder(pool, ownerUserId, folderId);
  if (!folder) throw new HttpError(404, '폴더를 찾을 수 없습니다.');
  return toFolderDto(folder);
}

async function findFolder(executor, ownerUserId, folderId) {
  const [rows] = await executor.query(
    `SELECT ${FOLDER_COLUMNS}
     FROM folders
     WHERE id = ? AND owner_user_id = ?
     LIMIT 1`,
    [folderId, ownerUserId],
  );
  return rows[0] || null;
}

async function findDocument(executor, ownerUserId, documentId) {
  const [rows] = await executor.query(
    `SELECT ${DOCUMENT_DETAIL_COLUMNS}
     FROM documents
     WHERE id = ? AND owner_user_id = ?
     LIMIT 1`,
    [documentId, ownerUserId],
  );
  return rows[0] || null;
}

async function lockFolder(connection, ownerUserId, folderId) {
  const [rows] = await connection.query(
    `SELECT ${FOLDER_COLUMNS}
     FROM folders
     WHERE id = ? AND owner_user_id = ?
     LIMIT 1
     FOR UPDATE`,
    [folderId, ownerUserId],
  );
  return rows[0] || null;
}

async function requireActiveFolder(ownerUserId, folderId) {
  if (folderId == null) return null;
  const folder = await findFolder(pool, ownerUserId, folderId);
  if (!folder || folder.deleted_at != null) {
    throw new HttpError(404, '폴더를 찾을 수 없습니다.');
  }
  return folder;
}

async function assertFolderNameAvailable(executor, ownerUserId, parentId, name, excludeFolderId) {
  const [rows] = await executor.query(
    `SELECT id
     FROM folders
     WHERE owner_user_id = ?
       AND deleted_at IS NULL
       AND name = ?
       AND parent_id <=> ?
       AND id <> ?
     LIMIT 1`,
    [ownerUserId, name, parentId, excludeFolderId ?? 0],
  );
  if (rows.length > 0) {
    throw new HttpError(409, '같은 위치에 같은 이름의 폴더가 있습니다.');
  }
}

async function assertNoFolderCycle(ownerUserId, folderId, nextParentId) {
  let currentId = nextParentId;
  const seen = new Set();
  while (currentId != null) {
    if (currentId === folderId) {
      throw new HttpError(400, '폴더를 자신의 하위로 이동할 수 없습니다.');
    }
    if (seen.has(currentId) || seen.size > 200) {
      throw new HttpError(400, '폴더 계층이 순환합니다.');
    }
    seen.add(currentId);
    const [rows] = await pool.query(
      'SELECT parent_id FROM folders WHERE id = ? AND owner_user_id = ? LIMIT 1',
      [currentId, ownerUserId],
    );
    if (rows.length === 0) {
      throw new HttpError(404, '폴더를 찾을 수 없습니다.');
    }
    currentId = rows[0].parent_id == null ? null : Number(rows[0].parent_id);
  }
}

async function listDescendantFolderIds(connection, ownerUserId, rootFolderId) {
  const collected = [];
  let frontier = [rootFolderId];
  const seen = new Set();
  while (frontier.length > 0) {
    const current = frontier.filter((id) => !seen.has(id));
    if (current.length === 0) break;
    if (seen.size + current.length > 5000) {
      throw new HttpError(400, '폴더 계층이 너무 깊습니다.');
    }
    for (const id of current) seen.add(id);
    collected.push(...current);
    const marks = sqlPlaceholders(current);
    const [rows] = await connection.query(
      `SELECT id
       FROM folders
       WHERE owner_user_id = ? AND parent_id IN (${marks})`,
      [ownerUserId, ...current],
    );
    frontier = rows.map((row) => Number(row.id)).filter((id) => !seen.has(id));
  }
  return collected;
}

async function deleteFolderTreeFromLeaves(connection, ownerUserId, folderIds) {
  const remaining = new Set(folderIds);
  while (remaining.size > 0) {
    const remainingIds = [...remaining];
    const remainingMarks = sqlPlaceholders(remainingIds);
    const [childRows] = await connection.query(
      `SELECT parent_id
       FROM folders
       WHERE owner_user_id = ? AND parent_id IN (${remainingMarks})`,
      [ownerUserId, ...remainingIds],
    );
    const parentIds = new Set(childRows.map((row) => Number(row.parent_id)));
    const leafIds = remainingIds.filter((id) => !parentIds.has(id));
    if (leafIds.length === 0) {
      throw new Error('폴더 계층을 삭제할 수 없습니다.');
    }
    const leafMarks = sqlPlaceholders(leafIds);
    const [files] = await connection.query(
      `SELECT storage_name
       FROM documents
       WHERE owner_user_id = ? AND folder_id IN (${leafMarks})`,
      [ownerUserId, ...leafIds],
    );
    for (const file of files) {
      await removeOwnedUpload(ownerUserId, file.storage_name);
    }
    await connection.query(
      `DELETE FROM documents
       WHERE owner_user_id = ? AND folder_id IN (${leafMarks})`,
      [ownerUserId, ...leafIds],
    );
    await connection.query(
      `DELETE FROM folders
       WHERE owner_user_id = ? AND id IN (${leafMarks})`,
      [ownerUserId, ...leafIds],
    );
    for (const leafId of leafIds) remaining.delete(leafId);
  }
}

function resolveOwnedUploadPath(ownerUserId, storageName) {
  const userIdText = String(ownerUserId);
  if (!/^[1-9][0-9]*$/.test(userIdText) || !SAFE_STORAGE_NAME.test(String(storageName || ''))) {
    throw new HttpError(400, '업로드 경로가 올바르지 않습니다.');
  }
  const uploadRoot = path.resolve(config.uploadDir);
  const absolutePath = path.resolve(uploadRoot, userIdText, storageName);
  const relativePath = path.relative(uploadRoot, absolutePath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new HttpError(400, '업로드 경로가 올바르지 않습니다.');
  }
  return absolutePath;
}

async function assertRealFileInsideUpload(absolutePath) {
  const uploadRoot = path.resolve(config.uploadDir);
  let realRoot;
  let realFile;
  try {
    realRoot = await fs.realpath(uploadRoot);
    realFile = await fs.realpath(absolutePath);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new HttpError(404, '파일을 찾을 수 없습니다.');
    }
    throw error;
  }
  const relativePath = path.relative(realRoot, realFile);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new HttpError(400, '업로드 경로가 올바르지 않습니다.');
  }
  return realFile;
}

async function writeOwnedUpload(ownerUserId, storageName, bytes) {
  const absolutePath = resolveOwnedUploadPath(ownerUserId, storageName);
  const directory = path.dirname(absolutePath);
  await fs.mkdir(directory, { recursive: true });
  const realDirectory = await realDirectoryInsideUpload(directory);
  const finalPath = path.join(realDirectory, path.basename(absolutePath));
  try {
    await fs.writeFile(finalPath, bytes, { flag: 'wx', mode: 0o644 });
  } catch (error) {
    await fs.unlink(finalPath).catch(() => {});
    throw error;
  }
  return finalPath;
}

async function realDirectoryInsideUpload(directory) {
  const uploadRoot = path.resolve(config.uploadDir);
  let realRoot;
  let realDirectory;
  try {
    realRoot = await fs.realpath(uploadRoot);
    realDirectory = await fs.realpath(directory);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error('업로드 폴더를 확인하지 못했습니다.');
    }
    throw error;
  }
  const relativePath = path.relative(realRoot, realDirectory);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new HttpError(400, '업로드 경로가 올바르지 않습니다.');
  }
  return realDirectory;
}

async function removeOwnedUpload(ownerUserId, storageName) {
  if (!storageName || !SAFE_STORAGE_NAME.test(String(storageName))) return;
  const absolutePath = resolveOwnedUploadPath(ownerUserId, storageName);
  let realFile;
  try {
    realFile = await assertRealFileInsideUpload(absolutePath);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return;
    throw error;
  }
  await fs.unlink(realFile);
}

function toFolderDto(row) {
  return {
    id: requiredId(row.id),
    parentId: nullableId(row.parent_id),
    name: row.name,
    sortOrder: Number(row.sort_order) || 0,
    deletedAt: formatDateTime(row.deleted_at),
    createdAt: formatDateTime(row.created_at),
    updatedAt: formatDateTime(row.updated_at),
  };
}

function toDocumentSummary(row) {
  return {
    id: requiredId(row.id),
    folderId: nullableId(row.folder_id),
    title: row.title,
    docType: row.doc_type,
    googleUrl: row.google_url,
    googleFileId: row.google_file_id,
    previewUrl: buildPreviewUrl(row.doc_type, row.google_file_id),
    mimeType: row.mime_type,
    fileSize: toFileSize(row.file_size),
    originalName: row.original_name,
    isFavorite: toBooleanFlag(row.is_favorite),
    sortOrder: Number(row.sort_order) || 0,
    deletedAt: formatDateTime(row.deleted_at),
    createdAt: formatDateTime(row.created_at),
    updatedAt: formatDateTime(row.updated_at),
  };
}

function toDocumentDetail(row) {
  return {
    ...toDocumentSummary(row),
    contentText: row.content_text == null ? null : String(row.content_text),
  };
}

function requiredId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('식별자를 변환할 수 없습니다.');
  }
  return id;
}

function nullableId(value) {
  if (value == null) return null;
  return requiredId(value);
}

function toFileSize(value) {
  if (value == null) return null;
  const size = typeof value === 'bigint' ? Number(value) : Number(value);
  if (!Number.isSafeInteger(size) || size < 0) return null;
  return size;
}

function toBooleanFlag(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1;
  if (typeof value === 'bigint') return value === 1n;
  if (typeof value === 'string') return value === '1';
  if (Buffer.isBuffer(value)) return value.length > 0 && value[0] !== 0;
  return false;
}

function requireFolderName(name) {
  if (typeof name !== 'string') throw new HttpError(400, '이름이 올바르지 않습니다.');
  const trimmed = name.trim();
  if (!trimmed) throw new HttpError(400, '이름을 입력해 주세요.');
  if (trimmed.length > 200) throw new HttpError(400, '이름은 200자 이하만 가능합니다.');
  return trimmed;
}

function requireDocumentTitle(title) {
  if (typeof title !== 'string') throw new HttpError(400, '제목이 올바르지 않습니다.');
  const trimmed = title.trim();
  if (!trimmed) throw new HttpError(400, '제목을 입력해 주세요.');
  if (trimmed.length > 300) throw new HttpError(400, '제목은 300자 이하만 가능합니다.');
  return trimmed;
}

function requireCreatableDocType(docType) {
  if (docType === 'pdf' || docType === 'image' || docType === 'file') {
    throw new HttpError(400, '파일은 업로드로 추가해 주세요.');
  }
  if (!CREATABLE_DOC_TYPES.has(docType)) {
    throw new HttpError(400, '문서 종류가 올바르지 않습니다.');
  }
  return docType;
}

function isGoogleDocType(docType) {
  return typeof docType === 'string' && docType.startsWith('google_');
}

function assertContentText(contentText) {
  if (contentText == null) return;
  if (typeof contentText !== 'string') {
    throw new HttpError(400, '본문 형식이 올바르지 않습니다.');
  }
  if (contentText.length > MAX_CONTENT_CHARS) {
    throw new HttpError(400, '본문이 너무 깁니다.');
  }
}

function normalizeFolderId(folderId) {
  if (folderId == null || folderId === '') return null;
  const id = Number(folderId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new HttpError(400, '폴더 번호가 올바르지 않습니다.');
  }
  return id;
}

function normalizeMime(mimeType) {
  return String(mimeType || '').split(';')[0].trim().toLowerCase();
}

function originalBaseName(originalName) {
  const normalized = String(originalName || 'file').replace(/\\/g, '/');
  const baseName = path.posix.basename(normalized).replace(/[\u0000-\u001f]/g, '');
  const sliced = Array.from(baseName).slice(0, 300).join('');
  if (!sliced || sliced === '.' || sliced === '..') return 'file';
  return sliced;
}

function titleFromOriginalName(originalName) {
  const withoutExtension = originalName.replace(/\.[^.]+$/, '').trim();
  const title = withoutExtension || originalName.trim() || '파일';
  return requireDocumentTitle(title);
}

function escapeLike(keyword) {
  return keyword.replace(/[!%_]/g, (character) => `!${character}`);
}

function sqlPlaceholders(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('쿼리 조건이 비어 있습니다.');
  }
  return values.map(() => '?').join(', ');
}
