(() => {
  const KEY = '__antigravityVideoSoundV1';
  const BINDING = '__antigravityVideoSoundRequestV1';
  const VERSION = '1.0.2';
  const BUILD = '1.0.1-1';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.build === BUILD) return;
  window[KEY]?.remove();

  const STYLE_ID = 'ag-video-sound-global-style-v1';
  const TRIGGER_ATTR = 'data-ag-video-sound-trigger';
  const SETTINGS_ATTR = 'data-ag-video-sound-settings';
  const VALID_MODES = ['unmuted', 'remember', 'muted'];
  const PROGRAMMATIC_WINDOW_MS = 220;
  const REMEMBER_DEBOUNCE_MS = 250;
  const REQUEST_TIMEOUT_MS = 5000;

  const MODE_META = {
    unmuted: {
      short: '默认有声',
      title: '默认有声',
      desc: '打开视频预览时自动取消静音',
    },
    remember: {
      short: '记住上次',
      title: '记住上次状态',
      desc: '沿用上次调节的静音状态与音量',
    },
    muted: {
      short: '默认静音',
      title: '默认静音',
      desc: '保持 Antigravity 原生默认静音',
    },
  };

  let state = {
    supported: true,
    message: '',
    synced: false,
    revision: 0,
  };
  let config = {
    mode: 'unmuted',
    rememberedMuted: false,
    rememberedVolume: 1,
  };
  let removed = false;
  let scheduled = 0;
  let revealRecheckTimer = 0;
  let visibilityWatchTimer = 0;
  let rememberTimer = 0;
  let pendingRememberPayload = null;
  let popoverAnchor = null;
  let popoverHeader = null;

  const trackedVideos = new Map();
  const pendingRequests = new Map();
  const requestResolvers = new Map();

  // ---- Icons ----

  const volumeOnSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  const volumeLowSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>';
  const volumeMutedSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/></svg>';
  const checkSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const historySvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>';

  // ---- Helpers ----

  function normalizeMode(value, fallback = 'unmuted') {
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

  function currentVideoSrc(video) {
    if (!video) return '';
    const raw = (typeof video.currentSrc === 'string' && video.currentSrc)
      || (typeof video.getAttribute === 'function' && video.getAttribute('src'))
      || (typeof video.src === 'string' && video.src)
      || '';
    return raw.trim();
  }

  function hasControls(video) {
    return Boolean(video && (video.controls || video.hasAttribute?.('controls')));
  }

  function hasAutoPlay(video) {
    return Boolean(video && (video.autoplay || video.hasAttribute?.('autoplay')));
  }

  function isHeaderElement(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const aria = el.getAttribute('aria-label') || '';
    const cls = typeof el.className === 'string' ? el.className : '';
    const looksLikeHeader = /(?:^|\s)header$/i.test(aria) || cls.includes('group/file-row');
    if (!looksLikeHeader) return false;
    return !el.querySelector?.('video');
  }

  function findSidePanelHeader(video) {
    let prev = video;
    let cur = video?.parentElement || null;
    for (let i = 0; cur && cur !== document.body && cur !== document.documentElement && i < 24; i++, prev = cur, cur = cur.parentElement) {
      const children = cur.children || [];
      for (const child of children) {
        if (child === prev) continue;
        if (isHeaderElement(child)) return child;
      }
    }
    return null;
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

  function classifyVideo(video) {
    if (!video || !video.tagName || video.tagName.toUpperCase() !== 'VIDEO') return null;
    if (video.isConnected === false) return null;
    const testId = video.getAttribute?.('data-testid') || '';
    if (testId === 'media-modal-video' || testId === 'media-link-preview-video') return null;
    if (video.closest?.('[data-testid="media-modal-video-player"]')) return null;
    const cls = typeof video.className === 'string' ? video.className : '';
    if (/\bpointer-events-none\b/.test(cls)) return null;
    if (!hasControls(video)) return null;

    const header = findSidePanelHeader(video);
    return {
      kind: header ? 'side-panel' : 'inline',
      header,
    };
  }

  function resolveDesiredAudio(cfg = config, currentVolume = 1) {
    const mode = normalizeMode(cfg.mode);
    const curVol = normalizeVolume(currentVolume, 1);
    const remVol = normalizeVolume(cfg.rememberedVolume, 1);

    if (mode === 'muted') {
      return { muted: true, volume: null };
    }
    if (mode === 'remember') {
      if (cfg.rememberedMuted) {
        return { muted: true, volume: remVol };
      }
      return { muted: false, volume: remVol > 0 ? remVol : 0.5 };
    }
    // mode === 'unmuted'
    return { muted: false, volume: curVol === 0 ? (remVol > 0 ? remVol : 0.5) : null };
  }

  function effectiveIconState(video = null) {
    if (video) {
      const muted = Boolean(video.muted);
      const vol = normalizeVolume(video.volume, 1);
      if (muted || vol === 0) return { muted: true, low: false };
      return { muted: false, low: vol < 0.5 };
    }
    if (config.mode === 'muted') return { muted: true, low: false };
    if (config.mode === 'remember') {
      const vol = normalizeVolume(config.rememberedVolume, 1);
      if (config.rememberedMuted || vol === 0) return { muted: true, low: false };
      return { muted: false, low: vol < 0.5 };
    }
    return { muted: false, low: false };
  }

  // ---- Global styles ----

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
    [${TRIGGER_ATTR}][data-mode="unmuted"] {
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
    [${TRIGGER_ATTR}] .ag-vs-dot {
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
    [${TRIGGER_ATTR}][data-mode="remember"] .ag-vs-dot {
      display: block;
    }
    [${SETTINGS_ATTR}] .ag-vs-seg {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border-radius: 9px;
      background: var(--secondary, color-mix(in srgb, currentColor 7%, transparent));
      border: 1px solid var(--border, color-mix(in srgb, currentColor 14%, transparent));
      flex-shrink: 0;
    }
    [${SETTINGS_ATTR}] .ag-vs-seg-btn {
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
    [${SETTINGS_ATTR}] .ag-vs-seg-btn:hover {
      color: var(--foreground, inherit);
    }
    [${SETTINGS_ATTR}] .ag-vs-seg-btn[aria-pressed="true"] {
      background: var(--background, #fff);
      color: var(--foreground, inherit);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }
    [${SETTINGS_ATTR}] .ag-vs-reset-btn {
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
    [${SETTINGS_ATTR}] .ag-vs-reset-btn:hover:not(:disabled) {
      background: var(--secondary, color-mix(in srgb, currentColor 8%, transparent));
    }
    [${SETTINGS_ATTR}] .ag-vs-reset-btn:disabled {
      opacity: 0.45;
      cursor: default;
    }
    [${SETTINGS_ATTR}] .ag-vs-badge {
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
    const host = document.createElement('ag-video-sound-notice');
    host.setAttribute('data-ag-video-sound-notice', 'true');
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
    closeBtn.setAttribute('aria-label', '关闭视频声音提示');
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
      return { isOpen: () => false, open() {}, close() {}, refresh() {}, remove() {} };
    }
    const host = document.createElement('ag-video-sound-popover');
    host.setAttribute('data-ag-video-sound-popover', 'true');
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
          width: 264px;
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
    panel.setAttribute('aria-label', '视频预览声音模式');

    const head = document.createElement('div');
    head.className = 'head';
    const headTitle = document.createElement('span');
    headTitle.className = 'head-title';
    headTitle.textContent = '视频预览声音';
    const headTag = document.createElement('span');
    headTag.className = 'head-tag';
    headTag.textContent = '全局配置';
    head.append(headTitle, headTag);

    const optionsWrap = document.createElement('div');
    optionsWrap.className = 'options';

    const optionButtons = new Map();
    const modeDefs = [
      { mode: 'unmuted', icon: volumeOnSvg },
      { mode: 'remember', icon: historySvg },
      { mode: 'muted', icon: volumeMutedSvg },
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
        void handleSelectMode(def.mode, { source: 'popover', closeAfter: true });
      });

      optionsWrap.append(btn);
      optionButtons.set(def.mode, { btn, descEl });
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
      const targetRec = findPrimaryVideoForHeader(popoverHeader);
      if (targetRec) {
        toggleCurrentVideoMute(targetRec);
        refresh();
      }
    });
    footer.append(footerStatus, footerToggle);

    panel.append(head, optionsWrap, footer);
    root.append(panel);

    let open = false;

    function position(anchor) {
      if (!anchor || !host.style) return;
      const rect = typeof anchor.getBoundingClientRect === 'function'
        ? anchor.getBoundingClientRect()
        : { left: 100, right: 128, top: 40, bottom: 68 };
      const vw = typeof window.innerWidth === 'number' && window.innerWidth > 0 ? window.innerWidth : 1280;
      const vh = typeof window.innerHeight === 'number' && window.innerHeight > 0 ? window.innerHeight : 800;
      const panelWidth = 264;
      const panelHeight = 228;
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
        const selected = config.mode === mode;
        refs.btn.setAttribute('aria-checked', selected ? 'true' : 'false');
        if (mode === 'remember') {
          refs.descEl.textContent = `沿用上次状态（当前：${formatRememberedSummary(config)}）`;
        }
      }
      const targetRec = findPrimaryVideoForHeader(popoverHeader);
      if (targetRec && targetRec.video) {
        const v = targetRec.video;
        const pct = Math.round(normalizeVolume(v.volume, 1) * 100);
        footer.hidden = false;
        footerStatus.textContent = v.muted ? `当前视频：静音` : `当前视频：有声 · ${pct}%`;
        footerToggle.textContent = v.muted ? '取消静音' : '静音当前';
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

  // ---- Video Tracking & Audio Policy ----

  function findPrimaryVideoForHeader(header) {
    if (!header) return null;
    let fallback = null;
    for (const rec of trackedVideos.values()) {
      if (rec.kind !== 'side-panel' || rec.header !== header) continue;
      if (rec.video.isConnected === false) continue;
      if (isElementVisible(rec.video)) return rec;
      if (!fallback) fallback = rec;
    }
    return fallback;
  }

  function writeVideoAudio(rec, { muted, volume }) {
    const video = rec.video;
    if (!video) return;
    const nextMuted = Boolean(muted);
    const nextVolume = typeof volume === 'number' && Number.isFinite(volume)
      ? normalizeVolume(volume, 1)
      : normalizeVolume(video.volume, 1);

    rec.lastProgrammatic = {
      muted: nextMuted,
      volume: nextVolume,
      at: Date.now(),
    };

    try {
      video.defaultMuted = nextMuted;
    } catch {}
    if (!nextMuted && typeof video.removeAttribute === 'function') {
      try {
        video.removeAttribute('muted');
      } catch {}
    }
    if (typeof volume === 'number' && Number.isFinite(volume)) {
      try {
        if (Math.abs(Number(video.volume ?? 1) - nextVolume) >= 0.005) {
          video.volume = nextVolume;
        }
      } catch {}
    }
    try {
      if (Boolean(video.muted) !== nextMuted) {
        video.muted = nextMuted;
      }
    } catch {}
  }

  function suppressHiddenVideo(rec) {
    const video = rec?.video;
    if (!video) return;
    if (!rec.suppressedByHidden) {
      rec.wasPlayingBeforeHide = Boolean(!video.paused && !video.ended);
      rec.savedBeforeHide = {
        muted: Boolean(video.muted),
        volume: normalizeVolume(video.volume, 1),
      };
      rec.modeWhenHidden = config.mode;
      rec.suppressedByHidden = true;
    }
    writeVideoAudio(rec, { muted: true });
    if (!video.paused && typeof video.pause === 'function') {
      try {
        video.pause();
      } catch {}
    }
  }

  function tryResumeAutoPlay(rec) {
    const video = rec.video;
    if (!video || !rec.hadAutoPlay || video.muted) return;
    if (!isElementVisible(video)) return;
    if (!video.paused || video.ended) return;
    if (typeof video.play !== 'function') return;
    try {
      const result = video.play();
      if (result && typeof result.catch === 'function') {
        result.catch(err => {
          if (removed) return;
          if (err && err.name === 'NotAllowedError' && !rec.notAllowedNotified) {
            rec.notAllowedNotified = true;
            showNotice('已为你取消视频静音', '当前窗口尚未激活有声自动播放，点击视频即可播放', 3200);
          }
        });
      }
    } catch {}
  }

  function tryResumePlayback(rec) {
    const video = rec.video;
    if (!video || !isElementVisible(video)) return;
    if (!video.paused || video.ended) return;
    if (typeof video.play !== 'function') return;
    try {
      const result = video.play();
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {}
  }

  function applyAudioToVideo(rec, { force = false, reason = 'initial' } = {}) {
    if (removed || !state.supported || !rec?.video) return;
    if (!isElementVisible(rec.video)) {
      rec.pendingInitialApply = true;
      suppressHiddenVideo(rec);
      return;
    }
    if (!force && rec.userOverridden) return;

    rec.suppressedByHidden = false;
    rec.pendingInitialApply = false;
    const desired = resolveDesiredAudio(config, rec.video.volume);
    writeVideoAudio(rec, desired);
    rec.appliedRevision = state.synced ? state.revision : 0;
    rec.srcKey = currentVideoSrc(rec.video) || rec.srcKey;

    if (!desired.muted && (reason === 'initial' || reason === 'src-change' || reason === 'sync-initial' || reason === 'metadata' || reason === 'became-visible')) {
      tryResumeAutoPlay(rec);
    } else if (desired.muted && reason === 'became-visible' && rec.hadAutoPlay) {
      tryResumePlayback(rec);
    }
  }

  function syncVideoVisibility(rec) {
    if (removed || !state.supported || !rec?.video) return false;
    const visible = isElementVisible(rec.video);
    const changed = visible !== rec.wasVisible;
    rec.wasVisible = visible;

    if (!visible) {
      if (!rec.suppressedByHidden || !rec.video.muted || !rec.video.paused) {
        suppressHiddenVideo(rec);
      }
      return changed;
    }

    if (rec.suppressedByHidden) {
      const wasPending = rec.pendingInitialApply;
      const modeChangedWhileHidden = rec.modeWhenHidden && rec.modeWhenHidden !== config.mode;
      const saved = rec.savedBeforeHide;
      const shouldResume = rec.wasPlayingBeforeHide;
      rec.suppressedByHidden = false;
      rec.savedBeforeHide = null;
      rec.wasPlayingBeforeHide = false;
      rec.modeWhenHidden = '';

      if (wasPending || modeChangedWhileHidden || !saved) {
        rec.pendingInitialApply = false;
        if (modeChangedWhileHidden) rec.userOverridden = false;
        applyAudioToVideo(rec, { force: true, reason: 'became-visible' });
      } else {
        writeVideoAudio(rec, saved);
        if (shouldResume) tryResumePlayback(rec);
      }
    }
    return changed;
  }

  function syncAllVisibility() {
    if (removed || !state.supported) return false;
    let anyChanged = false;
    for (const rec of trackedVideos.values()) {
      if (rec.video.isConnected === false) continue;
      if (syncVideoVisibility(rec)) anyChanged = true;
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
    for (const rec of trackedVideos.values()) {
      if (rec.video.isConnected === false) continue;
      if (!rec.video.paused || !rec.video.muted || rec.suppressedByHidden) {
        needsWatch = true;
        break;
      }
    }
    if (needsWatch && !visibilityWatchTimer) {
      visibilityWatchTimer = setInterval(() => {
        if (removed) return;
        const changed = syncAllVisibility();
        if (changed) refreshAllUi();
      }, 250);
    } else if (!needsWatch && visibilityWatchTimer) {
      clearInterval(visibilityWatchTimer);
      visibilityWatchTimer = 0;
    }
  }

  function toggleCurrentVideoMute(rec) {
    if (!rec?.video) return;
    const video = rec.video;
    const nextMuted = !Boolean(video.muted);
    const curVol = normalizeVolume(video.volume, 1);
    const remVol = normalizeVolume(config.rememberedVolume, 1);
    const nextVolume = !nextMuted && curVol === 0 ? (remVol > 0 ? remVol : 0.5) : curVol;

    rec.userOverridden = true;
    writeVideoAudio(rec, { muted: nextMuted, volume: nextVolume });

    config = {
      ...config,
      rememberedMuted: nextMuted,
      rememberedVolume: nextVolume,
    };
    schedulePersistRemembered(nextMuted, nextVolume);
    refreshAllUi();
  }

  function isProgrammaticEcho(rec, video) {
    const mark = rec.lastProgrammatic;
    if (!mark) return false;
    if (Date.now() - mark.at > PROGRAMMATIC_WINDOW_MS) {
      rec.lastProgrammatic = null;
      return false;
    }
    const curMuted = Boolean(video.muted);
    const curVol = normalizeVolume(video.volume, 1);
    return curMuted === mark.muted && Math.abs(curVol - mark.volume) < 0.015;
  }

  function attachVideo(video, info) {
    const initiallyVisible = isElementVisible(video);
    const rec = {
      video,
      kind: info.kind,
      header: info.header,
      srcKey: currentVideoSrc(video),
      appliedRevision: -1,
      userOverridden: false,
      lastProgrammatic: null,
      hadAutoPlay: hasAutoPlay(video),
      notAllowedNotified: false,
      wasVisible: initiallyVisible,
      suppressedByHidden: false,
      pendingInitialApply: !initiallyVisible,
      wasPlayingBeforeHide: false,
      savedBeforeHide: null,
      modeWhenHidden: '',
      cleanup: null,
    };

    const onVolumeChange = () => {
      if (removed) return;
      if (isProgrammaticEcho(rec, video)) return;
      if (!isElementVisible(video)) {
        suppressHiddenVideo(rec);
        return;
      }
      rec.userOverridden = true;
      const muted = Boolean(video.muted);
      const volume = normalizeVolume(video.volume, 1);
      const changed = config.rememberedMuted !== muted || Math.abs(config.rememberedVolume - volume) >= 0.01;
      if (changed) {
        config = {
          ...config,
          rememberedMuted: muted,
          rememberedVolume: volume,
        };
        schedulePersistRemembered(muted, volume);
      }
      refreshAllUi();
    };

    const onPlayAttempt = () => {
      if (removed || !state.supported) return;
      if (!isElementVisible(video)) {
        suppressHiddenVideo(rec);
        refreshAllUi();
      } else {
        updateVisibilityWatchdog();
      }
    };

    const onLoadStart = () => {
      if (removed || !state.supported) return;
      const nextSrc = currentVideoSrc(video);
      if (nextSrc && nextSrc !== rec.srcKey) {
        rec.srcKey = nextSrc;
        rec.userOverridden = false;
        rec.notAllowedNotified = false;
        rec.savedBeforeHide = null;
        if (!isElementVisible(video)) {
          rec.pendingInitialApply = true;
          rec.wasVisible = false;
          suppressHiddenVideo(rec);
        } else {
          rec.wasVisible = true;
          applyAudioToVideo(rec, { force: true, reason: 'src-change' });
        }
        refreshAllUi();
      }
    };

    const onLoadedMetadata = () => {
      if (removed || !state.supported) return;
      if (!isElementVisible(video)) {
        suppressHiddenVideo(rec);
        return;
      }
      if (rec.suppressedByHidden) {
        syncVideoVisibility(rec);
        refreshAllUi();
        return;
      }
      if (rec.userOverridden) return;
      const desired = resolveDesiredAudio(config, video.volume);
      if (Boolean(video.muted) !== desired.muted) {
        applyAudioToVideo(rec, { force: true, reason: 'metadata' });
        refreshAllUi();
      }
    };

    video.addEventListener('volumechange', onVolumeChange);
    video.addEventListener('play', onPlayAttempt);
    video.addEventListener('playing', onPlayAttempt);
    video.addEventListener('loadstart', onLoadStart);
    video.addEventListener('loadedmetadata', onLoadedMetadata);

    rec.cleanup = () => {
      video.removeEventListener('volumechange', onVolumeChange);
      video.removeEventListener('play', onPlayAttempt);
      video.removeEventListener('playing', onPlayAttempt);
      video.removeEventListener('loadstart', onLoadStart);
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
    };

    trackedVideos.set(video, rec);
    if (!initiallyVisible) {
      rec.pendingInitialApply = true;
      suppressHiddenVideo(rec);
    } else {
      applyAudioToVideo(rec, { force: true, reason: 'initial' });
    }
    updateVisibilityWatchdog();
    return rec;
  }

  function untrackVideo(video) {
    const rec = trackedVideos.get(video);
    if (!rec) return;
    try {
      rec.cleanup?.();
    } catch {}
    trackedVideos.delete(video);
    updateVisibilityWatchdog();
  }

  // ---- Header Trigger Mounting ----

  function updateTriggerVisual(btn, header) {
    const rec = findPrimaryVideoForHeader(header);
    const iconState = effectiveIconState(rec?.video || null);
    const iconSvg = iconState.muted ? volumeMutedSvg : iconState.low ? volumeLowSvg : volumeOnSvg;
    const iconSlot = btn.querySelector?.('.ag-vs-icon');
    if (iconSlot && iconSlot.dataset.svg !== iconSvg) {
      iconSlot.innerHTML = iconSvg;
      iconSlot.dataset.svg = iconSvg;
    }
    btn.setAttribute('data-mode', config.mode);
    const meta = MODE_META[config.mode] || MODE_META.unmuted;
    const suffix = config.mode === 'remember' ? `（${formatRememberedSummary(config)}）` : '';
    const tooltip = `视频预览声音：${meta.title}${suffix} — 点击切换`;
    btn.title = tooltip;
    btn.setAttribute('aria-label', tooltip);
  }

  function createHeaderTrigger(header) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'agy-button agy-button-icon-lg';
    btn.setAttribute(TRIGGER_ATTR, 'true');
    btn.setAttribute('data-testid', 'ag-video-sound-trigger');
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');

    const iconSlot = document.createElement('span');
    iconSlot.className = 'ag-vs-icon';
    const dot = document.createElement('span');
    dot.className = 'ag-vs-dot';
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
      for (const rec of trackedVideos.values()) {
        if (rec.kind === 'side-panel' && rec.header && rec.header.isConnected !== false && isElementVisible(rec.video)) {
          activeHeaders.add(rec.header);
        }
      }
    }

    // Remove triggers on headers that no longer host an active video.
    for (const btn of document.querySelectorAll(`[${TRIGGER_ATTR}]`)) {
      const owner = [...activeHeaders].find(h => h.contains(btn));
      if (!owner) {
        if (popoverAnchor === btn) popover.close();
        btn.remove();
      } else {
        updateTriggerVisual(btn, owner);
      }
    }

    // Mount trigger on each active video header.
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
    for (const btn of section.querySelectorAll?.('.ag-vs-seg-btn') || []) {
      const m = btn.getAttribute('data-mode');
      btn.setAttribute('aria-pressed', m === config.mode ? 'true' : 'false');
    }
    const summaryEl = section.querySelector?.('[data-ag-vs-remember-summary]');
    if (summaryEl) {
      const hint = config.mode === 'remember'
        ? '当前处于「记住上次」模式，下次打开视频将自动沿用此状态。'
        : '切换到「记住上次」模式后，打开视频将自动沿用此处记录。';
      summaryEl.textContent = `当前记录：${formatRememberedSummary(config)}。${hint}`;
    }
    const resetBtn = section.querySelector?.('.ag-vs-reset-btn');
    if (resetBtn) {
      resetBtn.disabled = !config.rememberedMuted && Math.abs(config.rememberedVolume - 1) < 0.01;
    }
  }

  function buildSettingsSection() {
    const section = document.createElement('div');
    section.className = 'space-y-2';
    section.setAttribute(SETTINGS_ATTR, 'true');
    section.setAttribute('data-testid', 'ag-video-sound-settings');

    const headWrap = document.createElement('div');
    headWrap.className = 'flex flex-col gap-1';
    const titleRow = document.createElement('div');
    titleRow.className = 'flex items-center gap-1.5';
    const heading = document.createElement('h3');
    heading.className = 'm-0 font-medium';
    heading.textContent = '视频预览声音';
    const badge = document.createElement('span');
    badge.className = 'ag-vs-badge';
    badge.textContent = 'Video Sound';
    titleRow.append(heading, badge);
    headWrap.append(titleRow);

    const card = document.createElement('div');
    card.className = 'agy-card bg-transparent rounded-xl border border-border overflow-hidden divide-y divide-border';

    // Row 1: Mode selector
    const row1 = document.createElement('div');
    row1.className = 'py-2.5 px-3 w-full bg-transparent flex justify-between items-center gap-4';
    const row1Left = document.createElement('div');
    row1Left.className = 'flex-1 flex flex-col gap-0.5 min-w-0';
    const row1Label = document.createElement('span');
    row1Label.textContent = '默认声音模式';
    const row1Desc = document.createElement('span');
    row1Desc.className = 'text-sm text-muted-foreground';
    row1Desc.textContent = '控制右侧栏视频预览（文件与 Artifact 录屏）及聊天内联带控制条视频打开时的初始声音';
    row1Left.append(row1Label, row1Desc);

    const seg = document.createElement('div');
    seg.className = 'ag-vs-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', '视频预览默认声音模式');

    for (const mode of VALID_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-vs-seg-btn';
      btn.setAttribute('data-mode', mode);
      btn.setAttribute('data-testid', `ag-video-sound-mode-${mode}`);
      btn.setAttribute('aria-pressed', config.mode === mode ? 'true' : 'false');
      btn.textContent = MODE_META[mode].short;
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleSelectMode(mode, { source: 'settings' });
      });
      seg.append(btn);
    }

    row1.append(row1Left, seg);

    // Row 2: Remembered state summary + Reset
    const row2 = document.createElement('div');
    row2.className = 'py-2.5 px-3 w-full bg-transparent flex justify-between items-center gap-4';
    const row2Left = document.createElement('div');
    row2Left.className = 'flex-1 flex flex-col gap-0.5 min-w-0';
    const row2Label = document.createElement('span');
    row2Label.textContent = '已记住的静音与音量';
    const row2Desc = document.createElement('span');
    row2Desc.className = 'text-sm text-muted-foreground';
    row2Desc.setAttribute('data-ag-vs-remember-summary', 'true');
    row2Left.append(row2Label, row2Desc);

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ag-vs-reset-btn';
    resetBtn.setAttribute('data-testid', 'ag-video-sound-reset');
    resetBtn.textContent = '重置为有声 100%';
    resetBtn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      void handleResetRemembered();
    });

    row2.append(row2Left, resetBtn);
    card.append(row1, row2);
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
      // Place after #voice if present, else before sibling plugin cards (Audio Player / CN Title), else after anchor.
      const voice = target.container.querySelector?.('#voice');
      const voiceSection = voice?.parentElement === target.container
        ? voice
        : (voice?.closest?.('.space-y-2')?.parentElement === target.container ? voice.closest('.space-y-2') : null);
      const audioCard = target.container.querySelector?.('[data-ag-audio-player-settings]');
      const cnTitleCard = target.container.querySelector?.('[data-ag-cn-title-settings]');
      const beforeSibling = (audioCard?.parentElement === target.container ? audioCard : null)
        || (cnTitleCard?.parentElement === target.container ? cnTitleCard : null);
      if (voiceSection && typeof voiceSection.insertAdjacentElement === 'function') {
        voiceSection.insertAdjacentElement('afterend', section);
      } else if (beforeSibling && typeof target.container.insertBefore === 'function') {
        target.container.insertBefore(section, beforeSibling);
      } else if (target.anchor && target.anchor.parentElement === target.container && typeof target.anchor.insertAdjacentElement === 'function') {
        target.anchor.insertAdjacentElement('afterend', section);
      } else {
        target.container.append(section);
      }
    } else {
      updateSettingsSection(section);
    }
  }

  // ---- Actions ----

  async function handleSelectMode(nextMode, { source = 'popover', closeAfter = false } = {}) {
    const clean = normalizeMode(nextMode, '');
    if (!clean || removed) return;
    if (!state.supported) {
      showNotice('当前 Antigravity 版本暂不支持视频声音插件', state.message || '', 3600);
      return;
    }

    config = { ...config, mode: clean };
    // Apply immediately to visible videos; keep hidden/collapsed videos muted & paused.
    for (const rec of trackedVideos.values()) {
      if (rec.video.isConnected === false) continue;
      rec.userOverridden = false;
      rec.notAllowedNotified = false;
      if (isElementVisible(rec.video)) {
        applyAudioToVideo(rec, { force: true, reason: 'mode-change' });
      } else {
        rec.pendingInitialApply = true;
        suppressHiddenVideo(rec);
      }
    }
    updateVisibilityWatchdog();
    if (closeAfter) popover.close();
    refreshAllUi();

    const meta = MODE_META[clean];
    const detail = clean === 'remember' ? `当前记录：${formatRememberedSummary(config)}` : meta.desc;
    if (source === 'popover') {
      showNotice(`视频预览已切换为「${meta.title}」`, detail, 2200);
    }

    const res = await sendRequest({ action: 'setMode', mode: clean });
    if (res?.error) {
      showNotice('保存视频声音配置失败', res.error, 3400);
    } else if (res?.config) {
      config = {
        mode: normalizeMode(res.config.mode, config.mode),
        rememberedMuted: typeof res.config.rememberedMuted === 'boolean' ? res.config.rememberedMuted : config.rememberedMuted,
        rememberedVolume: normalizeVolume(res.config.rememberedVolume, config.rememberedVolume),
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
    if (config.mode === 'remember') {
      for (const rec of trackedVideos.values()) {
        if (rec.video.isConnected === false) continue;
        rec.userOverridden = false;
        if (isElementVisible(rec.video)) {
          applyAudioToVideo(rec, { force: true, reason: 'mode-change' });
        } else {
          rec.pendingInitialApply = true;
          suppressHiddenVideo(rec);
        }
      }
    }
    updateVisibilityWatchdog();
    refreshAllUi();
    showNotice('已重置记住的视频声音状态', '已恢复为有声 · 100%', 2000);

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

    if (!state.supported) {
      for (const video of [...trackedVideos.keys()]) untrackVideo(video);
      popover.close();
      syncHeaderTriggers();
      syncSettingsPanel();
      return;
    }

    const activeSet = new Set();
    const videos = document.querySelectorAll?.('video') || [];
    for (const video of videos) {
      const info = classifyVideo(video);
      if (!info) continue;
      activeSet.add(video);

      const existing = trackedVideos.get(video);
      if (!existing) {
        attachVideo(video, info);
      } else {
        existing.kind = info.kind;
        existing.header = info.header;
        const nextSrc = currentVideoSrc(video);
        if (nextSrc && nextSrc !== existing.srcKey) {
          const hadSrc = Boolean(existing.srcKey);
          existing.srcKey = nextSrc;
          if (hadSrc) {
            existing.userOverridden = false;
            existing.notAllowedNotified = false;
            existing.savedBeforeHide = null;
          }
          if (!isElementVisible(video)) {
            existing.pendingInitialApply = true;
            existing.wasVisible = false;
            suppressHiddenVideo(existing);
          } else if (!existing.userOverridden) {
            existing.wasVisible = true;
            applyAudioToVideo(existing, { force: true, reason: 'src-change' });
          }
        } else {
          syncVideoVisibility(existing);
        }
      }
    }

    // Prune disconnected or reclassified videos.
    for (const video of [...trackedVideos.keys()]) {
      if (!activeSet.has(video)) untrackVideo(video);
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

  function onGlobalPointerDown(event) {
    if (!popover.isOpen()) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    if (path.includes(popover.host) || (popoverAnchor && path.includes(popoverAnchor))) return;
    popover.close();
  }

  function onGlobalKeyDown(event) {
    if (event.key === 'Escape' && popover.isOpen()) {
      event.stopPropagation();
      popover.close();
    }
  }

  function onWindowResize() {
    if (popover.isOpen()) popover.reposition();
  }

  document.addEventListener('pointerdown', onGlobalPointerDown, true);
  document.addEventListener('keydown', onGlobalKeyDown, true);
  window.addEventListener('resize', onWindowResize);

  const VISIBILITY_ATTRS = new Set(['hidden', 'style', 'class', 'aria-hidden', 'inert', 'data-split-transition']);

  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver(mutations => {
        let shouldScan = false;
        let touchedVisibility = false;
        for (const m of mutations) {
          if (m.type === 'attributes') {
            if (m.target?.tagName?.toUpperCase() === 'VIDEO') {
              shouldScan = true;
              continue;
            }
            if (VISIBILITY_ATTRS.has(m.attributeName) && trackedVideos.size > 0) {
              for (const video of trackedVideos.keys()) {
                if (m.target === video || m.target?.contains?.(video)) {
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
          // Immediately silence & pause newly hidden videos without waiting for debounce.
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
      attributeFilter: ['src', 'controls', 'hidden', 'style', 'class', 'aria-hidden', 'inert', 'data-split-transition'],
    });
  }

  // ---- Public Bridge API ----

  window[KEY] = {
    version: VERSION,
    build: BUILD,
    inspect() {
      let sidePanelVideos = 0;
      let inlineVideos = 0;
      let visibleVideos = 0;
      let suppressedVideos = 0;
      for (const rec of trackedVideos.values()) {
        if (rec.kind === 'side-panel') sidePanelVideos += 1;
        else inlineVideos += 1;
        if (isElementVisible(rec.video)) visibleVideos += 1;
        if (rec.suppressedByHidden) suppressedVideos += 1;
      }
      return {
        version: VERSION,
        build: BUILD,
        supported: state.supported,
        synced: state.synced,
        revision: state.revision,
        config: { ...config },
        trackedVideos: trackedVideos.size,
        sidePanelVideos,
        inlineVideos,
        visibleVideos,
        suppressedVideos,
        mountedTriggers: document.querySelectorAll?.(`[${TRIGGER_ATTR}]`)?.length ?? 0,
        settingsMounted: Boolean(document.querySelector?.(`[${SETTINGS_ATTR}]`)),
        popoverOpen: popover.isOpen(),
      };
    },
    update(payload = {}) {
      if (removed || !payload || typeof payload !== 'object') return;
      const wasSynced = state.synced;
      const prevMode = config.mode;
      const prevRemMuted = config.rememberedMuted;
      const prevRemVol = config.rememberedVolume;

      if (typeof payload.supported === 'boolean') state.supported = payload.supported;
      if (typeof payload.message === 'string') state.message = payload.message;
      if (typeof payload.revision === 'number') state.revision = payload.revision;
      if (payload.config && typeof payload.config === 'object') {
        config = {
          mode: normalizeMode(payload.config.mode, config.mode),
          rememberedMuted: typeof payload.config.rememberedMuted === 'boolean'
            ? payload.config.rememberedMuted
            : config.rememberedMuted,
          rememberedVolume: normalizeVolume(payload.config.rememberedVolume, config.rememberedVolume),
        };
        state.synced = true;
      }

      const configChanged = config.mode !== prevMode
        || config.rememberedMuted !== prevRemMuted
        || Math.abs(config.rememberedVolume - prevRemVol) >= 0.01;

      if (state.supported && (!wasSynced || configChanged)) {
        for (const rec of trackedVideos.values()) {
          if (rec.video.isConnected === false) continue;
          if (!isElementVisible(rec.video)) {
            if (!wasSynced || config.mode !== prevMode) rec.pendingInitialApply = true;
            suppressHiddenVideo(rec);
            continue;
          }
          if (!wasSynced && rec.appliedRevision === 0 && !rec.userOverridden) {
            applyAudioToVideo(rec, { force: true, reason: 'sync-initial' });
          } else if (config.mode !== prevMode) {
            rec.userOverridden = false;
            applyAudioToVideo(rec, { force: true, reason: 'mode-change' });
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
    setMode(mode) {
      return handleSelectMode(mode, { source: 'api' });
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
      document.removeEventListener('keydown', onGlobalKeyDown, true);
      window.removeEventListener('resize', onWindowResize);
      for (const video of [...trackedVideos.keys()]) untrackVideo(video);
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
