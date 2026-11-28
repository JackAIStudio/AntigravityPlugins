import fs from 'node:fs';
import path from 'node:path';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const CIDER_SCOPE_ITEM_MIME = 'application/context-scope-item-cider';
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

export function resolveConversationTitle(summary, fallbackText = '') {
  const annotated = typeof summary?.annotations?.title === 'string' ? summary.annotations.title.trim() : '';
  if (annotated) return annotated;

  const rawSummary = typeof summary?.summary === 'string' ? summary.summary.trim() : '';
  if (rawSummary) {
    return rawSummary.length > 60 ? `${rawSummary.slice(0, 60)}\u2026` : rawSummary;
  }

  const fallback = typeof fallbackText === 'string' ? fallbackText.replace(/\s+/g, ' ').trim() : '';
  if (fallback) {
    return fallback.length > 60 ? `${fallback.slice(0, 60)}\u2026` : fallback;
  }
  return 'conversation';
}

export function buildConversationDropPayload({ cascadeId, title, lastModifiedTime = '', source = '' }) {
  const id = typeof cascadeId === 'string' ? cascadeId.trim() : '';
  if (!isValidUuid(id)) throw new Error('无效的会话编号');

  const conversation = {
    id,
    title: typeof title === 'string' && title.trim() ? title.trim() : 'conversation',
  };
  const formattedTime = formatProtoTimestamp(lastModifiedTime);
  if (formattedTime) conversation.lastModifiedTime = formattedTime;
  if (typeof source === 'string' && source.trim()) conversation.source = source.trim();

  return JSON.stringify({ conversation });
}
