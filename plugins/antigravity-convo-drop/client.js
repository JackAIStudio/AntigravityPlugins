(() => {
  const KEY = '__antigravityConvoDropV1';
  const VERSION = '2.1.0';
  const BUILD = '2.1.0-1';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.build === BUILD) return;
  window[KEY]?.remove();

  const STYLE_ID = 'ag-convo-drop-global-style-v2';
  const HOVER_ATTR = 'data-ag-convo-drop-hover';
  const MENU_ATTR = 'data-ag-convo-drop-menu';
  const SELECTED_ATTR = 'data-ag-convo-selected';
  const ORDER_ATTR = 'data-ag-convo-order';
  const PICKER_BTN_ATTR = 'data-ag-convo-picker-btn';
  const MIME_CIDER = 'application/context-scope-item-cider';
  const STORAGE_KEY = 'ag-convo-drop-basket-v2';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const IGNORED_PROJECT_IDS = new Set(['outside-of-project', 'pinned', 'section-pinned', 'section-team-agents', '']);
  const DRAG_THRESHOLD_PX = 5;
  const FALLBACK_DRAG_THRESHOLD_PX = 12;
  const CONTEXT_TTL_MS = 15000;
  const MAX_PICKER_RENDER = 100;

  let state = { supported: true, message: '' };
  let removed = false;
  let pending = null;
  let hoveredCard = null;
  let suppressClickRow = null;
  let suppressClickUntil = 0;
  let lastPointerToggle = { id: '', at: 0 };
  let lastConversationContext = null;
  let lastFocusedCard = null;
  let lastAnchorId = '';
  let totalInserted = 0;
  let totalNewConvoTriggered = 0;
  let dockExpanded = false;
  let pickerOpen = false;
  let pickerQuery = '';
  let pickerScope = 'all'; // 'all' | 'project' | 'selected'
  let pickerActiveIndex = 0;
  let pickerTargetCard = null;
  let pickerFilteredItems = [];
  let scanScheduled = 0;
  let busyNewConvo = false;
  const pendingDropTimers = new Set();

  /** @type {Array<{ cascadeId: string, title: string, lastModifiedTime: string, lastModifiedMs: number, source: string, projectId: string, projectName: string }>} */
  let basket = [];
  const pickerBtnMounts = new Map(); // composerCard -> host

  // ---- Icons ----
  const chatIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>';
  const newChatRefIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3H6a3 3 0 0 0-3 3v12l3.8-2.6A2 2 0 0 1 8 15h8a3 3 0 0 0 3-3v-1"/><path d="M18 3v6"/><path d="M15 6h6"/></svg>';
  const insertRefIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h12"/><path d="m12 7 5 5-5 5"/><path d="M20 5v14"/></svg>';
  const queueAddIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M12 8.5v7"/><path d="M8.5 12h7"/></svg>';
  const queueCheckIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="m8.5 12.2 2.4 2.4 4.8-5.1"/></svg>';
  const searchIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>';
  const multiRefIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4H6a2 2 0 0 0-2 2v8l2.5-1.8H14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2Z"/><path d="M10 15.5V17a2 2 0 0 0 2 2h5.5L20 20.8V13a2 2 0 0 0-2-2h-1.8"/></svg>';
  const chevronUpIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
  const chevronDownIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const closeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const plusSmallIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

  // ---- Global Styles ----
  const globalStyle = document.createElement('style');
  globalStyle.id = STYLE_ID;
  globalStyle.textContent = `
    html[${HOVER_ATTR}="1"] body > div.fixed.pointer-events-none.bg-primary[class*="z-[5000]"],
    html[${HOVER_ATTR}="1"] [data-testid="conversation-view-drag-tint"],
    html[${HOVER_ATTR}="1"] [data-testid="input-card-drag-highlight"] {
      opacity: 0 !important;
      visibility: hidden !important;
      transition: none !important;
    }
    [${MENU_ATTR}]:hover,
    [${MENU_ATTR}]:focus-visible {
      background-color: var(--secondary, color-mix(in srgb, currentColor 8%, transparent)) !important;
      color: var(--foreground, inherit) !important;
    }
    [${MENU_ATTR}][aria-disabled="true"] {
      opacity: 0.5;
      pointer-events: none;
    }
    [${MENU_ATTR}] svg {
      width: 16px;
      height: 16px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.75;
      stroke-linecap: round;
      stroke-linejoin: round;
      display: block;
    }
    [${MENU_ATTR}="basket"][data-ag-in-basket="1"] {
      color: var(--primary, #4f7df3) !important;
    }
    [data-sidebar-row-id][${SELECTED_ATTR}="1"] [data-testid="conversation-row-sidebar"],
    [data-testid="conversation-row-sidebar"][${SELECTED_ATTR}="1"] {
      position: relative;
      padding-left: 28px !important;
      background-color: color-mix(in srgb, var(--primary, #4f7df3) 12%, transparent) !important;
      box-shadow: inset 2.5px 0 0 var(--primary, #4f7df3), inset 0 0 0 1px color-mix(in srgb, var(--primary, #4f7df3) 26%, transparent) !important;
      border-radius: 7px;
    }
    [data-sidebar-row-id][${SELECTED_ATTR}="1"] [data-testid="conversation-row-sidebar"]::before,
    [data-testid="conversation-row-sidebar"][${SELECTED_ATTR}="1"]::before {
      content: attr(${ORDER_ATTR});
      position: absolute;
      left: 7px;
      top: 50%;
      transform: translateY(-50%);
      z-index: 6;
      min-width: 16px;
      height: 16px;
      padding: 0 4px;
      box-sizing: border-box;
      border-radius: 999px;
      background: var(--primary, #4f7df3);
      color: var(--primary-foreground, #ffffff);
      font: 600 10px/16px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      text-align: center;
      pointer-events: none;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18);
    }
  `;

  function ensureGlobalStyle() {
    if (!globalStyle.isConnected && document.head) document.head.append(globalStyle);
  }

  // ---- Drag Highlight Overlay ----
  const overlayHost = document.createElement('ag-convo-drop-overlay');
  overlayHost.setAttribute('data-ag-convo-drop-overlay', '1');
  overlayHost.style.cssText = 'position:absolute;inset:0;z-index:5002;pointer-events:none;border-radius:inherit;overflow:hidden;';
  const overlayShadow = overlayHost.attachShadow({ mode: 'open' });
  const overlayStyle = document.createElement('style');
  overlayStyle.textContent = `
    :host {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 100%;
      box-sizing: border-box;
      border-radius: inherit;
      border: 1.5px solid var(--primary, #4f7df3);
      background: color-mix(in srgb, var(--primary, #4f7df3) 13%, transparent);
      backdrop-filter: blur(1.5px);
      font: 12.5px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      color: var(--foreground, #1f2328);
      animation: ag-convo-drop-in 120ms ease-out;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: calc(100% - 28px);
      padding: 5px 12px;
      border-radius: 999px;
      border: 1px solid color-mix(in srgb, var(--primary, #4f7df3) 38%, transparent);
      background: color-mix(in srgb, var(--background, #ffffff) 92%, transparent);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
      font-weight: 550;
      white-space: nowrap;
    }
    .icon {
      display: inline-flex;
      align-items: center;
      color: var(--primary, #4f7df3);
      flex: 0 0 auto;
    }
    svg {
      width: 14px;
      height: 14px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .action { flex: 0 0 auto; opacity: 0.78; font-weight: 500; }
    .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
    @keyframes ag-convo-drop-in { from { opacity: 0; } to { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { :host { animation: none; } }
  `;
  const overlayPill = document.createElement('div');
  overlayPill.className = 'pill';
  const overlayIcon = document.createElement('span');
  overlayIcon.className = 'icon';
  overlayIcon.innerHTML = chatIcon;
  const overlayAction = document.createElement('span');
  overlayAction.className = 'action';
  overlayAction.textContent = '松手引用会话';
  const overlayTitle = document.createElement('span');
  overlayTitle.className = 'title';
  overlayPill.append(overlayIcon, overlayAction, overlayTitle);
  overlayShadow.append(overlayStyle, overlayPill);

  // ---- Fallback Drag Ghost Pill (only when native pointer-drag-shield is inactive) ----
  const ghostHost = document.createElement('ag-convo-drop-ghost');
  ghostHost.setAttribute('data-ag-convo-drop-ghost', '1');
  ghostHost.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483590;pointer-events:none;display:none;transform:translate3d(-9999px,-9999px,0);';
  const ghostShadow = ghostHost.attachShadow({ mode: 'open' });
  const ghostStyle = document.createElement('style');
  ghostStyle.textContent = `
    :host {
      font: 550 12px/1.35 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      color: var(--foreground, #1f2328);
    }
    .ghost {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 240px;
      padding: 5px 10px;
      border-radius: 999px;
      border: 1px solid color-mix(in srgb, var(--primary, #4f7df3) 40%, transparent);
      background: color-mix(in srgb, var(--background, #ffffff) 94%, transparent);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
      white-space: nowrap;
    }
    .icon {
      display: inline-flex;
      align-items: center;
      color: var(--primary, #4f7df3);
      flex: 0 0 auto;
    }
    svg {
      width: 13px;
      height: 13px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
  `;
  const ghostPill = document.createElement('div');
  ghostPill.className = 'ghost';
  const ghostIcon = document.createElement('span');
  ghostIcon.className = 'icon';
  ghostIcon.innerHTML = chatIcon;
  const ghostLabel = document.createElement('span');
  ghostLabel.className = 'label';
  ghostPill.append(ghostIcon, ghostLabel);
  ghostShadow.append(ghostStyle, ghostPill);

  function showGhost(x, y, p) {
    if (removed || !p) return;
    const items = getDragItemsForPending(p);
    ghostLabel.textContent = items.length > 1
      ? `${items.length} 个会话 · ${items[0].title}`
      : (p.title || 'conversation');
    if (!ghostHost.isConnected && document.body) document.body.append(ghostHost);
    ghostHost.style.display = 'block';
    ghostHost.style.transform = `translate3d(${Math.round(x + 14)}px, ${Math.round(y + 14)}px, 0)`;
  }

  function hideGhost() {
    ghostHost.style.display = 'none';
    if (ghostHost.isConnected) ghostHost.remove();
  }

  // ---- Toast Notice ----
  const noticeHost = document.createElement('ag-convo-drop-notice');
  noticeHost.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(420px,calc(100vw - 40px));display:none';
  const noticeShadow = noticeHost.attachShadow({ mode: 'open' });
  const noticeStyle = document.createElement('style');
  noticeStyle.textContent = `
    :host { font: 13px/1.45 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; color: var(--foreground, #222); }
    .box {
      background: var(--background, #fff);
      border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
      border-radius: 12px;
      box-shadow: 0 7px 28px rgba(0, 0, 0, 0.14);
      padding: 10px 14px;
      display: flex;
      gap: 12px;
      align-items: flex-start;
    }
    .body { min-width: 0; flex: 1 1 auto; }
    .title { margin: 0; font-weight: 560; font-size: 12.5px; }
    .detail { margin: 2px 0 0; font-size: 12px; opacity: 0.76; white-space: pre-line; overflow-wrap: anywhere; }
    .detail[hidden] { display: none; }
    button {
      font: inherit; color: inherit; background: none; border: 0;
      cursor: pointer; opacity: 0.55; font-size: 17px; padding: 0; line-height: 1;
    }
    button:hover { opacity: 1; }
  `;
  noticeShadow.append(noticeStyle);
  const noticeBox = document.createElement('div');
  noticeBox.className = 'box';
  noticeBox.setAttribute('role', 'status');
  const noticeBody = document.createElement('div');
  noticeBody.className = 'body';
  const noticeTitle = document.createElement('p');
  noticeTitle.className = 'title';
  const noticeDetail = document.createElement('p');
  noticeDetail.className = 'detail';
  noticeDetail.hidden = true;
  noticeBody.append(noticeTitle, noticeDetail);
  const noticeClose = document.createElement('button');
  noticeClose.type = 'button';
  noticeClose.textContent = '×';
  noticeClose.setAttribute('aria-label', '关闭提示');
  let noticeTimer = 0;
  noticeClose.onclick = () => { noticeHost.style.display = 'none'; clearTimeout(noticeTimer); };
  noticeBox.append(noticeBody, noticeClose);
  noticeShadow.append(noticeBox);

  function showNotice(title, detail = '', duration = 3000) {
    if (removed || !title) return;
    if (!noticeHost.isConnected && document.body) document.body.append(noticeHost);
    noticeTitle.textContent = title;
    if (detail) {
      noticeDetail.textContent = detail;
      noticeDetail.hidden = false;
    } else {
      noticeDetail.textContent = '';
      noticeDetail.hidden = true;
    }
    noticeHost.style.display = 'block';
    clearTimeout(noticeTimer);
    if (duration > 0) {
      noticeTimer = setTimeout(() => { noticeHost.style.display = 'none'; }, duration);
    }
  }

  // ---- Pure Helpers (mirrored from convo-drop.mjs) ----
  function isValidUuid(value) {
    return typeof value === 'string' && UUID_RE.test(value.trim());
  }

  function isAssignableProjectId(projectId) {
    if (typeof projectId !== 'string') return false;
    const clean = projectId.trim();
    if (!clean || IGNORED_PROJECT_IDS.has(clean)) return false;
    if (clean.startsWith('section-') || clean.startsWith('convgroup:')) return false;
    return true;
  }

  function normalizeWorkspaceUri(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^file:\/\//i.test(trimmed)) {
      try {
        const url = new URL(trimmed);
        if (url.protocol !== 'file:') return '';
        return decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
      } catch {
        return '';
      }
    }
    if (trimmed.startsWith('/')) return trimmed.replace(/\/+$/, '') || '/';
    return trimmed.replace(/\/+$/, '');
  }

  function formatProtoTimestamp(ts) {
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

  function protoTimestampToMs(ts) {
    if (!ts) return 0;
    if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
    if (typeof ts === 'string') {
      const parsed = Date.parse(ts.trim());
      return Number.isFinite(parsed) ? parsed : 0;
    }
    if (typeof ts !== 'object') return 0;
    let seconds;
    if (typeof ts.seconds === 'bigint') seconds = Number(ts.seconds);
    else if (typeof ts.seconds === 'number') seconds = ts.seconds;
    else if (typeof ts.seconds === 'string' && /^-?\d+$/.test(ts.seconds.trim())) seconds = Number(ts.seconds.trim());
    else return 0;
    const nanos = Number.isFinite(Number(ts.nanos)) ? Math.trunc(Number(ts.nanos)) : 0;
    if (!Number.isSafeInteger(seconds) || nanos < 0 || nanos > 999999999) return 0;
    return seconds * 1000 + Math.floor(nanos / 1e6);
  }

  function formatRelativeTime(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const diff = Math.max(0, Date.now() - ms);
    const minute = 60000;
    const hour = 60 * minute;
    const day = 24 * hour;
    if (diff < minute) return '刚刚';
    if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
    if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
    if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
    const d = new Date(ms);
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // ---- React Fiber / Store / Router Introspection ----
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

  function findStore(element) {
    const candidates = [
      element,
      document.querySelector('[data-sidebar-row-id]'),
      document.querySelector('[data-testid="new-conversation-button"]'),
      document.body,
    ];
    for (const el of candidates) {
      let fiber = currentFiber(el);
      for (let i = 0; fiber && i < 600; i++, fiber = fiber.return) {
        const p = fiber.memoizedProps;
        if (!p || typeof p !== 'object') continue;
        const candidate = p.store?.getState ? p.store : p.value?.store?.getState ? p.value.store : null;
        if (candidate) return candidate;
      }
    }
    return null;
  }

  function findRouter(element) {
    const candidates = [
      element,
      document.querySelector('[data-testid="new-conversation-button"]'),
      document.querySelector('[data-sidebar-row-id]'),
      document.body,
    ];
    for (const el of candidates) {
      let fiber = currentFiber(el);
      for (let i = 0; fiber && i < 600; i++, fiber = fiber.return) {
        const val = fiber.memoizedProps?.value;
        if (val && typeof val === 'object' && typeof val.navigate === 'function' && typeof val.buildLocation === 'function') {
          return val;
        }
      }
    }
    return null;
  }

  function extractCidFromFiber(element) {
    let fiber = currentFiber(element);
    for (let i = 0; fiber && i < 400; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (isValidUuid(p.cascadeId)) return p.cascadeId.trim();
      if (isValidUuid(p.conversationId)) return p.conversationId.trim();
    }
    return '';
  }

  function getActiveCascadeId() {
    const fromUrl = location.pathname.match(/^\/c\/([0-9a-f-]{36})(?:\/|$)/i)?.[1] || '';
    if (isValidUuid(fromUrl)) return fromUrl;
    try {
      const st = findStore(document.body)?.getState?.();
      const focusedPaneId = st?.multiConvoLayout?.focusedPaneId;
      const walkPane = node => {
        if (!node || typeof node !== 'object') return '';
        if (node.type === 'pane' && node.id === focusedPaneId && isValidUuid(node.cascadeId)) return node.cascadeId;
        if (node.first) { const r = walkPane(node.first); if (r) return r; }
        if (node.second) { const r = walkPane(node.second); if (r) return r; }
        if (Array.isArray(node.children)) {
          for (const ch of node.children) { const r = walkPane(ch); if (r) return r; }
        }
        return '';
      };
      const paneCid = walkPane(st?.multiConvoLayout?.rootNode);
      if (isValidUuid(paneCid)) return paneCid;
      const convoCid = st?.conversation?.convoState?.cascadeId;
      if (isValidUuid(convoCid)) return convoCid;
    } catch {}
    return '';
  }

  function getCurrentProjectId() {
    try {
      const params = new URLSearchParams(location.search || '');
      const fromUrl = params.get('project') || '';
      if (isAssignableProjectId(fromUrl)) return fromUrl.trim();
    } catch {}
    try {
      const st = findStore(document.body)?.getState?.();
      const activeCid = getActiveCascadeId();
      if (activeCid) {
        const mapped = st?.newConvoWorkspace?.projectIdsByCascadeId?.[activeCid];
        if (isAssignableProjectId(mapped)) return mapped.trim();
      }
      const last = st?.newConvoResourceSelector?.lastSelectedProjectId;
      if (isAssignableProjectId(last)) return last.trim();
    } catch {}
    return '';
  }

  function getStoreSnapshot(anchor = null) {
    let st = null;
    try { st = findStore(anchor || document.body)?.getState?.() || null; } catch {}
    const projects = Array.isArray(st?.sidebarProjects?.projects) ? st.sidebarProjects.projects : [];
    const projectIdsByCascadeId = st?.newConvoWorkspace?.projectIdsByCascadeId || null;
    const summaries = st?.trajectorySummaries?.summaries || {};
    const externalSummaries = st?.trajectorySummaries?.externalSummaries || {};
    return { state: st, projects, projectIdsByCascadeId, summaries, externalSummaries };
  }

  function buildProjectLookup(projects) {
    const byId = new Map();
    const byUri = new Map();
    for (const proj of projects || []) {
      if (!proj || typeof proj.id !== 'string') continue;
      byId.set(proj.id, proj);
      if (Array.isArray(proj.folderUris)) {
        for (const uri of proj.folderUris) {
          const norm = normalizeWorkspaceUri(uri);
          if (norm && !byUri.has(norm)) byUri.set(norm, proj);
        }
      }
    }
    return { byId, byUri };
  }

  function resolveProjectMeta({ cascadeId, summary, domSectionId, lookup, projectIdsByCascadeId }) {
    const pickById = rawId => {
      if (!isAssignableProjectId(rawId)) return null;
      const id = rawId.trim();
      const matched = lookup.byId.get(id);
      if (matched) return { projectId: matched.id, projectName: matched.name || '' };
      return isValidUuid(id) ? { projectId: id, projectName: '' } : null;
    };

    if (cascadeId && projectIdsByCascadeId && typeof projectIdsByCascadeId === 'object') {
      const mapped = pickById(projectIdsByCascadeId[cascadeId]);
      if (mapped) return mapped;
    }
    if (domSectionId) {
      const mapped = pickById(domSectionId);
      if (mapped) return mapped;
    }

    const workspaces = Array.isArray(summary?.workspaces) ? summary.workspaces : [];
    for (const ws of workspaces) {
      for (const candidate of [ws?.workspaceFolderAbsoluteUri, ws?.gitRootAbsoluteUri]) {
        const norm = normalizeWorkspaceUri(candidate);
        if (!norm) continue;
        const matched = lookup.byUri.get(norm);
        if (matched && isAssignableProjectId(matched.id)) {
          return { projectId: matched.id, projectName: matched.name || '' };
        }
      }
    }
    for (const ws of workspaces) {
      for (const candidate of [ws?.workspaceFolderAbsoluteUri, ws?.gitRootAbsoluteUri]) {
        const norm = normalizeWorkspaceUri(candidate);
        if (!norm) continue;
        const base = norm.split('/').filter(Boolean).pop() || '';
        if (base) return { projectId: '', projectName: base };
      }
    }
    return { projectId: '', projectName: '' };
  }

  function extractRowFallbackTitle(rowEl) {
    if (!rowEl) return '';
    const link = rowEl.querySelector('a[href]');
    const titleSpan = link?.querySelector('.truncate, [data-testid*="title"], span') || link || rowEl;
    const raw = (titleSpan?.textContent || '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    return raw.length > 60 ? `${raw.slice(0, 60)}\u2026` : raw;
  }

  function buildMetaFromSummary(cascadeId, summary, { rowEl = null, lookup, projectIdsByCascadeId }) {
    let title = '';
    const annotated = typeof summary?.annotations?.title === 'string' ? summary.annotations.title.trim() : '';
    if (annotated) {
      title = annotated;
    } else if (typeof summary?.summary === 'string' && summary.summary.trim()) {
      const s = summary.summary.trim();
      title = s.length > 60 ? `${s.slice(0, 60)}\u2026` : s;
    } else {
      title = extractRowFallbackTitle(rowEl) || 'conversation';
    }

    const lastModifiedTime = formatProtoTimestamp(summary?.lastModifiedTime);
    const lastModifiedMs = protoTimestampToMs(summary?.lastModifiedTime || summary?.createdTime);
    const source = summary?.source === 2 ? 'cli' : '';
    const domSectionId = rowEl?.getAttribute?.('data-sidebar-section-id') || '';
    const proj = resolveProjectMeta({ cascadeId, summary, domSectionId, lookup, projectIdsByCascadeId });
    return {
      cascadeId,
      title,
      lastModifiedTime,
      lastModifiedMs,
      source,
      projectId: proj.projectId,
      projectName: proj.projectName,
    };
  }

  function resolveConversationMeta(cascadeId, rowEl = null) {
    const cleanId = typeof cascadeId === 'string' ? cascadeId.trim() : '';
    const snap = getStoreSnapshot(rowEl || document.body);
    const lookup = buildProjectLookup(snap.projects);
    const summary = snap.summaries?.[cleanId] || snap.externalSummaries?.[cleanId] || null;
    return buildMetaFromSummary(cleanId, summary, {
      rowEl,
      lookup,
      projectIdsByCascadeId: snap.projectIdsByCascadeId,
    });
  }

  function collectAllConversations() {
    const snap = getStoreSnapshot(document.body);
    const lookup = buildProjectLookup(snap.projects);
    const map = new Map();

    const addMap = dict => {
      if (!dict || typeof dict !== 'object') return;
      for (const [cid, summary] of Object.entries(dict)) {
        if (!isValidUuid(cid) || map.has(cid)) continue;
        map.set(cid, buildMetaFromSummary(cid, summary, {
          lookup,
          projectIdsByCascadeId: snap.projectIdsByCascadeId,
        }));
      }
    };
    addMap(snap.summaries);
    addMap(snap.externalSummaries);

    // Ensure visible sidebar rows and basket items are also represented even if Redux lacks them.
    for (const row of document.querySelectorAll('[data-sidebar-row-id]')) {
      const cid = (row.getAttribute('data-sidebar-row-id') || '').trim();
      if (!isValidUuid(cid)) continue;
      if (!map.has(cid)) {
        map.set(cid, buildMetaFromSummary(cid, null, {
          rowEl: row,
          lookup,
          projectIdsByCascadeId: snap.projectIdsByCascadeId,
        }));
      } else {
        const cur = map.get(cid);
        const secId = row.getAttribute('data-sidebar-section-id') || '';
        if (!cur.projectId && isAssignableProjectId(secId)) {
          const p = lookup.byId.get(secId);
          cur.projectId = p ? p.id : secId;
          cur.projectName = p?.name || cur.projectName;
        }
      }
    }
    for (const item of basket) {
      if (!map.has(item.cascadeId)) map.set(item.cascadeId, { ...item });
    }

    return [...map.values()];
  }

  function chooseTargetProjectId(items, currentProjectId = '') {
    const list = Array.isArray(items) ? items : [];
    const validIds = [];
    for (const item of list) {
      const pid = item?.projectId;
      if (isAssignableProjectId(pid) && !validIds.includes(pid.trim())) {
        validIds.push(pid.trim());
      }
    }
    if (validIds.length === 1) return validIds[0];
    if (validIds.length > 1) {
      if (isAssignableProjectId(currentProjectId)) return currentProjectId.trim();
      return validIds[validIds.length - 1];
    }
    return isAssignableProjectId(currentProjectId) ? currentProjectId.trim() : '';
  }

  // ---- Basket State Management ----
  function loadBasketFromStorage() {
    try {
      const raw = window.sessionStorage?.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      const seen = new Set();
      basket = [];
      for (const item of parsed) {
        if (!item || !isValidUuid(item.cascadeId)) continue;
        const cid = item.cascadeId.trim();
        if (seen.has(cid)) continue;
        seen.add(cid);
        basket.push({
          cascadeId: cid,
          title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'conversation',
          lastModifiedTime: typeof item.lastModifiedTime === 'string' ? item.lastModifiedTime : '',
          lastModifiedMs: Number(item.lastModifiedMs) || 0,
          source: typeof item.source === 'string' ? item.source : '',
          projectId: typeof item.projectId === 'string' ? item.projectId : '',
          projectName: typeof item.projectName === 'string' ? item.projectName : '',
        });
      }
    } catch {}
  }

  function saveBasketToStorage() {
    try {
      if (!basket.length) window.sessionStorage?.removeItem(STORAGE_KEY);
      else window.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(basket));
    } catch {}
  }

  function isInBasket(cascadeId) {
    return basket.some(x => x.cascadeId === cascadeId);
  }

  function indexInBasket(cascadeId) {
    return basket.findIndex(x => x.cascadeId === cascadeId);
  }

  function addToBasket(metaOrId, rowEl = null) {
    const cid = typeof metaOrId === 'string' ? metaOrId.trim() : (metaOrId?.cascadeId || '').trim();
    if (!isValidUuid(cid)) return false;
    if (isInBasket(cid)) return false;
    const fresh = resolveConversationMeta(cid, rowEl);
    const merged = typeof metaOrId === 'object' && metaOrId
      ? {
          ...fresh,
          title: fresh.title !== 'conversation' ? fresh.title : (metaOrId.title || fresh.title),
          projectId: fresh.projectId || metaOrId.projectId || '',
          projectName: fresh.projectName || metaOrId.projectName || '',
        }
      : fresh;
    basket.push(merged);
    saveBasketToStorage();
    refreshAllUI();
    return true;
  }

  function removeFromBasket(cascadeId) {
    const idx = indexInBasket(cascadeId);
    if (idx < 0) return false;
    basket.splice(idx, 1);
    if (!basket.length) dockExpanded = false;
    saveBasketToStorage();
    refreshAllUI();
    return true;
  }

  function toggleInBasket(metaOrId, rowEl = null) {
    const cid = typeof metaOrId === 'string' ? metaOrId.trim() : (metaOrId?.cascadeId || '').trim();
    if (!isValidUuid(cid)) return false;
    if (isInBasket(cid)) {
      removeFromBasket(cid);
      return false;
    }
    addToBasket(metaOrId, rowEl);
    return true;
  }

  function moveBasketItem(cascadeId, delta) {
    const idx = indexInBasket(cascadeId);
    if (idx < 0) return;
    const next = idx + delta;
    if (next < 0 || next >= basket.length) return;
    const [item] = basket.splice(idx, 1);
    basket.splice(next, 0, item);
    saveBasketToStorage();
    refreshAllUI();
  }

  function clearBasket() {
    if (!basket.length) return;
    basket = [];
    dockExpanded = false;
    lastAnchorId = '';
    saveBasketToStorage();
    refreshAllUI();
  }

  function getFreshItems(items) {
    const seen = new Set();
    const out = [];
    for (const item of items) {
      const cid = typeof item === 'string' ? item.trim() : (item?.cascadeId || '').trim();
      if (!isValidUuid(cid) || seen.has(cid)) continue;
      seen.add(cid);
      const fresh = resolveConversationMeta(cid);
      out.push({
        ...fresh,
        title: fresh.title !== 'conversation' ? fresh.title : (item?.title || fresh.title),
        projectId: fresh.projectId || item?.projectId || '',
        projectName: fresh.projectName || item?.projectName || '',
      });
    }
    return out;
  }

  // ---- Sidebar Row & Composer Helpers ----
  function findSidebarRow(target) {
    if (!(target instanceof Element)) return null;
    if (target.closest('button, input, textarea, [contenteditable="true"], [data-no-drag], [role="menu"]')) return null;

    const row = target.closest('[data-sidebar-row-id]') || target.closest('[data-testid="conversation-row-sidebar"][data-cascade-id]');
    if (!row) return null;

    const cascadeId = (row.getAttribute('data-sidebar-row-id') || row.getAttribute('data-cascade-id') || '').trim();
    if (!isValidUuid(cascadeId)) return null;
    return { rowEl: row, cascadeId };
  }

  function isPointInsideRect(x, y, rect) {
    return rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isCoveredByModal(x, y, card) {
    const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
    for (const dialog of dialogs) {
      if (dialog.contains(card)) continue;
      if (dialog.getAttribute('aria-hidden') === 'true') continue;
      const rect = dialog.getBoundingClientRect();
      if (isPointInsideRect(x, y, rect)) return true;
    }
    return false;
  }

  function listVisibleComposerCards() {
    const cards = [];
    for (const card of document.querySelectorAll('.surface-composer-card')) {
      if (card.closest('[aria-hidden="true"]')) continue;
      const editable = card.querySelector('[contenteditable="true"]');
      if (!editable) continue;
      const rect = card.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      cards.push(card);
    }
    return cards;
  }

  function getSidebarRect() {
    const nav = document.querySelector('[role="navigation"][aria-label="Sidebar"]')
      || document.querySelector('[data-testid="conversation-list-sidebar"]');
    if (!nav || !isElementVisible(nav)) return null;
    return nav.getBoundingClientRect();
  }

  function isPointInSidebar(x, y) {
    const rect = getSidebarRect();
    return Boolean(rect && isPointInsideRect(x, y, rect));
  }

  function isNewConversationContainer(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const dropId = el.getAttribute('data-chat-drop-id') || '';
    return dropId.startsWith('new-conversation');
  }

  function findNewChatContainerForCard(card) {
    if (!card) return null;
    let cur = card.parentElement;
    while (cur) {
      if (isNewConversationContainer(cur)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function findComposerCardAt(x, y) {
    const visible = listVisibleComposerCards();
    if (!visible.length) return null;

    // 1. Direct hit on .surface-composer-card
    const candidates = [];
    for (const card of visible) {
      const rect = card.getBoundingClientRect();
      if (!isPointInsideRect(x, y, rect)) continue;
      if (isCoveredByModal(x, y, card)) continue;
      candidates.push({ card, area: rect.width * rect.height });
    }
    if (candidates.length === 1) return candidates[0].card;
    if (candidates.length > 1) {
      const shield = document.querySelector('[data-testid="pointer-drag-shield"]');
      const prevPe = shield ? shield.style.pointerEvents : '';
      if (shield) shield.style.pointerEvents = 'none';
      let topEl = null;
      try {
        topEl = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
      } finally {
        if (shield) shield.style.pointerEvents = prevPe;
      }
      const topCard = topEl?.closest?.('.surface-composer-card');
      if (topCard && candidates.some(c => c.card === topCard)) return topCard;

      candidates.sort((a, b) => a.area - b.area);
      return candidates[0].card;
    }

    if (isPointInSidebar(x, y)) return null;

    // 2. Hit on the surrounding composer box (e.g. New Chat 2.43+ top project/location toolbar or outer border)
    const boxCandidates = [];
    for (const card of visible) {
      const box = card.closest('[data-testid="agent-input-box"]') || card.closest('.surface-composer');
      if (!box) continue;
      const rect = box.getBoundingClientRect();
      if (!isPointInsideRect(x, y, rect)) continue;
      if (isCoveredByModal(x, y, card)) continue;
      boxCandidates.push({ card, area: rect.width * rect.height });
    }
    if (boxCandidates.length) {
      boxCandidates.sort((a, b) => a.area - b.area);
      return boxCandidates[0].card;
    }

    // 3. New Chat standalone home canvas (no split-pane target [data-pane-id]): dropping anywhere in the New Chat area targets its composer card
    const newChatCandidates = [];
    for (const card of visible) {
      const container = findNewChatContainerForCard(card);
      if (!container) continue;
      if (container.closest('[data-pane-id]') || container.querySelector('[data-pane-id]')) continue;
      const rect = container.getBoundingClientRect();
      if (!isPointInsideRect(x, y, rect)) continue;
      if (isCoveredByModal(x, y, card)) continue;
      newChatCandidates.push({ card, area: rect.width * rect.height });
    }
    if (newChatCandidates.length) {
      newChatCandidates.sort((a, b) => a.area - b.area);
      return newChatCandidates[0].card;
    }

    return null;
  }

  function findActiveComposerCard(preferredCard = null) {
    const visible = listVisibleComposerCards();
    if (!visible.length) return null;
    if (preferredCard && visible.includes(preferredCard)) return preferredCard;

    const activeEl = document.activeElement;
    const fromFocus = activeEl instanceof Element ? activeEl.closest('.surface-composer-card') : null;
    if (fromFocus && visible.includes(fromFocus)) return fromFocus;

    if (lastFocusedCard && visible.includes(lastFocusedCard)) return lastFocusedCard;

    const activeCid = getActiveCascadeId();
    if (activeCid) {
      const match = visible.find(c => c.closest(`[data-cascade-id="${activeCid}"]`));
      if (match) return match;
    }
    return visible[0];
  }

  function extractExistingMentionIds(card) {
    const ids = new Set();
    try {
      const editable = card?.querySelector?.('[contenteditable="true"]');
      const editorJson = editable?.__lexicalEditor?.getEditorState?.()?.toJSON?.();
      if (!editorJson) return ids;
      const seenNodes = new WeakSet();
      const walk = node => {
        if (!node || typeof node !== 'object' || seenNodes.has(node)) return;
        seenNodes.add(node);
        for (const raw of [node.data, node.data?.data, node.item, node.payload]) {
          if (typeof raw === 'string' && raw.includes('conversation')) {
            try {
              const parsed = JSON.parse(raw);
              if (isValidUuid(parsed?.conversation?.id)) ids.add(parsed.conversation.id.trim());
            } catch {}
          } else if (raw && typeof raw === 'object') {
            const directId = raw?.conversation?.id || raw?.scopeItem?.value?.id;
            if (isValidUuid(directId)) ids.add(directId.trim());
          }
        }
        if (Array.isArray(node.children)) {
          for (const ch of node.children) walk(ch);
        }
      };
      walk(editorJson.root || editorJson);
    } catch {}
    return ids;
  }

  function buildPayloadJson(metaOrList) {
    const list = Array.isArray(metaOrList) ? metaOrList : [metaOrList];
    const seen = new Set();
    const entries = [];
    for (const meta of list) {
      if (!meta || !isValidUuid(meta.cascadeId)) continue;
      const id = meta.cascadeId.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      const conversation = { id, title: meta.title || 'conversation' };
      if (meta.lastModifiedTime) conversation.lastModifiedTime = meta.lastModifiedTime;
      if (meta.source) conversation.source = meta.source;
      entries.push({ conversation });
    }
    if (!entries.length) return '';
    return entries.length === 1 ? JSON.stringify(entries[0]) : JSON.stringify(entries);
  }

  function insertConversationMentions(card, metaOrList, { clientX = 0, clientY = 0, dedupe = true } = {}) {
    if (!card || !card.isConnected) return { ok: false, inserted: 0, skipped: 0 };
    const list = getFreshItems(Array.isArray(metaOrList) ? metaOrList : [metaOrList]);
    if (!list.length) return { ok: false, inserted: 0, skipped: 0 };

    let toInsert = list;
    let skipped = 0;
    if (dedupe) {
      const existing = extractExistingMentionIds(card);
      if (existing.size) {
        toInsert = list.filter(m => !existing.has(m.cascadeId));
        skipped = list.length - toInsert.length;
        if (!toInsert.length) {
          const editable = card.querySelector('[contenteditable="true"]');
          if (editable) try { editable.focus({ preventScroll: true }); } catch {}
          return { ok: true, inserted: 0, skipped };
        }
      }
    }

    const payloadJson = buildPayloadJson(toInsert);
    if (!payloadJson) return { ok: false, inserted: 0, skipped };

    const rect = card.getBoundingClientRect();
    const x = clientX || Math.round(rect.left + rect.width / 2);
    const y = clientY || Math.round(rect.top + rect.height / 2);

    let dropEvent;
    try {
      const dt = new DataTransfer();
      dt.setData(MIME_CIDER, payloadJson);
      dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: x,
        clientY: y,
      });
    } catch {
      return { ok: false, inserted: 0, skipped };
    }

    card.dispatchEvent(dropEvent);

    const editable = card.querySelector('[contenteditable="true"]');
    if (editable && document.activeElement !== editable) {
      try { editable.focus({ preventScroll: true }); } catch {}
    }

    if (dropEvent.defaultPrevented) {
      totalInserted += toInsert.length;
      lastFocusedCard = card;
      return { ok: true, inserted: toInsert.length, skipped };
    }

    // 2.43+ native fallback: dispatch layout/setPendingChatDrop when a chat drop container is present
    const chatDropId = card.closest('[data-chat-drop-id]')?.getAttribute('data-chat-drop-id') || '';
    const store = chatDropId ? findStore(card) : null;
    if (chatDropId && store && typeof store.dispatch === 'function') {
      const snap = getStoreSnapshot(card);
      const dispatchOne = item => {
        const rawSummary = snap.summaries?.[item.cascadeId] || snap.externalSummaries?.[item.cascadeId] || null;
        const payload = {
          type: 'conversation',
          conversationId: item.cascadeId,
          title: item.title || 'conversation',
          source: item.source || '',
        };
        if (rawSummary?.lastModifiedTime) payload.lastModifiedTime = rawSummary.lastModifiedTime;
        try {
          store.dispatch({
            type: 'layout/setPendingChatDrop',
            payload: { cascadeId: chatDropId, payload },
          });
          return true;
        } catch {
          return false;
        }
      };

      if (dispatchOne(toInsert[0])) {
        for (let i = 1; i < toInsert.length; i++) {
          const nextItem = toInsert[i];
          const tid = setTimeout(() => {
            pendingDropTimers.delete(tid);
            if (!removed) dispatchOne(nextItem);
          }, i * 40);
          pendingDropTimers.add(tid);
        }
        totalInserted += toInsert.length;
        lastFocusedCard = card;
        return { ok: true, inserted: toInsert.length, skipped };
      }
    }

    return { ok: false, inserted: 0, skipped };
  }

  function insertIntoCurrentComposer(items, { preferredCard = null, clearOnSuccess = false, quiet = false } = {}) {
    const card = findActiveComposerCard(preferredCard);
    if (!card) {
      showNotice('当前页面没有可用的聊天输入框', '可以直接点击「新会话并引用」开启新对话。', 3400);
      return false;
    }
    const res = insertConversationMentions(card, items, { dedupe: true });
    if (!res.ok) {
      showNotice('未能将所选会话插入输入框', '请确认当前对话输入框可用后重试。', 3200);
      return false;
    }
    if (clearOnSuccess) clearBasket();
    if (!quiet) {
      if (res.inserted === 0 && res.skipped > 0) {
        showNotice('所选会话已在输入框中', `已跳过 ${res.skipped} 个重复引用`, 2200);
      } else if (res.skipped > 0) {
        showNotice(`已插入 ${res.inserted} 个会话引用`, `跳过 ${res.skipped} 个已存在引用`, 2400);
      } else if (res.inserted > 1) {
        showNotice(`已插入 ${res.inserted} 个会话引用`, '', 2000);
      }
    }
    return true;
  }

  // ---- New Conversation + Auto Insert Flow ----
  function waitForAnimationFrames(count = 2) {
    return new Promise(resolve => {
      let left = count;
      const step = () => {
        left -= 1;
        if (left <= 0) resolve();
        else if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
        else setTimeout(step, 16);
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
      else setTimeout(step, 16);
    });
  }

  function findNewConvoComposerCard(prevCascadeId) {
    const cards = listVisibleComposerCards();
    if (!cards.length) return null;
    if (prevCascadeId) {
      const fresh = cards.filter(c => {
        const view = c.closest('[data-cascade-id]');
        return !view || view.getAttribute('data-cascade-id') !== prevCascadeId;
      });
      if (fresh.length) return fresh[0];
      return null;
    }
    return cards[0];
  }

  function triggerNewConversationNavigation(projectId) {
    const store = findStore(document.body);
    if (isAssignableProjectId(projectId) && store?.dispatch) {
      try { store.dispatch({ type: 'newConvoResourceSelector/setPseudoProjectSelected', payload: false }); } catch {}
      try { store.dispatch({ type: 'newConvoResourceSelector/setLastSelectedProject', payload: projectId }); } catch {}
    }

    // 1. If the project's native "New Conversation in Project" link is mounted, click it directly.
    if (isAssignableProjectId(projectId)) {
      const projLink = document.querySelector(`a[href="/?project=${CSS?.escape ? CSS.escape(projectId) : projectId}"]`)
        || [...document.querySelectorAll('a[aria-label="New Conversation in Project"], a[aria-label="New Conversation in Workspace"]')]
          .find(a => a.getAttribute('href') === `/?project=${projectId}`);
      if (projLink) {
        projLink.click();
        return true;
      }
    }

    // 2. Use TanStack Router directly so off-screen virtualized projects still land in the exact project.
    const router = findRouter(document.body);
    if (router) {
      try {
        if (isAssignableProjectId(projectId)) {
          void router.navigate({ to: '/', search: { project: projectId } });
        } else {
          void router.navigate({ to: '/' });
        }
        return true;
      } catch {}
    }

    // 3. Fallback to clicking the global "+ New Conversation" button.
    const newBtn = document.querySelector('[data-testid="new-conversation-button"]');
    if (newBtn) {
      newBtn.click();
      return true;
    }
    return false;
  }

  async function startNewConversationWithMentions(rawItems, { clearOnSuccess = false } = {}) {
    if (removed || busyNewConvo) return false;
    const items = getFreshItems(Array.isArray(rawItems) ? rawItems : [rawItems]);
    if (!items.length) return false;

    busyNewConvo = true;
    refreshDock();
    try {
      const currentProjectId = getCurrentProjectId();
      const targetProjectId = chooseTargetProjectId(items, currentProjectId);
      const snap = getStoreSnapshot(document.body);
      const targetProjectName = snap.projects.find(p => p.id === targetProjectId)?.name
        || items.find(i => i.projectId === targetProjectId)?.projectName
        || '';

      const prevPath = location.pathname;
      const prevSearch = location.search;
      const prevCascadeId = getActiveCascadeId();
      const alreadyOnNewPage = prevPath === '/';
      const currentUrlProject = new URLSearchParams(prevSearch || '').get('project') || '';
      const needsNav = !alreadyOnNewPage || (isAssignableProjectId(targetProjectId) && currentUrlProject !== targetProjectId);

      if (needsNav) {
        const triggered = triggerNewConversationNavigation(targetProjectId);
        if (!triggered) {
          showNotice('未能触发新建会话', '请手动点击 New Conversation 后使用「插入当前框」。', 3500);
          return false;
        }
      }

      // Wait until we are on "/" and a fresh composer card is mounted & ready.
      const deadline = Date.now() + 4000;
      let targetCard = null;
      while (!removed && Date.now() < deadline) {
        const onNewRoute = location.pathname === '/' || (!alreadyOnNewPage ? false : true);
        if (onNewRoute) {
          const candidate = findNewConvoComposerCard(alreadyOnNewPage ? '' : prevCascadeId);
          if (candidate) {
            targetCard = candidate;
            break;
          }
        }
        await new Promise(r => setTimeout(r, 40));
      }

      if (!targetCard) {
        showNotice('新会话输入框尚未就绪', '已保留所选会话，可稍后点击「插入当前框」。', 3600);
        return false;
      }

      // Wait a couple of frames so native drop listeners and Lexical editor finish attaching.
      await waitForAnimationFrames(needsNav ? 3 : 1);
      if (!targetCard.isConnected) {
        targetCard = findNewConvoComposerCard(alreadyOnNewPage ? '' : prevCascadeId) || findActiveComposerCard();
      }

      let res = insertConversationMentions(targetCard, items, { dedupe: true });
      if (!res.ok) {
        // One short retry in case React effect was still mounting on a slow machine.
        await new Promise(r => setTimeout(r, 120));
        const retryCard = findNewConvoComposerCard(alreadyOnNewPage ? '' : prevCascadeId) || findActiveComposerCard();
        if (retryCard) res = insertConversationMentions(retryCard, items, { dedupe: true });
      }

      if (!res.ok) {
        showNotice('新会话已打开，但自动插入引用失败', '已保留待引用列表，可点击「插入当前框」重试。', 3800);
        return false;
      }

      totalNewConvoTriggered += 1;
      if (clearOnSuccess) clearBasket();
      const projNote = targetProjectName ? `（${targetProjectName}）` : '';
      const countText = items.length === 1 ? `「${items[0].title}」` : `${items.length} 个会话`;
      showNotice(`已在新会话${projNote}中引用 ${countText}`, '', 2400);
      return true;
    } finally {
      busyNewConvo = false;
      refreshDock();
    }
  }

  // ---- Sidebar Row Visual Sync (handles virtual scrolling cleanly) ----
  function syncSidebarRowHighlights() {
    const orderMap = new Map();
    basket.forEach((item, idx) => orderMap.set(item.cascadeId, String(idx + 1)));

    for (const row of document.querySelectorAll('[data-sidebar-row-id]')) {
      const cid = (row.getAttribute('data-sidebar-row-id') || '').trim();
      const inner = row.querySelector('[data-testid="conversation-row-sidebar"]');
      const order = orderMap.get(cid);
      if (order) {
        if (row.getAttribute(SELECTED_ATTR) !== '1') row.setAttribute(SELECTED_ATTR, '1');
        if (row.getAttribute(ORDER_ATTR) !== order) row.setAttribute(ORDER_ATTR, order);
        if (inner && inner.getAttribute(ORDER_ATTR) !== order) inner.setAttribute(ORDER_ATTR, order);
      } else {
        if (row.hasAttribute(SELECTED_ATTR)) row.removeAttribute(SELECTED_ATTR);
        if (row.hasAttribute(ORDER_ATTR)) row.removeAttribute(ORDER_ATTR);
        if (inner && inner.hasAttribute(ORDER_ATTR)) inner.removeAttribute(ORDER_ATTR);
      }
    }
  }

  // ---- Sidebar Menu Injection ----
  function isTriggerOpen(button) {
    return Boolean(
      button && (
        button.getAttribute('aria-expanded') === 'true'
        || button.getAttribute('data-state') === 'open'
        || button.hasAttribute('data-popup-open')
      ),
    );
  }

  function resolveMenuCascadeId(anchor) {
    const direct = extractCidFromFiber(anchor);
    if (isValidUuid(direct)) return direct;

    for (const b of document.querySelectorAll('button[data-testid="conversation-kebab"]')) {
      if (isTriggerOpen(b)) {
        const row = b.closest('[data-sidebar-row-id], [data-cascade-id]');
        const cid = (row?.getAttribute('data-sidebar-row-id') || row?.getAttribute('data-cascade-id') || extractCidFromFiber(b) || '').trim();
        if (isValidUuid(cid)) return cid;
      }
    }

    if (lastConversationContext && Date.now() - lastConversationContext.at < CONTEXT_TTL_MS) {
      if (isValidUuid(lastConversationContext.cascadeId)) return lastConversationContext.cascadeId;
    }
    return '';
  }

  function closeMenus(anchor) {
    const target = anchor?.closest?.('[role="menu"],[data-testid="context-menu-popup"]')
      || document.activeElement
      || document;
    const escapeInit = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true };
    try { target.dispatchEvent(new KeyboardEvent('keydown', escapeInit)); } catch {}
    try { document.dispatchEvent(new KeyboardEvent('keydown', escapeInit)); } catch {}
    try { window.dispatchEvent(new KeyboardEvent('keydown', escapeInit)); } catch {}
  }

  function buildMenuItem({ templateItem, labelText, testId, kind, iconSvg, cid, extraAttrs = {}, onTrigger }) {
    const item = document.createElement('div');
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '-1');
    item.setAttribute('data-testid', testId);
    item.setAttribute(MENU_ATTR, kind);
    item.dataset.agConvoDropCid = cid;
    item.dataset.agConvoDropLabel = labelText;
    for (const [k, v] of Object.entries(extraAttrs)) item.setAttribute(k, v);
    item.className = templateItem.className;

    const nativeFirst = templateItem.firstElementChild;
    const nativeUsesSpan = Boolean(nativeFirst && nativeFirst.tagName?.toUpperCase() === 'SPAN');
    if (nativeUsesSpan) {
      const iconWrap = document.createElement('span');
      if (nativeFirst.hasAttribute('data-icon')) iconWrap.setAttribute('data-icon', '');
      iconWrap.className = nativeFirst.className || 'shrink-0 flex items-center text-secondary-foreground';
      iconWrap.innerHTML = iconSvg;
      item.append(iconWrap);
    } else {
      const tmp = document.createElement('div');
      tmp.innerHTML = iconSvg;
      const svg = tmp.firstElementChild;
      if (svg) {
        svg.setAttribute('class', 'shrink-0 text-secondary-foreground');
        item.append(svg);
      }
    }

    const label = document.createElement('span');
    label.className = 'truncate';
    label.textContent = labelText;
    item.append(label);

    let lastTriggerAt = 0;
    const trigger = event => {
      event.preventDefault();
      event.stopPropagation();
      const now = Date.now();
      if (now - lastTriggerAt < 250) return;
      lastTriggerAt = now;
      onTrigger();
    };

    item.addEventListener('pointerdown', e => e.stopPropagation());
    item.addEventListener('mousedown', e => e.stopPropagation());
    item.addEventListener('click', trigger);
    item.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') trigger(event);
    });

    return item;
  }

  function syncMenuItem({ parent, insertAfter, kind, cid, labelText, create }) {
    const existing = parent.querySelector(`:scope > [${MENU_ATTR}="${kind}"]`)
      || parent.querySelector(`[${MENU_ATTR}="${kind}"]`);

    if (!isValidUuid(cid)) {
      if (existing) existing.remove();
      return null;
    }

    if (
      existing
      && existing.dataset.agConvoDropCid === cid
      && existing.dataset.agConvoDropLabel === labelText
    ) {
      return existing;
    }
    if (existing) existing.remove();

    const item = create();
    if (insertAfter && insertAfter.parentElement === parent) {
      insertAfter.insertAdjacentElement('afterend', item);
    } else {
      parent.append(item);
    }
    return item;
  }

  function mountConversationMenuItems() {
    if (!state.supported) {
      for (const el of document.querySelectorAll(`[${MENU_ATTR}]`)) el.remove();
      return;
    }

    const menus = new Set();
    const markers = document.querySelectorAll(
      '[data-testid="conversation-mark-read-menu-item"], [data-testid="conversation-pin-menu-item"], [data-testid="conversation-rename-menu-item"]',
    );
    for (const marker of markers) {
      const menu = marker.closest('[role="menu"], [data-testid="context-menu-popup"]') || marker.parentElement;
      if (menu) menus.add(menu);
    }

    for (const menu of menus) {
      const anchor = menu.querySelector('[data-testid="conversation-mark-read-menu-item"]')
        || menu.querySelector('[data-testid="conversation-pin-menu-item"]')
        || menu.querySelector('[data-testid="conversation-rename-menu-item"]');
      if (!anchor || !anchor.parentElement) continue;

      const cid = resolveMenuCascadeId(anchor);
      const inBasket = isValidUuid(cid) && isInBasket(cid);
      const count = basket.length;
      const basketLabel = inBasket
        ? `移出待引用（已选 ${count}）`
        : count > 0 ? `加入待引用（已选 ${count}）` : '加入待引用';

      const newChatItem = syncMenuItem({
        parent: anchor.parentElement,
        insertAfter: anchor,
        kind: 'new-chat',
        cid,
        labelText: '新会话并引用',
        create: () => buildMenuItem({
          templateItem: anchor,
          labelText: '新会话并引用',
          testId: 'conversation-convo-drop-new-chat-item',
          kind: 'new-chat',
          iconSvg: newChatRefIcon,
          cid,
          onTrigger: () => {
            closeMenus(anchor);
            const rowEl = document.querySelector(`[data-sidebar-row-id="${cid}"]`);
            const meta = resolveConversationMeta(cid, rowEl);
            void startNewConversationWithMentions([meta], { clearOnSuccess: false });
          },
        }),
      });

      const insertCurrentItem = syncMenuItem({
        parent: anchor.parentElement,
        insertAfter: newChatItem || anchor,
        kind: 'insert-current',
        cid,
        labelText: '引用到当前框',
        create: () => buildMenuItem({
          templateItem: anchor,
          labelText: '引用到当前框',
          testId: 'conversation-convo-drop-insert-item',
          kind: 'insert-current',
          iconSvg: insertRefIcon,
          cid,
          onTrigger: () => {
            closeMenus(anchor);
            const rowEl = document.querySelector(`[data-sidebar-row-id="${cid}"]`);
            const meta = resolveConversationMeta(cid, rowEl);
            insertIntoCurrentComposer([meta], { clearOnSuccess: false });
          },
        }),
      });

      syncMenuItem({
        parent: anchor.parentElement,
        insertAfter: insertCurrentItem || newChatItem || anchor,
        kind: 'basket',
        cid,
        labelText: basketLabel,
        create: () => buildMenuItem({
          templateItem: anchor,
          labelText: basketLabel,
          testId: 'conversation-convo-drop-basket-item',
          kind: 'basket',
          iconSvg: inBasket ? queueCheckIcon : queueAddIcon,
          cid,
          extraAttrs: { 'data-ag-in-basket': inBasket ? '1' : '0' },
          onTrigger: () => {
            closeMenus(anchor);
            const rowEl = document.querySelector(`[data-sidebar-row-id="${cid}"]`);
            const added = toggleInBasket(cid, rowEl);
            if (added) lastAnchorId = cid;
          },
        }),
      });
    }
  }

  // ---- Composer Toolbar Picker Trigger Button ----
  const pickerBtnCss = `
    :host {
      display: inline-flex;
      align-items: center;
      vertical-align: middle;
      margin-left: 2px;
      position: relative;
    }
    button {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      padding: 0;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--muted-foreground, currentColor);
      opacity: 0.72;
      cursor: pointer;
      transition: background-color 120ms ease, opacity 120ms ease, color 120ms ease;
    }
    button:hover {
      opacity: 1;
      color: var(--foreground, currentColor);
      background: color-mix(in srgb, currentColor 8%, transparent);
    }
    button.has-basket {
      opacity: 1;
      color: var(--primary, #4f7df3);
    }
    svg {
      width: 15px;
      height: 15px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.75;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .badge {
      position: absolute;
      top: 1px;
      right: 1px;
      min-width: 13px;
      height: 13px;
      padding: 0 3px;
      box-sizing: border-box;
      border-radius: 999px;
      background: var(--primary, #4f7df3);
      color: var(--primary-foreground, #fff);
      font: 600 9px/13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      text-align: center;
      display: none;
    }
    button.has-basket .badge { display: inline-block; }
  `;

  function mountComposerPickerButtons() {
    for (const [card, mount] of pickerBtnMounts) {
      if (!card.isConnected || !mount.host.isConnected) {
        mount.host.remove();
        pickerBtnMounts.delete(card);
      }
    }
    if (!state.supported) {
      for (const mount of pickerBtnMounts.values()) mount.host.remove();
      pickerBtnMounts.clear();
      return;
    }

    for (const card of document.querySelectorAll('.surface-composer-card')) {
      if (pickerBtnMounts.has(card)) continue;
      const addCtxBtn = card.querySelector(
        'button[data-testid="add-context-button"], button[aria-label="Add Context"], button[aria-label="Add context"]',
      );
      if (!addCtxBtn || !addCtxBtn.parentElement) continue;

      const host = document.createElement('ag-convo-drop-picker-btn');
      host.setAttribute(PICKER_BTN_ATTR, '1');
      const shadow = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = pickerBtnCss;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', '多选引用历史会话');
      btn.title = '多选引用历史会话（⌥⇧R）';
      btn.innerHTML = multiRefIcon;
      const badge = document.createElement('span');
      badge.className = 'badge';
      btn.append(badge);
      shadow.append(style, btn);

      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        lastFocusedCard = card;
        openPicker(card);
      });

      addCtxBtn.insertAdjacentElement('afterend', host);
      pickerBtnMounts.set(card, { host, btn, badge });
    }

    const count = basket.length;
    for (const mount of pickerBtnMounts.values()) {
      mount.btn.classList.toggle('has-basket', count > 0);
      mount.badge.textContent = count > 99 ? '99+' : String(count);
      mount.btn.title = count > 0
        ? `多选引用历史会话（⌥⇧R · 已选 ${count} 个）`
        : '多选引用历史会话（⌥⇧R）';
    }
  }

  // ---- Sidebar Bottom Basket Dock (Shadow DOM) ----
  const dockHost = document.createElement('ag-convo-drop-dock');
  dockHost.setAttribute('data-ag-convo-drop-dock', '1');
  dockHost.style.cssText = 'display:none;flex:0 0 auto;';
  const dockShadow = dockHost.attachShadow({ mode: 'open' });
  const dockStyle = document.createElement('style');
  dockStyle.textContent = `
    :host {
      font: 12.5px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      color: var(--foreground, #1f2328);
      user-select: none;
    }
    * { box-sizing: border-box; }
    .card {
      margin: 6px 8px 8px;
      border-radius: 10px;
      border: 1px solid color-mix(in srgb, var(--primary, #4f7df3) 30%, color-mix(in srgb, currentColor 12%, transparent));
      background: color-mix(in srgb, var(--background, #ffffff) 94%, var(--primary, #4f7df3) 6%);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
      overflow: hidden;
    }
    :host([data-floating="1"]) .card {
      margin: 0;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
    }
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      padding: 7px 8px 6px;
    }
    .summary-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
      flex: 1 1 auto;
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      font-weight: 600;
      font-size: 12px;
      padding: 2px 4px;
      border-radius: 6px;
      cursor: pointer;
      text-align: left;
    }
    .summary-btn:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
    .dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: var(--primary, #4f7df3);
      flex: 0 0 auto;
    }
    .summary-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .caret {
      display: inline-flex;
      opacity: 0.6;
      flex: 0 0 auto;
    }
    .head-actions {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      flex: 0 0 auto;
    }
    .icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 22px;
      min-width: 22px;
      padding: 0 4px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: inherit;
      opacity: 0.68;
      cursor: pointer;
      font: inherit;
      font-size: 11px;
      gap: 2px;
    }
    .icon-btn:hover { opacity: 1; background: color-mix(in srgb, currentColor 8%, transparent); }
    .icon-btn.add-cur {
      padding: 0 6px;
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
      opacity: 0.85;
    }
    .icon-btn[hidden] { display: none; }
    svg {
      width: 13px;
      height: 13px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
      flex: 0 0 auto;
    }
    .list {
      border-top: 1px solid color-mix(in srgb, currentColor 9%, transparent);
      max-height: 200px;
      overflow-y: auto;
      padding: 4px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .list[hidden] { display: none; }
    .item {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 5px;
      border-radius: 6px;
      font-size: 11.5px;
    }
    .item:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .ord {
      flex: 0 0 auto;
      min-width: 16px;
      height: 16px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--primary, #4f7df3) 16%, transparent);
      color: var(--primary, #4f7df3);
      font-weight: 600;
      font-size: 10px;
      line-height: 16px;
      text-align: center;
      padding: 0 4px;
    }
    .item-main {
      min-width: 0;
      flex: 1 1 auto;
      display: flex;
      flex-direction: column;
    }
    .item-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
    }
    .item-proj {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 10px;
      opacity: 0.6;
    }
    .item-proj:empty { display: none; }
    .item-ops {
      display: inline-flex;
      align-items: center;
      gap: 1px;
      opacity: 0.45;
      flex: 0 0 auto;
    }
    .item:hover .item-ops { opacity: 1; }
    .mini-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
      border: 0;
      border-radius: 4px;
      background: transparent;
      color: inherit;
      cursor: pointer;
      padding: 0;
    }
    .mini-btn:hover:not(:disabled) { background: color-mix(in srgb, currentColor 10%, transparent); }
    .mini-btn:disabled { opacity: 0.28; cursor: default; }
    .mini-btn svg { width: 11px; height: 11px; }
    .hint {
      padding: 0 8px 6px;
      font-size: 10.5px;
      opacity: 0.56;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .actions {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      padding: 0 8px 8px;
    }
    .act-btn {
      font: inherit;
      font-size: 11.5px;
      font-weight: 560;
      padding: 6px 8px;
      border-radius: 7px;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      border: 1px solid color-mix(in srgb, currentColor 15%, transparent);
      background: color-mix(in srgb, currentColor 5%, transparent);
      color: inherit;
      transition: background-color 120ms ease, opacity 120ms ease;
    }
    .act-btn:hover:not(:disabled) { background: color-mix(in srgb, currentColor 10%, transparent); }
    .act-btn.primary {
      border-color: transparent;
      background: var(--primary, #4f7df3);
      color: var(--primary-foreground, #ffffff);
    }
    .act-btn.primary:hover:not(:disabled) { opacity: 0.92; }
    .act-btn:disabled { opacity: 0.5; cursor: default; }
  `;
  const dockCard = document.createElement('div');
  dockCard.className = 'card';
  const dockHead = document.createElement('div');
  dockHead.className = 'head';
  const dockSummaryBtn = document.createElement('button');
  dockSummaryBtn.type = 'button';
  dockSummaryBtn.className = 'summary-btn';
  dockSummaryBtn.innerHTML = `<span class="dot"></span><span class="summary-text"></span><span class="caret">${chevronUpIcon}</span>`;
  const dockSummaryText = dockSummaryBtn.querySelector('.summary-text');
  const dockCaret = dockSummaryBtn.querySelector('.caret');

  const dockHeadActions = document.createElement('div');
  dockHeadActions.className = 'head-actions';

  const dockAddCurBtn = document.createElement('button');
  dockAddCurBtn.type = 'button';
  dockAddCurBtn.className = 'icon-btn add-cur';
  dockAddCurBtn.innerHTML = `${plusSmallIcon}<span>当前</span>`;
  dockAddCurBtn.title = '把当前正在看的会话加入待引用';

  const dockSearchBtn = document.createElement('button');
  dockSearchBtn.type = 'button';
  dockSearchBtn.className = 'icon-btn';
  dockSearchBtn.innerHTML = searchIcon;
  dockSearchBtn.title = '搜索更多历史会话（⌥⇧R）';
  dockSearchBtn.setAttribute('aria-label', '搜索更多历史会话');

  const dockClearBtn = document.createElement('button');
  dockClearBtn.type = 'button';
  dockClearBtn.className = 'icon-btn';
  dockClearBtn.innerHTML = closeIcon;
  dockClearBtn.title = '清空待引用列表';
  dockClearBtn.setAttribute('aria-label', '清空待引用列表');

  dockHeadActions.append(dockAddCurBtn, dockSearchBtn, dockClearBtn);
  dockHead.append(dockSummaryBtn, dockHeadActions);

  const dockList = document.createElement('div');
  dockList.className = 'list';
  dockList.hidden = true;

  const dockHint = document.createElement('div');
  dockHint.className = 'hint';
  dockHint.textContent = '⌘+点击继续多选 · 拖任意已选项可打包拖入';

  const dockActions = document.createElement('div');
  dockActions.className = 'actions';
  const dockInsertBtn = document.createElement('button');
  dockInsertBtn.type = 'button';
  dockInsertBtn.className = 'act-btn';
  dockInsertBtn.textContent = '插入当前框';

  const dockNewBtn = document.createElement('button');
  dockNewBtn.type = 'button';
  dockNewBtn.className = 'act-btn primary';
  dockNewBtn.textContent = '新会话并引用';

  dockActions.append(dockInsertBtn, dockNewBtn);
  dockCard.append(dockHead, dockList, dockHint, dockActions);
  dockShadow.append(dockStyle, dockCard);

  dockSummaryBtn.addEventListener('click', () => {
    dockExpanded = !dockExpanded;
    refreshDock();
  });
  dockAddCurBtn.addEventListener('click', () => {
    const cid = getActiveCascadeId();
    if (isValidUuid(cid)) addToBasket(cid);
  });
  dockSearchBtn.addEventListener('click', () => openPicker(lastFocusedCard));
  dockClearBtn.addEventListener('click', () => clearBasket());
  dockInsertBtn.addEventListener('click', () => {
    insertIntoCurrentComposer(basket, { clearOnSuccess: true });
  });
  dockNewBtn.addEventListener('click', () => {
    void startNewConversationWithMentions(basket, { clearOnSuccess: true });
  });

  function mountDockContainer() {
    const listSidebar = document.querySelector('[data-testid="conversation-list-sidebar"]');
    let shell = listSidebar?.closest?.('[role="navigation"][aria-label="Sidebar"]') || listSidebar;
    if (shell === listSidebar) {
      for (let i = 0; i < 4 && shell; i++) shell = shell.parentElement;
    }
    const sidebarVisible = Boolean(shell && isElementVisible(shell) && shell.getBoundingClientRect().width >= 160);

    if (sidebarVisible && shell) {
      dockHost.removeAttribute('data-floating');
      dockHost.style.cssText = basket.length ? 'display:block;flex:0 0 auto;' : 'display:none;flex:0 0 auto;';
      // Place right after the scrollable list container (before the bottom Settings divider).
      const listSection = [...shell.children].find(ch => ch.contains(listSidebar));
      const insertBefore = listSection?.nextElementSibling || null;
      if (dockHost.parentElement !== shell || dockHost.nextElementSibling !== insertBefore) {
        if (insertBefore) shell.insertBefore(dockHost, insertBefore);
        else shell.append(dockHost);
      }
    } else if (document.body) {
      dockHost.setAttribute('data-floating', '1');
      dockHost.style.cssText = basket.length
        ? 'display:block;position:fixed;left:16px;bottom:20px;width:280px;z-index:2147483500;'
        : 'display:none;';
      if (dockHost.parentElement !== document.body) document.body.append(dockHost);
    }
  }

  function refreshDock() {
    mountDockContainer();
    if (!basket.length || !state.supported) {
      dockHost.style.display = 'none';
      return;
    }

    dockSummaryText.textContent = `已选 ${basket.length} 个会话`;
    dockCaret.innerHTML = dockExpanded ? chevronDownIcon : chevronUpIcon;
    dockList.hidden = !dockExpanded;

    const activeCid = getActiveCascadeId();
    dockAddCurBtn.hidden = !(isValidUuid(activeCid) && !isInBasket(activeCid));

    dockInsertBtn.disabled = busyNewConvo;
    dockNewBtn.disabled = busyNewConvo;
    dockNewBtn.textContent = busyNewConvo ? '正在新建…' : `新会话并引用 (${basket.length})`;
    dockInsertBtn.textContent = `插入当前框 (${basket.length})`;

    if (dockExpanded) {
      dockList.textContent = '';
      basket.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'item';

        const ord = document.createElement('span');
        ord.className = 'ord';
        ord.textContent = String(idx + 1);

        const main = document.createElement('div');
        main.className = 'item-main';
        const titleEl = document.createElement('span');
        titleEl.className = 'item-title';
        titleEl.textContent = item.title;
        titleEl.title = item.title;
        const projEl = document.createElement('span');
        projEl.className = 'item-proj';
        projEl.textContent = item.projectName || '';
        main.append(titleEl, projEl);

        const ops = document.createElement('div');
        ops.className = 'item-ops';

        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'mini-btn';
        upBtn.innerHTML = chevronUpIcon;
        upBtn.title = '上移';
        upBtn.disabled = idx === 0;
        upBtn.onclick = () => moveBasketItem(item.cascadeId, -1);

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'mini-btn';
        downBtn.innerHTML = chevronDownIcon;
        downBtn.title = '下移';
        downBtn.disabled = idx === basket.length - 1;
        downBtn.onclick = () => moveBasketItem(item.cascadeId, 1);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'mini-btn';
        delBtn.innerHTML = closeIcon;
        delBtn.title = '移除';
        delBtn.onclick = () => removeFromBasket(item.cascadeId);

        ops.append(upBtn, downBtn, delBtn);
        row.append(ord, main, ops);
        dockList.append(row);
      });
    }
  }

  // ---- Global Quick Multi-Select Picker Modal (Shadow DOM) ----
  const pickerHost = document.createElement('ag-convo-drop-picker');
  pickerHost.setAttribute('data-ag-convo-drop-picker', '1');
  pickerHost.style.cssText = 'position:fixed;inset:0;z-index:2147483580;display:none;';
  const pickerShadow = pickerHost.attachShadow({ mode: 'open' });
  const pickerStyle = document.createElement('style');
  pickerStyle.textContent = `
    :host {
      font: 13px/1.45 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      color: var(--foreground, #1f2328);
    }
    * { box-sizing: border-box; }
    .backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.34);
      backdrop-filter: blur(2px);
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: min(11vh, 88px) 16px 24px;
    }
    .panel {
      width: min(620px, 100%);
      max-height: min(74vh, 620px);
      display: flex;
      flex-direction: column;
      border-radius: 14px;
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
      background: var(--background, #ffffff);
      box-shadow: 0 22px 60px rgba(0, 0, 0, 0.28);
      overflow: hidden;
    }
    .search-bar {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 12px 14px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent);
    }
    .search-icon {
      display: inline-flex;
      opacity: 0.55;
      flex: 0 0 auto;
    }
    .search-icon svg {
      width: 16px;
      height: 16px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .search-input {
      flex: 1 1 auto;
      min-width: 0;
      border: 0;
      outline: none;
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 14px;
    }
    .search-input::placeholder { opacity: 0.45; color: inherit; }
    .close-btn {
      border: 0;
      background: transparent;
      color: inherit;
      opacity: 0.55;
      cursor: pointer;
      width: 24px;
      height: 24px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .close-btn:hover { opacity: 1; background: color-mix(in srgb, currentColor 8%, transparent); }
    .close-btn svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.85; stroke-linecap: round; }
    .toolbar {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 12px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
      background: color-mix(in srgb, currentColor 2.5%, transparent);
    }
    .tabs { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
    .tab {
      font: inherit;
      font-size: 11.5px;
      padding: 3px 9px;
      border-radius: 999px;
      border: 1px solid transparent;
      background: transparent;
      color: inherit;
      opacity: 0.72;
      cursor: pointer;
    }
    .tab:hover { opacity: 1; background: color-mix(in srgb, currentColor 7%, transparent); }
    .tab[aria-pressed="true"] {
      opacity: 1;
      font-weight: 580;
      border-color: color-mix(in srgb, var(--primary, #4f7df3) 35%, transparent);
      background: color-mix(in srgb, var(--primary, #4f7df3) 12%, transparent);
      color: var(--primary, #4f7df3);
    }
    .tab[hidden] { display: none; }
    .count-note { font-size: 11px; opacity: 0.55; white-space: nowrap; }
    .chips {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      padding: 8px 12px;
      max-height: 92px;
      overflow-y: auto;
      border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
    }
    .chips[hidden] { display: none; }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      max-width: 220px;
      padding: 2px 6px 2px 7px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--primary, #4f7df3) 13%, transparent);
      border: 1px solid color-mix(in srgb, var(--primary, #4f7df3) 28%, transparent);
      font-size: 11.5px;
    }
    .chip-ord {
      font-weight: 650;
      color: var(--primary, #4f7df3);
      font-size: 10.5px;
    }
    .chip-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chip-del {
      border: 0;
      background: transparent;
      color: inherit;
      opacity: 0.6;
      cursor: pointer;
      padding: 0 2px;
      font-size: 13px;
      line-height: 1;
    }
    .chip-del:hover { opacity: 1; }
    .results {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 6px;
    }
    .empty {
      padding: 36px 16px;
      text-align: center;
      opacity: 0.55;
      font-size: 12.5px;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      border-radius: 8px;
      cursor: pointer;
    }
    .row:hover, .row.active {
      background: color-mix(in srgb, currentColor 6.5%, transparent);
    }
    .row.selected {
      background: color-mix(in srgb, var(--primary, #4f7df3) 10%, transparent);
    }
    .row.selected.active {
      background: color-mix(in srgb, var(--primary, #4f7df3) 16%, transparent);
    }
    .check {
      flex: 0 0 auto;
      width: 18px;
      height: 18px;
      border-radius: 5px;
      border: 1.5px solid color-mix(in srgb, currentColor 28%, transparent);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 10.5px;
      font-weight: 650;
    }
    .row.selected .check {
      border-color: var(--primary, #4f7df3);
      background: var(--primary, #4f7df3);
      color: var(--primary-foreground, #fff);
    }
    .row-main {
      min-width: 0;
      flex: 1 1 auto;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .row-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 520;
      font-size: 13px;
    }
    .row-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      opacity: 0.62;
    }
    .tag {
      display: inline-flex;
      align-items: center;
      padding: 0 6px;
      border-radius: 4px;
      background: color-mix(in srgb, currentColor 8%, transparent);
      max-width: 180px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tag.current {
      background: color-mix(in srgb, var(--primary, #4f7df3) 16%, transparent);
      color: var(--primary, #4f7df3);
      opacity: 1;
      font-weight: 560;
    }
    .footer {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 12px;
      border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent);
      background: color-mix(in srgb, currentColor 2.5%, transparent);
      flex-wrap: wrap;
    }
    .keys {
      font-size: 11px;
      opacity: 0.62;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    kbd {
      font: 10.5px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace;
      padding: 1px 4px;
      border-radius: 4px;
      border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      background: color-mix(in srgb, currentColor 5%, transparent);
    }
    .foot-btns { display: inline-flex; align-items: center; gap: 7px; margin-left: auto; }
    .btn {
      font: inherit;
      font-size: 12px;
      font-weight: 560;
      padding: 6px 12px;
      border-radius: 8px;
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
      background: color-mix(in srgb, currentColor 5%, transparent);
      color: inherit;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn:hover:not(:disabled) { background: color-mix(in srgb, currentColor 11%, transparent); }
    .btn.primary {
      border-color: transparent;
      background: var(--primary, #4f7df3);
      color: var(--primary-foreground, #ffffff);
    }
    .btn.primary:hover:not(:disabled) { opacity: 0.92; }
    .btn:disabled { opacity: 0.45; cursor: default; }
  `;

  const pickerBackdrop = document.createElement('div');
  pickerBackdrop.className = 'backdrop';
  const pickerPanel = document.createElement('div');
  pickerPanel.className = 'panel';
  pickerPanel.setAttribute('role', 'dialog');
  pickerPanel.setAttribute('aria-modal', 'true');
  pickerPanel.setAttribute('aria-label', '多选引用历史会话');

  const pickerSearchBar = document.createElement('div');
  pickerSearchBar.className = 'search-bar';
  const pickerSearchIconEl = document.createElement('span');
  pickerSearchIconEl.className = 'search-icon';
  pickerSearchIconEl.innerHTML = searchIcon;
  const pickerInput = document.createElement('input');
  pickerInput.type = 'text';
  pickerInput.className = 'search-input';
  pickerInput.placeholder = '搜索历史会话标题或项目名（空格分词，支持多选）…';
  const pickerCloseBtn = document.createElement('button');
  pickerCloseBtn.type = 'button';
  pickerCloseBtn.className = 'close-btn';
  pickerCloseBtn.innerHTML = closeIcon;
  pickerCloseBtn.setAttribute('aria-label', '关闭搜索面板');
  pickerSearchBar.append(pickerSearchIconEl, pickerInput, pickerCloseBtn);

  const pickerToolbar = document.createElement('div');
  pickerToolbar.className = 'toolbar';
  const pickerTabs = document.createElement('div');
  pickerTabs.className = 'tabs';
  const tabAll = document.createElement('button');
  tabAll.type = 'button';
  tabAll.className = 'tab';
  tabAll.textContent = '全部会话';
  const tabProject = document.createElement('button');
  tabProject.type = 'button';
  tabProject.className = 'tab';
  tabProject.textContent = '当前项目';
  const tabSelected = document.createElement('button');
  tabSelected.type = 'button';
  tabSelected.className = 'tab';
  tabSelected.textContent = '已选 (0)';
  pickerTabs.append(tabAll, tabProject, tabSelected);
  const pickerCountNote = document.createElement('span');
  pickerCountNote.className = 'count-note';
  pickerToolbar.append(pickerTabs, pickerCountNote);

  const pickerChips = document.createElement('div');
  pickerChips.className = 'chips';
  pickerChips.hidden = true;

  const pickerResults = document.createElement('div');
  pickerResults.className = 'results';

  const pickerFooter = document.createElement('div');
  pickerFooter.className = 'footer';
  const pickerKeys = document.createElement('div');
  pickerKeys.className = 'keys';
  pickerKeys.innerHTML = '<span><kbd>点击</kbd>/<kbd>Tab</kbd> 勾选</span><span><kbd>↵</kbd> 插入当前框</span><span><kbd>⌘↵</kbd> 新会话并引用</span>';
  const pickerFootBtns = document.createElement('div');
  pickerFootBtns.className = 'foot-btns';
  const pickerInsertBtn = document.createElement('button');
  pickerInsertBtn.type = 'button';
  pickerInsertBtn.className = 'btn';
  pickerInsertBtn.textContent = '插入当前框';
  const pickerNewBtn = document.createElement('button');
  pickerNewBtn.type = 'button';
  pickerNewBtn.className = 'btn primary';
  pickerNewBtn.textContent = '新会话并引用';
  pickerFootBtns.append(pickerInsertBtn, pickerNewBtn);
  pickerFooter.append(pickerKeys, pickerFootBtns);

  pickerPanel.append(pickerSearchBar, pickerToolbar, pickerChips, pickerResults, pickerFooter);
  pickerBackdrop.append(pickerPanel);
  pickerShadow.append(pickerStyle, pickerBackdrop);

  function getPickerActionTargets() {
    if (basket.length) return basket;
    const active = pickerFilteredItems[pickerActiveIndex];
    return active ? [active] : [];
  }

  function renderPicker() {
    if (!pickerOpen) return;
    const all = collectAllConversations();
    const curProjectId = getCurrentProjectId();
    const snap = getStoreSnapshot(document.body);
    const curProjectName = snap.projects.find(p => p.id === curProjectId)?.name || '';
    const activeCid = getActiveCascadeId();

    tabProject.hidden = !isAssignableProjectId(curProjectId);
    if (!tabProject.hidden) {
      tabProject.textContent = curProjectName ? `当前项目 · ${curProjectName}` : '当前项目';
    } else if (pickerScope === 'project') {
      pickerScope = 'all';
    }

    tabAll.setAttribute('aria-pressed', pickerScope === 'all' ? 'true' : 'false');
    tabProject.setAttribute('aria-pressed', pickerScope === 'project' ? 'true' : 'false');
    tabSelected.setAttribute('aria-pressed', pickerScope === 'selected' ? 'true' : 'false');
    tabSelected.textContent = `已选 (${basket.length})`;

    // Filter & sort
    const selectedOrder = new Map();
    basket.forEach((b, i) => selectedOrder.set(b.cascadeId, i));
    const tokens = pickerQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);

    const filtered = all.filter(item => {
      if (pickerScope === 'selected' && !selectedOrder.has(item.cascadeId)) return false;
      if (pickerScope === 'project' && isAssignableProjectId(curProjectId) && item.projectId !== curProjectId) return false;
      if (!tokens.length) return true;
      const hay = `${item.title} ${item.projectName} ${item.cascadeId}`.toLowerCase();
      return tokens.every(t => hay.includes(t));
    });

    if (pickerScope === 'selected') {
      filtered.sort((a, b) => (selectedOrder.get(a.cascadeId) ?? 0) - (selectedOrder.get(b.cascadeId) ?? 0));
    } else {
      filtered.sort((a, b) => (b.lastModifiedMs || 0) - (a.lastModifiedMs || 0));
    }

    pickerFilteredItems = filtered.slice(0, MAX_PICKER_RENDER);
    if (pickerActiveIndex >= pickerFilteredItems.length) {
      pickerActiveIndex = Math.max(0, pickerFilteredItems.length - 1);
    }

    pickerCountNote.textContent = filtered.length > MAX_PICKER_RENDER
      ? `显示前 ${MAX_PICKER_RENDER} / 共 ${filtered.length} 条`
      : `共 ${filtered.length} 条`;

    // Render selected chips
    pickerChips.hidden = basket.length === 0;
    pickerChips.textContent = '';
    basket.forEach((item, idx) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      const ord = document.createElement('span');
      ord.className = 'chip-ord';
      ord.textContent = String(idx + 1);
      const txt = document.createElement('span');
      txt.className = 'chip-text';
      txt.textContent = item.title;
      txt.title = item.title;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'chip-del';
      del.textContent = '×';
      del.setAttribute('aria-label', `移出 ${item.title}`);
      del.onclick = () => removeFromBasket(item.cascadeId);
      chip.append(ord, txt, del);
      pickerChips.append(chip);
    });

    // Render results
    pickerResults.textContent = '';
    if (!pickerFilteredItems.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = pickerScope === 'selected' ? '还没有已选会话' : '没有匹配的历史会话';
      pickerResults.append(empty);
    } else {
      pickerFilteredItems.forEach((item, idx) => {
        const selIdx = selectedOrder.has(item.cascadeId) ? selectedOrder.get(item.cascadeId) : -1;
        const row = document.createElement('div');
        row.className = `row${selIdx >= 0 ? ' selected' : ''}${idx === pickerActiveIndex ? ' active' : ''}`;
        row.dataset.idx = String(idx);

        const check = document.createElement('span');
        check.className = 'check';
        check.textContent = selIdx >= 0 ? String(selIdx + 1) : '';

        const main = document.createElement('div');
        main.className = 'row-main';
        const titleEl = document.createElement('div');
        titleEl.className = 'row-title';
        titleEl.textContent = item.title;
        titleEl.title = item.title;

        const meta = document.createElement('div');
        meta.className = 'row-meta';
        if (item.cascadeId === activeCid) {
          const curTag = document.createElement('span');
          curTag.className = 'tag current';
          curTag.textContent = '当前会话';
          meta.append(curTag);
        }
        if (item.projectName) {
          const pTag = document.createElement('span');
          pTag.className = 'tag';
          pTag.textContent = item.projectName;
          meta.append(pTag);
        }
        const rel = formatRelativeTime(item.lastModifiedMs);
        if (rel) {
          const timeEl = document.createElement('span');
          timeEl.textContent = rel;
          meta.append(timeEl);
        }

        main.append(titleEl, meta);
        row.append(check, main);

        row.addEventListener('mouseenter', () => {
          if (pickerActiveIndex === idx) return;
          pickerActiveIndex = idx;
          for (const el of pickerResults.children) {
            el.classList.toggle('active', Number(el.dataset.idx) === idx);
          }
          updatePickerFooterButtons();
        });
        row.addEventListener('click', () => {
          pickerActiveIndex = idx;
          toggleInBasket(item);
          pickerInput.focus();
        });
        pickerResults.append(row);
      });
    }

    updatePickerFooterButtons();
  }

  function updatePickerFooterButtons() {
    const targets = getPickerActionTargets();
    const n = targets.length;
    pickerInsertBtn.disabled = n === 0;
    pickerNewBtn.disabled = n === 0 || busyNewConvo;
    pickerInsertBtn.textContent = basket.length ? `插入当前框 (${basket.length})` : n ? '插入当前框 (1)' : '插入当前框';
    pickerNewBtn.textContent = basket.length ? `新会话并引用 (${basket.length})` : n ? '新会话并引用 (1)' : '新会话并引用';
  }

  function openPicker(preferredCard = null) {
    if (removed || !state.supported) return;
    if (!pickerHost.isConnected && document.body) document.body.append(pickerHost);
    pickerTargetCard = preferredCard || findActiveComposerCard();
    pickerOpen = true;
    pickerQuery = '';
    pickerActiveIndex = 0;
    pickerInput.value = '';
    pickerHost.style.display = 'block';
    renderPicker();
    setTimeout(() => { try { pickerInput.focus(); } catch {} }, 0);
  }

  function closePicker() {
    if (!pickerOpen) return;
    pickerOpen = false;
    pickerHost.style.display = 'none';
  }

  function commitPicker(mode) {
    const targets = getPickerActionTargets();
    if (!targets.length) return;
    const fromBasket = basket.length > 0;
    const targetCard = pickerTargetCard;
    closePicker();
    if (mode === 'new') {
      void startNewConversationWithMentions(targets, { clearOnSuccess: fromBasket });
    } else {
      insertIntoCurrentComposer(targets, { preferredCard: targetCard, clearOnSuccess: fromBasket });
    }
  }

  pickerBackdrop.addEventListener('mousedown', e => {
    if (e.target === pickerBackdrop) closePicker();
  });
  pickerCloseBtn.addEventListener('click', closePicker);
  tabAll.addEventListener('click', () => { pickerScope = 'all'; pickerActiveIndex = 0; renderPicker(); pickerInput.focus(); });
  tabProject.addEventListener('click', () => { pickerScope = 'project'; pickerActiveIndex = 0; renderPicker(); pickerInput.focus(); });
  tabSelected.addEventListener('click', () => { pickerScope = 'selected'; pickerActiveIndex = 0; renderPicker(); pickerInput.focus(); });
  pickerInput.addEventListener('input', () => {
    pickerQuery = pickerInput.value;
    pickerActiveIndex = 0;
    renderPicker();
  });
  pickerInput.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closePicker();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (pickerFilteredItems.length) {
        pickerActiveIndex = (pickerActiveIndex + 1) % pickerFilteredItems.length;
        renderPicker();
        pickerResults.children[pickerActiveIndex]?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (pickerFilteredItems.length) {
        pickerActiveIndex = (pickerActiveIndex - 1 + pickerFilteredItems.length) % pickerFilteredItems.length;
        renderPicker();
        pickerResults.children[pickerActiveIndex]?.scrollIntoView?.({ block: 'nearest' });
      }
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const active = pickerFilteredItems[pickerActiveIndex];
      if (active) toggleInBasket(active);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) commitPicker('new');
      else commitPicker('insert');
    }
  });
  pickerInsertBtn.addEventListener('click', () => commitPicker('insert'));
  pickerNewBtn.addEventListener('click', () => commitPicker('new'));

  function refreshAllUI() {
    if (removed) return;
    syncSidebarRowHighlights();
    refreshDock();
    mountComposerPickerButtons();
    mountConversationMenuItems();
    if (pickerOpen) renderPicker();
  }

  function scheduleScan() {
    if (removed || scanScheduled) return;
    scanScheduled = setTimeout(() => {
      scanScheduled = 0;
      if (removed) return;
      ensureGlobalStyle();
      syncSidebarRowHighlights();
      mountConversationMenuItems();
      mountComposerPickerButtons();
      refreshDock();
    }, 32);
  }

  // ---- Drag State & Bundled Multi-Drag ----
  function getDragItemsForPending(p) {
    if (p && basket.length > 1 && isInBasket(p.cascadeId)) {
      return basket;
    }
    return p ? [p] : [];
  }

  function setHoveredCard(card, p) {
    const items = getDragItemsForPending(p);
    const actionText = items.length > 1 ? `松手引用 ${items.length} 个会话` : '松手引用会话';
    const titleText = items.length > 1
      ? `「${items[0].title}」等`
      : p ? `「${p.title}」` : '';

    if (card === hoveredCard) {
      if (card) {
        if (overlayAction.textContent !== actionText) overlayAction.textContent = actionText;
        if (overlayTitle.textContent !== titleText) overlayTitle.textContent = titleText;
      }
      return;
    }
    hoveredCard = card;
    if (card) {
      ensureGlobalStyle();
      document.documentElement.setAttribute(HOVER_ATTR, '1');
      overlayAction.textContent = actionText;
      overlayTitle.textContent = titleText;
      if (overlayHost.parentElement !== card) card.append(overlayHost);
    } else {
      document.documentElement.removeAttribute(HOVER_ATTR);
      if (overlayHost.isConnected) overlayHost.remove();
    }
  }

  function resetDragState() {
    pending = null;
    hideGhost();
    setHoveredCard(null, null);
  }

  function isNativeDragActive() {
    if (document.querySelector('[data-testid="pointer-drag-shield"]')) return true;
    return document.body?.style?.cursor === 'grabbing';
  }

  function cancelNativeDrag(pointerId) {
    try {
      const cancelInit = { bubbles: false, cancelable: false };
      if (typeof pointerId === 'number') cancelInit.pointerId = pointerId;
      const ev = typeof PointerEvent === 'function'
        ? new PointerEvent('pointercancel', cancelInit)
        : new Event('pointercancel', cancelInit);
      window.dispatchEvent(ev);
    } catch {}

    if (document.querySelector('[data-testid="pointer-drag-shield"]')) {
      try {
        window.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          bubbles: true,
          cancelable: true,
        }));
      } catch {}
    }

    try {
      const store = findStore(document.body);
      if (store?.getState?.()?.layout?.dragOverChatCascadeId != null) {
        store.dispatch?.({ type: 'layout/setDragOverChatCascadeId', payload: null });
      }
    } catch {}
  }

  // ---- Multi-Select Range Helper (Visual Top-to-Bottom Order) ----
  function getVisibleSidebarRowsSorted() {
    const rows = [...document.querySelectorAll('[data-sidebar-row-id]')].filter(r => {
      const cid = (r.getAttribute('data-sidebar-row-id') || '').trim();
      return isValidUuid(cid);
    });
    rows.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      if (ra.top !== rb.top) return ra.top - rb.top;
      return Number(a.getAttribute('data-index') || 0) - Number(b.getAttribute('data-index') || 0);
    });
    return rows;
  }

  function handleModifierRowSelect(hit, event) {
    const { rowEl, cascadeId } = hit;
    if (event.shiftKey && lastAnchorId && lastAnchorId !== cascadeId) {
      const rows = getVisibleSidebarRowsSorted();
      const ids = rows.map(r => (r.getAttribute('data-sidebar-row-id') || '').trim());
      const fromIdx = ids.indexOf(lastAnchorId);
      const toIdx = ids.indexOf(cascadeId);
      if (fromIdx >= 0 && toIdx >= 0) {
        const start = Math.min(fromIdx, toIdx);
        const end = Math.max(fromIdx, toIdx);
        for (let i = start; i <= end; i++) {
          if (!isInBasket(ids[i])) {
            basket.push(resolveConversationMeta(ids[i], rows[i]));
          }
        }
        saveBasketToStorage();
        refreshAllUI();
        lastAnchorId = cascadeId;
        return;
      }
    }

    const added = toggleInBasket(cascadeId, rowEl);
    if (added) lastAnchorId = cascadeId;
    else if (lastAnchorId === cascadeId) lastAnchorId = basket[basket.length - 1]?.cascadeId || '';
  }

  // ---- Global Event Listeners ----
  function rememberRowContext(target) {
    if (!(target instanceof Element)) return;
    const row = target.closest('[data-sidebar-row-id], [data-testid="conversation-row-sidebar"][data-cascade-id]');
    if (!row) return;
    const cid = (row.getAttribute('data-sidebar-row-id') || row.getAttribute('data-cascade-id') || '').trim();
    if (isValidUuid(cid)) {
      lastConversationContext = { cascadeId: cid, at: Date.now() };
    }
  }

  function onContextMenuCapture(event) {
    if (removed) return;
    rememberRowContext(event.target);
    scheduleScan();
  }

  function onFocusIn(event) {
    if (removed) return;
    const card = event.target instanceof Element ? event.target.closest('.surface-composer-card') : null;
    if (card) lastFocusedCard = card;
  }

  function onPointerDown(event) {
    if (removed || !state.supported) return;
    rememberRowContext(event.target);

    const cardHit = event.target instanceof Element ? event.target.closest('.surface-composer-card') : null;
    if (cardHit) lastFocusedCard = cardHit;

    if (event.button !== 0) return;
    if (document.querySelector('[role="menu"]')) return;

    const hit = findSidebarRow(event.target);
    if (!hit) {
      resetDragState();
      return;
    }

    // Cmd+Click or Shift+Click on sidebar row: multi-select into staging basket without navigating or dragging!
    if ((event.metaKey && !event.ctrlKey && !event.altKey) || (event.shiftKey && !event.ctrlKey && !event.altKey)) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      suppressClickRow = hit.rowEl;
      suppressClickUntil = Date.now() + 1500;
      lastPointerToggle = { id: hit.cascadeId, at: Date.now() };
      resetDragState();
      handleModifierRowSelect(hit, event);
      return;
    }

    const meta = resolveConversationMeta(hit.cascadeId, hit.rowEl);
    suppressClickRow = null;
    pending = {
      ...meta,
      rowEl: hit.rowEl,
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      active: false,
      fallbackDrag: false,
    };
  }

  function onPointerMove(event) {
    if (removed || !pending) return;
    if (event.buttons === 0) {
      resetDragState();
      return;
    }
    const dist = Math.max(Math.abs(event.clientX - pending.startX), Math.abs(event.clientY - pending.startY));
    const nativeActive = isNativeDragActive();

    if (!pending.active) {
      if (dist >= DRAG_THRESHOLD_PX && nativeActive) {
        pending.active = true;
        pending.fallbackDrag = false;
      } else if (
        dist >= FALLBACK_DRAG_THRESHOLD_PX
        && !isPointInSidebar(event.clientX, event.clientY)
        && listVisibleComposerCards().length > 0
      ) {
        pending.active = true;
        pending.fallbackDrag = true;
        try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
      } else {
        return;
      }
    }

    if (pending.fallbackDrag && nativeActive) {
      pending.fallbackDrag = false;
      hideGhost();
    } else if (pending.fallbackDrag) {
      showGhost(event.clientX, event.clientY, pending);
    }

    const card = findComposerCardAt(event.clientX, event.clientY);
    setHoveredCard(card, pending);
  }

  function onPointerUp(event) {
    if (removed || !pending) return;
    const current = pending;
    const dist = Math.max(Math.abs(event.clientX - current.startX), Math.abs(event.clientY - current.startY));
    const wasActive = current.active
      || (dist >= DRAG_THRESHOLD_PX && isNativeDragActive())
      || (dist >= FALLBACK_DRAG_THRESHOLD_PX && !isPointInSidebar(event.clientX, event.clientY));
    const targetCard = wasActive ? findComposerCardAt(event.clientX, event.clientY) : null;

    resetDragState();
    if (!targetCard) {
      if (current.fallbackDrag) {
        suppressClickRow = current.rowEl;
        suppressClickUntil = Date.now() + 350;
      }
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    suppressClickRow = current.rowEl;
    suppressClickUntil = Date.now() + 350;

    cancelNativeDrag(current.pointerId);

    const dragItems = getDragItemsForPending(current);
    const bundled = dragItems.length > 1;
    const res = insertConversationMentions(targetCard, dragItems, {
      clientX: event.clientX,
      clientY: event.clientY,
      dedupe: true,
    });
    if (!res.ok) {
      showNotice('未能将此会话插入输入框', '请确认当前页面输入框可用。', 3200);
    } else if (bundled) {
      clearBasket();
      if (res.inserted === 0 && res.skipped > 0) {
        showNotice('所选会话已在输入框中', `已跳过 ${res.skipped} 个重复引用`, 2200);
      } else if (res.skipped > 0) {
        showNotice(`已打包引用 ${res.inserted} 个会话`, `跳过 ${res.skipped} 个已存在引用`, 2400);
      } else if (res.inserted > 0) {
        showNotice(`已打包引用 ${res.inserted} 个会话`, '', 2000);
      }
    } else if (res.inserted === 0 && res.skipped > 0) {
      showNotice('该会话已在输入框中', '', 1800);
    }
  }

  function onPointerCancel() {
    if (!pending) return;
    resetDragState();
  }

  function onClickCapture(event) {
    if (removed) return;
    const target = event.target instanceof Node ? event.target : null;

    if (suppressClickRow && Date.now() <= suppressClickUntil && target && suppressClickRow.contains(target)) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      suppressClickRow = null;
      return;
    }
    if (suppressClickRow && Date.now() > suppressClickUntil) {
      suppressClickRow = null;
    }

    // Fallback for synthetic Cmd/Shift+click dispatched without a preceding pointerdown.
    if (state.supported && ((event.metaKey && !event.ctrlKey && !event.altKey) || (event.shiftKey && !event.ctrlKey && !event.altKey))) {
      const hit = findSidebarRow(event.target);
      if (hit) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (lastPointerToggle.id === hit.cascadeId && Date.now() - lastPointerToggle.at < 450) {
          return;
        }
        handleModifierRowSelect(hit, event);
      }
    }
  }

  function onKeyDown(event) {
    if (removed) return;
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      if (pickerOpen) {
        event.preventDefault();
        event.stopPropagation();
        closePicker();
        return;
      }
      if (pending) {
        resetDragState();
        return;
      }
    }

    // Global shortcut: Option + Shift + R toggles the multi-select conversation picker.
    if (
      state.supported
      && event.altKey
      && event.shiftKey
      && !event.metaKey
      && !event.ctrlKey
      && (event.code === 'KeyR' || String(event.key || '').toLowerCase() === 'r')
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (pickerOpen) closePicker();
      else openPicker(lastFocusedCard);
    }
  }

  function onBlur() {
    if (pending) resetDragState();
  }

  function onResize() {
    if (!removed) scheduleScan();
  }

  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerCancel, true);
  window.addEventListener('click', onClickCapture, true);
  window.addEventListener('contextmenu', onContextMenuCapture, true);
  window.addEventListener('focusin', onFocusIn, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', onBlur);
  window.addEventListener('resize', onResize);

  const observer = typeof MutationObserver === 'function'
    ? new MutationObserver(() => scheduleScan())
    : null;
  if (observer && document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  loadBasketFromStorage();
  ensureGlobalStyle();
  refreshAllUI();

  window[KEY] = {
    version: VERSION,
    build: BUILD,
    inspect() {
      ensureGlobalStyle();
      syncSidebarRowHighlights();
      mountComposerPickerButtons();
      refreshDock();
      return {
        version: VERSION,
        build: BUILD,
        supported: Boolean(state.supported),
        activeDrag: Boolean(pending?.active),
        hoveredComposer: Boolean(hoveredCard?.isConnected),
        composerCards: document.querySelectorAll('.surface-composer-card').length,
        sidebarRows: document.querySelectorAll('[data-sidebar-row-id]').length,
        basketCount: basket.length,
        basketIds: basket.map(b => b.cascadeId),
        pickerOpen,
        dockMounted: dockHost.isConnected,
        pickerButtons: pickerBtnMounts.size,
        totalInserted,
        totalNewConvoTriggered,
      };
    },
    openPicker(card) { openPicker(card); },
    closePicker() { closePicker(); },
    addToBasket(cid) { return addToBasket(cid); },
    removeFromBasket(cid) { return removeFromBasket(cid); },
    clearBasket() { clearBasket(); },
    insertBasket(card) { return insertIntoCurrentComposer(basket, { preferredCard: card, clearOnSuccess: true }); },
    newConvoWith(items, opts) { return startNewConversationWithMentions(items, opts); },
    update(next) {
      if (next && typeof next === 'object') state = next;
      ensureGlobalStyle();
      refreshAllUI();
    },
    remove() {
      removed = true;
      resetDragState();
      closePicker();
      clearTimeout(noticeTimer);
      clearTimeout(scanScheduled);
      for (const tid of pendingDropTimers) clearTimeout(tid);
      pendingDropTimers.clear();
      observer?.disconnect();
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('contextmenu', onContextMenuCapture, true);
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onResize);
      for (const el of document.querySelectorAll(`[${MENU_ATTR}]`)) el.remove();
      for (const row of document.querySelectorAll(`[${SELECTED_ATTR}]`)) {
        row.removeAttribute(SELECTED_ATTR);
        row.removeAttribute(ORDER_ATTR);
        row.querySelector('[data-testid="conversation-row-sidebar"]')?.removeAttribute(ORDER_ATTR);
      }
      for (const mount of pickerBtnMounts.values()) mount.host.remove();
      pickerBtnMounts.clear();
      globalStyle.remove();
      overlayHost.remove();
      ghostHost.remove();
      noticeHost.remove();
      dockHost.remove();
      pickerHost.remove();
      delete window[KEY];
    },
  };
})();
