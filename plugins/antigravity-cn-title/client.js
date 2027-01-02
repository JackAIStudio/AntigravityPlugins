(() => {
  const KEY = '__antigravityCnTitleV1';
  const VERSION = '1.0.1';
  const BUILD = '1.0.0-2';
  const BINDING = '__antigravityCnTitleRequestV1';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.build === BUILD) return;
  window[KEY]?.remove();

  const STYLE_ID = 'ag-cn-title-global-style-v1';
  const MENU_ATTR = 'data-ag-cn-title-menu';
  const SETTINGS_ATTR = 'data-ag-cn-title-settings';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const CONTEXT_TTL_MS = 15000;

  const MODES = [
    { id: 'auto', short: '自动 + 随进度' },
    { id: 'first-only', short: '仅首轮中文化' },
    { id: 'manual', short: '仅手动' },
  ];

  const FOCUS_STRATEGIES = [
    { id: 'latest', short: '最新焦点', hint: '以最新一轮提问与回复为核心，前置历史仅作指代消歧' },
    { id: 'overall', short: '全篇主线', hint: '综合开篇目标到最新进度的全局概括' },
  ];

  const THINKING_LEVELS = [
    { id: 'low', short: 'Low', hint: '约 6 秒 · 推荐' },
    { id: 'medium', short: 'Medium', hint: '约 14 秒' },
    { id: 'high', short: 'High', hint: '约 22 秒' },
    { id: 'extra_high', short: 'Extra High', hint: '约 20 秒 · 极深思考' },
  ];

  const TURN_INTERVALS = [1, 2, 3, 5, 8];

  const DEFAULT_PRESETS = [
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    { id: 'gemini-pro-latest', label: 'Gemini Pro' },
    { id: 'gemini-3.8-flash', label: '3.8 Flash' },
    { id: 'gemini-3.5-flash-lite', label: '3.5 Flash-Lite' },
  ];

  let state = {
    supported: true,
    message: '',
    config: {
      mode: 'auto',
      focusStrategy: 'latest',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'low',
      updateEveryTurns: 3,
      keychainService: 'antigravity-gemini-api',
      keychainAccount: 'jkgiftkey',
    },
    presets: DEFAULT_PRESETS,
    keyStatus: { configured: false, source: 'none', account: 'jkgiftkey', masked: '' },
    busy: [],
    locked: {},
    stats: { tracked: 0, locked: 0, summarized: 0 },
  };

  let removed = false;
  let scheduled = 0;
  let lastConversationContext = null;
  let lastTestMessage = '';
  let lastTestIsError = false;
  let testingConnection = false;
  let savingKey = false;

  const headerMounts = new Map();
  const requests = new Map();
  const localBusy = new Set();

  const isValidUuid = value => typeof value === 'string' && UUID_RE.test(value.trim());
  const activeUrlCid = () => location.pathname.match(/^\/c\/([0-9a-f-]{36})(?:\/|$)/i)?.[1] || '';

  const sparkleIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z"/><path d="M5 16l.6 1.6L7.2 18.2l-1.6.6L5 20.4l-.6-1.6-1.6-.6 1.6-.6L5 16z"/></svg>';
  const lockIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const unlockIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.6"/></svg>';

  const headerCss = `
    :host {
      display: inline-flex;
      align-items: center;
      vertical-align: middle;
      color: inherit;
      font: 12px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
    }
    * { box-sizing: border-box; }
    button {
      font: inherit;
      color: inherit;
      border: 0;
      background: transparent;
      border-radius: 6px;
      padding: 5px 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      cursor: pointer;
      white-space: nowrap;
      opacity: 0.7;
      min-height: 28px;
      position: relative;
      transition: opacity 120ms ease, background-color 120ms ease;
    }
    button:hover {
      opacity: 1;
      background: color-mix(in srgb, currentColor 8%, transparent);
    }
    button:disabled {
      cursor: default;
      opacity: 0.45;
    }
    button:focus-visible {
      outline: 2px solid #729cff;
      outline-offset: 2px;
    }
    svg {
      width: 15px;
      height: 15px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.75;
      stroke-linecap: round;
      stroke-linejoin: round;
      flex: 0 0 auto;
    }
    .label {
      font-size: 11.5px;
    }
    .lock-dot {
      width: 5px;
      height: 5px;
      border-radius: 999px;
      background: #f59e0b;
      display: none;
      margin-left: 1px;
    }
    button.locked .lock-dot {
      display: inline-block;
    }
    button.loading svg {
      animation: ag-cn-title-pulse 1.1s ease-in-out infinite;
    }
    @keyframes ag-cn-title-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.35; transform: scale(0.92); }
    }
    @media (prefers-reduced-motion: reduce) {
      button.loading svg { animation: none; }
    }
  `;

  const globalStyle = document.createElement('style');
  globalStyle.id = STYLE_ID;
  globalStyle.textContent = `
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
    [${SETTINGS_ATTR}] .ag-cnt-badge {
      display: inline-flex;
      align-items: center;
      font-size: 11px;
      line-height: 1.2;
      padding: 2px 7px;
      border-radius: 999px;
      border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
      opacity: 0.72;
      font-weight: 500;
    }
    [${SETTINGS_ATTR}] .ag-cnt-seg {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border-radius: 8px;
      background: color-mix(in srgb, currentColor 6%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
      flex-wrap: wrap;
    }
    [${SETTINGS_ATTR}] .ag-cnt-seg-btn {
      font: inherit;
      font-size: 12px;
      line-height: 1.3;
      padding: 5px 9px;
      border-radius: 6px;
      border: 0;
      background: transparent;
      color: inherit;
      opacity: 0.75;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 120ms ease, opacity 120ms ease;
    }
    [${SETTINGS_ATTR}] .ag-cnt-seg-btn:hover {
      opacity: 1;
      background: color-mix(in srgb, currentColor 7%, transparent);
    }
    [${SETTINGS_ATTR}] .ag-cnt-seg-btn[aria-pressed="true"] {
      opacity: 1;
      font-weight: 550;
      background: var(--background, rgba(255, 255, 255, 0.92));
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
    }
    [${SETTINGS_ATTR}] .ag-cnt-seg-btn:disabled {
      opacity: 0.35;
      cursor: default;
    }
    [${SETTINGS_ATTR}] .ag-cnt-input {
      font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: inherit;
      background: color-mix(in srgb, currentColor 5%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
      border-radius: 7px;
      padding: 5px 9px;
      min-width: 180px;
      outline: none;
    }
    [${SETTINGS_ATTR}] .ag-cnt-input:focus {
      border-color: #729cff;
    }
    [${SETTINGS_ATTR}] .ag-cnt-btn {
      font: inherit;
      font-size: 12px;
      line-height: 1.3;
      padding: 5px 10px;
      border-radius: 7px;
      border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
      background: color-mix(in srgb, currentColor 5%, transparent);
      color: inherit;
      cursor: pointer;
      white-space: nowrap;
    }
    [${SETTINGS_ATTR}] .ag-cnt-btn:hover:not(:disabled) {
      background: color-mix(in srgb, currentColor 11%, transparent);
    }
    [${SETTINGS_ATTR}] .ag-cnt-btn:disabled {
      opacity: 0.45;
      cursor: default;
    }
    [${SETTINGS_ATTR}] .ag-cnt-inline {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    [${SETTINGS_ATTR}] .ag-cnt-col-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 6px;
    }
    [${SETTINGS_ATTR}] .ag-cnt-status {
      font-size: 12px;
      line-height: 1.4;
      opacity: 0.82;
    }
    [${SETTINGS_ATTR}] .ag-cnt-status.ok {
      color: #16a34a;
      opacity: 1;
    }
    [${SETTINGS_ATTR}] .ag-cnt-status.err {
      color: #ef4444;
      opacity: 1;
    }
  `;

  function ensureGlobalStyle() {
    if (!globalStyle.isConnected && document.head) document.head.append(globalStyle);
  }

  // ---- Bottom-right Toast Notice ----
  const noticeHost = document.createElement('ag-cn-title-notice');
  noticeHost.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(460px,calc(100vw - 40px));display:none';
  const noticeShadow = noticeHost.attachShadow({ mode: 'open' });
  const noticeStyle = document.createElement('style');
  noticeStyle.textContent = `
    :host {
      font: 13px/1.45 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      color: var(--foreground, #222);
    }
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
    .title { margin: 0 0 2px; font-weight: 560; font-size: 12.5px; }
    .detail { margin: 0; font-size: 12px; opacity: 0.78; white-space: pre-line; overflow-wrap: anywhere; }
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
  noticeBody.append(noticeTitle, noticeDetail);
  const noticeClose = document.createElement('button');
  noticeClose.type = 'button';
  noticeClose.textContent = '×';
  noticeClose.setAttribute('aria-label', '关闭中文标题提示');
  let noticeTimer = 0;
  noticeClose.onclick = () => {
    noticeHost.style.display = 'none';
    clearTimeout(noticeTimer);
  };
  noticeBox.append(noticeBody, noticeClose);
  noticeShadow.append(noticeBox);

  function showNotice(title, detail = '', duration = 3200) {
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

  // ---- CDP Binding Bridge ----
  function sendRequest(payload) {
    return new Promise((resolve, reject) => {
      if (removed) return reject(new Error('插件已停用'));
      if (typeof window[BINDING] !== 'function') {
        return reject(new Error('中文标题后台服务正在连接，请稍后再试。'));
      }
      const requestId = crypto.randomUUID();
      const timer = setTimeout(() => {
        requests.delete(requestId);
        reject(new Error('请求超时，请稍后再试。'));
      }, 65000);
      requests.set(requestId, {
        requestId,
        payload: { ...payload, requestId },
        sent: false,
        resolve,
        reject,
        timer,
      });
      window[BINDING](requestId);
    });
  }

  function isCidBusy(cid) {
    return Boolean(cid && (localBusy.has(cid) || (Array.isArray(state.busy) && state.busy.includes(cid))));
  }

  function isCidLocked(cid) {
    return Boolean(cid && state.locked && state.locked[cid]);
  }

  // ---- React Fiber / Conversation ID Resolution ----
  function currentFiber(element) {
    if (!element) return null;
    const key = Object.keys(element).find(k => k.startsWith('__reactFiber$'));
    let fiber = key && element[key];
    if (!fiber) return null;
    let root = fiber;
    for (let i = 0; root.return && i < 400; i++) root = root.return;
    if (root.stateNode?.current && root.stateNode.current !== root && fiber.alternate) fiber = fiber.alternate;
    return fiber;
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

  function isTriggerOpen(button) {
    return Boolean(
      button && (
        button.getAttribute('aria-expanded') === 'true'
        || button.getAttribute('data-state') === 'open'
        || button.hasAttribute('data-popup-open')
      ),
    );
  }

  function extractCascadeIdFromRow(row) {
    if (!row) return '';
    const cid = (row.getAttribute('data-sidebar-row-id') || row.getAttribute('data-cascade-id') || '').trim();
    return isValidUuid(cid) ? cid : '';
  }

  function resolveMenuCascadeId(anchor) {
    const direct = extractCidFromFiber(anchor);
    if (isValidUuid(direct)) return direct;

    for (const b of document.querySelectorAll('button[data-testid="conversation-kebab"]')) {
      if (isTriggerOpen(b)) {
        const row = b.closest('[data-sidebar-row-id], [data-cascade-id]');
        const cid = extractCascadeIdFromRow(row) || extractCidFromFiber(b);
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

  // ---- Actions ----
  async function handleSummarize(cid, anchor = null) {
    if (removed || !isValidUuid(cid)) {
      showNotice('无法定位当前会话', '请重新打开会话后再试。', 3200);
      return;
    }
    if (!state.supported) {
      showNotice('当前版本暂不支持中文标题插件', state.message || '', 3600);
      return;
    }
    if (isCidBusy(cid)) return;
    if (!state.keyStatus?.configured) {
      showNotice('尚未配置 Gemini API Key', '请打开 Settings -> General 中的「中文会话标题」卡片保存密钥。', 4500);
      return;
    }

    if (anchor) closeMenus(anchor);
    localBusy.add(cid);
    scan();
    showNotice('正在概括中文标题…', `模型：${state.config.model}（${state.config.thinkingLevel}）`, 0);

    try {
      const res = await sendRequest({ action: 'summarize', cascadeId: cid });
      if (res?.error) {
        showNotice('更新中文标题失败', res.error, 4800);
      } else {
        const sec = typeof res?.elapsedMs === 'number' ? `${(res.elapsedMs / 1000).toFixed(1)}s` : '';
        showNotice(`已更新中文标题${sec ? `（${sec}）` : ''}`, res?.title || '', 3800);
      }
    } catch (err) {
      showNotice('更新中文标题失败', err?.message || '请稍后再试', 4500);
    } finally {
      localBusy.delete(cid);
      scan();
    }
  }

  async function handleToggleLock(cid, anchor = null) {
    if (removed || !isValidUuid(cid)) return;
    if (anchor) closeMenus(anchor);
    const nextLocked = !isCidLocked(cid);
    try {
      const res = await sendRequest({ action: 'toggleLock', cascadeId: cid, locked: nextLocked });
      if (res?.error) {
        showNotice('切换锁定状态失败', res.error, 3600);
      } else {
        showNotice(
          res.locked ? '已锁定此会话自动命名' : '已解锁此会话自动命名',
          res.locked ? '后台将不再自动改写此会话标题（手动点击仍可刷新）。' : '会话推进后将按策略自动更新中文标题。',
          3200,
        );
      }
    } catch (err) {
      showNotice('切换锁定状态失败', err?.message || '', 3600);
    }
  }

  async function handleUpdateConfig(patch) {
    if (removed) return;
    try {
      const res = await sendRequest({ action: 'updateConfig', patch });
      if (res?.error) {
        showNotice('保存配置失败', res.error, 3800);
      }
    } catch (err) {
      showNotice('保存配置失败', err?.message || '', 3800);
    }
  }

  async function handleSaveApiKey(rawKey, inputEl) {
    if (removed || savingKey) return;
    const clean = (rawKey || '').trim();
    if (!clean) {
      lastTestMessage = '请输入有效的 Gemini API Key。';
      lastTestIsError = true;
      updateSettingsPanel();
      return;
    }
    savingKey = true;
    lastTestMessage = '正在写入 macOS 钥匙串…';
    lastTestIsError = false;
    updateSettingsPanel();
    try {
      const res = await sendRequest({ action: 'saveApiKey', apiKey: clean });
      if (res?.error) {
        lastTestMessage = res.error;
        lastTestIsError = true;
      } else {
        if (inputEl) inputEl.value = '';
        lastTestMessage = `已安全存入 macOS 钥匙串（${res.keyStatus?.masked || '已配置'}）`;
        lastTestIsError = false;
        showNotice('Gemini API Key 已存入 macOS 钥匙串', res.keyStatus?.masked || '', 3200);
      }
    } catch (err) {
      lastTestMessage = err?.message || '写入钥匙串失败';
      lastTestIsError = true;
    } finally {
      savingKey = false;
      updateSettingsPanel();
    }
  }

  async function handleTestConnection() {
    if (removed || testingConnection) return;
    testingConnection = true;
    lastTestMessage = `正在测试 ${state.config.model}（${state.config.thinkingLevel}）…`;
    lastTestIsError = false;
    updateSettingsPanel();
    try {
      const res = await sendRequest({ action: 'testConnection' });
      if (res?.error) {
        lastTestMessage = res.error;
        lastTestIsError = true;
      } else {
        const sec = typeof res.elapsedMs === 'number' ? `${(res.elapsedMs / 1000).toFixed(1)}s` : '';
        lastTestMessage = `连接成功 · ${res.model} (${res.thinkingLevel}) · ${sec} · 样例「${res.sampleTitle || 'OK'}」`;
        lastTestIsError = false;
      }
    } catch (err) {
      lastTestMessage = err?.message || '连接测试失败';
      lastTestIsError = true;
    } finally {
      testingConnection = false;
      updateSettingsPanel();
    }
  }

  // ---- Header Button Mounting ----
  function makeHeaderMount(anchor, parent, describe) {
    const host = document.createElement('ag-cn-title-action');
    host.setAttribute('data-ag-cn-title-header', 'true');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = headerCss;
    shadow.append(style);

    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = sparkleIcon;
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = '中文标题';
    const dot = document.createElement('span');
    dot.className = 'lock-dot';
    button.append(label, dot);
    shadow.append(button);

    const mount = { host, button, label, anchor, describe };
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const cid = describe();
      void handleSummarize(cid);
    });

    parent.insertBefore(host, anchor);
    headerMounts.set(anchor, mount);
    return mount;
  }

  function mountHeaderButtons() {
    for (const [anchor, mount] of headerMounts) {
      if (!anchor.isConnected || !mount.host.isConnected) {
        mount.host.remove();
        headerMounts.delete(anchor);
      }
    }

    if (!state.supported) {
      for (const mount of headerMounts.values()) mount.host.remove();
      headerMounts.clear();
      return;
    }

    const headers = [...document.querySelectorAll('button[aria-label="More actions"]')]
      .filter(b => !b.closest('[data-testid="agent-response"]'));

    for (const header of headers) {
      if (!header.parentElement || headerMounts.has(header)) continue;
      const describe = () => extractCidFromFiber(header) || (headers.length === 1 ? activeUrlCid() : '');
      if (isValidUuid(describe())) {
        makeHeaderMount(header, header.parentElement, describe);
      }
    }

    for (const mount of headerMounts.values()) {
      const cid = mount.describe();
      const busy = isCidBusy(cid);
      const locked = isCidLocked(cid);
      mount.button.disabled = busy || !isValidUuid(cid);
      mount.button.classList.toggle('loading', busy);
      mount.button.classList.toggle('locked', locked);
      mount.label.textContent = busy ? '概括中…' : '中文标题';
      const lockHint = locked ? '（已锁定自动命名）' : '';
      const keyHint = state.keyStatus?.configured ? '' : ' · 需先在 Settings -> General 配置 Gemini API Key';
      mount.button.setAttribute('aria-label', busy ? '正在生成中文标题' : '更新中文标题');
      mount.button.title = busy
        ? `正在调用 ${state.config.model} 概括最新进度…`
        : `点击按当前进度重新生成中文标题${lockHint}（${state.config.model} / ${state.config.thinkingLevel}）${keyHint}`;
    }
  }

  // ---- Sidebar Conversation Menu Injection ----
  function buildMenuItem({ templateItem, labelText, testId, kind, iconSvg, cid, disabled = false, onTrigger }) {
    const item = document.createElement('div');
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '-1');
    item.setAttribute('data-testid', testId);
    item.setAttribute(MENU_ATTR, kind);
    item.dataset.agCnTitleCid = cid;
    item.dataset.agCnTitleLabel = labelText;
    item.dataset.agCnTitleDisabled = disabled ? '1' : '0';
    item.className = templateItem.className;
    if (disabled) item.setAttribute('aria-disabled', 'true');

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
      if (disabled) return;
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

  function syncMenuItem({ parent, insertAfter, kind, cid, labelText, disabled, create }) {
    const existing = parent.querySelector(`:scope > [${MENU_ATTR}="${kind}"]`)
      || parent.querySelector(`[${MENU_ATTR}="${kind}"]`);

    if (!isValidUuid(cid)) {
      if (existing) existing.remove();
      return null;
    }

    if (
      existing
      && existing.dataset.agCnTitleCid === cid
      && existing.dataset.agCnTitleLabel === labelText
      && existing.dataset.agCnTitleDisabled === (disabled ? '1' : '0')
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
      '[data-testid="conversation-rename-menu-item"], [data-testid="conversation-mark-read-menu-item"], [data-testid="conversation-pin-menu-item"]',
    );
    for (const marker of markers) {
      const menu = marker.closest('[role="menu"], [data-testid="context-menu-popup"]') || marker.parentElement;
      if (menu) menus.add(menu);
    }

    for (const menu of menus) {
      const anchor = menu.querySelector('[data-testid="conversation-rename-menu-item"]')
        || menu.querySelector('[data-testid="conversation-pin-menu-item"]')
        || menu.querySelector('[data-testid="conversation-mark-read-menu-item"]');
      if (!anchor || !anchor.parentElement) continue;

      const cid = resolveMenuCascadeId(anchor);
      const busy = isCidBusy(cid);
      const locked = isCidLocked(cid);
      const refreshLabel = busy ? '正在概括中文标题…' : '更新中文标题';
      const lockLabel = locked ? '解锁自动命名' : '锁定自动命名';

      const refreshItem = syncMenuItem({
        parent: anchor.parentElement,
        insertAfter: anchor,
        kind: 'refresh',
        cid,
        labelText: refreshLabel,
        disabled: busy,
        create: () => buildMenuItem({
          templateItem: anchor,
          labelText: refreshLabel,
          testId: 'conversation-cn-title-refresh-item',
          kind: 'refresh',
          iconSvg: sparkleIcon,
          cid,
          disabled: busy,
          onTrigger: () => void handleSummarize(cid, anchor),
        }),
      });

      syncMenuItem({
        parent: anchor.parentElement,
        insertAfter: refreshItem || anchor,
        kind: 'lock',
        cid,
        labelText: lockLabel,
        disabled: false,
        create: () => buildMenuItem({
          templateItem: anchor,
          labelText: lockLabel,
          testId: 'conversation-cn-title-lock-item',
          kind: 'lock',
          iconSvg: locked ? unlockIcon : lockIcon,
          cid,
          disabled: false,
          onTrigger: () => void handleToggleLock(cid, anchor),
        }),
      });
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
    const cfg = state.config || {};

    for (const btn of section.querySelectorAll?.('[data-ag-cnt-mode]') || []) {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-ag-cnt-mode') === cfg.mode ? 'true' : 'false');
    }

    const focusVal = cfg.focusStrategy === 'overall' ? 'overall' : 'latest';
    for (const btn of section.querySelectorAll?.('[data-ag-cnt-focus]') || []) {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-ag-cnt-focus') === focusVal ? 'true' : 'false');
    }

    for (const btn of section.querySelectorAll?.('[data-ag-cnt-preset]') || []) {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-ag-cnt-preset') === cfg.model ? 'true' : 'false');
    }

    const customModelInput = section.querySelector?.('[data-ag-cnt-model-input]');
    if (customModelInput && document.activeElement !== customModelInput) {
      customModelInput.value = cfg.model || '';
    }

    for (const btn of section.querySelectorAll?.('[data-ag-cnt-thinking]') || []) {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-ag-cnt-thinking') === cfg.thinkingLevel ? 'true' : 'false');
    }

    const isAutoProgress = cfg.mode === 'auto';
    for (const btn of section.querySelectorAll?.('[data-ag-cnt-turns]') || []) {
      const val = Number(btn.getAttribute('data-ag-cnt-turns'));
      btn.setAttribute('aria-pressed', val === cfg.updateEveryTurns ? 'true' : 'false');
      btn.disabled = !isAutoProgress;
    }

    const keyDesc = section.querySelector?.('[data-ag-cnt-key-status]');
    if (keyDesc) {
      const ks = state.keyStatus || {};
      if (ks.configured) {
        const srcLabel = ks.source === 'env' ? `环境变量 ${ks.account}` : `macOS 钥匙串（${ks.account}）`;
        keyDesc.textContent = `已配置 · ${srcLabel} · ${ks.masked}`;
        keyDesc.className = 'ag-cnt-status ok';
      } else {
        keyDesc.textContent = '尚未配置 Gemini API Key（支持 Google AI Studio 赠金密钥）';
        keyDesc.className = 'ag-cnt-status err';
      }
    }

    const testBtn = section.querySelector?.('[data-ag-cnt-test-btn]');
    if (testBtn) {
      testBtn.disabled = testingConnection || !state.keyStatus?.configured;
      testBtn.textContent = testingConnection ? '测试中…' : '测试连接';
    }

    const saveKeyBtn = section.querySelector?.('[data-ag-cnt-save-key-btn]');
    if (saveKeyBtn) {
      saveKeyBtn.disabled = savingKey;
      saveKeyBtn.textContent = savingKey ? '保存中…' : '保存至钥匙串';
    }

    const testFeedback = section.querySelector?.('[data-ag-cnt-test-feedback]');
    if (testFeedback) {
      testFeedback.textContent = lastTestMessage || '';
      testFeedback.hidden = !lastTestMessage;
      testFeedback.className = `ag-cnt-status ${lastTestIsError ? 'err' : 'ok'}`;
    }
  }

  function updateSettingsPanel() {
    const section = document.querySelector?.(`[${SETTINGS_ATTR}]`);
    if (section) updateSettingsSection(section);
  }

  function makeRow(labelText, descText) {
    const row = document.createElement('div');
    row.className = 'py-2.5 px-3 w-full bg-transparent flex justify-between items-center gap-4 flex-wrap';
    const left = document.createElement('div');
    left.className = 'flex-1 flex flex-col gap-0.5 min-w-[200px]';
    const label = document.createElement('span');
    label.textContent = labelText;
    const desc = document.createElement('span');
    desc.className = 'text-sm text-muted-foreground';
    desc.textContent = descText;
    left.append(label, desc);
    row.append(left);
    return { row, left, desc };
  }

  function buildSettingsSection() {
    const section = document.createElement('div');
    section.className = 'space-y-2';
    section.setAttribute(SETTINGS_ATTR, 'true');
    section.setAttribute('data-testid', 'ag-cn-title-settings');

    const headWrap = document.createElement('div');
    headWrap.className = 'flex flex-col gap-1';
    const titleRow = document.createElement('div');
    titleRow.className = 'flex items-center gap-1.5';
    const heading = document.createElement('h3');
    heading.className = 'm-0 font-medium';
    heading.textContent = '中文会话标题';
    const badge = document.createElement('span');
    badge.className = 'ag-cnt-badge';
    badge.textContent = 'CN Title';
    titleRow.append(heading, badge);
    headWrap.append(titleRow);

    const card = document.createElement('div');
    card.className = 'agy-card bg-transparent rounded-xl border border-border overflow-hidden divide-y divide-border';

    // Row 1: Mode
    const row1 = makeRow(
      '自动更新策略',
      '新会话英文标题自动改写为简体中文（保留专业英文术语），检测到手动重命名时自动锁定',
    );
    const modeSeg = document.createElement('div');
    modeSeg.className = 'ag-cnt-seg';
    modeSeg.setAttribute('role', 'group');
    modeSeg.setAttribute('aria-label', '中文标题自动更新策略');
    for (const m of MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cnt-seg-btn';
      btn.setAttribute('data-ag-cnt-mode', m.id);
      btn.setAttribute('data-testid', `ag-cn-title-mode-${m.id}`);
      btn.textContent = m.short;
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ mode: m.id });
      });
      modeSeg.append(btn);
    }
    row1.row.append(modeSeg);

    // Row 1b: Focus Strategy
    const rowFocus = makeRow(
      '概括重心',
      '「最新焦点」以最新一轮提问与回复为核心（跨话题直接切题，前置历史仅作指代消歧）；「全篇主线」兼顾开篇到最新进度',
    );
    const focusSeg = document.createElement('div');
    focusSeg.className = 'ag-cnt-seg';
    focusSeg.setAttribute('role', 'group');
    focusSeg.setAttribute('aria-label', '中文标题概括重心');
    for (const f of FOCUS_STRATEGIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cnt-seg-btn';
      btn.setAttribute('data-ag-cnt-focus', f.id);
      btn.setAttribute('data-testid', `ag-cn-title-focus-${f.id}`);
      btn.textContent = f.short;
      btn.title = f.hint;
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ focusStrategy: f.id });
      });
      focusSeg.append(btn);
    }
    rowFocus.row.append(focusSeg);

    // Row 2: Model
    const row2 = makeRow(
      '概括模型',
      '默认使用 Gemini 4 Hydrogen；可点击预设或手动填写任意 Gemini API 模型 ID',
    );
    const modelRight = document.createElement('div');
    modelRight.className = 'ag-cnt-col-right';
    const modelSeg = document.createElement('div');
    modelSeg.className = 'ag-cnt-seg';
    for (const p of (state.presets?.length ? state.presets : DEFAULT_PRESETS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cnt-seg-btn';
      btn.setAttribute('data-ag-cnt-preset', p.id);
      btn.textContent = p.label;
      btn.title = p.desc || p.id;
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ model: p.id });
      });
      modelSeg.append(btn);
    }
    const customModelRow = document.createElement('div');
    customModelRow.className = 'ag-cnt-inline';
    const modelInput = document.createElement('input');
    modelInput.type = 'text';
    modelInput.className = 'ag-cnt-input';
    modelInput.setAttribute('data-ag-cnt-model-input', 'true');
    modelInput.placeholder = '自定义模型 ID，例如 gemini-4-hydrogen';
    const applyModelBtn = document.createElement('button');
    applyModelBtn.type = 'button';
    applyModelBtn.className = 'ag-cnt-btn';
    applyModelBtn.textContent = '应用模型';
    const applyModel = () => {
      const val = modelInput.value.trim();
      if (val) void handleUpdateConfig({ model: val });
    };
    applyModelBtn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      applyModel();
    });
    modelInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        applyModel();
      }
    });
    customModelRow.append(modelInput, applyModelBtn);
    modelRight.append(modelSeg, customModelRow);
    row2.row.append(modelRight);

    // Row 3: Thinking Level
    const row3 = makeRow(
      '思考深度（Thinking Level）',
      'Low 约 6 秒最跟手；Medium 约 14 秒；Extra High 约 20 秒适合超长复杂对话',
    );
    const thinkSeg = document.createElement('div');
    thinkSeg.className = 'ag-cnt-seg';
    thinkSeg.setAttribute('role', 'group');
    for (const lv of THINKING_LEVELS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cnt-seg-btn';
      btn.setAttribute('data-ag-cnt-thinking', lv.id);
      btn.setAttribute('data-testid', `ag-cn-title-thinking-${lv.id}`);
      btn.textContent = lv.short;
      btn.title = lv.hint;
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ thinkingLevel: lv.id });
      });
      thinkSeg.append(btn);
    }
    row3.row.append(thinkSeg);

    // Row 4: Update Interval
    const row4 = makeRow(
      '进度动态评估频率',
      '每推进指定用户轮次且会话回到空闲时，自动评估是否需要更新标题（无实质变化时不改动）',
    );
    const turnsSeg = document.createElement('div');
    turnsSeg.className = 'ag-cnt-seg';
    for (const n of TURN_INTERVALS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-cnt-seg-btn';
      btn.setAttribute('data-ag-cnt-turns', String(n));
      btn.setAttribute('data-testid', `ag-cn-title-turns-${n}`);
      btn.textContent = `每 ${n} 轮`;
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        void handleUpdateConfig({ updateEveryTurns: n });
      });
      turnsSeg.append(btn);
    }
    row4.row.append(turnsSeg);

    // Row 5: Gemini API Key (macOS Keychain)
    const row5 = makeRow(
      'Gemini API Key（macOS 钥匙串）',
      '密钥仅加密存于本机钥匙串，绝不写入仓库或页面存储；仅把精简对话发往你配置的官方 Gemini API',
    );
    const keyStatusEl = document.createElement('span');
    keyStatusEl.setAttribute('data-ag-cnt-key-status', 'true');
    row5.left.append(keyStatusEl);

    const testFeedback = document.createElement('span');
    testFeedback.setAttribute('data-ag-cnt-test-feedback', 'true');
    testFeedback.hidden = true;
    row5.left.append(testFeedback);

    const keyRight = document.createElement('div');
    keyRight.className = 'ag-cnt-inline';
    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.autocomplete = 'off';
    keyInput.className = 'ag-cnt-input';
    keyInput.setAttribute('data-ag-cnt-key-input', 'true');
    keyInput.placeholder = '粘贴新 Gemini API Key…';

    const saveKeyBtn = document.createElement('button');
    saveKeyBtn.type = 'button';
    saveKeyBtn.className = 'ag-cnt-btn';
    saveKeyBtn.setAttribute('data-ag-cnt-save-key-btn', 'true');
    saveKeyBtn.textContent = '保存至钥匙串';
    saveKeyBtn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      void handleSaveApiKey(keyInput.value, keyInput);
    });

    const testBtn = document.createElement('button');
    testBtn.type = 'button';
    testBtn.className = 'ag-cnt-btn';
    testBtn.setAttribute('data-ag-cnt-test-btn', 'true');
    testBtn.textContent = '测试连接';
    testBtn.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      void handleTestConnection();
    });

    keyRight.append(keyInput, saveKeyBtn, testBtn);
    row5.row.append(keyRight);

    card.append(row1.row, rowFocus.row, row2.row, row3.row, row4.row, row5.row);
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
      const audioPlayer = target.container.querySelector?.('[data-ag-audio-player-settings]');
      const videoSound = target.container.querySelector?.('[data-ag-video-sound-settings]');
      const voice = target.container.querySelector?.('#voice');
      const insertAfter = (audioPlayer?.parentElement === target.container ? audioPlayer : null)
        || (videoSound?.parentElement === target.container ? videoSound : null)
        || (voice?.parentElement === target.container ? voice : null)
        || (voice?.closest?.('.space-y-2')?.parentElement === target.container ? voice.closest('.space-y-2') : null)
        || target.anchor;
      if (insertAfter && insertAfter.parentElement === target.container && typeof insertAfter.insertAdjacentElement === 'function') {
        insertAfter.insertAdjacentElement('afterend', section);
      } else {
        target.container.append(section);
      }
    } else {
      updateSettingsSection(section);
    }
  }

  // ---- Trigger Context Tracking ----
  function rememberTriggerContext(event) {
    if (removed) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const convoRow = target.closest('[data-sidebar-row-id], [data-cascade-id]');
    if (convoRow) {
      const cid = extractCascadeIdFromRow(convoRow);
      if (cid) {
        lastConversationContext = { cascadeId: cid, at: Date.now() };
      }
    }
  }

  function scan() {
    if (removed) return;
    ensureGlobalStyle();
    mountHeaderButtons();
    mountConversationMenuItems();
    syncSettingsPanel();
  }

  function schedule() {
    if (!scheduled && !removed) {
      scheduled = setTimeout(() => {
        scheduled = 0;
        scan();
      }, 60);
    }
  }

  document.addEventListener('pointerdown', rememberTriggerContext, true);
  document.addEventListener('contextmenu', rememberTriggerContext, true);
  document.addEventListener('keydown', rememberTriggerContext, true);

  const observer = new MutationObserver(records => {
    if (records.some(r => r.type === 'childList' && (r.addedNodes.length || r.removedNodes.length))) {
      schedule();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const timer = setInterval(scan, 1200);

  window[KEY] = {
    version: VERSION,
    build: BUILD,
    inspect() {
      scan();
      return {
        version: VERSION,
        supported: Boolean(state.supported),
        activeId: activeUrlCid(),
        headerButtons: headerMounts.size,
        menuItems: document.querySelectorAll(`[${MENU_ATTR}]`).length,
        settingsMounted: Boolean(document.querySelector(`[${SETTINGS_ATTR}]`)),
        mode: state.config?.mode,
        model: state.config?.model,
        thinkingLevel: state.config?.thinkingLevel,
      };
    },
    takeRequest(id) {
      const r = requests.get(id);
      if (!r || r.sent) return null;
      r.sent = true;
      return r.payload;
    },
    update(next) {
      if (next && typeof next === 'object') {
        state = { ...state, ...next };
      }
      scan();
    },
    complete(id, result) {
      const r = requests.get(id);
      if (!r) return;
      clearTimeout(r.timer);
      requests.delete(id);
      r.resolve(result || {});
    },
    remove() {
      removed = true;
      observer.disconnect();
      clearInterval(timer);
      clearTimeout(scheduled);
      clearTimeout(noticeTimer);
      document.removeEventListener('pointerdown', rememberTriggerContext, true);
      document.removeEventListener('contextmenu', rememberTriggerContext, true);
      document.removeEventListener('keydown', rememberTriggerContext, true);
      for (const r of requests.values()) {
        clearTimeout(r.timer);
        r.reject(new Error('插件已卸载'));
      }
      requests.clear();
      for (const m of headerMounts.values()) m.host.remove();
      headerMounts.clear();
      for (const el of document.querySelectorAll(`[${MENU_ATTR}]`)) el.remove();
      for (const el of document.querySelectorAll(`[${SETTINGS_ATTR}]`)) el.remove();
      globalStyle.remove();
      noticeHost.remove();
      delete window[KEY];
    },
  };

  scan();
  if (typeof window[BINDING] === 'function') {
    void sendRequest({ action: 'sync' }).catch(() => {});
  }
})();
