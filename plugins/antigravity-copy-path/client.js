(() => {
  const KEY = '__antigravityCopyPathV1';
  const VERSION = '1.0.0';
  const BUILD = '1.0.0-3';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.build === BUILD) return;
  window[KEY]?.remove();

  const STYLE_ID = 'ag-copy-path-global-style-v1';
  const MENU_ATTR = 'data-ag-copy-path-menu';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const CONTEXT_TTL_MS = 15000;

  let state = { supported: true, message: '' };
  let removed = false;
  let scheduled = 0;
  let lastProjectContext = null;
  let lastConversationContext = null;
  let totalCopied = 0;
  let lastCopiedPath = '';

  const folderCopyIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.7a2 2 0 0 1 1.5.68l1.1 1.24a2 2 0 0 0 1.5.68H18a2.5 2.5 0 0 1 2.5 2.5v7.4A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5Z"/><path d="M9.5 13.5h5"/><path d="M12 11v5"/></svg>';
  const folderPathIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h3.7a2 2 0 0 1 1.5.68l1.1 1.24a2 2 0 0 0 1.5.68H18a2.5 2.5 0 0 1 2.5 2.5v7.4A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5Z"/><path d="m10 15.5 4-4"/><path d="M11.2 11.5H14v2.8"/></svg>';

  const globalStyle = document.createElement('style');
  globalStyle.id = STYLE_ID;
  globalStyle.textContent = `
    [${MENU_ATTR}]:hover,
    [${MENU_ATTR}]:focus-visible {
      background-color: var(--secondary, color-mix(in srgb, currentColor 8%, transparent)) !important;
      color: var(--foreground, inherit) !important;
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
  `;

  function ensureGlobalStyle() {
    if (!globalStyle.isConnected && document.head) document.head.append(globalStyle);
  }

  // Toast notice showing copied path or copy failure.
  const noticeHost = document.createElement('ag-copy-path-notice');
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
    .body {
      min-width: 0;
      flex: 1 1 auto;
    }
    .title {
      margin: 0 0 2px;
      font-weight: 550;
      font-size: 12.5px;
    }
    .path {
      margin: 0;
      font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      opacity: 0.78;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .path[hidden] {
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
  `;
  noticeShadow.append(noticeStyle);
  const noticeBox = document.createElement('div');
  noticeBox.className = 'box';
  noticeBox.setAttribute('role', 'status');
  const noticeBody = document.createElement('div');
  noticeBody.className = 'body';
  const noticeTitle = document.createElement('p');
  noticeTitle.className = 'title';
  const noticePath = document.createElement('p');
  noticePath.className = 'path';
  noticeBody.append(noticeTitle, noticePath);
  const noticeClose = document.createElement('button');
  noticeClose.type = 'button';
  noticeClose.textContent = '×';
  noticeClose.setAttribute('aria-label', '关闭路径复制提示');
  let noticeTimer = 0;
  noticeClose.onclick = () => {
    noticeHost.style.display = 'none';
    clearTimeout(noticeTimer);
  };
  noticeBox.append(noticeBody, noticeClose);
  noticeShadow.append(noticeBox);

  function showNotice(title, detail = '', duration = 2600) {
    if (removed || !title) return;
    if (!noticeHost.isConnected && document.body) document.body.append(noticeHost);
    noticeTitle.textContent = title;
    if (detail) {
      noticePath.textContent = detail;
      noticePath.hidden = false;
    } else {
      noticePath.textContent = '';
      noticePath.hidden = true;
    }
    noticeHost.style.display = 'block';
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeHost.style.display = 'none';
    }, duration);
  }

  function isValidUuid(value) {
    return typeof value === 'string' && UUID_RE.test(value.trim());
  }

  function trimTrailingSlashes(fsPath) {
    if (fsPath === '/') return '/';
    return fsPath.replace(/\/+$/, '') || '/';
  }

  function decodeLocalPath(raw) {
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
    if (!s || s.includes('\0')) return '';

    if (/^file:\/\//i.test(s)) {
      try {
        const url = new URL(s);
        if (url.protocol !== 'file:') return '';
        if (url.hostname && url.hostname.toLowerCase() !== 'localhost') return '';
        const decoded = decodeURIComponent(url.pathname);
        if (!decoded || !decoded.startsWith('/') || decoded.includes('\0')) return '';
        const normalized = trimTrailingSlashes(decoded);
        return normalized.startsWith('/google/src/') ? '' : normalized;
      } catch {
        return '';
      }
    }

    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return '';
    if (!s.startsWith('/')) return '';
    const normalized = trimTrailingSlashes(s);
    return normalized.startsWith('/google/src/') ? '' : normalized;
  }

  function extractLocalPathsFromResources(resources) {
    const out = [];
    if (!Array.isArray(resources)) return out;
    for (const r of resources) {
      const c = r?.type?.case;
      const raw = c === 'folderUri' ? r.type.value : c === 'gitFolder' ? r.type.value?.folderUri : '';
      const decoded = decodeLocalPath(raw);
      if (decoded && !out.includes(decoded)) out.push(decoded);
    }
    return out;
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

  function inspectReactTree(element) {
    let fiber = currentFiber(element);
    let projectId = '';
    let brandedProjectId = '';
    let cascadeId = '';
    let store = null;
    let projectManagementService = null;

    for (let i = 0; fiber && i < 600; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (!projectId && typeof p.projectId === 'string' && p.projectId && p.projectId !== 'outside-of-project') {
        projectId = p.projectId;
      }
      if (!brandedProjectId && typeof p.brandedProjectId === 'string' && p.brandedProjectId && p.brandedProjectId !== 'outside-of-project') {
        brandedProjectId = p.brandedProjectId;
      }
      if (!cascadeId && isValidUuid(p.cascadeId)) {
        cascadeId = p.cascadeId.trim();
      }
      if (!store) {
        const candidate = p.store?.getState ? p.store : p.value?.store?.getState ? p.value.store : null;
        if (candidate) store = candidate;
      }
      if (!projectManagementService) {
        const core = p.value?.core || p.services?.core || p.core || null;
        const candidate = core?.projectManagementService || p.value?.projectManagementService || p.services?.projectManagementService || p.projectManagementService || null;
        if (candidate && typeof candidate.getProjectStateProvider === 'function') projectManagementService = candidate;
      }
      if (projectId && brandedProjectId && cascadeId && store && projectManagementService) break;
    }

    return { projectId, brandedProjectId, cascadeId, store, projectManagementService };
  }

  function findSharedServices(anchor) {
    const candidates = [
      anchor,
      document.querySelector('[data-sidebar-row-id]'),
      document.querySelector('[data-testid="project-header"]'),
      document.body,
    ];
    let store = null;
    let projectManagementService = null;
    for (const el of candidates) {
      if (!el) continue;
      const info = inspectReactTree(el);
      if (!store && info.store) store = info.store;
      if (!projectManagementService && info.projectManagementService) {
        projectManagementService = info.projectManagementService;
      }
      if (store && projectManagementService) break;
    }
    return { store, projectManagementService };
  }

  function resolveProjectPathsByIds(ids, store, projectManagementService) {
    const cleanIds = [...new Set(
      (Array.isArray(ids) ? ids : [ids])
        .map(id => (typeof id === 'string' ? id.trim() : ''))
        .filter(id => id && id !== 'outside-of-project'),
    )];
    if (!cleanIds.length) return [];

    const paths = [];
    const add = raw => {
      const decoded = decodeLocalPath(raw);
      if (decoded && !paths.includes(decoded)) paths.push(decoded);
    };

    try {
      const projects = store?.getState?.()?.sidebarProjects?.projects;
      if (Array.isArray(projects)) {
        for (const id of cleanIds) {
          const match = projects.find(p => p?.id === id);
          if (Array.isArray(match?.folderUris)) {
            for (const uri of match.folderUris) add(uri);
          }
        }
      }
    } catch {}

    if (!paths.length && projectManagementService) {
      for (const id of cleanIds) {
        try {
          const project = projectManagementService.getProjectStateProvider(id)?.getState?.()?.project;
          for (const p of extractLocalPathsFromResources(project?.projectResources?.resources)) add(p);
          if (paths.length) break;
        } catch {}
      }
    }

    return paths;
  }

  function resolveProjectInfo(element) {
    const info = inspectReactTree(element);
    const ids = [info.brandedProjectId, info.projectId].filter(Boolean);
    if (!ids.length) return null;

    const services = info.store && info.projectManagementService ? info : findSharedServices(element);
    const store = info.store || services.store;
    const projectManagementService = info.projectManagementService || services.projectManagementService;
    const paths = resolveProjectPathsByIds(ids, store, projectManagementService);
    return { projectId: info.projectId || info.brandedProjectId, paths };
  }

  function resolveConversationPaths(cascadeId, anchor) {
    const cid = typeof cascadeId === 'string' ? cascadeId.trim() : '';
    if (!isValidUuid(cid)) return [];

    const { store, projectManagementService } = findSharedServices(anchor);
    let summary = null;
    try {
      const traj = store?.getState?.()?.trajectorySummaries;
      summary = traj?.summaries?.[cid] || traj?.externalSummaries?.[cid] || null;
    } catch {}
    if (!summary || typeof summary !== 'object') return [];

    const paths = [];
    const add = raw => {
      const decoded = decodeLocalPath(raw);
      if (decoded && !paths.includes(decoded)) paths.push(decoded);
    };

    const addWorkspaceList = list => {
      if (!Array.isArray(list)) return;
      for (const ws of list) {
        const folder = decodeLocalPath(ws?.workspaceFolderAbsoluteUri);
        if (folder) add(folder);
        else add(ws?.gitRootAbsoluteUri);
      }
    };

    addWorkspaceList(summary.workspaces);
    addWorkspaceList(summary.trajectoryMetadata?.workspaces);

    if (Array.isArray(summary.trajectoryMetadata?.workspaceUris)) {
      for (const uri of summary.trajectoryMetadata.workspaceUris) add(uri);
    }

    if (!paths.length) {
      const pid = typeof summary.trajectoryMetadata?.projectId === 'string'
        ? summary.trajectoryMetadata.projectId.trim()
        : '';
      if (pid && pid !== 'outside-of-project') {
        for (const p of resolveProjectPathsByIds([pid], store, projectManagementService)) add(p);
      }
    }

    return paths;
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

  function findOpenProjectOptionsButton() {
    for (const b of document.querySelectorAll('button[aria-label="Project options"]')) {
      if (isTriggerOpen(b)) return b;
    }
    return null;
  }

  function findOpenConversationKebab() {
    for (const b of document.querySelectorAll('button[data-testid="conversation-kebab"]')) {
      if (isTriggerOpen(b)) return b;
    }
    return null;
  }

  function extractCascadeIdFromRow(row) {
    if (!row) return '';
    const cid = (row.getAttribute('data-sidebar-row-id') || row.getAttribute('data-cascade-id') || '').trim();
    return isValidUuid(cid) ? cid : '';
  }

  function resolveMenuProjectInfo(anchor) {
    const direct = resolveProjectInfo(anchor);
    if (direct?.projectId) return direct;

    const openBtn = findOpenProjectOptionsButton();
    if (openBtn) {
      const fromBtn = resolveProjectInfo(openBtn);
      if (fromBtn?.projectId) return fromBtn;
    }

    if (lastProjectContext && Date.now() - lastProjectContext.at < CONTEXT_TTL_MS) {
      const { store, projectManagementService } = findSharedServices(anchor);
      const freshPaths = resolveProjectPathsByIds([lastProjectContext.projectId], store, projectManagementService);
      return {
        projectId: lastProjectContext.projectId,
        paths: freshPaths.length ? freshPaths : lastProjectContext.paths,
      };
    }

    return null;
  }

  function resolveMenuConversationInfo(anchor) {
    const direct = inspectReactTree(anchor);
    if (isValidUuid(direct.cascadeId)) {
      return {
        cascadeId: direct.cascadeId,
        paths: resolveConversationPaths(direct.cascadeId, anchor),
      };
    }

    const openKebab = findOpenConversationKebab();
    if (openKebab) {
      const row = openKebab.closest('[data-sidebar-row-id], [data-cascade-id]');
      const cid = extractCascadeIdFromRow(row) || inspectReactTree(openKebab).cascadeId;
      if (isValidUuid(cid)) {
        return {
          cascadeId: cid,
          paths: resolveConversationPaths(cid, openKebab),
        };
      }
    }

    if (lastConversationContext && Date.now() - lastConversationContext.at < CONTEXT_TTL_MS) {
      const cid = lastConversationContext.cascadeId;
      if (isValidUuid(cid)) {
        return {
          cascadeId: cid,
          paths: resolveConversationPaths(cid, anchor),
        };
      }
    }

    return null;
  }

  async function copyText(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}

    let textarea = null;
    try {
      textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
      document.body.append(textarea);
      textarea.focus();
      textarea.select();
      return Boolean(document.execCommand && document.execCommand('copy'));
    } catch {
      return false;
    } finally {
      textarea?.remove();
    }
  }

  function closeMenus(anchor) {
    const target = anchor?.closest?.('[role="menu"],[data-testid="context-menu-popup"],[data-testid="context-menu-submenu-popup"]')
      || document.activeElement
      || document;
    const escapeInit = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true };
    try { target.dispatchEvent(new KeyboardEvent('keydown', escapeInit)); } catch {}
    try { document.dispatchEvent(new KeyboardEvent('keydown', escapeInit)); } catch {}
    try { window.dispatchEvent(new KeyboardEvent('keydown', escapeInit)); } catch {}
  }

  async function handleCopyPaths(paths, anchor) {
    if (removed) return;
    if (!state.supported) {
      showNotice('当前 Antigravity 版本暂不支持路径复制插件', state.message || '', 4000);
      return;
    }
    if (!Array.isArray(paths) || !paths.length) {
      showNotice('未找到对应的本机文件夹路径', '', 3200);
      return;
    }

    const text = paths.join('\n');
    const ok = await copyText(text);
    closeMenus(anchor);
    if (ok) {
      totalCopied += 1;
      lastCopiedPath = text;
      const heading = paths.length > 1 ? `已复制 ${paths.length} 个文件夹路径` : '已复制文件夹路径';
      showNotice(heading, text);
    } else {
      showNotice('复制路径失败，请重试', text, 4000);
    }
  }

  function buildMenuItem({
    templateItem,
    labelText,
    testId,
    kind,
    withIcon,
    iconSvg,
    targetKey,
    paths,
    getLatestPaths,
  }) {
    const item = document.createElement('div');
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '-1');
    item.setAttribute('data-testid', testId);
    item.setAttribute(MENU_ATTR, kind);
    item.dataset.agCopyPathTarget = targetKey;
    item.dataset.agCopyPathValue = paths.join('\n');
    item.className = templateItem.className;
    item.title = paths.join('\n');

    if (withIcon) {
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
      const latest = getLatestPaths();
      const chosen = latest?.length ? latest : paths;
      void handleCopyPaths(chosen, templateItem);
    };

    item.addEventListener('pointerdown', e => e.stopPropagation());
    item.addEventListener('mousedown', e => e.stopPropagation());
    item.addEventListener('click', trigger);
    item.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') trigger(event);
    });

    return item;
  }

  function syncMenuItem({
    parent,
    insertAfter,
    insertBefore,
    kind,
    targetKey,
    paths,
    create,
  }) {
    const existing = parent.querySelector(`:scope > [${MENU_ATTR}="${kind}"]`)
      || parent.querySelector(`[${MENU_ATTR}="${kind}"]`);
    const pathText = Array.isArray(paths) ? paths.join('\n') : '';

    if (!pathText) {
      if (existing) existing.remove();
      return;
    }

    if (existing) {
      if (existing.dataset.agCopyPathTarget === targetKey && existing.dataset.agCopyPathValue === pathText) {
        return;
      }
      existing.remove();
    }

    const item = create();
    if (insertAfter && insertAfter.parentElement === parent) {
      insertAfter.insertAdjacentElement('afterend', item);
    } else if (insertBefore && insertBefore.parentElement === parent) {
      insertBefore.insertAdjacentElement('beforebegin', item);
    } else {
      parent.append(item);
    }
  }

  function mountProjectMenuItems() {
    const anchors = new Set();
    for (const el of document.querySelectorAll('[data-testid="group-header-copy-item"]')) {
      anchors.add(el);
    }
    for (const el of document.querySelectorAll('[data-testid="group-header-reveal-item"]')) {
      const parent = el.parentElement;
      if (parent && !parent.querySelector('[data-testid="group-header-copy-item"]')) {
        anchors.add(el);
      }
    }

    for (const anchor of anchors) {
      const parent = anchor.parentElement;
      if (!parent) continue;
      const info = resolveMenuProjectInfo(anchor);
      const isCopyItem = anchor.getAttribute('data-testid') === 'group-header-copy-item';

      syncMenuItem({
        parent,
        insertAfter: isCopyItem ? anchor : null,
        insertBefore: isCopyItem ? null : anchor,
        kind: 'project',
        targetKey: info?.projectId || '',
        paths: info?.paths || [],
        create: () => buildMenuItem({
          templateItem: anchor,
          labelText: 'Copy Folder Path',
          testId: 'group-header-copy-folder-path-item',
          kind: 'project',
          withIcon: true,
          iconSvg: folderCopyIcon,
          targetKey: info.projectId,
          paths: info.paths,
          getLatestPaths: () => resolveMenuProjectInfo(anchor)?.paths || info.paths,
        }),
      });
    }
  }

  function findCopySubmenuTrigger(menuRoot) {
    const items = menuRoot.querySelectorAll('[role="menuitem"]');
    for (const el of items) {
      if (el.hasAttribute(MENU_ATTR)) continue;
      const hasPopup = el.getAttribute('aria-haspopup') === 'menu' || el.hasAttribute('aria-expanded');
      if (!hasPopup) continue;
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text === 'Copy') return el;
    }
    for (const el of items) {
      if (el.hasAttribute(MENU_ATTR)) continue;
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text === 'Copy') return el;
    }
    return null;
  }

  function mountConversationRootMenuItems() {
    const menus = new Set();
    const markers = document.querySelectorAll(
      '[data-testid="conversation-mark-read-menu-item"], [data-testid="conversation-rename-menu-item"], [data-testid="conversation-pin-menu-item"]',
    );
    for (const marker of markers) {
      const menu = marker.closest('[role="menu"], [data-testid="context-menu-popup"]') || marker.parentElement;
      if (menu) menus.add(menu);
    }

    for (const menu of menus) {
      const templateItem = menu.querySelector('[data-testid="conversation-mark-read-menu-item"]')
        || menu.querySelector('[data-testid="conversation-rename-menu-item"]')
        || menu.querySelector('[data-testid="conversation-pin-menu-item"]');
      if (!templateItem || !templateItem.parentElement) continue;

      const copyTrigger = findCopySubmenuTrigger(menu);
      const container = (copyTrigger && copyTrigger.parentElement) || templateItem.parentElement;
      const info = resolveMenuConversationInfo(templateItem);

      syncMenuItem({
        parent: container,
        insertAfter: copyTrigger || templateItem,
        insertBefore: null,
        kind: 'conversation-root',
        targetKey: info?.cascadeId || '',
        paths: info?.paths || [],
        create: () => buildMenuItem({
          templateItem,
          labelText: 'Copy Folder Path',
          testId: 'conversation-copy-folder-path-item',
          kind: 'conversation-root',
          withIcon: true,
          iconSvg: folderPathIcon,
          targetKey: info.cascadeId,
          paths: info.paths,
          getLatestPaths: () => resolveMenuConversationInfo(templateItem)?.paths || info.paths,
        }),
      });
    }
  }

  function mountConversationCopySubmenuItems() {
    const submenus = new Set();
    for (const item of document.querySelectorAll('[data-testid="conversation-copy-conversation-id"]')) {
      const menu = item.closest('[role="menu"], [data-testid="context-menu-submenu-popup"]') || item.parentElement;
      if (menu) submenus.add(menu);
    }

    for (const submenu of submenus) {
      const idItem = submenu.querySelector('[data-testid="conversation-copy-conversation-id"]');
      if (!idItem || !idItem.parentElement) continue;

      const parent = idItem.parentElement;
      const nativeCopyItems = [...parent.children].filter(
        el => !el.hasAttribute(MENU_ATTR) && (el.getAttribute('data-testid') || '').startsWith('conversation-copy-'),
      );
      const lastNativeItem = nativeCopyItems.at(-1) || idItem;
      const info = resolveMenuConversationInfo(idItem);

      syncMenuItem({
        parent,
        insertAfter: lastNativeItem,
        insertBefore: null,
        kind: 'conversation-submenu',
        targetKey: info?.cascadeId || '',
        paths: info?.paths || [],
        create: () => buildMenuItem({
          templateItem: idItem,
          labelText: 'Folder Path',
          testId: 'conversation-copy-folder-path',
          kind: 'conversation-submenu',
          withIcon: false,
          iconSvg: '',
          targetKey: info.cascadeId,
          paths: info.paths,
          getLatestPaths: () => resolveMenuConversationInfo(idItem)?.paths || info.paths,
        }),
      });
    }
  }

  function rememberTriggerContext(event) {
    if (removed) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const projectHeader = target.closest('.group\\/header');
    if (projectHeader) {
      const anchor = projectHeader.querySelector('button[aria-label="Project options"]')
        || projectHeader.querySelector('[data-testid="project-header"]');
      if (anchor) {
        const info = resolveProjectInfo(anchor);
        if (info?.projectId) {
          lastProjectContext = { ...info, at: Date.now() };
        }
      }
    }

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
    if (!state.supported) {
      for (const el of document.querySelectorAll(`[${MENU_ATTR}]`)) el.remove();
      return;
    }
    mountProjectMenuItems();
    mountConversationRootMenuItems();
    mountConversationCopySubmenuItems();
  }

  function schedule() {
    if (!scheduled && !removed) {
      scheduled = setTimeout(() => {
        scheduled = 0;
        scan();
      }, 40);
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
        projectMenuItems: document.querySelectorAll(`[${MENU_ATTR}="project"]`).length,
        conversationRootItems: document.querySelectorAll(`[${MENU_ATTR}="conversation-root"]`).length,
        conversationSubmenuItems: document.querySelectorAll(`[${MENU_ATTR}="conversation-submenu"]`).length,
        totalCopied,
        lastCopiedPath,
      };
    },
    update(next) {
      if (next && typeof next === 'object') state = next;
      scan();
    },
    resolveProjectPaths(element) {
      return resolveProjectInfo(element)?.paths || [];
    },
    resolveConversationPaths(cascadeId) {
      return resolveConversationPaths(cascadeId, document.body);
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
      for (const el of document.querySelectorAll(`[${MENU_ATTR}]`)) el.remove();
      globalStyle.remove();
      noticeHost.remove();
      delete window[KEY];
    },
  };

  scan();
})();
