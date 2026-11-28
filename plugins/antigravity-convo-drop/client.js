(() => {
  const KEY = '__antigravityConvoDropV1';
  const VERSION = '1.0.0';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.remove();

  const STYLE_ID = 'ag-convo-drop-global-style-v1';
  const HOVER_ATTR = 'data-ag-convo-drop-hover';
  const MIME_CIDER = 'application/context-scope-item-cider';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const DRAG_THRESHOLD_PX = 5;

  let state = { supported: true, message: '' };
  let removed = false;
  let pending = null;
  let hoveredCard = null;
  let suppressClickRow = null;
  let suppressClickUntil = 0;
  let totalInserted = 0;

  const chatIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/></svg>';

  const globalStyle = document.createElement('style');
  globalStyle.id = STYLE_ID;
  globalStyle.textContent = `
    html[${HOVER_ATTR}="1"] body > div.fixed.pointer-events-none.bg-primary[class*="z-[5000]"] {
      opacity: 0 !important;
      visibility: hidden !important;
      transition: none !important;
    }
  `;

  function ensureGlobalStyle() {
    if (!globalStyle.isConnected && document.head) document.head.append(globalStyle);
  }

  // Highlight overlay attached directly to the hovered .surface-composer-card.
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
    .action {
      flex: 0 0 auto;
      opacity: 0.78;
      font-weight: 500;
    }
    .title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    @keyframes ag-convo-drop-in {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    @media (prefers-reduced-motion: reduce) {
      :host { animation: none; }
    }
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

  // Toast notice for rare failure cases.
  const noticeHost = document.createElement('ag-convo-drop-notice');
  noticeHost.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(400px,calc(100vw - 40px));display:none';
  const noticeShadow = noticeHost.attachShadow({ mode: 'open' });
  const noticeStyle = document.createElement('style');
  noticeStyle.textContent = ':host{font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:var(--foreground,#222)}.box{background:var(--background,#fff);border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:12px;box-shadow:0 7px 28px #0002;padding:10px 14px;display:flex;gap:12px;align-items:flex-start}p{margin:0;white-space:pre-line;overflow-wrap:anywhere}button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;opacity:.6;font-size:17px;padding:0;line-height:1}button:hover{opacity:1}';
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

  function showNotice(message) {
    if (removed || !message) return;
    if (!noticeHost.isConnected && document.body) document.body.append(noticeHost);
    noticeText.textContent = message;
    noticeHost.style.display = 'block';
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { noticeHost.style.display = 'none'; }, 4000);
  }

  function isValidUuid(value) {
    return typeof value === 'string' && UUID_RE.test(value.trim());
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

  function findStore(element) {
    let fiber = currentFiber(element);
    for (let i = 0; fiber && i < 600; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      const candidate = p.store?.getState ? p.store : p.value?.store?.getState ? p.value.store : null;
      if (candidate) return candidate;
    }
    return null;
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

  function extractRowFallbackTitle(rowEl) {
    if (!rowEl) return '';
    const link = rowEl.querySelector('a[href]');
    const titleSpan = link?.querySelector('.truncate, [data-testid*="title"], span') || link || rowEl;
    const raw = (titleSpan?.textContent || '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    return raw.length > 60 ? `${raw.slice(0, 60)}\u2026` : raw;
  }

  function resolveConversationMeta(cascadeId, rowEl) {
    let summary = null;
    try {
      const store = findStore(rowEl || document.body);
      const traj = store?.getState?.()?.trajectorySummaries;
      summary = traj?.summaries?.[cascadeId] || traj?.externalSummaries?.[cascadeId] || null;
    } catch {}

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
    const source = summary?.source === 2 ? 'cli' : '';
    return { cascadeId, title, lastModifiedTime, source };
  }

  function findSidebarRow(target) {
    if (!(target instanceof Element)) return null;
    // Do not intercept interactive buttons inside the sidebar row (pin, archive, kebab menu, etc.).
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

  function findComposerCardAt(x, y) {
    const candidates = [];
    for (const card of document.querySelectorAll('.surface-composer-card')) {
      if (card.closest('[aria-hidden="true"]')) continue;
      const editable = card.querySelector('[contenteditable="true"]');
      if (!editable) continue;
      const rect = card.getBoundingClientRect();
      if (!isPointInsideRect(x, y, rect)) continue;
      if (isCoveredByModal(x, y, card)) continue;
      candidates.push({ card, area: rect.width * rect.height });
    }
    if (!candidates.length) return null;
    if (candidates.length === 1) return candidates[0].card;

    // Disambiguate overlapping cards by punching through pointer-drag-shield.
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

  function setHoveredCard(card, title) {
    if (card === hoveredCard) {
      if (card && overlayTitle.textContent !== `「${title}」`) {
        overlayTitle.textContent = `「${title}」`;
      }
      return;
    }
    hoveredCard = card;
    if (card) {
      ensureGlobalStyle();
      document.documentElement.setAttribute(HOVER_ATTR, '1');
      overlayTitle.textContent = `「${title}」`;
      if (overlayHost.parentElement !== card) card.append(overlayHost);
    } else {
      document.documentElement.removeAttribute(HOVER_ATTR);
      if (overlayHost.isConnected) overlayHost.remove();
    }
  }

  function resetDragState() {
    pending = null;
    setHoveredCard(null, '');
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

    // Fallback: if pointer-drag-shield is still mounted, send Escape to cancel UKc cleanly.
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
  }

  function buildPayloadJson(meta) {
    const conversation = {
      id: meta.cascadeId,
      title: meta.title || 'conversation',
    };
    if (meta.lastModifiedTime) conversation.lastModifiedTime = meta.lastModifiedTime;
    if (meta.source) conversation.source = meta.source;
    return JSON.stringify({ conversation });
  }

  function insertConversationMention(card, meta, clientX, clientY) {
    if (!card || !card.isConnected) return false;
    const payloadJson = buildPayloadJson(meta);
    let dropEvent;
    try {
      const dt = new DataTransfer();
      dt.setData(MIME_CIDER, payloadJson);
      dropEvent = new DragEvent('drop', {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX,
        clientY,
      });
    } catch {
      return false;
    }

    // Dispatch on the composer card itself (inside convoViewContainerRef, outside contenteditable)
    // so native vZb/l1c handles it via AO(editor, item) without triggering Lexical raw text drop.
    card.dispatchEvent(dropEvent);

    const editable = card.querySelector('[contenteditable="true"]');
    if (editable && document.activeElement !== editable) {
      try { editable.focus({ preventScroll: true }); } catch {}
    }

    if (dropEvent.defaultPrevented) {
      totalInserted += 1;
      return true;
    }
    return false;
  }

  function onPointerDown(event) {
    if (removed || !state.supported) return;
    if (event.button !== 0) return;
    if (document.querySelector('[role="menu"]')) return;

    const hit = findSidebarRow(event.target);
    if (!hit) {
      resetDragState();
      return;
    }

    const meta = resolveConversationMeta(hit.cascadeId, hit.rowEl);
    pending = {
      ...meta,
      rowEl: hit.rowEl,
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      active: false,
    };
  }

  function onPointerMove(event) {
    if (removed || !pending) return;
    if (event.buttons === 0) {
      resetDragState();
      return;
    }
    if (!pending.active) {
      const dist = Math.max(Math.abs(event.clientX - pending.startX), Math.abs(event.clientY - pending.startY));
      if (dist >= DRAG_THRESHOLD_PX && isNativeDragActive()) {
        pending.active = true;
      } else {
        return;
      }
    }

    const card = findComposerCardAt(event.clientX, event.clientY);
    setHoveredCard(card, pending.title);
  }

  function onPointerUp(event) {
    if (removed || !pending) return;
    const current = pending;
    const wasActive = current.active || (
      Math.max(Math.abs(event.clientX - current.startX), Math.abs(event.clientY - current.startY)) >= DRAG_THRESHOLD_PX
      && isNativeDragActive()
    );
    const targetCard = wasActive ? findComposerCardAt(event.clientX, event.clientY) : null;

    resetDragState();
    if (!targetCard) return;

    // Intercept release on the composer card so native split-drop / sidebar reorder never fires.
    event.preventDefault();
    event.stopImmediatePropagation();
    suppressClickRow = current.rowEl;
    suppressClickUntil = Date.now() + 300;

    cancelNativeDrag(current.pointerId);

    const ok = insertConversationMention(targetCard, current, event.clientX, event.clientY);
    if (!ok) {
      showNotice('未能将此会话插入输入框，请确认当前页面输入框可用。');
    }
  }

  function onPointerCancel() {
    if (!pending) return;
    resetDragState();
  }

  function onClickCapture(event) {
    if (!suppressClickRow || Date.now() > suppressClickUntil) {
      suppressClickRow = null;
      return;
    }
    const target = event.target instanceof Node ? event.target : null;
    if (target && suppressClickRow.contains(target)) {
      event.preventDefault();
      event.stopPropagation();
      suppressClickRow = null;
    }
  }

  function onKeyDown(event) {
    if (event.key === 'Escape' && pending) resetDragState();
  }

  function onBlur() {
    if (pending) resetDragState();
  }

  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerCancel, true);
  window.addEventListener('click', onClickCapture, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', onBlur);

  ensureGlobalStyle();

  window[KEY] = {
    version: VERSION,
    inspect() {
      ensureGlobalStyle();
      return {
        version: VERSION,
        supported: Boolean(state.supported),
        activeDrag: Boolean(pending?.active),
        hoveredComposer: Boolean(hoveredCard?.isConnected),
        composerCards: document.querySelectorAll('.surface-composer-card').length,
        sidebarRows: document.querySelectorAll('[data-sidebar-row-id]').length,
        totalInserted,
      };
    },
    update(next) {
      if (next && typeof next === 'object') state = next;
      ensureGlobalStyle();
    },
    remove() {
      removed = true;
      resetDragState();
      clearTimeout(noticeTimer);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      globalStyle.remove();
      overlayHost.remove();
      noticeHost.remove();
      delete window[KEY];
    },
  };
})();
