import { HttpError } from '../httpError.js';

const ALLOWED_HOSTS = new Set(['docs.google.com', 'drive.google.com']);
const GOOGLE_API_TIMEOUT_MS = 8000;

export function buildPreviewUrl(docType, googleFileId) {
  if (typeof googleFileId !== 'string' || !/^[A-Za-z0-9_-]{10,128}$/.test(googleFileId)) {
    return null;
  }
  if (docType === 'google_doc') {
    return `https://docs.google.com/document/d/${googleFileId}/preview`;
  }
  if (docType === 'google_sheet') {
    return `https://docs.google.com/spreadsheets/d/${googleFileId}/preview`;
  }
  if (docType === 'google_slide') {
    return `https://docs.google.com/presentation/d/${googleFileId}/embed?start=false&loop=false`;
  }
  if (docType === 'google_file') {
    return `https://drive.google.com/file/d/${googleFileId}/preview`;
  }
  return null;
}

export function docTypeFromGoogleMime(mimeType) {
  const mime = String(mimeType || '').toLowerCase();
  if (!mime) return null;
  if (mime.includes('spreadsheet')) return 'google_sheet';
  if (mime.includes('presentation')) return 'google_slide';
  if (mime.includes('document')) return 'google_doc';
  return null;
}

export function parseGoogleLink(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    throw new HttpError(400, '구글 문서 주소가 필요합니다.');
  }
  const trimmedUrl = rawUrl.trim();
  if (trimmedUrl.length > 1000) {
    throw new HttpError(400, '구글 문서 주소가 너무 깁니다.');
  }

  let url;
  try {
    url = new URL(trimmedUrl);
  } catch {
    throw new HttpError(400, '구글 문서 주소 형식이 올바르지 않습니다.');
  }

  if (url.protocol !== 'https:') {
    throw new HttpError(400, '구글 문서 주소는 https만 허용됩니다.');
  }
  if (url.username || url.password) {
    throw new HttpError(400, '구글 문서 주소에 인증 정보를 넣을 수 없습니다.');
  }
  if (url.port && url.port !== '443') {
    throw new HttpError(400, '허용되지 않은 구글 문서 주소입니다.');
  }
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    throw new HttpError(400, '허용되지 않은 구글 문서 주소입니다.');
  }

  const fileIdMatched = url.pathname.match(/\/d\/([A-Za-z0-9_-]{10,128})(?=\/|$)/);
  if (!fileIdMatched) {
    throw new HttpError(400, '구글 파일 ID를 찾을 수 없습니다.');
  }
  const googleFileId = fileIdMatched[1];
  const docType = docTypeFromPath(url.pathname);
  url.hash = '';
  const googleUrl = url.href;
  if (googleUrl.length > 1000) {
    throw new HttpError(400, '구글 문서 주소가 너무 깁니다.');
  }

  return {
    docType,
    googleFileId,
    googleUrl,
    previewUrl: buildPreviewUrl(docType, googleFileId),
  };
}

export async function fetchGoogleFileMetadata(googleFileId, apiKey) {
  if (typeof apiKey !== 'string' || apiKey === '') return { ok: false };
  if (typeof googleFileId !== 'string' || !/^[A-Za-z0-9_-]{10,128}$/.test(googleFileId)) {
    return { ok: false };
  }

  const requestUrl = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(googleFileId)}`);
  requestUrl.searchParams.set('fields', 'name,mimeType');
  requestUrl.searchParams.set('supportsAllDrives', 'true');
  requestUrl.searchParams.set('key', apiKey);
  if (requestUrl.hostname !== 'www.googleapis.com') return { ok: false };

  try {
    const response = await fetch(requestUrl, {
      method: 'GET',
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(GOOGLE_API_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (response.status < 200 || response.status >= 300) {
      await discardResponseBody(response);
      return { ok: false };
    }
    const rawBody = await response.text();
    if (rawBody.length > 100000) return { ok: false };
    const body = JSON.parse(rawBody);
    return {
      ok: true,
      name: typeof body.name === 'string' ? body.name : '',
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : '',
    };
  } catch {
    return { ok: false };
  }
}

function docTypeFromPath(pathname) {
  if (pathname.includes('/spreadsheets/')) return 'google_sheet';
  if (pathname.includes('/presentation/')) return 'google_slide';
  if (pathname.includes('/document/')) return 'google_doc';
  return 'google_file';
}

async function discardResponseBody(response) {
  try {
    await response.text();
  } catch {
    // 오류 본문은 로그에 남기지 않는다. API 키가 주소에 들어 있다.
  }
}
