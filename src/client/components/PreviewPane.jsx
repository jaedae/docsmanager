import { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';

const DOCUMENT_TYPE_META = {
  markdown: { badge: 'MD', label: '마크다운' },
  note: { badge: '메모', label: '메모' },
  html: { badge: 'HTML', label: 'HTML' },
  google_doc: { badge: 'Docs', label: '구글 문서' },
  google_sheet: { badge: 'Sheets', label: '구글 시트' },
  google_slide: { badge: 'Slide', label: '구글 슬라이드' },
  google_file: { badge: 'FILE', label: '구글 파일' },
  pdf: { badge: 'PDF', label: 'PDF' },
  image: { badge: 'IMG', label: '이미지' },
  file: { badge: 'FILE', label: '파일' },
};

const GOOGLE_DOC_TYPES = new Set(['google_doc', 'google_sheet', 'google_slide', 'google_file']);
const BODY_DOC_TYPES = new Set(['markdown', 'note', 'html']);
const MIN_PREVIEW_SCALE_PERCENT = 75;
const MAX_PREVIEW_SCALE_PERCENT = 200;

function getDocumentTypeMeta(docType) {
  return DOCUMENT_TYPE_META[docType] || { badge: 'FILE', label: '파일' };
}

function safeDocType(docType) {
  return DOCUMENT_TYPE_META[docType] ? docType : 'file';
}

function formatDateTime(value) {
  if (!value) return '';
  const matched = String(value).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!matched) return String(value);
  return `${matched[1]}.${matched[2]}.${matched[3]} ${matched[4]}:${matched[5]}`;
}

