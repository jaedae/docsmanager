import { useEffect, useRef, useState } from 'react';
import { fetchSettings, rotateMcpToken, saveSettings, testGoogleLink } from '../api.js';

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

async function copyText(value) {
  if (!value) {
    throw new Error('복사할 값이 없습니다.');
  }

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

  if (!copied) {
    throw new Error('복사하지 못했습니다.');
  }
}

const MCP_TOOLS = [
  ['list_document_tree', '폴더와 문서 트리를 조회합니다.'],
  ['create_folder', '폴더를 만듭니다.'],
  ['update_folder', '폴더 이름이나 위치를 바꿉니다.'],
  ['delete_folder', '폴더를 휴지통으로 보내거나 영구 삭제합니다.'],
  ['create_document', '문서나 구글 문서 링크를 만듭니다.'],
  ['update_document', '문서 제목, 본문, 위치, 즐겨찾기를 수정합니다.'],
  ['delete_document', '문서를 휴지통으로 보내거나 영구 삭제합니다.'],
  ['get_document', '문서 내용을 조회합니다.'],
  ['search_documents', '제목과 본문에서 문서를 찾습니다.'],
];

function currentMcpUrl() {
  if (typeof window === 'undefined' || !window.location?.origin) {
    return 'http://127.0.0.1:9220/mcp';
  }
  return `${window.location.origin}/mcp`;
}

function buildMcpConfigText(token) {
  return JSON.stringify(
    {
      mcpServers: {
        docsmain: {
          url: currentMcpUrl(),
          headers: {
            Authorization: `Bearer ${token || '여기에_토큰'}`,
          },
        },
      },
    },
    null,
    2,
  );
}

