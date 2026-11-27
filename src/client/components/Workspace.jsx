import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  browse,
  deleteDocument,
  deleteFolder,
  fetchDocument,
  fetchTree,
  permanentDeleteDocument,
  permanentDeleteFolder,
  restoreDocument,
  restoreFolder,
  updateDocument,
  updateFolder,
} from '../api.js';
import { importDroppedItems, readDragItem } from '../importDrop.js';
import BrowserPane from './BrowserPane.jsx';
import ComposerModal from './ComposerModal.jsx';
import PreviewPane from './PreviewPane.jsx';
import MeetingPane from './MeetingPane.jsx';
import SettingsPane from './SettingsPane.jsx';
import Sidebar from './Sidebar.jsx';
import {
  clampPreviewWidth,
  maximumPreviewWidth,
  stepPreviewScale,
  clampSidebarWidth,
  loadWorkspacePreferences,
  saveWorkspacePreferences,
} from '../workspacePreferences.js';

function PanelChevron({ direction }) {
  const points = direction === 'left' ? '15 6 9 12 15 18' : '9 6 15 12 9 18';
  return (
    <svg className="panel-chevron" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function normalizeId(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return value;
}

function normalizeFolder(folder) {
  return {
    ...folder,
    id: normalizeId(folder.id),
    parentId: normalizeId(folder.parentId),
  };
}

function normalizeDocument(document) {
  return {
    ...document,
    id: normalizeId(document.id),
    folderId: normalizeId(document.folderId),
    isFavorite: document.isFavorite === true || document.isFavorite === 1 || document.isFavorite === '1',
  };
}

function normalizeTree(payload) {
  return {
    folders: Array.isArray(payload?.folders) ? payload.folders.map(normalizeFolder) : [],
    documents: Array.isArray(payload?.documents) ? payload.documents.map(normalizeDocument) : [],
  };
}

function normalizeBrowse(payload) {
  return {
    breadcrumb: Array.isArray(payload?.breadcrumb)
      ? payload.breadcrumb.map((crumb) => ({ ...crumb, id: normalizeId(crumb.id) }))
      : [],
    folders: Array.isArray(payload?.folders) ? payload.folders.map(normalizeFolder) : [],
    documents: Array.isArray(payload?.documents) ? payload.documents.map(normalizeDocument) : [],
  };
}

function collectDescendantIds(folders, folderId) {
  const childrenByParent = new Map();

  for (const folder of folders) {
    const parentKey = folder.parentId ?? null;
    if (!childrenByParent.has(parentKey)) childrenByParent.set(parentKey, []);
    childrenByParent.get(parentKey).push(folder.id);
  }

  const collected = new Set();
  const stack = [folderId];

  while (stack.length > 0) {
    const currentId = stack.pop();
    if (collected.has(currentId)) continue;
    collected.add(currentId);
    for (const childId of childrenByParent.get(currentId) || []) stack.push(childId);
  }

  return collected;
}

function buildFolderOptions(folders) {
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));

  function pathOf(folder) {
    const names = [folder.name];
    const seen = new Set([folder.id]);
    let parentId = folder.parentId;
    let safety = 0;

    while (parentId && safety < 30 && !seen.has(parentId)) {
      const parent = folderById.get(parentId);
      if (!parent) break;
      names.push(parent.name);
      seen.add(parent.id);
      parentId = parent.parentId;
      safety += 1;
    }

    return names.reverse().join(' / ');
  }

  return folders
    .map((folder) => ({ id: folder.id, label: pathOf(folder) }))
    .sort((left, right) => left.label.localeCompare(right.label, 'ko'));
}

