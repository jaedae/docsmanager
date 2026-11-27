import { useEffect, useState } from 'react';
import { fetchMe, logout } from './api.js';
import LoginScreen from './components/LoginScreen.jsx';
import Workspace from './components/Workspace.jsx';
import { hasExplicitWorkspaceLocation, loadWorkspacePreferences } from './workspacePreferences.js';

const VIEW_VALUES = ['all', 'favorites', 'trash', 'tree', 'meetings', 'settings'];

function readWorkspaceQuery() {
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get('view');
  const folderValue = params.get('folder');
  const documentValue = params.get('doc');

  return {
    view: VIEW_VALUES.includes(rawView) ? rawView : 'all',
    folderId: folderValue && /^\d+$/.test(folderValue) ? Number(folderValue) : null,
    documentId: documentValue && /^\d+$/.test(documentValue) ? Number(documentValue) : null,
  };
}

function resolveWorkspaceLocation(userId) {
  if (!hasExplicitWorkspaceLocation()) {
    const saved = loadWorkspacePreferences(userId);
    if (saved) {
      return {
        view: saved.view,
        folderId: saved.folderId,
        documentId: saved.documentId,
      };
    }
  }
  return readWorkspaceQuery();
}

function writeWorkspaceQuery(location) {
  const params = new URLSearchParams();
  params.set('view', location.view || 'all');

  if (location.folderId != null) {
    params.set('folder', String(location.folderId));
  }

  if (location.documentId != null) {
    params.set('doc', String(location.documentId));
  }

  const nextUrl = `${window.location.pathname}?${params.toString()}${window.location.hash}`;
  window.history.replaceState(null, '', nextUrl);
}

export default function App() {
  const [sessionState, setSessionState] = useState('loading');
  const [user, setUser] = useState(null);
  const [bootError, setBootError] = useState('');
  const [location, setLocation] = useState(readWorkspaceQuery);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  useEffect(() => {
    let cancelled = false;

    fetchMe()
      .then((data) => {
        if (cancelled) return;
        const normalizedLocation = resolveWorkspaceLocation(data.user?.id);
        writeWorkspaceQuery(normalizedLocation);
        setLocation(normalizedLocation);
        setUser(data.user);
        setSessionState('ready');
      })
      .catch((error) => {
        if (cancelled) return;
        if (error.status === 401) {
          setUser(null);
          setSessionState('anonymous');
          return;
        }
        setBootError(error.message || '로그인 상태를 확인하지 못했습니다.');
        setSessionState('error');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function updateLocation(nextLocation) {
    const resolved = {
      view: nextLocation.view || 'all',
      folderId: nextLocation.folderId ?? null,
      documentId: nextLocation.documentId ?? null,
    };
    setLocation(resolved);
    writeWorkspaceQuery(resolved);
  }

  async function handleLogout() {
    setIsLoggingOut(true);
    setLogoutError('');

    try {
      await logout();
      setUser(null);
      setSessionState('anonymous');
    } catch (error) {
      if (error.status === 401) {
        setUser(null);
        setSessionState('anonymous');
        return;
      }
      setLogoutError(error.message || '로그아웃하지 못했습니다.');
    } finally {
      setIsLoggingOut(false);
    }
  }

  if (sessionState === 'loading') {
    return (
      <section className="boot-screen" aria-live="polite">
        <span className="spinner" aria-hidden="true" />
        <p>로그인 상태를 확인하고 있습니다.</p>
      </section>
    );
  }

  if (sessionState === 'error') {
    return (
      <section className="boot-screen">
        <h1>내 작업 공간</h1>
        <p role="alert">{bootError}</p>
        <button type="button" className="primary-button" onClick={() => window.location.reload()}>
          다시 시도
        </button>
      </section>
    );
  }

  if (sessionState !== 'ready' || !user) {
    return (
      <LoginScreen
        onSuccess={(nextUser) => {
          const normalizedLocation = resolveWorkspaceLocation(nextUser?.id);
          writeWorkspaceQuery(normalizedLocation);
          setLocation(normalizedLocation);
          setUser(nextUser);
          setSessionState('ready');
        }}
      />
    );
  }

  return (
    <Workspace
      user={user}
      location={location}
      onLocationChange={updateLocation}
      onLogout={handleLogout}
      isLoggingOut={isLoggingOut}
      logoutError={logoutError}
    />
  );
}