function formatFileSize(byteCount) {
  const size = Number(byteCount);
  if (!Number.isFinite(size) || size < 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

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

function isUploadedHtml(document) {
  const mimeType = String(document?.mimeType || '').toLowerCase();
  const originalName = String(document?.originalName || '').toLowerCase();
  return mimeType.startsWith('text/html') || originalName.endsWith('.html') || originalName.endsWith('.htm');
}

function isHtmlPreview(document) {
  return document?.docType === 'html' || isUploadedHtml(document);
}

function editModeOf(document) {
  if (!document) return 'none';
  if (BODY_DOC_TYPES.has(document.docType)) return 'body';
  if (GOOGLE_DOC_TYPES.has(document.docType)) return 'google';
  return 'file';
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const helper = document.createElement('textarea');
  helper.value = value;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.left = '-9999px';
  document.body.appendChild(helper);
  helper.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(helper);
  if (!copied) throw new Error('링크를 복사하지 못했습니다.');
}

function buildDocumentLink(document, view, folderId) {
  const url = new URL(window.location.href);
  url.searchParams.set('view', view || 'all');
  const linkFolderId = view === 'all' || view === 'tree' ? document.folderId ?? folderId : folderId;
  if (linkFolderId != null) url.searchParams.set('folder', String(linkFolderId));
  else url.searchParams.delete('folder');
  url.searchParams.set('doc', String(document.id));
  return url.toString();
}

export default function PreviewPane({
  document,
  isActive,
  isNarrow,
  isLoading,
  errorMessage,
  view,
  folderId,
  folderOptions,
  onClose,
  onToggleFavorite,
  onDelete,
  onRestore,
  onPermanentDelete,
  onSave,
  previewScale,
  onPreviewScaleChange,
}) {
  const frameRef = useRef(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftGoogleUrl, setDraftGoogleUrl] = useState('');
  const [draftFolderId, setDraftFolderId] = useState(null);
  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState('');
  const [htmlSource, setHtmlSource] = useState('');
  const [htmlError, setHtmlError] = useState('');
  const [isHtmlLoading, setIsHtmlLoading] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const isTrash = view === 'trash';
  const meta = String(document?.mimeType || '').startsWith('audio/')
    ? { badge: '음성', label: '녹음' }
    : getDocumentTypeMeta(document?.docType);
  const docType = safeDocType(document?.docType);
  const editMode = editModeOf(document);
  const currentPercent = Math.min(
    MAX_PREVIEW_SCALE_PERCENT,
    Math.max(MIN_PREVIEW_SCALE_PERCENT, Math.round((Number(previewScale) || 1) * 100)),
  );
  const currentScale = currentPercent / 100;

  const markdownView = useMemo(() => {
    if (!document || document.docType !== 'markdown') return null;
    if (!document.contentText) return { html: '', error: '' };

    try {
      const parsed = marked.parse(document.contentText, { async: false, gfm: true });
      const rawHtml = typeof parsed === 'string' ? parsed : '';
      // marked로 만든 HTML을 DOMPurify.sanitize로 정화한다.
      return { html: DOMPurify.sanitize(rawHtml), error: '' };
    } catch (error) {
      return { html: '', error: '마크다운을 표시하지 못했습니다.' };
    }
  }, [document]);

  useEffect(() => {
    setIsEditing(false);
    setEditError('');
    setCopied(false);
    setActionError('');
    setImageFailed(false);
  }, [document?.id]);

  useEffect(() => {
    if (!copied) return undefined;
    const timerId = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timerId);
  }, [copied]);

  useEffect(() => {
    if (!document || !isHtmlPreview(document)) {
      setHtmlSource('');
      setHtmlError('');
      setIsHtmlLoading(false);
      return undefined;
    }

    if (typeof document.contentText === 'string' && document.contentText.length > 0) {
      setHtmlSource(document.contentText);
      setHtmlError('');
      setIsHtmlLoading(false);
      return undefined;
    }

    const hasStoredFile = Boolean(document.originalName || document.fileSize || document.mimeType);
    if (!hasStoredFile) {
      setHtmlSource(typeof document.contentText === 'string' ? document.contentText : '');
      setHtmlError('');
      setIsHtmlLoading(false);
      return undefined;
    }

    let cancelled = false;
    setIsHtmlLoading(true);
    setHtmlError('');

    fetch(`/api/documents/${document.id}/file`, { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) {
          let message = 'HTML을 불러오지 못했습니다.';
          try {
            const payload = await response.json();
            if (payload?.message) message = payload.message;
          } catch (parseError) {
            message = 'HTML을 불러오지 못했습니다.';
          }
          throw new Error(message);
        }
        return response.text();
      })
      .then((text) => {
        if (!cancelled) setHtmlSource(text);
      })
      .catch((error) => {
        if (!cancelled) setHtmlError(error.message || 'HTML을 불러오지 못했습니다.');
      })
      .finally(() => {
        if (!cancelled) setIsHtmlLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [document]);

  useEffect(() => {
    // 업로드 HTML도 srcDoc만 쓰고, sandbox는 비워서 스크립트를 실행하지 않는다.
    if (frameRef.current) {
      frameRef.current.setAttribute('sandbox', '');
    }
  });

  async function beginEdit() {
    if (!document) return;
    setEditError('');
    setDraftTitle(document.title || '');
    setDraftGoogleUrl(document.googleUrl || '');
    setDraftFolderId(document.folderId ?? null);

    let nextBody = document.contentText ?? '';
    const canLoadFileBody =
      document.contentText == null &&
      BODY_DOC_TYPES.has(document.docType) &&
      (document.originalName || document.fileSize);

    if (canLoadFileBody) {
      try {
        const response = await fetch(`/api/documents/${document.id}/file`, { credentials: 'include' });
        if (!response.ok) throw new Error('본문을 불러오지 못했습니다.');
        nextBody = await response.text();
      } catch (error) {
        setEditError(error.message || '본문을 불러오지 못했습니다.');
      }
    }

    setDraftBody(nextBody);
    setIsEditing(true);
  }

  async function handleSave(event) {
    event.preventDefault();
    const nextTitle = draftTitle.trim();
    if (!nextTitle) {
      setEditError('제목을 입력하세요.');
      return;
    }

    const changes = { title: nextTitle };

    if (editMode === 'body') {
      changes.contentText = draftBody;
    }

    if (editMode === 'google') {
      const nextUrl = draftGoogleUrl.trim();
      if (!isAllowedGoogleUrl(nextUrl)) {
        setEditError('docs.google.com 또는 drive.google.com 의 https 주소만 사용할 수 있습니다.');
        return;
      }
      changes.googleUrl = nextUrl;
    }

    if (editMode === 'file') {
      changes.folderId = draftFolderId;
    }

    setIsSaving(true);
    setEditError('');

    try {
      await onSave(changes);
      setIsEditing(false);
    } catch (error) {
      setEditError(error.message || '저장하지 못했습니다.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleCopyLink() {
    if (!document) return;
    setActionError('');

    try {
      await copyText(buildDocumentLink(document, view, folderId));
      setCopied(true);
    } catch (error) {
      setActionError(error.message || '링크를 복사하지 못했습니다.');
    }
  }

  function renderPreviewBody() {
    if (!document || isEditing) return null;

    if (document.docType === 'markdown') {
      if (!document.contentText) return <p className="preview-empty-copy">내용이 없습니다.</p>;
      if (markdownView?.error) return <p className="form-error">{markdownView.error}</p>;
      return <div className="markdown-body" dangerouslySetInnerHTML={{ __html: markdownView?.html || '' }} />;
    }

    if (document.docType === 'note') {
      if (!document.contentText) return <p className="preview-empty-copy">내용이 없습니다.</p>;
      return <div className="note-body">{document.contentText}</div>;
    }

    if (isHtmlPreview(document)) {
      if (isHtmlLoading) return <p className="preview-empty-copy">HTML을 불러오는 중…</p>;
      if (htmlError) return <p className="form-error">{htmlError}</p>;
      return (
        <iframe
          ref={frameRef}
          className="preview-frame"
          title={`${document.title} HTML 미리보기`}
          sandbox=""
          srcDoc={htmlSource}
        />
      );
    }

    if (GOOGLE_DOC_TYPES.has(document.docType)) {
      if (!document.previewUrl) return <p className="preview-empty-copy">미리보기 주소가 없습니다.</p>;
      return <iframe className="preview-frame" title={`${document.title} 미리보기`} src={document.previewUrl} />;
    }

    if (document.docType === 'image') {
      if (imageFailed) return <p className="preview-empty-copy">이미지를 표시하지 못했습니다.</p>;
      return (
        <img
          className="preview-image"
          src={`/api/documents/${document.id}/file`}
          alt={document.title}
          onError={() => setImageFailed(true)}
        />
      );
    }

    if (document.docType === 'pdf') {
      return (
        <iframe
          className="preview-frame"
          title={`${document.title} PDF`}
          src={`/api/documents/${document.id}/file`}
        />
      );
    }

    if (String(document.mimeType || '').startsWith('audio/')) {
      return (
        <audio className="preview-audio" controls preload="metadata" src={`/api/documents/${document.id}/file`}>
          이 브라우저는 녹음을 재생하지 못합니다.
        </audio>
      );
    }

    const fileSize = formatFileSize(document.fileSize);

    return (
      <div className="file-summary">
        <p className="file-name">{document.originalName || document.title}</p>
        {fileSize ? <p>{fileSize}</p> : null}
        {document.mimeType ? <p>{document.mimeType}</p> : null}
        <a className="primary-button" href={`/api/documents/${document.id}/file`} download={document.originalName || ''}>
          다운로드
        </a>
      </div>
    );
  }

  return (
    <aside className={`preview-pane${isActive ? ' is-active' : ''}`} aria-label="문서 미리보기">
      {isNarrow && isActive ? (
        <button type="button" className="ghost-button preview-back" onClick={onClose}>
          목록
        </button>
      ) : null}

      {!document ? (
        <div className="preview-placeholder">
          {isLoading ? <p>문서를 불러오는 중…</p> : null}
          {errorMessage ? (
            <p className="form-error" role="alert">
              {errorMessage}
            </p>
          ) : null}
          {!isLoading ? <p>문서를 선택하면 여기에서 읽습니다.</p> : null}
        </div>
      ) : (
        <div className="preview-column">
          <header className="preview-header">
            <div className="preview-heading">
              <div className="preview-kicker">
                <span className="type-badge" data-doc-type={docType}>
                  {meta.badge}
                </span>
                <span className="preview-kind">{meta.label}</span>
                {document.updatedAt ? <time dateTime={document.updatedAt}>{formatDateTime(document.updatedAt)}</time> : null}
              </div>
              <h2 className="preview-title">{document.title}</h2>
            </div>
            {!isEditing ? (
              <div className="preview-toolbar">
                <div className="preview-actions">
                  {!isTrash ? (
                    <button
                      type="button"
                      className={`ghost-button${document.isFavorite ? ' is-on' : ''}`}
                      aria-pressed={document.isFavorite ? 'true' : 'false'}
                      onClick={() => onToggleFavorite(document)}
                    >
                      {document.isFavorite ? '즐겨찾기 해제' : '즐겨찾기'}
                    </button>
                  ) : null}
                  <button type="button" className="ghost-button" onClick={handleCopyLink}>
                    {copied ? '복사됨' : '링크 복사'}
                  </button>
                  {!isTrash ? (
                    <button type="button" className="ghost-button" onClick={beginEdit}>
                      수정
                    </button>
                  ) : null}
                  {isTrash ? (
                    <>
                      <button type="button" className="ghost-button" onClick={() => onRestore(document)}>
                        복원
                      </button>
                      <button type="button" className="danger-button" onClick={() => onPermanentDelete(document)}>
                        완전히 삭제
                      </button>
                    </>
                  ) : (
                    <button type="button" className="danger-button" onClick={() => onDelete(document)}>
                      삭제
                    </button>
                  )}
                </div>
                {document.googleUrl ? (
                  <a className="ghost-button" href={document.googleUrl} target="_blank" rel="noopener noreferrer">
                    구글에서 열기
                  </a>
                ) : null}
                <div className="preview-zoom" role="group" aria-label="미리보기 크기">
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => onPreviewScaleChange(-1)}
                    disabled={currentPercent <= MIN_PREVIEW_SCALE_PERCENT}
                  >
                    작게
                  </button>
                  <span className="preview-zoom-value">{currentPercent}%</span>
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => onPreviewScaleChange(1)}
                    disabled={currentPercent >= MAX_PREVIEW_SCALE_PERCENT}
                  >
                    크게
                  </button>
                </div>
              </div>
            ) : null}
            {actionError ? (
              <p className="form-error" role="alert">
                {actionError}
              </p>
            ) : null}
          </header>

          <div className="preview-scroll">
            {isEditing ? (
              <form className="edit-form" onSubmit={handleSave}>
                <div className="field">
                  <label htmlFor="preview-title">제목</label>
                  <input
                    id="preview-title"
                    value={draftTitle}
                    maxLength={300}
                    autoComplete="off"
                    disabled={isSaving}
                    onChange={(event) => setDraftTitle(event.target.value)}
                  />
                </div>
                {editMode === 'body' ? (
                  <div className="field">
                    <label htmlFor="preview-body">본문</label>
                    <textarea
                      id="preview-body"
                      className={document.docType === 'note' ? 'editor-note' : 'editor-text'}
                      value={draftBody}
                      rows={16}
                      disabled={isSaving}
                      spellCheck={document.docType !== 'html'}
                      onChange={(event) => setDraftBody(event.target.value)}
                    />
                  </div>
                ) : null}
                {editMode === 'google' ? (
                  <div className="field">
                    <label htmlFor="preview-google-url">구글 주소</label>
                    <input
                      id="preview-google-url"
                      type="text"
                      inputMode="url"
                      value={draftGoogleUrl}
                      maxLength={1000}
                      spellCheck={false}
                      autoComplete="off"
                      disabled={isSaving}
                      onChange={(event) => setDraftGoogleUrl(event.target.value)}
                    />
                  </div>
                ) : null}
                {editMode === 'file' ? (
                  <div className="field">
                    <label htmlFor="preview-folder">폴더</label>
                    <select
                      id="preview-folder"
                      value={draftFolderId == null ? '' : String(draftFolderId)}
                      disabled={isSaving}
                      onChange={(event) => {
                        const rawValue = event.target.value;
                        setDraftFolderId(rawValue === '' ? null : Number(rawValue));
                      }}
                    >
                      <option value="">최상위</option>
                      {folderOptions.map((option) => (
                        <option key={option.id} value={String(option.id)}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <p className="field-hint">업로드 파일은 제목과 폴더만 바꿀 수 있습니다.</p>
                  </div>
                ) : null}
                {editError ? (
                  <p className="form-error" role="alert">
                    {editError}
                  </p>
                ) : null}
                <div className="modal-actions">
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => {
                      setIsEditing(false);
                      setEditError('');
                    }}
                    disabled={isSaving}
                  >
                    취소
                  </button>
                  <button type="submit" className="primary-button" disabled={isSaving}>
                    {isSaving ? '저장 중…' : '저장'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="preview-zoom-target" style={{ zoom: currentScale }}>
                {renderPreviewBody()}
              </div>
            )}
            {errorMessage && !isEditing ? <p className="form-error">{errorMessage}</p> : null}
          </div>
        </div>
      )}
    </aside>
  );
}
