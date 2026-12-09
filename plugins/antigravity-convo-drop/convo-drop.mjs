import fs from 'node:fs';
import path from 'node:path';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const CIDER_SCOPE_ITEM_MIME = 'application/context-scope-item-cider';
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const IGNORED_PROJECT_IDS = new Set(['outside-of-project', 'pinned', 'section-pinned', 'section-team-agents', '']);

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

export function installedVersion(app = '/Applications/Antigravity.app') {
  try {
    const xml = fs.readFileSync(path.join(app, 'Contents/Info.plist'), 'utf8');
    return xml.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1] || '';
  } catch {
    return '';
  }
}

export function isSupported(version) {
  const match = typeof version === 'string' && version.trim().match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if (!match) return false;
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < 3; i++) {
    if (parts[i] !== MIN_SUPPORTED_VERSION[i]) return parts[i] > MIN_SUPPORTED_VERSION[i];
  }
  return true;
}

export function discoverHubs(dataRoot) {
  const dir = path.join(dataRoot, 'daemon');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(n => /^hub_\d+\.json$/.test(n)).flatMap(n => {
    try {
      const h = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (!Number.isInteger(h.pid) || h.pid < 1 || !Number.isInteger(h.httpPort) || h.httpPort < 1 || h.httpPort > 65535) return [];
      process.kill(h.pid, 0);
      return [h];
    } catch {
      return [];
    }
  });
}

export function formatProtoTimestamp(ts) {
  if (!ts) return '';
  if (typeof ts === 'string') {
    const trimmed = ts.trim();
    return Number.isFinite(Date.parse(trimmed)) ? trimmed : '';
  }
  if (typeof ts !== 'object') return '';
  let seconds;
  if (typeof ts.seconds === 'bigint') seconds = Number(ts.seconds);
  else if (typeof ts.seconds === 'number') seconds = ts.seconds;
  else if (typeof ts.seconds === 'string' && /^-?\d+$/.test(ts.seconds.trim())) seconds = Number(ts.seconds.trim());
  else return '';

  const nanos = Number.isFinite(Number(ts.nanos)) ? Math.trunc(Number(ts.nanos)) : 0;
  if (!Number.isSafeInteger(seconds) || nanos < 0 || nanos > 999999999) return '';

  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  const base = date.toISOString().replace(/\.\d{3}Z$/, '');
  if (nanos === 0) return `${base}Z`;
  const frac = String(nanos).padStart(9, '0').replace(/0+$/, '');
  return `${base}.${frac}Z`;
}

export function protoTimestampToMs(ts) {
  if (!ts) return 0;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof ts !== 'object') return 0;
  let seconds;
  if (typeof ts.seconds === 'bigint') seconds = Number(ts.seconds);
  else if (typeof ts.seconds === 'number') seconds = ts.seconds;
  else if (typeof ts.seconds === 'string' && /^-?\d+$/.test(ts.seconds.trim())) seconds = Number(ts.seconds.trim());
  else return 0;
  const nanos = Number.isFinite(Number(ts.nanos)) ? Math.trunc(Number(ts.nanos)) : 0;
  if (!Number.isSafeInteger(seconds) || nanos < 0 || nanos > 999999999) return 0;
  return seconds * 1000 + Math.floor(nanos / 1e6);
}

export function resolveConversationTitle(summary, fallbackText = '') {
  const annotated = typeof summary?.annotations?.title === 'string' ? summary.annotations.title.trim() : '';
  if (annotated) return annotated;

  const rawSummary = typeof summary?.summary === 'string' && summary.summary.trim() ? summary.summary.trim() : '';
  if (rawSummary) {
    return rawSummary.length > 60 ? `${rawSummary.slice(0, 60)}\u2026` : rawSummary;
  }

  const fallback = typeof fallbackText === 'string' ? fallbackText.replace(/\s+/g, ' ').trim() : '';
  if (fallback) {
    return fallback.length > 60 ? `${fallback.slice(0, 60)}\u2026` : fallback;
  }
  return 'conversation';
}

export function normalizeWorkspaceUri(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (url.protocol !== 'file:') return '';
      return decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
    } catch {
      return '';
    }
  }
  if (trimmed.startsWith('/')) return trimmed.replace(/\/+$/, '') || '/';
  return trimmed.replace(/\/+$/, '');
}

export function isAssignableProjectId(projectId) {
  if (typeof projectId !== 'string') return false;
  const clean = projectId.trim();
  if (!clean || IGNORED_PROJECT_IDS.has(clean)) return false;
  if (clean.startsWith('section-') || clean.startsWith('convgroup:')) return false;
  return true;
}

