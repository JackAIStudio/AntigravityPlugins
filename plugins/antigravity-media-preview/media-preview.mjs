import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';

export const MIN_SUPPORTED_VERSION = [2, 32, 0];
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DEFAULT_CACHE_MAX_BYTES = 1024 * 1024 * 1024; // 1 GiB
export const DEFAULT_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const DEFAULT_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export const MEDIA_EXT_MAP = Object.freeze({
  // Video — direct loopback Range streaming (Chromium mov/mp4 demuxer plays .mov HEVC+PCM natively when served as video/mp4)
  '.mp4': { kind: 'video', mime: 'video/mp4', direct: true, label: 'MP4' },
  '.mov': { kind: 'video', mime: 'video/mp4', direct: true, label: 'MOV' },
  '.m4v': { kind: 'video', mime: 'video/mp4', direct: true, label: 'M4V' },
  '.webm': { kind: 'video', mime: 'video/webm', direct: true, label: 'WebM' },
  '.ogv': { kind: 'video', mime: 'video/ogg', direct: true, label: 'OGV' },
  '.3gp': { kind: 'video', mime: 'video/mp4', direct: true, label: '3GP' },
  // Video — container typically requires remux/transcode proxy
  '.mkv': { kind: 'video', mime: 'video/x-matroska', direct: false, label: 'MKV' },
  '.avi': { kind: 'video', mime: 'video/x-msvideo', direct: false, label: 'AVI' },
  '.flv': { kind: 'video', mime: 'video/x-flv', direct: false, label: 'FLV' },
  '.wmv': { kind: 'video', mime: 'video/x-ms-wmv', direct: false, label: 'WMV' },
  '.ts': { kind: 'video', mime: 'video/mp2t', direct: false, label: 'TS' },
  '.mts': { kind: 'video', mime: 'video/mp2t', direct: false, label: 'MTS' },
  '.m2ts': { kind: 'video', mime: 'video/mp2t', direct: false, label: 'M2TS' },

  // Audio — direct loopback Range streaming
  '.mp3': { kind: 'audio', mime: 'audio/mpeg', direct: true, label: 'MP3' },
  '.wav': { kind: 'audio', mime: 'audio/wav', direct: true, label: 'WAV' },
  '.m4a': { kind: 'audio', mime: 'audio/mp4', direct: true, label: 'M4A' },
  '.aac': { kind: 'audio', mime: 'audio/aac', direct: true, label: 'AAC' },
  '.ogg': { kind: 'audio', mime: 'audio/ogg', direct: true, label: 'OGG' },
  '.oga': { kind: 'audio', mime: 'audio/ogg', direct: true, label: 'OGA' },
  '.opus': { kind: 'audio', mime: 'audio/ogg', direct: true, label: 'Opus' },
  '.flac': { kind: 'audio', mime: 'audio/flac', direct: true, label: 'FLAC' },
  // Audio — requires lightweight AAC proxy
  '.aiff': { kind: 'audio', mime: 'audio/aiff', direct: false, label: 'AIFF' },
  '.aif': { kind: 'audio', mime: 'audio/aiff', direct: false, label: 'AIF' },
  '.caf': { kind: 'audio', mime: 'audio/x-caf', direct: false, label: 'CAF' },
  '.wma': { kind: 'audio', mime: 'audio/x-ms-wma', direct: false, label: 'WMA' },
  '.amr': { kind: 'audio', mime: 'audio/amr', direct: false, label: 'AMR' },

  // Image — direct streaming
  '.png': { kind: 'image', mime: 'image/png', direct: true, label: 'PNG' },
  '.jpg': { kind: 'image', mime: 'image/jpeg', direct: true, label: 'JPEG' },
  '.jpeg': { kind: 'image', mime: 'image/jpeg', direct: true, label: 'JPEG' },
  '.webp': { kind: 'image', mime: 'image/webp', direct: true, label: 'WebP' },
  '.gif': { kind: 'image', mime: 'image/gif', direct: true, label: 'GIF' },
  '.bmp': { kind: 'image', mime: 'image/bmp', direct: true, label: 'BMP' },
  '.ico': { kind: 'image', mime: 'image/x-icon', direct: true, label: 'ICO' },
  '.avif': { kind: 'image', mime: 'image/avif', direct: true, label: 'AVIF' },
  '.svg': { kind: 'image', mime: 'image/svg+xml', direct: true, label: 'SVG' },
  // Image — macOS native sips / ffmpeg conversion
  '.heic': { kind: 'image', mime: 'image/heic', direct: false, label: 'HEIC' },
  '.heif': { kind: 'image', mime: 'image/heif', direct: false, label: 'HEIF' },
  '.tif': { kind: 'image', mime: 'image/tiff', direct: false, label: 'TIFF' },
  '.tiff': { kind: 'image', mime: 'image/tiff', direct: false, label: 'TIFF' },

  // PDF — direct inline streaming
  '.pdf': { kind: 'pdf', mime: 'application/pdf', direct: true, label: 'PDF' },
});

