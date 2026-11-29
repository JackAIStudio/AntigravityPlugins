import fs from 'node:fs';
import path from 'node:path';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];

export const SIZE_LIMITS = {
  PDF_BYTES: 10 * 1024 * 1024,
  DOCUMENT_BYTES: 10 * 1024 * 1024,
  TEXT_BYTES: 1 * 1024 * 1024,
  AUDIO_BYTES: 20 * 1024 * 1024,
  ZIP_BYTES: 20 * 1024 * 1024,
  GENERAL_BYTES: 20 * 1024 * 1024,
};

const INLINE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/svg+xml',
  'image/webp',
]);

const DOCUMENT_MIMES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
]);

const DOCUMENT_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']);

const ZIP_MIMES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-zip',
]);

const AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/vnd.wave',
  'audio/mp3',
  'audio/mpeg',
  'audio/m4a',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/opus',
  'audio/l16',
  'audio/webm',
]);

const AUDIO_EXTS = new Set(['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'opus', 'weba']);

const TEXT_MIMES = new Set([
  'text/plain',
  'text/csv',
  'text/markdown',
  'text/html',
  'text/css',
  'text/javascript',
  'text/x-typescript',
  'text/x-python',
  'text/xml',
  'application/xml',
  'application/json',
]);

const TEXT_EXTS = new Set([
  'txt', 'csv', 'json', 'jsonc', 'jsonl', 'md', 'markdown', 'html', 'htm', 'css',
  'scss', 'less', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'py',
  'xml', 'go', 'rs', 'java', 'kt', 'kts', 'cs', 'c', 'cc', 'cpp', 'cxx', 'h',
  'hh', 'hpp', 'swift', 'rb', 'php', 'sh', 'bash', 'zsh', 'ps1', 'sql', 'yaml',
  'yml', 'toml', 'proto', 'graphql', 'gql', 'vue', 'svelte', 'astro', 'lua', 'r',
  'dart', 'scala', 'gradle',
]);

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

export function normalizeAbsolutePath(rawPath) {
  if (typeof rawPath !== 'string') return '';
  const cleaned = rawPath.replace(/[\r\n\0]+/g, '');
  if (!cleaned) return '';
  if (cleaned === '/') return '/';
  return cleaned.replace(/\/+$/, '');
}

export function formatQuotedPath(absPath) {
  const cleaned = typeof absPath === 'string' ? absPath.replace(/[\r\n\0]+/g, '') : '';
  if (!cleaned) return '';
  if (cleaned.includes('"') && !cleaned.includes("'")) return `'${cleaned}'`;
  return `"${cleaned}"`;
}

export function fileUriToPath(uri) {
  if (typeof uri !== 'string') return '';
  const trimmed = uri.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return normalizeAbsolutePath(trimmed);
  if (!/^file:\/\//i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'file:') return '';
    return normalizeAbsolutePath(decodeURIComponent(parsed.pathname));
  } catch {
    return '';
  }
}

export function sanitizeDisplayName(name = '') {
  const base = String(name).replaceAll('\\', '/').split('/').pop() ?? '';
  return Array.from(base.trim(), ch => (/\p{Cc}/u.test(ch) ? '' : /[\s%]/u.test(ch) ? '_' : ch)).join('');
}

export function getExtension(name = '') {
  const idx = String(name).lastIndexOf('.');
  return idx > 0 ? String(name).slice(idx + 1).toLowerCase() : '';
}

export function getBaseMime(type = '') {
  return String(type).split(';')[0].trim().toLowerCase();
}

export function isAsyncMediaCandidate(item) {
  if (!item || item.isDirectory) return false;
  const mime = getBaseMime(item.type);
  const ext = getExtension(item.name);
  if (INLINE_IMAGE_MIMES.has(mime) || mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(ext)) {
    return true;
  }
  if ((mime === 'video/mp4' || mime === 'video/webm' || ext === 'mp4' || ext === 'webm') && (item.size ?? 0) <= SIZE_LIMITS.GENERAL_BYTES) {
    return true;
  }
  return false;
}

export function predictLikelyRejected(item, { beforeMediaCount = 0, maxAttachments = 5, afterErrors = [] } = {}) {
  if (!item) return false;
  const errorJoined = afterErrors.join('\n');
  if (item.isDirectory) {
    return /folders cannot be attached|could not attach folder/i.test(errorJoined);
  }
  if (beforeMediaCount >= maxAttachments && /maximum number of attachments/i.test(errorJoined)) {
    return true;
  }

  const size = Number(item.size) || 0;
  const mime = getBaseMime(item.type);
  const ext = getExtension(item.name);

  if (mime === 'application/pdf' || ext === 'pdf') return size > SIZE_LIMITS.PDF_BYTES;
  if (DOCUMENT_MIMES.has(mime) || DOCUMENT_EXTS.has(ext)) return size > SIZE_LIMITS.DOCUMENT_BYTES;
  if (ZIP_MIMES.has(mime) || ext === 'zip') return size > SIZE_LIMITS.ZIP_BYTES;
  if (TEXT_MIMES.has(mime) || TEXT_EXTS.has(ext)) return size > SIZE_LIMITS.TEXT_BYTES;
  if (AUDIO_MIMES.has(mime) || mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return size > SIZE_LIMITS.AUDIO_BYTES;
  if (INLINE_IMAGE_MIMES.has(mime)) return false;

  // Videos, unknown media, and generic octet-stream files all hit the 20MB single/total cap.
  return size > SIZE_LIMITS.GENERAL_BYTES;
}

export function hasBlockingAttachmentError(errors = []) {
  return errors.some(msg => /total media size exceeds|videos must be at least 1 second long/i.test(String(msg)));
}

function buildDeltaCounts(beforeList = [], afterList = []) {
  const beforeMap = new Map();
  for (const key of beforeList) {
    if (!key) continue;
    beforeMap.set(key, (beforeMap.get(key) || 0) + 1);
  }
  const deltaMap = new Map();
  for (const key of afterList) {
    if (!key) continue;
    const prev = beforeMap.get(key) || 0;
    if (prev > 0) {
      beforeMap.set(key, prev - 1);
    } else {
      deltaMap.set(key, (deltaMap.get(key) || 0) + 1);
    }
  }
  return deltaMap;
}

function consumeKey(map, key) {
  if (!key) return false;
  const count = map.get(key) || 0;
  if (count <= 0) return false;
  map.set(key, count - 1);
  return true;
}

export function diffAcceptedItems(droppedItems = [], beforeSnap = {}, afterSnap = {}) {
  const beforeMentionPaths = (beforeSnap.mentionPaths || []).map(normalizeAbsolutePath).filter(Boolean);
  const afterMentionPaths = (afterSnap.mentionPaths || []).map(normalizeAbsolutePath).filter(Boolean);
  const deltaMentionPaths = buildDeltaCounts(beforeMentionPaths, afterMentionPaths);

  const beforeMentionTexts = (beforeSnap.mentionTexts || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
  const afterMentionTexts = (afterSnap.mentionTexts || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
  const deltaMentionTexts = buildDeltaCounts(beforeMentionTexts, afterMentionTexts);

  const beforeMediaNames = (beforeSnap.mediaNames || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
  const afterMediaNames = (afterSnap.mediaNames || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
  const deltaMediaNames = buildDeltaCounts(beforeMediaNames, afterMediaNames);

  const beforeCount = Number.isFinite(beforeSnap.mediaCount) ? beforeSnap.mediaCount : beforeMediaNames.length;
  const afterCount = Number.isFinite(afterSnap.mediaCount) ? afterSnap.mediaCount : afterMediaNames.length;
  let unmatchedMediaDelta = Math.max(0, afterCount - beforeCount);

  const beforeHadBlocking = hasBlockingAttachmentError(beforeSnap.errors || []);
  const afterHasBlocking = hasBlockingAttachmentError(afterSnap.errors || []);
  const blockingErrorActive = afterHasBlocking && (!beforeHadBlocking || unmatchedMediaDelta > 0);

  const accepted = new Set();
  const pendingAfterMentions = [];

  // 1. Check @file / @directory mentions first (always valid local references).
  for (const item of droppedItems) {
    const normPath = normalizeAbsolutePath(item.absPath);
    if (consumeKey(deltaMentionPaths, normPath)) {
      accepted.add(item.absPath);
      continue;
    }
    const baseName = String(item.name || '').trim().toLowerCase();
    if (baseName && (consumeKey(deltaMentionTexts, `@${baseName}`) || consumeKey(deltaMentionTexts, baseName))) {
      accepted.add(item.absPath);
      continue;
    }
    pendingAfterMentions.push(item);
  }

  // 2. Check native media attachments unless the new attachment triggered a blocking send error (e.g. total > 20MB).
  const unresolved = [];
  const stillUnmatchedForFallback = [];

  for (const item of pendingAfterMentions) {
    if (blockingErrorActive) {
      unresolved.push(item);
      continue;
    }
    const rawName = String(item.name || '').trim().toLowerCase();
    const sanitized = sanitizeDisplayName(item.name || '').toLowerCase();
    const zipName = item.isDirectory && rawName ? `${rawName}.zip` : '';

    if (
      consumeKey(deltaMediaNames, rawName)
      || (sanitized && sanitized !== rawName && consumeKey(deltaMediaNames, sanitized))
      || (zipName && consumeKey(deltaMediaNames, zipName))
    ) {
      accepted.add(item.absPath);
      if (unmatchedMediaDelta > 0) unmatchedMediaDelta -= 1;
    } else {
      stillUnmatchedForFallback.push(item);
    }
  }

  // 3. Fallback count match for renamed attachments (e.g. anonymous image renamed to image.png).
  for (const item of stillUnmatchedForFallback) {
    const likelyRejected = predictLikelyRejected(item, {
      beforeMediaCount: beforeCount,
      afterErrors: afterSnap.errors || [],
    });
    if (!blockingErrorActive && unmatchedMediaDelta > 0 && !likelyRejected) {
      accepted.add(item.absPath);
      unmatchedMediaDelta -= 1;
    } else {
      unresolved.push(item);
    }
  }

  return { accepted, unresolved, blockingErrorActive };
}
