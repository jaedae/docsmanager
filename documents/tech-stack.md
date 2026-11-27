# docsmain 기술 스택

개인 문서 작업 공간이다. 화면과 API, MCP를 프로세스 하나로 제공하고, 로그인하지 않은 호출은 문서 데이터에 닿지 않는다.

## 구성

```
브라우저 / Cursor MCP
        |
        | HTTPS docsmain.duckdns.org
        v
nginx (443, TLS 종료)
        |
        | HTTP 127.0.0.1:9220
        v
Node.js 프로세스 (Express)
  |- React 빌드 결과 (dist)
  |- /api  세션 쿠키 인증
  |- /mcp  MCP 토큰 인증
        |
        v
MariaDB  schema: docsmain
파일 저장  /opt/docsmain/uploads/{userId}/
```

클라이언트와 서버를 저장소 안에서만 나눈다. 배포 단위는 PM2 앱 `docsmain` 하나다. 개발 중에는 Vite(9221)가 `/api`와 `/mcp`를 9220으로 넘긴다.

## 스택

| 영역 | 선택 | 이유 |
| --- | --- | --- |
| 런타임 | Node.js 24 | 서버 ESM, MCP SDK |
| HTTP | Express 4 | API, 정적 파일, MCP를 한 앱에 둔다 |
| 화면 | React 19, Vite 6 | 폴더 트리와 미리보기 상태 관리 |
| DB | MariaDB 10.11, mysql2 | 기존 서버의 MariaDB. 스키마 이름 `docsmain` |
| 인증 | bcryptjs, jsonwebtoken | 비밀번호 해시, httpOnly 세션 쿠키 |
| 업로드 | multer | 형식 허용 목록, 크기 제한 |
| 입력 검증 | zod | 요청 본문과 MCP 인자 |
| 본문 렌더 | marked, DOMPurify | 마크다운 표시와 HTML 정화 |
| MCP | @modelcontextprotocol/sdk | Streamable HTTP, 무상태 |
| 프로세스 | PM2 | 재시작과 메모리 한도 |
| 프록시 | nginx | `docsmain.duckdns.org` TLS |

## 디렉터리

```
/opt/docsmain
  .env                     비밀. 저장소에 넣지 않는다
  package.json             화면과 서버가 같은 패키지
  vite.config.js
  ecosystem.config.cjs
  documents/
    tech-stack.md
    prd.md
    api-contract.md
    database/schema.sql
    sample.png
  deploy/nginx-docsmain.conf
  scripts/init-db.js
  scripts/seed-user.js
  src/server               API, 인증, MCP
  src/client               React 화면
  dist                     Vite 빌드 결과
  uploads                  업로드 원본
```

## 환경 변수

값은 `.env`만 가진다. 예시는 `.env.example`이다.

| 변수 | 설명 |
| --- | --- |
| PORT | 기본 9220. 127.0.0.1에만 연다 |
| APP_BASE_URL | `https://docsmain.duckdns.org` |
| DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME | MariaDB. DB_NAME은 `docsmain` |
| JWT_SECRET, JWT_EXPIRES_IN | 세션 서명. 기본 12시간 |
| SETTINGS_SECRET | 구글 비밀값과 MCP 토큰 저장용 AES-256-GCM 키. 32바이트 hex |
| SEED_USERNAME, SEED_PASSWORD, SEED_DISPLAY_NAME | 최초 사용자 |
| MAX_UPLOAD_BYTES | 기본 20MB |
| UPLOAD_DIR | 업로드 루트 |
| COOKIE_NAME | `docsmain_session` |
| COOKIE_SECURE | `auto`면 HTTPS일 때만 Secure |

DB 계정은 english_platform과 같은 MariaDB 사용자를 쓰고, 데이터베이스만 `docsmain`으로 분리한다.

## 데이터

테이블은 `users`, `folders`, `documents`, `user_settings`, `mcp_tokens`다. 삭제는 기본적으로 `deleted_at` 표시이고, 휴지통에서만 파일과 행을 지운다. 모든 조회는 `owner_user_id`를 조건에 넣는다.

## 인증

- 화면 세션: JWT를 httpOnly, SameSite=Lax 쿠키로 둔다. 응답 본문에 토큰을 넣지 않는다.
- API: 쿠키 또는 `Authorization: Bearer <JWT>`. 로그인과 상태 확인만 예외다.
- MCP: `Authorization: Bearer dsm_...`. 세션 쿠키만으로는 `/mcp`를 열 수 없다.
- MCP 토큰은 SHA-256으로 찾고, 설정 화면에 다시 보여 주기 위해 AES-GCM으로도 저장한다.
- 구글 클라이언트 시크릿과 API 키도 AES-GCM이다. 조회 API는 앞부분을 가리고 보유 여부만 알려 준다.

## 구글 문서

공개 또는 링크 공유된 문서, 스프레드시트, 프레젠테이션, 드라이브 파일 URL을 저장하고 iframe 미리보기로 연다. API 키가 있으면 서버가 Drive API로 제목과 MIME을 조회한다. 키는 브라우저로 내려가지 않는다.

## MCP

엔드포인트는 `https://docsmain.duckdns.org/mcp` 이다. Cursor 설정은 프로젝트 `.cursor/mcp.json`에 두고, 이 파일은 gitignore 대상이다.

도구:

- `list_document_tree`
- `create_folder`
- `update_folder`
- `delete_folder`
- `create_document`
- `update_document`
- `delete_document`
- `get_document`
- `search_documents`

## 보안 기본값

- Helmet CSP. 구글 미리보기는 `docs.google.com`, `drive.google.com`만 frame에 허용한다.
- 로그인 시도 제한.
- 업로드 MIME 허용 목록. 저장 파일명은 UUID다.
- HTML과 SVG는 부모 문서에 삽입하지 않는다. HTML은 sandbox iframe이다.
- 구글 URL은 https와 허용 호스트만 받는다. 서버가 임의 URL을 대신 요청하지 않는다.
- 오류 응답은 `{ "message": "..." }`다. 스택과 SQL은 클라이언트에 보내지 않는다.
- 다른 사용자의 자원은 없는 자원과 같은 404다.

## 실행

```bash
npm install
npm run build
npm run db:init
npm run db:seed
npm run pm2:start
```

nginx 설정은 `deploy/nginx-docsmain.conf`다. 인증서 이름에 `docsmain.duckdns.org`가 포함되어야 한다.

## 포트

9220은 이 앱 전용이다. 9180, 9190, 9191, 9210, 9211은 다른 서비스가 이미 사용한다.
