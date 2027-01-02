import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SIZE_LIMITS = {
  PDF_BYTES: 10 * 1024 * 1024,
  DOCUMENT_BYTES: 10 * 1024 * 1024,
  TEXT_BYTES: 1 * 1024 * 1024,
  AUDIO_BYTES: 20 * 1024 * 1024,
  ZIP_BYTES: 20 * 1024 * 1024,
  GENERAL_BYTES: 20 * 1024 * 1024,
};

export const PASTE_SUPPLEMENT_LIMITS = {
  MAX_ATTACHMENTS: 5,
  TOTAL_MEDIA_BUDGET_BYTES: Math.floor(19.5 * 1024 * 1024),
  MAX_SINGLE_READ_BYTES: 20 * 1024 * 1024,
  MAX_BATCH_RAW_BYTES: 36 * 1024 * 1024,
  GRANT_TTL_MS: 15000,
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

const EXT_TO_MIME = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['svg', 'image/svg+xml'],
  ['webp', 'image/webp'],
  ['pdf', 'application/pdf'],
  ['doc', 'application/msword'],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xls', 'application/vnd.ms-excel'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['ppt', 'application/vnd.ms-powerpoint'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ['zip', 'application/zip'],
  ['mp4', 'video/mp4'],
  ['webm', 'video/webm'],
  ['mov', 'video/quicktime'],
  ['mkv', 'video/x-matroska'],
  ['avi', 'video/x-msvideo'],
  ['m4v', 'video/x-m4v'],
  ['wav', 'audio/wav'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/m4a'],
  ['aac', 'audio/aac'],
  ['ogg', 'audio/ogg'],
  ['flac', 'audio/flac'],
  ['opus', 'audio/opus'],
  ['weba', 'audio/webm'],
  ['txt', 'text/plain'],
  ['csv', 'text/csv'],
  ['md', 'text/markdown'],
  ['markdown', 'text/markdown'],
  ['html', 'text/html'],
  ['htm', 'text/html'],
  ['css', 'text/css'],
  ['js', 'text/javascript'],
  ['mjs', 'text/javascript'],
  ['cjs', 'text/javascript'],
  ['ts', 'text/x-typescript'],
  ['tsx', 'text/x-typescript'],
  ['py', 'text/x-python'],
  ['xml', 'application/xml'],
  ['json', 'application/json'],
]);

const JXA_READ_CLIPBOARD_FILES = `
ObjC.import("AppKit");
ObjC.import("Foundation");
(function () {
  const pb = $.NSPasteboard.generalPasteboard;
  if (!pb) return "[]";
  const typesObj = pb.types;
  if (!typesObj) return "[]";
  let hasFileType = false;
  for (let i = 0; i < typesObj.count; i++) {
    const t = ObjC.unwrap(typesObj.objectAtIndex(i));
    if (t === "public.file-url" || t === "NSFilenamesPboardType") {
      hasFileType = true;
      break;
    }
  }
  if (!hasFileType) return "[]";

  const out = [];
  const seen = new Set();
  const pushPath = (p) => {
    if (typeof p === "string" && p.startsWith("/") && !seen.has(p)) {
      seen.add(p);
      out.push(p);
    }
  };

  try {
    const classes = $.NSArray.arrayWithObject($.NSURL.class);
    const opts = $.NSDictionary.dictionaryWithObjectForKey(
      $.NSNumber.numberWithBool(true),
      $.NSPasteboardURLReadingFileURLsOnlyKey
    );
    const urls = pb.readObjectsForClassesOptions(classes, opts);
    if (urls) {
      for (let i = 0; i < urls.count; i++) {
        const u = urls.objectAtIndex(i);
        const fu = u.filePathURL || u;
        pushPath(ObjC.unwrap(fu.path));
      }
    }
  } catch (e) {}

  if (out.length === 0) {
    try {
      const names = pb.propertyListForType("NSFilenamesPboardType");
      if (names && typeof names.count === "number") {
        for (let i = 0; i < names.count; i++) {
          pushPath(ObjC.unwrap(names.objectAtIndex(i)));
        }
      }
    } catch (e) {}
  }

  return JSON.stringify(out);
})();
`.trim();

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

