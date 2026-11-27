# docsmain API 계약

기본 응답 오류는 `{ "message": "한국어 메시지" }`다. 성공 목록과 자원은 아래 JSON이다. 날짜는 `YYYY-MM-DD HH:mm:ss` 문자열이다. 식별자는 숫자다.

인증이 필요한 요청은 쿠키 `docsmain_session` 또는 `Authorization: Bearer <JWT>` 를 사용한다. `/mcp`는 `Authorization: Bearer dsm_...` 만 허용한다.

## 공개

### GET /api/health

`{ "ok": true }`

### POST /api/auth/login

요청 `{ "username": "jaedae", "password": "..." }`

성공 200 `{ "user": { "id": 1, "username": "jaedae", "displayName": "jaedae" } }` 와 Set-Cookie.

실패 401 `{ "message": "아이디 또는 비밀번호가 올바르지 않습니다." }`

### POST /api/auth/logout

204. 쿠키 삭제.

### GET /api/auth/me

200 `{ "user": { "id", "username", "displayName" } }`

## 자료

폴더:

```json
{
  "id": 1,
  "parentId": null,
  "name": "참고 자료",
  "sortOrder": 0,
  "deletedAt": null,
  "createdAt": "2026-11-27 12:00:00",
  "updatedAt": "2026-11-27 12:00:00"
}
```

문서 요약에는 `contentText`가 없다.

```json
{
  "id": 10,
  "folderId": 1,
  "title": "회의 메모",
  "docType": "markdown",
  "googleUrl": null,
  "googleFileId": null,
  "previewUrl": null,
  "mimeType": null,
  "fileSize": null,
  "originalName": null,
  "isFavorite": false,
  "sortOrder": 0,
  "deletedAt": null,
  "createdAt": "2026-11-27 12:00:00",
  "updatedAt": "2026-11-27 12:00:00"
}
```

상세 조회만 `contentText`를 포함한다. 구글 문서의 `previewUrl`은 서버가 만든 embed 주소다.

### GET /api/library/tree

삭제되지 않은 전체 폴더와 문서 요약.

`{ "folders": [], "documents": [] }`

### GET /api/library/browse

쿼리 `folderId`, `view`(`all`|`favorites`|`trash`), `q`, `sort`(`updated`|`name`).

```json
{
  "breadcrumb": [{ "id": 1, "name": "참고 자료" }],
  "folders": [],
  "documents": []
}
```

`view=all` 은 해당 폴더의 직계 자식이다. `folderId`가 없으면 루트다. `favorites`는 즐겨찾기 문서만. `trash`는 삭제된 폴더와 문서만.

### POST /api/folders

`{ "name": "참고 자료", "parentId": null }` → 201 폴더

### PATCH /api/folders/:id

`{ "name": "새 이름", "parentId": 2 }` 부분 수정 → 200 폴더

### DELETE /api/folders/:id

휴지통. 204

### POST /api/folders/:id/restore

200 폴더

### DELETE /api/folders/:id/permanent

204

### POST /api/documents

JSON `{ "title", "docType", "folderId", "contentText", "googleUrl" }` → 201 문서 상세

`docType`이 google_* 이면 `googleUrl`이 필수이고, 서버가 URL로 종류와 previewUrl을 다시 정한다.

### POST /api/documents/upload

multipart `file`, `title`, `folderId` → 201 문서 상세

### GET /api/documents/:id

문서 상세

### PATCH /api/documents/:id

`title`, `folderId`, `contentText`, `googleUrl`, `isFavorite` 부분 수정 → 200 상세

### DELETE /api/documents/:id

204 휴지통

### POST /api/documents/:id/restore

200 상세

### DELETE /api/documents/:id/permanent

204

### GET /api/documents/:id/file

업로드 원본. 인증 필요. HTML 응답에는 스크립트가 실행되지 않도록 CSP sandbox를 붙인다.

## 설정

### GET /api/settings

```json
{
  "googleClientId": "",
  "hasGoogleClientSecret": false,
  "googleClientSecretMask": "",
  "hasGoogleApiKey": false,
  "googleApiKeyMask": "",
  "mcpTokenPrefix": "dsm_ab12cd",
  "mcpToken": "dsm_전체토큰"
}
```

`mcpToken`은 로그인한 소유자에게만 복호화해 보여 준다.

### PUT /api/settings

`{ "googleClientId": "", "googleClientSecret": "", "googleApiKey": "" }`

비밀 필드가 빈 문자열이면 기존 암호문을 유지한다. 200에 GET과 같은 본문.

### POST /api/settings/mcp-token/rotate

새 토큰. 200에 GET과 같은 본문. 이전 토큰은 즉시 폐기한다.

### POST /api/settings/google-test

`{ "googleUrl": "https://docs.google.com/document/d/.../edit" }`

`{ "ok": true, "message": "..." }` 또는 4xx `{ "message" }`

## MCP 도구

모든 도구 결과는 text JSON이다. 사용자 범위는 토큰 소유자다.

| 도구 | 인자 |
| --- | --- |
| list_document_tree | parentId?: number \| null |
| create_folder | name, parentId? |
| update_folder | id, name?, parentId? |
| delete_folder | id, permanent?: boolean |
| create_document | title, docType, folderId?, contentText?, googleUrl? |
| update_document | id, title?, folderId?, contentText?, googleUrl?, isFavorite? |
| delete_document | id, permanent?: boolean |
| get_document | id |
| search_documents | query |

`permanent` 기본값은 false다.
