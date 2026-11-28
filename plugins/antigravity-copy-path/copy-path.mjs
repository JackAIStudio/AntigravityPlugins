import fs from 'node:fs';
import path from 'node:path';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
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

function trimTrailingSlashes(fsPath) {
  if (fsPath === '/') return '/';
  return fsPath.replace(/\/+$/, '') || '/';
}

export function decodeLocalPath(raw) {
  let s = '';
  if (typeof raw === 'string') {
    s = raw.trim();
  } else if (raw && typeof raw === 'object') {
    if (typeof raw.fsPath === 'string' && raw.fsPath.trim()) s = raw.fsPath.trim();
    else if (typeof raw.toString === 'function') {
      const str = raw.toString();
      if (str && str !== '[object Object]') s = str.trim();
    }
  }
  if (!s || s.includes('\0')) return '';

  if (/^file:\/\//i.test(s)) {
    try {
      const url = new URL(s);
      if (url.protocol !== 'file:') return '';
      if (url.hostname && url.hostname.toLowerCase() !== 'localhost') return '';
      const decoded = decodeURIComponent(url.pathname);
      if (!decoded || !decoded.startsWith('/') || decoded.includes('\0')) return '';
      const normalized = trimTrailingSlashes(decoded);
      return normalized.startsWith('/google/src/') ? '' : normalized;
    } catch {
      return '';
    }
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return '';
  if (!s.startsWith('/')) return '';
  const normalized = trimTrailingSlashes(s);
  return normalized.startsWith('/google/src/') ? '' : normalized;
}

export function extractLocalPathsFromResources(resources) {
  const out = [];
  if (!Array.isArray(resources)) return out;
  for (const r of resources) {
    const c = r?.type?.case;
    const raw = c === 'folderUri' ? r.type.value : c === 'gitFolder' ? r.type.value?.folderUri : '';
    const decoded = decodeLocalPath(raw);
    if (decoded && !out.includes(decoded)) out.push(decoded);
  }
  return out;
}

export function resolveProjectPathsFromState({ projectIds = [], sidebarProjects = [], projectResources = [] } = {}) {
  const ids = [...new Set(
    (Array.isArray(projectIds) ? projectIds : [projectIds])
      .map(id => (typeof id === 'string' ? id.trim() : ''))
      .filter(id => id && id !== 'outside-of-project'),
  )];
  if (!ids.length) return [];

  const paths = [];
  const add = raw => {
    const decoded = decodeLocalPath(raw);
    if (decoded && !paths.includes(decoded)) paths.push(decoded);
  };

  if (Array.isArray(sidebarProjects)) {
    for (const id of ids) {
      const match = sidebarProjects.find(p => p?.id === id);
      if (Array.isArray(match?.folderUris)) {
        for (const uri of match.folderUris) add(uri);
      }
    }
  }

  if (!paths.length && Array.isArray(projectResources)) {
    for (const p of extractLocalPathsFromResources(projectResources)) add(p);
  }

  return paths;
}

export function resolveConversationPathsFromState({
  cascadeId = '',
  summaries = null,
  externalSummaries = null,
  sidebarProjects = [],
  projectResourcesById = null,
} = {}) {
  const cid = typeof cascadeId === 'string' ? cascadeId.trim() : '';
  if (!isValidUuid(cid)) return [];

  const summary = summaries?.[cid] || externalSummaries?.[cid] || null;
  if (!summary || typeof summary !== 'object') return [];

  const paths = [];
  const add = raw => {
    const decoded = decodeLocalPath(raw);
    if (decoded && !paths.includes(decoded)) paths.push(decoded);
  };

  const addWorkspaceList = list => {
    if (!Array.isArray(list)) return;
    for (const ws of list) {
      const folder = decodeLocalPath(ws?.workspaceFolderAbsoluteUri);
      if (folder) add(folder);
      else add(ws?.gitRootAbsoluteUri);
    }
  };

  addWorkspaceList(summary.workspaces);
  addWorkspaceList(summary.trajectoryMetadata?.workspaces);

  if (Array.isArray(summary.trajectoryMetadata?.workspaceUris)) {
    for (const uri of summary.trajectoryMetadata.workspaceUris) add(uri);
  }

  if (!paths.length) {
    const pid = typeof summary.trajectoryMetadata?.projectId === 'string'
      ? summary.trajectoryMetadata.projectId.trim()
      : '';
    if (pid && pid !== 'outside-of-project') {
      const resources = typeof projectResourcesById === 'function'
        ? projectResourcesById(pid)
        : projectResourcesById?.[pid];
      for (const p of resolveProjectPathsFromState({
        projectIds: [pid],
        sidebarProjects,
        projectResources: resources,
      })) {
        add(p);
      }
    }
  }

  return paths;
}

export function formatPathsForClipboard(paths) {
  if (!Array.isArray(paths) || !paths.length) return '';
  return paths.join('\n');
}