export function guessMimeFromExtension(name = '') {
  return EXT_TO_MIME.get(getExtension(name)) || '';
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

export function isBlockingAttachmentErrorMessage(msg = '') {
  return /total media size exceeds|videos must be at least 1 second long|combined attachments can't exceed/i.test(String(msg));
}

export function hasBlockingAttachmentError(errors = []) {
  return errors.some(msg => isBlockingAttachmentErrorMessage(msg));
}

export function parseInvalidMediaCardText(input) {
  const parts = Array.isArray(input)
    ? input.map(s => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
    : [];
  if (parts.length > 0) {
    if (/^Invalid Media$/i.test(parts[0])) {
      const rest = parts.slice(1).join(' ').trim();
      return { isInvalidMedia: true, message: rest || 'Invalid Media' };
    }
    input = parts.join(' ');
  }

  const normalized = String(input || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return { isInvalidMedia: false, message: '' };
  if (/^Invalid Media(?:\s+|$)/i.test(normalized)) {
    const body = normalized.replace(/^Invalid Media\s*/i, '').trim();
    return { isInvalidMedia: true, message: body || 'Invalid Media' };
  }
  // Real browser DOM concatenates adjacent block elements without spaces
  // (e.g. "Invalid MediaFile size exceeds 20MB limit").
  if (/^Invalid Media(?=[A-Z0-9"'\u4e00-\u9fff])/i.test(normalized)) {
    const body = normalized.slice('Invalid Media'.length).trim();
    return { isInvalidMedia: true, message: body || 'Invalid Media' };
  }
  return { isInvalidMedia: false, message: '' };
}

export function isKnownUploadLimitModalText(text = '') {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return false;
  return /upload exceeds size limit|too many files to upload|folder is nested too deeply|direct upload limits:|use google drive for large uploads|this file exceeds the \d+(?:\.\d+)?\s*mb upload limit|combined attachments can't exceed/i.test(normalized);
}

export function isBlockingUploadLimitViolation(violationKind = '', modalText = '') {
  const kind = String(violationKind || '').trim().toLowerCase();
  if (kind === 'total_size') return true;
  if (
    kind === 'file_size'
    || kind === 'attachment_count'
    || kind === 'folder_file_count'
    || kind === 'folder_size'
    || kind === 'folder_depth'
  ) {
    return false;
  }
  return /combined attachments can't exceed|total media size exceeds/i.test(String(modalText || ''));
}

export function extractUploadLimitModalReason(violationKind = '', modalText = '', maxBytes = 0) {
  const kind = String(violationKind || '').trim().toLowerCase();
  const normalized = String(modalText || '').replace(/\s+/g, ' ').trim();
  if (kind === 'total_size' || /combined attachments can't exceed/i.test(normalized)) {
    return 'Total media size exceeds 20MB limit';
  }
  if (kind === 'attachment_count') return 'Maximum number of attachments reached';
  if (kind === 'folder_depth') return 'Folder is nested too deeply';
  if (kind === 'folder_file_count') return 'Folder exceeds file count limit';
  if (kind === 'folder_size') return 'Folder exceeds size limit';
  if (kind === 'file_size') {
    const mb = Number(maxBytes) > 0 ? Math.round((Number(maxBytes) / (1024 * 1024)) * 10) / 10 : 0;
    if (mb > 0) return `This file exceeds the ${mb} MB upload limit.`;
    return 'File size exceeds 20MB limit';
  }
  const mSize = normalized.match(/this file exceeds the \d+(?:\.\d+)?\s*mb upload limit\.?/i);
  if (mSize) return mSize[0];
  if (/too many files to upload|attach up to \d+ files/i.test(normalized)) {
    return 'Maximum number of attachments reached';
  }
  if (/folder is nested too deeply/i.test(normalized)) {
    return 'Folder is nested too deeply';
  }
  if (/upload exceeds size limit/i.test(normalized)) {
    return 'File size exceeds 20MB limit';
  }
  return '';
}

export function predictLikelyRejected(item, { beforeMediaCount = 0, maxAttachments = 5, afterErrors = [], source = 'drop' } = {}) {
  if (!item) return false;
  const errorJoined = afterErrors.join('\n');
  if (item.isDirectory) {
    if (source === 'paste') return true;
    return /folders cannot be attached|could not attach folder|folder is nested too deeply|folder exceeds (?:file count|size) limit/i.test(errorJoined);
  }
  if (beforeMediaCount >= maxAttachments && /maximum number of attachments|too many files to upload/i.test(errorJoined)) {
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

export function matchesExpectedRejectionError(item, errorMsg = '') {
  if (!item || !errorMsg || isBlockingAttachmentErrorMessage(errorMsg)) return false;
  const msg = String(errorMsg);
  if (/maximum number of attachments|too many files to upload/i.test(msg)) return true;
  if (item.isDirectory) {
    return /folders cannot be attached|could not attach folder|folder is nested too deeply|folder exceeds (?:file count|size) limit/i.test(msg);
  }

  const size = Number(item.size) || 0;
  const mime = getBaseMime(item.type);
  const ext = getExtension(item.name);

  if (/pdf file size exceeds/i.test(msg)) return (mime === 'application/pdf' || ext === 'pdf') && size > SIZE_LIMITS.PDF_BYTES;
  if (/document file size exceeds/i.test(msg)) return (DOCUMENT_MIMES.has(mime) || DOCUMENT_EXTS.has(ext)) && size > SIZE_LIMITS.DOCUMENT_BYTES;
  if (/zip file size exceeds/i.test(msg)) return (ZIP_MIMES.has(mime) || ext === 'zip') && size > SIZE_LIMITS.ZIP_BYTES;
  if (/text file size exceeds/i.test(msg)) return (TEXT_MIMES.has(mime) || TEXT_EXTS.has(ext)) && size > SIZE_LIMITS.TEXT_BYTES;
  if (/audio file size exceeds/i.test(msg)) return (AUDIO_MIMES.has(mime) || mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) && size > SIZE_LIMITS.AUDIO_BYTES;
  if (/this file exceeds the 10\s*mb upload limit/i.test(msg)) {
    return ((mime === 'application/pdf' || ext === 'pdf') && size > SIZE_LIMITS.PDF_BYTES)
      || ((DOCUMENT_MIMES.has(mime) || DOCUMENT_EXTS.has(ext)) && size > SIZE_LIMITS.DOCUMENT_BYTES);
  }
  if (/this file exceeds the 1\s*mb upload limit/i.test(msg)) {
    return (TEXT_MIMES.has(mime) || TEXT_EXTS.has(ext)) && size > SIZE_LIMITS.TEXT_BYTES;
  }
  if (/this file exceeds the 20\s*mb upload limit/i.test(msg)) {
    const isUnder20Limit = (mime === 'application/pdf' || ext === 'pdf')
      || DOCUMENT_MIMES.has(mime) || DOCUMENT_EXTS.has(ext)
      || TEXT_MIMES.has(mime) || TEXT_EXTS.has(ext)
      || INLINE_IMAGE_MIMES.has(mime);
    return !isUnder20Limit && size > SIZE_LIMITS.GENERAL_BYTES;
  }
  if (/file size exceeds 20mb/i.test(msg)) {
    const isSpecific = (mime === 'application/pdf' || ext === 'pdf')
      || DOCUMENT_MIMES.has(mime) || DOCUMENT_EXTS.has(ext)
      || ZIP_MIMES.has(mime) || ext === 'zip'
      || TEXT_MIMES.has(mime) || TEXT_EXTS.has(ext)
      || AUDIO_MIMES.has(mime) || mime.startsWith('audio/') || AUDIO_EXTS.has(ext)
      || INLINE_IMAGE_MIMES.has(mime);
    return !isSpecific && size > SIZE_LIMITS.GENERAL_BYTES;
  }
  return false;
}

export function translateInvalidMediaReason(rawMessage = '') {
  const msg = String(rawMessage || '').trim();
  if (!msg || /^invalid media$/i.test(msg)) return '';
  if (/pdf file size exceeds/i.test(msg)) return 'PDF 超出原生 10MB 限制';
  if (/document file size exceeds/i.test(msg)) return '文档超出原生 10MB 限制';
  if (/text file size exceeds/i.test(msg)) return '文本超出原生 1MB 限制';
  if (/audio file size exceeds/i.test(msg)) return '音频超出原生 20MB 限制';
  if (/zip file size exceeds/i.test(msg)) return '压缩包超出原生 20MB 限制';
  if (/file size exceeds 20mb/i.test(msg)) return '超出原生 20MB 附件限制';
  const uploadLimitMatch = msg.match(/this file exceeds the (\d+(?:\.\d+)?)\s*mb upload limit/i);
  if (uploadLimitMatch) return `超出原生 ${uploadLimitMatch[1]}MB 附件限制`;
  if (/maximum number of attachments|too many files to upload/i.test(msg)) return '已达原生附件数量上限';
  if (/skipped to keep combined attachments within 20mb/i.test(msg)) return '为避免超出原生 20MB 总大小限制';
  if (/folder is nested too deeply/i.test(msg)) return '文件夹嵌套层级超出原生限制';
  if (/folder exceeds file count limit/i.test(msg)) return '文件夹文件数超出原生限制';
  if (/folder exceeds size limit/i.test(msg)) return '文件夹体积超出原生限制';
  if (/folders cannot be attached|could not attach folder/i.test(msg)) return '原生不支持直接附加文件夹';
  if (/failed to attach file/i.test(msg)) return '原生无法直接附加该文件';
  if (/failed to process image/i.test(msg)) return '原生处理图片失败';
  if (/unsupported|not supported/i.test(msg)) return '原生暂不支持该文件格式';
  return msg;
}

export function buildFallbackNoticeSummary(items = [], errors = [], source = 'drop') {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!list.length) return null;

  const count = list.length;
  const allDirs = list.every(i => i.isDirectory);
  const title = count === 1
    ? (allDirs ? '已转为本地文件夹路径' : '已转为本地路径')
    : `已将 ${count} 项转为本地路径`;

  const translatedErrors = [];
  for (const err of (errors || [])) {
    if (isBlockingAttachmentErrorMessage(err)) continue;
    const reason = translateInvalidMediaReason(err);
    if (reason && !translatedErrors.includes(reason)) translatedErrors.push(reason);
  }

  let reason = translatedErrors[0] || '';
  if (!reason) {
    if (allDirs) {
      reason = source === 'paste' ? '原生不支持直接粘贴文件夹' : '原生不支持直接附加文件夹';
    } else if (source === 'paste') {
      reason = '原生粘贴未接收，已自动写入路径';
    } else {
      reason = '原生未能直接附加，已自动写入路径';
    }
  }

  const names = list.map(i => i.name || normalizeAbsolutePath(i.absPath).split('/').pop() || i.absPath).filter(Boolean);
  const namePreview = names.length <= 2
    ? names.join('、')
    : `${names.slice(0, 2).join('、')} 等 ${names.length} 项`;

  return {
    title,
    detail: namePreview ? `${reason} · ${namePreview}` : reason,
  };
}

export function isPotentialFinderFilenamePaste(plainText = '', htmlText = '') {
  if (typeof htmlText === 'string' && htmlText.trim()) return false;
  if (typeof plainText !== 'string') return false;
  const normalized = plainText.replace(/\r\n?/g, '\n');
  if (!normalized.trim() || normalized.length > 16384) return false;
  const lines = normalized.split('\n');
  if (lines.length === 0 || lines.length > 200) return false;
  return lines.every(line =>
    line.length > 0
    && line.length <= 255
    && !line.includes('/')
    && !line.includes('\0')
    && line.trim() === line);
}

export function doesPlainTextMatchFilenames(plainText = '', items = []) {
  if (typeof plainText !== 'string' || !plainText.trim() || !Array.isArray(items) || !items.length) return false;
  const normalized = plainText.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
  if (!normalized) return false;
  const lines = normalized.split('\n');
  if (lines.length !== items.length) return false;

  const expectedNames = items.map(item => {
    const raw = String(item?.name || '').trim();
    if (raw) return raw;
    const norm = normalizeAbsolutePath(item?.absPath || '');
    return norm === '/' ? '/' : norm.slice(norm.lastIndexOf('/') + 1);
  });

  const stripExt = (name) => {
    const idx = name.lastIndexOf('.');
    return idx > 0 ? name.slice(0, idx) : name;
  };

  const lineMatchesItem = (line, expected, isDirectory) => {
    if (line === expected) return true;
    // Finder may hide known file extensions in text/plain for regular files.
    if (!isDirectory && line === stripExt(expected)) return true;
    return false;
  };

  if (lines.every((line, i) => lineMatchesItem(line, expectedNames[i], Boolean(items[i]?.isDirectory)))) {
    return true;
  }

  // Fallback for order differences between NSPasteboard URL enumeration and Finder plain-text order.
  const remaining = items.map((item, i) => ({
    expected: expectedNames[i],
    isDirectory: Boolean(item?.isDirectory),
  }));
  for (const line of lines) {
    const idx = remaining.findIndex(r => lineMatchesItem(line, r.expected, r.isDirectory));
    if (idx < 0) return false;
    remaining.splice(idx, 1);
  }
  return remaining.length === 0;
}

export function mergeLocalItems(primaryItems = [], secondaryItems = []) {
  const byNorm = new Map();
  const order = [];

  const upsert = (item, preferDirectoryAndSize = false) => {
    if (!item || typeof item.absPath !== 'string') return;
    const norm = normalizeAbsolutePath(item.absPath);
    if (!norm) return;
    const fallbackName = norm === '/' ? '/' : norm.slice(norm.lastIndexOf('/') + 1);
    const existing = byNorm.get(norm);
    if (!existing) {
      const next = {
        absPath: item.absPath,
        name: item.name || fallbackName,
        size: Number(item.size) || 0,
        type: String(item.type || ''),
        isDirectory: Boolean(item.isDirectory),
      };
      byNorm.set(norm, next);
      order.push(norm);
      return;
    }
    if (preferDirectoryAndSize) {
      if (typeof item.isDirectory === 'boolean') existing.isDirectory = item.isDirectory;
      if (Number.isFinite(Number(item.size)) && (Number(item.size) > 0 || existing.isDirectory)) {
        existing.size = Number(item.size);
      }
    } else if (item.isDirectory) {
      existing.isDirectory = true;
    }
    if (!existing.type && item.type) existing.type = String(item.type);
    if (!existing.name && item.name) existing.name = String(item.name);
    if (!existing.size && Number(item.size) > 0) existing.size = Number(item.size);
  };

  for (const item of primaryItems) upsert(item, true);
  for (const item of secondaryItems) upsert(item, false);

  return order.map(norm => byNorm.get(norm));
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

export function diffAcceptedItems(droppedItems = [], beforeSnap = {}, afterSnap = {}, { source = 'drop' } = {}) {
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
      source,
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

export function computeAsyncSettleTimeoutMs(asyncCount = 1) {
  const count = Math.max(1, Number(asyncCount) || 1);
  return Math.min(5000, 1800 + (count - 1) * 700);
}

export function isNativePasteSupplementCandidate(item) {
  if (!item || item.isDirectory) return false;
  const size = Number(item.size) || 0;
  if (size <= 0) return false;

  const mime = getBaseMime(item.type) || guessMimeFromExtension(item.name);
  const ext = getExtension(item.name);

  if (INLINE_IMAGE_MIMES.has(mime)) return size <= PASTE_SUPPLEMENT_LIMITS.MAX_SINGLE_READ_BYTES;
  if (mime === 'application/pdf' || ext === 'pdf') return size <= SIZE_LIMITS.PDF_BYTES;
  if (DOCUMENT_MIMES.has(mime) || DOCUMENT_EXTS.has(ext)) return size <= SIZE_LIMITS.DOCUMENT_BYTES;
  if (AUDIO_MIMES.has(mime) || AUDIO_EXTS.has(ext)) return size <= SIZE_LIMITS.AUDIO_BYTES;
  if (mime === 'video/mp4' || mime === 'video/webm' || ext === 'mp4' || ext === 'webm') return size <= SIZE_LIMITS.GENERAL_BYTES;
  if (ZIP_MIMES.has(mime) || ext === 'zip') return size <= SIZE_LIMITS.ZIP_BYTES;
  if (TEXT_MIMES.has(mime) || TEXT_EXTS.has(ext)) return size <= SIZE_LIMITS.TEXT_BYTES;
  return false;
}

export function estimateNativeAttachmentBytes(item) {
  if (!item || item.isDirectory) return 0;
  const size = Math.max(0, Number(item.size) || 0);
  const mime = getBaseMime(item.type) || guessMimeFromExtension(item.name);
  if (INLINE_IMAGE_MIMES.has(mime) && mime !== 'image/svg+xml') {
    return Math.min(size, 1024 * 1024) + 10 * 1024;
  }
  return size;
}

export function matchNativePastedItem(allItems = [], nativeHint = null) {
  if (!nativeHint || !Array.isArray(allItems) || allItems.length === 0) return null;
  const hintPath = normalizeAbsolutePath(nativeHint.absPath || '');
  if (hintPath) {
    const exact = allItems.find(item => !item.isDirectory && normalizeAbsolutePath(item.absPath) === hintPath);
    if (exact) return exact;
  }
  const hintName = String(nativeHint.name || '').trim().toLowerCase();
  const hintSize = Number(nativeHint.size) || 0;
  if (!hintName) return null;

  if (hintSize > 0) {
    const byNameAndSize = allItems.find(item =>
      !item.isDirectory
      && String(item.name || '').trim().toLowerCase() === hintName
      && Number(item.size) === hintSize);
    if (byNameAndSize) return byNameAndSize;
  }
  return allItems.find(item =>
    !item.isDirectory && String(item.name || '').trim().toLowerCase() === hintName) || null;
}

export function selectPasteSupplementItems(allItems = [], {
  nativeHandledItem = null,
  acceptedPaths = new Set(),
  beforeMediaCount = 0,
  beforeMediaBytes = 0,
  maxAttachments = PASTE_SUPPLEMENT_LIMITS.MAX_ATTACHMENTS,
  maxTotalBytes = PASTE_SUPPLEMENT_LIMITS.TOTAL_MEDIA_BUDGET_BYTES,
  maxRawReadBytes = PASTE_SUPPLEMENT_LIMITS.MAX_BATCH_RAW_BYTES,
} = {}) {
  const skippedReasons = new Map();
  if (!Array.isArray(allItems) || allItems.length <= 1) {
    return { candidates: [], skippedReasons };
  }

  const acceptedSet = acceptedPaths instanceof Set ? acceptedPaths : new Set(acceptedPaths || []);
  const nativePath = nativeHandledItem?.absPath ? normalizeAbsolutePath(nativeHandledItem.absPath) : '';

  let usedSlots = Math.max(0, Number(beforeMediaCount) || 0);
  let projectedBytes = Math.max(0, Number(beforeMediaBytes) || 0);

  for (const item of allItems) {
    if (acceptedSet.has(item.absPath)) {
      usedSlots += 1;
      projectedBytes += estimateNativeAttachmentBytes(item);
    }
  }

  if (nativeHandledItem && !acceptedSet.has(nativeHandledItem.absPath)) {
    const nativeWillLikelyFail = predictLikelyRejected(nativeHandledItem, {
      beforeMediaCount: usedSlots,
      maxAttachments,
      source: 'paste',
    });
    if (!nativeWillLikelyFail && isNativePasteSupplementCandidate(nativeHandledItem)) {
      usedSlots += 1;
      projectedBytes += estimateNativeAttachmentBytes(nativeHandledItem);
    }
  }

  const candidates = [];
  let rawBytes = 0;

  for (const item of allItems) {
    if (!item || item.isDirectory) continue;
    const norm = normalizeAbsolutePath(item.absPath);
    if (!norm || acceptedSet.has(item.absPath) || (nativePath && norm === nativePath)) continue;
    if (!isNativePasteSupplementCandidate(item)) continue;

    if (usedSlots >= maxAttachments) {
      skippedReasons.set(item.absPath, 'Maximum number of attachments reached');
      continue;
    }

    const estBytes = estimateNativeAttachmentBytes(item);
    if (projectedBytes + estBytes > maxTotalBytes) {
      skippedReasons.set(item.absPath, 'Skipped to keep combined attachments within 20MB limit');
      continue;
    }

    const size = Math.max(0, Number(item.size) || 0);
    if (rawBytes + size > maxRawReadBytes) {
      continue;
    }

    candidates.push(item);
    usedSlots += 1;
    projectedBytes += estBytes;
    rawBytes += size;
  }

  return { candidates, skippedReasons };
}

export function registerClipboardFileGrants(grantsMap, items = [], {
  now = Date.now(),
  ttlMs = PASTE_SUPPLEMENT_LIMITS.GRANT_TTL_MS,
  maxEntries = 200,
} = {}) {
  if (!(grantsMap instanceof Map)) return 0;
  for (const [key, entry] of grantsMap.entries()) {
    if (!entry || now > entry.expiresAt) grantsMap.delete(key);
  }
  let added = 0;
  for (const item of items) {
    if (!isNativePasteSupplementCandidate(item)) continue;
    const norm = normalizeAbsolutePath(item.absPath);
    if (!norm || !norm.startsWith('/') || norm.startsWith('/google/src/')) continue;
    grantsMap.set(norm, {
      absPath: norm,
      name: item.name || path.basename(norm),
      type: getBaseMime(item.type) || guessMimeFromExtension(item.name || norm),
      size: Number(item.size) || 0,
      expiresAt: now + ttlMs,
    });
    added += 1;
  }
  while (grantsMap.size > maxEntries) {
    const oldestKey = grantsMap.keys().next().value;
    if (oldestKey === undefined) break;
    grantsMap.delete(oldestKey);
  }
  return added;
}

export async function readGrantedClipboardFile(rawPath, grantsMap, {
  now = Date.now(),
  lstatFn = fs.lstatSync,
  statFn = fs.statSync,
  readFileFn = fs.promises.readFile,
  maxBytes = PASTE_SUPPLEMENT_LIMITS.MAX_SINGLE_READ_BYTES,
} = {}) {
  if (!(grantsMap instanceof Map)) {
    throw new Error('未找到有效的剪贴板文件授权。');
  }
  const normalized = normalizeAbsolutePath(rawPath);
  if (!normalized || !normalized.startsWith('/') || normalized.startsWith('/google/src/')) {
    throw new Error('不允许读取该路径。');
  }
  const grant = grantsMap.get(normalized);
  grantsMap.delete(normalized);
  if (!grant || now > grant.expiresAt) {
    throw new Error('剪贴板文件读取授权不存在或已过期。');
  }

  const resolved = path.resolve(normalized);
  if (!resolved.startsWith('/') || resolved.startsWith('/google/src/')) {
    throw new Error('不允许读取该路径。');
  }

  let stat = lstatFn(resolved);
  if (stat.isSymbolicLink()) {
    stat = statFn(resolved);
  }
  if (!stat.isFile() || stat.isDirectory()) {
    throw new Error('目标不是普通文件。');
  }
  const statSize = Number(stat.size) || 0;
  if (statSize <= 0 || statSize > maxBytes) {
    throw new Error('文件大小超出允许的粘贴补送上限。');
  }

  const buffer = await readFileFn(resolved);
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (bytes.length <= 0 || bytes.length > maxBytes) {
    throw new Error('读取的文件字节超出允许上限。');
  }

  const name = grant.name || path.basename(resolved);
  return {
    absPath: resolved,
    name,
    type: grant.type || guessMimeFromExtension(name) || 'application/octet-stream',
    size: bytes.length,
    base64: bytes.toString('base64'),
  };
}

export function parseClipboardPathsOutput(stdout = '') {
  const trimmed = String(stdout || '').trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of parsed) {
      const normalized = normalizeAbsolutePath(raw);
      if (!normalized || !normalized.startsWith('/') || normalized.startsWith('/google/src/')) continue;
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      out.push(normalized);
    }
    return out;
  } catch {
    return [];
  }
}

export function inspectLocalClipboardPath(rawPath, { lstatFn = fs.lstatSync, statFn = fs.statSync } = {}) {
  const normalized = normalizeAbsolutePath(rawPath);
  if (!normalized || !normalized.startsWith('/') || normalized.startsWith('/google/src/')) return null;
  const resolved = path.resolve(normalized);
  if (!resolved.startsWith('/') || resolved.startsWith('/google/src/')) return null;
  try {
    const lstat = lstatFn(resolved);
    let isDirectory = lstat.isDirectory();
    let size = isDirectory ? 0 : (Number(lstat.size) || 0);
    if (lstat.isSymbolicLink()) {
      try {
        const targetStat = statFn(resolved);
        isDirectory = targetStat.isDirectory();
        size = isDirectory ? 0 : (Number(targetStat.size) || 0);
      } catch {}
    }
    const name = resolved === '/' ? '/' : path.basename(resolved);
    return {
      absPath: resolved,
      name,
      size,
      type: isDirectory ? '' : guessMimeFromExtension(name),
      isDirectory,
    };
  } catch {
    return null;
  }
}

export async function readClipboardLocalFiles({
  spawner = spawn,
  lstatFn = fs.lstatSync,
  statFn = fs.statSync,
  timeoutMs = 2000,
} = {}) {
  const stdout = await new Promise((resolve, reject) => {
    const child = spawner('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA_READ_CLIPBOARD_FILES], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error('读取剪贴板文件列表超时'));
    }, timeoutMs);
    child.stdout?.on('data', chunk => { out += String(chunk); });
    child.stderr?.on('data', chunk => { err += String(chunk); });
    child.once('error', error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(err.trim() || `读取剪贴板失败（退出码 ${code}）`));
    });
  });

  const rawPaths = parseClipboardPathsOutput(stdout);
  const items = [];
  const seen = new Set();
  for (const p of rawPaths) {
    const inspected = inspectLocalClipboardPath(p, { lstatFn, statFn });
    if (!inspected || seen.has(inspected.absPath)) continue;
    seen.add(inspected.absPath);
    items.push(inspected);
  }
  return items;
}
