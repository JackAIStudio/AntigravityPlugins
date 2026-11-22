(() => {
  const KEY = '__antigravityTerminalV1';
  const VERSION = '1.0.0';
  const BINDING = '__antigravityTerminalRequestV1';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.remove();

  const STYLE_ID = 'ag-terminal-global-style-v1';
  const CONVO_PATH = /^\/c\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;
  const projectMounts = new Map();
  const requests = new Map();
  const cooldowns = new Map();
  let sidePanelMount = null;
  let lastProjectContext = null;
  let state = { supported: true, message: '' };
  let removed = false;
  let scheduled = 0;

  const terminalIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="m8 10 3 2.5L8 15M13 15h3.5"/></svg>';
  const sidePanelIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M15 4v16"/></svg>';

  const projectButtonCss = ':host{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;color:inherit}*{box-sizing:border-box}button{border:0;margin:0;padding:0;width:24px;height:24px;border-radius:6px;background:transparent;color:inherit;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;opacity:.75;transition:background-color .12s,opacity .12s,color .12s}button:hover,button:focus-visible{opacity:1;background:var(--sidebar-secondary,color-mix(in srgb,currentColor 10%,transparent));outline:none}button:focus-visible{box-shadow:0 0 0 2px #729cff88}button:disabled{cursor:default;opacity:.35}svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.loading svg{animation:ag-term-pulse .9s infinite}@keyframes ag-term-pulse{50%{opacity:.25}}@media(prefers-reduced-motion:reduce){.loading svg{animation:none}}';
  const sidePanelButtonCss = ':host{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;color:inherit;-webkit-app-region:no-drag}*{box-sizing:border-box}button{border:0;margin:0;padding:0;width:32px;height:32px;border-radius:8px;background:transparent;color:var(--secondary-foreground,currentColor);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;opacity:.85;transition:background-color .12s,opacity .12s,color .12s;-webkit-app-region:no-drag}button:hover,button:focus-visible{opacity:1;color:var(--foreground,currentColor);background:var(--secondary,color-mix(in srgb,currentColor 8%,transparent));outline:none}button:focus-visible{box-shadow:0 0 0 2px #729cff88}svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}';

  const globalStyle = document.createElement('style');
  globalStyle.id = STYLE_ID;
  globalStyle.textContent = `
    .group\\/header:has(ag-terminal-action):hover [data-testid="project-header"],
    .group\\/header:has(ag-terminal-action):focus-within [data-testid="project-header"] {
      padding-right: 5.75rem !important;
    }
    [data-ag-terminal-menu="1"]:hover,
    [data-ag-terminal-menu="1"]:focus-visible {
      background-color: var(--secondary, color-mix(in srgb, currentColor 8%, transparent)) !important;
      color: var(--foreground, inherit) !important;
    }
    [data-ag-terminal-menu="1"] svg {
      width: 16px;
      height: 16px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.75;
      stroke-linecap: round;
      stroke-linejoin: round;
      display: block;
    }
  `;

  function ensureGlobalStyle() {
    if (!globalStyle.isConnected && document.head) document.head.append(globalStyle);
  }

  // Toast notice for errors only (success brings Terminal.app straight to the foreground).
  const noticeHost = document.createElement('ag-terminal-notice');
  noticeHost.style.cssText = 'position:fixed;right:20px;bottom:24px;z-index:2147483600;max-width:min(400px,calc(100vw - 40px));display:none';
  const noticeShadow = noticeHost.attachShadow({ mode: 'open' });
  const noticeStyle = document.createElement('style');
  noticeStyle.textContent = ':host{font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:var(--foreground,#222)}.box{background:var(--background,#fff);border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:12px;box-shadow:0 7px 28px #0002;padding:11px 14px;display:flex;gap:12px;align-items:flex-start}p{margin:0;white-space:pre-line;overflow-wrap:anywhere}button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;opacity:.6;font-size:17px;padding:0;line-height:1}button:hover{opacity:1}';
  noticeShadow.append(noticeStyle);
  const noticeBox = document.createElement('div');
  noticeBox.className = 'box';
  noticeBox.setAttribute('role', 'status');
  const noticeText = document.createElement('p');
  const noticeClose = document.createElement('button');
  noticeClose.type = 'button';
  noticeClose.textContent = '×';
  noticeClose.setAttribute('aria-label', '关闭终端提示');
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
    noticeTimer = setTimeout(() => { noticeHost.style.display = 'none'; }, 5000);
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

  function normalizeLocalUri(raw) {
    let s = '';
    if (typeof raw === 'string') {
      s = raw.trim();
    } else if (raw && typeof raw === 'object') {
      if (typeof raw.fsPath === 'string' && raw.fsPath.trim()) s = raw.fsPath.trim();
      else if (typeof raw.toString === 'function') {
        const str = raw.toString();
        if (str && str !== '[object Object]') s = str.trim();
      }
    }
    if (!s) return '';
    if (/^file:\/\/(?:localhost)?\//i.test(s)) return /^file:\/\/(?:localhost)?\/google\/src\//i.test(s) ? '' : s;
    if (s.startsWith('/')) return s.startsWith('/google/src/') ? '' : s;
    return '';
  }

  function extractUrisFromResources(resources) {
    const out = [];
    if (!Array.isArray(resources)) return out;
    for (const r of resources) {
      const c = r?.type?.case;
      const uri = normalizeLocalUri(c === 'folderUri' ? r.type.value : c === 'gitFolder' ? r.type.value?.folderUri : '');
      if (uri && !out.includes(uri)) out.push(uri);
    }
    return out;
  }

  function inspectReactTree(element) {
    let fiber = currentFiber(element);
    let projectId = '';
    let brandedProjectId = '';
    let store = null;
    let core = null;
    let commandsService = null;
    let projectManagementService = null;

    for (let i = 0; fiber && i < 500; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (!projectId && typeof p.projectId === 'string' && p.projectId && p.projectId !== 'outside-of-project') {
        projectId = p.projectId;
      }
      if (!brandedProjectId && typeof p.brandedProjectId === 'string' && p.brandedProjectId && p.brandedProjectId !== 'outside-of-project') {
        brandedProjectId = p.brandedProjectId;
      }
      if (!store) {
        const candidate = p.store?.getState ? p.store : p.value?.store?.getState ? p.value.store : null;
        if (candidate) store = candidate;
      }
      if (!core) {
        const candidate = p.value?.core || p.services?.core || p.core || null;
        if (candidate && typeof candidate === 'object') core = candidate;
      }
      if (!commandsService) {
        const candidate = core?.commandsService || p.value?.commandsService || p.services?.commandsService || p.commandsService || null;
        if (candidate && typeof candidate.executeCommand === 'function') commandsService = candidate;
      }
      if (!projectManagementService) {
        const candidate = core?.projectManagementService || p.value?.projectManagementService || p.services?.projectManagementService || p.projectManagementService || null;
        if (candidate && typeof candidate.getProjectStateProvider === 'function') projectManagementService = candidate;
      }
      if (projectId && brandedProjectId && store && commandsService && projectManagementService) break;
    }
    return { projectId, brandedProjectId, store, commandsService, projectManagementService };
  }

  function resolveProjectInfo(element) {
    const info = inspectReactTree(element);
    const ids = [info.brandedProjectId, info.projectId].filter(Boolean);
    if (!ids.length) return null;

    const dirs = [];
    const add = raw => {
      const uri = normalizeLocalUri(raw);
      if (uri && !dirs.includes(uri)) dirs.push(uri);
    };

    try {
      const projects = info.store?.getState?.()?.sidebarProjects?.projects;
      if (Array.isArray(projects)) {
        const match = projects.find(p => ids.includes(p?.id));
        if (Array.isArray(match?.folderUris)) {
          for (const uri of match.folderUris) add(uri);
        }
      }
    } catch {}

    if (!dirs.length && info.projectManagementService) {
      for (const id of ids) {
        try {
          const project = info.projectManagementService.getProjectStateProvider(id)?.getState?.()?.project;
          for (const uri of extractUrisFromResources(project?.projectResources?.resources)) add(uri);
          if (dirs.length) break;
        } catch {}
      }
    }

    const label = element?.closest?.('.group\\/header')?.querySelector?.('[data-testid="project-header"]')?.getAttribute('data-project-label') || '';
    return { projectId: info.projectId || info.brandedProjectId, label, dirs };
  }

  function findOpenOptionsButton() {
    const buttons = document.querySelectorAll('button[aria-label="Project options"]');
    for (const b of buttons) {
      if (b.getAttribute('aria-expanded') === 'true' || b.getAttribute('data-state') === 'open' || b.hasAttribute('data-popup-open')) {
        return b;
      }
    }
    return null;
  }

  function resolveMenuProjectInfo(revealItem) {
    const direct = resolveProjectInfo(revealItem);
    if (direct?.dirs?.length) return direct;
    const openBtn = findOpenOptionsButton();
    if (openBtn) {
      const fromBtn = resolveProjectInfo(openBtn);
      if (fromBtn?.dirs?.length) return fromBtn;
    }
    if (lastProjectContext && Date.now() - lastProjectContext.at < 15000 && lastProjectContext.dirs.length) {
      return lastProjectContext;
    }
    return null;
  }

  function submitOpenTerminal(event, dirs, onStateChange) {
    if (!event.isTrusted || removed) return;
    if (!state.supported) {
      showNotice(state.message || '当前 Antigravity 版本暂不支持外部终端插件。');
      return;
    }
    if (!Array.isArray(dirs) || !dirs.length) {
      showNotice('未找到该项目对应的本机目录。');
      return;
    }
    const key = dirs[0];
    const now = Date.now();
    if (cooldowns.get(key) > now) return;
    if (typeof window[BINDING] !== 'function') {
      showNotice('终端服务正在重连，请稍后再试。');
      return;
    }
    cooldowns.set(key, now + 1200);
    const requestId = crypto.randomUUID();
    requests.set(requestId, { requestId, dirs, onStateChange, createdAt: now });
    onStateChange?.(true);
    window[BINDING](requestId);
  }

  function closeMenus(anchor) {
    const target = anchor?.closest?.('[role="menu"],[data-testid="context-menu-popup"]') || document.activeElement || document;
    const escapeInit = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true };
    try { target.dispatchEvent(new KeyboardEvent('keydown', escapeInit)); } catch {}
    try { document.dispatchEvent(new KeyboardEvent('keydown', escapeInit)); } catch {}
  }

  function stopRowPropagation(event) {
    event.stopPropagation();
  }

  function mountProjectButton(optionsButton) {
    const parent = optionsButton.parentElement;
    if (!parent) return;
    const info = resolveProjectInfo(optionsButton);
    const existing = projectMounts.get(optionsButton);
    if (!info?.dirs?.length) {
      if (existing) {
        existing.host.remove();
        projectMounts.delete(optionsButton);
      }
      return;
    }
    if (existing) {
      existing.dirs = info.dirs;
      return;
    }

    const host = document.createElement('ag-terminal-action');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = projectButtonCss;
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = terminalIcon;
    button.setAttribute('aria-label', 'Open in Terminal');
    button.title = '在外部终端打开（自动执行 git status）';
    shadow.append(style, button);

    const mount = { host, button, dirs: info.dirs };
    button.addEventListener('pointerdown', stopRowPropagation);
    button.addEventListener('mousedown', stopRowPropagation);
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const latest = resolveProjectInfo(optionsButton);
      const dirs = latest?.dirs?.length ? latest.dirs : mount.dirs;
      submitOpenTerminal(event, dirs, loading => {
        button.classList.toggle('loading', loading);
        button.disabled = loading;
      });
    });

    parent.insertBefore(host, optionsButton);
    projectMounts.set(optionsButton, mount);
  }

  function mountMenuItems() {
    for (const revealItem of document.querySelectorAll('[data-testid="group-header-reveal-item"]')) {
      const parent = revealItem.parentElement;
      if (!parent) continue;
      if (parent.querySelector('[data-ag-terminal-menu="1"]')) continue;

      const info = resolveMenuProjectInfo(revealItem);
      if (!info?.dirs?.length) continue;

      const item = document.createElement('div');
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '-1');
      item.setAttribute('data-testid', 'group-header-open-terminal-item');
      item.setAttribute('data-ag-terminal-menu', '1');
      item.className = revealItem.className;
      item.title = '在外部终端打开（自动执行 git status）';

      const iconWrap = document.createElement('span');
      iconWrap.setAttribute('data-icon', '');
      iconWrap.className = 'flex shrink-0 items-center justify-center';
      iconWrap.innerHTML = terminalIcon;

      const label = document.createElement('span');
      label.className = 'truncate';
      label.textContent = 'Open in Terminal';

      item.append(iconWrap, label);

      const trigger = event => {
        if (!event.isTrusted) return;
        event.preventDefault();
        event.stopPropagation();
        const latest = resolveMenuProjectInfo(revealItem) || info;
        submitOpenTerminal(event, latest.dirs);
        closeMenus(revealItem);
      };
      item.addEventListener('pointerdown', e => e.stopPropagation());
      item.addEventListener('click', trigger);
      item.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') trigger(event);
      });

      revealItem.insertAdjacentElement('afterend', item);
    }
  }

  function triggerToggleAuxPane(anchor) {
    const candidates = [anchor, document.querySelector('.agy-home'), document.querySelector('.agy-shell'), document.body];
    for (const el of candidates) {
      if (!el) continue;
      const { commandsService } = inspectReactTree(el);
      if (commandsService && typeof commandsService.executeCommand === 'function') {
        try {
          commandsService.executeCommand('toggleAuxPane');
          return true;
        } catch {}
      }
    }
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'b',
        code: 'KeyB',
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }));
      return true;
    } catch {
      return false;
    }
  }

  function syncNewConvoSidePanelButton() {
    const isNewConvoHome = Boolean(document.querySelector('.agy-home')) && !CONVO_PATH.test(location.pathname);
    const nativeToggleExists = Boolean(document.querySelector('[data-testid="toggle-aux-sidebar"]'));

    if (!isNewConvoHome || nativeToggleExists) {
      if (sidePanelMount) {
        sidePanelMount.host.remove();
        sidePanelMount = null;
      }
      return;
    }

    const toolbar = document.querySelector('[data-testid="pane-titlebar-toolbar"]');
    const moreBtn = toolbar?.querySelector('button[aria-label="More actions"]');
    const container = moreBtn?.parentElement || toolbar?.querySelector('div.flex.items-center.gap-1') || toolbar?.lastElementChild;
    if (!container) return;

    if (sidePanelMount && sidePanelMount.host.parentElement === container) return;
    if (sidePanelMount) {
      sidePanelMount.host.remove();
      sidePanelMount = null;
    }

    const host = document.createElement('ag-sidepanel-toggle');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = sidePanelButtonCss;
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = sidePanelIcon;
    button.setAttribute('aria-label', 'Toggle Side Panel');
    button.title = '展开右侧边栏 (⌘⇧B)';
    shadow.append(style, button);

    button.addEventListener('pointerdown', e => e.stopPropagation());
    button.addEventListener('click', event => {
      if (!event.isTrusted || removed) return;
      event.preventDefault();
      event.stopPropagation();
      const ok = triggerToggleAuxPane(container);
      if (!ok) showNotice('未能触发侧边栏展开，可按 ⌘⇧B 或 ⌘J 打开。');
      setTimeout(scan, 120);
    });

    container.append(host);
    sidePanelMount = { host, button };
  }

  function rememberProjectTrigger(event) {
    if (removed) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const header = target.closest('.group\\/header');
    if (!header) return;
    const anchor = header.querySelector('button[aria-label="Project options"]') || header.querySelector('[data-testid="project-header"]');
    if (!anchor) return;
    const info = resolveProjectInfo(anchor);
    if (info?.dirs?.length) lastProjectContext = { ...info, at: Date.now() };
  }

  function scan() {
    if (removed) return;
    ensureGlobalStyle();
    for (const [anchor, mount] of projectMounts) {
      if (!anchor.isConnected || !mount.host.isConnected) {
        mount.host.remove();
        projectMounts.delete(anchor);
      }
    }
    for (const btn of document.querySelectorAll('button[aria-label="Project options"]')) {
      mountProjectButton(btn);
    }
    mountMenuItems();
    syncNewConvoSidePanelButton();
  }

  function schedule() {
    if (!scheduled && !removed) {
      scheduled = setTimeout(() => { scheduled = 0; scan(); }, 100);
    }
  }

  document.addEventListener('pointerdown', rememberProjectTrigger, true);
  document.addEventListener('contextmenu', rememberProjectTrigger, true);

  const observer = new MutationObserver(records => {
    if (records.some(r => r.type === 'childList' && (r.addedNodes.length || r.removedNodes.length))) schedule();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  const timer = setInterval(scan, 1500);

  window[KEY] = {
    version: VERSION,
    inspect() {
      scan();
      return {
        projectButtons: projectMounts.size,
        sidePanelButton: Boolean(sidePanelMount?.host?.isConnected),
      };
    },
    takeRequest(id) {
      const r = requests.get(id);
      if (!r || r.sent) return null;
      r.sent = true;
      return { requestId: r.requestId, dirs: r.dirs };
    },
    update(next) {
      if (next && typeof next === 'object') state = next;
      scan();
    },
    complete(id, result) {
      const r = requests.get(id);
      if (!r) return;
      requests.delete(id);
      r.onStateChange?.(false);
      if (result?.error) showNotice(result.error);
    },
    remove() {
      removed = true;
      observer.disconnect();
      clearInterval(timer);
      clearTimeout(scheduled);
      clearTimeout(noticeTimer);
      document.removeEventListener('pointerdown', rememberProjectTrigger, true);
      document.removeEventListener('contextmenu', rememberProjectTrigger, true);
      for (const m of projectMounts.values()) m.host.remove();
      projectMounts.clear();
      if (sidePanelMount) { sidePanelMount.host.remove(); sidePanelMount = null; }
      for (const el of document.querySelectorAll('[data-ag-terminal-menu="1"]')) el.remove();
      globalStyle.remove();
      noticeHost.remove();
      delete window[KEY];
    },
  };

  scan();
})();