function McpSetupGuide({ token, configCopied, onCopyConfig }) {
  const mcpUrl = currentMcpUrl();
  const configText = buildMcpConfigText(token);

  return (
    <section className="settings-section" aria-labelledby="mcp-guide-title">
      <h3 id="mcp-guide-title">MCP 설정 가이드</h3>
      <p className="field-hint">
        Cursor에서 이 작업 공간의 폴더와 문서를 조회, 작성, 수정, 삭제할 때 사용합니다. 토큰이 없으면 호출되지 않습니다.
      </p>
      <ol className="guide-steps">
        <li>위의 MCP 토큰을 확인합니다. 재발급하면 이전 토큰은 즉시 폐기되므로 설정도 다시 저장합니다.</li>
        <li>
          Cursor MCP 설정에 아래 JSON을 넣습니다. 이 서버에서는
          {' '}
          <code>.cursor/mcp.json</code>
          {' '}
          또는 사용자 MCP 설정에 추가합니다.
        </li>
        <li>Cursor에서 MCP 서버를 다시 불러오면 <code>docsmain</code> 도구를 사용할 수 있습니다.</li>
      </ol>
      <div className="field">
        <label htmlFor="settings-mcp-url">MCP 주소</label>
        <input id="settings-mcp-url" className="token-field" type="text" readOnly value={mcpUrl} spellCheck={false} />
      </div>
      <p className="field-hint">같은 서버의 Cursor는 이 주소를 사용합니다. 도메인으로 열면 그 주소의 <code>/mcp</code>가 표시됩니다.</p>
      <pre className="guide-code" tabIndex={0}>
        <code>{configText}</code>
      </pre>
      <button type="button" className="ghost-button" onClick={onCopyConfig} disabled={!token}>
        {configCopied ? '설정 복사됨' : '설정 JSON 복사'}
      </button>
      <h4 className="guide-subtitle">사용할 수 있는 도구</h4>
      <ul className="guide-tools">
        {MCP_TOOLS.map(([name, description]) => (
          <li key={name}>
            <code>{name}</code>
            <span>{description}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function maskText(hasValue, mask) {
  if (mask) return `저장된 값 ${mask}`;
  if (hasValue) return '저장되어 있습니다';
  return '아직 없습니다';
}

export default function SettingsPane() {
  const [settings, setSettings] = useState(null);
  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [googleApiKey, setGoogleApiKey] = useState('');
  const [googleTestUrl, setGoogleTestUrl] = useState('');
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [testMessage, setTestMessage] = useState('');
  const [testError, setTestError] = useState('');
  const [tokenMessage, setTokenMessage] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isRotating, setIsRotating] = useState(false);
  const [isRotateConfirmOpen, setIsRotateConfirmOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [configCopied, setConfigCopied] = useState(false);
  const cancelRotateRef = useRef(null);
  const isRotatingRef = useRef(false);

  isRotatingRef.current = isRotating;

  useEffect(() => {
    let cancelled = false;

    fetchSettings()
      .then((data) => {
        if (cancelled) return;
        setSettings(data);
        setGoogleClientId(data?.googleClientId || '');
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error.message || '설정을 불러오지 못했습니다.');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!copied) return undefined;
    const timerId = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timerId);
  }, [copied]);

  useEffect(() => {
    if (!configCopied) return undefined;
    const timerId = window.setTimeout(() => setConfigCopied(false), 2000);
    return () => window.clearTimeout(timerId);
  }, [configCopied]);

  useEffect(() => {
    if (!isRotateConfirmOpen) return undefined;

    cancelRotateRef.current?.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape' && !isRotatingRef.current) {
        event.preventDefault();
        setIsRotateConfirmOpen(false);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRotateConfirmOpen]);

  function applySettings(nextSettings) {
    setSettings(nextSettings);
    setGoogleClientId(nextSettings?.googleClientId || '');
    setGoogleClientSecret('');
    setGoogleApiKey('');
  }

  async function handleSave(event) {
    event.preventDefault();
    setIsSaving(true);
    setSaveError('');
    setSaveMessage('');

    try {
      const saved = await saveSettings({
        googleClientId: googleClientId.trim(),
        googleClientSecret,
        googleApiKey,
      });
      applySettings(saved);
      setSaveMessage('설정을 저장했습니다.');
    } catch (error) {
      setSaveError(error.message || '설정을 저장하지 못했습니다.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleTest() {
    const nextUrl = googleTestUrl.trim();
    setTestError('');
    setTestMessage('');

    if (!isAllowedGoogleUrl(nextUrl)) {
      setTestError('확인할 구글 https 주소를 입력하세요.');
      return;
    }

    setIsTesting(true);

    try {
      const result = await testGoogleLink({ googleUrl: nextUrl });
      setTestMessage(result?.message || '연결을 확인했습니다.');
    } catch (error) {
      setTestError(error.message || '연결을 확인하지 못했습니다.');
    } finally {
      setIsTesting(false);
    }
  }

  async function handleCopyConfig() {
    setTokenError('');
    setTokenMessage('');

    try {
      await copyText(buildMcpConfigText(settings?.mcpToken || ''));
      setConfigCopied(true);
      setTokenMessage('MCP 설정을 복사했습니다.');
    } catch (error) {
      setTokenError(error.message || 'MCP 설정을 복사하지 못했습니다.');
    }
  }

  async function handleCopyToken() {
    setTokenError('');
    setTokenMessage('');

    try {
      await copyText(settings?.mcpToken || '');
      setCopied(true);
      setTokenMessage('토큰을 복사했습니다.');
    } catch (error) {
      setTokenError(error.message || '토큰을 복사하지 못했습니다.');
    }
  }

  async function handleRotate() {
    setIsRotating(true);
    setTokenError('');
    setTokenMessage('');

    try {
      const nextSettings = await rotateMcpToken();
      if (!nextSettings?.mcpToken) {
        throw new Error('새 토큰을 받지 못했습니다.');
      }
      setSettings(nextSettings);
      setGoogleClientId(nextSettings.googleClientId || googleClientId);
      setIsRotateConfirmOpen(false);
      setTokenMessage('토큰을 다시 발급했습니다. 이전 토큰은 바로 폐기됩니다.');
    } catch (error) {
      setTokenError(error.message || '토큰을 다시 발급하지 못했습니다.');
    } finally {
      setIsRotating(false);
    }
  }

  if (loadError) {
    return (
      <section className="settings-pane">
        <h2>설정</h2>
        <p className="form-error" role="alert">
          {loadError}
        </p>
      </section>
    );
  }

  if (!settings) {
    return (
      <section className="settings-pane" aria-live="polite">
        <h2>설정</h2>
        <p>설정을 불러오는 중…</p>
      </section>
    );
  }

  return (
    <section className="settings-pane">
      <header className="settings-header">
        <h2>설정</h2>
        <p>구글 접속 정보와 MCP 연결을 관리합니다.</p>
      </header>

      <form className="settings-section" onSubmit={handleSave}>
        <h3>구글 연결</h3>
        <div className="field">
          <label htmlFor="settings-client-id">Google Client ID</label>
          <input
            id="settings-client-id"
            type="text"
            value={googleClientId}
            autoComplete="off"
            spellCheck={false}
            disabled={isSaving}
            onChange={(event) => setGoogleClientId(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="settings-client-secret">Google Client Secret</label>
          <input
            id="settings-client-secret"
            type="password"
            value={googleClientSecret}
            autoComplete="new-password"
            placeholder="비우면 유지"
            spellCheck={false}
            disabled={isSaving}
            aria-describedby="settings-secret-mask"
            onChange={(event) => setGoogleClientSecret(event.target.value)}
          />
          <p id="settings-secret-mask" className="field-hint">
            {maskText(settings.hasGoogleClientSecret, settings.googleClientSecretMask)}
          </p>
        </div>
        <div className="field">
          <label htmlFor="settings-api-key">Google API Key</label>
          <input
            id="settings-api-key"
            type="password"
            value={googleApiKey}
            autoComplete="new-password"
            placeholder="비우면 유지"
            spellCheck={false}
            disabled={isSaving}
            aria-describedby="settings-key-mask"
            onChange={(event) => setGoogleApiKey(event.target.value)}
          />
          <p id="settings-key-mask" className="field-hint">
            {maskText(settings.hasGoogleApiKey, settings.googleApiKeyMask)}
          </p>
        </div>
        {saveError ? (
          <p className="form-error" role="alert">
            {saveError}
          </p>
        ) : null}
        {saveMessage ? (
          <p className="form-success" role="status">
            {saveMessage}
          </p>
        ) : null}
        <div className="settings-actions">
          <button type="submit" className="primary-button" disabled={isSaving}>
            {isSaving ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>

      <section className="settings-section">
        <h3>연결 확인</h3>
        <p className="field-hint">저장한 API 키로 구글 파일 조회를 확인합니다.</p>
        <div className="field">
          <label htmlFor="settings-google-test">구글 주소</label>
          <input
            id="settings-google-test"
            type="text"
            inputMode="url"
            value={googleTestUrl}
            spellCheck={false}
            autoComplete="off"
            placeholder="https://docs.google.com/document/d/..."
            disabled={isTesting}
            onChange={(event) => setGoogleTestUrl(event.target.value)}
          />
        </div>
        {testError ? (
          <p className="form-error" role="alert">
            {testError}
          </p>
        ) : null}
        {testMessage ? (
          <p className="form-success" role="status">
            {testMessage}
          </p>
        ) : null}
        <button type="button" className="ghost-button" onClick={handleTest} disabled={isTesting}>
          {isTesting ? '확인 중…' : '연결 확인'}
        </button>
      </section>

      <section className="settings-section">
        <h3>MCP 토큰</h3>
        <div className="field">
          <label htmlFor="settings-mcp-token">토큰</label>
          <input
            id="settings-mcp-token"
            className="token-field"
            type="text"
            readOnly
            value={settings.mcpToken || ''}
            spellCheck={false}
            aria-describedby="settings-token-prefix"
          />
          <p id="settings-token-prefix" className="field-hint">
            접두어 {settings.mcpTokenPrefix || '없음'}
          </p>
        </div>
        {tokenError ? (
          <p className="form-error" role="alert">
            {tokenError}
          </p>
        ) : null}
        {tokenMessage ? (
          <p className="form-success" role="status">
            {tokenMessage}
          </p>
        ) : null}
        <div className="settings-actions">
          <button type="button" className="ghost-button" onClick={handleCopyToken} disabled={!settings.mcpToken}>
            {copied ? '복사됨' : '복사'}
          </button>
          <button type="button" className="danger-button" onClick={() => setIsRotateConfirmOpen(true)} disabled={isRotating}>
            재발급
          </button>
        </div>
      </section>

      <McpSetupGuide
        token={settings.mcpToken || ''}
        configCopied={configCopied}
        onCopyConfig={handleCopyConfig}
      />

      {isRotateConfirmOpen ? (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!isRotating) setIsRotateConfirmOpen(false);
          }}
        >
          <div
            className="modal-card confirm-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rotate-token-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="rotate-token-title">토큰을 다시 발급할까요?</h2>
            <p>이전 MCP 토큰은 즉시 사용할 수 없게 됩니다.</p>
            <div className="modal-actions">
              <button
                ref={cancelRotateRef}
                type="button"
                className="ghost-button"
                onClick={() => setIsRotateConfirmOpen(false)}
                disabled={isRotating}
              >
                취소
              </button>
              <button type="button" className="danger-button" onClick={handleRotate} disabled={isRotating}>
                {isRotating ? '발급 중…' : '재발급'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
