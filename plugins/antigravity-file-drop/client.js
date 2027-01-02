(() => {
  const KEY = '__antigravityFileDropV1';
  const BINDING = '__antigravityFileDropRequestV1';
  const VERSION = '1.3.0';
  const STYLE_ATTR = 'data-ag-file-drop-style';
  const SUPPRESS_MODAL_ATTR = 'data-ag-file-drop-suppress-limit-modal';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.remove();

  const MIME_CIDER = 'application/context-scope-item-cider';
  const SIZE_LIMITS = {
    PDF_BYTES: 10 * 1024 * 1024,
    DOCUMENT_BYTES: 10 * 1024 * 1024,
    TEXT_BYTES: 1 * 1024 * 1024,
    AUDIO_BYTES: 20 * 1024 * 1024,
    ZIP_BYTES: 20 * 1024 * 1024,
    GENERAL_BYTES: 20 * 1024 * 1024,
  };

  const PASTE_SUPPLEMENT_LIMITS = {
    MAX_ATTACHMENTS: 5,
    TOTAL_MEDIA_BUDGET_BYTES: Math.floor(19.5 * 1024 * 1024),
    MAX_SINGLE_READ_BYTES: 20 * 1024 * 1024,
    MAX_BATCH_RAW_BYTES: 36 * 1024 * 1024,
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
    'audio/wav', 'audio/wave', 'audio/x-wav', 'audio/vnd.wave',
    'audio/mp3', 'audio/mpeg', 'audio/m4a', 'audio/mp4',
    'audio/aac', 'audio/ogg', 'audio/flac', 'audio/opus',
    'audio/l16', 'audio/webm',
  ]);
  const AUDIO_EXTS = new Set(['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'opus', 'weba']);

  const TEXT_MIMES = new Set([
    'text/plain', 'text/csv', 'text/markdown', 'text/html', 'text/css',
    'text/javascript', 'text/x-typescript', 'text/x-python', 'text/xml',
    'application/xml', 'application/json',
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

  const CHECK_POINTS_MS = [140, 320, 650, 1100, 1800];
  const FAST_REJECT_MIN_MS = 120;
  const NON_ASYNC_SETTLE_MS = 450;
  const ASYNC_SETTLE_MS = 1800;
  const ASYNC_PROGRESS_GRACE_MS = 1200;
  const ASYNC_MAX_WAIT_MS = 6500;
  const ZIP_AFTER_END_MS = 450;
  const ZIP_MAX_WAIT_MS = 15000;
  const CLIPBOARD_REQUEST_TIMEOUT_MS = 1200;
  const CLIPBOARD_FILE_DATA_TIMEOUT_MS = 6000;
  const NOTICE_DURATION_MS = 3200;
  const NOTICE_FADE_MS = 180;
  const POST_INSERT_ALERT_TAIL_MS = 450;

  let state = { supported: true, message: '' };
  let removed = false;
  let totalDropsObserved = 0;
  let totalPastesObserved = 0;
  let totalInserted = 0;
  let totalSupplemented = 0;
  let totalDismissedAlerts = 0;
  let totalDismissedModals = 0;
  let lastInsertedPaths = [];
  let lastSupplementedPaths = [];
  let lastNotice = null;
  let lastShiftPasteAt = 0;
  const activeTransactions = new Set();
  const focusTimers = new Set();
  const pendingRequests = new Map();
  const requestResolvers = new Map();
  const syntheticDropEvents = new WeakSet();
  let requestCounter = 0;

  // ---- Zero-flash suppression style for non-blocking Upload Limit modals ----

  function createLimitModalSuppressionStyle() {
    if (typeof document?.createElement !== 'function') return null;
    const host = document.head || document.documentElement;
    if (!host || typeof host.append !== 'function') return null;
    try {
      const existing = document.querySelector?.(`style[${STYLE_ATTR}="true"]`);
      existing?.remove?.();
      const styleEl = document.createElement('style');
      styleEl.setAttribute(STYLE_ATTR, 'true');
      styleEl.textContent = `
        html[${SUPPRESS_MODAL_ATTR}="1"] [data-testid="upload-limit-modal"],
        html[${SUPPRESS_MODAL_ATTR}="1"] :has(> [data-testid="upload-limit-modal"]),
        html[${SUPPRESS_MODAL_ATTR}="1"] [data-testid="modal-backdrop"]:has(~ * [data-testid="upload-limit-modal"]),
        html[${SUPPRESS_MODAL_ATTR}="1"] [data-testid="modal-backdrop"]:has(+ * [data-testid="upload-limit-modal"]),
        body[${SUPPRESS_MODAL_ATTR}="1"] [data-testid="upload-limit-modal"],
        body[${SUPPRESS_MODAL_ATTR}="1"] :has(> [data-testid="upload-limit-modal"]),
        body[${SUPPRESS_MODAL_ATTR}="1"] [data-testid="modal-backdrop"]:has(~ * [data-testid="upload-limit-modal"]),
        body[${SUPPRESS_MODAL_ATTR}="1"] [data-testid="modal-backdrop"]:has(+ * [data-testid="upload-limit-modal"]) {
          opacity: 0 !important;
          visibility: hidden !important;
          pointer-events: none !important;
          animation: none !important;
          transition: none !important;
        }
      `;
      host.append(styleEl);
      return styleEl;
    } catch {
      return null;
    }
  }

  const limitModalStyleEl = createLimitModalSuppressionStyle();

  function getSuppressAttrTarget() {
    return document.documentElement || document.body || null;
  }

  function syncLimitModalSuppression() {
    const target = getSuppressAttrTarget();
    if (!target) return;
    const shouldSuppress = !removed && Array.from(activeTransactions).some(t => !t.finished && t.suppressLimitModal);
    try {
      if (shouldSuppress) {
        target.setAttribute(SUPPRESS_MODAL_ATTR, '1');
      } else {
        target.removeAttribute(SUPPRESS_MODAL_ATTR);
      }
    } catch {}
  }

  // ---- Floating corner toast (Shadow DOM isolated) ----

  function createNoticeController() {
    if (typeof document?.createElement !== 'function') {
      return {
        show(title, detail) {
          lastNotice = { title, detail, visible: true };
        },
        hide() {
          if (lastNotice) lastNotice.visible = false;
        },
        isVisible: () => Boolean(lastNotice?.visible),
        remove() {},
      };
    }

    const host = document.createElement('ag-file-drop-notice');
    host.setAttribute('data-ag-file-drop-notice', 'true');
    if (host.style) {
      host.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(420px,calc(100vw - 40px));display:none;pointer-events:auto';
    }

    const useShadow = typeof host.attachShadow === 'function';
    const root = useShadow ? host.attachShadow({ mode: 'open' }) : host;

    if (useShadow) {
      const style = document.createElement('style');
      style.textContent = `
        :host {
          font: 13px/1.45 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
          color: var(--foreground, #222);
        }
        .box {
          background: var(--background, #fff);
          border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
          border-radius: 12px;
          box-shadow: 0 7px 28px rgba(0, 0, 0, 0.14);
          padding: 10px 14px;
          display: flex;
          gap: 10px;
          align-items: flex-start;
          opacity: 0;
          transform: translateY(6px);
          transition: opacity ${NOTICE_FADE_MS}ms ease, transform ${NOTICE_FADE_MS}ms ease;
        }
        .box.visible {
          opacity: 1;
          transform: translateY(0);
        }
        .icon {
          width: 16px;
          height: 16px;
          margin-top: 2px;
          flex: 0 0 auto;
          color: var(--primary, #2563eb);
          opacity: 0.9;
        }
        .icon svg {
          width: 16px;
          height: 16px;
          display: block;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.8;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        .body {
          min-width: 0;
          flex: 1 1 auto;
        }
        .title {
          margin: 0 0 2px;
          font-weight: 550;
          font-size: 12.5px;
        }
        .detail {
          margin: 0;
          font-size: 12px;
          line-height: 1.4;
          opacity: 0.76;
          white-space: pre-wrap;
          overflow-wrap: anywhere;
        }
        .detail[hidden] {
          display: none;
        }
        button {
          font: inherit;
          color: inherit;
          background: none;
          border: 0;
          cursor: pointer;
          opacity: 0.55;
          font-size: 17px;
          padding: 0;
          line-height: 1;
          flex: 0 0 auto;
        }
        button:hover {
          opacity: 1;
        }
        @media (prefers-reduced-motion: reduce) {
          .box {
            transition: none;
            transform: none;
          }
        }
      `;
      root.append(style);
    }

    const box = document.createElement('div');
    if (box.classList?.add) box.classList.add('box');
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');

    const iconWrap = document.createElement('span');
    if (iconWrap.classList?.add) iconWrap.classList.add('icon');
    iconWrap.setAttribute('aria-hidden', 'true');
    if ('innerHTML' in iconWrap) {
      iconWrap.innerHTML = '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="M9 14l2 2 4-4"/></svg>';
    }

    const body = document.createElement('div');
    if (body.classList?.add) body.classList.add('body');
    const titleEl = document.createElement('p');
    if (titleEl.classList?.add) titleEl.classList.add('title');
    const detailEl = document.createElement('p');
    if (detailEl.classList?.add) detailEl.classList.add('detail');
    body.append(titleEl, detailEl);

    const closeBtn = document.createElement('button');
    closeBtn.setAttribute('type', 'button');
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '关闭路径插入提示');

    box.append(iconWrap, body, closeBtn);
    root.append(box);

    let hideTimer = 0;
    let fadeTimer = 0;
    let hovered = false;
    let visible = false;
    let currentDuration = NOTICE_DURATION_MS;

    const clearTimers = () => {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
      if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = 0; }
    };

    const hideNow = () => {
      clearTimers();
      visible = false;
      box.classList?.remove?.('visible');
      if (host.style) host.style.display = 'none';
      if (lastNotice) lastNotice = { ...lastNotice, visible: false };
    };

    const startHideCountdown = (ms) => {
      clearTimers();
      hideTimer = setTimeout(() => {
        hideTimer = 0;
        if (hovered || removed) return;
        box.classList?.remove?.('visible');
        fadeTimer = setTimeout(() => {
          fadeTimer = 0;
          if (hovered || removed) return;
          visible = false;
          if (host.style) host.style.display = 'none';
          if (lastNotice) lastNotice = { ...lastNotice, visible: false };
        }, NOTICE_FADE_MS);
      }, ms);
    };

    closeBtn.addEventListener?.('click', hideNow);
    box.addEventListener?.('mouseenter', () => {
      hovered = true;
      clearTimers();
      if (visible) box.classList?.add?.('visible');
    });
    box.addEventListener?.('mouseleave', () => {
      hovered = false;
      if (visible && !removed) startHideCountdown(Math.min(currentDuration, 1800));
    });

    return {
      show(title, detail = '', duration = NOTICE_DURATION_MS) {
        if (removed || !title) return;
        if (!host.isConnected && document.body) document.body.append(host);
        titleEl.textContent = title;
        if (detail) {
          detailEl.textContent = detail;
          detailEl.hidden = false;
          detailEl.removeAttribute?.('hidden');
        } else {
          detailEl.textContent = '';
          detailEl.hidden = true;
          detailEl.setAttribute?.('hidden', '');
        }
        visible = true;
        currentDuration = duration;
        lastNotice = { title, detail, visible: true };
        if (host.style) host.style.display = 'block';
        box.classList?.add?.('visible');
        if (!hovered) startHideCountdown(duration);
      },
      hide: hideNow,
      isVisible: () => visible,
      remove() {
        clearTimers();
        visible = false;
        host.remove?.();
      },
    };
  }

  const notice = createNoticeController();

  // ---- Pure helpers (mirrored with file-drop.mjs) ----

  function normalizeAbsolutePath(rawPath) {
    if (typeof rawPath !== 'string') return '';
    const cleaned = rawPath.replace(/[\r\n\0]+/g, '');
    if (!cleaned) return '';
    if (cleaned === '/') return '/';
    return cleaned.replace(/\/+$/, '');
  }

  function isAbsoluteLocalPath(value) {
    return typeof value === 'string' && (/^\//.test(value) || /^[a-zA-Z]:[\\/]/.test(value));
  }

  function formatQuotedPath(absPath) {
    const cleaned = typeof absPath === 'string' ? absPath.replace(/[\r\n\0]+/g, '') : '';
    if (!cleaned) return '';
    if (cleaned.includes('"') && !cleaned.includes("'")) return `'${cleaned}'`;
    return `"${cleaned}"`;
  }

  function fileUriToPath(uri) {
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

  function sanitizeDisplayName(name = '') {
    const base = String(name).replaceAll('\\', '/').split('/').pop() ?? '';
    return Array.from(base.trim(), ch => (/\p{Cc}/u.test(ch) ? '' : /[\s%]/u.test(ch) ? '_' : ch)).join('');
  }

  function getExtension(name = '') {
    const idx = String(name).lastIndexOf('.');
    return idx > 0 ? String(name).slice(idx + 1).toLowerCase() : '';
  }

  function getBaseMime(type = '') {
    return String(type).split(';')[0].trim().toLowerCase();
  }

  function guessMimeFromExtension(name = '') {
    return EXT_TO_MIME.get(getExtension(name)) || '';
  }

  function computeAsyncSettleTimeoutMs(asyncCount = 1) {
    const count = Math.max(1, Number(asyncCount) || 1);
    return Math.min(5000, ASYNC_SETTLE_MS + (count - 1) * 700);
  }

  function isNativePasteSupplementCandidate(item) {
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

  function estimateNativeAttachmentBytes(item) {
    if (!item || item.isDirectory) return 0;
    const size = Math.max(0, Number(item.size) || 0);
    const mime = getBaseMime(item.type) || guessMimeFromExtension(item.name);
    if (INLINE_IMAGE_MIMES.has(mime) && mime !== 'image/svg+xml') {
      return Math.min(size, 1024 * 1024) + 10 * 1024;
    }
    return size;
  }

  function matchNativePastedItem(allItems = [], nativeHint = null) {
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

  function selectPasteSupplementItems(allItems = [], {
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

  function isAsyncMediaCandidate(item) {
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

  function isBlockingAttachmentErrorMessage(msg = '') {
    return /total media size exceeds|videos must be at least 1 second long|combined attachments can't exceed/i.test(String(msg));
  }

  function hasBlockingAttachmentError(errors = []) {
    return errors.some(msg => isBlockingAttachmentErrorMessage(msg));
  }

  function parseInvalidMediaCardText(input) {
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
    if (/^Invalid Media(?=[A-Z0-9"'\u4e00-\u9fff])/i.test(normalized)) {
      const body = normalized.slice('Invalid Media'.length).trim();
      return { isInvalidMedia: true, message: body || 'Invalid Media' };
    }
    return { isInvalidMedia: false, message: '' };
  }

  function isKnownUploadLimitModalText(text = '') {
    const normalized = String(text || '').replace(/\s+/g, ' ').trim();
    if (!normalized) return false;
    return /upload exceeds size limit|too many files to upload|folder is nested too deeply|direct upload limits:|use google drive for large uploads|this file exceeds the \d+(?:\.\d+)?\s*mb upload limit|combined attachments can't exceed/i.test(normalized);
  }

  function isBlockingUploadLimitViolation(violationKind = '', modalText = '') {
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

  function extractUploadLimitModalReason(violationKind = '', modalText = '', maxBytes = 0) {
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

  function predictLikelyRejected(item, { beforeMediaCount = 0, maxAttachments = 5, afterErrors = [], source = 'drop' } = {}) {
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

    return size > SIZE_LIMITS.GENERAL_BYTES;
  }

  function matchesExpectedRejectionError(item, errorMsg = '') {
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

  function translateInvalidMediaReason(rawMessage = '') {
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

  function buildFallbackNoticeSummary(items = [], errors = [], source = 'drop') {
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

  function isPotentialFinderFilenamePaste(plainText = '', htmlText = '') {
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

  function doesPlainTextMatchFilenames(plainText = '', items = []) {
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
      if (!isDirectory && line === stripExt(expected)) return true;
      return false;
    };

    if (lines.every((line, i) => lineMatchesItem(line, expectedNames[i], Boolean(items[i]?.isDirectory)))) {
      return true;
    }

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

  function mergeLocalItems(primaryItems = [], secondaryItems = []) {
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

  function diffAcceptedItems(droppedItems = [], beforeSnap = {}, afterSnap = {}, { source = 'drop' } = {}) {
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

  // ---- Local path & daemon clipboard bridge ----

  function hasLocalPathApi() {
    return typeof window.electronNative?.getPathForFile === 'function';
  }

  function hasClipboardBinding() {
    return typeof window[BINDING] === 'function';
  }

  function createRequestId() {
    try {
      if (typeof window.crypto?.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
    } catch {}
    const hex = (n, len) => Math.floor(n).toString(16).padStart(len, '0').slice(-len);
    const seed = (Date.now() ^ (++requestCounter * 2654435761)) >>> 0;
    const rand = () => Math.floor(Math.random() * 0xffffffff);
    return [
      hex(seed, 8),
      hex(rand(), 4),
      `4${hex(rand(), 3)}`,
      `${(8 + (rand() & 3)).toString(16)}${hex(rand(), 3)}`,
      `${hex(rand(), 8)}${hex(rand(), 4)}`,
    ].join('-');
  }

  function requestClipboardFilesFromDaemon() {
    if (removed || !hasClipboardBinding()) return Promise.resolve([]);
    const requestId = createRequestId();
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve([]);
      }, CLIPBOARD_REQUEST_TIMEOUT_MS);

      pendingRequests.set(requestId, { requestId, action: 'readClipboardFiles' });
      requestResolvers.set(requestId, (result) => {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        const items = Array.isArray(result?.items) ? result.items : [];
        resolve(items);
      });

      try {
        window[BINDING](requestId);
      } catch {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve([]);
      }
    });
  }

  function requestClipboardFileDataFromDaemon(absPath) {
    if (removed || !hasClipboardBinding() || typeof absPath !== 'string' || !absPath) {
      return Promise.resolve(null);
    }
    const requestId = createRequestId();
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve(null);
      }, CLIPBOARD_FILE_DATA_TIMEOUT_MS);

      pendingRequests.set(requestId, { requestId, action: 'readClipboardFileData', path: absPath });
      requestResolvers.set(requestId, (result) => {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve(result?.ok && result.file ? result.file : null);
      });

      try {
        window[BINDING](requestId);
      } catch {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve(null);
      }
    });
  }

  function decodeBase64ToBytes(base64) {
    if (typeof base64 !== 'string' || !base64) return null;
    try {
      if (typeof atob === 'function') {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
      }
      if (typeof Buffer === 'function') {
        return new Uint8Array(Buffer.from(base64, 'base64'));
      }
    } catch {}
    return null;
  }

  function buildNativeFileFromDaemonPayload(payload) {
    if (!payload || typeof payload.base64 !== 'string' || !payload.name) return null;
    const bytes = decodeBase64ToBytes(payload.base64);
    if (!bytes || bytes.length === 0) return null;
    const mime = payload.type || guessMimeFromExtension(payload.name) || 'application/octet-stream';
    if (typeof File === 'function') {
      try {
        return new File([bytes], payload.name, { type: mime });
      } catch {}
    }
    return {
      name: payload.name,
      size: bytes.length,
      type: mime,
      _bytes: bytes,
      async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    };
  }

  function extractPrimaryNativePasteFileHint(dt) {
    if (!dt) return null;
    const items = Array.from(dt.items || []);
    for (const item of items) {
      if (item.kind !== 'file') continue;
      let isDirectory = false;
      try { isDirectory = Boolean(item.webkitGetAsEntry?.()?.isDirectory); } catch {}
      if (isDirectory) continue;
      let file = null;
      try { file = item.getAsFile?.() || null; } catch {}
      if (file) {
        return {
          absPath: resolveLocalPath(file),
          name: String(file.name || ''),
          size: Number(file.size) || 0,
          type: String(file.type || ''),
        };
      }
    }
    const files = Array.from(dt.files || []);
    for (const file of files) {
      if (!file) continue;
      return {
        absPath: resolveLocalPath(file),
        name: String(file.name || ''),
        size: Number(file.size) || 0,
        type: String(file.type || ''),
      };
    }
    return null;
  }

  function findComposerFileInput(ctx) {
    const roots = [ctx?.card, ctx?.inputBox].filter(r => r && r.isConnected);
    const candidates = [];
    const seen = new Set();
    const pushMatches = (root) => {
      if (!root || !root.isConnected) return;
      for (const el of (root.querySelectorAll?.('input[type="file"]') || [])) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (el.disabled) continue;
        if (el.hasAttribute?.('webkitdirectory') || el.webkitdirectory) continue;
        if (el.getAttribute?.('data-testid') === 'upload-project-files-input') continue;
        candidates.push(el);
      }
    };
    for (const root of roots) {
      pushMatches(root.querySelector?.('.agy-composer-footer'));
    }
    for (const root of roots) {
      pushMatches(root);
    }
    return candidates.find(el => Boolean(el.multiple) || el.hasAttribute?.('multiple')) || candidates[0] || null;
  }

  function feedFilesToNativeComposer(ctx, files) {
    if (!ctx?.card?.isConnected || !Array.isArray(files) || files.length === 0) return false;
    if (typeof DataTransfer !== 'function') return false;
    const dt = new DataTransfer();
    for (const file of files) {
      if (file) dt.items.add(file);
    }
    if (!dt.files || dt.files.length === 0) return false;

    const input = findComposerFileInput(ctx);
    if (input && input.isConnected) {
      try {
        const beforeMediaCount = readMediaSnapshot(ctx).mediaCount;
        const proto = typeof HTMLInputElement === 'function' ? HTMLInputElement.prototype : null;
        const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'files') : null;
        if (desc && typeof desc.set === 'function') {
          desc.set.call(input, dt.files);
        } else {
          input.files = dt.files;
        }
        const beforeValue = typeof input.value === 'string' ? input.value : '';
        const changeEv = typeof Event === 'function'
          ? new Event('change', { bubbles: true })
          : { type: 'change', target: input, currentTarget: input };
        input.dispatchEvent?.(changeEv);

        const clearedFiles = !input.files || input.files.length === 0;
        const clearedValue = Boolean(beforeValue) && input.value === '';
        const mediaGrew = readMediaSnapshot(ctx).mediaCount > beforeMediaCount;
        if (clearedFiles || clearedValue || mediaGrew) {
          return true;
        }

        const propsKey = Object.keys(input).find(k => k.startsWith('__reactProps$'));
        const reactOnChange = propsKey && input[propsKey]?.onChange;
        if (typeof reactOnChange === 'function') {
          reactOnChange({ target: input, currentTarget: input });
          const afterClear = !input.files || input.files.length === 0;
          const afterValueClear = Boolean(beforeValue) && input.value === '';
          const afterMediaGrew = readMediaSnapshot(ctx).mediaCount > beforeMediaCount;
          if (afterClear || afterValueClear || afterMediaGrew) {
            return true;
          }
        }
      } catch {}
    }

    try {
      const target = ctx.editable?.isConnected ? ctx.editable : ctx.card;
      let dropEv = null;
      if (typeof DragEvent === 'function') {
        dropEv = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
      } else if (typeof Event === 'function') {
        dropEv = new Event('drop', { bubbles: true, cancelable: true });
        try { Object.defineProperty(dropEv, 'dataTransfer', { value: dt }); } catch { dropEv.dataTransfer = dt; }
      } else {
        dropEv = { type: 'drop', target, dataTransfer: dt, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      }
      if (dropEv) {
        syntheticDropEvents.add(dropEv);
        target.dispatchEvent?.(dropEv);
        return true;
      }
    } catch {}

    return false;
  }

  function resolveLocalPath(file) {
    if (!file) return '';
    let resolved = '';
    try {
      if (typeof window.electronNative?.getPathForFile === 'function') {
        resolved = window.electronNative.getPathForFile(file) || '';
      }
    } catch {}
    if (!resolved && typeof file.path === 'string') {
      resolved = file.path;
    }
    const clean = typeof resolved === 'string' ? resolved.replace(/[\r\n\0]+/g, '') : '';
    return isAbsoluteLocalPath(clean) ? clean : '';
  }

  function hasDataTransferType(dt, typeName) {
    if (!dt?.types) return false;
    const target = typeName.toLowerCase();
    return Array.from(dt.types).some(t => String(t).toLowerCase() === target);
  }

  function safeGetData(dt, typeName) {
    if (!dt || typeof dt.getData !== 'function') return '';
    try {
      return String(dt.getData(typeName) || '');
    } catch {
      return '';
    }
  }

  function extractLocalItemsFromDataTransfer(dt) {
    if (!dt) return [];
    if (hasDataTransferType(dt, MIME_CIDER)) return [];

    const byNormPath = new Map();
    const register = (file, isDirectory = false) => {
      if (!file) return;
      const absPath = resolveLocalPath(file);
      if (!absPath) return;
      const norm = normalizeAbsolutePath(absPath);
      if (!norm) return;
      const existing = byNormPath.get(norm);
      if (existing) {
        if (isDirectory) existing.isDirectory = true;
        return;
      }
      const fallbackName = norm === '/' ? '/' : norm.slice(norm.lastIndexOf('/') + 1);
      byNormPath.set(norm, {
        absPath,
        name: file.name || fallbackName,
        size: Number(file.size) || 0,
        type: String(file.type || ''),
        isDirectory: Boolean(isDirectory),
      });
    };

    const items = Array.from(dt.items || []);
    for (const item of items) {
      if (item.kind !== 'file') continue;
      let isDirectory = false;
      try {
        isDirectory = Boolean(item.webkitGetAsEntry?.()?.isDirectory);
      } catch {}
      let file = null;
      try {
        file = item.getAsFile?.() || null;
      } catch {}
      if (file) register(file, isDirectory);
    }

    const files = Array.from(dt.files || []);
    for (const file of files) {
      register(file, false);
    }

    return Array.from(byNormPath.values());
  }

  // ---- Composer discovery & snapshot reading ----

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isPointInsideRect(x, y, rect) {
    return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function isSuppressedUploadLimitDialog(dialog) {
    if (!dialog) return false;
    const isLimitModal = dialog.getAttribute?.('data-testid') === 'upload-limit-modal'
      || Boolean(dialog.querySelector?.('[data-testid="upload-limit-modal"]'));
    if (!isLimitModal) return false;
    const target = getSuppressAttrTarget();
    return target?.getAttribute?.(SUPPRESS_MODAL_ATTR) === '1'
      || dialog.style?.display === 'none'
      || dialog.hasAttribute?.('data-closed');
  }

  function isCardCoveredByDialog(card, x, y) {
    const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
    for (const dialog of dialogs) {
      if (dialog.contains(card)) continue;
      if (isSuppressedUploadLimitDialog(dialog)) continue;
      if (!isElementVisible(dialog)) continue;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        if (isPointInsideRect(x, y, dialog.getBoundingClientRect())) return true;
      } else {
        return true;
      }
    }
    return false;
  }

  function currentFiber(element) {
    if (!element) return null;
    const key = Object.keys(element).find(k => k.startsWith('__reactFiber$'));
    let fiber = key && element[key];
    if (!fiber) return null;
    let root = fiber;
    for (let i = 0; root.return && i < 600; i++) root = root.return;
    if (root.stateNode?.current && root.stateNode.current !== root && fiber.alternate) fiber = fiber.alternate;
    return fiber;
  }

  function findComposerImperative(card) {
    let fiber = currentFiber(card);
    for (let i = 0; fiber && i < 24; i++, fiber = fiber.return) {
      const refVal = fiber.ref?.current;
      if (refVal && typeof refVal === 'object' && typeof refVal.getMediaAttachments === 'function') {
        return refVal;
      }
      const altVal = fiber.alternate?.ref?.current;
      if (altVal && typeof altVal === 'object' && typeof altVal.getMediaAttachments === 'function') {
        return altVal;
      }
    }
    return null;
  }

  function getVisibleComposerCards() {
    const cards = [];
    for (const card of document.querySelectorAll('.surface-composer-card')) {
      if (!isElementVisible(card)) continue;
      const editable = card.querySelector('[contenteditable="true"]');
      if (!editable || !editable.isConnected) continue;
      const editor = editable.__lexicalEditor || null;
      if (editor && typeof editor.isEditable === 'function' && !editor.isEditable()) continue;
      cards.push({ card, editable, editor });
    }
    return cards;
  }

  function buildComposerContext(entry) {
    const imperative = findComposerImperative(entry.card);
    const editor = entry.editor || imperative?.lexicalRef?.current || entry.editable.__lexicalEditor || null;
    const inputBox = entry.card.closest('[data-testid="agent-input-box"]')
      || imperative?.floatingContentRef?.current?.parentElement
      || entry.card.parentElement;
    return {
      card: entry.card,
      editable: entry.editable,
      editor,
      imperative,
      inputBox,
    };
  }

  function findTargetComposer(event, { requireInsideCard = false } = {}) {
    const targetEl = event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null;

    const cards = getVisibleComposerCards();
    if (!cards.length) return null;

    const directCard = targetEl?.closest?.('.surface-composer-card') || null;
    if (directCard) {
      const found = cards.find(c => c.card === directCard);
      return found ? buildComposerContext(found) : null;
    }

    if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      const coordMatches = cards.filter(c =>
        isPointInsideRect(event.clientX, event.clientY, c.card.getBoundingClientRect())
        && !isCardCoveredByDialog(c.card, event.clientX, event.clientY));
      if (coordMatches.length > 0) {
        coordMatches.sort((a, b) => {
          const ra = a.card.getBoundingClientRect();
          const rb = b.card.getBoundingClientRect();
          return (ra.width * ra.height) - (rb.width * rb.height);
        });
        return buildComposerContext(coordMatches[0]);
      }
    }

    if (requireInsideCard) return null;

    if (targetEl?.closest?.('input, textarea, [contenteditable="true"]')) return null;
    const targetDialog = targetEl?.closest?.('[role="dialog"], [role="alertdialog"]') || null;
    if (targetDialog) {
      const inDialog = cards.filter(c => targetDialog.contains(c.card));
      return inDialog.length === 1 ? buildComposerContext(inDialog[0]) : null;
    }

    const targetScope = targetEl?.closest?.('[data-media-drop-scope]') || null;
    if (targetScope) {
      const scoped = cards.filter(c => c.card.closest('[data-media-drop-scope]') === targetScope);
      if (scoped.length >= 1) return buildComposerContext(scoped[0]);
      return null;
    }

    const unscoped = cards.filter(c =>
      !c.card.closest('[data-media-drop-scope]')
      && !isCardCoveredByDialog(c.card, event.clientX, event.clientY));
    if (unscoped.length === 1) return buildComposerContext(unscoped[0]);

    const uncovered = cards.filter(c => !isCardCoveredByDialog(c.card, event.clientX, event.clientY));
    if (uncovered.length === 1) return buildComposerContext(uncovered[0]);

    return null;
  }

  function findPasteTargetComposer(event) {
    const targetEl = event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null;

    const cards = getVisibleComposerCards();
    if (!cards.length) return null;

    const directCard = targetEl?.closest?.('.surface-composer-card') || null;
    if (directCard) {
      const found = cards.find(c => c.card === directCard);
      return found ? buildComposerContext(found) : null;
    }

    // Do not intercept pastes targeting other inputs/editors (search bar, rename inputs, dialogs, etc.).
    if (targetEl?.closest?.('input, textarea, [contenteditable="true"]')) return null;

    const activeEl = document.activeElement instanceof Element ? document.activeElement : null;
    const activeCard = activeEl?.closest?.('.surface-composer-card') || null;
    if (activeCard) {
      const found = cards.find(c => c.card === activeCard);
      return found ? buildComposerContext(found) : null;
    }

    return null;
  }

  function extractMentionInfoFromNode(node, outPaths, outTexts) {
    if (!node || typeof node !== 'object') return;
    const type = node.type;
    if (type === 'contextScopeItemMention' || type === 'beautifulMention' || node.data) {
      if (typeof node.value === 'string' && node.value.trim()) {
        outTexts.push(node.value.trim());
      } else if (typeof node.text === 'string' && node.text.trim()) {
        outTexts.push(node.text.trim());
      }
      const rawData = typeof node.data === 'string'
        ? node.data
        : typeof node.data?.data === 'string'
          ? node.data.data
          : null;
      if (rawData) {
        try {
          const parsed = JSON.parse(rawData);
          const candidates = [
            parsed?.file?.absoluteUri,
            parsed?.directory?.absoluteUri,
            parsed?.fileLineRange?.absoluteUri,
            parsed?.scopeItem?.value?.absoluteUri,
          ];
          for (const uri of candidates) {
            const p = fileUriToPath(uri);
            if (p) outPaths.push(p);
          }
        } catch {}
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        extractMentionInfoFromNode(child, outPaths, outTexts);
      }
    }
  }

  function readEditorSnapshot(ctx) {
    const mentionPaths = [];
    const mentionTexts = [];
    let plainText = '';
    try {
      const json = ctx.editor?.getEditorState?.()?.toJSON?.();
      if (json?.root) {
        extractMentionInfoFromNode(json.root, mentionPaths, mentionTexts);
      }
      ctx.editor?.read?.(() => {
        const root = ctx.editor.getEditorState()?._nodeMap?.get('root');
        if (root && typeof root.getTextContent === 'function') {
          plainText = root.getTextContent() || '';
        }
      });
    } catch {}
    if (!plainText && ctx.editable) {
      plainText = ctx.editable.textContent || '';
    }
    return { mentionPaths, mentionTexts, plainText };
  }

  function readMediaSnapshot(ctx) {
    try {
      const list = ctx.imperative?.getMediaAttachments?.();
      if (Array.isArray(list)) {
        const mediaNames = list.map(m => String(m?.description || m?.displayName || '').trim()).filter(Boolean);
        let mediaBytes = 0;
        for (const m of list) {
          const inlineBytes = m?.payload?.case === 'inlineData'
            ? (m.payload.value?.byteLength ?? m.payload.value?.length ?? 0)
            : 0;
          const thumbBytes = m?.thumbnail?.byteLength ?? m?.thumbnail?.length ?? 0;
          mediaBytes += (Number(inlineBytes) || 0) + (Number(thumbBytes) || 0);
        }
        return { mediaNames, mediaCount: list.length, mediaBytes };
      }
    } catch {}

    const tray = ctx.card.querySelector('.border-b');
    if (!tray) return { mediaNames: [], mediaCount: 0, mediaBytes: 0 };
    const chips = Array.from(tray.children).filter(el => el.getAttribute('role') !== 'status');
    const names = chips.map(el => (el.getAttribute('title') || el.textContent || '').trim()).filter(Boolean);
    return { mediaNames: names, mediaCount: chips.length, mediaBytes: 0 };
  }

  // ---- Invalid Media alert & Upload Limit modal discovery / auto-dismiss ----

  function collectVisibleTextSegments(node, out = []) {
    if (!node) return out;
    if (node.nodeType === 3) {
      const txt = String(node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (txt) out.push(txt);
      return out;
    }
    const tag = String(node.tagName || '').toUpperCase();
    if (tag === 'BUTTON' || tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return out;
    if (node.getAttribute?.('aria-hidden') === 'true') return out;
    if (node.classList?.contains?.('google-symbols') || node.classList?.has?.('google-symbols')) return out;

    const childNodes = node.childNodes;
    if (childNodes && childNodes.length > 0) {
      for (const child of Array.from(childNodes)) {
        collectVisibleTextSegments(child, out);
      }
      return out;
    }

    const children = node.children;
    if (children && children.length > 0) {
      for (const child of Array.from(children)) {
        collectVisibleTextSegments(child, out);
      }
      return out;
    }

    const leaf = String(node.textContent || '').replace(/\s+/g, ' ').trim();
    if (leaf) out.push(leaf);
    return out;
  }

  function findInvalidMediaAlertEntries(ctx) {
    const entries = [];
    const seenEls = new Set();

    const registerCard = (cardEl) => {
      if (!cardEl || !cardEl.isConnected || seenEls.has(cardEl)) return;
      const segments = collectVisibleTextSegments(cardEl);
      const parsed = parseInvalidMediaCardText(segments.length > 0 ? segments : cardEl.textContent);
      if (!parsed.isInvalidMedia) return;
      const message = parsed.message || 'Invalid Media';
      const dismissBtn = cardEl.querySelector?.('button[aria-label="Dismiss"]') || null;
      seenEls.add(cardEl);
      entries.push({
        cardEl,
        message,
        dismissBtn,
        isBlocking: isBlockingAttachmentErrorMessage(message),
      });
    };

    const floating = ctx.imperative?.floatingContentRef?.current;
    if (floating && floating.isConnected) {
      for (const child of Array.from(floating.children)) {
        registerCard(child);
      }
      if (entries.length > 0) return entries;
    }

    const root = floating?.isConnected ? floating : ctx.inputBox;
    if (!root || !root.isConnected) return entries;
    for (const btn of root.querySelectorAll('button[aria-label="Dismiss"]')) {
      let el = btn.parentElement;
      let bestCard = null;
      for (let depth = 0; el && el !== root && depth < 8; depth++, el = el.parentElement) {
        if (el.querySelector('[data-testid="agent-input-box"], .surface-composer-card')) break;
        const segments = collectVisibleTextSegments(el);
        const parsed = parseInvalidMediaCardText(segments.length > 0 ? segments : el.textContent);
        if (parsed.isInvalidMedia) {
          bestCard = el;
          if (parsed.message && !/^Invalid Media$/i.test(parsed.message)) break;
        }
      }
      if (bestCard) registerCard(bestCard);
    }
    return entries;
  }

  function readUploadLimitViolationFromFiber(modalEl) {
    let fiber = currentFiber(modalEl);
    for (let i = 0; fiber && i < 24; i++, fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (props && typeof props === 'object' && props.violation && typeof props.violation === 'object' && typeof props.violation.kind === 'string') {
        return {
          violation: props.violation,
          onClose: typeof props.onClose === 'function' ? props.onClose : null,
        };
      }
    }
    return { violation: null, onClose: null };
  }

  function findModalBackdropFor(modalEl) {
    if (!modalEl || !modalEl.isConnected) return null;
    let cur = modalEl.parentElement;
    for (let depth = 0; cur && cur !== document.body && depth < 4; depth++, cur = cur.parentElement) {
      const parent = cur.parentElement;
      if (!parent) break;
      const backdrop = Array.from(parent.children || []).find(
        child => child !== cur && child.getAttribute?.('data-testid') === 'modal-backdrop',
      );
      if (backdrop) return { wrapperEl: cur, backdropEl: backdrop };
    }
    return { wrapperEl: modalEl.parentElement || null, backdropEl: null };
  }

  function findUploadLimitModalEntries() {
    const entries = [];
    const seen = new Set();

    const registerModal = (modalEl) => {
      if (!modalEl || !modalEl.isConnected || seen.has(modalEl)) return;
      if (modalEl.hasAttribute?.('data-closed')) return;
      const { violation, onClose } = readUploadLimitViolationFromFiber(modalEl);
      const text = collectVisibleTextSegments(modalEl).join(' ').trim()
        || String(modalEl.textContent || '').replace(/\s+/g, ' ').trim();
      const hasKnownTestId = modalEl.getAttribute?.('data-testid') === 'upload-limit-modal'
        || Boolean(modalEl.querySelector?.('[data-testid="upload-limit-modal-dismiss"], [data-testid="upload-limit-modal-drive-cta"]'));
      if (!hasKnownTestId && !violation && !isKnownUploadLimitModalText(text)) return;

      const dismissBtn = modalEl.querySelector?.('[data-testid="upload-limit-modal-dismiss"]')
        || modalEl.querySelector?.('button[aria-label="Close"]')
        || modalEl.querySelector?.('button[aria-label="Dismiss"]')
        || null;

      const kind = violation?.kind || '';
      const maxBytes = Number(violation?.maxBytes) || 0;
      const isBlocking = isBlockingUploadLimitViolation(kind, text);
      const reason = extractUploadLimitModalReason(kind, text, maxBytes);
      const { wrapperEl, backdropEl } = findModalBackdropFor(modalEl);

      seen.add(modalEl);
      entries.push({
        modalEl,
        wrapperEl,
        backdropEl,
        dismissBtn,
        onClose,
        kind,
        text,
        reason,
        isBlocking,
      });
    };

    for (const el of document.querySelectorAll('[data-testid="upload-limit-modal"]')) {
      registerModal(el);
    }
    for (const el of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
      if (seen.has(el)) continue;
      if (el.querySelector?.('[data-testid="upload-limit-modal"]')) continue;
      registerModal(el);
    }
    return entries;
  }

  function readInvalidMediaErrors(ctx) {
    const seen = new Set();
    const errors = [];
    for (const entry of findInvalidMediaAlertEntries(ctx)) {
      if (!seen.has(entry.message)) {
        seen.add(entry.message);
        errors.push(entry.message);
      }
    }
    for (const modal of findUploadLimitModalEntries()) {
      if (modal.reason && !seen.has(modal.reason)) {
        seen.add(modal.reason);
        errors.push(modal.reason);
      }
    }
    return errors;
  }

  function suppressAlertCardTemporarily(tx, cardEl) {
    if (!tx || !cardEl || !cardEl.style || tx.suppressedAlerts.has(cardEl)) return;
    tx.suppressedAlerts.set(cardEl, cardEl.style.display ?? '');
    cardEl.style.display = 'none';
  }

  function restoreSuppressedAlerts(tx) {
    if (!tx?.suppressedAlerts?.size) return;
    for (const [cardEl, prevDisplay] of tx.suppressedAlerts.entries()) {
      try {
        if (cardEl && cardEl.isConnected && cardEl.style) {
          cardEl.style.display = prevDisplay;
        }
      } catch {}
    }
    tx.suppressedAlerts.clear();
  }

  function suppressModalElement(tx, el) {
    if (!tx || !el || !el.style || tx.suppressedModals.has(el)) return;
    tx.suppressedModals.set(el, el.style.display ?? '');
    el.style.display = 'none';
  }

  function suppressModalTemporarily(tx, entry) {
    if (!tx || !entry || entry.isBlocking) return;
    suppressModalElement(tx, entry.modalEl);
    if (entry.backdropEl) suppressModalElement(tx, entry.backdropEl);
  }

  function restoreSuppressedModals(tx) {
    if (!tx?.suppressedModals?.size) return;
    for (const [el, prevDisplay] of tx.suppressedModals.entries()) {
      try {
        if (el && el.isConnected && el.style) {
          el.style.display = prevDisplay;
        }
      } catch {}
    }
    tx.suppressedModals.clear();
  }

  function restoreComposerFocusSoftly(ctx, dismissedModalEl = null) {
    const editable = ctx?.editable;
    if (!editable || !editable.isConnected || typeof editable.focus !== 'function') return;
    const refocus = () => {
      if (removed || !editable.isConnected) return;
      const active = document.activeElement;
      const isFocusedElsewhereInput = active
        && active !== document.body
        && active !== document.documentElement
        && active !== editable
        && !editable.contains?.(active)
        && !(dismissedModalEl && dismissedModalEl.contains?.(active))
        && Boolean(active.closest?.('input, textarea, [contenteditable="true"]'));
      if (isFocusedElsewhereInput) return;
      try {
        editable.focus({ preventScroll: true });
      } catch {}
    };
    refocus();
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(refocus);
    }
    const id = setTimeout(() => {
      focusTimers.delete(id);
      refocus();
    }, 35);
    focusTimers.add(id);
  }

  function clickControl(btn) {
    if (!btn) return false;
    try {
      if (typeof btn.click === 'function') {
        btn.click();
      } else {
        btn.dispatchEvent?.(new Event('click', { bubbles: true, cancelable: true }));
      }
      return true;
    } catch {
      return false;
    }
  }

  function dismissNonBlockingInvalidMediaAlerts(ctx, tx = null) {
    const entries = findInvalidMediaAlertEntries(ctx);
    const dismissedMessages = [];

    for (const entry of entries) {
      if (entry.isBlocking) continue;
      if (tx?.dismissedAlertEls?.has(entry.cardEl)) continue;
      if (!entry.dismissBtn || !entry.dismissBtn.isConnected) continue;

      if (tx?.suppressedAlerts?.has(entry.cardEl)) {
        const prev = tx.suppressedAlerts.get(entry.cardEl);
        tx.suppressedAlerts.delete(entry.cardEl);
        try {
          if (entry.cardEl.style) entry.cardEl.style.display = prev;
        } catch {}
      }

      if (clickControl(entry.dismissBtn)) {
        tx?.dismissedAlertEls?.add(entry.cardEl);
        dismissedMessages.push(entry.message);
        totalDismissedAlerts += 1;
      }
    }

    return dismissedMessages;
  }

  function dismissNonBlockingUploadLimitModals(ctx, tx = null) {
    const entries = findUploadLimitModalEntries();
    const dismissedReasons = [];

    for (const entry of entries) {
      if (entry.isBlocking) continue;
      if (tx?.dismissedModalEls?.has(entry.modalEl)) continue;

      let closed = false;
      if (entry.dismissBtn && entry.dismissBtn.isConnected) {
        closed = clickControl(entry.dismissBtn);
      } else if (typeof entry.onClose === 'function') {
        try {
          entry.onClose();
          closed = true;
        } catch {}
      }

      if (closed) {
        tx?.dismissedModalEls?.add(entry.modalEl);
        totalDismissedModals += 1;
        if (entry.reason) dismissedReasons.push(entry.reason);
        restoreComposerFocusSoftly(ctx, entry.modalEl);
      }
    }

    return dismissedReasons;
  }

  function detectZipping(ctx, droppedItems) {
    if (!droppedItems.some(item => item.isDirectory)) return false;
    const statuses = ctx.card.querySelectorAll('[role="status"]');
    if (!statuses.length) return false;
    for (const el of statuses) {
      const txt = (el.textContent || '').trim();
      if (!txt) continue;
      if (droppedItems.some(item => item.isDirectory && item.name && txt.includes(item.name))) {
        return true;
      }
      if (/zip|compress|archiving|attaching folder/i.test(txt)) return true;
    }
    return false;
  }

  function captureSnapshot(ctx, droppedItems = []) {
    const media = readMediaSnapshot(ctx);
    const ed = readEditorSnapshot(ctx);
    const errors = readInvalidMediaErrors(ctx);
    const isZipping = detectZipping(ctx, droppedItems);
    return {
      mediaNames: media.mediaNames,
      mediaCount: media.mediaCount,
      mediaBytes: media.mediaBytes,
      mentionPaths: ed.mentionPaths,
      mentionTexts: ed.mentionTexts,
      plainText: ed.plainText,
      errors,
      isZipping,
    };
  }

  // ---- Lexical editor manipulation (safe strip + path append) ----

  function isQuotedAbsolutePathLine(text) {
    const trimmed = String(text || '').trim();
    return /^"\/.+"$/.test(trimmed)
      || /^'\/.+'$/.test(trimmed)
      || /^"[a-zA-Z]:[\\/].+"$/.test(trimmed)
      || /^'[a-zA-Z]:[\\/].+'$/.test(trimmed);
  }

  function updateLexicalTextNode(node, nextText, makeText) {
    if (!nextText) {
      node.remove?.();
      return;
    }
    if (typeof node.setTextContent === 'function') {
      node.setTextContent(nextText);
      return;
    }
    if (typeof node.replace === 'function') {
      node.replace(makeText(nextText));
      return;
    }
    if ('text' in node) {
      node.text = nextText;
    }
  }

  function isBlankLexicalParagraph(node) {
    if (!node || node.getType?.() !== 'paragraph') return false;
    const kids = node.getChildren?.() || [];
    if (kids.length === 0) return true;
    return kids.every(k => {
      const t = k.getType?.();
      if (t === 'linebreak' || t === 'ghost-text') return true;
      if (t === 'text') return !/\S/.test(k.getTextContent?.() || '');
      return false;
    });
  }

  function findUniqueInsertedMatch(beforePlain, afterPlain, inserted) {
    if (!inserted || afterPlain.length < beforePlain.length) return null;
    const variants = [inserted];
    if (beforePlain && afterPlain.length === beforePlain.length + inserted.length + 1) {
      variants.push(`\n${inserted}`);
    }
    for (const candidate of variants) {
      if (afterPlain.length !== beforePlain.length + candidate.length) continue;
      let matchPos = -1;
      let from = 0;
      while (from <= beforePlain.length) {
        const idx = afterPlain.indexOf(candidate, from);
        if (idx < 0) break;
        if (beforePlain.slice(0, idx) + candidate + beforePlain.slice(idx) === afterPlain) {
          if (matchPos >= 0) return null;
          matchPos = idx;
        }
        from = idx + 1;
      }
      if (matchPos >= 0) return { offset: matchPos, text: candidate };
    }
    return null;
  }

  function stripPastedFilenamesFromEditor(ctx, beforeSnap, pastedPlainText) {
    const editor = ctx?.editor;
    if (!editor || typeof editor.update !== 'function') return false;
    const expected = String(pastedPlainText || '').replace(/\r\n?/g, '\n');
    if (!expected.trim()) return false;

    const currentSnap = readEditorSnapshot(ctx);
    const beforePlain = String(beforeSnap?.plainText || '').replace(/\r\n?/g, '\n');
    const afterPlain = String(currentSnap.plainText || '').replace(/\r\n?/g, '\n');
    if (afterPlain === beforePlain) return false;

    const matched = findUniqueInsertedMatch(beforePlain, afterPlain, expected);
    const matchesEmptyWholePaste = !beforePlain.trim()
      && (beforeSnap?.mentionPaths?.length || 0) === 0
      && (currentSnap.mentionPaths?.length || 0) === 0
      && afterPlain.trim() === expected.trim();
    if (!matched && !matchesEmptyWholePaste) return false;

    const targetText = matched ? matched.text : expected;
    const insertPos = matched ? matched.offset : 0;

    let stripped = false;
    try {
      editor.update(() => {
        const nodeMap = editor._pendingEditorState?._nodeMap || editor.getEditorState?.()?._nodeMap;
        const root = nodeMap?.get?.('root');
        const ParaKlass = editor._nodes?.get?.('paragraph')?.klass;
        const TextKlass = editor._nodes?.get?.('text')?.klass;
        if (!root || typeof ParaKlass?.importJSON !== 'function' || typeof TextKlass?.importJSON !== 'function') {
          return;
        }

        const makeText = (text) => TextKlass.importJSON({
          type: 'text',
          version: 1,
          text,
          format: 0,
          style: '',
          mode: 'normal',
          detail: 0,
        });
        const makeParagraph = () => ParaKlass.importJSON({
          type: 'paragraph',
          version: 1,
          format: '',
          indent: 0,
          direction: null,
          children: [],
        });

        // Case 1: Empty composer received only the Finder plain-text filenames.
        if (matchesEmptyWholePaste) {
          for (const child of (root.getChildren?.() || [])) child.remove?.();
          root.append(makeParagraph());
          stripped = true;
          return;
        }

        // Case 2: Trailing paste (single-line or multi-line across paragraphs/linebreaks).
        const isTrailing = insertPos === beforePlain.length;
        if (isTrailing) {
          const children = root.getChildren?.() || [];
          const tokens = [];
          for (let pi = 0; pi < children.length; pi++) {
            const p = children[pi];
            if (pi > 0) tokens.push({ kind: 'paraBreak', para: p });
            const kids = p.getChildren?.() || [];
            for (const k of kids) {
              const t = k.getType?.();
              if (t === 'text') tokens.push({ kind: 'text', node: k, para: p, text: k.getTextContent?.() || '' });
              else if (t === 'linebreak') tokens.push({ kind: 'linebreak', node: k, para: p, text: '\n' });
              else tokens.push({ kind: 'opaque', node: k, para: p, text: k.getTextContent?.() || '' });
            }
          }

          let remaining = targetText;
          const ops = [];
          const touchedParas = new Set();
          let ok = true;

          for (let i = tokens.length - 1; i >= 0 && remaining.length > 0; i--) {
            const tok = tokens[i];
            if (tok.kind === 'opaque') {
              ok = false;
              break;
            }
            if (tok.kind === 'paraBreak') {
              if (!remaining.endsWith('\n')) {
                ok = false;
                break;
              }
              remaining = remaining.slice(0, -1);
              touchedParas.add(tok.para);
              continue;
            }
            if (tok.kind === 'linebreak') {
              if (!remaining.endsWith('\n')) {
                ok = false;
                break;
              }
              remaining = remaining.slice(0, -1);
              ops.push(() => tok.node.remove?.());
              touchedParas.add(tok.para);
              continue;
            }
            if (tok.kind === 'text') {
              if (remaining.endsWith(tok.text)) {
                remaining = remaining.slice(0, remaining.length - tok.text.length);
                ops.push(() => tok.node.remove?.());
                touchedParas.add(tok.para);
              } else if (tok.text.endsWith(remaining)) {
                const keep = tok.text.slice(0, tok.text.length - remaining.length);
                remaining = '';
                ops.push(() => updateLexicalTextNode(tok.node, keep, makeText));
                touchedParas.add(tok.para);
              } else {
                ok = false;
                break;
              }
            }
          }

          if (ok && remaining.length === 0) {
            for (const fn of ops) fn();
            // Remove newly emptied trailing paragraphs created solely by the pasted filenames.
            const afterChildren = root.getChildren?.() || [];
            for (let i = afterChildren.length - 1; i > 0; i--) {
              const p = afterChildren[i];
              if (touchedParas.has(p) && isBlankLexicalParagraph(p)) {
                p.remove?.();
              } else {
                break;
              }
            }
            stripped = true;
            return;
          }
        }

        // Case 3: Single-line mid-paragraph paste inside a single TextNode.
        if (!targetText.includes('\n')) {
          const children = root.getChildren?.() || [];
          let offset = 0;
          for (let pi = 0; pi < children.length; pi++) {
            if (pi > 0) offset += 1;
            const kids = children[pi].getChildren?.() || [];
            for (const k of kids) {
              const t = k.getType?.();
              const txt = t === 'linebreak' ? '\n' : (k.getTextContent?.() || '');
              const end = offset + txt.length;
              if (t === 'text' && insertPos >= offset && insertPos + targetText.length <= end) {
                const localStart = insertPos - offset;
                if (txt.slice(localStart, localStart + targetText.length) === targetText) {
                  const next = txt.slice(0, localStart) + txt.slice(localStart + targetText.length);
                  updateLexicalTextNode(k, next, makeText);
                  stripped = true;
                  return;
                }
              }
              offset = end;
            }
          }
        }
      }, { discrete: true });
    } catch {
      return false;
    }

    return stripped;
  }

  function insertLinesViaLexicalNodes(editor, lines) {
    if (!editor || typeof editor.update !== 'function') return false;
    let succeeded = false;
    try {
      editor.update(() => {
        const nodeMap = editor._pendingEditorState?._nodeMap || editor.getEditorState?.()?._nodeMap;
        const root = nodeMap?.get?.('root');
        const ParaKlass = editor._nodes?.get?.('paragraph')?.klass;
        const TextKlass = editor._nodes?.get?.('text')?.klass;
        if (!root || typeof ParaKlass?.importJSON !== 'function' || typeof TextKlass?.importJSON !== 'function') {
          return;
        }

        const makeText = (text) => TextKlass.importJSON({
          type: 'text',
          version: 1,
          text,
          format: 0,
          style: '',
          mode: 'normal',
          detail: 0,
        });

        const makeParagraph = (text = '') => {
          const p = ParaKlass.importJSON({
            type: 'paragraph',
            version: 1,
            format: '',
            indent: 0,
            direction: null,
            children: [],
          });
          if (text) p.append(makeText(text));
          return p;
        };

        const children = root.getChildren?.() || [];
        const wasCompletelyEmpty = children.length === 0 || children.every(isBlankLexicalParagraph);

        if (wasCompletelyEmpty) {
          for (const child of children) child.remove();
          for (const line of lines) root.append(makeParagraph(line));
          const trailingBlank = makeParagraph('');
          root.append(trailingBlank);
          trailingBlank.selectStart?.();
          succeeded = true;
          return;
        }

        const last = children[children.length - 1];
        if (isBlankLexicalParagraph(last)) {
          for (const child of (last.getChildren?.() || [])) child.remove();
          last.append(makeText(lines[0]));
          let lastInserted = last;
          for (let i = 1; i < lines.length; i++) {
            lastInserted = makeParagraph(lines[i]);
            root.append(lastInserted);
          }
          const priorNonEmpty = children.slice(0, -1).filter(n => !isBlankLexicalParagraph(n));
          const onlyQuotedPathsSoFar = priorNonEmpty.length > 0
            && priorNonEmpty.every(n => isQuotedAbsolutePathLine(n.getTextContent?.() || ''));
          if (onlyQuotedPathsSoFar) {
            const trailingBlank = makeParagraph('');
            root.append(trailingBlank);
            trailingBlank.selectStart?.();
          } else {
            lastInserted.selectEnd?.();
          }
          succeeded = true;
          return;
        }

        let lastInserted = null;
        for (const line of lines) {
          lastInserted = makeParagraph(line);
          root.append(lastInserted);
        }
        lastInserted?.selectEnd?.();
        succeeded = true;
      }, { discrete: true });
    } catch {
      return false;
    }
    return succeeded;
  }

  function insertLinesViaPasteFallback(ctx, lines) {
    const editable = ctx.editable;
    if (!editable || !editable.isConnected) return false;
    const currentText = (editable.textContent || '').trim();
    const payload = currentText ? `\n${lines.join('\n')}` : `${lines.join('\n')}\n`;
    try {
      editable.focus({ preventScroll: true });
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(editable);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      }
      const dt = new DataTransfer();
      dt.setData('text/plain', payload);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      editable.dispatchEvent(pasteEvent);
      return true;
    } catch {
      return false;
    }
  }

  function appendPathsToComposer(ctx, rawPaths) {
    if (!ctx?.card?.isConnected || !ctx?.editable?.isConnected) return 0;
    const lines = rawPaths.map(formatQuotedPath).filter(Boolean);
    if (!lines.length) return 0;

    let ok = insertLinesViaLexicalNodes(ctx.editor, lines);
    if (!ok) {
      ok = insertLinesViaPasteFallback(ctx, lines);
    }
    if (!ok) return 0;

    try {
      if (document.activeElement !== ctx.editable) {
        ctx.editable.focus({ preventScroll: true });
      }
    } catch {}

    totalInserted += lines.length;
    lastInsertedPaths = rawPaths.slice();
    return lines.length;
  }

  // ---- Drop / Paste transaction state machine ----

  function startTransaction(ctx, initialItems, beforeSnap, {
    source = 'drop',
    pastedPlainText = '',
    expectClipboardLookup = false,
    nativeFileHint = null,
  } = {}) {
    const initialAsyncCount = initialItems.filter(i => !i.isDirectory && isAsyncMediaCandidate(i)).length;
    const tx = {
      ctx,
      source,
      syncItems: initialItems.slice(),
      allItems: initialItems.slice(),
      pendingItems: initialItems.slice(),
      acceptedPaths: new Set(),
      insertedPaths: new Set(),
      insertedItems: [],
      dismissedErrors: [],
      suppressedAlerts: new Map(),
      suppressedModals: new Map(),
      dismissedAlertEls: new WeakSet(),
      dismissedModalEls: new WeakSet(),
      suppressLimitModal: true,
      pastedPlainText,
      shouldStripPastedPlainText: source === 'paste' && doesPlainTextMatchFilenames(pastedPlainText, initialItems),
      strippedPastedPlainText: false,
      clipboardPending: Boolean(expectClipboardLookup),
      nativeFileHint,
      nativeHandledItem: null,
      supplementPendingPaths: new Set(),
      supplementedAtByPath: new Map(),
      supplementFailedPaths: new Set(),
      supplementBaselineErrors: new Set(),
      skippedReasons: new Map(),
      beforeSnap,
      startedAt: Date.now(),
      resolvedAt: expectClipboardLookup ? 0 : Date.now(),
      lastInsertAt: 0,
      lastObservedMediaCount: Number(beforeSnap?.mediaCount) || 0,
      lastMediaProgressAt: 0,
      asyncSettleMs: computeAsyncSettleTimeoutMs(initialAsyncCount),
      zippingSeen: false,
      zippingEndedAt: 0,
      timers: new Set(),
      observer: null,
      bodyObserver: null,
      finished: false,
    };

    function releaseLimitModalSuppression() {
      if (!tx.suppressLimitModal) return;
      tx.suppressLimitModal = false;
      syncLimitModalSuppression();
    }

    function cleanup() {
      if (tx.finished) return;
      tx.finished = true;
      tx.suppressLimitModal = false;
      restoreSuppressedAlerts(tx);
      restoreSuppressedModals(tx);
      for (const id of tx.timers) clearTimeout(id);
      tx.timers.clear();
      try { tx.observer?.disconnect(); } catch {}
      tx.observer = null;
      try { tx.bodyObserver?.disconnect(); } catch {}
      tx.bodyObserver = null;
      activeTransactions.delete(tx);
      syncLimitModalSuppression();
    }

    function schedule(delayMs, isFinal = false) {
      if (tx.finished || removed) return;
      const id = setTimeout(() => {
        tx.timers.delete(id);
        evaluate(isFinal);
      }, Math.max(0, Number(delayMs) || 0));
      tx.timers.add(id);
    }

    function scheduleCheckPoints(finalWaitMs = ASYNC_SETTLE_MS) {
      const targetFinal = Math.max(ASYNC_SETTLE_MS, Number(finalWaitMs) || ASYNC_SETTLE_MS);
      const points = CHECK_POINTS_MS.filter(ms => ms < targetFinal);
      let cursor = points.length ? points[points.length - 1] : 0;
      while (cursor + 800 < targetFinal) {
        cursor += 800;
        points.push(cursor);
      }
      for (const ms of points) {
        schedule(ms, false);
      }
      schedule(targetFinal, true);
    }

    function hasNewInvalidMediaError(afterErrors) {
      const beforeSet = new Set(tx.beforeSnap.errors || []);
      return afterErrors.some(err => !beforeSet.has(err));
    }

    function recordDismissedErrors(messages) {
      for (const m of messages) {
        if (m && !tx.dismissedErrors.includes(m)) tx.dismissedErrors.push(m);
      }
    }

    function refreshFallbackNotice(afterErrors = []) {
      if (!tx.insertedItems.length) return;
      const reasons = [];
      for (const err of tx.dismissedErrors) {
        if (err && !reasons.includes(err)) reasons.push(err);
      }
      for (const item of tx.insertedItems) {
        const skipped = tx.skippedReasons.get(item.absPath);
        if (skipped && !reasons.includes(skipped)) reasons.push(skipped);
      }
      if (!reasons.length) {
        for (const err of afterErrors) {
          if (!isBlockingAttachmentErrorMessage(err) && !reasons.includes(err)) reasons.push(err);
        }
      }
      const summary = buildFallbackNoticeSummary(tx.insertedItems, reasons, tx.source);
      if (summary) {
        notice.show(summary.title, summary.detail, NOTICE_DURATION_MS);
      }
    }

    function maybeStripPastedPlainText() {
      if (tx.source !== 'paste' || tx.strippedPastedPlainText || !tx.shouldStripPastedPlainText) return;
      if (!tx.allItems.length) return;
      if (stripPastedFilenamesFromEditor(tx.ctx, tx.beforeSnap, tx.pastedPlainText)) {
        tx.strippedPastedPlainText = true;
      }
    }

    function checkBlockingUploadLimitModals() {
      const modals = findUploadLimitModalEntries();
      if (modals.some(m => m.isBlocking)) {
        releaseLimitModalSuppression();
        restoreSuppressedModals(tx);
        restoreSuppressedAlerts(tx);
        return true;
      }
      return false;
    }

    function suppressMatchingAlertsWhilePending() {
      if (!tx.clipboardPending) return;
      if (checkBlockingUploadLimitModals()) return;
      const beforeSet = new Set(tx.beforeSnap.errors || []);
      const entries = findInvalidMediaAlertEntries(tx.ctx);
      for (const entry of entries) {
        if (entry.isBlocking) continue;
        const matchedSync = tx.syncItems.some(item => matchesExpectedRejectionError(item, entry.message));
        if (matchedSync || !beforeSet.has(entry.message) || (tx.source === 'paste' && tx.syncItems.length === 0)) {
          suppressAlertCardTemporarily(tx, entry.cardEl);
        }
      }
      for (const modal of findUploadLimitModalEntries()) {
        if (!modal.isBlocking) {
          suppressModalTemporarily(tx, modal);
        }
      }
    }

    function dismissAllNonBlockingNativePrompts() {
      const dismissedAlerts = dismissNonBlockingInvalidMediaAlerts(tx.ctx, tx);
      const dismissedModals = dismissNonBlockingUploadLimitModals(tx.ctx, tx);
      const combined = [...dismissedAlerts, ...dismissedModals];
      recordDismissedErrors(combined);
      return combined;
    }

    function runPasteSupplement(candidates) {
      if (!candidates.length || tx.finished || removed) return;
      for (const item of candidates) {
        tx.supplementPendingPaths.add(item.absPath);
      }

      void Promise.all(candidates.map(item =>
        requestClipboardFileDataFromDaemon(item.absPath).then(payload => ({ item, payload })),
      )).then(results => {
        for (const item of candidates) {
          tx.supplementPendingPaths.delete(item.absPath);
        }
        if (tx.finished || removed || !tx.ctx.card.isConnected || !tx.ctx.editable.isConnected) return;

        const latestSnap = captureSnapshot(tx.ctx, tx.allItems);
        const { accepted: latestAccepted, blockingErrorActive } = diffAcceptedItems(
          tx.allItems,
          tx.beforeSnap,
          latestSnap,
          { source: tx.source },
        );
        for (const p of latestAccepted) {
          if (!tx.insertedPaths.has(p)) tx.acceptedPaths.add(p);
        }

        // If native Antigravity itself already accepted >= 2 attachments from paste,
        // skip supplementing to avoid duplicating native multi-file paste behavior.
        const nativeAlreadyMultiAccepted = tx.supplementedAtByPath.size === 0
          && (latestSnap.mediaCount - tx.beforeSnap.mediaCount) >= 2;
        if (blockingErrorActive || nativeAlreadyMultiAccepted) {
          evaluate(false);
          return;
        }

        let usedSlots = latestSnap.mediaCount;
        if (
          tx.nativeHandledItem
          && !tx.acceptedPaths.has(tx.nativeHandledItem.absPath)
          && !tx.insertedPaths.has(tx.nativeHandledItem.absPath)
          && !predictLikelyRejected(tx.nativeHandledItem, {
            beforeMediaCount: usedSlots,
            afterErrors: latestSnap.errors,
            source: 'paste',
          })
          && isNativePasteSupplementCandidate(tx.nativeHandledItem)
        ) {
          usedSlots += 1;
        }

        const filesToFeed = [];
        const itemsToFeed = [];
        for (const { item, payload } of results) {
          if (tx.acceptedPaths.has(item.absPath) || tx.insertedPaths.has(item.absPath)) continue;
          if (usedSlots >= PASTE_SUPPLEMENT_LIMITS.MAX_ATTACHMENTS) {
            tx.skippedReasons.set(item.absPath, 'Maximum number of attachments reached');
            continue;
          }
          const nativeFile = payload ? buildNativeFileFromDaemonPayload(payload) : null;
          if (!nativeFile) {
            tx.supplementFailedPaths.add(item.absPath);
            continue;
          }
          filesToFeed.push(nativeFile);
          itemsToFeed.push(item);
          usedSlots += 1;
        }

        if (filesToFeed.length > 0) {
          tx.supplementBaselineErrors = new Set(latestSnap.errors || []);
          const delivered = feedFilesToNativeComposer(tx.ctx, filesToFeed);
          if (delivered) {
            const submittedAt = Date.now();
            for (const item of itemsToFeed) {
              tx.supplementedAtByPath.set(item.absPath, submittedAt);
            }
            totalSupplemented += itemsToFeed.length;
            lastSupplementedPaths = itemsToFeed.map(i => i.absPath);
            restoreComposerFocusSoftly(tx.ctx);
            const supplementedAsyncCount = itemsToFeed.filter(isAsyncMediaCandidate).length;
            const totalAsyncCount = Math.max(
              supplementedAsyncCount,
              tx.allItems.filter(i => !i.isDirectory && isAsyncMediaCandidate(i)).length,
            );
            tx.asyncSettleMs = computeAsyncSettleTimeoutMs(totalAsyncCount);
            scheduleCheckPoints(tx.asyncSettleMs);
          } else {
            for (const item of itemsToFeed) {
              tx.supplementFailedPaths.add(item.absPath);
            }
          }
        }

        evaluate(false);
      });
    }

    function evaluate(isFinal = false) {
      if (tx.finished || removed) return;
      if (!tx.ctx.card.isConnected || !tx.ctx.editable.isConnected) {
        cleanup();
        return;
      }

      if (tx.clipboardPending) {
        suppressMatchingAlertsWhilePending();
        return;
      }

      if (tx.allItems.length === 0) {
        cleanup();
        return;
      }

      const now = Date.now();
      const elapsed = now - tx.startedAt;
      const sinceResolved = tx.resolvedAt ? (now - tx.resolvedAt) : elapsed;
      const afterSnap = captureSnapshot(tx.ctx, tx.allItems);

      if (afterSnap.mediaCount > tx.lastObservedMediaCount) {
        tx.lastObservedMediaCount = afterSnap.mediaCount;
        tx.lastMediaProgressAt = now;
      }

      if (tx.source === 'drop' && afterSnap.isZipping) {
        tx.zippingSeen = true;
        tx.zippingEndedAt = 0;
        if (elapsed < ZIP_MAX_WAIT_MS) {
          schedule(350, false);
          return;
        }
      } else if (tx.zippingSeen && !tx.zippingEndedAt) {
        tx.zippingEndedAt = now;
        schedule(ZIP_AFTER_END_MS, true);
      }

      const { accepted, unresolved, blockingErrorActive } = diffAcceptedItems(
        tx.allItems,
        tx.beforeSnap,
        afterSnap,
        { source: tx.source },
      );
      const hasBlockingModal = checkBlockingUploadLimitModals();
      const blockingActive = blockingErrorActive || hasBlockingModal;

      for (const p of accepted) {
        if (!tx.insertedPaths.has(p)) tx.acceptedPaths.add(p);
      }

      const unresolvedSet = new Set(unresolved.map(i => i.absPath));
      if (blockingActive) {
        releaseLimitModalSuppression();
        restoreSuppressedAlerts(tx);
        restoreSuppressedModals(tx);
        for (const p of unresolvedSet) tx.acceptedPaths.delete(p);
      }

      tx.pendingItems = tx.allItems.filter(item =>
        !tx.insertedPaths.has(item.absPath)
        && (!tx.acceptedPaths.has(item.absPath) || (blockingActive && unresolvedSet.has(item.absPath))));

      if (tx.pendingItems.length === 0 && tx.insertedPaths.size === 0) {
        maybeStripPastedPlainText();
      }

      if (tx.pendingItems.length === 0) {
        if (tx.supplementPendingPaths.size > 0) {
          if (isFinal) schedule(250, true);
          return;
        }
        if (tx.insertedPaths.size > 0 && !blockingActive) {
          const dismissed = dismissAllNonBlockingNativePrompts();
          if (dismissed.length > 0) {
            refreshFallbackNotice(afterSnap.errors);
          }
        } else if (tx.insertedPaths.size === 0 && !afterSnap.isZipping) {
          releaseLimitModalSuppression();
        }
        const addedMedia = afterSnap.mediaCount > tx.beforeSnap.mediaCount;
        const hadAsyncMedia = tx.allItems.some(i => !i.isDirectory && isAsyncMediaCandidate(i));
        const minTailMs = hadAsyncMedia
          ? tx.asyncSettleMs
          : (addedMedia ? 320 : (tx.lastInsertAt ? Math.max(0, POST_INSERT_ALERT_TAIL_MS - (now - tx.lastInsertAt)) : 0));
        if (isFinal || (elapsed >= minTailMs && (!tx.lastInsertAt || now - tx.lastInsertAt >= POST_INSERT_ALERT_TAIL_MS))) {
          cleanup();
        }
        return;
      }

      const newError = hasNewInvalidMediaError(afterSnap.errors);
      const anyError = afterSnap.errors.length > 0;
      const nonBlockingErrors = afterSnap.errors.filter(err => !isBlockingAttachmentErrorMessage(err));
      const toInsert = [];
      let needsMoreWaitMs = 0;

      for (const item of tx.pendingItems) {
        if (tx.supplementPendingPaths.has(item.absPath)) {
          needsMoreWaitMs = Math.max(needsMoreWaitMs, 250);
          continue;
        }

        if (tx.source === 'drop' && item.isDirectory && afterSnap.isZipping && elapsed < ZIP_MAX_WAIT_MS) {
          continue;
        }

        const skippedReason = tx.skippedReasons.get(item.absPath) || '';
        if (skippedReason) {
          const slotsAlreadyFull = tx.beforeSnap.mediaCount >= PASTE_SUPPLEMENT_LIMITS.MAX_ATTACHMENTS;
          if (tx.supplementPendingPaths.size === 0 && (slotsAlreadyFull || sinceResolved >= FAST_REJECT_MIN_MS || isFinal)) {
            toInsert.push(item);
          } else {
            needsMoreWaitMs = Math.max(needsMoreWaitMs, FAST_REJECT_MIN_MS);
          }
          continue;
        }

        if (tx.supplementFailedPaths.has(item.absPath)) {
          if (sinceResolved >= FAST_REJECT_MIN_MS || isFinal) {
            toInsert.push(item);
          } else {
            needsMoreWaitMs = Math.max(needsMoreWaitMs, FAST_REJECT_MIN_MS);
          }
          continue;
        }

        const supplementedAt = tx.supplementedAtByPath.get(item.absPath) || 0;
        const itemStartAt = supplementedAt || tx.resolvedAt || tx.startedAt;
        const itemElapsed = now - itemStartAt;
        const itemNewError = supplementedAt
          ? afterSnap.errors.some(err => !tx.supplementBaselineErrors.has(err))
          : newError;

        const likelyRejected = predictLikelyRejected(item, {
          beforeMediaCount: tx.beforeSnap.mediaCount,
          afterErrors: afterSnap.errors,
          source: tx.source,
        });
        const asyncCandidate = isAsyncMediaCandidate(item);
        const exactErrorMatch = nonBlockingErrors.some(err => matchesExpectedRejectionError(item, err));

        let effectiveAsyncWait = tx.asyncSettleMs;
        if (asyncCandidate && tx.lastMediaProgressAt > itemStartAt) {
          effectiveAsyncWait = Math.min(
            ASYNC_MAX_WAIT_MS,
            Math.max(effectiveAsyncWait, (tx.lastMediaProgressAt - itemStartAt) + ASYNC_PROGRESS_GRACE_MS),
          );
        }

        const readyImmediate = exactErrorMatch
          || (tx.source === 'paste' && !supplementedAt && likelyRejected && sinceResolved >= 0)
          || (itemElapsed >= FAST_REJECT_MIN_MS && likelyRejected)
          || (blockingActive && unresolvedSet.has(item.absPath))
          || (itemElapsed >= FAST_REJECT_MIN_MS && itemNewError && !asyncCandidate)
          || (itemElapsed >= FAST_REJECT_MIN_MS && anyError && likelyRejected);

        const readyNonAsync = !asyncCandidate && !item.isDirectory && itemElapsed >= NON_ASYNC_SETTLE_MS;
        const readyDirAfterZip = item.isDirectory
          && (tx.source === 'paste'
            || (!tx.zippingSeen
              ? (elapsed >= NON_ASYNC_SETTLE_MS || (elapsed >= FAST_REJECT_MIN_MS && likelyRejected))
              : (tx.zippingEndedAt > 0 && now - tx.zippingEndedAt >= ZIP_AFTER_END_MS)));

        let readyFinal = false;
        if (isFinal && (!afterSnap.isZipping || elapsed >= ZIP_MAX_WAIT_MS)) {
          if (asyncCandidate && itemElapsed < effectiveAsyncWait) {
            needsMoreWaitMs = Math.max(needsMoreWaitMs, effectiveAsyncWait - itemElapsed);
          } else if (!asyncCandidate && !item.isDirectory && supplementedAt && itemElapsed < NON_ASYNC_SETTLE_MS) {
            needsMoreWaitMs = Math.max(needsMoreWaitMs, NON_ASYNC_SETTLE_MS - itemElapsed);
          } else {
            readyFinal = true;
          }
        }

        if (readyImmediate || readyNonAsync || readyDirAfterZip || readyFinal) {
          toInsert.push(item);
        }
      }

      if (toInsert.length > 0) {
        maybeStripPastedPlainText();
        const freshItems = toInsert.filter(i => !tx.insertedPaths.has(i.absPath));
        const freshPaths = freshItems.map(i => i.absPath);
        if (freshPaths.length > 0) {
          const inserted = appendPathsToComposer(tx.ctx, freshPaths);
          if (inserted > 0) {
            tx.lastInsertAt = Date.now();
            for (const item of freshItems) {
              tx.insertedPaths.add(item.absPath);
              tx.insertedItems.push(item);
            }
            if (!blockingActive) {
              dismissAllNonBlockingNativePrompts();
              refreshFallbackNotice(afterSnap.errors);
            } else {
              releaseLimitModalSuppression();
              restoreSuppressedAlerts(tx);
              restoreSuppressedModals(tx);
            }
          }
        }
        tx.pendingItems = tx.pendingItems.filter(i => !tx.insertedPaths.has(i.absPath));
      }

      if (tx.pendingItems.length === 0 && tx.supplementPendingPaths.size === 0) {
        const needsAsyncTail = tx.allItems.some(isAsyncMediaCandidate);
        if (isFinal && needsMoreWaitMs === 0) {
          cleanup();
        } else if (!needsAsyncTail) {
          schedule(POST_INSERT_ALERT_TAIL_MS, true);
        }
      } else if (isFinal) {
        if (needsMoreWaitMs > 0) {
          schedule(needsMoreWaitMs + 25, true);
        } else if (!afterSnap.isZipping || elapsed >= ZIP_MAX_WAIT_MS) {
          cleanup();
        }
      }
    }

    let debounceId = 0;
    function scheduleDebouncedEvaluate(delayMs = 60) {
      clearTimeout(debounceId);
      debounceId = setTimeout(() => {
        tx.timers.delete(debounceId);
        debounceId = 0;
        evaluate(false);
      }, delayMs);
      tx.timers.add(debounceId);
    }

    function handleDomMutation(fromBody = false) {
      if (tx.finished || removed) return;
      if (checkBlockingUploadLimitModals()) {
        if (!tx.clipboardPending) {
          clearTimeout(debounceId);
          debounceId = 0;
          evaluate(false);
        }
        return;
      }
      if (tx.clipboardPending) {
        suppressMatchingAlertsWhilePending();
        return;
      }

      const alertEntries = findInvalidMediaAlertEntries(tx.ctx);
      const modalEntries = findUploadLimitModalEntries();
      const hasInstantAlert = alertEntries.some(entry =>
        !entry.isBlocking
        && (tx.insertedPaths.size > 0 || tx.pendingItems.some(item => matchesExpectedRejectionError(item, entry.message))));
      const hasInstantModal = modalEntries.some(modal =>
        !modal.isBlocking
        && (tx.insertedPaths.size > 0
          || (modal.reason && tx.pendingItems.some(item => matchesExpectedRejectionError(item, modal.reason)))
          || tx.pendingItems.some(item => predictLikelyRejected(item, {
            beforeMediaCount: tx.beforeSnap.mediaCount,
            afterErrors: modal.reason ? [modal.reason] : [],
            source: tx.source,
          }))));

      if (hasInstantAlert || hasInstantModal) {
        clearTimeout(debounceId);
        debounceId = 0;
        evaluate(false);
        return;
      }

      if (!fromBody) {
        scheduleDebouncedEvaluate(60);
      }
    }

    const observeRoot = tx.ctx.inputBox || tx.ctx.card;
    if (observeRoot && typeof MutationObserver === 'function') {
      tx.observer = new MutationObserver(() => handleDomMutation(false));
      try {
        tx.observer.observe(observeRoot, { childList: true, subtree: true, characterData: true });
      } catch {}
    }

    if (document.body && typeof MutationObserver === 'function') {
      tx.bodyObserver = new MutationObserver(() => handleDomMutation(true));
      try {
        tx.bodyObserver.observe(document.body, { childList: true, subtree: true });
      } catch {}
    }

    activeTransactions.add(tx);
    syncLimitModalSuppression();

    if (expectClipboardLookup) {
      void requestClipboardFilesFromDaemon().then(daemonItems => {
        if (tx.finished || removed) return;
        tx.clipboardPending = false;
        tx.resolvedAt = Date.now();
        const merged = mergeLocalItems(daemonItems, tx.syncItems);
        tx.allItems = merged;
        tx.pendingItems = merged.filter(i => !tx.insertedPaths.has(i.absPath) && !tx.acceptedPaths.has(i.absPath));
        tx.shouldStripPastedPlainText = doesPlainTextMatchFilenames(tx.pastedPlainText, merged);
        if (merged.length === 0) {
          cleanup();
          return;
        }

        const asyncCount = merged.filter(i => !i.isDirectory && isAsyncMediaCandidate(i)).length;
        tx.asyncSettleMs = computeAsyncSettleTimeoutMs(asyncCount);
        maybeStripPastedPlainText();

        tx.nativeHandledItem = matchNativePastedItem(merged, tx.nativeFileHint);
        const snapNow = captureSnapshot(tx.ctx, merged);
        const { accepted: acceptedNow } = diffAcceptedItems(merged, tx.beforeSnap, snapNow, { source: tx.source });
        for (const p of acceptedNow) {
          if (!tx.insertedPaths.has(p)) tx.acceptedPaths.add(p);
        }

        const { candidates, skippedReasons } = selectPasteSupplementItems(merged, {
          nativeHandledItem: tx.nativeHandledItem,
          acceptedPaths: tx.acceptedPaths,
          beforeMediaCount: tx.beforeSnap.mediaCount,
          beforeMediaBytes: tx.beforeSnap.mediaBytes || 0,
        });
        tx.skippedReasons = skippedReasons;

        if (candidates.length > 0 && hasClipboardBinding()) {
          runPasteSupplement(candidates);
        }

        scheduleCheckPoints(tx.asyncSettleMs);
        evaluate(false);
      });
    } else {
      scheduleCheckPoints(tx.asyncSettleMs);
    }

    return tx;
  }

  // ---- Event listeners ----

  function onKeyDownCapture(event) {
    if (removed || !state.supported) return;
    const key = String(event.key || '').toLowerCase();
    if (key === 'v' && event.shiftKey && (event.metaKey || event.ctrlKey)) {
      lastShiftPasteAt = Date.now();
    }
  }

  function onDragOverBubble(event) {
    if (removed || !state.supported) return;
    if (event.defaultPrevented) return;
    if (!hasLocalPathApi()) return;
    const dt = event.dataTransfer;
    if (!dt || hasDataTransferType(dt, MIME_CIDER) || !hasDataTransferType(dt, 'Files')) return;

    const ctx = findTargetComposer(event, { requireInsideCard: true });
    if (!ctx) return;
    if (ctx.imperative && typeof ctx.imperative.agentCanReadLocalPaths === 'function' && !ctx.imperative.agentCanReadLocalPaths()) {
      return;
    }

    event.preventDefault();
    try { dt.dropEffect = 'copy'; } catch {}
  }

  function onDropCapture(event) {
    if (removed || !state.supported) return;
    if (syntheticDropEvents.has(event)) return;
    if (!hasLocalPathApi()) return;
    const dt = event.dataTransfer;
    if (!dt) return;

    const droppedItems = extractLocalItemsFromDataTransfer(dt);
    if (!droppedItems.length) return;

    const ctx = findTargetComposer(event, { requireInsideCard: false });
    if (!ctx) return;
    if (ctx.imperative && typeof ctx.imperative.agentCanReadLocalPaths === 'function' && !ctx.imperative.agentCanReadLocalPaths()) {
      return;
    }

    totalDropsObserved += 1;
    const beforeSnap = captureSnapshot(ctx, droppedItems);
    startTransaction(ctx, droppedItems, beforeSnap, { source: 'drop' });
  }

  function onPasteCapture(event) {
    if (removed || !state.supported) return;
    if (!hasLocalPathApi()) return;
    if (Date.now() - lastShiftPasteAt < 250) return;

    const dt = event.clipboardData;
    if (!dt) return;

    const ctx = findPasteTargetComposer(event);
    if (!ctx) return;
    if (ctx.imperative && typeof ctx.imperative.agentCanReadLocalPaths === 'function' && !ctx.imperative.agentCanReadLocalPaths()) {
      return;
    }

    const syncItems = extractLocalItemsFromDataTransfer(dt);
    const nativeFileHint = extractPrimaryNativePasteFileHint(dt);
    const hasFileKind = Array.from(dt.items || []).some(i => i.kind === 'file') || (dt.files?.length || 0) > 0;
    const plainText = safeGetData(dt, 'text/plain');
    const htmlText = safeGetData(dt, 'text/html');

    const shouldQueryDaemon = hasClipboardBinding() && (
      syncItems.length > 0
      || hasFileKind
      || isPotentialFinderFilenamePaste(plainText, htmlText)
    );

    if (syncItems.length === 0 && !shouldQueryDaemon) return;

    totalPastesObserved += 1;
    const beforeSnap = captureSnapshot(ctx, syncItems);
    startTransaction(ctx, syncItems, beforeSnap, {
      source: 'paste',
      pastedPlainText: plainText,
      expectClipboardLookup: shouldQueryDaemon,
      nativeFileHint,
    });
  }

  window.addEventListener('keydown', onKeyDownCapture, true);
  window.addEventListener('dragover', onDragOverBubble, false);
  window.addEventListener('drop', onDropCapture, true);
  window.addEventListener('paste', onPasteCapture, true);

  window[KEY] = {
    version: VERSION,
    inspect() {
      const visibleCards = getVisibleComposerCards();
      const hasNativeFileInput = visibleCards.some(entry => Boolean(findComposerFileInput(buildComposerContext(entry))));
      return {
        version: VERSION,
        supported: Boolean(state.supported),
        hasLocalPathApi: hasLocalPathApi(),
        hasClipboardBinding: hasClipboardBinding(),
        hasNativeFileInput,
        composerCards: document.querySelectorAll('.surface-composer-card').length,
        activeTransactions: activeTransactions.size,
        totalDropsObserved,
        totalPastesObserved,
        totalInserted,
        totalSupplemented,
        totalDismissedAlerts,
        totalDismissedModals,
        lastInsertedPaths: lastInsertedPaths.slice(),
        lastSupplementedPaths: lastSupplementedPaths.slice(),
        lastNotice: lastNotice ? { ...lastNotice } : null,
      };
    },
    takeRequest(requestId) {
      const req = pendingRequests.get(requestId) || null;
      pendingRequests.delete(requestId);
      return req;
    },
    complete(requestId, result) {
      const resolver = requestResolvers.get(requestId);
      if (resolver) resolver(result);
    },
    update(next) {
      if (next && typeof next === 'object') state = next;
    },
    remove() {
      removed = true;
      for (const tx of Array.from(activeTransactions)) {
        tx.suppressLimitModal = false;
        restoreSuppressedAlerts(tx);
        restoreSuppressedModals(tx);
        for (const id of tx.timers) clearTimeout(id);
        tx.timers.clear();
        try { tx.observer?.disconnect(); } catch {}
        try { tx.bodyObserver?.disconnect(); } catch {}
        tx.finished = true;
      }
      activeTransactions.clear();
      for (const id of focusTimers) clearTimeout(id);
      focusTimers.clear();
      syncLimitModalSuppression();
      limitModalStyleEl?.remove?.();
      for (const resolver of Array.from(requestResolvers.values())) {
        try { resolver({ ok: false, items: [] }); } catch {}
      }
      pendingRequests.clear();
      requestResolvers.clear();
      notice.remove();
      window.removeEventListener('keydown', onKeyDownCapture, true);
      window.removeEventListener('dragover', onDragOverBubble, false);
      window.removeEventListener('drop', onDropCapture, true);
      window.removeEventListener('paste', onPasteCapture, true);
      delete window[KEY];
    },
  };
})();
