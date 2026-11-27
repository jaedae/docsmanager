import { useEffect, useRef, useState } from 'react';
import { createDocument, createFolder, uploadDocument } from '../api.js';

const COMPOSER_KINDS = [
  { id: 'folder', label: '폴더' },
  { id: 'markdown', label: '마크다운' },
  { id: 'note', label: '메모' },
  { id: 'html', label: 'HTML' },
  { id: 'google', label: '구글 링크' },
  { id: 'upload', label: '파일 업로드' },
];

const UPLOAD_ACCEPT = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.svg,.html,.md,.txt,.csv';
const ALLOWED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.html', '.md', '.txt', '.csv'];

function isAllowedGoogleUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'docs.google.com' || url.hostname === 'drive.google.com')
    );
  } catch (error) {
    return false;
  }
}

function detectGoogleDocType(googleUrl) {
  const url = new URL(googleUrl);

  if (url.pathname.includes('/spreadsheets/')) return 'google_sheet';
  if (url.pathname.includes('/presentation/')) return 'google_slide';
  if (url.pathname.includes('/document/')) return 'google_doc';
  return 'google_file';
}

function hasAllowedExtension(fileName) {
  const lowerName = fileName.toLowerCase();
  return ALLOWED_EXTENSIONS.some((extension) => lowerName.endsWith(extension));
}

