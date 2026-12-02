(() => {
  const KEY = '__antigravityMediaPreviewV1';
  const BINDING = '__antigravityMediaPreviewRequestV1';
  const VERSION = '1.0.0';
  const BUILD = '1.0.0-1';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.build === BUILD) return;
  window[KEY]?.remove();

  const STYLE_ID = 'ag-media-preview-global-style-v1';
  const OVERLAY_ATTR = 'data-ag-media-preview-root';
  const HOST_CLASS = 'ag-mp-host';
  const DEFAULT_REQUEST_TIMEOUT_MS = 20000;
  const PROXY_REQUEST_TIMEOUT_MS = 240000;

  const SIZE_LIMIT_RE = /File exceeds the \d+(?:\.\d+)?\s*[KMGT]?B display limit/i;
  const NO_PREVIEW_RE = /Preview is not available for this file type/i;
  const NOT_FOUND_RE = /File not found|This chat's environment is paused/i;

  const MEDIA_EXT_KIND = {
    '.mp4': 'video',
    '.mov': 'video',
    '.m4v': 'video',
    '.webm': 'video',
    '.ogv': 'video',
    '.3gp': 'video',
    '.mkv': 'video',
    '.avi': 'video',
    '.flv': 'video',
    '.wmv': 'video',
    '.ts': 'video',
    '.mts': 'video',
    '.m2ts': 'video',
    '.mp3': 'audio',
    '.wav': 'audio',
    '.m4a': 'audio',
    '.aac': 'audio',
    '.ogg': 'audio',
    '.oga': 'audio',
    '.opus': 'audio',
    '.flac': 'audio',
    '.aiff': 'audio',
    '.aif': 'audio',
    '.caf': 'audio',
    '.wma': 'audio',
    '.amr': 'audio',
    '.png': 'image',
    '.jpg': 'image',
    '.jpeg': 'image',
    '.webp': 'image',
    '.gif': 'image',
    '.bmp': 'image',
    '.ico': 'image',
    '.avif': 'image',
    '.svg': 'image',
    '.heic': 'image',
    '.heif': 'image',
    '.tif': 'image',
    '.tiff': 'image',
    '.pdf': 'pdf',
  };

  let state = {
    supported: true,
    message: '',
    capabilities: { ffmpeg: false, ffprobe: false, sips: false, afconvert: false },
  };
  let removed = false;
  let scheduled = 0;
  let visibilityTimer = 0;

  const activePanels = new Map(); // bodyEl -> PanelRecord
  const pendingRequests = new Map();
  const requestResolvers = new Map();
  const boundRefreshHeaders = new WeakSet();

  // ---- Icons ----

  const iconOpen = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/></svg>';
  const iconFolder = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
  const iconRefresh = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
  const iconWand = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 4-1 2-2 1 2 1 1 2 1-2 2-1-2-1-1-2Z"/><path d="M3 21 14 10"/><path d="m12 8 4 4"/></svg>';
  const iconMusic = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
  const iconMinus = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>';
  const iconPlus = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
  const iconFit = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/></svg>';
  const iconGrid = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8"/><rect x="13" y="13" width="8" height="8"/><rect x="13" y="3" width="8" height="8" opacity="0.25"/><rect x="3" y="13" width="8" height="8" opacity="0.25"/></svg>';

  // ---- Helpers ----

  function makeUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
    return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
  }

  function isSshRemote() {
    try {
      return window.sshRemote?.kind === 'ssh';
    } catch {
      return false;
    }
  }

  function trimTrailingSlashes(fsPath) {
    if (fsPath === '/') return '/';
    return fsPath.replace(/\/+$/, '') || '/';
  }

  function decodeLocalPath(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s || s.includes('\0')) return '';

    if (/^file:\/\//i.test(s)) {
      try {
        const u = new URL(s);
        if (u.protocol !== 'file:') return '';
        if (u.hostname && u.hostname.toLowerCase() !== 'localhost') return '';
        const decoded = decodeURIComponent(u.pathname);
        if (!decoded || !decoded.startsWith('/') || decoded.includes('\0')) return '';
        const norm = trimTrailingSlashes(decoded);
        return norm.startsWith('/google/src/') ? '' : norm;
      } catch {
        return '';
      }
    }

    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return '';
    if (!s.startsWith('/')) return '';
    const norm = trimTrailingSlashes(s);
    return norm.startsWith('/google/src/') ? '' : norm;
  }

  function extOfPath(fsPath) {
    const clean = fsPath.split(/[?#]/)[0];
    const slash = clean.lastIndexOf('/');
    const dot = clean.lastIndexOf('.');
    if (dot <= slash) return '';
    return clean.slice(dot).toLowerCase();
  }

  function basenameOfPath(fsPath) {
    const clean = fsPath.split(/[?#]/)[0];
    const slash = clean.lastIndexOf('/');
    return slash >= 0 ? clean.slice(slash + 1) : clean;
  }

  function classifyMedia(fsPath, triggerReason) {
    const ext = extOfPath(fsPath);
    if (!ext || !Object.prototype.hasOwnProperty.call(MEDIA_EXT_KIND, ext)) return null;
    // Never mistake a >20MB TypeScript source file for an MPEG-TS transport stream unless native flagged binary-file-no-preview.
    if (ext === '.ts' && triggerReason !== 'unsupported-type') return null;
    return {
      ext,
      kind: MEDIA_EXT_KIND[ext],
      basename: basenameOfPath(fsPath),
    };
  }

  function formatBytes(bytes) {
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

  function formatDuration(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
    const total = Math.round(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function isZeroCssSize(value) {
    if (typeof value !== 'string') return false;
    const clean = value.trim().toLowerCase();
    return clean === '0' || clean === '0px' || clean === '0%';
  }

  function isElementVisible(el) {
    if (!el || el.isConnected === false) return false;
    let cur = el;
    for (let i = 0; cur && cur !== document.documentElement && i < 64; i++, cur = cur.parentElement) {
      if (cur.hidden || cur.inert) return false;
      if (cur.getAttribute?.('aria-hidden') === 'true') return false;
      const st = cur.style;
      if (st) {
        if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse' || st.opacity === '0') return false;
        if ((isZeroCssSize(st.width) || isZeroCssSize(st.height)) && st.overflow !== 'visible') return false;
      }
      if (typeof getComputedStyle === 'function') {
        try {
          const cs = getComputedStyle(cur);
          if (cs) {
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || cs.opacity === '0') return false;
            const clipsX = cs.overflow === 'hidden' || cs.overflow === 'clip' || cs.overflowX === 'hidden' || cs.overflowX === 'clip';
            const clipsY = cs.overflow === 'hidden' || cs.overflow === 'clip' || cs.overflowY === 'hidden' || cs.overflowY === 'clip';
            if ((clipsX || clipsY) && typeof cur.getBoundingClientRect === 'function') {
              const r = cur.getBoundingClientRect();
              if (r && ((clipsX && r.width <= 1) || (clipsY && r.height <= 1))) return false;
            }
          }
        } catch {}
      }
    }
    if (typeof el.getBoundingClientRect === 'function') {
      try {
        const rect = el.getBoundingClientRect();
        if (rect && (rect.width <= 1 || rect.height <= 1)) return false;
      } catch {}
    }
    return true;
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

  function resolveFilePathFromHeaderAndBody(header, body) {
    if (header) {
      const uriNodes = header.querySelectorAll?.('[data-uri]') || [];
      for (let i = uriNodes.length - 1; i >= 0; i--) {
        const raw = uriNodes[i].getAttribute?.('data-uri') || '';
        const decoded = decodeLocalPath(raw);
        if (decoded) return decoded;
      }
    }
    if (body) {
      let fiber = currentFiber(body);
      for (let i = 0; fiber && i < 20; i++, fiber = fiber.return) {
        const p = fiber.memoizedProps;
        if (p && typeof p.fileUri === 'string') {
          const decoded = decodeLocalPath(p.fileUri);
          if (decoded) return decoded;
        }
      }
    }
    return '';
  }

  function collectNativeBodyText(body) {
    if (!body) return '';
    const chunks = [];
    const children = body.children || [];
    for (const child of children) {
      if (child.getAttribute?.(OVERLAY_ATTR) === 'true') continue;
      chunks.push(child.textContent || '');
    }
    return chunks.join('\n');
  }

  function detectNativeFallbackTrigger(body) {
    if (!body) return null;
    const noPreview = body.querySelector?.('[data-testid="binary-file-no-preview"]');
    if (noPreview && !noPreview.closest?.(`[${OVERLAY_ATTR}]`)) {
      return { reason: 'unsupported-type' };
    }
    const text = collectNativeBodyText(body);
    if (!text) return null;
    if (NOT_FOUND_RE.test(text)) return null;
    if (SIZE_LIMIT_RE.test(text)) return { reason: 'size-limit' };
    if (NO_PREVIEW_RE.test(text)) return { reason: 'unsupported-type' };
    return null;
  }

  function findFileViewerPairs() {
    const pairs = [];
    const seenBodies = new Set();
    const headers = document.querySelectorAll?.('[aria-label="File Viewer header"], .group\\/file-row') || [];
    for (const header of headers) {
      if (header.isConnected === false) continue;
      if (header.querySelector?.('video')) continue;
      const body = header.nextElementSibling;
      if (!body || seenBodies.has(body)) continue;
      seenBodies.add(body);
      pairs.push({ header, body });
    }
    return pairs;
  }

  // ---- Global Styles ----

  const globalStyle = document.createElement('style');
  globalStyle.id = STYLE_ID;
  globalStyle.textContent = `
    .${HOST_CLASS} {
      position: relative !important;
    }
    [${OVERLAY_ATTR}="true"] {
      position: absolute;
      inset: 0;
      z-index: 12;
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      background: var(--background, #ffffff);
      color: var(--foreground, #1f2328);
      font: 13px/1.45 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      overflow: hidden;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-stage {
      position: relative;
      flex: 1 1 auto;
      min-width: 0;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: var(--background, #ffffff);
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-stage.ag-mp-stage-video {
      background: #000000;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-stage.ag-mp-stage-image {
      user-select: none;
      touch-action: none;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-stage.ag-mp-bg-checker {
      background-color: #eceef2;
      background-image:
        linear-gradient(45deg, rgba(0, 0, 0, 0.08) 25%, transparent 25%),
        linear-gradient(-45deg, rgba(0, 0, 0, 0.08) 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, rgba(0, 0, 0, 0.08) 75%),
        linear-gradient(-45deg, transparent 75%, rgba(0, 0, 0, 0.08) 75%);
      background-size: 16px 16px;
      background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-stage.ag-mp-bg-dark {
      background: #14161a;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-stage.ag-mp-bg-light {
      background: #f8f9fb;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-video {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
      outline: none;
      background: #000000;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-img-wrap {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      cursor: zoom-in;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-img-wrap.ag-mp-pannable {
      cursor: grab;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-img-wrap.ag-mp-panning {
      cursor: grabbing;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-img {
      display: block;
      max-width: none;
      max-height: none;
      transform-origin: center center;
      will-change: transform;
      pointer-events: none;
      image-rendering: auto;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-img.ag-mp-fit {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-pdf-frame {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: #525659;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-audio-card {
      width: min(460px, calc(100% - 40px));
      padding: 24px 22px;
      border-radius: 14px;
      border: 1px solid var(--border, color-mix(in srgb, currentColor 14%, transparent));
      background: var(--secondary, color-mix(in srgb, currentColor 4%, transparent));
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
      text-align: center;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-audio-icon {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: color-mix(in srgb, var(--primary, #2563eb) 12%, transparent);
      color: var(--primary, #2563eb);
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-audio-icon svg {
      width: 22px;
      height: 22px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-audio-title {
      max-width: 100%;
      font-weight: 600;
      font-size: 13.5px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-audio-sub {
      font-size: 12px;
      color: var(--muted-foreground, color-mix(in srgb, currentColor 62%, transparent));
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-audio {
      width: 100%;
      margin-top: 4px;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-center-card {
      max-width: min(440px, calc(100% - 40px));
      padding: 20px 22px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      text-align: center;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-spinner {
      width: 26px;
      height: 26px;
      border-radius: 999px;
      border: 2.5px solid color-mix(in srgb, currentColor 18%, transparent);
      border-top-color: var(--primary, #2563eb);
      animation: ag-mp-spin 0.8s linear infinite;
    }
    @keyframes ag-mp-spin {
      to { transform: rotate(360deg); }
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-center-title {
      font-weight: 600;
      font-size: 13.5px;
      margin: 0;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-center-desc {
      margin: 0;
      font-size: 12px;
      color: var(--muted-foreground, color-mix(in srgb, currentColor 65%, transparent));
      line-height: 1.5;
      overflow-wrap: anywhere;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-center-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      margin-top: 6px;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-bar {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 34px;
      padding: 4px 10px;
      border-top: 1px solid var(--border, color-mix(in srgb, currentColor 12%, transparent));
      background: var(--background, #ffffff);
      color: var(--muted-foreground, color-mix(in srgb, currentColor 70%, transparent));
      font-size: 11.5px;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-bar-left {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      overflow: hidden;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-badge {
      flex: 0 0 auto;
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1;
      padding: 3px 6px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--primary, #2563eb) 12%, transparent);
      color: var(--primary, #2563eb);
      white-space: nowrap;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-badge[data-proxy="true"] {
      background: color-mix(in srgb, #f59e0b 16%, transparent);
      color: color-mix(in srgb, #d97706 78%, var(--foreground, #b45309));
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-meta {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-bar-right {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-btn {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 24px;
      padding: 0 8px;
      border-radius: 6px;
      border: 1px solid var(--border, color-mix(in srgb, currentColor 16%, transparent));
      background: transparent;
      color: var(--foreground, inherit);
      font: inherit;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 120ms ease, opacity 120ms ease;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-btn:hover:not(:disabled) {
      background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-btn:disabled {
      opacity: 0.45;
      cursor: default;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-btn-icon {
      padding: 0 5px;
      min-width: 24px;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-btn svg {
      width: 13px;
      height: 13px;
      display: block;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-zoom-label {
      min-width: 38px;
      text-align: center;
      font-variant-numeric: tabular-nums;
      color: var(--foreground, inherit);
      font-weight: 500;
    }
    [${OVERLAY_ATTR}="true"] .ag-mp-sep {
      width: 1px;
      height: 14px;
      margin: 0 2px;
      background: var(--border, color-mix(in srgb, currentColor 14%, transparent));
    }
  `;

  function ensureGlobalStyle() {
    if (!globalStyle.isConnected && document.head) document.head.append(globalStyle);
  }

  // ---- Floating Notice (Shadow DOM isolated) ----

  function createNoticeController() {
    if (typeof document?.createElement !== 'function') {
      return { show() {}, hide() {}, remove() {} };
    }
    const host = document.createElement('ag-media-preview-notice');
    host.setAttribute('data-ag-media-preview-notice', 'true');
    if (host.style) {
      host.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(420px,calc(100vw - 40px));display:none';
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
        }
        .body { min-width: 0; flex: 1 1 auto; }
        .title { margin: 0; font-weight: 550; font-size: 12.5px; }
        .detail { margin: 2px 0 0; font-size: 12px; opacity: 0.72; overflow-wrap: anywhere; }
        .detail[hidden] { display: none; }
        button {
          font: inherit; color: inherit; background: none; border: 0;
          cursor: pointer; opacity: 0.55; font-size: 17px; padding: 0; line-height: 1;
        }
        button:hover { opacity: 1; }
      `;
      root.append(style);
    }
    const box = document.createElement('div');
    box.className = 'box';
    box.setAttribute('role', 'status');
    const body = document.createElement('div');
    body.className = 'body';
    const titleEl = document.createElement('p');
    titleEl.className = 'title';
    const detailEl = document.createElement('p');
    detailEl.className = 'detail';
    body.append(titleEl, detailEl);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '关闭媒体预览提示');
    let timer = 0;
    const hide = () => {
      if (host.style) host.style.display = 'none';
      clearTimeout(timer);
    };
    closeBtn.onclick = hide;
    box.append(body, closeBtn);
    root.append(box);

    return {
      show(title, detail = '', duration = 2600) {
        if (removed || !title) return;
        if (!host.isConnected && document.body) document.body.append(host);
        titleEl.textContent = title;
        if (detail) {
          detailEl.textContent = detail;
          detailEl.hidden = false;
        } else {
          detailEl.textContent = '';
          detailEl.hidden = true;
        }
        if (host.style) host.style.display = 'block';
        clearTimeout(timer);
        timer = setTimeout(hide, duration);
      },
      hide,
      remove() {
        clearTimeout(timer);
        host.remove();
      },
    };
  }

  const notice = createNoticeController();

  // ---- CDP Binding Bridge ----

  function sendRequest(payload, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS) {
    const bindFn = typeof window[BINDING] === 'function' ? window[BINDING] : null;
    if (!bindFn) return Promise.resolve({ ok: false, offline: true, error: '后台服务未连接' });

    const requestId = makeUuid();
    const request = { ...payload, requestId };
    pendingRequests.set(requestId, request);

    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve({ ok: false, error: '媒体预览准备超时，请重试或用系统默认应用打开' });
      }, timeoutMs);

      requestResolvers.set(requestId, result => {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve(result || { ok: false, error: '未知响应' });
      });

      try {
        bindFn(requestId);
      } catch {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve({ ok: false, error: '无法连接插件后台服务' });
      }
    });
  }

  function makeBtn(label, { icon = '', title = '', iconOnly = false, onClick = null } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = iconOnly ? 'ag-mp-btn ag-mp-btn-icon' : 'ag-mp-btn';
    if (title || label) {
      btn.title = title || label;
      btn.setAttribute('aria-label', title || label);
    }
    if (icon) {
      const span = document.createElement('span');
      span.innerHTML = icon;
      btn.append(span);
    }
    if (!iconOnly && label) {
      const text = document.createElement('span');
      text.textContent = label;
      btn.append(text);
    }
    if (onClick) {
      btn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        onClick(ev);
      });
    }
    return btn;
  }

  function buildMetaSummary(info) {
    const parts = [];
    const sizeText = formatBytes(info.size);
    if (sizeText) parts.push(sizeText);
    const meta = info.meta;

    if (info.kind === 'video') {
      if (meta?.width && meta?.height) parts.push(`${meta.width}×${meta.height}`);
      if (meta?.duration) parts.push(formatDuration(meta.duration));
      const codecs = [
        meta?.videoCodec ? meta.videoCodec.toUpperCase() : '',
        meta?.audioCodec ? meta.audioCodec.toUpperCase() : '',
      ].filter(Boolean);
      if (codecs.length) parts.push(codecs.join(' / '));
    } else if (info.kind === 'audio') {
      if (meta?.duration) parts.push(formatDuration(meta.duration));
      if (meta?.sampleRate) parts.push(`${Math.round(meta.sampleRate / 100) / 10} kHz`);
      if (meta?.channels) parts.push(meta.channels === 1 ? '单声道' : meta.channels === 2 ? '立体声' : `${meta.channels}ch`);
      if (meta?.audioCodec) parts.push(meta.audioCodec.toUpperCase());
    } else if (info.kind === 'image') {
      if (info.label) parts.push(info.label);
    } else if (info.kind === 'pdf') {
      parts.push('PDF');
    }
    return parts.join(' · ');
  }

  // ---- Panel Lifecycle & Rendering ----

  function stopPanelMedia(rec) {
    if (!rec) return;
    if (rec.mediaCleanup) {
      try { rec.mediaCleanup(); } catch {}
      rec.mediaCleanup = null;
    }
    if (rec.mediaEl) {
      try {
        if (typeof rec.mediaEl.pause === 'function') rec.mediaEl.pause();
        if (typeof rec.mediaEl.removeAttribute === 'function') rec.mediaEl.removeAttribute('src');
        if (typeof rec.mediaEl.load === 'function') rec.mediaEl.load();
      } catch {}
      rec.mediaEl = null;
    }
  }

  function revokePanelToken(rec, { cancel = false } = {}) {
    if (!rec) return;
    const token = rec.token;
    const cancelPath = cancel ? rec.path : '';
    rec.token = '';
    if (token || cancelPath) {
      void sendRequest({ action: 'revoke', token, cancelPath }, 4000);
    }
  }

  function destroyPanel(body) {
    const rec = activePanels.get(body);
    if (!rec) return;
    rec.gen += 1;
    stopPanelMedia(rec);
    revokePanelToken(rec, { cancel: rec.loading });
    try { rec.overlay?.remove(); } catch {}
    try { body.classList?.remove(HOST_CLASS); } catch {}
    activePanels.delete(body);
    updateVisibilityWatchdog();
  }

  function renderLoadingState(rec, title, desc) {
    stopPanelMedia(rec);
    rec.stage.className = 'ag-mp-stage';
    rec.stage.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'ag-mp-center-card';
    const spinner = document.createElement('div');
    spinner.className = 'ag-mp-spinner';
    const h = document.createElement('p');
    h.className = 'ag-mp-center-title';
    h.textContent = title;
    const p = document.createElement('p');
    p.className = 'ag-mp-center-desc';
    p.textContent = desc;

    const actions = document.createElement('div');
    actions.className = 'ag-mp-center-actions';
    actions.append(
      makeBtn('用默认应用打开', { icon: iconOpen, onClick: () => void triggerSystemAction(rec.path, 'open') }),
      makeBtn('Reveal in Finder', { icon: iconFolder, onClick: () => void triggerSystemAction(rec.path, 'reveal') }),
    );
    card.append(spinner, h, p, actions);
    rec.stage.append(card);

    rec.badge.textContent = '准备中';
    rec.badge.setAttribute('data-proxy', 'false');
    rec.metaEl.textContent = rec.media.basename;
    rec.barRight.innerHTML = '';
    rec.barRight.append(
      makeBtn('打开', { icon: iconOpen, title: '用系统默认应用打开', onClick: () => void triggerSystemAction(rec.path, 'open') }),
      makeBtn('访达', { icon: iconFolder, title: 'Reveal in Finder', onClick: () => void triggerSystemAction(rec.path, 'reveal') }),
    );
  }

  function renderErrorState(rec, errorText, { canRetryProxy = false, canForceTranscode = false } = {}) {
    stopPanelMedia(rec);
    rec.stage.className = 'ag-mp-stage';
    rec.stage.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'ag-mp-center-card';
    const h = document.createElement('p');
    h.className = 'ag-mp-center-title';
    h.textContent = '无法直接内联预览此媒体文件';
    const p = document.createElement('p');
    p.className = 'ag-mp-center-desc';
    p.textContent = errorText || '格式或编码不受当前播放器支持，可尝试兼容代理或使用系统默认应用打开。';

    const actions = document.createElement('div');
    actions.className = 'ag-mp-center-actions';
    if (canRetryProxy) {
      actions.append(makeBtn('生成兼容预览', {
        icon: iconWand,
        onClick: () => void loadPanelMedia(rec, { preferProxy: true, forceTranscode: canForceTranscode }),
      }));
    }
    actions.append(
      makeBtn('用默认应用打开', { icon: iconOpen, onClick: () => void triggerSystemAction(rec.path, 'open') }),
      makeBtn('Reveal in Finder', { icon: iconFolder, onClick: () => void triggerSystemAction(rec.path, 'reveal') }),
      makeBtn('重试', { icon: iconRefresh, onClick: () => void loadPanelMedia(rec, {}) }),
    );

    card.append(h, p, actions);
    rec.stage.append(card);

    rec.badge.textContent = '预览失败';
    rec.badge.setAttribute('data-proxy', 'true');
    rec.metaEl.textContent = rec.media.basename;
    rec.barRight.innerHTML = '';
    rec.barRight.append(
      makeBtn('打开', { icon: iconOpen, title: '用系统默认应用打开', onClick: () => void triggerSystemAction(rec.path, 'open') }),
      makeBtn('访达', { icon: iconFolder, title: 'Reveal in Finder', onClick: () => void triggerSystemAction(rec.path, 'reveal') }),
    );
  }

  function mountVideoPreview(rec, info, gen) {
    rec.stage.className = 'ag-mp-stage ag-mp-stage-video';
    rec.stage.innerHTML = '';

    const video = document.createElement('video');
    video.className = 'ag-mp-video';
    video.setAttribute('data-testid', 'ag-media-preview-video');
    video.setAttribute('controls', '');
    video.setAttribute('playsinline', '');
    video.controls = true;
    const visibleNow = isElementVisible(rec.body);
    if (visibleNow) {
      video.setAttribute('autoplay', '');
      video.autoplay = true;
    } else {
      video.autoplay = false;
    }
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.tabIndex = 0;
    video.src = info.url;

    const onLoadedMetadata = () => {
      if (removed || rec.gen !== gen) return;
      if (!info.meta?.width && video.videoWidth && video.videoHeight) {
        const parts = [formatBytes(info.size), `${video.videoWidth}×${video.videoHeight}`, formatDuration(video.duration)].filter(Boolean);
        rec.metaEl.textContent = parts.join(' · ');
      }
      // Video track exists in ffprobe, yet Chromium decoded zero video dimensions -> black screen fallback.
      if (info.meta?.hasVideo && video.videoWidth === 0 && !info.isProxy && info.canProxy && rec.fallbackStep < 2) {
        rec.fallbackStep = 2;
        notice.show('视频轨不支持原生硬解，正在生成 H.264 兼容预览…', info.basename, 3200);
        void loadPanelMedia(rec, { preferProxy: true, forceTranscode: true });
      }
    };

    const onError = () => {
      if (removed || rec.gen !== gen) return;
      if (!info.isProxy && info.canProxy && rec.fallbackStep < 1) {
        rec.fallbackStep = 1;
        notice.show('原生直通播放失败，正在自动生成兼容预览…', info.basename, 3200);
        void loadPanelMedia(rec, { preferProxy: true, forceTranscode: false });
        return;
      }
      if (info.isProxy && info.proxyProfile !== 'video-h264-v1' && info.canProxy && rec.fallbackStep < 2) {
        rec.fallbackStep = 2;
        notice.show('正在转为通用 H.264 兼容预览…', info.basename, 3200);
        void loadPanelMedia(rec, { preferProxy: true, forceTranscode: true });
        return;
      }
      const code = video.error?.code;
      const reason = code === 4
        ? '浏览器解码器不支持此视频编码格式'
        : code === 3
          ? '视频解码失败，文件编码可能不兼容或已损坏'
          : '无法加载本地视频流';
      renderErrorState(rec, reason, {
        canRetryProxy: info.canProxy && rec.fallbackStep < 2,
        canForceTranscode: true,
      });
    };

    const onPlay = () => updateVisibilityWatchdog();
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('error', onError);
    video.addEventListener('play', onPlay);

    rec.mediaEl = video;
    rec.mediaCleanup = () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('error', onError);
      video.removeEventListener('play', onPlay);
    };

    rec.stage.append(video);

    rec.badge.textContent = info.isProxy
      ? (info.proxyProfile === 'video-remux-v1' ? '极速重封装' : 'H.264 代理')
      : '流式直通';
    rec.badge.setAttribute('data-proxy', info.isProxy ? 'true' : 'false');
    rec.metaEl.textContent = buildMetaSummary(info) || info.basename;

    rec.barRight.innerHTML = '';
    if (!info.isProxy && info.canProxy) {
      rec.barRight.append(makeBtn('兼容代理', {
        icon: iconWand,
        title: '若遇到无声或卡顿，生成兼容 MP4 代理播放（不改动原文件）',
        onClick: () => void loadPanelMedia(rec, { preferProxy: true, forceTranscode: false }),
      }));
    } else if (info.isProxy && info.proxyProfile === 'video-remux-v1' && info.canProxy) {
      rec.barRight.append(makeBtn('转码 H.264', {
        icon: iconWand,
        title: '使用 H.264 兼容转码播放（不改动原文件）',
        onClick: () => void loadPanelMedia(rec, { preferProxy: true, forceTranscode: true }),
      }));
    }
    rec.barRight.append(
      makeBtn('打开', { icon: iconOpen, title: '用系统默认播放器打开', onClick: () => void triggerSystemAction(rec.path, 'open') }),
      makeBtn('访达', { icon: iconFolder, title: 'Reveal in Finder', onClick: () => void triggerSystemAction(rec.path, 'reveal') }),
      makeBtn('刷新', { icon: iconRefresh, iconOnly: true, title: '重新加载文件', onClick: () => void loadPanelMedia(rec, {}) }),
    );
    updateVisibilityWatchdog();
  }

  function mountAudioPreview(rec, info, gen) {
    rec.stage.className = 'ag-mp-stage';
    rec.stage.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'ag-mp-audio-card';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'ag-mp-audio-icon';
    iconWrap.innerHTML = iconMusic;

    const title = document.createElement('div');
    title.className = 'ag-mp-audio-title';
    title.textContent = info.basename;
    title.title = info.basename;

    const sub = document.createElement('div');
    sub.className = 'ag-mp-audio-sub';
    sub.textContent = buildMetaSummary(info) || info.label;

    const audio = document.createElement('audio');
    audio.className = 'ag-mp-audio';
    audio.setAttribute('data-testid', 'ag-media-preview-audio');
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = info.url;

    const onLoadedMetadata = () => {
      if (removed || rec.gen !== gen) return;
      if (!info.meta?.duration && Number.isFinite(audio.duration) && audio.duration > 0) {
        const parts = [formatBytes(info.size), formatDuration(audio.duration), info.label].filter(Boolean);
        sub.textContent = parts.join(' · ');
        rec.metaEl.textContent = parts.join(' · ');
      }
    };

    const onError = () => {
      if (removed || rec.gen !== gen) return;
      if (!info.isProxy && info.canProxy && rec.fallbackStep < 1) {
        rec.fallbackStep = 1;
        notice.show('音频原生播放失败，正在自动转为 AAC 预览…', info.basename, 3000);
        void loadPanelMedia(rec, { preferProxy: true });
        return;
      }
      renderErrorState(rec, '浏览器无法解码该音频格式，请尝试用系统默认应用打开。');
    };

    const onPlay = () => updateVisibilityWatchdog();
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('error', onError);
    audio.addEventListener('play', onPlay);

    rec.mediaEl = audio;
    rec.mediaCleanup = () => {
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('play', onPlay);
    };

    card.append(iconWrap, title, sub, audio);
    rec.stage.append(card);

    rec.badge.textContent = info.isProxy ? 'AAC 代理' : '流式音频';
    rec.badge.setAttribute('data-proxy', info.isProxy ? 'true' : 'false');
    rec.metaEl.textContent = buildMetaSummary(info) || info.basename;

    rec.barRight.innerHTML = '';
    rec.barRight.append(
      makeBtn('打开', { icon: iconOpen, title: '用系统默认应用打开', onClick: () => void triggerSystemAction(rec.path, 'open') }),
      makeBtn('访达', { icon: iconFolder, title: 'Reveal in Finder', onClick: () => void triggerSystemAction(rec.path, 'reveal') }),
      makeBtn('刷新', { icon: iconRefresh, iconOnly: true, title: '重新加载文件', onClick: () => void loadPanelMedia(rec, {}) }),
    );
    updateVisibilityWatchdog();
  }

  function mountImagePreview(rec, info, gen) {
    const bgModes = ['ag-mp-bg-checker', 'ag-mp-bg-dark', 'ag-mp-bg-light'];
    let bgIdx = 0;
    let fitMode = true;
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let panStartX = 0;
    let panStartY = 0;

    rec.stage.className = `ag-mp-stage ag-mp-stage-image ${bgModes[bgIdx]}`;
    rec.stage.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'ag-mp-img-wrap';

    const img = document.createElement('img');
    img.className = 'ag-mp-img ag-mp-fit';
    img.setAttribute('data-testid', 'ag-media-preview-image');
    img.alt = info.basename;
    img.draggable = false;
    img.src = info.url;

    const zoomLabel = document.createElement('span');
    zoomLabel.className = 'ag-mp-zoom-label';
    zoomLabel.textContent = '适应';

    const updateMetaText = () => {
      const parts = [];
      if (img.naturalWidth && img.naturalHeight) parts.push(`${img.naturalWidth}×${img.naturalHeight}`);
      const sizeText = formatBytes(info.size);
      if (sizeText) parts.push(sizeText);
      if (info.label) parts.push(info.label);
      rec.metaEl.textContent = parts.join(' · ') || info.basename;
    };

    const applyTransform = () => {
      if (fitMode) {
        img.classList.add('ag-mp-fit');
        img.style.transform = '';
        wrap.classList.remove('ag-mp-pannable', 'ag-mp-panning');
        zoomLabel.textContent = '适应';
      } else {
        img.classList.remove('ag-mp-fit');
        img.style.transform = `translate(${Math.round(panX)}px, ${Math.round(panY)}px) scale(${zoom})`;
        wrap.classList.add('ag-mp-pannable');
        zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
      }
    };

    const setScale = (nextZoom) => {
      fitMode = false;
      zoom = Math.max(0.1, Math.min(8, Math.round(nextZoom * 100) / 100));
      applyTransform();
    };

    const resetFit = () => {
      fitMode = true;
      zoom = 1;
      panX = 0;
      panY = 0;
      applyTransform();
    };

    const onWheel = ev => {
      ev.preventDefault();
      if (fitMode) {
        const rect = img.getBoundingClientRect?.();
        const baseScale = rect && img.naturalWidth > 0 ? rect.width / img.naturalWidth : 1;
        zoom = Math.max(0.1, Math.min(8, baseScale));
        panX = 0;
        panY = 0;
      }
      const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
      setScale(zoom * factor);
    };

    const onDblClick = ev => {
      ev.preventDefault();
      if (fitMode) {
        panX = 0;
        panY = 0;
        setScale(1);
      } else {
        resetFit();
      }
    };

    const onPointerDown = ev => {
      if (fitMode || ev.button !== 0) return;
      dragging = true;
      dragStartX = ev.clientX;
      dragStartY = ev.clientY;
      panStartX = panX;
      panStartY = panY;
      wrap.classList.add('ag-mp-panning');
      wrap.setPointerCapture?.(ev.pointerId);
    };

    const onPointerMove = ev => {
      if (!dragging) return;
      panX = panStartX + (ev.clientX - dragStartX);
      panY = panStartY + (ev.clientY - dragStartY);
      applyTransform();
    };

    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      wrap.classList.remove('ag-mp-panning');
    };

    const onLoad = () => {
      if (removed || rec.gen !== gen) return;
      updateMetaText();
    };

    const onError = () => {
      if (removed || rec.gen !== gen) return;
      if (!info.isProxy && info.canProxy && rec.fallbackStep < 1) {
        rec.fallbackStep = 1;
        void loadPanelMedia(rec, { preferProxy: true });
        return;
      }
      renderErrorState(rec, '浏览器无法解码此图片文件，请点击使用系统默认应用打开。');
    };

    wrap.addEventListener('wheel', onWheel, { passive: false });
    wrap.addEventListener('dblclick', onDblClick);
    wrap.addEventListener('pointerdown', onPointerDown);
    wrap.addEventListener('pointermove', onPointerMove);
    wrap.addEventListener('pointerup', onPointerUp);
    wrap.addEventListener('pointercancel', onPointerUp);
    img.addEventListener('load', onLoad);
    img.addEventListener('error', onError);

    rec.mediaCleanup = () => {
      wrap.removeEventListener('wheel', onWheel);
      wrap.removeEventListener('dblclick', onDblClick);
      wrap.removeEventListener('pointerdown', onPointerDown);
      wrap.removeEventListener('pointermove', onPointerMove);
      wrap.removeEventListener('pointerup', onPointerUp);
      wrap.removeEventListener('pointercancel', onPointerUp);
      img.removeEventListener('load', onLoad);
      img.removeEventListener('error', onError);
    };

    wrap.append(img);
    rec.stage.append(wrap);

    rec.badge.textContent = info.isProxy ? 'PNG 代理' : '大图预览';
    rec.badge.setAttribute('data-proxy', info.isProxy ? 'true' : 'false');
    updateMetaText();

    const sep = () => {
      const s = document.createElement('span');
      s.className = 'ag-mp-sep';
      return s;
    };

    rec.barRight.innerHTML = '';
    rec.barRight.append(
      makeBtn('缩小', {
        icon: iconMinus,
        iconOnly: true,
        title: '缩小图片',
        onClick: () => setScale((fitMode ? 1 : zoom) / 1.25),
      }),
      zoomLabel,
      makeBtn('放大', {
        icon: iconPlus,
        iconOnly: true,
        title: '放大图片',
        onClick: () => setScale((fitMode ? 1 : zoom) * 1.25),
      }),
      makeBtn('适应', { icon: iconFit, iconOnly: true, title: '适应窗口', onClick: resetFit }),
      makeBtn('1:1', {
        title: '原始尺寸 100%',
        onClick: () => {
          panX = 0;
          panY = 0;
          setScale(1);
        },
      }),
      makeBtn('底色', {
        icon: iconGrid,
        iconOnly: true,
        title: '切换背景（棋盘格 / 深色 / 浅色）',
        onClick: () => {
          rec.stage.classList.remove(bgModes[bgIdx]);
          bgIdx = (bgIdx + 1) % bgModes.length;
          rec.stage.classList.add(bgModes[bgIdx]);
        },
      }),
      sep(),
      makeBtn('打开', { icon: iconOpen, title: '用系统默认应用打开', onClick: () => void triggerSystemAction(rec.path, 'open') }),
      makeBtn('访达', { icon: iconFolder, title: 'Reveal in Finder', onClick: () => void triggerSystemAction(rec.path, 'reveal') }),
    );
  }

  function mountPdfPreview(rec, info) {
    rec.stage.className = 'ag-mp-stage';
    rec.stage.innerHTML = '';

    const frame = document.createElement('iframe');
    frame.className = 'ag-mp-pdf-frame';
    frame.setAttribute('data-testid', 'ag-media-preview-pdf');
    frame.title = info.basename;
    frame.src = info.url;
    rec.stage.append(frame);

    rec.mediaCleanup = () => {
      try { frame.src = 'about:blank'; } catch {}
    };

    rec.badge.textContent = '大 PDF 预览';
    rec.badge.setAttribute('data-proxy', 'false');
    rec.metaEl.textContent = buildMetaSummary(info) || info.basename;

    rec.barRight.innerHTML = '';
    rec.barRight.append(
      makeBtn('打开', { icon: iconOpen, title: '用系统默认应用打开', onClick: () => void triggerSystemAction(rec.path, 'open') }),
      makeBtn('访达', { icon: iconFolder, title: 'Reveal in Finder', onClick: () => void triggerSystemAction(rec.path, 'reveal') }),
      makeBtn('刷新', { icon: iconRefresh, iconOnly: true, title: '重新加载 PDF', onClick: () => void loadPanelMedia(rec, {}) }),
    );
  }

  async function triggerSystemAction(fsPath, action) {
    if (!fsPath || removed) return;
    const res = await sendRequest({ action, path: fsPath }, 6000);
    if (!res?.ok) {
      if (action === 'reveal' && typeof window.electronNative?.revealInFilePicker === 'function') {
        try {
          const uri = `file://${fsPath.split('/').map(seg => encodeURIComponent(seg)).join('/')}`;
          await window.electronNative.revealInFilePicker(uri);
          return;
        } catch {}
      }
      notice.show(action === 'reveal' ? '无法在访达中显示' : '无法用默认应用打开', res?.error || fsPath, 3200);
    }
  }

  async function loadPanelMedia(rec, { preferProxy = false, forceTranscode = false } = {}) {
    if (removed || !rec) return;
    const gen = ++rec.gen;
    rec.loading = true;
    revokePanelToken(rec, { cancel: false });

    const waitingTitle = forceTranscode
      ? '正在生成 H.264 兼容预览…'
      : preferProxy
        ? '正在生成兼容预览缓存…'
        : '正在加载本地流式预览…';
    const waitingDesc = preferProxy || forceTranscode
      ? `${rec.media.basename}（原文件完全不改动，完成后自动缓存秒开）`
      : `${rec.media.basename}（本机流式分片读取，不占用浏览器大内存）`;
    renderLoadingState(rec, waitingTitle, waitingDesc);

    const timeoutMs = (preferProxy || forceTranscode || rec.media.kind === 'video')
      ? PROXY_REQUEST_TIMEOUT_MS
      : DEFAULT_REQUEST_TIMEOUT_MS;

    const res = await sendRequest({
      action: 'prepare',
      path: rec.path,
      preferProxy,
      forceTranscode,
    }, timeoutMs);

    if (removed || rec.gen !== gen || !activePanels.has(rec.body)) {
      if (res?.token) void sendRequest({ action: 'revoke', token: res.token }, 4000);
      return;
    }

    rec.loading = false;
    if (!res?.ok) {
      if (res?.aborted) return;
      renderErrorState(rec, res?.error || '无法加载媒体文件');
      return;
    }

    rec.token = res.token;
    rec.lastInfo = res;

    if (res.kind === 'video') {
      mountVideoPreview(rec, res, gen);
    } else if (res.kind === 'audio') {
      mountAudioPreview(rec, res, gen);
    } else if (res.kind === 'image') {
      mountImagePreview(rec, res, gen);
    } else if (res.kind === 'pdf') {
      mountPdfPreview(rec, res);
    }
  }

  function createPanelOverlay(header, body, fsPath, media, triggerReason) {
    body.classList?.add(HOST_CLASS);
    const overlay = document.createElement('div');
    overlay.setAttribute(OVERLAY_ATTR, 'true');
    overlay.setAttribute('data-ag-media-kind', media.kind);
    overlay.setAttribute('data-ag-media-path', fsPath);

    const stage = document.createElement('div');
    stage.className = 'ag-mp-stage';

    const bar = document.createElement('div');
    bar.className = 'ag-mp-bar';
    const barLeft = document.createElement('div');
    barLeft.className = 'ag-mp-bar-left';
    const badge = document.createElement('span');
    badge.className = 'ag-mp-badge';
    const metaEl = document.createElement('span');
    metaEl.className = 'ag-mp-meta';
    barLeft.append(badge, metaEl);
    const barRight = document.createElement('div');
    barRight.className = 'ag-mp-bar-right';
    bar.append(barLeft, barRight);

    overlay.append(stage, bar);
    body.append(overlay);

    const rec = {
      header,
      body,
      path: fsPath,
      media,
      triggerReason,
      overlay,
      stage,
      badge,
      metaEl,
      barRight,
      gen: 0,
      loading: false,
      token: '',
      fallbackStep: 0,
      lastInfo: null,
      mediaEl: null,
      mediaCleanup: null,
    };

    activePanels.set(body, rec);
    bindHeaderRefresh(header, body);
    void loadPanelMedia(rec, {});
    return rec;
  }

  function bindHeaderRefresh(header, body) {
    if (!header || boundRefreshHeaders.has(header)) return;
    boundRefreshHeaders.add(header);
    header.addEventListener('click', ev => {
      if (removed) return;
      const target = ev.target instanceof Element ? ev.target.closest?.('[data-testid="file-view-refresh"]') : null;
      if (!target) return;
      const rec = activePanels.get(body);
      if (!rec) return;
      rec.fallbackStep = 0;
      void loadPanelMedia(rec, {});
    }, true);
  }

  // ---- Visibility Watchdog (pause hidden media when sidebar collapses even without video-sound) ----

  function syncMediaVisibility() {
    if (removed || !state.supported) return;
    for (const rec of activePanels.values()) {
      const m = rec.mediaEl;
      if (!m || m.isConnected === false) continue;
      if (!isElementVisible(m) && !m.paused) {
        try { m.pause(); } catch {}
      }
    }
  }

  function updateVisibilityWatchdog() {
    if (removed || !state.supported) {
      clearInterval(visibilityTimer);
      visibilityTimer = 0;
      return;
    }
    let needsWatch = false;
    for (const rec of activePanels.values()) {
      if (rec.mediaEl && rec.mediaEl.isConnected !== false && !rec.mediaEl.paused) {
        needsWatch = true;
        break;
      }
    }
    if (needsWatch && !visibilityTimer) {
      visibilityTimer = setInterval(syncMediaVisibility, 300);
    } else if (!needsWatch && visibilityTimer) {
      clearInterval(visibilityTimer);
      visibilityTimer = 0;
    }
  }

  // ---- Scan Loop ----

  function scan() {
    if (removed) return;
    ensureGlobalStyle();

    if (!state.supported || isSshRemote()) {
      for (const body of [...activePanels.keys()]) destroyPanel(body);
      return;
    }

    const activeBodies = new Set();
    const pairs = findFileViewerPairs();

    for (const { header, body } of pairs) {
      const trigger = detectNativeFallbackTrigger(body);
      if (!trigger) continue;

      const fsPath = resolveFilePathFromHeaderAndBody(header, body);
      if (!fsPath) continue;

      const media = classifyMedia(fsPath, trigger.reason);
      if (!media) continue;

      const existing = activePanels.get(body);
      if (!existing) {
        if (!isElementVisible(body)) continue;
        activeBodies.add(body);
        createPanelOverlay(header, body, fsPath, media, trigger.reason);
      } else {
        activeBodies.add(body);
        if (existing.path !== fsPath || existing.overlay.isConnected === false) {
          destroyPanel(body);
          if (isElementVisible(body)) {
            createPanelOverlay(header, body, fsPath, media, trigger.reason);
          }
        } else {
          existing.header = header;
          bindHeaderRefresh(header, body);
        }
      }
    }

    // Tear down overlays for panels whose file switched back to native preview or unmounted.
    for (const body of [...activePanels.keys()]) {
      if (!activeBodies.has(body) || body.isConnected === false) {
        destroyPanel(body);
      }
    }

    syncMediaVisibility();
    updateVisibilityWatchdog();
  }

  function schedule() {
    if (!scheduled && !removed) {
      scheduled = setTimeout(() => {
        scheduled = 0;
        scan();
      }, 90);
    }
  }

  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver(records => {
      for (const rec of records) {
        const target = rec.target instanceof Element ? rec.target : rec.target?.parentElement;
        if (target?.closest?.(`[${OVERLAY_ATTR}]`)) continue;
        schedule();
        return;
      }
    })
    : null;

  if (observer && document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-uri', 'style', 'class', 'hidden'],
    });
  }

  const onVisibilityChange = () => {
    if (document.hidden) syncMediaVisibility();
    else schedule();
  };
  const onLayoutTrigger = () => schedule();
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('resize', onLayoutTrigger);
  document.addEventListener('transitionend', onLayoutTrigger, true);

  window[KEY] = {
    version: VERSION,
    build: BUILD,
    inspect() {
      return {
        version: VERSION,
        build: BUILD,
        supported: state.supported,
        sshRemote: isSshRemote(),
        bindingAvailable: typeof window[BINDING] === 'function',
        capabilities: state.capabilities,
        activePreviews: activePanels.size,
        previews: [...activePanels.values()].map(rec => ({
          path: rec.path,
          kind: rec.media.kind,
          loading: rec.loading,
          isProxy: Boolean(rec.lastInfo?.isProxy),
          proxyProfile: rec.lastInfo?.proxyProfile || '',
        })),
      };
    },
    update(next) {
      if (!next || typeof next !== 'object') return;
      state = {
        supported: next.supported !== false,
        message: typeof next.message === 'string' ? next.message : '',
        capabilities: next.capabilities && typeof next.capabilities === 'object'
          ? { ...state.capabilities, ...next.capabilities }
          : state.capabilities,
      };
      scan();
    },
    takeRequest(requestId) {
      const req = pendingRequests.get(requestId);
      if (!req) return null;
      pendingRequests.delete(requestId);
      return req;
    },
    complete(requestId, result) {
      const resolver = requestResolvers.get(requestId);
      if (resolver) resolver(result);
    },
    rescan() {
      scan();
    },
    remove() {
      if (removed) return;
      removed = true;
      clearTimeout(scheduled);
      clearInterval(visibilityTimer);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', onLayoutTrigger);
      document.removeEventListener('transitionend', onLayoutTrigger, true);
      for (const body of [...activePanels.keys()]) destroyPanel(body);
      for (const resolve of requestResolvers.values()) {
        try { resolve({ ok: false, aborted: true }); } catch {}
      }
      pendingRequests.clear();
      requestResolvers.clear();
      notice.remove();
      globalStyle.remove();
      if (window[KEY]?.build === BUILD) delete window[KEY];
    },
  };

  scan();
})();