const BROWSER_COPYABLE_VIDEO_CODECS = new Set(['h264', 'hevc', 'av1', 'vp9', 'vp8']);
const BROWSER_SUPPORTED_PIX_FMTS = new Set([
  'yuv420p',
  'yuvj420p',
  'nv12',
  'yuv420p10le',
  'p010le',
]);
const UNSUPPORTED_VIDEO_CODECS = new Set([
  'prores',
  'dnxhd',
  'mjpeg',
  'mpeg2video',
  'mpeg1video',
  'mpeg4',
  'wmv1',
  'wmv2',
  'wmv3',
  'vc1',
  'rawvideo',
  'qtrle',
  'cfhd',
  'v210',
  'dvvideo',
  'cinepak',
  'flv1',
  'vp6',
  'vp6f',
  'theora',
  'msmpeg4v3',
]);
const COPYABLE_AUDIO_IN_MP4 = new Set(['aac', 'mp3', 'opus', 'flac', 'alac']);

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

export function trimTrailingSlashes(fsPath) {
  if (fsPath === '/') return '/';
  return fsPath.replace(/\/+$/, '') || '/';
}

export function decodeLocalPath(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('\0')) return '';

  if (/^file:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (url.protocol !== 'file:') return '';
      if (url.hostname && url.hostname.toLowerCase() !== 'localhost') return '';
      const decoded = decodeURIComponent(url.pathname);
      if (!decoded || !decoded.startsWith('/') || decoded.includes('\0')) return '';
      const normalized = trimTrailingSlashes(path.posix.normalize(decoded));
      return normalized.startsWith('/google/src/') ? '' : normalized;
    } catch {
      return '';
    }
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return '';
  if (!trimmed.startsWith('/')) return '';
  const normalized = trimTrailingSlashes(path.posix.normalize(trimmed));
  return normalized.startsWith('/google/src/') ? '' : normalized;
}

