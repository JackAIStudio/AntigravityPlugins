(() => {
  const KEY = '__antigravityBookmarksV1';
  const VERSION = '1.0.0';
  const BINDING = '__antigravityBookmarksRequestV1';
  const STYLE_ID = 'ag-bookmarks-style-v1';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.remove();

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const MAX_LABEL_LENGTH = 120;

  let state = { supported: true, message: '', revision: 0, bookmarks: {} };
  let removed = false;
  let scheduled = 0;

  const localCache = new Map(); // cid -> Map<stepIndex, entry>
  const knownCids = new Set();
  const pendingSyncCids = new Set();
  const requests = new Map();
  const toolbarMounts = new Map(); // toolbarEl -> mount
  const cardMounts = new Map(); // cardEl -> mount
  const rowMounts = new Map(); // liEl -> mount
  const railMounts = new Map(); // navEl -> mount
  const enrichedKeys = new Set(); // `${cid}:${stepIndex}` already fetched/enriched
  const fetchingKeys = new Set();

  let activePopover = null; // { nav, cid, triggerHost }

  const BOOKMARK_OUTLINE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-3.75L6 21V4.5Z"/></svg>';
  const BOOKMARK_FILLED_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-3.75L6 21V4.5Z"/></svg>';
  const UP_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>';
  const DOWN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const CLOSE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  const GLOBAL_CSS = `
    :root {
      --ag-bm-gold: #f59e0b;
      --ag-bm-gold-strong: #d97706;
      --ag-bm-gold-soft: rgba(245, 158, 11, 0.12);
      --ag-bm-gold-soft-hover: rgba(245, 158, 11, 0.20);
      --ag-bm-gold-ring: rgba(245, 158, 11, 0.34);
    }
    .dark, [data-theme="dark"] {
      --ag-bm-gold: #fbbf24;
      --ag-bm-gold-strong: #fbbf24;
      --ag-bm-gold-soft: rgba(251, 191, 36, 0.14);
      --ag-bm-gold-soft-hover: rgba(251, 191, 36, 0.22);
      --ag-bm-gold-ring: rgba(251, 191, 36, 0.38);
    }
    @media (prefers-color-scheme: dark) {
      :root:not(.light):not([data-theme="light"]) {
        --ag-bm-gold: #fbbf24;
        --ag-bm-gold-strong: #fbbf24;
        --ag-bm-gold-soft: rgba(251, 191, 36, 0.14);
        --ag-bm-gold-soft-hover: rgba(251, 191, 36, 0.22);
        --ag-bm-gold-ring: rgba(251, 191, 36, 0.38);
      }
    }

    nav[data-testid="conversation-navigator"][data-ag-has-bookmarks="1"] ol {
      opacity: 0.88 !important;
    }
    nav[data-testid="conversation-navigator"][data-ag-has-bookmarks="1"]:hover ol,
    nav[data-testid="conversation-navigator"][data-ag-has-bookmarks="1"]:focus-within ol {
      opacity: 1 !important;
    }

    button[data-testid="conversation-navigator-turn"][data-ag-bookmarked="1"] > span {
      background-color: var(--ag-bm-gold) !important;
      width: 7px !important;
      height: 7px !important;
      box-shadow: 0 0 0 1.5px var(--ag-bm-gold-ring);
    }
    button[data-testid="conversation-navigator-turn"][data-ag-bookmarked="1"][data-active="true"] > span {
      background-color: var(--ag-bm-gold) !important;
      width: 7px !important;
      height: 7px !important;
      box-shadow: 0 0 0 1.5px var(--background, #ffffff), 0 0 0 3px var(--ag-bm-gold) !important;
    }
    button[data-testid="conversation-navigator-turn"][data-ag-bookmarked="1"]:hover > span,
    button[data-testid="conversation-navigator-turn"][data-ag-bookmarked="1"]:focus-visible > span {
      transform: scale(1.25);
    }
    button[data-testid="conversation-navigator-turn"][data-ag-bm-pulse="1"] > span {
      animation: ag-bm-dot-pulse 280ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    @keyframes ag-bm-dot-pulse {
      0% { transform: scale(1); }
      45% { transform: scale(1.7); }
      100% { transform: scale(1); }
    }

    button[data-testid="conversation-navigator-group"][data-ag-bm-group="1"] > span {
      background-color: var(--ag-bm-gold) !important;
      width: 5px !important;
      box-shadow: 0 0 0 1.5px var(--ag-bm-gold-ring);
    }

    [data-testid="conversation-navigator-group-card"] li[data-ag-bm-group-row="1"] {
      display: flex !important;
      align-items: center !important;
      gap: 2px;
      border-radius: 6px;
      transition: background-color 120ms ease;
    }
    [data-testid="conversation-navigator-group-card"] li[data-ag-bm-group-row="1"] > button {
      flex: 1 1 auto;
      min-width: 0;
    }
    [data-testid="conversation-navigator-group-card"] li[data-ag-bm-group-row="1"][data-ag-bookmarked="1"] {
      background-color: var(--ag-bm-gold-soft);
      box-shadow: inset 2px 0 0 var(--ag-bm-gold);
    }
    [data-testid="conversation-navigator-group-card"] li[data-ag-bm-group-row="1"]:hover ag-bookmark-row-btn {
      opacity: 1;
    }

    [data-ag-turn-bookmarked="1"] {
      box-shadow: 0 0 0 1px var(--ag-bm-gold-ring), inset 3px 0 0 var(--ag-bm-gold) !important;
    }

    @media (prefers-reduced-motion: reduce) {
      button[data-testid="conversation-navigator-turn"][data-ag-bm-pulse="1"] > span {
        animation: none;
      }
    }
  `;

  const globalStyle = document.createElement('style');
  globalStyle.id = STYLE_ID;
  globalStyle.textContent = GLOBAL_CSS;

  function ensureGlobalStyle() {
    if (!globalStyle.isConnected && document.head) document.head.append(globalStyle);
  }

  function normalizeCid(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim().toLowerCase();
    return UUID_RE.test(trimmed) ? trimmed : '';
  }

  function activeUrlCid() {
    const match = location.pathname.match(/^\/c\/([0-9a-f-]{36})(?:\/|$)/i);
    return match ? normalizeCid(match[1]) : '';
  }

  function sanitizeLabel(value) {
    if (typeof value !== 'string') return '';
    const collapsed = value.replace(/\s+/g, ' ').trim();
    if (!collapsed) return '';
    return collapsed.length <= MAX_LABEL_LENGTH ? collapsed : `${collapsed.slice(0, MAX_LABEL_LENGTH - 1)}…`;
  }

  function formatTime(timeMs) {
    if (typeof timeMs !== 'number' || !Number.isFinite(timeMs) || timeMs <= 0) return '';
    try {
      const date = new Date(timeMs);
      const now = new Date();
      const sameDay = date.toDateString() === now.toDateString();
      const hhmm = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
      if (sameDay) return hhmm;
      const md = new Intl.DateTimeFormat(undefined, { month: 'numeric', day: 'numeric' }).format(date);
      return `${md} ${hhmm}`;
    } catch {
      return '';
    }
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

  function findTurnIndexByStep(turns, stepIndex) {
    if (!Array.isArray(turns) || !turns.length || !Number.isInteger(stepIndex)) return -1;
    let lo = 0;
    let hi = turns.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const s = turns[mid]?.startStepIndex;
      if (Number.isInteger(s) && s <= stepIndex) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }

  function findExactTurnIndex(turns, startStepIndex) {
    if (!Array.isArray(turns) || !Number.isInteger(startStepIndex)) return -1;
    const idx = findTurnIndexByStep(turns, startStepIndex);
    if (idx >= 0 && turns[idx]?.startStepIndex === startStepIndex) return idx;
    return turns.findIndex(t => t?.startStepIndex === startStepIndex);
  }

  function readProviderContext(element) {
    let fiber = currentFiber(element);
    let cid = '';
    let navCtx = null;
    let turns = null;
    let sections = null;
    let steps = null;

    for (let i = 0; fiber && i < 220; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;

      if (!steps && Array.isArray(p.steps) && p.steps.length && p.steps.at(-1)?.metadata) {
        steps = p.steps;
      }

      if (!navCtx && p.value && typeof p.value === 'object' && Array.isArray(p.value.turns) && typeof p.value.jumpTo === 'function') {
        navCtx = p.value;
        if (!turns) turns = p.value.turns;
      }

      if (!turns && Array.isArray(p.turns) && (!p.turns.length || Number.isInteger(p.turns[0]?.startStepIndex))) {
        turns = p.turns;
      }

      if (!sections && p.sections && typeof p.sections === 'object' && typeof p.sections.startStepIndexByElement?.get === 'function') {
        sections = p.sections;
      }

      if (!cid) {
        const cand = normalizeCid(p.conversationId || p.cascadeId || '');
        if (cand) cid = cand;
      }

      if (cid && navCtx && sections) break;
    }

    if (!cid && navCtx && typeof navCtx.getTurnQueryArg === 'function' && Array.isArray(turns) && turns.length) {
      try {
        cid = normalizeCid(navCtx.getTurnQueryArg(0)?.conversationId || '');
      } catch {}
    }

    return {
      cid,
      navCtx,
      turns,
      sections,
      steps,
      activeIndex: Number.isInteger(navCtx?.activeIndex) ? navCtx.activeIndex : undefined,
    };
  }

  function readTurnArgFromFiber(element, maxDepth = 24) {
    let fiber = currentFiber(element);
    for (let i = 0; fiber && i < maxDepth; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (p.arg && typeof p.arg === 'object' && Number.isInteger(p.arg.startStepIndex)) {
        return {
          cid: normalizeCid(p.arg.conversationId || ''),
          turnIndex: Number.isInteger(p.arg.turnIndex) ? p.arg.turnIndex : -1,
          stepIndex: p.arg.startStepIndex,
          timeMs: typeof p.timeMs === 'number' ? p.timeMs : undefined,
        };
      }
    }
    return null;
  }

  function readChapterFromFiber(element, maxDepth = 18) {
    let fiber = currentFiber(element);
    for (let i = 0; fiber && i < maxDepth; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (
        p.chapter
        && typeof p.chapter === 'object'
        && Number.isInteger(p.chapter.startIndex)
        && Number.isInteger(p.chapter.endIndexExclusive)
      ) {
        return p.chapter;
      }
    }
    return null;
  }

  function extractUserStepText(containerEl) {
    if (!containerEl) return '';
    const userStep = containerEl.matches?.('[data-testid="user-input-step"]')
      ? containerEl
      : containerEl.querySelector?.('[data-testid="user-input-step"]');
    if (!userStep) return '';
    const bubble = userStep.querySelector?.('.agy-user-bubble-frame') || userStep;
    const clone = bubble.cloneNode(true);
    if (clone.querySelectorAll) {
      for (const node of clone.querySelectorAll('button, [data-testid="queued-decorators"], [data-no-scroll-jump], svg')) {
        node.remove();
      }
    }
    return sanitizeLabel(clone.textContent || '');
  }

  function findSectionElementForStep(sections, stepIndex) {
    if (!sections || !Number.isInteger(stepIndex)) return null;
    if (sections.sections && typeof sections.sections[Symbol.iterator] === 'function') {
      for (const [key, value] of sections.sections) {
        if (value?.startStepIndex === stepIndex && !sections.pendingDetach?.has?.(key) && value.element?.isConnected) {
          return value.element;
        }
      }
    }
    return null;
  }

  function resolveToolbarTurn(toolbar) {
    const ctx = readProviderContext(toolbar);
    let cid = ctx.cid;
    if (!cid) {
      const navs = document.querySelectorAll('nav[data-testid="conversation-navigator"]');
      if (navs.length <= 1) cid = activeUrlCid();
    }

    let stepIndex = null;
    let turnIndex = -1;
    let timeMs;
    let sectionEl = null;

    // 1. Prefer exact official section element registration.
    if (typeof ctx.sections?.startStepIndexByElement?.get === 'function') {
      let cur = toolbar;
      for (let i = 0; cur && i < 24; i++, cur = cur.parentElement) {
        const s = ctx.sections.startStepIndexByElement.get(cur);
        if (Number.isInteger(s)) {
          stepIndex = s;
          sectionEl = cur;
          break;
        }
      }
    }

    // 2. Map reply step index through native turns binary search.
    const replyStep = ctx.steps?.[0]?.metadata?.sourceTrajectoryStepInfo?.stepIndex
      ?? ctx.steps?.at(-1)?.metadata?.sourceTrajectoryStepInfo?.stepIndex;

    if (stepIndex === null && Array.isArray(ctx.turns) && ctx.turns.length && Number.isInteger(replyStep)) {
      const idx = findTurnIndexByStep(ctx.turns, replyStep);
      if (idx >= 0 && Number.isInteger(ctx.turns[idx]?.startStepIndex)) {
        turnIndex = idx;
        stepIndex = ctx.turns[idx].startStepIndex;
      }
    }

    // 3. Fallback: inspect nearest turn ancestor containing a user-input-step.
    if (stepIndex === null) {
      let cur = toolbar.parentElement;
      for (let i = 0; cur && i < 12; i++, cur = cur.parentElement) {
        const userStep = cur.querySelector?.('[data-testid="user-input-step"]');
        if (userStep) {
          sectionEl = cur;
          const userFiber = readProviderContext(userStep);
          const uStep = userFiber.steps?.[0]?.metadata?.sourceTrajectoryStepInfo?.stepIndex;
          if (Number.isInteger(uStep)) stepIndex = uStep;
          break;
        }
      }
    }

    if (stepIndex !== null && Array.isArray(ctx.turns) && ctx.turns.length) {
      if (turnIndex < 0) turnIndex = findExactTurnIndex(ctx.turns, stepIndex);
      if (turnIndex >= 0 && typeof ctx.turns[turnIndex]?.startTimeMs === 'number') {
        timeMs = ctx.turns[turnIndex].startTimeMs;
      }
    }

    if (!sectionEl && stepIndex !== null) {
      sectionEl = findSectionElementForStep(ctx.sections, stepIndex);
    }
    const label = extractUserStepText(sectionEl);

    return { cid, stepIndex, turnIndex, timeMs, label, sectionEl };
  }

  function getBookmarkMap(cid) {
    const key = normalizeCid(cid);
    if (!key) return null;
    return localCache.get(key) || null;
  }

  function isBookmarked(cid, stepIndex) {
    if (!Number.isInteger(stepIndex)) return false;
    return Boolean(getBookmarkMap(cid)?.has(stepIndex));
  }

  function listBookmarks(cid) {
    const map = getBookmarkMap(cid);
    if (!map || !map.size) return [];
    return [...map.values()].sort((a, b) => a.stepIndex - b.stepIndex);
  }

  function setLocalList(cid, items) {
    const key = normalizeCid(cid);
    if (!key) return;
    knownCids.add(key);
    pendingSyncCids.delete(key);
    if (!Array.isArray(items) || !items.length) {
      localCache.delete(key);
      return;
    }
    const map = new Map();
    for (const item of items) {
      if (item && Number.isInteger(item.stepIndex)) {
        map.set(item.stepIndex, { ...item });
      }
    }
    if (map.size) localCache.set(key, map);
    else localCache.delete(key);
  }

  // Toast notice for errors or feedback when needed.
  const noticeHost = document.createElement('ag-bookmarks-notice');
  noticeHost.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(360px,calc(100vw - 40px));display:none';
  const noticeShadow = noticeHost.attachShadow({ mode: 'open' });
  const noticeStyle = document.createElement('style');
  noticeStyle.textContent = ':host{font:12.5px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:var(--foreground,#222)}.box{background:var(--background,#fff);border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:10px;box-shadow:0 6px 24px #0002;padding:9px 12px;display:flex;gap:10px;align-items:center}p{margin:0;white-space:pre-line;overflow-wrap:anywhere}button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;opacity:.55;font-size:16px;padding:0;line-height:1}button:hover{opacity:1}';
  noticeShadow.append(noticeStyle);
  const noticeBox = document.createElement('div');
  noticeBox.className = 'box';
  noticeBox.setAttribute('role', 'status');
  const noticeText = document.createElement('p');
  const noticeClose = document.createElement('button');
  noticeClose.type = 'button';
  noticeClose.textContent = '×';
  noticeClose.setAttribute('aria-label', '关闭提示');
  let noticeTimer = 0;
  noticeClose.onclick = () => { noticeHost.style.display = 'none'; clearTimeout(noticeTimer); };
  noticeBox.append(noticeText, noticeClose);
  noticeShadow.append(noticeBox);

  function showNotice(message, duration = 2600) {
    if (removed || !message) return;
    if (!noticeHost.isConnected && document.body) document.body.append(noticeHost);
    noticeText.textContent = message;
    noticeHost.style.display = 'block';
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { noticeHost.style.display = 'none'; }, duration);
  }

  function dispatchRequest(payload) {
    if (removed) return false;
    if (typeof window[BINDING] !== 'function') {
      if (payload.action !== 'sync' && payload.action !== 'enrich') {
        showNotice('收藏服务正在连接，请稍后再试。');
      }
      return false;
    }
    const requestId = crypto.randomUUID();
    requests.set(requestId, { ...payload, requestId, createdAt: Date.now() });
    window[BINDING](requestId);
    return true;
  }

  function requestSyncIfUnknown(cid) {
    const key = normalizeCid(cid);
    if (!key || knownCids.has(key) || pendingSyncCids.has(key)) return;
    if (typeof window[BINDING] !== 'function') return;
    pendingSyncCids.add(key);
    dispatchRequest({ action: 'sync', cid: key });
  }

  function pulseDot(btn) {
    if (!btn || !btn.isConnected) return;
    btn.removeAttribute('data-ag-bm-pulse');
    void btn.offsetWidth;
    btn.setAttribute('data-ag-bm-pulse', '1');
    setTimeout(() => {
      if (btn.isConnected) btn.removeAttribute('data-ag-bm-pulse');
    }, 320);
  }

  function extractFirstStepText(turnData) {
    const first = turnData?.firstStep?.step;
    if (!first || first.case !== 'userInput') return '';
    const v = first.value;
    if (!v || typeof v !== 'object') return '';
    if (typeof v.userResponse === 'string' && v.userResponse.trim()) return sanitizeLabel(v.userResponse);
    if (Array.isArray(v.items)) {
      const text = v.items.map(it => it?.item?.value?.text || it?.text || '').filter(Boolean).join(' ');
      if (text.trim()) return sanitizeLabel(text);
    }
    return '';
  }

  async function maybeFetchAndEnrich(cid, navCtx, turnIndex, stepIndex) {
    const key = `${cid}:${stepIndex}`;
    if (enrichedKeys.has(key) || fetchingKeys.has(key)) return;
    const entry = getBookmarkMap(cid)?.get(stepIndex);
    if (!entry || entry.label) {
      enrichedKeys.add(key);
      return;
    }
    if (!navCtx || typeof navCtx.getTurnQueryArg !== 'function' || turnIndex < 0) return;

    let arg;
    try {
      arg = navCtx.getTurnQueryArg(turnIndex);
    } catch {
      return;
    }
    if (!arg || typeof arg.fetch !== 'function') return;
    fetchingKeys.add(key);
    try {
      const res = await arg.fetch({ conversationId: arg.conversationId || cid, stepIndices: [stepIndex] });
      const turn = res?.turns?.find?.(t => t?.startStepIndex === stepIndex) || res?.turns?.[0];
      const label = extractFirstStepText(turn);
      if (label && isBookmarked(cid, stepIndex)) {
        enrichedKeys.add(key);
        const map = getBookmarkMap(cid);
        const cur = map?.get(stepIndex);
        if (cur && !cur.label) {
          cur.label = label;
          dispatchRequest({ action: 'enrich', cid, stepIndex, label, timeMs: cur.timeMs });
          renderPopover();
        }
      }
    } catch {} finally {
      fetchingKeys.delete(key);
    }
  }

  function toggleBookmark({ cid, stepIndex, label = '', timeMs, navCtx = null, turnIndex = -1, dotEl = null }) {
    const normCid = normalizeCid(cid);
    if (!normCid || !Number.isInteger(stepIndex)) return false;
    if (!state.supported) {
      showNotice(state.message || '当前版本暂不支持收藏功能。');
      return false;
    }
    const cleanLabel = sanitizeLabel(label);
    const existed = isBookmarked(normCid, stepIndex);
    const prevList = listBookmarks(normCid);

    // Optimistic local update for instant visual response.
    if (existed) {
      const next = prevList.filter(item => item.stepIndex !== stepIndex);
      setLocalList(normCid, next);
    } else {
      const entry = {
        stepIndex,
        createdAt: Date.now(),
        ...(cleanLabel ? { label: cleanLabel } : {}),
        ...(typeof timeMs === 'number' && Number.isFinite(timeMs) && timeMs > 0 ? { timeMs: Math.trunc(timeMs) } : {}),
      };
      setLocalList(normCid, [...prevList, entry]);
      if (!cleanLabel && navCtx && turnIndex >= 0) {
        void maybeFetchAndEnrich(normCid, navCtx, turnIndex, stepIndex);
      }
    }

    if (dotEl) pulseDot(dotEl);
    scan();
    renderPopover();

    const ok = dispatchRequest({
      action: 'toggle',
      cid: normCid,
      stepIndex,
      ...(cleanLabel ? { label: cleanLabel } : {}),
      ...(typeof timeMs === 'number' && Number.isFinite(timeMs) && timeMs > 0 ? { timeMs: Math.trunc(timeMs) } : {}),
    });
    if (!ok) {
      setLocalList(normCid, prevList);
      scan();
      renderPopover();
    }
    return ok;
  }

  function removeBookmark(cid, stepIndex) {
    const normCid = normalizeCid(cid);
    if (!normCid || !Number.isInteger(stepIndex) || !isBookmarked(normCid, stepIndex)) return false;
    const prevList = listBookmarks(normCid);
    setLocalList(normCid, prevList.filter(item => item.stepIndex !== stepIndex));
    scan();
    renderPopover();

    const ok = dispatchRequest({ action: 'remove', cid: normCid, stepIndex });
    if (!ok) {
      setLocalList(normCid, prevList);
      scan();
      renderPopover();
    }
    return ok;
  }

  function enrichIfMissing(cid, stepIndex, label, timeMs) {
    const normCid = normalizeCid(cid);
    const cleanLabel = sanitizeLabel(label);
    if (!normCid || !Number.isInteger(stepIndex) || !cleanLabel) return;
    const entry = getBookmarkMap(normCid)?.get(stepIndex);
    if (!entry) return;
    const key = `${normCid}:${stepIndex}`;
    if (entry.label || enrichedKeys.has(key)) return;
    enrichedKeys.add(key);
    entry.label = cleanLabel;
    if (entry.timeMs === undefined && typeof timeMs === 'number' && Number.isFinite(timeMs) && timeMs > 0) {
      entry.timeMs = Math.trunc(timeMs);
    }
    dispatchRequest({
      action: 'enrich',
      cid: normCid,
      stepIndex,
      label: cleanLabel,
      ...(entry.timeMs !== undefined ? { timeMs: entry.timeMs } : {}),
    });
  }

  // ---- Floating Bookmark List Popover (mounted on document.body) ----
  const popoverHost = document.createElement('ag-bookmark-popover');
  popoverHost.setAttribute('data-ag-bookmark-popover', '1');
  popoverHost.style.cssText = 'position:fixed;z-index:2147483500;display:none';
  const popoverShadow = popoverHost.attachShadow({ mode: 'open' });
  const popoverStyle = document.createElement('style');
  popoverStyle.textContent = `
    :host {
      font: 12.5px/1.45 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      color: var(--foreground, #1f2328);
    }
    * { box-sizing: border-box; }
    .panel {
      width: 288px;
      max-width: calc(100vw - 32px);
      background: var(--background, #ffffff);
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
      border-radius: 12px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.06);
      overflow: hidden;
      animation: ag-bm-pop-in 120ms ease-out;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px 7px 11px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent);
    }
    .title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      color: var(--foreground, #1f2328);
    }
    .title svg {
      width: 13px;
      height: 13px;
      color: var(--ag-bm-gold, #f59e0b);
      fill: currentColor;
      stroke: currentColor;
      stroke-width: 1.5;
    }
    .count {
      font-size: 11px;
      font-weight: 500;
      color: var(--muted-foreground, #6b7280);
      font-variant-numeric: tabular-nums;
    }
    .tools {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }
    .icon-btn {
      border: 0;
      background: transparent;
      color: var(--muted-foreground, #6b7280);
      width: 24px;
      height: 24px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }
    .icon-btn:hover {
      background: color-mix(in srgb, currentColor 8%, transparent);
      color: var(--foreground, #1f2328);
    }
    .icon-btn:disabled {
      opacity: 0.3;
      cursor: default;
    }
    .icon-btn svg {
      width: 14px;
      height: 14px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .list {
      list-style: none;
      margin: 0;
      padding: 5px;
      max-height: min(320px, calc(100vh - 140px));
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .item {
      display: flex;
      align-items: stretch;
      gap: 2px;
      border-radius: 8px;
      transition: background-color 120ms ease;
    }
    .item:hover {
      background: color-mix(in srgb, currentColor 6%, transparent);
    }
    .item.active {
      background: var(--ag-bm-gold-soft, rgba(245, 158, 11, 0.12));
    }
    .item.active:hover {
      background: var(--ag-bm-gold-soft-hover, rgba(245, 158, 11, 0.2));
    }
    .jump {
      flex: 1 1 auto;
      min-width: 0;
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      padding: 7px 6px 7px 8px;
      cursor: pointer;
      display: flex;
      align-items: flex-start;
      gap: 8px;
      border-radius: 8px;
    }
    .badge {
      flex: 0 0 auto;
      min-width: 24px;
      height: 19px;
      padding: 0 5px;
      border-radius: 999px;
      background: var(--ag-bm-gold-soft, rgba(245, 158, 11, 0.14));
      color: var(--ag-bm-gold-strong, #d97706);
      font-size: 11px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-top: 1px;
    }
    .item.active .badge {
      background: var(--ag-bm-gold, #f59e0b);
      color: #ffffff;
    }
    .body {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .snippet {
      font-size: 12.5px;
      line-height: 1.38;
      color: var(--foreground, #1f2328);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }
    .snippet.muted {
      color: var(--muted-foreground, #6b7280);
    }
    .meta {
      font-size: 10.5px;
      color: var(--muted-foreground, #6b7280);
      font-variant-numeric: tabular-nums;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .active-tag {
      color: var(--ag-bm-gold-strong, #d97706);
      font-weight: 550;
    }
    .del {
      flex: 0 0 auto;
      align-self: center;
      border: 0;
      background: transparent;
      color: var(--muted-foreground, #6b7280);
      width: 24px;
      height: 24px;
      margin-right: 4px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      opacity: 0;
      transition: opacity 120ms ease, background-color 120ms ease, color 120ms ease;
    }
    .item:hover .del,
    .item:focus-within .del {
      opacity: 0.72;
    }
    .del:hover {
      opacity: 1 !important;
      background: color-mix(in srgb, currentColor 10%, transparent);
      color: var(--foreground, #1f2328);
    }
    .del svg {
      width: 13px;
      height: 13px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
    }
    .footer {
      padding: 6px 11px;
      border-top: 1px solid color-mix(in srgb, currentColor 8%, transparent);
      font-size: 10.5px;
      color: var(--muted-foreground, #6b7280);
      display: flex;
      justify-content: space-between;
      gap: 8px;
    }
    @keyframes ag-bm-pop-in {
      from { opacity: 0; transform: translateX(-4px); }
      to { opacity: 1; transform: translateX(0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .panel { animation: none; }
    }
  `;
  const popoverPanel = document.createElement('div');
  popoverPanel.className = 'panel';
  popoverPanel.setAttribute('role', 'dialog');
  popoverPanel.setAttribute('aria-label', '本会话收藏列表');
  popoverShadow.append(popoverStyle, popoverPanel);

  function closePopover() {
    activePopover = null;
    popoverHost.style.display = 'none';
    for (const mount of railMounts.values()) {
      mount.button.setAttribute('aria-expanded', 'false');
    }
  }

  function jumpToTurn(navCtx, sections, turnIndex, stepIndex) {
    if (navCtx && typeof navCtx.jumpTo === 'function' && turnIndex >= 0) {
      try {
        if (navCtx.jumpTo(turnIndex)) return true;
      } catch {}
    }
    const el = findSectionElementForStep(sections, stepIndex);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return true;
    }
    return false;
  }

  function jumpRelativeBookmark(nav, direction) {
    if (!nav || !nav.isConnected) return false;
    const ctx = readProviderContext(nav);
    const cid = ctx.cid || (document.querySelectorAll('nav[data-testid="conversation-navigator"]').length <= 1 ? activeUrlCid() : '');
    const items = listBookmarks(cid);
    if (!items.length || !Array.isArray(ctx.turns) || !ctx.turns.length) return false;

    const mapped = items
      .map(item => ({ item, turnIndex: findExactTurnIndex(ctx.turns, item.stepIndex) }))
      .filter(x => x.turnIndex >= 0)
      .sort((a, b) => a.turnIndex - b.turnIndex);
    if (!mapped.length) return false;

    const current = Number.isInteger(ctx.activeIndex) ? ctx.activeIndex : -1;
    let target;
    if (direction < 0) {
      const prev = [...mapped].reverse().find(x => x.turnIndex < current);
      target = prev || mapped[mapped.length - 1];
    } else {
      const next = mapped.find(x => x.turnIndex > current);
      target = next || mapped[0];
    }
    if (!target) return false;
    return jumpToTurn(ctx.navCtx, ctx.sections, target.turnIndex, target.item.stepIndex);
  }

  function positionPopover(triggerHost) {
    if (!triggerHost || !triggerHost.isConnected) return;
    const rect = triggerHost.getBoundingClientRect();
    const panelWidth = 288;
    const viewportW = window.innerWidth || 1280;
    const viewportH = window.innerHeight || 800;
    let left = rect.right + 10;
    if (left + panelWidth > viewportW - 12) {
      left = Math.max(12, rect.left - panelWidth - 10);
    }
    popoverHost.style.left = `${Math.round(left)}px`;
    popoverHost.style.top = `${Math.max(16, Math.round(rect.top - 6))}px`;
    popoverHost.style.display = 'block';
    const panelRect = popoverPanel.getBoundingClientRect();
    if (panelRect.bottom > viewportH - 16) {
      const top = Math.max(16, viewportH - 16 - panelRect.height);
      popoverHost.style.top = `${Math.round(top)}px`;
    }
  }

  function renderPopover() {
    if (!activePopover) return;
    const { nav, triggerHost } = activePopover;
    if (!nav.isConnected || !triggerHost.isConnected) {
      closePopover();
      return;
    }
    const ctx = readProviderContext(nav);
    const cid = ctx.cid || activePopover.cid;
    activePopover.cid = cid;
    const items = listBookmarks(cid);
    if (!items.length) {
      closePopover();
      return;
    }

    if (!popoverHost.isConnected && document.body) document.body.append(popoverHost);
    popoverPanel.textContent = '';

    const header = document.createElement('div');
    header.className = 'header';
    const title = document.createElement('div');
    title.className = 'title';
    title.innerHTML = BOOKMARK_FILLED_SVG;
    const titleText = document.createElement('span');
    titleText.textContent = '已收藏';
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = `${items.length} 条`;
    title.append(titleText, count);

    const tools = document.createElement('div');
    tools.className = 'tools';
    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'icon-btn';
    prevBtn.innerHTML = UP_SVG;
    prevBtn.title = '上一条收藏 (⌥⇧↑)';
    prevBtn.setAttribute('aria-label', '上一条收藏');
    prevBtn.disabled = items.length < 2;
    prevBtn.onclick = e => {
      e.stopPropagation();
      jumpRelativeBookmark(nav, -1);
      renderPopover();
    };

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'icon-btn';
    nextBtn.innerHTML = DOWN_SVG;
    nextBtn.title = '下一条收藏 (⌥⇧↓)';
    nextBtn.setAttribute('aria-label', '下一条收藏');
    nextBtn.disabled = items.length < 2;
    nextBtn.onclick = e => {
      e.stopPropagation();
      jumpRelativeBookmark(nav, 1);
      renderPopover();
    };

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.innerHTML = CLOSE_SVG;
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭收藏列表');
    closeBtn.onclick = e => { e.stopPropagation(); closePopover(); };

    tools.append(prevBtn, nextBtn, closeBtn);
    header.append(title, tools);

    const list = document.createElement('ul');
    list.className = 'list';

    for (const item of items) {
      const turnIndex = findExactTurnIndex(ctx.turns, item.stepIndex);
      const isCurrent = turnIndex >= 0 && turnIndex === ctx.activeIndex;
      const sectionEl = findSectionElementForStep(ctx.sections, item.stepIndex);
      const liveSnippet = extractUserStepText(sectionEl);
      const timeMs = (turnIndex >= 0 && ctx.turns?.[turnIndex]?.startTimeMs) || item.timeMs;

      if (liveSnippet && !item.label) {
        enrichIfMissing(cid, item.stepIndex, liveSnippet, timeMs);
      } else if (!liveSnippet && !item.label && turnIndex >= 0) {
        void maybeFetchAndEnrich(cid, ctx.navCtx, turnIndex, item.stepIndex);
      }

      const li = document.createElement('li');
      li.className = isCurrent ? 'item active' : 'item';

      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'jump';
      jumpBtn.onclick = e => {
        e.stopPropagation();
        jumpToTurn(ctx.navCtx, ctx.sections, turnIndex, item.stepIndex);
        closePopover();
      };

      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = turnIndex >= 0 ? `#${turnIndex + 1}` : `#${item.stepIndex}`;

      const body = document.createElement('span');
      body.className = 'body';
      const snippet = document.createElement('span');
      const displayText = liveSnippet || item.label || '';
      snippet.className = displayText ? 'snippet' : 'snippet muted';
      snippet.textContent = displayText || (turnIndex >= 0 ? `第 ${turnIndex + 1} 轮对话` : `步骤 ${item.stepIndex}`);

      const meta = document.createElement('span');
      meta.className = 'meta';
      const formattedTime = formatTime(timeMs);
      if (formattedTime) {
        const timeSpan = document.createElement('span');
        timeSpan.textContent = formattedTime;
        meta.append(timeSpan);
      }
      if (isCurrent) {
        const curSpan = document.createElement('span');
        curSpan.className = 'active-tag';
        curSpan.textContent = '当前位置';
        meta.append(curSpan);
      }

      body.append(snippet);
      if (meta.childNodes.length) body.append(meta);
      jumpBtn.append(badge, body);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'del';
      delBtn.innerHTML = CLOSE_SVG;
      delBtn.title = '取消收藏';
      delBtn.setAttribute('aria-label', '取消收藏');
      delBtn.onclick = e => {
        e.stopPropagation();
        removeBookmark(cid, item.stepIndex);
      };

      li.append(jumpBtn, delBtn);
      list.append(li);
    }

    const footer = document.createElement('div');
    footer.className = 'footer';
    const hintLeft = document.createElement('span');
    hintLeft.textContent = '右键圆点快速收藏';
    const hintRight = document.createElement('span');
    hintRight.textContent = '⌥⇧↑ / ↓ 切换';
    footer.append(hintLeft, hintRight);

    popoverPanel.append(header, list, footer);
    positionPopover(triggerHost);
  }

  // ---- Mount Factories ----

  const TOOLBAR_BTN_CSS = `
    :host {
      display: inline-flex;
      align-items: center;
      vertical-align: middle;
      color: inherit;
    }
    button {
      border: 0;
      background: transparent;
      border-radius: 6px;
      padding: 6px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      color: inherit;
      opacity: 0.65;
      min-width: 28px;
      min-height: 28px;
      transition: opacity 120ms ease, background-color 120ms ease, color 120ms ease, transform 120ms ease;
    }
    button:hover {
      opacity: 1;
      background: color-mix(in srgb, currentColor 8%, transparent);
    }
    button[data-active="1"] {
      color: var(--ag-bm-gold-strong, #d97706);
      opacity: 1;
    }
    button[data-active="1"]:hover {
      background: var(--ag-bm-gold-soft, rgba(245, 158, 11, 0.14));
    }
    button:focus-visible {
      outline: 2px solid var(--ag-bm-gold, #f59e0b);
      outline-offset: 2px;
    }
    button:disabled {
      opacity: 0.3;
      cursor: default;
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
  `;

  function mountToolbarButton(toolbar, copyBtn) {
    const host = document.createElement('ag-bookmark-toolbar-btn');
    host.setAttribute('data-ag-bookmark-toolbar', '1');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = TOOLBAR_BTN_CSS;
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = BOOKMARK_OUTLINE_SVG;
    shadow.append(style, button);

    const mount = { host, button, toolbar };
    button.addEventListener('click', e => {
      if (!e.isTrusted || removed) return;
      e.stopPropagation();
      const info = resolveToolbarTurn(toolbar);
      if (!info.cid || !Number.isInteger(info.stepIndex)) {
        showNotice('无法定位这一轮对话，请稍后再试。');
        return;
      }
      toggleBookmark({
        cid: info.cid,
        stepIndex: info.stepIndex,
        label: info.label,
        timeMs: info.timeMs,
      });
    });

    copyBtn.parentElement.append(host);
    toolbarMounts.set(toolbar, mount);
    return mount;
  }

  const CARD_FOOTER_CSS = `
    :host {
      display: block;
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent);
      font: 11.5px/1.3 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      color: var(--muted-foreground, #6b7280);
    }
    .bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    button {
      border: 0;
      background: transparent;
      color: var(--foreground, #1f2328);
      font: inherit;
      font-weight: 500;
      padding: 4px 7px;
      margin-left: -4px;
      border-radius: 6px;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
      transition: background-color 120ms ease, color 120ms ease;
    }
    button:hover {
      background: color-mix(in srgb, currentColor 7%, transparent);
    }
    button[data-active="1"] {
      color: var(--ag-bm-gold-strong, #d97706);
      background: var(--ag-bm-gold-soft, rgba(245, 158, 11, 0.14));
    }
    button[data-active="1"]:hover {
      background: var(--ag-bm-gold-soft-hover, rgba(245, 158, 11, 0.22));
    }
    svg {
      width: 13px;
      height: 13px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .hint {
      font-size: 10.5px;
      opacity: 0.72;
      white-space: nowrap;
      user-select: none;
    }
  `;

  function extractCardSnippet(card) {
    if (!card) return '';
    const titleEl = card.querySelector('.font-medium');
    if (titleEl) {
      const text = sanitizeLabel(titleEl.textContent || '');
      if (text && text !== 'No message text' && text !== "Couldn't load message" && text !== 'Loading…') {
        return text;
      }
    }
    return '';
  }

  function mountCardFooter(card) {
    const parent = card.parentElement;
    if (!parent) return null;
    const host = document.createElement('ag-bookmark-card-footer');
    host.setAttribute('data-ag-bookmark-card-footer', '1');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CARD_FOOTER_CSS;

    const bar = document.createElement('div');
    bar.className = 'bar';
    const button = document.createElement('button');
    button.type = 'button';
    const iconWrap = document.createElement('span');
    iconWrap.style.display = 'inline-flex';
    const labelSpan = document.createElement('span');
    button.append(iconWrap, labelSpan);
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = '右键圆点可快切';
    bar.append(button, hint);
    shadow.append(style, bar);

    const mount = { host, button, iconWrap, labelSpan, hint, card };
    const stop = e => { e.stopPropagation(); };
    host.addEventListener('pointerdown', stop);
    host.addEventListener('mousedown', stop);
    button.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.isTrusted || removed) return;
      const arg = readTurnArgFromFiber(card);
      if (!arg || !arg.cid || !Number.isInteger(arg.stepIndex)) return;
      const snippet = extractCardSnippet(card);
      toggleBookmark({
        cid: arg.cid,
        stepIndex: arg.stepIndex,
        label: snippet,
        timeMs: arg.timeMs,
      });
    });

    parent.append(host);
    cardMounts.set(card, mount);
    return mount;
  }

  const ROW_BTN_CSS = `
    :host {
      display: inline-flex;
      align-items: center;
      flex: 0 0 auto;
      opacity: 0.25;
      transition: opacity 120ms ease;
    }
    :host([data-active="1"]) {
      opacity: 1 !important;
    }
    button {
      border: 0;
      background: transparent;
      color: var(--muted-foreground, #6b7280);
      width: 22px;
      height: 22px;
      border-radius: 5px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
    }
    button:hover {
      background: color-mix(in srgb, currentColor 10%, transparent);
      color: var(--foreground, #1f2328);
    }
    button[data-active="1"] {
      color: var(--ag-bm-gold-strong, #d97706);
    }
    svg {
      width: 13px;
      height: 13px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `;

  function mountGroupRowButton(li, rowBtn) {
    const host = document.createElement('ag-bookmark-row-btn');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = ROW_BTN_CSS;
    const button = document.createElement('button');
    button.type = 'button';
    shadow.append(style, button);

    const mount = { host, button, li, rowBtn };
    button.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.isTrusted || removed) return;
      const arg = readTurnArgFromFiber(rowBtn);
      if (!arg || !arg.cid || !Number.isInteger(arg.stepIndex)) return;
      const textSpan = rowBtn.querySelector('.truncate');
      const snippet = sanitizeLabel(textSpan?.textContent || '');
      toggleBookmark({
        cid: arg.cid,
        stepIndex: arg.stepIndex,
        label: /^Turn \d+$/.test(snippet) ? '' : snippet,
        timeMs: arg.timeMs,
      });
    });

    li.setAttribute('data-ag-bm-group-row', '1');
    li.append(host);
    rowMounts.set(li, mount);
    return mount;
  }

  const RAIL_TRIGGER_CSS = `
    :host {
      order: -1;
      pointer-events: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 8px;
      width: 28px;
    }
    :host([hidden]) {
      display: none !important;
    }
    button {
      border: 1px solid var(--ag-bm-gold-ring, rgba(245, 158, 11, 0.34));
      background: var(--ag-bm-gold-soft, rgba(245, 158, 11, 0.14));
      color: var(--ag-bm-gold-strong, #d97706);
      width: 22px;
      min-height: 28px;
      padding: 4px 0 3px;
      border-radius: 999px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 1px;
      cursor: pointer;
      transition: background-color 140ms ease, transform 140ms ease, box-shadow 140ms ease;
      font: 600 9.5px/1 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      font-variant-numeric: tabular-nums;
    }
    button:hover {
      background: var(--ag-bm-gold-soft-hover, rgba(245, 158, 11, 0.22));
      transform: scale(1.06);
    }
    button[aria-expanded="true"] {
      background: var(--ag-bm-gold, #f59e0b);
      border-color: var(--ag-bm-gold, #f59e0b);
      color: #ffffff;
    }
    button:focus-visible {
      outline: 2px solid var(--ag-bm-gold, #f59e0b);
      outline-offset: 2px;
    }
    svg {
      width: 10px;
      height: 10px;
      fill: currentColor;
      stroke: currentColor;
      stroke-width: 1.4;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `;

  function mountRailTrigger(nav) {
    const host = document.createElement('ag-bookmark-rail-trigger');
    host.setAttribute('data-ag-bookmark-rail', '1');
    host.hidden = true;
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = RAIL_TRIGGER_CSS;
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-haspopup', 'dialog');
    const icon = document.createElement('span');
    icon.style.display = 'inline-flex';
    icon.innerHTML = BOOKMARK_FILLED_SVG;
    const badge = document.createElement('span');
    badge.textContent = '0';
    button.append(icon, badge);
    shadow.append(style, button);

    const mount = { host, button, badge, nav };
    button.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (!e.isTrusted || removed) return;
      if (activePopover && activePopover.nav === nav) {
        closePopover();
        return;
      }
      const ctx = readProviderContext(nav);
      const cid = ctx.cid || activeUrlCid();
      if (!cid || !listBookmarks(cid).length) return;
      activePopover = { nav, cid, triggerHost: host };
      for (const m of railMounts.values()) {
        m.button.setAttribute('aria-expanded', m.nav === nav ? 'true' : 'false');
      }
      renderPopover();
    });

    nav.append(host);
    railMounts.set(nav, mount);
    return mount;
  }

  // ---- Main DOM Scan & State Sync ----

  function scan() {
    if (removed) return;
    ensureGlobalStyle();

    // Prune disconnected mounts.
    for (const [el, m] of toolbarMounts) {
      if (!el.isConnected || !m.host.isConnected) { m.host.remove(); toolbarMounts.delete(el); }
    }
    for (const [el, m] of cardMounts) {
      if (!el.isConnected || !m.host.isConnected) { m.host.remove(); cardMounts.delete(el); }
    }
    for (const [el, m] of rowMounts) {
      if (!el.isConnected || !m.host.isConnected) { m.host.remove(); rowMounts.delete(el); }
    }
    for (const [el, m] of railMounts) {
      if (!el.isConnected || !m.host.isConnected) { m.host.remove(); railMounts.delete(el); }
    }

    const navList = [...document.querySelectorAll('nav[data-testid="conversation-navigator"]')];
    const singlePaneCid = navList.length <= 1 ? activeUrlCid() : '';
    const highlightedBubbles = new Set();

    // 1. Update each conversation navigator rail (dots, chapter bars, and ★ N trigger).
    for (const nav of navList) {
      const ctx = readProviderContext(nav);
      const cid = ctx.cid || singlePaneCid;
      if (cid) requestSyncIfUnknown(cid);
      const bmMap = getBookmarkMap(cid);
      const count = bmMap ? bmMap.size : 0;

      if (count > 0) nav.setAttribute('data-ag-has-bookmarks', '1');
      else nav.removeAttribute('data-ag-has-bookmarks');

      let railMount = railMounts.get(nav);
      if (!railMount) railMount = mountRailTrigger(nav);
      railMount.host.hidden = count === 0;
      railMount.badge.textContent = String(count);
      railMount.button.title = `本会话已收藏 ${count} 轮（点击查看清单 · ⌥⇧↑/↓ 切换）`;
      railMount.button.setAttribute('aria-label', `查看本会话 ${count} 条收藏`);

      // Mark individual turn dots.
      const turns = Array.isArray(ctx.turns) ? ctx.turns : [];
      for (const dotBtn of nav.querySelectorAll('button[data-testid="conversation-navigator-turn"]')) {
        const turnIdx = Number(dotBtn.getAttribute('data-turn-index'));
        const stepIndex = Number.isInteger(turnIdx) ? turns[turnIdx]?.startStepIndex : undefined;
        const active = Number.isInteger(stepIndex) && Boolean(bmMap?.has(stepIndex));
        if (active) {
          dotBtn.setAttribute('data-ag-bookmarked', '1');
          const secEl = findSectionElementForStep(ctx.sections, stepIndex);
          if (secEl) {
            const bubble = secEl.querySelector?.('.agy-user-bubble-frame');
            if (bubble) highlightedBubbles.add(bubble);
            const liveLabel = extractUserStepText(secEl);
            if (liveLabel) enrichIfMissing(cid, stepIndex, liveLabel, turns[turnIdx]?.startTimeMs);
          }
        } else {
          dotBtn.removeAttribute('data-ag-bookmarked');
        }
      }

      // Mark collapsed chapter bars if any turn inside is bookmarked.
      for (const groupBtn of nav.querySelectorAll('button[data-testid="conversation-navigator-group"]')) {
        let groupCount = 0;
        if (count > 0 && turns.length) {
          const chapter = readChapterFromFiber(groupBtn);
          if (chapter) {
            for (let idx = chapter.startIndex; idx < chapter.endIndexExclusive && idx < turns.length; idx++) {
              const s = turns[idx]?.startStepIndex;
              if (Number.isInteger(s) && bmMap.has(s)) groupCount += 1;
            }
          }
        }
        if (groupCount > 0) {
          groupBtn.setAttribute('data-ag-bm-group', '1');
          groupBtn.setAttribute('data-ag-bm-count', String(groupCount));
        } else {
          groupBtn.removeAttribute('data-ag-bm-group');
          groupBtn.removeAttribute('data-ag-bm-count');
        }
      }
    }

    // 2. Mount & sync reply toolbars.
    for (const toolbar of document.querySelectorAll('[data-testid="cascade-system-message-toolbar"]')) {
      const copy = toolbar.querySelector('button[aria-label="Copy"],button[aria-label="Copied"]');
      if (!copy?.parentElement) continue;
      let mount = toolbarMounts.get(toolbar);
      if (!mount) mount = mountToolbarButton(toolbar, copy);

      const info = resolveToolbarTurn(toolbar);
      if (info.cid) requestSyncIfUnknown(info.cid);
      const valid = Boolean(info.cid && Number.isInteger(info.stepIndex));
      const active = valid && isBookmarked(info.cid, info.stepIndex);
      mount.button.disabled = !valid || !state.supported;
      mount.button.setAttribute('data-active', active ? '1' : '0');
      mount.button.setAttribute('aria-pressed', active ? 'true' : 'false');
      mount.button.innerHTML = active ? BOOKMARK_FILLED_SVG : BOOKMARK_OUTLINE_SVG;
      mount.button.title = active ? '已收藏此轮（点击取消）' : '收藏此轮对话（在左侧导航高亮）';
      mount.button.setAttribute('aria-label', active ? '取消收藏此轮' : '收藏此轮对话');

      if (active && info.sectionEl) {
        const bubble = info.sectionEl.querySelector?.('.agy-user-bubble-frame');
        if (bubble) highlightedBubbles.add(bubble);
        if (info.label) enrichIfMissing(info.cid, info.stepIndex, info.label, info.timeMs);
      }
    }

    // Apply subtle amber highlight on bookmarked user bubbles & clean up stale ones.
    for (const el of document.querySelectorAll('[data-ag-turn-bookmarked="1"]')) {
      if (!highlightedBubbles.has(el)) el.removeAttribute('data-ag-turn-bookmarked');
    }
    for (const bubble of highlightedBubbles) {
      bubble.setAttribute('data-ag-turn-bookmarked', '1');
    }

    // 3. Mount & sync single-turn hover preview card footer.
    for (const card of document.querySelectorAll('[data-testid="conversation-navigator-card"]')) {
      const arg = readTurnArgFromFiber(card);
      if (!arg || !arg.cid || !Number.isInteger(arg.stepIndex)) continue;
      requestSyncIfUnknown(arg.cid);
      let mount = cardMounts.get(card);
      if (!mount) mount = mountCardFooter(card);
      if (!mount) continue;
      const active = isBookmarked(arg.cid, arg.stepIndex);
      mount.button.setAttribute('data-active', active ? '1' : '0');
      mount.button.setAttribute('aria-pressed', active ? 'true' : 'false');
      mount.iconWrap.innerHTML = active ? BOOKMARK_FILLED_SVG : BOOKMARK_OUTLINE_SVG;
      mount.labelSpan.textContent = active ? '已收藏' : '收藏这一轮';
      mount.button.title = active ? '点击取消收藏' : '点击收藏并在左侧高亮显示';
      mount.hint.textContent = active ? '点击取消' : '右键圆点可快切';

      if (active) {
        const snippet = extractCardSnippet(card);
        if (snippet) enrichIfMissing(arg.cid, arg.stepIndex, snippet, arg.timeMs);
      }
    }

    // 4. Mount & sync chapter preview card rows.
    for (const groupCard of document.querySelectorAll('[data-testid="conversation-navigator-group-card"]')) {
      for (const li of groupCard.querySelectorAll('ul > li')) {
        const rowBtn = li.querySelector(':scope > button');
        if (!rowBtn) continue;
        const arg = readTurnArgFromFiber(rowBtn);
        if (!arg || !arg.cid || !Number.isInteger(arg.stepIndex)) continue;
        requestSyncIfUnknown(arg.cid);
        let mount = rowMounts.get(li);
        if (!mount) mount = mountGroupRowButton(li, rowBtn);
        const active = isBookmarked(arg.cid, arg.stepIndex);
        if (active) li.setAttribute('data-ag-bookmarked', '1');
        else li.removeAttribute('data-ag-bookmarked');
        mount.host.setAttribute('data-active', active ? '1' : '0');
        mount.button.setAttribute('data-active', active ? '1' : '0');
        mount.button.setAttribute('aria-pressed', active ? 'true' : 'false');
        mount.button.innerHTML = active ? BOOKMARK_FILLED_SVG : BOOKMARK_OUTLINE_SVG;
        mount.button.title = active ? '取消收藏' : '收藏这一轮';
        mount.button.setAttribute('aria-label', active ? '取消收藏' : '收藏这一轮');
      }
    }

    if (activePopover) renderPopover();
  }

  // ---- Event Handlers ----

  function handleDotToggle(dotBtn) {
    const nav = dotBtn.closest('nav[data-testid="conversation-navigator"]');
    if (!nav) return false;
    const ctx = readProviderContext(nav);
    const cid = ctx.cid || (document.querySelectorAll('nav[data-testid="conversation-navigator"]').length <= 1 ? activeUrlCid() : '');
    const turnIndex = Number(dotBtn.getAttribute('data-turn-index'));
    const turn = Number.isInteger(turnIndex) ? ctx.turns?.[turnIndex] : null;
    if (!cid || !Number.isInteger(turn?.startStepIndex)) return false;

    const sectionEl = findSectionElementForStep(ctx.sections, turn.startStepIndex);
    let label = extractUserStepText(sectionEl);
    if (!label) {
      for (const card of document.querySelectorAll('[data-testid="conversation-navigator-card"]')) {
        const arg = readTurnArgFromFiber(card);
        if (arg?.cid === cid && arg.stepIndex === turn.startStepIndex) {
          label = extractCardSnippet(card);
          break;
        }
      }
    }

    toggleBookmark({
      cid,
      stepIndex: turn.startStepIndex,
      label,
      timeMs: turn.startTimeMs,
      navCtx: ctx.navCtx,
      turnIndex,
      dotEl: dotBtn,
    });
    return true;
  }

  function onContextMenu(event) {
    if (removed) return;
    const target = event.target instanceof Element ? event.target : null;
    const dotBtn = target?.closest?.('button[data-testid="conversation-navigator-turn"]');
    if (!dotBtn) return;
    event.preventDefault();
    event.stopPropagation();
    handleDotToggle(dotBtn);
  }

  function onClickCapture(event) {
    if (removed) return;
    const target = event.target instanceof Element ? event.target : null;
    if (event.altKey) {
      const dotBtn = target?.closest?.('button[data-testid="conversation-navigator-turn"]');
      if (dotBtn) {
        event.preventDefault();
        event.stopPropagation();
        handleDotToggle(dotBtn);
        return;
      }
    }
    if (activePopover && target) {
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (!path.includes(popoverHost) && !path.includes(activePopover.triggerHost)) {
        closePopover();
      }
    }
  }

  function isEditableTarget(el) {
    if (!(el instanceof Element)) return false;
    if (el.closest('input, textarea, select, [contenteditable="true"]')) return true;
    return false;
  }

  function findActiveNavigator() {
    const navs = [...document.querySelectorAll('nav[data-testid="conversation-navigator"]')].filter(n => n.getAttribute('aria-hidden') !== 'true');
    if (!navs.length) return null;
    if (navs.length === 1) return navs[0];
    const urlCid = activeUrlCid();
    if (urlCid) {
      const match = navs.find(n => readProviderContext(n).cid === urlCid);
      if (match) return match;
    }
    return navs[0];
  }

  function onKeyDown(event) {
    if (removed) return;
    if (event.key === 'Escape' && activePopover) {
      event.preventDefault();
      closePopover();
      return;
    }
    if (
      event.altKey
      && event.shiftKey
      && !event.metaKey
      && !event.ctrlKey
      && (event.key === 'ArrowUp' || event.key === 'ArrowDown')
    ) {
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      if (document.querySelector('[role="dialog"]:not([data-ag-bookmark-popover]), [role="alertdialog"], [role="menu"]')) return;
      const nav = findActiveNavigator();
      if (!nav) return;
      if (jumpRelativeBookmark(nav, event.key === 'ArrowUp' ? -1 : 1)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
  }

  function onResizeOrScroll() {
    if (activePopover) positionPopover(activePopover.triggerHost);
  }

  function collectVisibleCids() {
    const ids = new Set();
    const urlCid = activeUrlCid();
    if (urlCid) ids.add(urlCid);
    for (const nav of document.querySelectorAll('nav[data-testid="conversation-navigator"]')) {
      const cid = readProviderContext(nav).cid;
      if (cid) ids.add(cid);
    }
    for (const toolbar of toolbarMounts.keys()) {
      const cid = readProviderContext(toolbar).cid;
      if (cid) ids.add(cid);
    }
    return [...ids];
  }

  function schedule() {
    if (!scheduled && !removed) {
      scheduled = setTimeout(() => { scheduled = 0; scan(); }, 90);
    }
  }

  const observer = new MutationObserver(records => {
    if (records.some(r => r.type === 'attributes' || (r.type === 'childList' && (r.addedNodes.length || r.removedNodes.length)))) {
      schedule();
    }
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-active', 'data-turn-index', 'aria-busy'],
  });
  const timer = setInterval(scan, 1500);

  window.addEventListener('contextmenu', onContextMenu, true);
  window.addEventListener('click', onClickCapture, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('resize', onResizeOrScroll);

  window[KEY] = {
    version: VERSION,
    inspect() {
      scan();
      let resolvedNavs = 0;
      for (const nav of railMounts.keys()) {
        const ctx = readProviderContext(nav);
        if ((ctx.cid || activeUrlCid()) && Array.isArray(ctx.turns) && ctx.turns.length) resolvedNavs += 1;
      }
      let resolvedToolbars = 0;
      for (const mount of toolbarMounts.values()) {
        if (!mount.button.disabled) resolvedToolbars += 1;
      }
      return {
        version: VERSION,
        activeId: activeUrlCid(),
        ids: collectVisibleCids(),
        navigators: railMounts.size,
        resolvedNavs,
        toolbars: toolbarMounts.size,
        resolvedToolbars,
        cards: cardMounts.size,
        popoverOpen: Boolean(activePopover),
      };
    },
    takeRequest(id) {
      const r = requests.get(id);
      if (!r || r.sent) return null;
      r.sent = true;
      return {
        requestId: r.requestId,
        action: r.action,
        cid: r.cid,
        stepIndex: r.stepIndex,
        label: r.label,
        timeMs: r.timeMs,
      };
    },
    update(next) {
      if (!next || typeof next !== 'object') return;
      state = {
        supported: Boolean(next.supported),
        message: typeof next.message === 'string' ? next.message : '',
        revision: Number.isInteger(next.revision) ? next.revision : state.revision,
        bookmarks: next.bookmarks && typeof next.bookmarks === 'object' ? next.bookmarks : {},
      };
      for (const [cid, items] of Object.entries(state.bookmarks)) {
        setLocalList(cid, items);
      }
      scan();
    },
    complete(id, result) {
      const req = requests.get(id);
      if (!req) return;
      requests.delete(id);
      if (result?.error) {
        showNotice(result.error);
        if (req.cid) {
          knownCids.delete(req.cid);
          requestSyncIfUnknown(req.cid);
        }
        return;
      }
      if (result?.cid && Array.isArray(result.items)) {
        setLocalList(result.cid, result.items);
        scan();
      }
    },
    remove() {
      removed = true;
      closePopover();
      observer.disconnect();
      clearInterval(timer);
      clearTimeout(scheduled);
      clearTimeout(noticeTimer);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResizeOrScroll);

      for (const m of toolbarMounts.values()) m.host.remove();
      toolbarMounts.clear();
      for (const m of cardMounts.values()) m.host.remove();
      cardMounts.clear();
      for (const [li, m] of rowMounts) {
        m.host.remove();
        li.removeAttribute('data-ag-bm-group-row');
        li.removeAttribute('data-ag-bookmarked');
      }
      rowMounts.clear();
      for (const [nav, m] of railMounts) {
        m.host.remove();
        nav.removeAttribute('data-ag-has-bookmarks');
      }
      railMounts.clear();

      for (const el of document.querySelectorAll('[data-ag-bookmarked],[data-ag-bm-pulse],[data-ag-bm-group],[data-ag-bm-count],[data-ag-turn-bookmarked]')) {
        el.removeAttribute('data-ag-bookmarked');
        el.removeAttribute('data-ag-bm-pulse');
        el.removeAttribute('data-ag-bm-group');
        el.removeAttribute('data-ag-bm-count');
        el.removeAttribute('data-ag-turn-bookmarked');
      }
      globalStyle.remove();
      popoverHost.remove();
      noticeHost.remove();
      delete window[KEY];
    },
  };

  ensureGlobalStyle();
  scan();
})();