function ConfirmDialog({ title, description, confirmLabel, tone, isWorking, errorMessage, onConfirm, onCancel }) {
  const cancelRef = useRef(null);
  const onCancelRef = useRef(onCancel);
  const isWorkingRef = useRef(isWorking);
  onCancelRef.current = onCancel;
  isWorkingRef.current = isWorking;

  useEffect(() => {
    cancelRef.current?.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape' && !isWorkingRef.current) {
        event.preventDefault();
        onCancelRef.current();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!isWorking) onCancel();
      }}
    >
      <div
        className="modal-card confirm-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-description"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-description">{description}</p>
        {errorMessage ? (
          <p className="form-error" role="alert">
            {errorMessage}
          </p>
        ) : null}
        <div className="modal-actions">
          <button ref={cancelRef} type="button" className="ghost-button" onClick={onCancel} disabled={isWorking}>
            취소
          </button>
          <button
            type="button"
            className={tone === 'danger' ? 'danger-button' : 'primary-button'}
            onClick={onConfirm}
            disabled={isWorking}
          >
            {isWorking ? '처리 중…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Workspace({ user, location, onLocationChange, onLogout, isLoggingOut, logoutError }) {
  const [tree, setTree] = useState({ folders: [], documents: [] });
  const [browseResult, setBrowseResult] = useState({ breadcrumb: [], folders: [], documents: [] });
  const [selectedDocument, setSelectedDocument] = useState(null);
  const savedPreferences = loadWorkspacePreferences(user?.id);
  const [sortKey, setSortKey] = useState(savedPreferences?.sortKey || 'updated');
  const [layoutMode, setLayoutMode] = useState(savedPreferences?.layoutMode || 'card');
  const [browserQueryInput, setBrowserQueryInput] = useState(savedPreferences?.browserQuery || '');
  const [browserQuery, setBrowserQuery] = useState((savedPreferences?.browserQuery || '').trim());
  const [treeSearch, setTreeSearch] = useState(savedPreferences?.treeSearch || '');
  const [expandedFolderIds, setExpandedFolderIds] = useState(savedPreferences?.expandedFolderIds || []);
  const [explorerExpandedFolderIds, setExplorerExpandedFolderIds] = useState(
    savedPreferences?.explorerExpandedFolderIds || [],
  );
  const [sidebarWidth, setSidebarWidth] = useState(savedPreferences?.sidebarWidth || 280);
  const [previewWidth, setPreviewWidth] = useState(savedPreferences?.previewWidth || 400);
  const [previewScale, setPreviewScale] = useState(savedPreferences?.previewScale || 1);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const [isResizingPreview, setIsResizingPreview] = useState(false);
  const [isBrowseLoading, setIsBrowseLoading] = useState(false);
  const [isDocumentLoading, setIsDocumentLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [documentError, setDocumentError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerKind, setComposerKind] = useState('markdown');
  const [confirmState, setConfirmState] = useState(null);
  const [confirmError, setConfirmError] = useState('');
  const [isConfirming, setIsConfirming] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [isNarrow, setIsNarrow] = useState(() => window.matchMedia('(max-width: 959px)').matches);
  const prefersOpenSidebar = typeof savedPreferences?.sidebarOpen === 'boolean' ? savedPreferences.sidebarOpen : true;
  const [sidebarOpenPreference, setSidebarOpenPreference] = useState(prefersOpenSidebar);
  const [sidebarOpen, setSidebarOpen] = useState(() => (
    window.matchMedia('(max-width: 959px)').matches ? false : prefersOpenSidebar
  ));
  const sidebarOpenPreferenceRef = useRef(prefersOpenSidebar);
  sidebarOpenPreferenceRef.current = sidebarOpenPreference;
  const requestSerial = useRef(0);
  const sidebarResizeRef = useRef(null);
  const previewResizeRef = useRef(null);
  const listContextRef = useRef('');
  const locationRef = useRef(location);
  const treeRef = useRef(tree);
  const selectedDocumentRef = useRef(selectedDocument);

  locationRef.current = location;
  treeRef.current = tree;
  selectedDocumentRef.current = selectedDocument;

  const folderOptions = useMemo(() => buildFolderOptions(tree.folders), [tree.folders]);
  const browsesFolders = location.view === 'all' || location.view === 'tree';
  const destinationFolderId = browsesFolders ? location.folderId : null;
  const destinationLabel = destinationFolderId
    ? tree.folders.find((folder) => folder.id === destinationFolderId)?.name || '선택한 폴더'
    : '최상위';
  const activeDocumentTitle =
    selectedDocument?.title ||
    browseResult.documents.find((document) => document.id === location.documentId)?.title ||
    tree.documents.find((document) => document.id === location.documentId)?.title ||
    '';

  useEffect(() => {
    if (!user?.id) return;
    saveWorkspacePreferences(user.id, {
      view: location.view,
      folderId: location.folderId,
      documentId: location.documentId,
      sortKey,
      layoutMode,
      browserQuery: browserQueryInput,
      treeSearch,
      sidebarWidth,
      previewWidth,
      previewScale,
      sidebarOpen: sidebarOpenPreference,
      expandedFolderIds,
      explorerExpandedFolderIds,
    });
  }, [
    user?.id,
    location,
    sortKey,
    layoutMode,
    browserQueryInput,
    treeSearch,
    sidebarWidth,
    previewWidth,
    previewScale,
    sidebarOpenPreference,
    expandedFolderIds,
    explorerExpandedFolderIds,
  ]);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 959px)');

    function handleChange() {
      const narrow = media.matches;
      setIsNarrow(narrow);
      // 좁은 화면의 덮개는 접고, 넓은 화면은 사용자가 저장한 열림 상태로 되돌린다.
      setSidebarOpen(narrow ? false : sidebarOpenPreferenceRef.current);
    }

    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    const timerId = window.setTimeout(() => setBrowserQuery(browserQueryInput.trim()), 250);
    return () => window.clearTimeout(timerId);
  }, [browserQueryInput]);

  useEffect(() => {
    if (!statusMessage) return undefined;
    const timerId = window.setTimeout(() => setStatusMessage(''), 3200);
    return () => window.clearTimeout(timerId);
  }, [statusMessage]);

  useEffect(() => {
    const baseTitle = '내 작업 공간';
    if (location.view === 'settings') {
      document.title = `설정 · ${baseTitle}`;
      return;
    }
    if (location.view === 'meetings') {
      document.title = `회의록 작성 · ${baseTitle}`;
      return;
    }
    if (location.view === 'tree' && !selectedDocument?.title) {
      document.title = `트리 · ${baseTitle}`;
      return;
    }
    if (selectedDocument?.title) {
      document.title = `${selectedDocument.title} · ${baseTitle}`;
      return;
    }
    document.title = baseTitle;
  }, [location.view, selectedDocument]);

  useEffect(() => {
    const contextKey = `${location.view}|${location.folderId ?? ''}|${browserQuery}|${sortKey}`;
    const sameList = listContextRef.current === contextKey;
    listContextRef.current = contextKey;

    if (!sameList) {
      setBrowseResult({ breadcrumb: [], folders: [], documents: [] });
    }

    const requestId = ++requestSerial.current;
    let cancelled = false;
    setIsBrowseLoading(true);

    (async () => {
      try {
        const nextTree = await fetchTree();
        if (cancelled || requestId !== requestSerial.current) return;
        setTree(normalizeTree(nextTree));

        if (location.view !== 'settings' && location.view !== 'meetings') {
          const nextBrowse = await browse({
            folderId: browsesFolders ? location.folderId ?? '' : '',
            view: location.view === 'tree' ? 'all' : location.view,
            q: browserQuery,
            sort: sortKey,
          });
          if (cancelled || requestId !== requestSerial.current) return;
          setBrowseResult(normalizeBrowse(nextBrowse));
        }

        if (!cancelled && requestId === requestSerial.current) setErrorMessage('');
      } catch (error) {
        if (cancelled || requestId !== requestSerial.current) return;
        if (error.status === 404 && browsesFolders && location.folderId != null) {
          onLocationChange({ view: location.view, folderId: null, documentId: null });
        }
        setErrorMessage(error.message || '목록을 불러오지 못했습니다.');
      } finally {
        if (!cancelled && requestId === requestSerial.current) setIsBrowseLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [location.view, location.folderId, browserQuery, sortKey, reloadToken, browsesFolders]);

  useEffect(() => {
    if (!location.documentId) {
      setSelectedDocument(null);
      setDocumentError('');
      setIsDocumentLoading(false);
      return undefined;
    }

    if (location.view === 'settings' || location.view === 'meetings') return undefined;

    const switchingDocument = selectedDocumentRef.current?.id !== location.documentId;
    if (switchingDocument) {
      setSelectedDocument(null);
      setIsDocumentLoading(true);
    }
    setDocumentError('');

    let cancelled = false;

    fetchDocument(location.documentId)
      .then((payload) => {
        if (cancelled) return;
        if (!payload || payload.id == null) {
          setSelectedDocument(null);
          setDocumentError('문서를 불러오지 못했습니다.');
          return;
        }
        setSelectedDocument(normalizeDocument(payload));
        setDocumentError('');
      })
      .catch((error) => {
        if (cancelled) return;
        if (error.status === 404) {
          setSelectedDocument(null);
          onLocationChange({ ...locationRef.current, documentId: null });
          return;
        }
        if (switchingDocument) setSelectedDocument(null);
        setDocumentError(error.message || '문서를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (!cancelled) setIsDocumentLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [location.documentId, location.view, reloadToken]);

  function updateSidebarWidth(nextWidth) {
    setSidebarWidth(clampSidebarWidth(nextWidth));
  }

  function handleSidebarResizeStart(event) {
    if (isNarrow || event.button !== 0) return;
    event.preventDefault();
    sidebarResizeRef.current = {
      startX: event.clientX,
      startWidth: sidebarWidth,
    };
    setIsResizingSidebar(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleSidebarResizeMove(event) {
    const drag = sidebarResizeRef.current;
    if (!drag) return;
    updateSidebarWidth(drag.startWidth + event.clientX - drag.startX);
  }

  function handleSidebarResizeEnd() {
    if (!sidebarResizeRef.current) return;
    sidebarResizeRef.current = null;
    setIsResizingSidebar(false);
  }

  function handleSidebarResizeKeyDown(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.shiftKey ? 32 : 16;
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    setSidebarWidth((currentWidth) => clampSidebarWidth(currentWidth + step * direction));
  }

  function previewWidthLimit() {
    const sidebarSpace = sidebarOpen && !isNarrow ? sidebarWidth : 0;
    return maximumPreviewWidth(sidebarSpace);
  }

  function updatePreviewWidth(nextWidth) {
    setPreviewWidth(clampPreviewWidth(nextWidth, previewWidthLimit()));
  }

  function handlePreviewResizeStart(event) {
    if (isNarrow || event.button !== 0) return;
    event.preventDefault();
    previewResizeRef.current = {
      startX: event.clientX,
      startWidth: previewWidth,
    };
    setIsResizingPreview(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePreviewResizeMove(event) {
    const drag = previewResizeRef.current;
    if (!drag) return;
    updatePreviewWidth(drag.startWidth - (event.clientX - drag.startX));
  }

  function handlePreviewResizeEnd() {
    if (!previewResizeRef.current) return;
    previewResizeRef.current = null;
    setIsResizingPreview(false);
  }

  function handlePreviewResizeKeyDown(event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.shiftKey ? 32 : 16;
    const direction = event.key === 'ArrowLeft' ? 1 : -1;
    setPreviewWidth((currentWidth) => clampPreviewWidth(currentWidth + step * direction, previewWidthLimit()));
  }

  useEffect(() => {
    function fitPreviewToWindow() {
      const limit = previewWidthLimit();
      setPreviewWidth((currentWidth) => clampPreviewWidth(currentWidth, limit));
    }

    window.addEventListener('resize', fitPreviewToWindow);
    fitPreviewToWindow();
    return () => window.removeEventListener('resize', fitPreviewToWindow);
  }, [sidebarWidth, sidebarOpen, isNarrow]);

  function changePreviewScale(direction) {
    setPreviewScale((currentScale) => stepPreviewScale(currentScale, direction));
  }

  function requestReload() {
    setReloadToken((value) => value + 1);
  }

  function changeSidebarOpen(nextOpen) {
    setSidebarOpen(nextOpen);
    setSidebarOpenPreference(nextOpen);
  }

  function closeSidebarOnNarrow() {
    if (isNarrow) setSidebarOpen(false);
  }

  function handleSelectView(nextView) {
    if (nextView === 'meetings') {
      onLocationChange({
        view: 'meetings',
        folderId: location.view === 'all' || location.view === 'tree' ? location.folderId : null,
        documentId: null,
      });
    } else if (nextView === 'settings' || nextView === 'tree') {
      onLocationChange({ ...location, view: nextView });
    } else if (nextView === 'all') {
      onLocationChange({ view: 'all', folderId: null, documentId: null });
    } else {
      onLocationChange({ view: nextView, folderId: null, documentId: null });
    }
    closeSidebarOnNarrow();
  }

  function handleOpenFolder(folderId) {
    const nextView = location.view === 'tree' ? 'tree' : 'all';
    onLocationChange({ view: nextView, folderId, documentId: null });
    closeSidebarOnNarrow();
  }

  function handleOpenTreeDocument(document) {
    onLocationChange({
      view: 'tree',
      folderId: document.folderId ?? null,
      documentId: document.id,
    });
    closeSidebarOnNarrow();
  }

  function handleOpenBrowseDocument(document) {
    const keepsView = location.view === 'trash' || location.view === 'favorites' || location.view === 'tree';
    const nextView = keepsView ? location.view : 'all';
    onLocationChange({
      view: nextView,
      folderId: nextView === 'all' || nextView === 'tree' ? location.folderId : null,
      documentId: document.id,
    });
  }

  function clearRemovedSelection(item, kind) {
    const current = locationRef.current;
    let nextFolderId = current.folderId;
    let nextDocumentId = current.documentId;
    let clearedDocument = false;

    if (kind === 'folder') {
      const removedFolderIds = collectDescendantIds(treeRef.current.folders, item.id);
      if (current.folderId != null && removedFolderIds.has(current.folderId)) {
        nextFolderId = item.parentId ?? null;
      }
      const openDocument = selectedDocumentRef.current;
      if (openDocument && removedFolderIds.has(openDocument.folderId)) {
        nextDocumentId = null;
        clearedDocument = true;
      }
    }

    if (kind === 'document' && current.documentId === item.id) {
      nextDocumentId = null;
      clearedDocument = true;
    }

    if (clearedDocument) setSelectedDocument(null);

    if (nextFolderId !== current.folderId || nextDocumentId !== current.documentId) {
      onLocationChange({
        view: current.view,
        folderId: nextFolderId,
        documentId: nextDocumentId,
      });
    }
  }

  async function removeItem(item, kind, permanent) {
    if (permanent) {
      if (kind === 'folder') await permanentDeleteFolder(item.id);
      else await permanentDeleteDocument(item.id);
    } else if (kind === 'folder') {
      await deleteFolder(item.id);
    } else {
      await deleteDocument(item.id);
    }

    clearRemovedSelection(item, kind);
    requestReload();
    setStatusMessage(permanent ? '완전히 삭제했습니다.' : '휴지통으로 옮겼습니다.');
  }

  function openConfirm(nextState) {
    setConfirmError('');
    setIsConfirming(false);
    setConfirmState(nextState);
  }

  function requestDelete(item, kind) {
    const label = item?.name || item?.title || '이 항목';
    openConfirm({
      title: kind === 'folder' ? '폴더를 휴지통으로 보낼까요?' : '문서를 휴지통으로 보낼까요?',
      description:
        kind === 'folder'
          ? `「${label}」 폴더와 그 안의 문서가 함께 숨겨집니다.`
          : `「${label}」 문서를 휴지통으로 보냅니다.`,
      confirmLabel: '휴지통으로 이동',
      tone: 'danger',
      action: () => removeItem(item, kind, false),
    });
  }

  function requestPermanentDelete(item, kind) {
    const label = item?.name || item?.title || '이 항목';
    openConfirm({
      title: kind === 'folder' ? '폴더를 완전히 삭제할까요?' : '문서를 완전히 삭제할까요?',
      description:
        kind === 'folder'
          ? `「${label}」 폴더를 되돌릴 수 없게 지웁니다.`
          : `「${label}」 문서와 업로드 파일을 되돌릴 수 없게 지웁니다.`,
      confirmLabel: '완전히 삭제',
      tone: 'danger',
      action: () => removeItem(item, kind, true),
    });
  }

  async function handleConfirm() {
    if (!confirmState || isConfirming) return;
    setIsConfirming(true);
    setConfirmError('');

    try {
      await confirmState.action();
      setConfirmState(null);
    } catch (error) {
      setConfirmError(error.message || '처리하지 못했습니다.');
    } finally {
      setIsConfirming(false);
    }
  }

  async function handleRename(item, kind, nextName) {
    if (kind === 'folder') await updateFolder(item.id, { name: nextName });
    else await updateDocument(item.id, { title: nextName });
    requestReload();
    setStatusMessage('이름을 바꿨습니다.');
  }

  async function handleDropIntoFolder(targetFolderId, dataTransfer) {
    const draggedItem = readDragItem(dataTransfer);
    const destinationFolderId = targetFolderId ?? null;

    if (draggedItem) {
      if (draggedItem.kind === 'folder' && draggedItem.id === destinationFolderId) {
        setErrorMessage('폴더를 자기 자신 안에 넣을 수 없습니다.');
        return;
      }
      if ((draggedItem.parentId ?? null) === destinationFolderId) {
        setStatusMessage('이미 이 폴더에 있습니다.');
        return;
      }
      try {
        await handleMove({ id: draggedItem.id }, draggedItem.kind, destinationFolderId);
      } catch (error) {
        setErrorMessage(error.message || '폴더로 옮기지 못했습니다.');
      }
      return;
    }

    try {
      const result = await importDroppedItems(dataTransfer, destinationFolderId);
      requestReload();
      setStatusMessage(result.message);
    } catch (error) {
      setErrorMessage(error.message || '끌어다 넣지 못했습니다.');
    }
  }

  async function handleMove(item, kind, nextParentId) {
    if (kind === 'folder') await updateFolder(item.id, { parentId: nextParentId });
    else await updateDocument(item.id, { folderId: nextParentId });
    requestReload();
    setStatusMessage('옮겼습니다.');
  }

  function reportActionError(message, item) {
    setErrorMessage(message);
    if (item && selectedDocumentRef.current?.id === item.id) {
      setDocumentError(message);
    }
  }

  async function handleToggleFavorite(document) {
    try {
      const updated = normalizeDocument(
        await updateDocument(document.id, { isFavorite: !document.isFavorite }),
      );
      setSelectedDocument((current) => (current?.id === updated.id ? updated : current));
      setDocumentError('');
      requestReload();
      setStatusMessage(updated.isFavorite ? '즐겨찾기에 넣었습니다.' : '즐겨찾기를 해제했습니다.');
    } catch (error) {
      reportActionError(error.message || '즐겨찾기를 바꾸지 못했습니다.', document);
    }
  }

  async function handleRestore(item, kind) {
    try {
      if (kind === 'folder') await restoreFolder(item.id);
      else await restoreDocument(item.id);
      requestReload();
      setStatusMessage('복원했습니다.');
    } catch (error) {
      reportActionError(error.message || '복원하지 못했습니다.', kind === 'document' ? item : null);
    }
  }

  async function handleSaveDocument(changes) {
    const updated = normalizeDocument(await updateDocument(locationRef.current.documentId, changes));
    setSelectedDocument(updated);
    requestReload();
    setStatusMessage('저장했습니다.');
    return updated;
  }

  function openComposer(kind) {
    setComposerKind(kind === 'folder' ? 'folder' : 'markdown');
    setComposerOpen(true);
  }

  function handleCreated(created, kind) {
    if (kind === 'folder') {
      const folder = normalizeFolder(created);
      onLocationChange({ view: 'all', folderId: folder.id, documentId: null });
      setStatusMessage('폴더를 만들었습니다.');
    } else {
      const document = normalizeDocument(created);
      setSelectedDocument(document);
      onLocationChange({
        view: 'all',
        folderId: document.folderId ?? destinationFolderId ?? null,
        documentId: document.id,
      });
      setStatusMessage('문서를 만들었습니다.');
    }

    setComposerOpen(false);
    requestReload();
    closeSidebarOnNarrow();
  }

  function handleOpenMeetingDocument(document) {
    requestReload();
    onLocationChange({
      view: 'all',
      folderId: document?.folderId ?? null,
      documentId: document?.id ?? null,
    });
    closeSidebarOnNarrow();
  }

  const showSettings = location.view === 'settings';
  const showMeetings = location.view === 'meetings';
  const previewActive = !showSettings && !showMeetings && location.documentId != null;

  return (
    <div
      className={`workspace${showSettings ? ' is-settings' : ''}${sidebarOpen ? ' sidebar-open' : ''}${isResizingSidebar ? ' is-resizing-sidebar' : ''}${isResizingPreview ? ' is-resizing-preview' : ''}`}
      style={{ '--sidebar-width': `${sidebarWidth}px`, '--preview-width': `${previewWidth}px` }}
    >
      <a className="skip-link" href="#workspace-main">
        내용으로 이동
      </a>
      {isNarrow && sidebarOpen
        ? createPortal(
            <button type="button" className="sidebar-backdrop" aria-label="내 작업 공간 접기" onClick={() => changeSidebarOpen(false)} />,
            document.body,
          )
        : null}
      <Sidebar
        user={user}
        folders={tree.folders}
        documents={tree.documents}
        view={location.view}
        currentFolderId={location.view === 'all' || location.view === 'tree' ? location.folderId : null}
        selectedDocumentId={location.documentId}
        isLoggingOut={isLoggingOut}
        onOpenComposer={() => openComposer('markdown')}
        onSelectView={handleSelectView}
        onOpenFolder={handleOpenFolder}
        onOpenDocument={handleOpenTreeDocument}
        onDropIntoFolder={handleDropIntoFolder}
        onLogout={onLogout}
        onClose={() => changeSidebarOpen(false)}
        treeSearch={treeSearch}
        onTreeSearchChange={setTreeSearch}
        savedExpandedFolderIds={expandedFolderIds}
        onExpandedFolderIdsChange={setExpandedFolderIds}
      />
      <button
        type="button"
        className={`sidebar-resizer${isResizingSidebar ? ' is-dragging' : ''}`}
        role="separator"
        aria-label="문서 목록 너비"
        aria-orientation="vertical"
        aria-valuemin={220}
        aria-valuemax={560}
        aria-valuenow={sidebarWidth}
        onPointerDown={handleSidebarResizeStart}
        onPointerMove={handleSidebarResizeMove}
        onPointerUp={handleSidebarResizeEnd}
        onPointerCancel={handleSidebarResizeEnd}
        onKeyDown={handleSidebarResizeKeyDown}
      />
      <main id="workspace-main" className="browser-pane">
        {sidebarOpen ? null : (
          <div className="sidebar-reopen-bar">
            <button type="button" className="icon-button sidebar-reopen" onClick={() => changeSidebarOpen(true)} aria-label="내 작업 공간 펼치기" aria-expanded="false">
              <PanelChevron direction="right" />
            </button>
          </div>
        )}
        {logoutError ? (
          <p className="banner is-error" role="alert">
            {logoutError}
          </p>
        ) : null}
        {showSettings ? (
          <SettingsPane />
        ) : showMeetings ? (
          <MeetingPane
            folderOptions={folderOptions}
            initialFolderId={location.folderId}
            onOpenDocument={handleOpenMeetingDocument}
            onLibraryChanged={requestReload}
          />
        ) : (
          <BrowserPane
            view={location.view}
            breadcrumb={browseResult.breadcrumb}
            folders={browseResult.folders}
            documents={browseResult.documents}
            treeFolders={tree.folders}
            treeDocuments={tree.documents}
            folderOptions={folderOptions}
            sortKey={sortKey}
            layoutMode={layoutMode}
            searchInput={browserQueryInput}
            currentFolderId={location.view === 'all' || location.view === 'tree' ? location.folderId : null}
            selectedDocumentId={location.documentId}
            activeDocumentTitle={activeDocumentTitle}
            isLoading={isBrowseLoading}
            errorMessage={errorMessage}
            statusMessage={statusMessage}
            onSearchInputChange={setBrowserQueryInput}
            onSortChange={setSortKey}
            onLayoutChange={setLayoutMode}
            savedExplorerExpandedFolderIds={explorerExpandedFolderIds}
            onExplorerExpandedFolderIdsChange={setExplorerExpandedFolderIds}
            onCreateInFolder={openComposer}
            onDropIntoFolder={handleDropIntoFolder}
            onOpenFolder={handleOpenFolder}
            onOpenDocument={handleOpenBrowseDocument}
            onToggleFavorite={handleToggleFavorite}
            onRename={handleRename}
            onMove={handleMove}
            onDelete={requestDelete}
            onRestore={handleRestore}
            onPermanentDelete={requestPermanentDelete}
          />
        )}
      </main>
      {showSettings || showMeetings ? null : (
        <button
          type="button"
          className={`preview-resizer${isResizingPreview ? ' is-dragging' : ''}`}
          role="separator"
          aria-label="미리보기 너비"
          aria-orientation="vertical"
          aria-valuemin={280}
          aria-valuemax={previewWidthLimit()}
          aria-valuenow={previewWidth}
          onPointerDown={handlePreviewResizeStart}
          onPointerMove={handlePreviewResizeMove}
          onPointerUp={handlePreviewResizeEnd}
          onPointerCancel={handlePreviewResizeEnd}
          onKeyDown={handlePreviewResizeKeyDown}
        />
      )}
      {showSettings || showMeetings ? null : (
        <PreviewPane
          document={selectedDocument}
          isActive={previewActive}
          isNarrow={isNarrow}
          isLoading={isDocumentLoading}
          errorMessage={documentError}
          view={location.view}
          folderId={location.folderId}
          folderOptions={folderOptions}
          onClose={() => onLocationChange({ ...location, documentId: null })}
          onToggleFavorite={handleToggleFavorite}
          onDelete={(document) => requestDelete(document, 'document')}
          onRestore={(document) => handleRestore(document, 'document')}
          onPermanentDelete={(document) => requestPermanentDelete(document, 'document')}
          onSave={handleSaveDocument}
          previewScale={previewScale}
          onPreviewScaleChange={changePreviewScale}
        />
      )}
      {composerOpen
        ? createPortal(
            <ComposerModal
              destinationFolderId={destinationFolderId}
              destinationLabel={destinationLabel}
              initialKind={composerKind}
              onClose={() => setComposerOpen(false)}
              onCreated={handleCreated}
            />,
            document.body,
          )
        : null}
      {confirmState
        ? createPortal(
            <ConfirmDialog
              title={confirmState.title}
              description={confirmState.description}
              confirmLabel={confirmState.confirmLabel}
              tone={confirmState.tone}
              isWorking={isConfirming}
              errorMessage={confirmError}
              onConfirm={handleConfirm}
              onCancel={() => {
                if (!isConfirming) setConfirmState(null);
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}
