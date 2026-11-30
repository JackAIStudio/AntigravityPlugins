import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ALLOWED_ACTIONS = new Set(['reveal', 'open']);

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

export function encodeFileUri(fsPath) {
  const clean = decodeLocalPath(fsPath);
  if (!clean) return '';
  if (clean === '/') return 'file:///';
  const encoded = clean.split('/').map(segment => encodeURIComponent(segment)).join('/');
  return `file://${encoded}`;
}

export function validateLocalPath(raw) {
  const decoded = decodeLocalPath(raw);
  if (!decoded) return null;

  const candidates = [decoded];
  const strippedAnchor = decoded.replace(/#L\d+(?:-L?\d+)?$/i, '');
  if (strippedAnchor && strippedAnchor !== decoded) {
    candidates.push(strippedAnchor);
  }

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (!resolved.startsWith('/') || resolved.startsWith('/google/src/')) continue;
    try {
      const stat = fs.lstatSync(resolved);
      let isDirectory = stat.isDirectory();
      if (stat.isSymbolicLink()) {
        try {
          isDirectory = fs.statSync(resolved).isDirectory();
        } catch {}
      }
      return {
        path: resolved,
        isDirectory,
        isSymbolicLink: stat.isSymbolicLink(),
      };
    } catch {}
  }

  return null;
}

export async function revealOrOpenPath(rawPath, { action = 'reveal', spawner = spawn } = {}) {
  if (!ALLOWED_ACTIONS.has(action)) {
    throw new Error(`不支持的操作类型：${String(action)}`);
  }

  const decoded = decodeLocalPath(rawPath);
  if (!decoded) {
    throw new Error('仅支持本机文件或文件夹路径。');
  }

  const info = validateLocalPath(decoded);
  if (!info) {
    throw new Error(`本机路径不存在：${decoded}`);
  }

  const args = action === 'reveal' ? ['-R', info.path] : [info.path];

  await new Promise((resolve, reject) => {
    const child = spawner('/usr/bin/open', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', chunk => { stderr += String(chunk); });
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `无法${action === 'reveal' ? '在访达中显示' : '打开'}路径（退出码 ${code}）`));
    });
  });

  return {
    action,
    path: info.path,
    isDirectory: info.isDirectory,
  };
}
