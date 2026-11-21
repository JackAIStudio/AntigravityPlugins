(() => {
  const KEY = '__antigravityForkV1', VERSION = '1.0.4', BINDING = '__antigravityForkRequestV1';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.remove();
  const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validId = x => typeof x === 'string' && idPattern.test(x);
  const activeId = () => location.pathname.match(/^\/c\/([0-9a-f-]{36})(?:\/|$)/i)?.[1] || '';
  const mounts = new Map(), requests = new Map(), busy = new Set();
  let state = { supported: false, message: '正在连接分叉服务', summaries: {}, origins: {} }, removed = false, scheduled = 0;
  const icon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="5" r="2.5"/><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><path d="M6 7.5v9M18 7.5c0 5-12 1-12 7"/></svg>';
  const copyIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3"/></svg>';
  const css = ':host{display:inline-flex;align-items:center;vertical-align:middle;color:inherit;font:12px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}*{box-sizing:border-box}[hidden]{display:none!important}button,a{font:inherit;color:inherit}button{border:0;background:transparent;border-radius:6px;padding:6px;display:inline-flex;align-items:center;justify-content:center;gap:5px;cursor:pointer;white-space:nowrap;opacity:.65;min-width:28px;min-height:28px}button:hover{opacity:1;background:color-mix(in srgb,currentColor 8%,transparent)}button:disabled{cursor:default;opacity:.3}button:focus-visible{outline:2px solid #729cff;outline-offset:2px}svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}.label{font-size:11px}.origin{font-size:11px;padding-inline:7px}.loading svg{animation:ag-fork-pulse 1s infinite}@keyframes ag-fork-pulse{50%{opacity:.2}}@media(prefers-reduced-motion:reduce){.loading svg{animation:none}}';

  function currentFiber(element) {
    const key = Object.keys(element).find(k => k.startsWith('__reactFiber$'));
    let fiber = key && element[key];
    if (!fiber) return null;
    let root = fiber;
    for (let i = 0; root.return && i < 150; i++) root = root.return;
    if (root.stateNode?.current && root.stateNode.current !== root && fiber.alternate) fiber = fiber.alternate;
    return fiber;
  }
  function context(element) {
    let fiber = currentFiber(element), cid = '', steps = null, isLatest = null;
    for (let i = 0; fiber && i < 80; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (!steps && Array.isArray(p.steps) && p.steps.length && p.steps.at(-1)?.metadata) {
        steps = p.steps;
        if (typeof p.isLatest === 'boolean') isLatest = p.isLatest;
      }
      if (!cid && validId(p.cascadeId)) cid = p.cascadeId;
      if (!cid && validId(p.conversationId)) cid = p.conversationId;
      if (cid && steps) break;
    }
    if (isLatest === null) isLatest = Boolean(element.closest?.('[data-turn-content="latest"]'));
    const index = steps?.at(-1)?.metadata?.sourceTrajectoryStepInfo?.stepIndex;
    return { cid, index: Number.isInteger(index) && index >= 0 ? index : null, isLatest };
  }

  const noticeHost = document.createElement('ag-fork-notice');
  noticeHost.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(420px,calc(100vw - 40px));display:none';
  const noticeShadow = noticeHost.attachShadow({ mode: 'open' });
  const ns = document.createElement('style');
  ns.textContent = ':host{font:13px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:var(--foreground,#222)}[hidden]{display:none!important}.box{background:var(--background,#fff);border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:12px;box-shadow:0 7px 28px #0002;padding:12px 14px;display:flex;gap:12px;align-items:flex-start}p{margin:0;white-space:pre-line;overflow-wrap:anywhere}button,a{font:inherit;color:inherit;background:none;border:0;cursor:pointer}a{display:inline-block;text-decoration:underline;margin-top:6px}button{opacity:.6;font-size:17px;padding:0}';
  noticeShadow.append(ns);
  const box = document.createElement('div'); box.className = 'box'; box.setAttribute('role', 'status');
  const contents = document.createElement('div'), noticeText = document.createElement('p'), noticeLink = document.createElement('a'), dismiss = document.createElement('button');
  noticeLink.textContent = '打开新会话'; noticeLink.hidden = true; dismiss.textContent = '×'; dismiss.setAttribute('aria-label', '关闭分叉提示');
  dismiss.onclick = () => { noticeHost.style.display = 'none'; };
  contents.append(noticeText, noticeLink); box.append(contents, dismiss); noticeShadow.append(box);
  function notice(message, result) {
    if (!noticeHost.isConnected) document.body.append(noticeHost);
    noticeText.textContent = message; noticeHost.style.display = 'block';
    noticeLink.hidden = !result?.newId;
    if (result?.newId) { noticeLink.href = conversationUrl(result.newId, result.projectId); noticeLink.onclick = e => { e.preventDefault(); openConversation(result.newId, result.projectId); }; }
  }
  function conversationUrl(id, projectId = '') {
    if (!validId(id)) throw new Error('无效的会话编号');
    return `/c/${id}${projectId ? `?project=${encodeURIComponent(projectId)}` : ''}`;
  }
  async function openConversation(id, projectId) {
    const from = activeId();
    // The native sidebar is populated asynchronously after the RPC returns. Prefer its
    // router link so the app can preserve drafts and navigation history without a reload.
    for (let attempt = 0; attempt < 12; attempt++) {
      if (removed || activeId() !== from) return;
      const nativeLink = [...document.querySelectorAll('a[href]')].find(a => { try { return new URL(a.href).pathname === `/c/${id}`; } catch { return false; } });
      if (nativeLink) { nativeLink.click(); return; }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!removed && activeId() === from) location.assign(conversationUrl(id, projectId));
  }
  function blocked(cid, { whole = false, isLatest = false } = {}) {
    if (!state.supported) return state.message || '当前版本暂不支持分叉';
    if (busy.has(cid)) return '正在创建分支…';
    const s = state.summaries[cid];
    if (!s) return '正在读取会话状态';
    if (s.parent_conversation_id || s.battle_id) return '第一版仅支持普通主会话';
    if (s.step_count < 1) return '请先发送一条消息';
    if (s.status !== 'CASCADE_RUN_STATUS_IDLE' && (whole || isLatest)) {
      return whole
        ? '当前回复生成中；可点已结束回合的「分叉」，或等本轮结束后复制会话'
        : '请等待当前回复结束';
    }
    return '';
  }
  function submit(event, mount) {
    if (!event.isTrusted || removed) return;
    scan();
    const d = mount.describe();
    if (!validId(d.cid) || (!mount.whole && d.index == null)) { notice('无法准确定位这条回复，请重新打开会话。'); return; }
    const reason = blocked(d.cid, { whole: mount.whole, isLatest: d.isLatest }); if (reason) { notice(reason); return; }
    if (typeof window[BINDING] !== 'function') { notice('分叉服务正在重连，请稍后再试。'); return; }
    const requestId = crypto.randomUUID();
    requests.set(requestId, { requestId, sourceId: d.cid, endIndex: mount.whole ? null : d.index, createdAt: Date.now() });
    busy.add(d.cid); scan(); notice(mount.whole ? '正在复制会话…' : '正在从这条回复创建分支…');
    window[BINDING](requestId);
  }
  function makeMount(anchor, parent, whole, describe) {
    const host = document.createElement('ag-fork-action');
    host.dataset.antigravityFork = whole ? 'copy' : 'reply';
    const shadow = host.attachShadow({ mode: 'open' }), style = document.createElement('style'); style.textContent = css; shadow.append(style);
    const button = document.createElement('button'); button.type = 'button'; button.innerHTML = whole ? copyIcon : icon;
    const label = document.createElement('span'); label.className = 'label'; label.textContent = whole ? '复制会话' : '分叉'; button.append(label);
    shadow.append(button);
    const mount = { host, button, whole, describe, anchor, origin: null };
    button.addEventListener('click', e => submit(e, mount));
    if (whole) parent.insertBefore(host, anchor); else parent.append(host);
    mounts.set(anchor, mount); return mount;
  }
  function scan() {
    if (removed) return;
    for (const [anchor, mount] of mounts) if (!anchor.isConnected || !mount.host.isConnected) { mount.host.remove(); mounts.delete(anchor); }
    for (const toolbar of document.querySelectorAll('[data-testid="cascade-system-message-toolbar"]')) {
      const copy = toolbar.querySelector('button[aria-label="Copy"],button[aria-label="Copied"]');
      if (!copy?.parentElement) continue;
      if (!mounts.has(toolbar)) makeMount(toolbar, copy.parentElement, false, () => context(toolbar));
    }
    const headers = [...document.querySelectorAll('button[aria-label="More actions"]')].filter(b => !b.closest('[data-testid="agent-response"]'));
    for (const header of headers) {
      if (!header.parentElement || mounts.has(header)) continue;
      const describe = () => ({ cid: context(header).cid || (headers.length === 1 ? activeId() : ''), index: null, isLatest: true });
      if (validId(describe().cid)) makeMount(header, header.parentElement, true, describe);
    }
    for (const mount of mounts.values()) {
      const d = mount.describe(), reason = !validId(d.cid) || !mount.whole && d.index == null ? '无法定位这条回复' : blocked(d.cid, { whole: mount.whole, isLatest: d.isLatest });
      mount.button.disabled = Boolean(reason);
      const label = mount.whole ? '复制为新会话' : '从这里分叉';
      mount.button.setAttribute('aria-label', label); mount.button.title = reason || (mount.whole ? '复制聊天历史，工作文件保持当前状态' : '保留到这个回合为止的历史，创建新会话');
      mount.button.classList.toggle('loading', busy.has(d.cid));
      if (mount.whole) {
        const origin = state.origins[d.cid];
        if (origin && validId(origin.sourceId)) {
          if (!mount.origin) {
            mount.origin = document.createElement('button'); mount.origin.type = 'button'; mount.origin.className = 'origin'; mount.origin.textContent = '↖ 原会话'; mount.origin.setAttribute('aria-label', '查看原会话'); mount.host.shadowRoot.append(mount.origin);
          }
          mount.origin.onclick = () => openConversation(origin.sourceId); mount.origin.title = `分叉自第 ${origin.turn} 轮`; mount.origin.hidden = false;
        } else if (mount.origin) mount.origin.hidden = true;
      }
    }
  }
  function schedule() { if (!scheduled && !removed) scheduled = setTimeout(() => { scheduled = 0; scan(); }, 150); }
  const observer = new MutationObserver(records => { if (records.some(r => r.type === 'childList' && (r.addedNodes.length || r.removedNodes.length))) schedule(); });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const timer = setInterval(scan, 1200);
  window[KEY] = {
    version: VERSION,
    inspect() { scan(); return { activeId: activeId(), ids: [...new Set([...mounts.values()].map(m => m.describe().cid).filter(validId))], pending: [...requests.values()].map(r => ({ requestId: r.requestId, sourceId: r.sourceId, endIndex: r.endIndex, createdAt: r.createdAt })), buttons: [...mounts.values()].map(m => ({ whole: m.whole, ...m.describe(), disabled: m.button.disabled })) }; },
    takeRequest(id) { const r = requests.get(id); if (!r || r.sent) return null; r.sent = true; return { requestId: r.requestId, sourceId: r.sourceId, endIndex: r.endIndex }; },
    update(next) { state = next; scan(); },
    complete(id, result) {
      const request = requests.get(id); if (!request) return;
      requests.delete(id); busy.delete(request.sourceId); scan();
      if (result.error) { notice(result.error); return; }
      const sourceStatus = state.summaries[request.sourceId]?.status;
      const baseMessage = sourceStatus && sourceStatus !== 'CASCADE_RUN_STATUS_IDLE'
        ? '已创建新会话，原会话仍在后台继续运行。'
        : '已创建新会话，原会话已保留。';
      const message = result.warnings?.length ? `已创建新会话。\n${result.warnings.join('\n')}` : baseMessage;
      notice(message, result);
      if (activeId() === request.sourceId) {
        try { sessionStorage.setItem('antigravity-fork-notice', JSON.stringify({ message, at: Date.now() })); } catch {}
        openConversation(result.newId, result.projectId);
      }
    },
    remove() { removed = true; observer.disconnect(); clearInterval(timer); clearTimeout(scheduled); for (const m of mounts.values()) m.host.remove(); mounts.clear(); noticeHost.remove(); delete window[KEY]; },
  };
  try {
    const saved = JSON.parse(sessionStorage.getItem('antigravity-fork-notice') || 'null');
    sessionStorage.removeItem('antigravity-fork-notice');
    if (saved && Date.now() - saved.at < 60000) notice(saved.message);
  } catch {}
  scan();
})();
