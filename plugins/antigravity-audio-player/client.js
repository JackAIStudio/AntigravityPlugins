(() => {
  const KEY = '__antigravityAudioPlayerV1';
  const BINDING = '__antigravityAudioPlayerRequestV1';
  const VERSION = '1.0.1';
  const BUILD = '1.0.0-2';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.build === BUILD) return;
  window[KEY]?.remove();

  const STYLE_ID = 'ag-audio-player-global-style-v1';
  const TRIGGER_ATTR = 'data-ag-audio-player-trigger';
  const SETTINGS_ATTR = 'data-ag-audio-player-settings';
  const VALID_MODES = ['always', 'follow', 'off'];
  const PROGRAMMATIC_WINDOW_MS = 220;
  const REMEMBER_DEBOUNCE_MS = 250;
  const REQUEST_TIMEOUT_MS = 5000;
  const USER_NAV_WINDOW_MS = 6000;
  const PENDING_URI_WINDOW_MS = 30000;
  const HANDOFF_WINDOW_MS = 10000;
  const CONVO_GUARD_WINDOW_MS = 1800;

  const MODE_META = {
    always: {
      short: '自动播放',
      title: '总是自动播放',
      desc: '点开或切换右侧栏音频时直接播放',
    },
    follow: {
      short: '切歌续播',
      title: '仅切歌续播',
      desc: '仅当上一首正在播放时，切到新音频自动续播',
    },
    off: {
      short: '手动播放',
      title: '手动播放',
      desc: '保持原生行为，每次手动点击播放',
    },
  };

  let state = {
    supported: true,
    message: '',
    synced: false,
    revision: 0,
  };
  let config = {
    autoplayMode: 'always',
    rememberVolume: true,
    rememberedMuted: false,
    rememberedVolume: 1,
    loop: false,
    syncTime: false,
  };

  let removed = false;
  let scheduled = 0;
  let revealRecheckTimer = 0;
  let visibilityWatchTimer = 0;
  let rememberTimer = 0;
  let pendingRememberPayload = null;
  let popoverAnchor = null;
  let popoverHeader = null;

  // Navigation & anti-surprise state
  let lastPathname = safePathname();
  let lastSearch = safeSearch();
  let conversationChangedAt = 0;
  let lastUserNavAt = 0;
  let lastUserNavPathname = '';
  let pendingNavUri = '';
  let pendingNavAt = 0;
  let lastVisibleSideAudioKey = '';
  let handoffState = null; // { fromKey, fromSrc, wasPlaying, time, at }

  const trackedAudios = new Map();
  const pendingRequests = new Map();
  const requestResolvers = new Map();

  // ---- Icons ----

  const headphonesAutoSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M21 15a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3Z"/><path d="M3 15a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3Z"/></svg>';
  const playCircleSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m10 8.5 6 3.5-6 3.5V8.5Z" fill="currentColor" stroke="none"/></svg>';
  const followSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4l10 8-10 8V4Z"/><path d="M19 5v14"/></svg>';
  const manualSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const checkSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const repeatSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></svg>';
  const syncTimeSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const volumeSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';

  // ---- Helpers ----

  function safePathname() {
    try {
      return typeof location?.pathname === 'string' ? location.pathname : '';
    } catch {
      return '';
    }
  }

  function safeSearch() {
    try {
      return typeof location?.search === 'string' ? location.search : '';
    } catch {
      return '';
    }
  }

  function normalizeAutoplayMode(value, fallback = 'always') {
    if (typeof value !== 'string') return fallback;
    const clean = value.trim().toLowerCase();
    return VALID_MODES.includes(clean) ? clean : fallback;
  }

  function normalizeVolume(value, fallback = 1) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
  }

  function makeUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
    return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
  }

  function formatRememberedSummary(cfg = config) {
    const pct = Math.round(normalizeVolume(cfg.rememberedVolume, 1) * 100);
    return cfg.rememberedMuted ? `静音 · ${pct}%` : `有声 · ${pct}%`;
  }

  function formatTime(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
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
        if (st.display === 'none') return false;
        if (st.visibility === 'hidden' || st.visibility === 'collapse') return false;
        if (st.opacity === '0') return false;
        if ((isZeroCssSize(st.width) || isZeroCssSize(st.height)) && st.overflow !== 'visible') return false;
      }
      let cs = null;
      if (typeof getComputedStyle === 'function') {
        try {
          cs = getComputedStyle(cur);
        } catch {}
      }
      if (cs) {
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
        if (cs.opacity === '0') return false;
        const clipsX = cs.overflow === 'hidden' || cs.overflow === 'clip' || cs.overflowX === 'hidden' || cs.overflowX === 'clip';
        const clipsY = cs.overflow === 'hidden' || cs.overflow === 'clip' || cs.overflowY === 'hidden' || cs.overflowY === 'clip';
        if ((clipsX || clipsY) && typeof cur.getBoundingClientRect === 'function') {
          try {
            const r = cur.getBoundingClientRect();
            if (r && typeof r.width === 'number' && typeof r.height === 'number') {
              if ((clipsX && r.width <= 1) || (clipsY && r.height <= 1)) return false;
            }
          } catch {}
        }
      }
    }
    if (typeof el.getBoundingClientRect === 'function') {
      try {
        const rect = el.getBoundingClientRect();
        if (rect && typeof rect.width === 'number' && typeof rect.height === 'number') {
          if (rect.width <= 1 || rect.height <= 1) return false;
        }
      } catch {}
    }
    return true;
  }

  function currentAudioSrc(audio) {
    if (!audio) return '';
    if (typeof audio.hasAttribute === 'function' && audio.hasAttribute('src')) {
      const attrSrc = (audio.getAttribute('src') || '').trim();
      if (!attrSrc) return '';
      return attrSrc;
    }
    const raw = (typeof audio.currentSrc === 'string' && audio.currentSrc)
      || (typeof audio.src === 'string' && audio.src)
      || '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
      if (typeof location?.href === 'string' && trimmed === location.href) return '';
    } catch {}
    return trimmed;
  }

  function hasControls(audio) {
    return Boolean(audio && (audio.controls || audio.hasAttribute?.('controls')));
  }

  function isHeaderElement(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const aria = el.getAttribute('aria-label') || '';
    const cls = typeof el.className === 'string' ? el.className : '';
    const looksLikeHeader = /(?:^|\s)header$/i.test(aria) || cls.includes('group/file-row');
    if (!looksLikeHeader) return false;
    return !el.querySelector?.('audio');
  }

  function findSidePanelHeader(audio) {
    let prev = audio;
    let cur = audio?.parentElement || null;
    for (let i = 0; cur && cur !== document.body && cur !== document.documentElement && i < 24; i++, prev = cur, cur = cur.parentElement) {
      const children = cur.children || [];
      for (const child of children) {
        if (child === prev) continue;
        if (isHeaderElement(child)) return child;
      }
    }
    return null;
  }

  function resolveHeaderUri(header) {
    if (!header || typeof header.querySelectorAll !== 'function') return '';
    const nodes = header.querySelectorAll('[data-uri]') || [];
    for (let i = nodes.length - 1; i >= 0; i--) {
      const val = (nodes[i].getAttribute?.('data-uri') || '').trim();
      if (val) return val;
    }
    return '';
  }

  function resolveAudioFileKey(audio, header) {
    const uri = resolveHeaderUri(header);
    if (uri) return uri;
    const overlay = audio?.closest?.('[data-ag-media-path]');
    const overlayPath = (overlay?.getAttribute?.('data-ag-media-path') || '').trim();
    if (overlayPath) return overlayPath;
    return currentAudioSrc(audio);
  }

  function findHeaderActionsContainer(header) {
    if (!header) return null;
    const anchor = header.querySelector?.('[data-testid="more-actions-overflow"]')
      || header.querySelector?.('[data-testid="file-view-refresh"]')
      || header.querySelector?.('[data-testid="sidebar-toggle"]');
    if (anchor?.parentElement) {
      return { container: anchor.parentElement, before: anchor };
    }
    const children = header.children || [];
    if (children.length >= 2) {
      const right = children[children.length - 1];
      return { container: right, before: right.firstElementChild || null };
    }
    return null;
  }

  function classifyAudio(audio) {
    if (!audio || !audio.tagName || audio.tagName.toUpperCase() !== 'AUDIO') return null;
    if (audio.isConnected === false) return null;
    if (!hasControls(audio)) return null;
    const header = findSidePanelHeader(audio);
    return {
      kind: header ? 'side-panel' : 'inline',
      header,
    };
  }

  function isAudioPlaybackActive(audio, rec = null) {
    if (!audio) return false;
    if (!audio.paused && !audio.ended) return true;
    if (rec && rec.pendingAutoPlay) return true;
    return false;
  }

  // ---- Global Styles ----

  const globalStyle = document.createElement('style');
  globalStyle.id = STYLE_ID;
  globalStyle.textContent = `
    [${TRIGGER_ATTR}] {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border-radius: 7px;
      border: 0;
      background: transparent;
      color: var(--muted-foreground, var(--secondary-foreground, currentColor));
      cursor: pointer;
      padding: 0;
      flex: 0 0 auto;
      transition: background-color 140ms ease, color 140ms ease;
    }
    [${TRIGGER_ATTR}]:hover,
    [${TRIGGER_ATTR}]:focus-visible,
    [${TRIGGER_ATTR}][aria-expanded="true"] {
      background: var(--secondary, color-mix(in srgb, currentColor 9%, transparent));
      color: var(--foreground, inherit);
      outline: none;
    }
    [${TRIGGER_ATTR}][data-mode="always"],
    [${TRIGGER_ATTR}][data-mode="follow"] {
      color: var(--foreground, inherit);
    }
    [${TRIGGER_ATTR}] svg {
      width: 16px;
      height: 16px;
      display: block;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    [${TRIGGER_ATTR}] .ag-ap-dot {
      position: absolute;
      right: 4px;
      bottom: 4px;
      width: 5px;
      height: 5px;
      border-radius: 999px;
      background: var(--primary, #2563eb);
      box-shadow: 0 0 0 1.5px var(--background, #fff);
      pointer-events: none;
      display: none;
    }
    [${TRIGGER_ATTR}][data-dot="true"] .ag-ap-dot {
      display: block;
    }
    [${SETTINGS_ATTR}] .ag-ap-seg {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border-radius: 9px;
      background: var(--secondary, color-mix(in srgb, currentColor 7%, transparent));
      border: 1px solid var(--border, color-mix(in srgb, currentColor 14%, transparent));
      flex-shrink: 0;
    }
    [${SETTINGS_ATTR}] .ag-ap-seg-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--muted-foreground, inherit);
      font: inherit;
      font-size: 12.5px;
      font-weight: 500;
      line-height: 1.2;
      padding: 5px 10px;
      border-radius: 7px;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
    }
    [${SETTINGS_ATTR}] .ag-ap-seg-btn:hover {
      color: var(--foreground, inherit);
    }
    [${SETTINGS_ATTR}] .ag-ap-seg-btn[aria-pressed="true"] {
      background: var(--background, #fff);
      color: var(--foreground, inherit);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }
    [${SETTINGS_ATTR}] .ag-ap-toggle-group {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    [${SETTINGS_ATTR}] .ag-ap-pill-toggle {
      appearance: none;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border: 1px solid var(--border, color-mix(in srgb, currentColor 16%, transparent));
      background: transparent;
      color: var(--muted-foreground, inherit);
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      padding: 4px 10px;
      border-radius: 7px;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
    }
    [${SETTINGS_ATTR}] .ag-ap-pill-toggle:hover {
      background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
      color: var(--foreground, inherit);
    }
    [${SETTINGS_ATTR}] .ag-ap-pill-toggle[aria-pressed="true"] {
      background: color-mix(in srgb, var(--primary, #2563eb) 12%, transparent);
      border-color: color-mix(in srgb, var(--primary, #2563eb) 40%, transparent);
      color: var(--primary, #2563eb);
    }
    [${SETTINGS_ATTR}] .ag-ap-reset-btn {
      appearance: none;
      border: 1px solid var(--border, color-mix(in srgb, currentColor 16%, transparent));
      background: transparent;
      color: var(--foreground, inherit);
      font: inherit;
      font-size: 12px;
      font-weight: 500;
      padding: 4px 10px;
      border-radius: 7px;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 140ms ease, opacity 140ms ease;
    }
    [${SETTINGS_ATTR}] .ag-ap-reset-btn:hover:not(:disabled) {
      background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
    }
    [${SETTINGS_ATTR}] .ag-ap-reset-btn:disabled {
      opacity: 0.45;
      cursor: default;
    }
    [${SETTINGS_ATTR}] .ag-ap-badge {
      font-size: 10px;
      font-weight: 600;
      line-height: 1;
      padding: 3px 6px;
      border-radius: 999px;
      background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
      color: var(--muted-foreground, inherit);
      border: 1px solid var(--border, color-mix(in srgb, currentColor 14%, transparent));
      user-select: none;
    }
  `;

  function ensureGlobalStyle() {
    if (!globalStyle.isConnected && document.head) document.head.append(globalStyle);
  }

  // ---- Floating Toast Notice (Shadow DOM isolated) ----

  function createNoticeController() {
    if (typeof document?.createElement !== 'function') {
      return { show() {}, hide() {}, remove() {} };
    }
    const host = document.createElement('ag-audio-player-notice');
    host.setAttribute('data-ag-audio-player-notice', 'true');
    if (host.style) {
      host.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(400px,calc(100vw - 40px));display:none';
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
        .detail { margin: 2px 0 0; font-size: 12px; opacity: 0.72; }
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
    closeBtn.setAttribute('aria-label', '关闭音频播放提示');
    let timer = 0;
    const hide = () => {
      if (host.style) host.style.display = 'none';
      clearTimeout(timer);
    };
    closeBtn.onclick = hide;
    box.append(body, closeBtn);
    root.append(box);

    return {
      show(title, detail = '', duration = 2400) {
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
  const showNotice = (title, detail = '', duration = 2400) => notice.show(title, detail, duration);

  // ---- Header Quick-Switch Popover (Shadow DOM isolated) ----

  function createPopoverController() {
    if (typeof document?.createElement !== 'function') {
      return { isOpen: () => false, open() {}, close() {}, refresh() {}, reposition() {}, remove() {} };
    }
    const host = document.createElement('ag-audio-player-popover');
    host.setAttribute('data-ag-audio-player-popover', 'true');
    if (host.style) {
      host.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483590;display:none';
    }
    const useShadow = typeof host.attachShadow === 'function';
    const root = useShadow ? host.attachShadow({ mode: 'open' }) : host;

    if (useShadow) {
      const style = document.createElement('style');
      style.textContent = `
        :host {
          font: 13px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
          color: var(--foreground, #222);
        }
        .panel {
          width: 282px;
          background: var(--popover, var(--background, #fff));
          color: var(--popover-foreground, var(--foreground, #222));
          border: 1px solid var(--border, color-mix(in srgb, currentColor 16%, transparent));
          border-radius: 12px;
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
          padding: 6px;
          box-sizing: border-box;
        }
        .head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 6px 8px 6px;
        }
        .head-title {
          font-size: 12px;
          font-weight: 600;
          opacity: 0.72;
        }
        .head-tag {
          font-size: 11px;
          opacity: 0.6;
        }
        .options {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .opt {
          width: 100%;
          text-align: left;
          appearance: none;
          border: 0;
          background: transparent;
          color: inherit;
          font: inherit;
          border-radius: 8px;
          padding: 7px 8px;
          display: flex;
          align-items: flex-start;
          gap: 9px;
          cursor: pointer;
          transition: background-color 120ms ease;
        }
        .opt:hover {
          background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
        }
        .opt[aria-checked="true"] {
          background: color-mix(in srgb, var(--primary, #2563eb) 10%, transparent);
        }
        .opt-icon {
          width: 16px;
          height: 16px;
          margin-top: 1px;
          flex: 0 0 auto;
          opacity: 0.85;
        }
        .opt-icon svg,
        .opt-check svg {
          width: 16px;
          height: 16px;
          display: block;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.8;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        .opt-body {
          min-width: 0;
          flex: 1 1 auto;
        }
        .opt-title {
          font-size: 12.5px;
          font-weight: 550;
          line-height: 1.3;
        }
        .opt-desc {
          font-size: 11.5px;
          opacity: 0.68;
          line-height: 1.35;
          margin-top: 1px;
        }
        .opt-check {
          width: 16px;
          height: 16px;
          margin-top: 1px;
          flex: 0 0 auto;
          color: var(--primary, #2563eb);
          opacity: 0;
        }
        .opt[aria-checked="true"] .opt-check {
          opacity: 1;
        }
        .divider {
          height: 1px;
          margin: 6px 4px;
          background: var(--border, color-mix(in srgb, currentColor 12%, transparent));
        }
        .toggles {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        .toggle-row {
          width: 100%;
          text-align: left;
          appearance: none;
          border: 0;
          background: transparent;
          color: inherit;
          font: inherit;
          border-radius: 8px;
          padding: 7px 8px;
          display: flex;
          align-items: center;
          gap: 9px;
          cursor: pointer;
          transition: background-color 120ms ease;
        }
        .toggle-row:hover {
          background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
        }
        .switch {
          position: relative;
          width: 30px;
          height: 17px;
          border-radius: 999px;
          background: color-mix(in srgb, currentColor 22%, transparent);
          flex: 0 0 auto;
          transition: background-color 140ms ease;
        }
        .switch::after {
          content: "";
          position: absolute;
          top: 2px;
          left: 2px;
          width: 13px;
          height: 13px;
          border-radius: 999px;
          background: #ffffff;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22);
          transition: transform 140ms ease;
        }
        .toggle-row[aria-checked="true"] .switch {
          background: var(--primary, #2563eb);
        }
        .toggle-row[aria-checked="true"] .switch::after {
          transform: translateX(13px);
        }
        .footer {
          margin-top: 6px;
          padding: 7px 8px 4px;
          border-top: 1px solid var(--border, color-mix(in srgb, currentColor 12%, transparent));
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          font-size: 11.5px;
        }
        .footer[hidden] { display: none; }
        .footer-status {
          opacity: 0.72;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-variant-numeric: tabular-nums;
        }
        .footer-btn {
          appearance: none;
          border: 1px solid var(--border, color-mix(in srgb, currentColor 16%, transparent));
          background: transparent;
          color: inherit;
          font: inherit;
          font-size: 11.5px;
          font-weight: 500;
          padding: 3px 8px;
          border-radius: 6px;
          cursor: pointer;
          flex: 0 0 auto;
        }
        .footer-btn:hover {
          background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
        }
      `;
      root.append(style);
    }

    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', '音频预览播放设置');

    const head = document.createElement('div');
    head.className = 'head';
    const headTitle = document.createElement('span');
    headTitle.className = 'head-title';
    headTitle.textContent = '音频预览播放';
    const headTag = document.createElement('span');
    headTag.className = 'head-tag';
    headTag.textContent = '全局配置';
    head.append(headTitle, headTag);

    const optionsWrap = document.createElement('div');
    optionsWrap.className = 'options';

    const optionButtons = new Map();
    const modeDefs = [
      { mode: 'always', icon: playCircleSvg },
      { mode: 'follow', icon: followSvg },
      { mode: 'off', icon: manualSvg },
    ];

    for (const def of modeDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'opt';
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('data-mode', def.mode);

      const iconEl = document.createElement('span');
      iconEl.className = 'opt-icon';
      iconEl.innerHTML = def.icon;

      const bodyEl = document.createElement('span');
      bodyEl.className = 'opt-body';
      const titleEl = document.createElement('div');
      titleEl.className = 'opt-title';
      titleEl.textContent = MODE_META[def.mode].title;
      const descEl = document.createElement('div');
      descEl.className = 'opt-desc';
      descEl.textContent = MODE_META[def.mode].desc;
      bodyEl.append(titleEl, descEl);

      const checkEl = document.createElement('span');
      checkEl.className = 'opt-check';
      checkEl.innerHTML = checkSvg;

      btn.append(iconEl, bodyEl, checkEl);
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ autoplayMode: def.mode }, { source: 'popover' });
      });

      optionsWrap.append(btn);
      optionButtons.set(def.mode, { btn, descEl });
    }

    const divider = document.createElement('div');
    divider.className = 'divider';

    const togglesWrap = document.createElement('div');
    togglesWrap.className = 'toggles';
    const toggleButtons = new Map();

    const toggleDefs = [
      {
        key: 'syncTime',
        icon: syncTimeSvg,
        title: '同进度 A/B 对比',
        desc: '切换音频时从上一首当前时间点续播',
      },
      {
        key: 'loop',
        icon: repeatSvg,
        title: '单曲循环',
        desc: '播完后自动循环播放当前音频',
      },
      {
        key: 'rememberVolume',
        icon: volumeSvg,
        title: '记住音量与静音',
        desc: '沿用上次调节的音量',
      },
    ];

    for (const def of toggleDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toggle-row';
      btn.setAttribute('role', 'menuitemcheckbox');
      btn.setAttribute('data-toggle', def.key);

      const iconEl = document.createElement('span');
      iconEl.className = 'opt-icon';
      iconEl.innerHTML = def.icon;

      const bodyEl = document.createElement('span');
      bodyEl.className = 'opt-body';
      const titleEl = document.createElement('div');
      titleEl.className = 'opt-title';
      titleEl.textContent = def.title;
      const descEl = document.createElement('div');
      descEl.className = 'opt-desc';
      descEl.textContent = def.desc;
      bodyEl.append(titleEl, descEl);

      const sw = document.createElement('span');
      sw.className = 'switch';

      btn.append(iconEl, bodyEl, sw);
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ [def.key]: !config[def.key] }, { source: 'popover' });
      });

      togglesWrap.append(btn);
      toggleButtons.set(def.key, { btn, descEl });
    }

    const footer = document.createElement('div');
    footer.className = 'footer';
    const footerStatus = document.createElement('span');
    footerStatus.className = 'footer-status';
    const footerToggle = document.createElement('button');
    footerToggle.type = 'button';
    footerToggle.className = 'footer-btn';
    footerToggle.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const targetRec = findPrimaryAudioForHeader(popoverHeader);
      if (targetRec) {
        toggleCurrentAudioPlayback(targetRec);
        refresh();
      }
    });
    footer.append(footerStatus, footerToggle);

    panel.append(head, optionsWrap, divider, togglesWrap, footer);
    root.append(panel);

    let open = false;

    function position(anchor) {
      if (!anchor || !host.style) return;
      const rect = typeof anchor.getBoundingClientRect === 'function'
        ? anchor.getBoundingClientRect()
        : { left: 100, right: 128, top: 40, bottom: 68 };
      const vw = typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 1280;
      const vh = typeof window.innerHeight === 'number' && window.innerHeight > 0 ? window.innerHeight : 800;
      const panelWidth = 282;
      const panelHeight = 368;
      let left = Math.round(rect.right - panelWidth);
      if (left < 12) left = 12;
      if (left + panelWidth > vw - 12) left = Math.max(12, vw - panelWidth - 12);
      let top = Math.round(rect.bottom + 6);
      if (top + panelHeight > vh - 12) {
        top = Math.max(12, Math.round(rect.top - panelHeight - 6));
      }
      host.style.left = `${left}px`;
      host.style.top = `${top}px`;
    }

    function refresh() {
      for (const [mode, refs] of optionButtons) {
        refs.btn.setAttribute('aria-checked', config.autoplayMode === mode ? 'true' : 'false');
      }
      for (const [key, refs] of toggleButtons) {
        refs.btn.setAttribute('aria-checked', config[key] ? 'true' : 'false');
        if (key === 'rememberVolume') {
          refs.descEl.textContent = `当前记录：${formatRememberedSummary(config)}`;
        }
      }
      const targetRec = findPrimaryAudioForHeader(popoverHeader);
      if (targetRec && targetRec.audio) {
        const a = targetRec.audio;
        const pct = Math.round(normalizeVolume(a.volume, 1) * 100);
        const stateText = !a.paused && !a.ended ? '播放中' : '已暂停';
        const volText = a.muted ? '静音' : `${pct}%`;
        footer.hidden = false;
        footerStatus.textContent = `当前：${stateText} · ${formatTime(a.currentTime)} · ${volText}`;
        footerToggle.textContent = !a.paused && !a.ended ? '暂停' : '播放';
      } else {
        footer.hidden = true;
      }
    }

    function openAt(anchor, header) {
      if (removed || !anchor) return;
      if (!host.isConnected && document.body) document.body.append(host);
      if (popoverAnchor && popoverAnchor !== anchor) {
        popoverAnchor.setAttribute('aria-expanded', 'false');
      }
      popoverAnchor = anchor;
      popoverHeader = header || null;
      anchor.setAttribute('aria-expanded', 'true');
      refresh();
      position(anchor);
      if (host.style) host.style.display = 'block';
      open = true;
    }

    function close() {
      if (popoverAnchor) {
        popoverAnchor.setAttribute('aria-expanded', 'false');
      }
      popoverAnchor = null;
      popoverHeader = null;
      if (host.style) host.style.display = 'none';
      open = false;
    }

    return {
      host,
      isOpen: () => open,
      open: openAt,
      close,
      refresh,
      reposition() {
        if (open && popoverAnchor) {
          if (popoverAnchor.isConnected === false) close();
          else position(popoverAnchor);
        }
      },
      remove() {
        close();
        host.remove();
      },
    };
  }

  const popover = createPopoverController();

  // ---- CDP Binding Bridge ----

  function sendRequest(payload) {
    const bindFn = typeof window[BINDING] === 'function' ? window[BINDING] : null;
    if (!bindFn) return Promise.resolve({ ok: false, offline: true });

    const requestId = makeUuid();
    const request = { ...payload, requestId };
    pendingRequests.set(requestId, request);

    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve({ error: '配置同步超时' });
      }, REQUEST_TIMEOUT_MS);

      requestResolvers.set(requestId, result => {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve(result || { ok: true });
      });

      try {
        bindFn(requestId);
      } catch {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        requestResolvers.delete(requestId);
        resolve({ error: '无法连接插件后台服务' });
      }
    });
  }

  function schedulePersistRemembered(muted, volume) {
    pendingRememberPayload = {
      muted: Boolean(muted),
      volume: normalizeVolume(volume, 1),
    };
    clearTimeout(rememberTimer);
    rememberTimer = setTimeout(() => {
      rememberTimer = 0;
      const next = pendingRememberPayload;
      pendingRememberPayload = null;
      if (!next || removed) return;
      void sendRequest({
        action: 'rememberAudio',
        muted: next.muted,
        volume: next.volume,
      });
    }, REMEMBER_DEBOUNCE_MS);
  }

  // ---- Navigation & Handoff Tracking ----

  function captureActiveSideAudioHandoff(reason = 'gesture') {
    const now = Date.now();
    for (const rec of trackedAudios.values()) {
      if (rec.kind !== 'side-panel' || rec.audio.isConnected === false) continue;
      if (!isElementVisible(rec.audio) && reason === 'gesture') continue;
      const playing = isAudioPlaybackActive(rec.audio, rec);
      const time = rec.audio.ended
        ? 0
        : (Number.isFinite(rec.audio.currentTime) && rec.audio.currentTime > 0
          ? rec.audio.currentTime
          : rec.lastTime);
      const key = rec.fileKey || rec.srcKey || '';
      if (!key) continue;
      if (playing || (Number.isFinite(time) && time > 0.25)) {
        handoffState = {
          fromKey: key,
          fromSrc: rec.srcKey || '',
          wasPlaying: playing,
          time: Number.isFinite(time) ? time : 0,
          at: now,
        };
        return handoffState;
      }
    }
    return null;
  }

  function getValidHandoff(nextKey, nextSrc) {
    if (!handoffState) return null;
    if (Date.now() - handoffState.at > HANDOFF_WINDOW_MS) {
      handoffState = null;
      return null;
    }
    if (nextKey && handoffState.fromKey && nextKey === handoffState.fromKey) {
      if (!nextSrc || nextSrc === handoffState.fromSrc) return null;
    }
    return handoffState;
  }

  function checkRouteNavigation() {
    const pathname = safePathname();
    const search = safeSearch();
    const now = Date.now();

    if (pathname !== lastPathname) {
      lastPathname = pathname;
      lastSearch = search;
      conversationChangedAt = now;
      pendingNavUri = '';
      pendingNavAt = 0;
      handoffState = null;
      lastVisibleSideAudioKey = '';
      // Immediately pause all tracked audios when switching conversations.
      for (const rec of trackedAudios.values()) {
        if (!rec.audio.paused) {
          try { rec.audio.pause(); } catch {}
        }
        rec.pendingAutoPlay = false;
        rec.pendingSyncTime = null;
      }
      return { conversationChanged: true, searchChanged: true };
    }

    if (search !== lastSearch) {
      lastSearch = search;
      // Same conversation tab/file switch — strong signal of user-initiated file navigation.
      if (now - conversationChangedAt > 400 || lastUserNavAt > conversationChangedAt) {
        lastUserNavAt = now;
        lastUserNavPathname = pathname;
      }
      return { conversationChanged: false, searchChanged: true };
    }

    return { conversationChanged: false, searchChanged: false };
  }

  function hasActiveUserIntentFor(fileKey) {
    const now = Date.now();
    const pathname = safePathname();
    // If conversation just switched and user hasn't clicked anything since, treat as conversation restore (no surprise autoplay).
    if (conversationChangedAt > 0 && lastUserNavAt <= conversationChangedAt && now - conversationChangedAt < CONVO_GUARD_WINDOW_MS) {
      return false;
    }
    if (pendingNavUri && fileKey && pendingNavUri === fileKey && now - pendingNavAt <= PENDING_URI_WINDOW_MS) {
      return true;
    }
    if (lastUserNavAt > 0 && lastUserNavPathname === pathname && now - lastUserNavAt <= USER_NAV_WINDOW_MS) {
      return true;
    }
    if (handoffState && now - handoffState.at <= HANDOFF_WINDOW_MS && handoffState.fromKey !== fileKey) {
      return true;
    }
    return false;
  }

  function recordPendingUriFromHeaders() {
    const now = Date.now();
    const pathname = safePathname();
    if (lastUserNavAt <= 0 || lastUserNavPathname !== pathname || now - lastUserNavAt > USER_NAV_WINDOW_MS) return;
    if (conversationChangedAt > 0 && lastUserNavAt <= conversationChangedAt) return;
    const headers = document.querySelectorAll?.('[aria-label="File Viewer header"], .group\\/file-row') || [];
    for (const h of headers) {
      if (!isElementVisible(h)) continue;
      const uri = resolveHeaderUri(h);
      if (uri && uri !== lastVisibleSideAudioKey) {
        pendingNavUri = uri;
        pendingNavAt = now;
        break;
      }
    }
  }

  // ---- Audio Control Helpers ----

  function findPrimaryAudioForHeader(header) {
    if (!header) return null;
    let fallback = null;
    for (const rec of trackedAudios.values()) {
      if (rec.kind !== 'side-panel' || rec.header !== header) continue;
      if (rec.audio.isConnected === false) continue;
      if (isElementVisible(rec.audio)) return rec;
      if (!fallback) fallback = rec;
    }
    return fallback;
  }

  function pauseOtherAudios(activeAudio) {
    for (const rec of trackedAudios.values()) {
      if (rec.audio === activeAudio) continue;
      rec.pendingAutoPlay = false;
      rec.pendingSyncTime = null;
      if (rec.audio.isConnected !== false && !rec.audio.paused && typeof rec.audio.pause === 'function') {
        try {
          rec.audio.pause();
        } catch {}
      }
    }
  }

  function writeAudioVolume(rec, { muted, volume }) {
    const audio = rec?.audio;
    if (!audio) return;
    const nextMuted = Boolean(muted);
    const nextVolume = typeof volume === 'number' && Number.isFinite(volume)
      ? normalizeVolume(volume, 1)
      : normalizeVolume(audio.volume, 1);

    rec.lastProgrammatic = {
      muted: nextMuted,
      volume: nextVolume,
      at: Date.now(),
    };

    if (typeof volume === 'number' && Number.isFinite(volume)) {
      try {
        if (Math.abs(Number(audio.volume ?? 1) - nextVolume) >= 0.005) {
          audio.volume = nextVolume;
        }
      } catch {}
    }
    try {
      if (Boolean(audio.muted) !== nextMuted) {
        audio.muted = nextMuted;
      }
    } catch {}
  }

  function applyPreferencesToAudio(rec, { forceVolume = false } = {}) {
    if (!rec?.audio || removed || !state.supported) return;
    const audio = rec.audio;
    if (rec.kind === 'side-panel') {
      try {
        if (Boolean(audio.loop) !== Boolean(config.loop)) {
          audio.loop = Boolean(config.loop);
        }
      } catch {}
    }
    if (config.rememberVolume && (forceVolume || !rec.userAdjustedVolume)) {
      writeAudioVolume(rec, {
        muted: config.rememberedMuted,
        volume: config.rememberedVolume,
      });
    }
  }

  function isProgrammaticEcho(rec, audio) {
    const mark = rec.lastProgrammatic;
    if (!mark) return false;
    if (Date.now() - mark.at > PROGRAMMATIC_WINDOW_MS) {
      rec.lastProgrammatic = null;
      return false;
    }
    const curMuted = Boolean(audio.muted);
    const curVol = normalizeVolume(audio.volume, 1);
    return curMuted === mark.muted && Math.abs(curVol - mark.volume) < 0.015;
  }

  function applyPendingSyncTime(rec) {
    const audio = rec?.audio;
    if (!audio || typeof rec.pendingSyncTime !== 'number' || !Number.isFinite(rec.pendingSyncTime)) return false;
    if (rec.pendingSyncTime <= 0.25) {
      rec.pendingSyncTime = null;
      return false;
    }
    const duration = audio.duration;
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
      return false; // Wait until loadedmetadata provides duration.
    }
    const target = rec.pendingSyncTime;
    rec.pendingSyncTime = null;
    if (duration > 1 && target < duration - 0.5) {
      try {
        audio.currentTime = target;
        rec.lastTime = target;
        return true;
      } catch {}
    }
    return false;
  }

  function executeAutoPlay(rec, token) {
    if (removed || !state.supported || !rec?.audio) return;
    if (rec.autoPlayToken !== token || !rec.pendingAutoPlay) return;
    const audio = rec.audio;
    if (audio.isConnected === false || !isElementVisible(audio)) {
      rec.pendingAutoPlay = false;
      return;
    }
    const src = currentAudioSrc(audio);
    if (!src) return;

    // Wait for metadata if we still need to seek to syncTime before starting playback.
    if (typeof rec.pendingSyncTime === 'number' && rec.pendingSyncTime > 0.25) {
      const ready = Number(audio.readyState ?? 0) >= 1 && Number.isFinite(audio.duration) && audio.duration > 0;
      if (!ready) return;
      applyPendingSyncTime(rec);
    }

    if (!audio.paused && !audio.ended) {
      rec.pendingAutoPlay = false;
      return;
    }
    if (typeof audio.play !== 'function') {
      rec.pendingAutoPlay = false;
      return;
    }

    pauseOtherAudios(audio);
    rec.lastProgrammaticPlayAt = Date.now();
    try {
      const res = audio.play();
      if (res && typeof res.then === 'function') {
        res.then(() => {
          if (removed || rec.autoPlayToken !== token) return;
          rec.pendingAutoPlay = false;
          rec.isPlaying = true;
          updateVisibilityWatchdog();
          refreshAllUi();
        }).catch(err => {
          if (removed || rec.autoPlayToken !== token) return;
          const name = err?.name || '';
          if (name === 'NotAllowedError') {
            rec.pendingAutoPlay = false;
            if (!rec.notAllowedNotified) {
              rec.notAllowedNotified = true;
              showNotice('当前窗口尚未允许自动播放音频', '点击播放器播放按钮一次后即可自动续播', 3200);
            }
          } else if (name === 'AbortError') {
            // Transient abort while new blob/stream settles; keep pendingAutoPlay for canplay retry once.
          } else {
            rec.pendingAutoPlay = false;
          }
        });
      } else {
        rec.pendingAutoPlay = false;
        rec.isPlaying = !audio.paused;
      }
    } catch {
      rec.pendingAutoPlay = false;
    }
  }

  function triggerTrackActivation(rec, { reason = 'switch', allowAutoPlay = true } = {}) {
    if (removed || !state.supported || !rec?.audio || rec.kind !== 'side-panel') return;
    const audio = rec.audio;
    const src = currentAudioSrc(audio);
    const fileKey = resolveAudioFileKey(audio, rec.header);
    rec.fileKey = fileKey;
    rec.srcKey = src;

    applyPreferencesToAudio(rec, { forceVolume: true });

    if (!src || !isElementVisible(audio)) return;

    const trackId = `${fileKey}::${src}`;
    if (rec.activatedTrackId === trackId && reason !== 'became-visible-switch') return;

    const handoff = getValidHandoff(fileKey, src);
    const userInitiated = hasActiveUserIntentFor(fileKey);

    rec.activatedTrackId = trackId;
    rec.notAllowedNotified = false;
    lastVisibleSideAudioKey = fileKey || lastVisibleSideAudioKey;
    if (pendingNavUri && fileKey === pendingNavUri) {
      pendingNavUri = '';
      pendingNavAt = 0;
    }

    if (!allowAutoPlay || !userInitiated) {
      rec.pendingAutoPlay = false;
      rec.pendingSyncTime = null;
      return;
    }

    // Determine whether to sync playback position from previous audio track.
    if (config.syncTime && handoff && handoff.time > 0.25 && handoff.fromKey && handoff.fromKey !== fileKey) {
      rec.pendingSyncTime = handoff.time;
    } else {
      rec.pendingSyncTime = null;
    }

    let shouldPlay = false;
    if (config.autoplayMode === 'always') {
      shouldPlay = true;
    } else if (config.autoplayMode === 'follow') {
      shouldPlay = Boolean(handoff?.wasPlaying);
    }

    // Consume handoff once matched to a new track.
    if (handoff && handoff.fromKey !== fileKey) {
      handoffState = null;
    }

    if (!shouldPlay) {
      if (typeof rec.pendingSyncTime === 'number') {
        applyPendingSyncTime(rec);
      }
      rec.pendingAutoPlay = false;
      return;
    }

    rec.autoPlayToken += 1;
    rec.pendingAutoPlay = true;
    rec.canplayRetries = 0;
    executeAutoPlay(rec, rec.autoPlayToken);
  }

  function handleHiddenAudio(rec) {
    const audio = rec?.audio;
    if (!audio) return;
    if (!rec.hiddenPaused) {
      const playing = isAudioPlaybackActive(audio, rec);
      const time = audio.ended
        ? 0
        : (Number.isFinite(audio.currentTime) && audio.currentTime > 0
          ? audio.currentTime
          : rec.lastTime);
      const key = rec.fileKey || rec.srcKey || '';
      if (rec.kind === 'side-panel' && key && (playing || time > 0.25)) {
        handoffState = {
          fromKey: key,
          fromSrc: rec.srcKey || '',
          wasPlaying: playing,
          time: Number.isFinite(time) ? time : 0,
          at: Date.now(),
        };
      }
      rec.hiddenPaused = true;
    }
    rec.pendingAutoPlay = false;
    rec.pendingSyncTime = null;
    if (!audio.paused && typeof audio.pause === 'function') {
      try {
        audio.pause();
      } catch {}
    }
  }

  function syncAudioVisibility(rec) {
    if (removed || !state.supported || !rec?.audio) return false;
    const visible = isElementVisible(rec.audio);
    const changed = visible !== rec.wasVisible;
    rec.wasVisible = visible;

    if (!visible) {
      if (!rec.hiddenPaused || !rec.audio.paused) {
        handleHiddenAudio(rec);
      }
      return changed;
    }

    if (rec.hiddenPaused || changed) {
      rec.hiddenPaused = false;
      const nextKey = resolveAudioFileKey(rec.audio, rec.header);
      const switchedFromOtherTrack = Boolean(nextKey && nextKey !== lastVisibleSideAudioKey);
      applyPreferencesToAudio(rec, { forceVolume: true });
      if (rec.kind === 'side-panel' && switchedFromOtherTrack && hasActiveUserIntentFor(nextKey)) {
        rec.activatedTrackId = '';
        triggerTrackActivation(rec, { reason: 'became-visible-switch', allowAutoPlay: true });
      } else if (rec.kind === 'side-panel' && nextKey) {
        lastVisibleSideAudioKey = nextKey;
      }
    }
    return changed;
  }

  function syncAllVisibility() {
    if (removed || !state.supported) return false;
    let anyChanged = false;
    for (const rec of trackedAudios.values()) {
      if (rec.audio.isConnected === false) continue;
      if (syncAudioVisibility(rec)) anyChanged = true;
    }
    updateVisibilityWatchdog();
    return anyChanged;
  }

  function updateVisibilityWatchdog() {
    if (removed || !state.supported) {
      clearInterval(visibilityWatchTimer);
      visibilityWatchTimer = 0;
      return;
    }
    let needsWatch = false;
    for (const rec of trackedAudios.values()) {
      if (rec.audio.isConnected === false) continue;
      if (!rec.audio.paused || rec.pendingAutoPlay || rec.hiddenPaused) {
        needsWatch = true;
        break;
      }
    }
    if (needsWatch && !visibilityWatchTimer) {
      visibilityWatchTimer = setInterval(() => {
        if (removed) return;
        const route = checkRouteNavigation();
        const changed = syncAllVisibility();
        if (changed || route.conversationChanged || popover.isOpen()) {
          refreshAllUi();
        }
      }, 250);
    } else if (!needsWatch && visibilityWatchTimer) {
      clearInterval(visibilityWatchTimer);
      visibilityWatchTimer = 0;
    }
  }

  function toggleCurrentAudioPlayback(rec) {
    if (!rec?.audio) return;
    const audio = rec.audio;
    if (!audio.paused && !audio.ended) {
      rec.pendingAutoPlay = false;
      try { audio.pause(); } catch {}
    } else {
      pauseOtherAudios(audio);
      if (typeof audio.play === 'function') {
        try {
          const r = audio.play();
          if (r && typeof r.catch === 'function') r.catch(() => {});
        } catch {}
      }
    }
    refreshAllUi();
  }

  // ---- Audio Element Tracking ----

  function attachAudio(audio, info) {
    const initiallyVisible = isElementVisible(audio);
    const initialSrc = currentAudioSrc(audio);
    const initialKey = resolveAudioFileKey(audio, info.header);

    const rec = {
      audio,
      kind: info.kind,
      header: info.header,
      srcKey: initialSrc,
      fileKey: initialKey,
      activatedTrackId: '',
      isPlaying: Boolean(!audio.paused && !audio.ended),
      lastTime: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      userAdjustedVolume: false,
      lastProgrammatic: null,
      lastProgrammaticPlayAt: 0,
      autoPlayToken: 0,
      pendingAutoPlay: false,
      pendingSyncTime: null,
      canplayRetries: 0,
      notAllowedNotified: false,
      wasVisible: initiallyVisible,
      hiddenPaused: !initiallyVisible,
      cleanup: null,
    };

    const onPlay = () => {
      if (removed || !state.supported) return;
      if (!isElementVisible(audio)) {
        handleHiddenAudio(rec);
        refreshAllUi();
        return;
      }
      rec.isPlaying = true;
      pauseOtherAudios(audio);
      updateVisibilityWatchdog();
      refreshAllUi();
    };

    const onPause = () => {
      if (removed) return;
      // Ignore pause caused by src change / detachment; only clear playing state when same track stays mounted & visible.
      const curSrc = currentAudioSrc(audio);
      const curKey = resolveAudioFileKey(audio, rec.header);
      const srcChanged = Boolean(curSrc !== rec.srcKey || (curKey && rec.fileKey && curKey !== rec.fileKey));
      if (!srcChanged && audio.isConnected !== false && isElementVisible(audio)) {
        rec.isPlaying = false;
        rec.pendingAutoPlay = false;
        // If user manually paused the current track, clear any stale "wasPlaying" handoff for follow mode.
        if (handoffState && handoffState.fromKey === rec.fileKey) {
          handoffState = null;
        }
      }
      updateVisibilityWatchdog();
      refreshAllUi();
    };

    const onEnded = () => {
      if (removed) return;
      if (!audio.loop) {
        rec.isPlaying = false;
        rec.pendingAutoPlay = false;
      }
      updateVisibilityWatchdog();
      refreshAllUi();
    };

    const onTimeUpdate = () => {
      if (removed) return;
      if (Number.isFinite(audio.currentTime) && !audio.seeking) {
        if (audio.currentTime > 0 || !audio.paused) {
          rec.lastTime = audio.currentTime;
        }
      }
      if (popover.isOpen() && popoverHeader && rec.header === popoverHeader) {
        popover.refresh();
      }
    };

    const onSeeked = () => {
      if (removed) return;
      if (Number.isFinite(audio.currentTime)) {
        rec.lastTime = audio.currentTime;
      }
      if (popover.isOpen() && popoverHeader && rec.header === popoverHeader) {
        popover.refresh();
      }
    };

    const onVolumeChange = () => {
      if (removed) return;
      if (isProgrammaticEcho(rec, audio)) return;
      if (!isElementVisible(audio)) return;
      rec.userAdjustedVolume = true;
      const muted = Boolean(audio.muted);
      const volume = normalizeVolume(audio.volume, 1);
      const changed = config.rememberedMuted !== muted || Math.abs(config.rememberedVolume - volume) >= 0.01;
      if (changed) {
        config = {
          ...config,
          rememberedMuted: muted,
          rememberedVolume: volume,
        };
        if (config.rememberVolume) {
          schedulePersistRemembered(muted, volume);
        }
      }
      refreshAllUi();
    };

    const onLoadStart = () => {
      if (removed || !state.supported) return;
      const nextSrc = currentAudioSrc(audio);
      const nextKey = resolveAudioFileKey(audio, rec.header);
      if (nextSrc && (nextSrc !== rec.srcKey || (nextKey && nextKey !== rec.fileKey))) {
        if (rec.kind === 'side-panel' && rec.fileKey && rec.fileKey !== nextKey && (rec.isPlaying || rec.lastTime > 0.25)) {
          handoffState = {
            fromKey: rec.fileKey,
            fromSrc: rec.srcKey,
            wasPlaying: rec.isPlaying,
            time: rec.lastTime,
            at: Date.now(),
          };
        }
        rec.lastTime = 0;
        rec.isPlaying = false;
        rec.userAdjustedVolume = false;
        rec.activatedTrackId = '';
        if (rec.kind === 'side-panel') {
          triggerTrackActivation(rec, { reason: 'loadstart', allowAutoPlay: true });
        } else {
          rec.srcKey = nextSrc;
          rec.fileKey = nextKey;
          applyPreferencesToAudio(rec, { forceVolume: true });
        }
        refreshAllUi();
      }
    };

    const onLoadedMetadata = () => {
      if (removed || !state.supported) return;
      if (!isElementVisible(audio)) {
        handleHiddenAudio(rec);
        return;
      }
      if (typeof rec.pendingSyncTime === 'number') {
        const dur = audio.duration;
        if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
          applyPendingSyncTime(rec);
        } else {
          // Non-finite duration stream: drop pending seek so playback never stalls.
          rec.pendingSyncTime = null;
        }
      }
      if (rec.pendingAutoPlay) {
        executeAutoPlay(rec, rec.autoPlayToken);
      }
    };

    const onCanPlay = () => {
      if (removed || !state.supported) return;
      if (!isElementVisible(audio)) return;
      if (rec.pendingAutoPlay && audio.paused && !audio.ended && rec.canplayRetries < 2) {
        rec.canplayRetries += 1;
        executeAutoPlay(rec, rec.autoPlayToken);
      }
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('playing', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('seeked', onSeeked);
    audio.addEventListener('volumechange', onVolumeChange);
    audio.addEventListener('loadstart', onLoadStart);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('canplay', onCanPlay);

    rec.cleanup = () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('playing', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('seeked', onSeeked);
      audio.removeEventListener('volumechange', onVolumeChange);
      audio.removeEventListener('loadstart', onLoadStart);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('canplay', onCanPlay);
    };

    trackedAudios.set(audio, rec);

    if (!initiallyVisible) {
      handleHiddenAudio(rec);
    } else if (rec.kind === 'side-panel') {
      triggerTrackActivation(rec, { reason: 'mount', allowAutoPlay: true });
    } else {
      applyPreferencesToAudio(rec, { forceVolume: true });
    }
    updateVisibilityWatchdog();
    return rec;
  }

  function untrackAudio(audio) {
    const rec = trackedAudios.get(audio);
    if (!rec) return;
    // Preserve handoff when a side-panel audio unmounts during a file/tab switch.
    if (rec.kind === 'side-panel' && rec.fileKey && (rec.isPlaying || rec.lastTime > 0.25)) {
      const now = Date.now();
      if (!handoffState || now - handoffState.at > 200) {
        handoffState = {
          fromKey: rec.fileKey,
          fromSrc: rec.srcKey,
          wasPlaying: rec.isPlaying,
          time: rec.lastTime,
          at: now,
        };
      }
    }
    try {
      rec.cleanup?.();
    } catch {}
    trackedAudios.delete(audio);
    updateVisibilityWatchdog();
  }

  // ---- Header Trigger Mounting ----

  function updateTriggerVisual(btn, header) {
    const iconSlot = btn.querySelector?.('.ag-ap-icon');
    if (iconSlot && iconSlot.dataset.svg !== headphonesAutoSvg) {
      iconSlot.innerHTML = headphonesAutoSvg;
      iconSlot.dataset.svg = headphonesAutoSvg;
    }
    btn.setAttribute('data-mode', config.autoplayMode);
    const hasFeatureDot = config.loop || config.syncTime || config.autoplayMode === 'follow';
    btn.setAttribute('data-dot', hasFeatureDot ? 'true' : 'false');

    const meta = MODE_META[config.autoplayMode] || MODE_META.always;
    const extras = [];
    if (config.syncTime) extras.push('同进度对比');
    if (config.loop) extras.push('单曲循环');
    if (config.rememberVolume) extras.push(formatRememberedSummary(config));
    const suffix = extras.length ? `（${extras.join(' · ')}）` : '';
    const tooltip = `音频预览播放：${meta.title}${suffix} — 点击配置`;
    btn.title = tooltip;
    btn.setAttribute('aria-label', tooltip);
  }

  function createHeaderTrigger(header) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'agy-button agy-button-icon-lg';
    btn.setAttribute(TRIGGER_ATTR, 'true');
    btn.setAttribute('data-testid', 'ag-audio-player-trigger');
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');

    const iconSlot = document.createElement('span');
    iconSlot.className = 'ag-ap-icon';
    const dot = document.createElement('span');
    dot.className = 'ag-ap-dot';
    btn.append(iconSlot, dot);

    btn.addEventListener('pointerdown', event => event.stopPropagation());
    btn.addEventListener('mousedown', event => event.stopPropagation());
    btn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (popover.isOpen() && popoverAnchor === btn) {
        popover.close();
      } else {
        popover.open(btn, header);
      }
    });

    updateTriggerVisual(btn, header);
    return btn;
  }

  function syncHeaderTriggers() {
    const activeHeaders = new Set();
    if (state.supported) {
      for (const rec of trackedAudios.values()) {
        if (rec.kind === 'side-panel' && rec.header && rec.header.isConnected !== false && isElementVisible(rec.audio)) {
          activeHeaders.add(rec.header);
        }
      }
    }

    for (const btn of document.querySelectorAll(`[${TRIGGER_ATTR}]`)) {
      const owner = [...activeHeaders].find(h => h.contains(btn));
      if (!owner) {
        if (popoverAnchor === btn) popover.close();
        btn.remove();
      } else {
        updateTriggerVisual(btn, owner);
      }
    }

    for (const header of activeHeaders) {
      let btn = header.querySelector?.(`[${TRIGGER_ATTR}]`);
      if (!btn) {
        const slot = findHeaderActionsContainer(header);
        if (!slot?.container) continue;
        btn = createHeaderTrigger(header);
        if (slot.before && slot.before.parentElement === slot.container) {
          slot.container.insertBefore(btn, slot.before);
        } else {
          slot.container.append(btn);
        }
      } else {
        updateTriggerVisual(btn, header);
      }
    }
  }

  // ---- Settings -> General Card Mounting ----

  const GENERAL_SETTINGS_TITLE_RE = /^(general|通用|常规)$/i;
  const NON_GENERAL_SETTINGS_TITLE_RE = /^(appearance|外观|voice|语音|permissions|权限|account|账号|账户|models|模型|usage|用量|使用量|browser|浏览器|shortcuts|快捷键|automations|自动化|plugins|插件|mcp|privacy|隐私|remote|远程|billing|账单|editor|编辑器|terminal|终端)$/i;
  const GENERAL_SECTION_HINT_RE = /^(input\s*box|输入框|desktop|桌面|notifications?|通知|startup|启动|updates?|更新|language|语言|advanced(\s+settings)?|高级设置?)$/i;
  const PLUGIN_SETTINGS_ATTRS = [
    'data-ag-video-sound-settings',
    'data-ag-audio-player-settings',
    'data-ag-cn-title-settings',
  ];

  function isOwnOrSiblingPluginCard(el) {
    return Boolean(el && typeof el.hasAttribute === 'function' && PLUGIN_SETTINGS_ATTRS.some(attr => el.hasAttribute(attr)));
  }

  function isInsidePluginCard(el) {
    for (let cur = el; cur; cur = cur.parentElement) {
      if (isOwnOrSiblingPluginCard(cur)) return true;
    }
    return false;
  }

  function normalizeSettingLabel(el) {
    return String(el?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function detectSettingsPageKind(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return 'unknown';
    let sawGeneral = false;
    let sawOther = false;
    for (const node of root.querySelectorAll('[aria-current="page"], [aria-selected="true"], [data-active="true"], [data-state="active"]')) {
      if (isInsidePluginCard(node)) continue;
      const text = normalizeSettingLabel(node);
      if (!text || text.length > 40) continue;
      if (GENERAL_SETTINGS_TITLE_RE.test(text)) sawGeneral = true;
      else if (NON_GENERAL_SETTINGS_TITLE_RE.test(text)) sawOther = true;
    }
    for (const h of root.querySelectorAll('h1, h2')) {
      if (isInsidePluginCard(h)) continue;
      const text = normalizeSettingLabel(h);
      if (!text || text.length > 40) continue;
      if (GENERAL_SETTINGS_TITLE_RE.test(text)) sawGeneral = true;
      else if (NON_GENERAL_SETTINGS_TITLE_RE.test(text)) sawOther = true;
    }
    if (sawGeneral) return 'general';
    if (sawOther) return 'other';
    return 'unknown';
  }

  function findGeneralSettingsContainer() {
    const modal = document.querySelector?.('[aria-label="Settings"]')
      || document.querySelector?.('.settings-modal-container');
    const root = modal || document;
    const pageKind = detectSettingsPageKind(root);
    if (pageKind === 'other') return null;

    const perms = root.querySelector?.('#agent-permissions');
    if (perms?.parentElement) {
      return { container: perms.parentElement, anchor: perms };
    }
    if (!modal) return null;

    let isGeneral = pageKind === 'general';
    if (!isGeneral) {
      for (const h of modal.querySelectorAll?.('h3') || []) {
        if (isInsidePluginCard(h)) continue;
        if (GENERAL_SECTION_HINT_RE.test(normalizeSettingLabel(h))) {
          isGeneral = true;
          break;
        }
      }
    }
    if (!isGeneral) return null;

    for (const attr of PLUGIN_SETTINGS_ATTRS) {
      if (attr === SETTINGS_ATTR) continue;
      const sibling = modal.querySelector?.(`[${attr}]`);
      if (sibling?.parentElement) {
        return { container: sibling.parentElement, anchor: sibling };
      }
    }

    const nativeSections = [];
    for (const card of modal.querySelectorAll?.('.agy-card') || []) {
      if (isInsidePluginCard(card)) continue;
      const sec = card.parentElement;
      if (sec?.parentElement) nativeSections.push(sec);
    }
    if (nativeSections.length > 0) {
      const last = nativeSections[nativeSections.length - 1];
      return { container: last.parentElement, anchor: last };
    }

    for (const box of modal.querySelectorAll?.('.space-y-6') || []) {
      if (isInsidePluginCard(box)) continue;
      const nativeChildren = [...(box.children || [])].filter(ch => !isOwnOrSiblingPluginCard(ch));
      if (nativeChildren.length > 0) {
        return { container: box, anchor: nativeChildren[nativeChildren.length - 1] };
      }
    }

    return null;
  }

  function updateSettingsSection(section) {
    if (!section) return;
    for (const btn of section.querySelectorAll?.('.ag-ap-seg-btn') || []) {
      const m = btn.getAttribute('data-mode');
      btn.setAttribute('aria-pressed', m === config.autoplayMode ? 'true' : 'false');
    }
    for (const btn of section.querySelectorAll?.('.ag-ap-pill-toggle') || []) {
      const key = btn.getAttribute('data-toggle');
      if (key && key in config) {
        btn.setAttribute('aria-pressed', config[key] ? 'true' : 'false');
      }
    }
    const summaryEl = section.querySelector?.('[data-ag-ap-remember-summary]');
    if (summaryEl) {
      const hint = config.rememberVolume
        ? '已开启音量记忆，打开或切换音频将自动沿用此音量。'
        : '已关闭音量记忆，打开音频将使用播放器默认音量。';
      summaryEl.textContent = `当前记录：${formatRememberedSummary(config)}。${hint}`;
    }
    const resetBtn = section.querySelector?.('.ag-ap-reset-btn');
    if (resetBtn) {
      resetBtn.disabled = !config.rememberedMuted && Math.abs(config.rememberedVolume - 1) < 0.01;
    }
  }

  function buildSettingsSection() {
    const section = document.createElement('div');
    section.className = 'space-y-2';
    section.setAttribute(SETTINGS_ATTR, 'true');
    section.setAttribute('data-testid', 'ag-audio-player-settings');

    const headWrap = document.createElement('div');
    headWrap.className = 'flex flex-col gap-1';
    const titleRow = document.createElement('div');
    titleRow.className = 'flex items-center gap-1.5';
    const heading = document.createElement('h3');
    heading.className = 'm-0 font-medium';
    heading.textContent = '音频预览播放';
    const badge = document.createElement('span');
    badge.className = 'ag-ap-badge';
    badge.textContent = 'Audio Player';
    titleRow.append(heading, badge);
    headWrap.append(titleRow);

    const card = document.createElement('div');
    card.className = 'agy-card bg-transparent rounded-xl border border-border overflow-hidden divide-y divide-border';

    // Row 1: Autoplay mode selector
    const row1 = document.createElement('div');
    row1.className = 'py-2.5 px-3 w-full bg-transparent flex justify-between items-center gap-4';
    const row1Left = document.createElement('div');
    row1Left.className = 'flex-1 flex flex-col gap-0.5 min-w-0';
    const row1Label = document.createElement('span');
    row1Label.textContent = '切换音频自动播放';
    const row1Desc = document.createElement('span');
    row1Desc.className = 'text-sm text-muted-foreground';
    row1Desc.textContent = '控制右侧栏打开或切换音频文件时的播放行为（重启客户端或切换会话时不会意外出声）';
    row1Left.append(row1Label, row1Desc);

    const seg = document.createElement('div');
    seg.className = 'ag-ap-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '音频预览自动播放策略');

    for (const mode of VALID_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-ap-seg-btn';
      btn.setAttribute('data-mode', mode);
      btn.setAttribute('data-testid', `ag-audio-player-mode-${mode}`);
      btn.setAttribute('aria-pressed', config.autoplayMode === mode ? 'true' : 'false');
      btn.textContent = MODE_META[mode].short;
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ autoplayMode: mode }, { source: 'settings' });
      });
      seg.append(btn);
    }
    row1.append(row1Left, seg);

    // Row 2: Loop & A/B syncTime toggles
    const row2 = document.createElement('div');
    row2.className = 'py-2.5 px-3 w-full bg-transparent flex justify-between items-center gap-4';
    const row2Left = document.createElement('div');
    row2Left.className = 'flex-1 flex flex-col gap-0.5 min-w-0';
    const row2Label = document.createElement('span');
    row2Label.textContent = '试听对比增强';
    const row2Desc = document.createElement('span');
    row2Desc.className = 'text-sm text-muted-foreground';
    row2Desc.textContent = '支持单曲循环与同进度 A/B 对比（切歌时直接从上一首当前秒数续播）';
    row2Left.append(row2Label, row2Desc);

    const toggles = document.createElement('div');
    toggles.className = 'ag-ap-toggle-group';

    const makePill = (key, label, testId) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-ap-pill-toggle';
      btn.setAttribute('data-toggle', key);
      btn.setAttribute('data-testid', testId);
      btn.setAttribute('aria-pressed', config[key] ? 'true' : 'false');
      btn.textContent = label;
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ [key]: !config[key] }, { source: 'settings' });
      });
      return btn;
    };

    toggles.append(
      makePill('syncTime', '同进度 A/B 对比', 'ag-audio-player-toggle-sync-time'),
      makePill('loop', '单曲循环', 'ag-audio-player-toggle-loop'),
    );
    row2.append(row2Left, toggles);

    // Row 3: Remember volume + Reset
    const row3 = document.createElement('div');
    row3.className = 'py-2.5 px-3 w-full bg-transparent flex justify-between items-center gap-4';
    const row3Left = document.createElement('div');
    row3Left.className = 'flex-1 flex flex-col gap-0.5 min-w-0';
    const row3Label = document.createElement('span');
    row3Label.textContent = '记住上次音量与静音';
    const row3Desc = document.createElement('span');
    row3Desc.className = 'text-sm text-muted-foreground';
    row3Desc.setAttribute('data-ag-ap-remember-summary', 'true');
    row3Left.append(row3Label, row3Desc);

    const row3Actions = document.createElement('div');
    row3Actions.className = 'ag-ap-toggle-group';
    const rememberBtn = makePill('rememberVolume', '记住音量', 'ag-audio-player-toggle-remember-volume');
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ag-ap-reset-btn';
    resetBtn.setAttribute('data-testid', 'ag-audio-player-reset');
    resetBtn.textContent = '重置为有声 100%';
    resetBtn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      void handleResetRemembered();
    });
    row3Actions.append(rememberBtn, resetBtn);
    row3.append(row3Left, row3Actions);

    card.append(row1, row2, row3);
    section.append(headWrap, card);
    updateSettingsSection(section);
    return section;
  }

  function syncSettingsPanel() {
    if (!state.supported) {
      for (const el of document.querySelectorAll(`[${SETTINGS_ATTR}]`)) el.remove();
      return;
    }
    const target = findGeneralSettingsContainer();
    if (!target) {
      for (const el of document.querySelectorAll(`[${SETTINGS_ATTR}]`)) el.remove();
      return;
    }

    let section = target.container.querySelector?.(`[${SETTINGS_ATTR}]`);
    if (!section) {
      section = buildSettingsSection();
      // Place right after Video Sound card if installed, else before CN Title, else after #voice or anchor.
      const videoSoundCard = target.container.querySelector?.('[data-ag-video-sound-settings]');
      const cnTitleCard = target.container.querySelector?.('[data-ag-cn-title-settings]');
      const voice = target.container.querySelector?.('#voice');
      const voiceSection = voice?.parentElement === target.container
        ? voice
        : (voice?.closest?.('.space-y-2')?.parentElement === target.container ? voice.closest('.space-y-2') : null);
      if (videoSoundCard?.parentElement === target.container && typeof videoSoundCard.insertAdjacentElement === 'function') {
        videoSoundCard.insertAdjacentElement('afterend', section);
      } else if (cnTitleCard?.parentElement === target.container && typeof target.container.insertBefore === 'function') {
        target.container.insertBefore(section, cnTitleCard);
      } else {
        const insertAfter = voiceSection || target.anchor;
        if (insertAfter && insertAfter.parentElement === target.container && typeof insertAfter.insertAdjacentElement === 'function') {
          insertAfter.insertAdjacentElement('afterend', section);
        } else {
          target.container.append(section);
        }
      }
    } else {
      updateSettingsSection(section);
    }
  }

  // ---- Config Actions ----

  async function handleUpdateConfig(patch, { source = 'popover' } = {}) {
    if (!patch || typeof patch !== 'object' || removed) return;
    if (!state.supported) {
      showNotice('当前 Antigravity 版本暂不支持音频播放插件', state.message || '', 3600);
      return;
    }

    const next = { ...config };
    const req = { action: 'setConfig' };

    if (patch.autoplayMode !== undefined) {
      const clean = normalizeAutoplayMode(patch.autoplayMode, '');
      if (!clean) return;
      next.autoplayMode = clean;
      req.autoplayMode = clean;
    }
    if (typeof patch.rememberVolume === 'boolean') {
      next.rememberVolume = patch.rememberVolume;
      req.rememberVolume = patch.rememberVolume;
    }
    if (typeof patch.loop === 'boolean') {
      next.loop = patch.loop;
      req.loop = patch.loop;
    }
    if (typeof patch.syncTime === 'boolean') {
      next.syncTime = patch.syncTime;
      req.syncTime = patch.syncTime;
    }

    config = next;

    // Immediately apply loop & volume settings to all visible tracked audios.
    for (const rec of trackedAudios.values()) {
      if (rec.audio.isConnected === false) continue;
      if (isElementVisible(rec.audio)) {
        applyPreferencesToAudio(rec, { forceVolume: typeof patch.rememberVolume === 'boolean' && patch.rememberVolume });
      }
    }
    refreshAllUi();

    if (source === 'popover') {
      if (patch.autoplayMode !== undefined) {
        const meta = MODE_META[next.autoplayMode];
        showNotice(`音频预览已切换为「${meta.title}」`, meta.desc, 2200);
      } else if (typeof patch.syncTime === 'boolean') {
        showNotice(
          patch.syncTime ? '已开启同进度 A/B 对比' : '已关闭同进度 A/B 对比',
          patch.syncTime ? '切换音频时将直接从上一首当前时间点续播' : '切换音频时恢复从 0:00 开始播放',
          2200,
        );
      } else if (typeof patch.loop === 'boolean') {
        showNotice(patch.loop ? '已开启音频单曲循环' : '已关闭音频单曲循环', '', 1800);
      }
    }

    const res = await sendRequest(req);
    if (res?.error) {
      showNotice('保存音频播放配置失败', res.error, 3400);
    } else if (res?.config) {
      config = {
        autoplayMode: normalizeAutoplayMode(res.config.autoplayMode, config.autoplayMode),
        rememberVolume: typeof res.config.rememberVolume === 'boolean' ? res.config.rememberVolume : config.rememberVolume,
        rememberedMuted: typeof res.config.rememberedMuted === 'boolean' ? res.config.rememberedMuted : config.rememberedMuted,
        rememberedVolume: normalizeVolume(res.config.rememberedVolume, config.rememberedVolume),
        loop: typeof res.config.loop === 'boolean' ? res.config.loop : config.loop,
        syncTime: typeof res.config.syncTime === 'boolean' ? res.config.syncTime : config.syncTime,
      };
      if (typeof res.revision === 'number') state.revision = res.revision;
      state.synced = true;
      refreshAllUi();
    }
  }

  async function handleResetRemembered() {
    if (removed || !state.supported) return;
    config = {
      ...config,
      rememberedMuted: false,
      rememberedVolume: 1,
    };
    if (config.rememberVolume) {
      for (const rec of trackedAudios.values()) {
        if (rec.audio.isConnected === false) continue;
        rec.userAdjustedVolume = false;
        if (isElementVisible(rec.audio)) {
          writeAudioVolume(rec, { muted: false, volume: 1 });
        }
      }
    }
    refreshAllUi();
    showNotice('已重置记住的音频音量', '已恢复为有声 · 100%', 2000);

    const res = await sendRequest({ action: 'resetRemembered' });
    if (res?.error) {
      showNotice('重置失败', res.error, 3200);
    }
  }

  // ---- Full Scan & UI Refresh ----

  function refreshAllUi() {
    if (removed) return;
    syncHeaderTriggers();
    syncSettingsPanel();
    if (popover.isOpen()) {
      popover.refresh();
      popover.reposition();
    }
  }

  function scan() {
    if (removed) return;
    ensureGlobalStyle();
    checkRouteNavigation();

    if (!state.supported) {
      for (const audio of [...trackedAudios.keys()]) untrackAudio(audio);
      popover.close();
      syncHeaderTriggers();
      syncSettingsPanel();
      return;
    }

    recordPendingUriFromHeaders();

    const activeSet = new Set();
    const audios = document.querySelectorAll?.('audio') || [];
    for (const audio of audios) {
      const info = classifyAudio(audio);
      if (!info) continue;
      activeSet.add(audio);

      const existing = trackedAudios.get(audio);
      if (!existing) {
        attachAudio(audio, info);
      } else {
        existing.kind = info.kind;
        existing.header = info.header;
        const nextSrc = currentAudioSrc(audio);
        const nextKey = resolveAudioFileKey(audio, info.header);
        const keyChanged = Boolean(nextKey && existing.fileKey && nextKey !== existing.fileKey);
        const srcChanged = Boolean(nextSrc && nextSrc !== existing.srcKey);

        if (keyChanged || srcChanged) {
          if (existing.kind === 'side-panel' && existing.fileKey && existing.fileKey !== nextKey && (existing.isPlaying || existing.lastTime > 0.25)) {
            handoffState = {
              fromKey: existing.fileKey,
              fromSrc: existing.srcKey,
              wasPlaying: existing.isPlaying,
              time: existing.lastTime,
              at: Date.now(),
            };
          }
          if (keyChanged) {
            existing.lastTime = 0;
            existing.isPlaying = false;
            existing.userAdjustedVolume = false;
            existing.activatedTrackId = '';
          }
          if (!isElementVisible(audio)) {
            existing.srcKey = nextSrc;
            existing.fileKey = nextKey;
            handleHiddenAudio(existing);
          } else if (existing.kind === 'side-panel') {
            triggerTrackActivation(existing, { reason: 'src-change', allowAutoPlay: true });
          } else {
            existing.srcKey = nextSrc;
            existing.fileKey = nextKey;
            applyPreferencesToAudio(existing, { forceVolume: true });
          }
        } else {
          if (!nextSrc && existing.srcKey) {
            // Blob URL cleared transiently while switching files; keep handoff intact and reset srcKey so next blob triggers cleanly.
            if (existing.kind === 'side-panel' && existing.fileKey && (existing.isPlaying || existing.lastTime > 0.25)) {
              handoffState = {
                fromKey: existing.fileKey,
                fromSrc: existing.srcKey,
                wasPlaying: existing.isPlaying,
                time: existing.lastTime,
                at: Date.now(),
              };
            }
            existing.srcKey = '';
            existing.activatedTrackId = '';
          }
          syncAudioVisibility(existing);
        }
      }
    }

    for (const audio of [...trackedAudios.keys()]) {
      if (!activeSet.has(audio)) untrackAudio(audio);
    }

    // If a File Viewer header is visible showing a non-audio file (no visible side-panel audio),
    // clear lastVisibleSideAudioKey so switching back to the previous audio file still auto-plays.
    let hasVisibleSideAudio = false;
    for (const rec of trackedAudios.values()) {
      if (rec.kind === 'side-panel' && rec.audio.isConnected !== false && isElementVisible(rec.audio)) {
        hasVisibleSideAudio = true;
        break;
      }
    }
    if (!hasVisibleSideAudio && lastVisibleSideAudioKey) {
      const headers = document.querySelectorAll?.('[aria-label="File Viewer header"], .group\\/file-row') || [];
      for (const h of headers) {
        if (!isElementVisible(h)) continue;
        const uri = resolveHeaderUri(h);
        if (uri && uri !== lastVisibleSideAudioKey) {
          lastVisibleSideAudioKey = '';
          break;
        }
      }
    }

    updateVisibilityWatchdog();
    refreshAllUi();
  }

  function scheduleRevealRecheck() {
    if (removed) return;
    clearTimeout(revealRecheckTimer);
    revealRecheckTimer = setTimeout(() => {
      revealRecheckTimer = 0;
      if (removed) return;
      const changed = syncAllVisibility();
      if (changed) refreshAllUi();
    }, 180);
  }

  function schedule() {
    if (!scheduled && !removed) {
      scheduled = setTimeout(() => {
        scheduled = 0;
        scan();
      }, 35);
    }
  }

  // ---- Global Listeners ----

  function isPluginUiTarget(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    if (path.includes(popover.host) || (popoverAnchor && path.includes(popoverAnchor))) return true;
    for (const node of path) {
      if (node?.hasAttribute?.(TRIGGER_ATTR) || node?.hasAttribute?.(SETTINGS_ATTR)) return true;
    }
    return false;
  }

  function isAudioControlTarget(event) {
    const target = event?.target;
    if (!target) return false;
    if (target.tagName?.toUpperCase() === 'AUDIO') return true;
    return Boolean(target.closest?.('audio'));
  }

  function isNonPlayNavTarget(event) {
    const target = event?.target;
    const btn = target?.closest?.('button, [role="button"]');
    if (!btn) return false;
    const testId = (btn.getAttribute?.('data-testid') || '').toLowerCase();
    if (testId === 'sidebar-toggle' || testId.includes('close')) return true;
    const label = `${btn.getAttribute?.('aria-label') || ''} ${btn.title || ''}`.toLowerCase();
    if (/\bclose\b|关闭|toggle sidebar|收起/.test(label)) return true;
    return false;
  }

  function onGlobalPointerDown(event) {
    if (popover.isOpen() && !isPluginUiTarget(event)) {
      popover.close();
    }
    if (isPluginUiTarget(event) || isAudioControlTarget(event) || isNonPlayNavTarget(event)) return;
    // Capture current playback state BEFORE React reacts to the click (unmount / src swap / tab switch).
    captureActiveSideAudioHandoff('gesture');
    lastUserNavAt = Date.now();
    lastUserNavPathname = safePathname();
  }

  function onGlobalClick(event) {
    if (isPluginUiTarget(event) || isAudioControlTarget(event) || isNonPlayNavTarget(event)) return;
    lastUserNavAt = Date.now();
    lastUserNavPathname = safePathname();
    schedule();
  }

  function onGlobalKeyDown(event) {
    if (event.key === 'Escape' && popover.isOpen()) {
      event.stopPropagation();
      popover.close();
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      const target = event?.target;
      const tag = target?.tagName?.toUpperCase?.() || '';
      const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(target?.isContentEditable);
      if (!isEditable && !isAudioControlTarget(event) && !isPluginUiTarget(event)) {
        captureActiveSideAudioHandoff('gesture');
        lastUserNavAt = Date.now();
        lastUserNavPathname = safePathname();
      }
    }
  }

  function onWindowResize() {
    if (popover.isOpen()) popover.reposition();
  }

  function onDocumentVisibility() {
    if (document.hidden) {
      // Do not force-pause when user simply switches macOS app while listening to BGM,
      // only check sidebar/DOM visibility when returning.
    } else {
      schedule();
    }
  }

  document.addEventListener('pointerdown', onGlobalPointerDown, true);
  document.addEventListener('click', onGlobalClick, true);
  document.addEventListener('keydown', onGlobalKeyDown, true);
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('popstate', schedule);
  document.addEventListener('visibilitychange', onDocumentVisibility);

  const VISIBILITY_ATTRS = new Set(['hidden', 'style', 'class', 'aria-hidden', 'inert', 'data-split-transition']);

  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver(mutations => {
        let shouldScan = false;
        let touchedVisibility = false;
        for (const m of mutations) {
          if (m.type === 'attributes') {
            if (m.target?.tagName?.toUpperCase() === 'AUDIO') {
              shouldScan = true;
              continue;
            }
            if (m.attributeName === 'data-uri') {
              shouldScan = true;
              continue;
            }
            if (VISIBILITY_ATTRS.has(m.attributeName) && trackedAudios.size > 0) {
              for (const audio of trackedAudios.keys()) {
                if (m.target === audio || m.target?.contains?.(audio)) {
                  touchedVisibility = true;
                  shouldScan = true;
                  break;
                }
              }
            }
            continue;
          }
          if (m.addedNodes?.length || m.removedNodes?.length) {
            shouldScan = true;
          }
        }
        if (touchedVisibility) {
          syncAllVisibility();
          scheduleRevealRecheck();
        }
        if (shouldScan) schedule();
      })
    : null;

  if (observer && document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'controls', 'data-uri', 'hidden', 'style', 'class', 'aria-hidden', 'inert', 'data-split-transition'],
    });
  }

  // ---- Public Bridge API ----

  window[KEY] = {
    version: VERSION,
    build: BUILD,
    inspect() {
      let sidePanelAudios = 0;
      let inlineAudios = 0;
      let visibleAudios = 0;
      let playingAudios = 0;
      for (const rec of trackedAudios.values()) {
        if (rec.kind === 'side-panel') sidePanelAudios += 1;
        else inlineAudios += 1;
        if (isElementVisible(rec.audio)) visibleAudios += 1;
        if (!rec.audio.paused && !rec.audio.ended) playingAudios += 1;
      }
      return {
        version: VERSION,
        build: BUILD,
        supported: state.supported,
        synced: state.synced,
        revision: state.revision,
        config: { ...config },
        trackedAudios: trackedAudios.size,
        sidePanelAudios,
        inlineAudios,
        visibleAudios,
        playingAudios,
        mountedTriggers: document.querySelectorAll?.(`[${TRIGGER_ATTR}]`)?.length ?? 0,
        settingsMounted: Boolean(document.querySelector?.(`[${SETTINGS_ATTR}]`)),
        popoverOpen: popover.isOpen(),
      };
    },
    update(payload = {}) {
      if (removed || !payload || typeof payload !== 'object') return;
      const wasSynced = state.synced;
      const prevConfig = { ...config };

      if (typeof payload.supported === 'boolean') state.supported = payload.supported;
      if (typeof payload.message === 'string') state.message = payload.message;
      if (typeof payload.revision === 'number') state.revision = payload.revision;
      if (payload.config && typeof payload.config === 'object') {
        config = {
          autoplayMode: normalizeAutoplayMode(payload.config.autoplayMode, config.autoplayMode),
          rememberVolume: typeof payload.config.rememberVolume === 'boolean' ? payload.config.rememberVolume : config.rememberVolume,
          rememberedMuted: typeof payload.config.rememberedMuted === 'boolean' ? payload.config.rememberedMuted : config.rememberedMuted,
          rememberedVolume: normalizeVolume(payload.config.rememberedVolume, config.rememberedVolume),
          loop: typeof payload.config.loop === 'boolean' ? payload.config.loop : config.loop,
          syncTime: typeof payload.config.syncTime === 'boolean' ? payload.config.syncTime : config.syncTime,
        };
        state.synced = true;
      }

      const prefsChanged = !wasSynced
        || config.loop !== prevConfig.loop
        || config.rememberVolume !== prevConfig.rememberVolume
        || config.rememberedMuted !== prevConfig.rememberedMuted
        || Math.abs(config.rememberedVolume - prevConfig.rememberedVolume) >= 0.01;

      if (state.supported && prefsChanged) {
        for (const rec of trackedAudios.values()) {
          if (rec.audio.isConnected === false) continue;
          if (isElementVisible(rec.audio)) {
            applyPreferencesToAudio(rec, { forceVolume: !wasSynced && !rec.userAdjustedVolume });
          }
        }
      }

      scan();
    },
    takeRequest(requestId) {
      const req = pendingRequests.get(requestId);
      if (!req) return null;
      pendingRequests.delete(requestId);
      return req;
    },
    complete(requestId, result) {
      const resolve = requestResolvers.get(requestId);
      if (resolve) resolve(result);
    },
    setConfig(patch) {
      return handleUpdateConfig(patch, { source: 'api' });
    },
    remove() {
      if (removed) return;
      removed = true;
      clearTimeout(scheduled);
      clearTimeout(revealRecheckTimer);
      clearInterval(visibilityWatchTimer);
      visibilityWatchTimer = 0;
      clearTimeout(rememberTimer);
      observer?.disconnect();
      document.removeEventListener('pointerdown', onGlobalPointerDown, true);
      document.removeEventListener('click', onGlobalClick, true);
      document.removeEventListener('keydown', onGlobalKeyDown, true);
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('popstate', schedule);
      document.removeEventListener('visibilitychange', onDocumentVisibility);
      for (const audio of [...trackedAudios.keys()]) untrackAudio(audio);
      for (const el of document.querySelectorAll?.(`[${TRIGGER_ATTR}]`) || []) el.remove();
      for (const el of document.querySelectorAll?.(`[${SETTINGS_ATTR}]`) || []) el.remove();
      popover.remove();
      notice.remove();
      globalStyle.remove();
      pendingRequests.clear();
      for (const resolve of requestResolvers.values()) {
        try { resolve({ error: '插件已停用' }); } catch {}
      }
      requestResolvers.clear();
      if (window[KEY]) delete window[KEY];
    },
  };

  scan();
  if (typeof window[BINDING] === 'function') {
    void sendRequest({ action: 'sync' });
  }
})();
