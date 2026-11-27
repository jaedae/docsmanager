import { useEffect, useMemo, useRef, useState } from 'react';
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

const VIEW_ITEMS = [
  { id: 'all', label: '전체' },
  { id: 'favorites', label: '즐겨찾기' },
  { id: 'trash', label: '휴지통' },
  { id: 'tree', label: '트리' },
  { id: 'meetings', label: '회의록 작성' },
  { id: 'settings', label: '설정' },
];

function getDocumentTypeMeta(docType) {
  return DOCUMENT_TYPE_META[docType] || { badge: 'FILE', label: '파일' };
}

function safeDocType(docType) {
  return DOCUMENT_TYPE_META[docType] ? docType : 'file';
}

function PanelChevron({ direction }) {
  const points = direction === 'left' ? '15 6 9 12 15 18' : '9 6 15 12 9 18';
  return (
    <svg className="panel-chevron" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function compareByOrderThenName(left, right, nameKey) {
  const orderDifference = (left.sortOrder ?? 0) - (right.sortOrder ?? 0);
  if (orderDifference !== 0) return orderDifference;
  return String(left[nameKey] || '').localeCompare(String(right[nameKey] || ''), 'ko');
}

function collectVisibleIds(folders, documents, searchText) {
  if (!searchText) {
    return {
      folderIds: new Set(folders.map((folder) => folder.id)),
      documentIds: new Set(documents.map((document) => document.id)),
    };
  }

  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const folderIds = new Set();
  const documentIds = new Set();

  function revealAncestors(folderId) {
    let currentId = folderId;
    let safety = 0;

    while (currentId && safety < 40) {
      folderIds.add(currentId);
      currentId = folderById.get(currentId)?.parentId ?? null;
      safety += 1;
    }
  }

  for (const folder of folders) {
    if (folder.name.toLowerCase().includes(searchText)) {
      revealAncestors(folder.id);
    }
  }

  for (const document of documents) {
    if (document.title.toLowerCase().includes(searchText)) {
      documentIds.add(document.id);
      if (document.folderId) revealAncestors(document.folderId);
    }
  }

  return { folderIds, documentIds };
}

function ChevronIcon({ isOpen }) {
  return (
    <svg className={`tree-chevron${isOpen ? ' is-open' : ''}`} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg className="tree-folder-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3l1.2 1.4H13a1.2 1.2 0 0 1 1.2 1.2v6.2A1.2 1.2 0 0 1 13 13H3.2A1.2 1.2 0 0 1 2 11.8V4.2z"
        fill="currentColor"
      />
    </svg>
  );
}

function ViewIcon({ viewId }) {
  if (viewId === 'favorites') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="m8 2.2 1.6 3.3 3.6.5-2.6 2.5.6 3.6L8 10.4 4.8 12.1l.6-3.6L2.8 6l3.6-.5L8 2.2z" fill="currentColor" />
      </svg>
    );
  }

  if (viewId === 'trash') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3.2 4.5h9.6M6.2 4.4V3.2h3.6v1.2M4.4 4.5l.6 8.2h6l.6-8.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  if (viewId === 'tree') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 3.2h4.2M3 8h4.2M3 12.8h4.2M7.2 3.2v9.6M7.2 8H13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  if (viewId === 'meetings') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="6.2" y="1.8" width="3.6" height="7.2" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M4 7.2a4 4 0 0 0 8 0M8 11.2v2.2M5.8 13.6h4.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  if (viewId === 'settings') {
    return (
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1" fill="currentColor" />
      <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1" fill="currentColor" />
      <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1" fill="currentColor" />
      <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1" fill="currentColor" />
    </svg>
  );
}

function DocumentButton({ document, isSelected, onOpenDocument }) {
  const meta = getDocumentTypeMeta(document.docType);

  return (
    <button
      type="button"
      className={`tree-document${isSelected ? ' is-selected' : ''}`}
      aria-current={isSelected ? 'true' : undefined}
      title={document.title}
      draggable
      onDragStart={(event) => writeDragItem(event.dataTransfer, { kind: 'document', id: document.id, parentId: document.folderId ?? null })}
      onClick={() => onOpenDocument(document)}
    >
      <span className="tree-chevron-space" aria-hidden="true" />
      <span className="type-badge" data-doc-type={safeDocType(document.docType)}>
        {meta.badge}
      </span>
      <span className="tree-label">{document.title}</span>
    </button>
  );
}

function FolderBranch({
  folder,
  foldersByParent,
  documentsByFolder,
  visibleFolderIds,
  visibleDocumentIds,
  expandedFolderIds,
  forceExpand,
  currentFolderId,
  selectedDocumentId,
  onToggleFolder,
  onOpenFolder,
  onOpenDocument,
  onDropIntoFolder,
}) {
  const childFolders = (foldersByParent.get(folder.id) || []).filter((child) => visibleFolderIds.has(child.id));
  const childDocuments = (documentsByFolder.get(folder.id) || []).filter((document) =>
    visibleDocumentIds.has(document.id),
  );
  const hasChildren = childFolders.length > 0 || childDocuments.length > 0;
  const isExpanded = forceExpand || expandedFolderIds.has(folder.id);
  const isCurrent = currentFolderId === folder.id;
  const directCount = (documentsByFolder.get(folder.id) || []).length;

  return (
    <li>
      <button
        type="button"
        className={`tree-folder${isCurrent ? ' is-current' : ''}`}
        aria-current={isCurrent ? 'true' : undefined}
        aria-expanded={hasChildren ? isExpanded : undefined}
        title={folder.name}
        draggable
        onDragStart={(event) => writeDragItem(event.dataTransfer, { kind: 'folder', id: folder.id, parentId: folder.parentId ?? null })}
        onDragOver={(event) => {
          if (!dragTransferHasPayload(event.dataTransfer)) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = 'move';
        }}
        onDrop={(event) => {
          if (!dragTransferHasPayload(event.dataTransfer)) return;
          event.preventDefault();
          event.stopPropagation();
          onDropIntoFolder?.(folder.id, event.dataTransfer);
        }}
        onClick={() => {
          onOpenFolder(folder.id);
          if (hasChildren) onToggleFolder(folder.id, isCurrent);
        }}
      >
        {hasChildren ? <ChevronIcon isOpen={isExpanded} /> : <span className="tree-chevron-space" aria-hidden="true" />}
        <FolderIcon />
        <span className="tree-label">{folder.name}</span>
        {directCount > 0 ? <span className="tree-count">{directCount}</span> : null}
      </button>
      {hasChildren && isExpanded ? (
        <ul className="tree-list">
          {childFolders.map((child) => (
            <FolderBranch
              key={child.id}
              folder={child}
              foldersByParent={foldersByParent}
              documentsByFolder={documentsByFolder}
              visibleFolderIds={visibleFolderIds}
              visibleDocumentIds={visibleDocumentIds}
              expandedFolderIds={expandedFolderIds}
              forceExpand={forceExpand}
              currentFolderId={currentFolderId}
              selectedDocumentId={selectedDocumentId}
              onToggleFolder={onToggleFolder}
              onOpenFolder={onOpenFolder}
              onOpenDocument={onOpenDocument}
              onDropIntoFolder={onDropIntoFolder}
            />
          ))}
          {childDocuments.map((document) => (
            <li key={document.id}>
              <DocumentButton
                document={document}
                isSelected={selectedDocumentId === document.id}
                onOpenDocument={onOpenDocument}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export default function Sidebar({
  user,
  folders,
  documents,
  view,
  currentFolderId,
  selectedDocumentId,
  isLoggingOut,
  onOpenComposer,
  onSelectView,
  onOpenFolder,
  onOpenDocument,
  onDropIntoFolder,
  onLogout,
  onClose,
  treeSearch,
  onTreeSearchChange,
  savedExpandedFolderIds,
  onExpandedFolderIdsChange,
}) {
  const [expandedFolderIds, setExpandedFolderIds] = useState(
    () => new Set(Array.isArray(savedExpandedFolderIds) ? savedExpandedFolderIds : []),
  );
  const searchText = String(treeSearch || '').trim().toLowerCase();

  const foldersByParent = useMemo(() => {
    const grouped = new Map();
    const sorted = [...folders].sort((left, right) => compareByOrderThenName(left, right, 'name'));

    for (const folder of sorted) {
      const parentKey = folder.parentId ?? null;
      if (!grouped.has(parentKey)) grouped.set(parentKey, []);
      grouped.get(parentKey).push(folder);
    }

    return grouped;
  }, [folders]);

  const documentsByFolder = useMemo(() => {
    const grouped = new Map();
    const sorted = [...documents].sort((left, right) => compareByOrderThenName(left, right, 'title'));

    for (const document of sorted) {
      const folderKey = document.folderId ?? null;
      if (!grouped.has(folderKey)) grouped.set(folderKey, []);
      grouped.get(folderKey).push(document);
    }

    return grouped;
  }, [documents]);

  const { folderIds: visibleFolderIds, documentIds: visibleDocumentIds } = useMemo(
    () => collectVisibleIds(folders, documents, searchText),
    [folders, documents, searchText],
  );

  const collapsedByUserRef = useRef(new Set());

  useEffect(() => {
    onExpandedFolderIdsChange([...expandedFolderIds]);
  }, [expandedFolderIds, onExpandedFolderIdsChange]);

  useEffect(() => {
    const folderById = new Map(folders.map((folder) => [folder.id, folder]));
    const selectedDocument = documents.find((item) => item.id === selectedDocumentId);
    const seeds = [];
    if (currentFolderId) seeds.push(currentFolderId);
    if (selectedDocument?.folderId) seeds.push(selectedDocument.folderId);

    const idsToOpen = [];
    for (const seed of seeds) {
      let folderId = seed;
      let safety = 0;
      while (folderId && safety < 40) {
        idsToOpen.push(folderId);
        folderId = folderById.get(folderId)?.parentId ?? null;
        safety += 1;
      }
    }

    if (idsToOpen.length === 0) return undefined;

    setExpandedFolderIds((current) => {
      let changed = false;
      const next = new Set(current);
      for (const id of idsToOpen) {
        if (!next.has(id) && !collapsedByUserRef.current.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : current;
    });
    return undefined;
  }, [folders, documents, currentFolderId, selectedDocumentId]);

  function handleToggleFolder(folderId, isCurrent) {
    setExpandedFolderIds((current) => {
      const next = new Set(current);
      if (next.has(folderId) && isCurrent) {
        next.delete(folderId);
        collapsedByUserRef.current.add(folderId);
      } else {
        next.add(folderId);
        collapsedByUserRef.current.delete(folderId);
      }
      return next;
    });
  }

  const rootFolders = (foldersByParent.get(null) || []).filter((folder) => visibleFolderIds.has(folder.id));
  const rootDocuments = (documentsByFolder.get(null) || []).filter((document) => visibleDocumentIds.has(document.id));
  const hasVisibleTree = rootFolders.length > 0 || rootDocuments.length > 0;
  const displayName = user?.displayName || user?.username || '';
  const showTree = view === 'tree';
  const menuItems = VIEW_ITEMS.filter((item) => item.id !== 'settings');
  const settingsItem = VIEW_ITEMS.find((item) => item.id === 'settings');

  function renderNavItem(item) {
    return (
      <button
        key={item.id}
        type="button"
        className={`nav-item${view === item.id ? ' is-current' : ''}`}
        aria-current={view === item.id ? 'page' : undefined}
        aria-expanded={item.id === 'tree' ? showTree : undefined}
        onClick={() => onSelectView(item.id)}
      >
        <ViewIcon viewId={item.id} />
        <span>{item.label}</span>
      </button>
    );
  }

  return (
    <aside className="sidebar" aria-label="내 작업 공간">
      <div className="sidebar-header">
        <h1 className="sidebar-title">내 작업 공간</h1>
        <button type="button" className="icon-button sidebar-collapse" onClick={onClose} aria-label="내 작업 공간 접기" aria-expanded="true">
          <PanelChevron direction="left" />
        </button>
      </div>
      <div className="sidebar-tools">
        <button type="button" className="primary-button new-document-button" onClick={onOpenComposer}>
          + 새 문서
        </button>
      </div>
      <nav className="sidebar-nav" aria-label="보기">
        {menuItems.map(renderNavItem)}
      </nav>
      {showTree ? (
        <div className="sidebar-scroll" aria-label="트리">
          <div className="search-field">
            <label className="visually-hidden" htmlFor="tree-search">트리 이름 검색</label>
            <input
              id="tree-search"
              type="search"
              value={treeSearch || ''}
              placeholder="검색"
              autoComplete="off"
              onChange={(event) => onTreeSearchChange(event.target.value)}
            />
          </div>
          {hasVisibleTree ? (
            <ul className="tree-list tree-root">
              {rootFolders.map((folder) => (
                <FolderBranch
                  key={folder.id}
                  folder={folder}
                  foldersByParent={foldersByParent}
                  documentsByFolder={documentsByFolder}
                  visibleFolderIds={visibleFolderIds}
                  visibleDocumentIds={visibleDocumentIds}
                  expandedFolderIds={expandedFolderIds}
                  forceExpand={Boolean(searchText)}
                  currentFolderId={currentFolderId}
                  selectedDocumentId={selectedDocumentId}
                  onToggleFolder={handleToggleFolder}
                onOpenFolder={onOpenFolder}
                onOpenDocument={onOpenDocument}
                onDropIntoFolder={onDropIntoFolder}
              />
              ))}
              {rootDocuments.map((document) => (
                <li key={document.id}>
                  <DocumentButton
                    document={document}
                    isSelected={selectedDocumentId === document.id}
                    onOpenDocument={onOpenDocument}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="sidebar-empty">{searchText ? '일치하는 이름이 없습니다.' : '폴더가 없습니다.'}</p>
          )}
        </div>
      ) : (
        <div className="sidebar-spacer" />
      )}
      <nav className="sidebar-nav sidebar-nav-settings" aria-label="설정">
        {renderNavItem(settingsItem)}
      </nav>
      <footer className="sidebar-footer">
        <p className="sidebar-user">{displayName}</p>
        <button type="button" className="ghost-button" onClick={onLogout} disabled={isLoggingOut}>
          {isLoggingOut ? '로그아웃 중…' : '로그아웃'}
        </button>
      </footer>
    </aside>
  );
}