export function resolveProjectForConversation({
  cascadeId = '',
  summary = null,
  domSectionId = '',
  projects = [],
  projectIdsByCascadeId = null,
} = {}) {
  const list = Array.isArray(projects) ? projects : [];
  const byId = new Map();
  const byUri = new Map();
  for (const proj of list) {
    if (!proj || typeof proj.id !== 'string') continue;
    byId.set(proj.id, proj);
    if (Array.isArray(proj.folderUris)) {
      for (const uri of proj.folderUris) {
        const norm = normalizeWorkspaceUri(uri);
        if (norm && !byUri.has(norm)) byUri.set(norm, proj);
      }
    }
  }

  const pickById = rawId => {
    if (!isAssignableProjectId(rawId)) return null;
    const id = rawId.trim();
    const matched = byId.get(id);
    if (matched) return { projectId: matched.id, projectName: matched.name || '' };
    return isValidUuid(id) ? { projectId: id, projectName: '' } : null;
  };

  if (cascadeId && projectIdsByCascadeId && typeof projectIdsByCascadeId === 'object') {
    const mapped = pickById(projectIdsByCascadeId[cascadeId]);
    if (mapped) return mapped;
  }

  if (domSectionId) {
    const mapped = pickById(domSectionId);
    if (mapped) return mapped;
  }

  const workspaces = Array.isArray(summary?.workspaces) ? summary.workspaces : [];
  for (const ws of workspaces) {
    for (const candidate of [ws?.workspaceFolderAbsoluteUri, ws?.gitRootAbsoluteUri]) {
      const norm = normalizeWorkspaceUri(candidate);
      if (!norm) continue;
      const matched = byUri.get(norm);
      if (matched && isAssignableProjectId(matched.id)) {
        return { projectId: matched.id, projectName: matched.name || '' };
      }
    }
  }

  for (const ws of workspaces) {
    for (const candidate of [ws?.workspaceFolderAbsoluteUri, ws?.gitRootAbsoluteUri]) {
      const norm = normalizeWorkspaceUri(candidate);
      if (!norm) continue;
      const base = norm.split('/').filter(Boolean).pop() || '';
      if (base) return { projectId: '', projectName: base };
    }
  }

  return { projectId: '', projectName: '' };
}

export function chooseTargetProjectId(items, currentProjectId = '') {
  const list = Array.isArray(items) ? items : [];
  const validProjectIds = [];
  for (const item of list) {
    const pid = item?.projectId;
    if (isAssignableProjectId(pid) && !validProjectIds.includes(pid.trim())) {
      validProjectIds.push(pid.trim());
    }
  }
  if (validProjectIds.length === 1) return validProjectIds[0];
  if (validProjectIds.length > 1) {
    if (isAssignableProjectId(currentProjectId)) {
      const cur = currentProjectId.trim();
      if (validProjectIds.includes(cur)) return cur;
      return cur;
    }
    return validProjectIds[validProjectIds.length - 1];
  }
  return isAssignableProjectId(currentProjectId) ? currentProjectId.trim() : '';
}

function buildConversationScopeObject(meta) {
  const id = typeof meta?.cascadeId === 'string' ? meta.cascadeId.trim() : '';
  if (!isValidUuid(id)) throw new Error('无效的会话编号');

  const conversation = {
    id,
    title: typeof meta?.title === 'string' && meta.title.trim() ? meta.title.trim() : 'conversation',
  };
  const formattedTime = formatProtoTimestamp(meta?.lastModifiedTime);
  if (formattedTime) conversation.lastModifiedTime = formattedTime;
  if (typeof meta?.source === 'string' && meta.source.trim()) conversation.source = meta.source.trim();
  return { conversation };
}

export function buildConversationDropPayload(metaOrList) {
  if (!Array.isArray(metaOrList)) {
    return JSON.stringify(buildConversationScopeObject(metaOrList));
  }
  const seen = new Set();
  const entries = [];
  for (const item of metaOrList) {
    const obj = buildConversationScopeObject(item);
    if (seen.has(obj.conversation.id)) continue;
    seen.add(obj.conversation.id);
    entries.push(obj);
  }
  if (!entries.length) throw new Error('未选择可引用的会话');
  if (entries.length === 1) return JSON.stringify(entries[0]);
  return JSON.stringify(entries);
}

export function extractExistingMentionIdsFromLexical(editorJson) {
  const ids = new Set();
  const seenNodes = new WeakSet();
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (seenNodes.has(node)) return;
    seenNodes.add(node);

    const rawCandidates = [node.data, node.data?.data, node.item, node.payload];
    for (const raw of rawCandidates) {
      if (typeof raw === 'string' && raw.includes('conversation')) {
        try {
          const parsed = JSON.parse(raw);
          const id = parsed?.conversation?.id;
          if (isValidUuid(id)) ids.add(id.trim());
        } catch {}
      } else if (raw && typeof raw === 'object') {
        const directId = raw?.conversation?.id || raw?.scopeItem?.value?.id;
        if (isValidUuid(directId)) ids.add(directId.trim());
      }
    }

    if (Array.isArray(node.children)) {
      for (const ch of node.children) walk(ch);
    }
  };
  walk(editorJson?.root || editorJson);
  return ids;
}

export function filterAndSortConversations(items, {
  query = '',
  scope = 'all',
  currentProjectId = '',
  selectedIds = [],
} = {}) {
  const list = Array.isArray(items) ? items : [];
  const selectedOrder = new Map();
  (Array.isArray(selectedIds) ? selectedIds : []).forEach((id, idx) => selectedOrder.set(id, idx));

  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = list.filter(item => {
    if (!item || !isValidUuid(item.cascadeId)) return false;
    if (scope === 'selected' && !selectedOrder.has(item.cascadeId)) return false;
    if (scope === 'project' && isAssignableProjectId(currentProjectId)) {
      if (item.projectId !== currentProjectId.trim()) return false;
    }
    if (!tokens.length) return true;
    const haystack = `${item.title || ''} ${item.projectName || ''} ${item.cascadeId}`.toLowerCase();
    return tokens.every(tok => haystack.includes(tok));
  });

  if (scope === 'selected') {
    return filtered.sort((a, b) => (selectedOrder.get(a.cascadeId) ?? 0) - (selectedOrder.get(b.cascadeId) ?? 0));
  }
  return filtered.sort((a, b) => (b.lastModifiedMs || 0) - (a.lastModifiedMs || 0));
}

export function formatRelativeTime(ms, nowMs = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const diff = Math.max(0, nowMs - ms);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dayStr = String(d.getDate()).padStart(2, '0');
  return `${m}-${dayStr}`;
}