export function classifyMediaPath(fsPath) {
  const clean = decodeLocalPath(fsPath);
  if (!clean) return null;
  const ext = path.extname(clean).toLowerCase();
  if (!ext || !Object.prototype.hasOwnProperty.call(MEDIA_EXT_MAP, ext)) return null;
  // .ts in code projects is overwhelmingly TypeScript unless explicitly large binary video;
  // never hijack small .ts files, and let client-side only trigger on native binary/20MB error views.
  const entry = MEDIA_EXT_MAP[ext];
  return {
    path: clean,
    ext,
    kind: entry.kind,
    mime: entry.mime,
    direct: entry.direct,
    label: entry.label,
    basename: path.basename(clean),
  };
}

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && val >= 1024; i++) {
    val /= 1024;
    unit = units[i];
  }
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${unit}`;
}

export function formatDuration(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = n => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * Parse a single HTTP byte range per RFC 7233.
 * Returns:
 * - null: no Range header or non-bytes unit (caller serves full 200)
 * - { unsatisfiable: true }: invalid or out-of-bounds range (caller serves 416)
 * - { start, end, length }: valid inclusive byte range (caller serves 206)
 */
export function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null;
  const trimmed = rangeHeader.trim();
  if (!/^bytes=/i.test(trimmed)) return null;

  const spec = trimmed.slice(6).trim();
  if (!spec) return { unsatisfiable: true };
  // Multi-range requests are rare for media; take the first range only if clean, else serve 200.
  if (spec.includes(',')) return null;

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { unsatisfiable: true };

  if (!Number.isInteger(fileSize) || fileSize <= 0) {
    return { unsatisfiable: true };
  }

  const rawStart = match[1];
  const rawEnd = match[2];
  if (!rawStart && !rawEnd) return { unsatisfiable: true };

  let start;
  let end;
  if (!rawStart) {
    // Suffix byte range: bytes=-500
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { unsatisfiable: true };
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : fileSize - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return { unsatisfiable: true };
    if (start < 0 || start >= fileSize || end < start) return { unsatisfiable: true };
    if (end >= fileSize) end = fileSize - 1;
  }

  return {
    start,
    end,
    length: end - start + 1,
  };
}

export function isAllowedLoopbackOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:')
      && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch {
    return false;
  }
}

export function resolveExecutable(name, candidates = []) {
  const checked = new Set();
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const all = [
    ...candidates,
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
    ...pathDirs.map(dir => path.join(dir, name)),
  ];
  for (const candidate of all) {
    if (!candidate || checked.has(candidate)) continue;
    checked.add(candidate);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      const st = fs.statSync(candidate);
      if (st.isFile()) return candidate;
    } catch {}
  }
  return '';
}

export function detectTools(env = process.env) {
  return {
    ffmpeg: resolveExecutable('ffmpeg', env.AG_MEDIA_FFMPEG ? [env.AG_MEDIA_FFMPEG] : []),
    ffprobe: resolveExecutable('ffprobe', env.AG_MEDIA_FFPROBE ? [env.AG_MEDIA_FFPROBE] : []),
    sips: resolveExecutable('sips', ['/usr/bin/sips']),
    afconvert: resolveExecutable('afconvert', ['/usr/bin/afconvert']),
  };
}

function parseFrameRate(raw) {
  if (typeof raw !== 'string' || !raw.includes('/')) return null;
  const [num, den] = raw.split('/').map(Number);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0 || num <= 0) return null;
  return Math.round((num / den) * 100) / 100;
}

export function parseFfprobeOutput(jsonText) {
  const parsed = JSON.parse(jsonText);
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const fmt = parsed.format && typeof parsed.format === 'object' ? parsed.format : {};
  const video = streams.find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const audio = streams.find(s => s.codec_type === 'audio');

  const duration = Number(fmt.duration || video?.duration || audio?.duration || 0);
  const bitRate = Number(fmt.bit_rate || 0);
  return {
    formatName: typeof fmt.format_name === 'string' ? fmt.format_name : '',
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    bitRate: Number.isFinite(bitRate) && bitRate > 0 ? bitRate : null,
    hasVideo: Boolean(video),
    hasAudio: Boolean(audio),
    videoCodec: typeof video?.codec_name === 'string' ? video.codec_name.toLowerCase() : '',
    videoTag: typeof video?.codec_tag_string === 'string' ? video.codec_tag_string : '',
    videoProfile: typeof video?.profile === 'string' ? video.profile : '',
    pixFmt: typeof video?.pix_fmt === 'string' ? video.pix_fmt.toLowerCase() : '',
    width: Number.isInteger(video?.width) && video.width > 0 ? video.width : null,
    height: Number.isInteger(video?.height) && video.height > 0 ? video.height : null,
    fps: parseFrameRate(video?.avg_frame_rate) || parseFrameRate(video?.r_frame_rate),
    audioCodec: typeof audio?.codec_name === 'string' ? audio.codec_name.toLowerCase() : '',
    sampleRate: Number(audio?.sample_rate) > 0 ? Number(audio.sample_rate) : null,
    channels: Number.isInteger(audio?.channels) && audio.channels > 0 ? audio.channels : null,
  };
}

export function probeMedia(filePath, tools = detectTools(), timeoutMs = 3500) {
  if (!tools?.ffprobe) return Promise.resolve(null);
  return new Promise(resolve => {
    execFile(
      tools.ffprobe,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: timeoutMs },
      (err, stdout) => {
        if (err || !stdout) return resolve(null);
        try {
          resolve(parseFfprobeOutput(stdout));
        } catch {
          resolve(null);
        }
      },
    );
  });
}

/**
 * Decide whether a video can be streamed directly or needs remux/transcode proxy.
 * Also returns the preferred fallback proxy strategy (`remux` vs `transcode`) in case
 * direct playback encounters a runtime decode/audio failure in Chromium.
 */
export function analyzeVideoCompatibility(ext, meta) {
  const entry = MEDIA_EXT_MAP[ext];
  const containerDirect = Boolean(entry?.direct);

  const vCodec = (meta?.videoCodec || '').toLowerCase();
  const pixFmt = (meta?.pixFmt || '').toLowerCase();
  const aCodec = (meta?.audioCodec || '').toLowerCase();

  const videoCodecCopyable = !vCodec
    ? true
    : (BROWSER_COPYABLE_VIDEO_CODECS.has(vCodec)
      && (!pixFmt || BROWSER_SUPPORTED_PIX_FMTS.has(pixFmt)));

  const videoDefinitelyUnsupported = Boolean(
    (vCodec && UNSUPPORTED_VIDEO_CODECS.has(vCodec))
    || (pixFmt && !BROWSER_SUPPORTED_PIX_FMTS.has(pixFmt) && vCodec !== 'vp9' && vCodec !== 'av1'),
  );

  // Inside MP4 container, only copy video if it is MP4-friendly (h264/hevc/av1).
  const mp4CopyableVideo = Boolean(
    (!vCodec || vCodec === 'h264' || vCodec === 'hevc' || vCodec === 'av1')
    && videoCodecCopyable,
  );
  const fallbackStrategy = mp4CopyableVideo ? 'remux' : 'transcode';
  const audioCopyableInMp4 = Boolean(!aCodec || COPYABLE_AUDIO_IN_MP4.has(aCodec));

  if (!containerDirect) {
    return {
      mode: 'proxy',
      reason: 'container',
      strategy: fallbackStrategy,
      audioCopyableInMp4,
    };
  }
  if (videoDefinitelyUnsupported) {
    return {
      mode: 'proxy',
      reason: 'video-codec',
      strategy: 'transcode',
      audioCopyableInMp4,
    };
  }
  return {
    mode: 'direct',
    reason: 'native',
    strategy: fallbackStrategy,
    audioCopyableInMp4,
  };
}

export function validateLocalMediaFile(rawPath) {
  const fsPath = decodeLocalPath(rawPath);
  if (!fsPath) throw new Error('无效的本机文件路径');
  const classified = classifyMediaPath(fsPath);
  if (!classified) throw new Error('不支持预览此文件类型');

  let stat;
  let realPath;
  try {
    realPath = fs.realpathSync(fsPath);
    stat = fs.statSync(realPath);
  } catch (err) {
    if (err?.code === 'ENOENT') throw new Error('文件不存在或已被移动');
    if (err?.code === 'EACCES') throw new Error('没有权限读取该文件');
    throw new Error('无法读取文件信息');
  }
  if (!stat.isFile()) throw new Error('目标不是普通文件');

  return {
    ...classified,
    realPath,
    size: stat.size,
    mtimeMs: Math.trunc(stat.mtimeMs),
  };
}

function runCommandWithSignal(bin, args, { signal = null, timeoutMs = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    };
    const finish = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const killChild = () => {
      try {
        child.kill('SIGTERM');
        setTimeout(() => {
          try { child.kill('SIGKILL'); } catch {}
        }, 1200).unref?.();
      } catch {}
    };
    const onAbort = () => {
      killChild();
      finish(Object.assign(new Error('预览生成已取消'), { aborted: true }));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        killChild();
        finish(new Error('生成兼容预览超时'));
      }, timeoutMs);
    }

    child.stderr?.on('data', chunk => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });
    child.on('error', err => finish(err));
    child.on('close', code => {
      if (code === 0) finish(null);
      else finish(new Error(stderr.trim().split('\n').slice(-2).join(' ') || `转换进程退出码 ${code}`));
    });
  });
}

export class ProxyCacheManager {
  constructor(cacheDir, options = {}) {
    this.cacheDir = cacheDir;
    this.maxBytes = options.maxBytes ?? DEFAULT_CACHE_MAX_BYTES;
    this.maxAgeMs = options.maxAgeMs ?? DEFAULT_CACHE_MAX_AGE_MS;
    this.tools = options.tools || detectTools();
    this.inFlight = new Map();
    this.pinnedFiles = new Set();
  }

  ensureDir() {
    fs.mkdirSync(this.cacheDir, { recursive: true, mode: 0o700 });
  }

  cacheKey(realPath, size, mtimeMs, profile) {
    return crypto
      .createHash('sha256')
      .update(`${realPath}\0${size}\0${Math.trunc(mtimeMs)}\0${profile}`)
      .digest('hex')
      .slice(0, 24);
  }

  pin(filePath) {
    if (filePath) this.pinnedFiles.add(filePath);
  }

  unpin(filePath) {
    if (filePath) this.pinnedFiles.delete(filePath);
  }

  stats() {
    try {
      if (!fs.existsSync(this.cacheDir)) return { count: 0, bytes: 0 };
      let count = 0;
      let bytes = 0;
      for (const name of fs.readdirSync(this.cacheDir)) {
        if (name.includes('.part.')) continue;
        try {
          const st = fs.statSync(path.join(this.cacheDir, name));
          if (st.isFile()) {
            count += 1;
            bytes += st.size;
          }
        } catch {}
      }
      return { count, bytes };
    } catch {
      return { count: 0, bytes: 0 };
    }
  }

  prune(now = Date.now()) {
    try {
      if (!fs.existsSync(this.cacheDir)) return;
      const entries = [];
      for (const name of fs.readdirSync(this.cacheDir)) {
        const full = path.join(this.cacheDir, name);
        try {
          const st = fs.statSync(full);
          if (!st.isFile()) continue;
          // Sweep abandoned .part files older than 30 minutes.
          if (name.includes('.part.')) {
            if (now - st.mtimeMs > 30 * 60 * 1000) fs.rmSync(full, { force: true });
            continue;
          }
          entries.push({ full, size: st.size, atimeMs: Math.max(st.atimeMs, st.mtimeMs) });
        } catch {}
      }

      // Remove expired entries first.
      let total = 0;
      const kept = [];
      for (const entry of entries) {
        if (!this.pinnedFiles.has(entry.full) && now - entry.atimeMs > this.maxAgeMs) {
          fs.rmSync(entry.full, { force: true });
        } else {
          kept.push(entry);
          total += entry.size;
        }
      }

      if (total <= this.maxBytes) return;
      // Evict least-recently-used unpinned entries until under budget.
      kept.sort((a, b) => a.atimeMs - b.atimeMs);
      for (const entry of kept) {
        if (total <= this.maxBytes) break;
        if (this.pinnedFiles.has(entry.full)) continue;
        try {
          fs.rmSync(entry.full, { force: true });
          total -= entry.size;
        } catch {}
      }
    } catch {}
  }

  clearAll() {
    for (const entry of this.inFlight.values()) {
      entry.controller.abort();
    }
    this.inFlight.clear();
    try {
      if (fs.existsSync(this.cacheDir)) {
        for (const name of fs.readdirSync(this.cacheDir)) {
          fs.rmSync(path.join(this.cacheDir, name), { force: true });
        }
      }
    } catch {}
  }

  cancelBySourcePath(realPath) {
    for (const [key, entry] of this.inFlight) {
      if (entry.realPath === realPath) {
        entry.controller.abort();
        this.inFlight.delete(key);
      }
    }
  }

  async ensureProxy(fileInfo, meta, { strategy = 'auto', forceTranscode = false } = {}) {
    this.ensureDir();
    const tools = this.tools;
    let profile;
    let outExt;
    let outMime;

    if (fileInfo.kind === 'image') {
      profile = 'image-png-v1';
      outExt = '.png';
      outMime = 'image/png';
    } else if (fileInfo.kind === 'audio') {
      profile = 'audio-aac-v1';
      outExt = '.m4a';
      outMime = 'audio/mp4';
    } else if (fileInfo.kind === 'video') {
      const compat = analyzeVideoCompatibility(fileInfo.ext, meta);
      const chosen = forceTranscode
        ? 'transcode'
        : (strategy === 'remux' || strategy === 'transcode' ? strategy : compat.strategy);
      profile = chosen === 'remux' ? 'video-remux-v1' : 'video-h264-v1';
      outExt = '.mp4';
      outMime = 'video/mp4';
    } else {
      throw new Error('该媒体类型无需生成代理缓存');
    }

    const key = this.cacheKey(fileInfo.realPath, fileInfo.size, fileInfo.mtimeMs, profile);
    const outPath = path.join(this.cacheDir, `${key}${outExt}`);

    if (fs.existsSync(outPath)) {
      try {
        const st = fs.statSync(outPath);
        if (st.isFile() && st.size > 0) {
          const nowSec = Date.now() / 1000;
          try { fs.utimesSync(outPath, nowSec, nowSec); } catch {}
          return {
            filePath: outPath,
            mime: outMime,
            size: st.size,
            profile,
            cached: true,
          };
        }
      } catch {}
    }

    const existing = this.inFlight.get(key);
    if (existing) return existing.promise;

    const controller = new AbortController();
    const tmpPath = path.join(this.cacheDir, `${key}.${process.pid}.${Date.now()}.part${outExt}`);

    const promise = (async () => {
      try {
        if (fileInfo.kind === 'image') {
          await this.#convertImage(fileInfo.realPath, tmpPath, tools, controller.signal);
        } else if (fileInfo.kind === 'audio') {
          await this.#convertAudio(fileInfo.realPath, tmpPath, tools, controller.signal);
        } else {
          await this.#convertVideo(fileInfo.realPath, tmpPath, meta, profile, tools, controller.signal);
        }

        const st = fs.statSync(tmpPath);
        if (!st.isFile() || st.size <= 0) throw new Error('生成的预览文件为空');
        fs.renameSync(tmpPath, outPath);
        try { fs.chmodSync(outPath, 0o600); } catch {}
        this.prune();
        return {
          filePath: outPath,
          mime: outMime,
          size: st.size,
          profile,
          cached: false,
        };
      } catch (err) {
        fs.rmSync(tmpPath, { force: true });
        throw err;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, { promise, controller, realPath: fileInfo.realPath });
    return promise;
  }

  async #convertImage(src, dst, tools, signal) {
    if (tools.sips) {
      try {
        await runCommandWithSignal(tools.sips, ['-s', 'format', 'png', src, '--out', dst], { signal, timeoutMs: 45000 });
        if (fs.existsSync(dst) && fs.statSync(dst).size > 0) return;
      } catch (err) {
        if (err?.aborted) throw err;
        fs.rmSync(dst, { force: true });
      }
    }
    if (tools.ffmpeg) {
      await runCommandWithSignal(tools.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-frames:v', '1', dst], { signal, timeoutMs: 45000 });
      return;
    }
    throw new Error('当前环境缺少图片转换工具（sips / ffmpeg），请使用系统默认应用打开');
  }

  async #convertAudio(src, dst, tools, signal) {
    if (tools.afconvert) {
      try {
        await runCommandWithSignal(tools.afconvert, ['-f', 'm4af', '-d', 'aac', '-b', '192000', src, dst], { signal, timeoutMs: 90000 });
        if (fs.existsSync(dst) && fs.statSync(dst).size > 0) return;
      } catch (err) {
        if (err?.aborted) throw err;
        fs.rmSync(dst, { force: true });
      }
    }
    if (tools.ffmpeg) {
      await runCommandWithSignal(
        tools.ffmpeg,
        ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vn', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', dst],
        { signal, timeoutMs: 120000 },
      );
      return;
    }
    throw new Error('当前环境缺少音频转换工具（afconvert / ffmpeg），请使用系统默认应用打开');
  }

  async #convertVideo(src, dst, meta, profile, tools, signal) {
    if (!tools.ffmpeg) {
      throw new Error('该视频格式需要本机安装 ffmpeg 才能生成兼容预览（可点击右侧「默认应用打开」）');
    }

    if (profile === 'video-remux-v1') {
      const args = [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', src,
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-c:v', 'copy',
      ];
      if ((meta?.videoCodec || '').toLowerCase() === 'hevc') {
        args.push('-tag:v', 'hvc1');
      }
      const audioCopy = meta?.audioCodec && COPYABLE_AUDIO_IN_MP4.has(meta.audioCodec.toLowerCase());
      if (audioCopy) {
        args.push('-c:a', 'copy');
      } else {
        args.push('-c:a', 'aac', '-b:a', '192k');
      }
      args.push('-movflags', '+faststart', dst);

      try {
        await runCommandWithSignal(tools.ffmpeg, args, { signal, timeoutMs: 120000 });
        if (fs.existsSync(dst) && fs.statSync(dst).size > 0) return;
      } catch (err) {
        if (err?.aborted) throw err;
        fs.rmSync(dst, { force: true });
        // Fall through to full H.264 transcode if remux fails for exotic container flags.
      }
    }

    // Prefer macOS hardware acceleration (VideoToolbox) first for fast proxy creation.
    if (process.platform === 'darwin') {
      try {
        await runCommandWithSignal(
          tools.ffmpeg,
          [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-i', src,
            '-map', '0:v:0',
            '-map', '0:a:0?',
            '-c:v', 'h264_videotoolbox',
            '-q:v', '62',
            '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '192k',
            '-movflags', '+faststart',
            dst,
          ],
          { signal, timeoutMs: 240000 },
        );
        if (fs.existsSync(dst) && fs.statSync(dst).size > 0) return;
      } catch (err) {
        if (err?.aborted) throw err;
        fs.rmSync(dst, { force: true });
      }
    }

    // Software fallback: universal H.264 yuv420p + AAC + faststart.
    await runCommandWithSignal(
      tools.ffmpeg,
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', src,
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '22',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k',
        '-movflags', '+faststart',
        dst,
      ],
      { signal, timeoutMs: 300000 },
    );
  }
}

export class MediaStreamServer {
  constructor(options = {}) {
    this.tokenTtlMs = options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS;
    this.onPinChange = options.onPinChange || null;
    this.tokens = new Map();
    this.server = null;
    this.port = 0;
    this.sweepTimer = null;
  }

  async start() {
    if (this.server) return this.port;
    this.server = http.createServer((req, res) => this.#handleHttp(req, res));
    this.server.keepAliveTimeout = 15000;
    this.server.headersTimeout = 20000;
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.server.removeListener('error', reject);
        resolve();
      });
    });
    const addr = this.server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : 0;
    this.sweepTimer = setInterval(() => this.sweepExpired(), 60000);
    this.sweepTimer.unref?.();
    return this.port;
  }

  async stop() {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const token of [...this.tokens.keys()]) {
      this.revoke(token);
    }
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    this.port = 0;
    await new Promise(resolve => {
      try {
        srv.close(() => resolve());
        srv.closeAllConnections?.();
      } catch {
        resolve();
      }
    });
  }

  register({ filePath, mime, kind, displayName, isProxy = false }) {
    if (!this.port) throw new Error('流媒体服务尚未启动');
    const token = crypto.randomBytes(24).toString('base64url');
    const safeName = encodeURIComponent(path.basename(displayName || filePath || 'media'));
    const entry = {
      token,
      filePath,
      mime,
      kind,
      displayName: path.basename(displayName || filePath || 'media'),
      isProxy,
      lastAccessAt: Date.now(),
    };
    this.tokens.set(token, entry);
    if (isProxy && this.onPinChange) this.onPinChange(filePath, true);
    return {
      token,
      url: `http://127.0.0.1:${this.port}/media/${token}/${safeName}`,
    };
  }

  revoke(token) {
    if (!token || typeof token !== 'string') return false;
    const entry = this.tokens.get(token);
    if (!entry) return false;
    this.tokens.delete(token);
    if (entry.isProxy && this.onPinChange) {
      const stillReferenced = [...this.tokens.values()].some(e => e.filePath === entry.filePath);
      if (!stillReferenced) this.onPinChange(entry.filePath, false);
    }
    return true;
  }

  sweepExpired(now = Date.now()) {
    for (const [token, entry] of this.tokens) {
      if (now - entry.lastAccessAt > this.tokenTtlMs) {
        this.revoke(token);
      }
    }
  }

  #handleHttp(req, res) {
    const origin = req.headers.origin;
    if (origin && !isAllowedLoopbackOrigin(origin)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden origin');
      return;
    }

    const corsHeaders = {
      ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    };

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...corsHeaders,
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range',
      });
      res.end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...corsHeaders, Allow: 'GET, HEAD, OPTIONS' });
      res.end();
      return;
    }

    let pathname = '';
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      res.writeHead(400, corsHeaders);
      res.end('Bad Request');
      return;
    }

    const match = /^\/media\/([A-Za-z0-9_-]{16,64})(?:\/[^/]+)?$/.exec(pathname);
    if (!match) {
      res.writeHead(404, corsHeaders);
      res.end('Not Found');
      return;
    }

    const entry = this.tokens.get(match[1]);
    if (!entry) {
      res.writeHead(404, corsHeaders);
      res.end('Expired or unknown token');
      return;
    }
    entry.lastAccessAt = Date.now();

    let stat;
    try {
      stat = fs.statSync(entry.filePath);
      if (!stat.isFile()) throw new Error('Not a file');
    } catch {
      res.writeHead(404, corsHeaders);
      res.end('File unavailable');
      return;
    }

    const fileSize = stat.size;
    const baseHeaders = {
      ...corsHeaders,
      'Accept-Ranges': 'bytes',
      'Content-Type': entry.mime,
      ...(entry.kind === 'pdf' ? { 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(entry.displayName)}` } : {}),
    };

    const rangeHeader = req.headers.range;
    const parsedRange = parseByteRange(rangeHeader, fileSize);
    if (parsedRange?.unsatisfiable) {
      res.writeHead(416, {
        ...baseHeaders,
        'Content-Range': `bytes */${fileSize}`,
      });
      res.end();
      return;
    }

    if (parsedRange) {
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${parsedRange.start}-${parsedRange.end}/${fileSize}`,
        'Content-Length': parsedRange.length,
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(entry.filePath, {
        start: parsedRange.start,
        end: parsedRange.end,
        highWaterMark: 256 * 1024,
      });
      const abortStream = () => {
        if (!stream.destroyed) stream.destroy();
      };
      res.once('close', abortStream);
      stream.once('error', () => {
        if (!res.headersSent) res.writeHead(500, corsHeaders);
        res.destroy();
      });
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': fileSize,
    });
    if (req.method === 'HEAD' || fileSize === 0) {
      res.end();
      return;
    }
    const stream = fs.createReadStream(entry.filePath, { highWaterMark: 256 * 1024 });
    const abortStream = () => {
      if (!stream.destroyed) stream.destroy();
    };
    res.once('close', abortStream);
    stream.once('error', () => {
      if (!res.headersSent) res.writeHead(500, corsHeaders);
      res.destroy();
    });
    stream.pipe(res);
  }
}

export function openLocalPath(rawPath, action = 'open') {
  const fsPath = decodeLocalPath(rawPath);
  if (!fsPath) return Promise.resolve({ ok: false, error: '无效的本机文件路径' });
  let realPath;
  try {
    realPath = fs.realpathSync(fsPath);
  } catch {
    return Promise.resolve({ ok: false, error: '文件不存在或已被移动' });
  }
  const args = action === 'reveal' ? ['-R', realPath] : [realPath];
  return new Promise(resolve => {
    execFile('/usr/bin/open', args, { timeout: 6000 }, err => {
      if (err) resolve({ ok: false, error: action === 'reveal' ? '无法在访达中显示' : '无法使用默认应用打开' });
      else resolve({ ok: true, path: realPath });
    });
  });
}
