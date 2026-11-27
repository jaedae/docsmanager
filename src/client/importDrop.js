import { createFolder, uploadDocument } from './api.js';

const ITEM_MIME = 'application/x-docsmain-item';
const ALLOWED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.html', '.htm', '.md', '.markdown', '.txt', '.csv', '.webm', '.ogg', '.wav', '.mp3', '.m4a'];
const MAX_DROP_ITEMS = 80;
const MAX_DROP_DEPTH = 6;

export function writeDragItem(dataTransfer, item) {
  const payload = JSON.stringify({
    kind: item.kind,
    id: item.id,
    parentId: item.parentId ?? null,
  });
  dataTransfer.setData(ITEM_MIME, payload);
  dataTransfer.setData('text/plain', payload);
  dataTransfer.effectAllowed = 'move';
}

export function readDragItem(dataTransfer) {
  const raw = dataTransfer?.getData(ITEM_MIME) || dataTransfer?.getData('text/plain') || '';
  if (!raw.startsWith('{')) return null;

  try {
    const parsed = JSON.parse(raw);
    const id = Number(parsed.id);
    if ((parsed.kind !== 'folder' && parsed.kind !== 'document') || !Number.isInteger(id) || id <= 0) return null;
    const parentId = parsed.parentId == null ? null : Number(parsed.parentId);
    return {
      kind: parsed.kind,
      id,
      parentId: Number.isInteger(parentId) && parentId > 0 ? parentId : null,
    };
  } catch (error) {
    return null;
  }
}

export function dragTransferHasPayload(dataTransfer) {
  const types = [...(dataTransfer?.types || [])].map((type) => String(type).toLowerCase());
  return types.includes(ITEM_MIME) || types.includes('files');
}

function hasAllowedExtension(fileName) {
  const lowerName = String(fileName || '').toLowerCase();
  return ALLOWED_EXTENSIONS.some((extension) => lowerName.endsWith(extension));
}

function collectEntries(dataTransfer) {
  const items = [...(dataTransfer?.items || [])];
  const entries = [];

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry) {
      entries.push(entry);
      continue;
    }
    const file = item.getAsFile?.();
    if (file) entries.push(file);
  }

  if (entries.length > 0) return entries;
  return [...(dataTransfer?.files || [])];
}

function readDirectoryEntries(directoryReader) {
  return new Promise((resolve, reject) => {
    const entries = [];

    function readBatch() {
      directoryReader.readEntries((batch) => {
        if (!batch?.length) {
          resolve(entries);
          return;
        }
        entries.push(...batch);
        readBatch();
      }, reject);
    }

    readBatch();
  });
}

function fileFromEntry(entry) {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

async function uploadFile(file, parentFolderId) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('title', String(file.name || '문서').slice(0, 300));
  if (parentFolderId != null) formData.append('folderId', String(parentFolderId));
  const created = await uploadDocument(formData);
  if (!created?.id) throw new Error('문서를 추가하지 못했습니다.');
}

async function importEntry(entry, parentFolderId, stats, depth) {
  if (stats.total >= MAX_DROP_ITEMS) {
    stats.stopped = true;
    return;
  }

  if (entry instanceof File || entry.isFile) {
    const file = entry instanceof File ? entry : await fileFromEntry(entry);
    const fileName = file?.name || entry.name || '파일';
    if (!hasAllowedExtension(fileName)) {
      stats.skipped.push(fileName);
      return;
    }
    stats.total += 1;
    await uploadFile(file, parentFolderId);
    stats.added += 1;
    return;
  }

  if (!entry.isDirectory) return;
  if (depth >= MAX_DROP_DEPTH) {
    stats.skipped.push(entry.name || '폴더');
    return;
  }

  const folderName = String(entry.name || '폴더').trim().slice(0, 200);
  if (!folderName) return;
  stats.total += 1;
  const created = await createFolder({ name: folderName, parentId: parentFolderId ?? null });
  if (!created?.id) throw new Error('폴더를 추가하지 못했습니다.');
  stats.added += 1;

  const children = await readDirectoryEntries(entry.createReader());
  for (const child of children) {
    if (stats.stopped) return;
    await importEntry(child, created.id, stats, depth + 1);
  }
}

export async function importDroppedItems(dataTransfer, parentFolderId) {
  const entries = collectEntries(dataTransfer);
  if (entries.length === 0) {
    throw new Error('넣을 문서나 폴더가 없습니다.');
  }

  const stats = { added: 0, skipped: [], total: 0, stopped: false };
  for (const entry of entries) {
    if (stats.stopped) break;
    await importEntry(entry, parentFolderId ?? null, stats, 0);
  }

  if (stats.added === 0) {
    const skippedName = stats.skipped[0] ? ` (${stats.skipped[0]})` : '';
    throw new Error(`추가할 수 있는 문서나 폴더가 없습니다${skippedName}.`);
  }

  const notes = [];
  if (stats.skipped.length > 0) notes.push(`제외 ${stats.skipped.length}개`);
  if (stats.stopped) notes.push('한 번에 80개까지만 넣었습니다');
  return {
    added: stats.added,
    message: notes.length > 0 ? `${stats.added}개를 넣었습니다. ${notes.join(', ')}.` : `${stats.added}개를 넣었습니다.`,
  };
}
