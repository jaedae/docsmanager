import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { dragTransferHasPayload, writeDragItem } from '../importDrop.js';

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

function toDateTimeAttribute(value) {
  const matched = String(value || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  if (!matched) return undefined;
  return `${matched[1]}T${matched[2]}`;
}

function blockedFolderIds(allFolders, folderId) {
  const childrenByParent = new Map();

  for (const folder of allFolders) {
    const parentKey = folder.parentId ?? null;
    if (!childrenByParent.has(parentKey)) childrenByParent.set(parentKey, []);
    childrenByParent.get(parentKey).push(folder.id);
  }

  const blocked = new Set([folderId]);
  const stack = [folderId];

  while (stack.length > 0) {
    const currentId = stack.pop();
    for (const childId of childrenByParent.get(currentId) || []) {
      if (!blocked.has(childId)) {
        blocked.add(childId);
        stack.push(childId);
      }
    }
  }

  return blocked;
}

function emptyMessage(view, searchInput) {
  if (searchInput.trim()) return '일치하는 항목이 없습니다.';
  if (view === 'favorites') return '즐겨찾기한 문서가 없습니다.';
  if (view === 'trash') return '휴지통이 비어 있습니다.';
  return '이 폴더가 비어 있습니다. 오른쪽 버튼으로 추가하거나, 문서와 폴더를 끌어다 넣으세요.';
}

function sortExplorerItems(items, sortKey, nameKey) {
  return [...items].sort((left, right) => {
    if (sortKey === 'name') {
      const nameDifference = String(left[nameKey] || '').localeCompare(String(right[nameKey] || ''), 'ko');
      if (nameDifference !== 0) return nameDifference;
      return left.id - right.id;
    }

    const leftTime = String(left.updatedAt || '');
    const rightTime = String(right.updatedAt || '');
    if (leftTime !== rightTime) return leftTime < rightTime ? 1 : -1;
    return right.id - left.id;
  });
}

function ExplorerChevron({ isOpen }) {
  return (
    <svg className={`explorer-chevron-icon${isOpen ? ' is-open' : ''}`} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function FolderGlyph() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path
        d="M6 14.5A4.5 4.5 0 0 1 10.5 10H20l3.2 3.6H38a4 4 0 0 1 4 4V34a4 4 0 0 1-4 4H10.5A4.5 4.5 0 0 1 6 33.5v-19z"
        fill="currentColor"
      />
    </svg>
  );
}

function StarIcon({ filled }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="m10 2.4 2.1 4.3 4.8.7-3.5 3.4.8 4.8L10 13.3 5.8 15.6l.8-4.8L3.1 7.4l4.8-.7L10 2.4z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ItemMenu({
  menuKey,
  itemName,
  isOpen,
  isTrash,
  canFavorite,
  isFavorite,
  currentParentId,
  folderOptions,
  blockedIds,
  isRenaming,
  renameValue,
  actionError,
  onToggle,
  onOpen,
  onFavorite,
  onBeginRename,
  onRenameValue,
  onRenameSubmit,
  onCancelRename,
  onMove,
  onDelete,
}) {
  if (isTrash) return null;

  const moveValue = currentParentId == null ? '' : String(currentParentId);

  return (
    <div className="item-menu" data-menu-root={menuKey}>
      <button
        type="button"
        className="icon-button"
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-label={`${itemName} 메뉴`}
        onClick={onToggle}
      >
        ⋯
      </button>
      {isOpen ? (
        <div
          className="menu-panel"
          role="group"
          aria-label={`${itemName} 작업`}
          onClick={(event) => event.stopPropagation()}
        >
          {isRenaming ? (
            <form onSubmit={onRenameSubmit}>
              <div className="field">
                <label htmlFor="rename-input">이름</label>
                <input
                  id="rename-input"
                  value={renameValue}
                  maxLength={300}
                  autoComplete="off"
                  onChange={(event) => onRenameValue(event.target.value)}
                />
              </div>
              {actionError ? (
                <p className="form-error" role="alert">
                  {actionError}
                </p>
              ) : null}
              <div className="menu-actions">
                <button type="button" className="ghost-button" onClick={onCancelRename}>
                  취소
                </button>
                <button type="submit" className="primary-button">
                  저장
                </button>
              </div>
            </form>
          ) : (
            <>
              <button type="button" className="menu-item" onClick={onOpen}>
                열기
              </button>
              {canFavorite ? (
                <button type="button" className="menu-item" onClick={onFavorite}>
                  {isFavorite ? '즐겨찾기 해제' : '즐겨찾기'}
                </button>
              ) : null}
              <button type="button" className="menu-item" onClick={onBeginRename}>
                이름 변경
              </button>
              <div className="menu-field">
                <label htmlFor={`move-${menuKey}`}>이동</label>
                <select id={`move-${menuKey}`} value={moveValue} onChange={onMove}>
                  <option value="">최상위</option>
                  {folderOptions
                    .filter((option) => !blockedIds?.has(option.id))
                    .map((option) => (
                      <option key={option.id} value={String(option.id)}>
                        {option.label}
                      </option>
                    ))}
                </select>
              </div>
              {actionError ? (
                <p className="form-error" role="alert">
                  {actionError}
                </p>
              ) : null}
              <button type="button" className="menu-item is-danger" onClick={onDelete}>
                삭제
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function BrowserPane({
  view,
  breadcrumb,
  folders,
  documents,
  treeFolders,
  treeDocuments,
  folderOptions,
  sortKey,
  searchInput,
  currentFolderId,
  selectedDocumentId,
  activeDocumentTitle,
  isLoading,
  errorMessage,
  statusMessage,
  onSearchInputChange,
  onSortChange,
  onOpenFolder,
  onOpenDocument,
  onToggleFavorite,
  onRename,
  onMove,
  onDelete,
  onRestore,
  onPermanentDelete,
  savedExplorerExpandedFolderIds,
  onExplorerExpandedFolderIdsChange,
  onCreateInFolder,
  onDropIntoFolder,
}) {
  const [openMenuKey, setOpenMenuKey] = useState(null);
  const [renameKey, setRenameKey] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [actionError, setActionError] = useState('');
  const [createMenuPoint, setCreateMenuPoint] = useState(null);
  const [dropTargetKey, setDropTargetKey] = useState('');
  const [expandedFolderIds, setExpandedFolderIds] = useState(
    () => new Set(Array.isArray(savedExplorerExpandedFolderIds) ? savedExplorerExpandedFolderIds : []),
  );
  useEffect(() => {
    onExplorerExpandedFolderIdsChange?.([...expandedFolderIds]);
  }, [expandedFolderIds, onExplorerExpandedFolderIdsChange]);

  const isTrash = view === 'trash';
  const isEmpty = folders.length === 0 && documents.length === 0;
  const searchKeyword = searchInput.trim().toLowerCase();
  const canNest = !isTrash || !searchKeyword;
  const trashFolderIds = useMemo(() => new Set(folders.map((folder) => folder.id)), [folders]);
  const nestedFolders = isTrash ? folders : treeFolders;
  const nestedDocuments = isTrash ? documents : treeDocuments;

  function childFoldersOf(parentId) {
    let children = nestedFolders.filter((folder) => (folder.parentId ?? null) === parentId);
    if (searchKeyword) {
      children = children.filter((folder) => folder.name.toLowerCase().includes(searchKeyword));
    }
    return sortExplorerItems(children, sortKey, 'name');
  }

  function childDocumentsOf(folderId) {
    let children = nestedDocuments.filter((document) => (document.folderId ?? null) === folderId);
    if (searchKeyword) {
      children = children.filter((document) => document.title.toLowerCase().includes(searchKeyword));
    }
    return sortExplorerItems(children, sortKey, 'title');
  }

  function folderHasChildren(folderId) {
    if (!canNest) return false;
    return childFoldersOf(folderId).length > 0 || childDocumentsOf(folderId).length > 0;
  }

  function toggleFolder(folderId) {
    setExpandedFolderIds((current) => {
      const next = new Set(current);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  }

  const rootFolders = isTrash && canNest
    ? folders.filter((folder) => folder.parentId == null || !trashFolderIds.has(folder.parentId))
    : folders;
  const rootDocuments = isTrash && canNest
    ? documents.filter((document) => document.folderId == null || !trashFolderIds.has(document.folderId))
    : documents;

  const canAcceptDrop = view === 'all' || view === 'tree';
  const canCreateInEmptyFolder = !isLoading && isEmpty && !searchKeyword && canAcceptDrop;
  const parentFolderId = breadcrumb.length > 1 ? breadcrumb[breadcrumb.length - 2].id : null;
  const showParentEntry = !isLoading && !searchKeyword && canAcceptDrop && currentFolderId != null;

  useEffect(() => {
    if (!dropTargetKey) return undefined;
    function clearDropTarget() {
      setDropTargetKey('');
    }
    window.addEventListener('dragend', clearDropTarget);
    return () => window.removeEventListener('dragend', clearDropTarget);
  }, [dropTargetKey]);

  function beginItemDrag(event, item) {
    writeDragItem(event.dataTransfer, item);
  }

  function allowDrop(event, targetKey) {
    if (!canAcceptDrop || !dragTransferHasPayload(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = [...event.dataTransfer.types].some((type) => String(type).toLowerCase() === 'files')
      ? 'copy'
      : 'move';
    if (dropTargetKey !== targetKey) setDropTargetKey(targetKey);
  }

  function dropOnTarget(event, targetFolderId) {
    if (!canAcceptDrop) return;
    event.preventDefault();
    event.stopPropagation();
    setDropTargetKey('');
    onDropIntoFolder?.(targetFolderId ?? null, event.dataTransfer);
  }

  useEffect(() => {
    if (!createMenuPoint) return undefined;

    function closeMenu() {
      setCreateMenuPoint(null);
    }

    function handlePointerDown(event) {
      const target = event.target instanceof Element ? event.target : event.target?.parentElement;
      if (!target?.closest?.('[data-create-menu]')) closeMenu();
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') closeMenu();
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', closeMenu, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', closeMenu, true);
    };
  }, [createMenuPoint]);

  useEffect(() => {
    if (!canCreateInEmptyFolder) setCreateMenuPoint(null);
  }, [canCreateInEmptyFolder]);

  function handleEmptyContextMenu(event) {
    if (!canCreateInEmptyFolder) return;
    event.preventDefault();
    const menuWidth = 180;
    const menuHeight = 92;
    setCreateMenuPoint({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
    });
  }

  function requestCreate(kind) {
    setCreateMenuPoint(null);
    onCreateInFolder?.(kind);
  }

  useEffect(() => {
    if (!openMenuKey) return undefined;

    function handlePointerDown(event) {
      const target = event.target instanceof Element ? event.target : event.target?.parentElement;
      const menuRoot = target?.closest?.('[data-menu-root]');
      if (!menuRoot || menuRoot.getAttribute('data-menu-root') !== openMenuKey) {
        setOpenMenuKey(null);
        setRenameKey(null);
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setOpenMenuKey(null);
        setRenameKey(null);
      }
    }

    document.addEventListener('click', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('click', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuKey]);

  useEffect(() => {
    if (!renameKey) return undefined;
    document.getElementById('rename-input')?.focus();
    return undefined;
  }, [renameKey]);

  function toggleMenu(menuKey) {
    setActionError('');
    setRenameKey(null);
    setOpenMenuKey((current) => (current === menuKey ? null : menuKey));
  }

  async function submitRename(event, item, kind) {
    event.preventDefault();
    const nextName = renameValue.trim();
    if (!nextName) {
      setActionError('이름을 입력하세요.');
      return;
    }

    try {
      await onRename(item, kind, nextName);
      setRenameKey(null);
      setOpenMenuKey(null);
    } catch (error) {
      setActionError(error.message || '이름을 바꾸지 못했습니다.');
    }
  }

  async function moveItem(item, kind, rawValue) {
    const nextParentId = rawValue === '' ? null : Number(rawValue);
    const currentParentId = kind === 'folder' ? item.parentId ?? null : item.folderId ?? null;
    if (nextParentId === currentParentId) return;

    try {
      await onMove(item, kind, nextParentId);
      setOpenMenuKey(null);
    } catch (error) {
      setActionError(error.message || '옮기지 못했습니다.');
    }
  }

  function renderFolderTools(folder) {
    const menuKey = `folder:${folder.id}`;

    if (isTrash) {
      return (
        <div className="trash-actions">
          <button type="button" className="ghost-button" onClick={() => onRestore(folder, 'folder')}>
            복원
          </button>
          <button type="button" className="danger-button" onClick={() => onPermanentDelete(folder, 'folder')}>
            완전히 삭제
          </button>
        </div>
      );
    }

    return (
      <ItemMenu
        menuKey={menuKey}
        itemName={folder.name}
        isOpen={openMenuKey === menuKey}
        isTrash={false}
        canFavorite={false}
        currentParentId={folder.parentId ?? null}
        folderOptions={folderOptions}
        blockedIds={blockedFolderIds(treeFolders, folder.id)}
        isRenaming={renameKey === menuKey}
        renameValue={renameValue}
        actionError={openMenuKey === menuKey ? actionError : ''}
        onToggle={() => toggleMenu(menuKey)}
        onOpen={() => {
          setOpenMenuKey(null);
          onOpenFolder(folder.id);
        }}
        onBeginRename={() => {
          setRenameKey(menuKey);
          setRenameValue(folder.name || '');
          setActionError('');
        }}
        onRenameValue={setRenameValue}
        onRenameSubmit={(event) => submitRename(event, folder, 'folder')}
        onCancelRename={() => {
          setRenameKey(null);
          setActionError('');
        }}
        onMove={(event) => moveItem(folder, 'folder', event.target.value)}
        onDelete={() => {
          setOpenMenuKey(null);
          onDelete(folder, 'folder');
        }}
      />
    );
  }

  function renderDocumentTools(document) {
    const menuKey = `document:${document.id}`;

    if (isTrash) {
      return (
        <div className="trash-actions">
          {document.isFavorite ? (
            <span className="star-static" aria-label="즐겨찾기">
              <StarIcon filled />
            </span>
          ) : null}
          <button type="button" className="ghost-button" onClick={() => onRestore(document, 'document')}>
            복원
          </button>
          <button type="button" className="danger-button" onClick={() => onPermanentDelete(document, 'document')}>
            완전히 삭제
          </button>
        </div>
      );
    }

    return (
      <>
        <button
          type="button"
          className={`star-button${document.isFavorite ? ' is-on' : ''}`}
          aria-pressed={document.isFavorite ? 'true' : 'false'}
          aria-label={document.isFavorite ? `${document.title} 즐겨찾기 해제` : `${document.title} 즐겨찾기`}
          onClick={() => onToggleFavorite(document)}
        >
          <StarIcon filled={Boolean(document.isFavorite)} />
        </button>
        <ItemMenu
          menuKey={menuKey}
          itemName={document.title}
          isOpen={openMenuKey === menuKey}
          isTrash={false}
          canFavorite
          isFavorite={Boolean(document.isFavorite)}
          currentParentId={document.folderId ?? null}
          folderOptions={folderOptions}
          isRenaming={renameKey === menuKey}
          renameValue={renameValue}
          actionError={openMenuKey === menuKey ? actionError : ''}
          onToggle={() => toggleMenu(menuKey)}
          onOpen={() => {
            setOpenMenuKey(null);
            onOpenDocument(document);
          }}
          onFavorite={() => {
            setOpenMenuKey(null);
            onToggleFavorite(document);
          }}
          onBeginRename={() => {
            setRenameKey(menuKey);
            setRenameValue(document.title || '');
            setActionError('');
          }}
          onRenameValue={setRenameValue}
          onRenameSubmit={(event) => submitRename(event, document, 'document')}
          onCancelRename={() => {
            setRenameKey(null);
            setActionError('');
          }}
          onMove={(event) => moveItem(document, 'document', event.target.value)}
          onDelete={() => {
            setOpenMenuKey(null);
            onDelete(document, 'document');
          }}
        />
      </>
    );
  }

  function renderExplorerRows(folderRows, documentRows, depth) {
    if (depth > 40) return null;

    return (
      <>
        {folderRows.map((folder) => {
          const menuKey = `folder:${folder.id}`;
          const hasChildren = folderHasChildren(folder.id);
          const isExpanded = hasChildren && expandedFolderIds.has(folder.id);

          return (
            <div key={menuKey} className="explorer-branch">
              <div
                className={`explorer-row${openMenuKey === menuKey ? ' is-menu-open' : ''}${dropTargetKey === menuKey ? ' is-drop-target' : ''}`}
                role="row"
                data-kind="folder"
                style={{ '--depth': depth }}
                draggable={!isTrash}
                onDragStart={(event) => beginItemDrag(event, { kind: 'folder', id: folder.id, parentId: folder.parentId ?? null })}
                onDragOver={(event) => allowDrop(event, menuKey)}
                onDrop={(event) => dropOnTarget(event, folder.id)}
              >
                <div className="explorer-name" role="cell">
                  <button
                    type="button"
                    className="explorer-chevron"
                    aria-label={isExpanded ? `${folder.name} 접기` : `${folder.name} 펼치기`}
                    aria-expanded={hasChildren ? isExpanded : undefined}
                    disabled={!hasChildren}
                    onClick={() => toggleFolder(folder.id)}
                  >
                    {hasChildren ? <ExplorerChevron isOpen={isExpanded} /> : <span className="explorer-chevron-space" />}
                  </button>
                  <button
                    type="button"
                    className="explorer-open"
                    onClick={() => {
                      if (hasChildren) toggleFolder(folder.id);
                      else if (!isTrash) onOpenFolder(folder.id);
                    }}
                  >
                    <span className="explorer-folder-icon" aria-hidden="true">
                      <FolderGlyph />
                    </span>
                    <span className="explorer-label">{folder.name}</span>
                  </button>
                </div>
                <time className="explorer-date" role="cell" dateTime={toDateTimeAttribute(folder.updatedAt)}>
                  {formatDateTime(folder.updatedAt)}
                </time>
                <span className="explorer-type" role="cell">폴더</span>
                <div className="explorer-tools" role="cell">
                  {renderFolderTools(folder)}
                </div>
              </div>
              {isExpanded ? renderExplorerRows(childFoldersOf(folder.id), childDocumentsOf(folder.id), depth + 1) : null}
            </div>
          );
        })}
        {documentRows.map((document) => {
          const menuKey = `document:${document.id}`;
          const meta = getDocumentTypeMeta(document.docType);
          const docType = safeDocType(document.docType);
          const isSelected = selectedDocumentId === document.id;

          return (
            <div
              key={menuKey}
              className={`explorer-row${isSelected ? ' is-selected' : ''}${openMenuKey === menuKey ? ' is-menu-open' : ''}${dropTargetKey === `document-parent:${document.id}` ? ' is-drop-target' : ''}`}
              role="row"
              data-kind="document"
              data-doc-type={docType}
              style={{ '--depth': depth }}
              draggable={!isTrash}
              onDragStart={(event) => beginItemDrag(event, { kind: 'document', id: document.id, parentId: document.folderId ?? null })}
              onDragOver={(event) => allowDrop(event, `document-parent:${document.id}`)}
              onDrop={(event) => dropOnTarget(event, document.folderId ?? null)}
            >
              <div className="explorer-name" role="cell">
                <span className="explorer-chevron-space" aria-hidden="true" />
                <button type="button" className="explorer-open" onClick={() => onOpenDocument(document)}>
                  <span className="type-badge" data-doc-type={docType}>
                    {meta.badge}
                  </span>
                  <span className="explorer-label">{document.title}</span>
                </button>
              </div>
              <time className="explorer-date" role="cell" dateTime={toDateTimeAttribute(document.updatedAt)}>
                {formatDateTime(document.updatedAt)}
              </time>
              <span className="explorer-type" role="cell">{meta.label}</span>
              <div className="explorer-tools" role="cell">
                {renderDocumentTools(document)}
              </div>
            </div>
          );
        })}
      </>
    );
  }

  return (
    <div className="browser-column">
      <div className="browser-toolbar">
        <nav className="breadcrumb" aria-label="현재 경로">
          <ol>
            {view === 'all' || view === 'tree' ? (
              <li>
                <button type="button" onClick={() => onOpenFolder(null)}>
                  내 작업 공간
                </button>
              </li>
            ) : (
              <li>
                <span className="breadcrumb-current">{view === 'favorites' ? '즐겨찾기' : '휴지통'}</span>
              </li>
            )}
            {view === 'all' || view === 'tree'
              ? breadcrumb.map((crumb) => (
                  <li key={crumb.id}>
                    <span className="breadcrumb-sep" aria-hidden="true">
                      /
                    </span>
                    <button type="button" onClick={() => onOpenFolder(crumb.id)}>
                      {crumb.name}
                    </button>
                  </li>
                ))
              : null}
            {activeDocumentTitle ? (
              <li>
                <span className="breadcrumb-sep" aria-hidden="true">
                  /
                </span>
                <span className="breadcrumb-current">{activeDocumentTitle}</span>
              </li>
            ) : null}
          </ol>
        </nav>
        <div className="toolbar-tools">
          <div className="search-field">
            <label className="visually-hidden" htmlFor="browser-search">
              현재 위치 검색
            </label>
            <input
              id="browser-search"
              type="search"
              value={searchInput}
              placeholder="제목, 본문, 폴더"
              autoComplete="off"
              onChange={(event) => onSearchInputChange(event.target.value)}
            />
          </div>
          <div className="segmented" role="group" aria-label="정렬">
            <button type="button" aria-pressed={sortKey === 'updated'} onClick={() => onSortChange('updated')}>
              수정순
            </button>
            <button type="button" aria-pressed={sortKey === 'name'} onClick={() => onSortChange('name')}>
              이름순
            </button>
          </div>
        </div>
      </div>

      {errorMessage ? (
        <p className="banner is-error" role="alert">
          {errorMessage}
        </p>
      ) : null}
      {statusMessage ? (
        <p className="banner" role="status">
          {statusMessage}
        </p>
      ) : null}
      {actionError && !openMenuKey ? (
        <p className="banner is-error" role="alert">
          {actionError}
        </p>
      ) : null}

      <div
        className={`browser-scroll${canCreateInEmptyFolder ? ' is-creatable' : ''}${dropTargetKey === 'current' ? ' is-drop-target' : ''}`}
        aria-busy={isLoading}
        onContextMenu={handleEmptyContextMenu}
        onDragOver={(event) => {
          if (event.target?.closest?.('.explorer-row')) return;
          allowDrop(event, 'current');
        }}
        onDrop={(event) => {
          if (event.target?.closest?.('.explorer-row')) return;
          dropOnTarget(event, currentFolderId ?? null);
        }}
      >
        <p className="browser-count">
          폴더 {folders.length} · 문서 {documents.length}
          {isLoading ? ' · 불러오는 중' : ''}
        </p>
        {isEmpty && !showParentEntry ? (
          <div className="empty-state">
            <span className="folder-mark" aria-hidden="true">
              <FolderGlyph />
            </span>
            <p>{isLoading ? '불러오는 중…' : emptyMessage(view, searchInput)}</p>
          </div>
        ) : (
          <div className="explorer" role="table" aria-label="문서 목록">
            <div className="explorer-head" role="row">
              <span role="columnheader">이름</span>
              <span role="columnheader">수정 날짜</span>
              <span role="columnheader">유형</span>
              <span className="explorer-tools-head" role="columnheader">
                <span className="visually-hidden">작업</span>
              </span>
            </div>
            {showParentEntry ? (
              <div className="explorer-row" role="row">
                <div className="explorer-name" role="cell">
                  <span className="explorer-chevron-space" aria-hidden="true" />
                  <button type="button" className="explorer-open" aria-label="상위 폴더로 이동" onClick={() => onOpenFolder(parentFolderId)}>
                    <span className="explorer-label">..</span>
                  </button>
                </div>
                <span className="explorer-date" role="cell" />
                <span className="explorer-type" role="cell">상위 폴더</span>
                <span className="explorer-tools" role="cell" />
              </div>
            ) : null}
            {isEmpty ? null : renderExplorerRows(rootFolders, rootDocuments, 0)}
          </div>
        )}
        {createMenuPoint
          ? createPortal(
              <div
                className="context-menu"
                data-create-menu
                role="menu"
                aria-label="빈 폴더 추가"
                style={{ left: createMenuPoint.x, top: createMenuPoint.y }}
              >
                <button type="button" className="menu-item" role="menuitem" onClick={() => requestCreate('folder')}>
                  폴더 추가
                </button>
                <button type="button" className="menu-item" role="menuitem" onClick={() => requestCreate('markdown')}>
                  문서 추가
                </button>
              </div>,
              document.body,
            )
          : null}
      </div>
    </div>
  );
}