export default function ComposerModal({
  destinationFolderId,
  destinationLabel,
  initialKind,
  onClose,
  onCreated,
}) {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const isSavingRef = useRef(false);
  const [kind, setKind] = useState(COMPOSER_KINDS.some((item) => item.id === initialKind) ? initialKind : 'markdown');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [googleUrl, setGoogleUrl] = useState('');
  const [file, setFile] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  onCloseRef.current = onClose;
  isSavingRef.current = isSaving;

  useEffect(() => {
    const dialog = dialogRef.current;
    const previouslyFocused = document.activeElement;
    const firstField = dialog?.querySelector('input:not([type="radio"]), textarea');
    firstField?.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape' && !isSavingRef.current) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !dialog) return;

      const focusable = Array.from(
        dialog.querySelectorAll('button, input, textarea, select, [href]'),
      ).filter((element) => !element.disabled);
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
    };
  }, []);

  async function handleSubmit(event) {
    event.preventDefault();
    setErrorMessage('');

    if (kind === 'folder' && !name.trim()) {
      setErrorMessage('폴더 이름을 입력하세요.');
      return;
    }
    if (kind === 'upload') {
      if (!file) {
        setErrorMessage('파일을 선택하세요.');
        return;
      }
      if (!hasAllowedExtension(file.name)) {
        setErrorMessage('허용되지 않은 파일 형식입니다.');
        return;
      }
    }
    if (kind === 'google' && !isAllowedGoogleUrl(googleUrl.trim())) {
      setErrorMessage('docs.google.com 또는 drive.google.com 의 https 주소만 사용할 수 있습니다.');
      return;
    }
    if ((kind === 'markdown' || kind === 'note' || kind === 'html') && !title.trim()) {
      setErrorMessage('제목을 입력하세요.');
      return;
    }

    try {
      setIsSaving(true);
      let created = null;

      if (kind === 'folder') {
        created = await createFolder({
          name: name.trim(),
          parentId: destinationFolderId ?? null,
        });
      } else if (kind === 'upload') {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('title', title.trim() || file.name);
        if (destinationFolderId != null) {
          formData.append('folderId', String(destinationFolderId));
        }
        created = await uploadDocument(formData);
      } else if (kind === 'google') {
        const nextUrl = googleUrl.trim();
        created = await createDocument({
          title: title.trim(),
          docType: detectGoogleDocType(nextUrl),
          folderId: destinationFolderId ?? null,
          googleUrl: nextUrl,
        });
      } else {
        created = await createDocument({
          title: title.trim(),
          docType: kind,
          folderId: destinationFolderId ?? null,
          contentText: body,
        });
      }

      if (!created?.id) {
        throw new Error('만든 항목을 확인하지 못했습니다.');
      }

      await onCreated(created, kind);
    } catch (error) {
      setErrorMessage(error.message || '저장하지 못했습니다.');
    } finally {
      setIsSaving(false);
    }
  }

  const titleLabel = kind === 'folder' ? '폴더 이름' : '제목';

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!isSaving) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card composer-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="composer-title"
        aria-busy={isSaving}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <h2 id="composer-title">{kind === 'folder' ? '새 폴더' : '새 문서'}</h2>
          <button type="button" className="icon-button" onClick={onClose} disabled={isSaving} aria-label="닫기">
            닫기
          </button>
        </header>
        <p className="composer-destination">
          저장 위치 <strong>{destinationLabel}</strong>
        </p>
        <form onSubmit={handleSubmit}>
          <fieldset className="kind-fieldset" disabled={isSaving}>
            <legend>만들 종류</legend>
            <div className="kind-options">
              {COMPOSER_KINDS.map((item) => (
                <label key={item.id} className={`kind-option${kind === item.id ? ' is-selected' : ''}`}>
                  <input
                    type="radio"
                    name="composer-kind"
                    value={item.id}
                    checked={kind === item.id}
                    onChange={() => {
                      setKind(item.id);
                      setErrorMessage('');
                    }}
                  />
                  {item.label}
                </label>
              ))}
            </div>
          </fieldset>

          {kind === 'folder' ? (
            <div className="field">
              <label htmlFor="composer-name">폴더 이름</label>
              <input
                id="composer-name"
                value={name}
                maxLength={200}
                disabled={isSaving}
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          ) : (
            <div className="field">
              <label htmlFor="composer-title">{titleLabel}</label>
              <input
                id="composer-title"
                value={title}
                maxLength={300}
                disabled={isSaving}
                autoComplete="off"
                placeholder={kind === 'google' ? '비우면 구글에서 제목을 가져옵니다' : ''}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
          )}

          {kind === 'markdown' || kind === 'note' || kind === 'html' ? (
            <div className="field">
              <label htmlFor="composer-body">본문</label>
              <textarea
                id="composer-body"
                value={body}
                rows={12}
                disabled={isSaving}
                spellCheck={kind !== 'html'}
                onChange={(event) => setBody(event.target.value)}
              />
            </div>
          ) : null}

          {kind === 'google' ? (
            <div className="field">
              <label htmlFor="composer-google-url">구글 주소</label>
              <input
                id="composer-google-url"
                type="text"
                inputMode="url"
                value={googleUrl}
                maxLength={1000}
                disabled={isSaving}
                spellCheck={false}
                autoComplete="off"
                placeholder="https://docs.google.com/..."
                aria-describedby="composer-google-hint"
                onChange={(event) => setGoogleUrl(event.target.value)}
              />
              <p id="composer-google-hint" className="field-hint">
                문서, 시트, 슬라이드, 드라이브 파일의 https 주소
              </p>
            </div>
          ) : null}

          {kind === 'upload' ? (
            <div className="field">
              <label htmlFor="composer-file">파일</label>
              <input
                id="composer-file"
                type="file"
                accept={UPLOAD_ACCEPT}
                disabled={isSaving}
                onChange={(event) => setFile(event.target.files?.[0] || null)}
              />
              {file ? <p className="field-hint">{file.name}</p> : null}
            </div>
          ) : null}

          {errorMessage ? (
            <p className="form-error" role="alert">
              {errorMessage}
            </p>
          ) : null}

          <div className="modal-actions">
            <button type="button" className="ghost-button" onClick={onClose} disabled={isSaving}>
              취소
            </button>
            <button type="submit" className="primary-button" disabled={isSaving}>
              {isSaving ? '저장 중…' : '만들기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
