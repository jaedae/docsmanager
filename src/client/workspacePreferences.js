const STORAGE_PREFIX = 'docsmain.workspace.';
const VIEW_VALUES = ['all', 'favorites', 'trash', 'tree', 'meetings', 'settings'];
const SORT_KEYS = ['updated', 'name'];
const LAYOUT_MODES = ['card', 'list'];
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 560;
const DEFAULT_SIDEBAR_WIDTH = 280;
const MIN_PREVIEW_WIDTH = 280;
const MIN_BROWSER_WIDTH = 280;
const DEFAULT_PREVIEW_WIDTH = 400;
const MIN_PREVIEW_SCALE_PERCENT = 75;
const MAX_PREVIEW_SCALE_PERCENT = 200;
const PREVIEW_SCALE_PERCENT_STEP = 5;
const PREVIEW_SCALE_PERCENTS = Array.from(
  { length: (MAX_PREVIEW_SCALE_PERCENT - MIN_PREVIEW_SCALE_PERCENT) / PREVIEW_SCALE_PERCENT_STEP + 1 },
  (_, index) => MIN_PREVIEW_SCALE_PERCENT + index * PREVIEW_SCALE_PERCENT_STEP,
);
const DEFAULT_PREVIEW_SCALE = 1;

export function clampSidebarWidth(value) {
  const width = Number(value);
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

function previewScalePercent(value) {
  const percent = Math.round(Number(value) * 100);
  if (!Number.isFinite(percent)) return Math.round(DEFAULT_PREVIEW_SCALE * 100);
  let nearestPercent = PREVIEW_SCALE_PERCENTS[0];
  for (const step of PREVIEW_SCALE_PERCENTS) {
    if (Math.abs(step - percent) < Math.abs(nearestPercent - percent)) nearestPercent = step;
  }
  return nearestPercent;
}

export function clampPreviewScale(value) {
  return previewScalePercent(value) / 100;
}

export function stepPreviewScale(currentScale, direction) {
  const currentPercent = previewScalePercent(currentScale);
  const currentIndex = PREVIEW_SCALE_PERCENTS.indexOf(currentPercent);
  const step = direction < 0 ? -1 : 1;
  const nextIndex = Math.min(PREVIEW_SCALE_PERCENTS.length - 1, Math.max(0, currentIndex + step));
  return PREVIEW_SCALE_PERCENTS[nextIndex] / 100;
}

export function maximumPreviewWidth(sidebarSpace) {
  const occupied = Number.isFinite(Number(sidebarSpace)) ? Number(sidebarSpace) : 0;
  if (typeof window === 'undefined') return MIN_PREVIEW_WIDTH;
  const available = window.innerWidth - occupied - MIN_BROWSER_WIDTH - 16;
  return Math.max(MIN_PREVIEW_WIDTH, Math.round(available));
}

export function clampPreviewWidth(value, maximumWidth) {
  const maximum = Number.isFinite(Number(maximumWidth)) ? Number(maximumWidth) : maximumPreviewWidth(0);
  const width = Number(value);
  if (!Number.isFinite(width)) return Math.min(DEFAULT_PREVIEW_WIDTH, maximum);
  return Math.min(maximum, Math.max(MIN_PREVIEW_WIDTH, Math.round(width)));
}

export function loadWorkspacePreferences(userId) {
  if (!isValidUserId(userId)) return null;
  try {
    const rawText = window.localStorage.getItem(storageKey(userId));
    if (!rawText) return null;
    return normalizePreferences(JSON.parse(rawText));
  } catch (error) {
    return null;
  }
}

export function saveWorkspacePreferences(userId, preferences) {
  if (!isValidUserId(userId)) return;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(normalizePreferences(preferences)));
  } catch (error) {
    // 저장 공간이 막혀 있어도 현재 화면 동작은 유지한다.
  }
}

export function hasExplicitWorkspaceLocation() {
  const params = new URLSearchParams(window.location.search);
  return params.has('view') || params.has('folder') || params.has('doc');
}

function storageKey(userId) {
  return `${STORAGE_PREFIX}${userId}`;
}

function isValidUserId(userId) {
  return Number.isInteger(userId) && userId > 0;
}

function normalizePreferences(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    view: VIEW_VALUES.includes(source.view) ? source.view : 'all',
    folderId: positiveId(source.folderId),
    documentId: positiveId(source.documentId),
    sortKey: SORT_KEYS.includes(source.sortKey) ? source.sortKey : 'updated',
    layoutMode: LAYOUT_MODES.includes(source.layoutMode) ? source.layoutMode : 'card',
    browserQuery: shortText(source.browserQuery),
    treeSearch: shortText(source.treeSearch),
    sidebarWidth: clampSidebarWidth(source.sidebarWidth),
    previewWidth: clampPreviewWidth(source.previewWidth),
    previewScale: clampPreviewScale(source.previewScale),
    sidebarOpen: typeof source.sidebarOpen === 'boolean' ? source.sidebarOpen : true,
    expandedFolderIds: uniquePositiveIds(source.expandedFolderIds),
    explorerExpandedFolderIds: uniquePositiveIds(source.explorerExpandedFolderIds),
  };
}

function positiveId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

function shortText(value) {
  if (typeof value !== 'string') return '';
  return value.slice(0, 200);
}

function uniquePositiveIds(value) {
  if (!Array.isArray(value)) return [];
  const ids = [];
  const seen = new Set();
  for (const item of value) {
    const id = positiveId(item);
    if (id == null || seen.has(id) || ids.length >= 200) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}
