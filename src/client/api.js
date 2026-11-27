// 세션 쿠키를 항상 포함하고, 실패하면 서버 message를 Error로 올린다.

async function request(path, options = {}) {
  let response;

  try {
    response = await fetch(path, {
      ...options,
      credentials: 'include',
    });
  } catch (networkError) {
    const error = new Error('서버에 연결하지 못했습니다.');
    error.status = 0;
    throw error;
  }

  if (response.status === 204) {
    return null;
  }

  const rawText = await response.text();
  let data = null;

  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch (parseError) {
      data = { message: '응답을 해석하지 못했습니다.' };
    }
  }

  if (!response.ok) {
    const error = new Error(
      data && typeof data.message === 'string' && data.message
        ? data.message
        : '요청을 처리하지 못했습니다.',
    );
    error.status = response.status;
    throw error;
  }

  return data;
}

function sendJson(path, method, body) {
  return request(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function resourcePath(basePath, resourceId, suffix = '') {
  return `${basePath}/${encodeURIComponent(resourceId)}${suffix}`;
}

export function login(username, password) {
  return sendJson('/api/auth/login', 'POST', { username, password });
}

export function logout() {
  return request('/api/auth/logout', { method: 'POST' });
}

export function fetchMe() {
  return request('/api/auth/me');
}

export function fetchTree() {
  return request('/api/library/tree');
}

export function browse({ folderId = '', view = '', q = '', sort = '' } = {}) {
  const params = new URLSearchParams();
  params.set('folderId', folderId == null ? '' : String(folderId));
  params.set('view', view == null ? '' : String(view));
  params.set('q', q == null ? '' : String(q));
  params.set('sort', sort == null ? '' : String(sort));
  return request(`/api/library/browse?${params.toString()}`);
}

export function createFolder({ name, parentId = null }) {
  return sendJson('/api/folders', 'POST', { name, parentId });
}

export function updateFolder(folderId, changes) {
  return sendJson(resourcePath('/api/folders', folderId), 'PATCH', changes);
}

export function deleteFolder(folderId) {
  return request(resourcePath('/api/folders', folderId), { method: 'DELETE' });
}

export function restoreFolder(folderId) {
  return request(resourcePath('/api/folders', folderId, '/restore'), { method: 'POST' });
}

export function permanentDeleteFolder(folderId) {
  return request(resourcePath('/api/folders', folderId, '/permanent'), { method: 'DELETE' });
}

export function createDocument(documentInput) {
  return sendJson('/api/documents', 'POST', documentInput);
}

export function uploadDocument(formData) {
  // 브라우저가 multipart boundary를 넣어야 하므로 Content-Type은 비운다.
  return request('/api/documents/upload', {
    method: 'POST',
    body: formData,
  });
}

export function fetchDocument(documentId) {
  return request(resourcePath('/api/documents', documentId));
}

export function updateDocument(documentId, changes) {
  return sendJson(resourcePath('/api/documents', documentId), 'PATCH', changes);
}

export function deleteDocument(documentId) {
  return request(resourcePath('/api/documents', documentId), { method: 'DELETE' });
}

export function restoreDocument(documentId) {
  return request(resourcePath('/api/documents', documentId, '/restore'), { method: 'POST' });
}

export function permanentDeleteDocument(documentId) {
  return request(resourcePath('/api/documents', documentId, '/permanent'), { method: 'DELETE' });
}

export function saveMeetingRecording(formData) {
  return request('/api/meetings', {
    method: 'POST',
    body: formData,
  });
}

export function convertMeetingRecording(documentId) {
  return request(resourcePath('/api/meetings', documentId, '/convert'), { method: 'POST' });
}

export function summarizeMeetingRecording(documentId) {
  return request(resourcePath('/api/meetings', documentId, '/summarize'), { method: 'POST' });
}

export function fetchSettings() {
  return request('/api/settings');
}

export function saveSettings(settingsInput) {
  return sendJson('/api/settings', 'PUT', settingsInput);
}

export function rotateMcpToken() {
  return request('/api/settings/mcp-token/rotate', { method: 'POST' });
}

export function testGoogleLink({ googleUrl }) {
  return sendJson('/api/settings/google-test', 'POST', { googleUrl });
}
