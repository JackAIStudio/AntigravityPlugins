(() => {
  const KEY = '__antigravityRevealFinderV1';
  const BINDING = '__antigravityRevealFinderRequestV1';
  const VERSION = '1.0.0';
  const BUILD = '1.0.0-2';
  if (window.top !== window || !['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  if (window[KEY]?.build === BUILD) return;
  window[KEY]?.remove();

  const REQUEST_TIMEOUT_MS = 5000;

  let state = { supported: true, message: '' };
  let removed = false;
  let menuSessionId = 0;
  let totalRevealed = 0;
  let totalOpened = 0;
  let totalCopied = 0;
  let lastPath = '';
  let lastAction = '';
  let fallbackCleanup = null;

  const pendingRequests = new Map();

  // Toast notice matching antigravity-copy-path / antigravity-terminal style.
  const noticeHost = document.createElement('ag-reveal-finder-notice');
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
    .detail {
      margin: 0;
      font: 12px/1.4 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      opacity: 0.78;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .detail[hidden] {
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
  const noticeDetail = document.createElement('p');
  noticeDetail.className = 'detail';
  noticeBody.append(noticeTitle, noticeDetail);
  const noticeClose = document.createElement('button');
  noticeClose.type = 'button';
  noticeClose.textContent = '×';
  noticeClose.setAttribute('aria-label', '关闭提示');
  let noticeTimer = 0;
  noticeClose.onclick = () => {
    noticeHost.style.display = 'none';
    clearTimeout(noticeTimer);
  };
  noticeBox.append(noticeBody, noticeClose);
  noticeShadow.append(noticeBox);

  function showNotice(title, detail = '', duration = 2800) {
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
    noticeTimer = setTimeout(() => {
      noticeHost.style.display = 'none';
    }, duration);
  }

  // Fallback Shadow DOM menu when window.electronNative.showContextMenu is unavailable.
  const menuHost = document.createElement('ag-reveal-finder-menu');
  menuHost.style.cssText = 'position:fixed;inset:0;z-index:2147483640;display:none;pointer-events:none';
  const menuShadow = menuHost.attachShadow({ mode: 'open' });
  const menuStyle = document.createElement('style');
  menuStyle.textContent = `
    :host {
      font: 13px/1.35 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
      color: var(--foreground, #1f1f1f);
    }
    .panel {
      position: fixed;
      min-width: 176px;
      max-width: 280px;
      padding: 5px;
      border-radius: 10px;
      background: var(--background, rgba(255, 255, 255, 0.96));
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18);
      pointer-events: auto;
      user-select: none;
      outline: none;
    }
    .item {
      display: flex;
      align-items: center;
      width: 100%;
      box-sizing: border-box;
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      padding: 6px 10px;
      border-radius: 6px;
      cursor: pointer;
    }
    .item:hover,
    .item:focus-visible {
      background: var(--secondary, color-mix(in srgb, currentColor 10%, transparent));
      outline: none;
    }
    .sep {
      height: 1px;
      margin: 4px 6px;
      background: color-mix(in srgb, currentColor 12%, transparent);
    }
  `;
  menuShadow.append(menuStyle);

  function closeFallbackMenu() {
    if (fallbackCleanup) {
      const fn = fallbackCleanup;
      fallbackCleanup = null;
      fn();
    }
    menuHost.style.display = 'none';
    while (menuShadow.children.length > 1) {
      menuShadow.lastChild.remove();
    }
  }

  function showFallbackMenu(items, clientX, clientY) {
    closeFallbackMenu();
    if (!document.body) return Promise.resolve(null);
    if (!menuHost.isConnected) document.body.append(menuHost);

    return new Promise(resolve => {
      let settled = false;
      const finish = chosenId => {
        if (settled) return;
        settled = true;
        closeFallbackMenu();
        resolve(chosenId || null);
      };

      const panel = document.createElement('div');
      panel.className = 'panel';
      panel.setAttribute('role', 'menu');
      panel.tabIndex = -1;

      const buttons = [];
      for (const entry of items) {
        if (entry.type === 'separator') {
          const sep = document.createElement('div');
          sep.className = 'sep';
          sep.setAttribute('role', 'separator');
          panel.append(sep);
          continue;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'item';
        btn.setAttribute('role', 'menuitem');
        btn.dataset.actionId = entry.id;
        btn.textContent = entry.label;
        btn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          finish(entry.id);
        });
        panel.append(btn);
        buttons.push(btn);
      }

      menuShadow.append(panel);
      menuHost.style.display = 'block';

      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const rect = panel.getBoundingClientRect();
      const width = rect.width || 184;
      const height = rect.height || (buttons.length * 32 + 16);
      const x = Math.max(8, Math.min(clientX, vw - width - 8));
      const y = Math.max(8, Math.min(clientY, vh - height - 8));
      panel.style.left = `${x}px`;
      panel.style.top = `${y}px`;

      const onOutsidePointer = e => {
        const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
        if (path.includes(panel)) return;
        finish(null);
      };
      const onKeyDown = e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(null);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          if (!buttons.length) return;
          e.preventDefault();
          const idx = buttons.indexOf(menuShadow.activeElement);
          const next = e.key === 'ArrowDown'
            ? (idx < 0 ? 0 : (idx + 1) % buttons.length)
            : (idx <= 0 ? buttons.length - 1 : idx - 1);
          buttons[next].focus();
        }
      };
      const onBlur = () => finish(null);

      document.addEventListener('pointerdown', onOutsidePointer, true);
      document.addEventListener('contextmenu', onOutsidePointer, true);
      document.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('blur', onBlur);
      window.addEventListener('resize', onBlur);

      fallbackCleanup = () => {
        document.removeEventListener('pointerdown', onOutsidePointer, true);
        document.removeEventListener('contextmenu', onOutsidePointer, true);
        document.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('resize', onBlur);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      };
    });
  }

  function makeUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
      const r = Math.floor(Math.random() * 16);
      const v = ch === 'x' ? r : ((r & 0x3) | 0x8);
      return v.toString(16);
    });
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

  function encodeFileUri(fsPath) {
    const clean = decodeLocalPath(fsPath);
    if (!clean) return '';
    if (clean === '/') return 'file:///';
    return `file://${clean.split('/').map(seg => encodeURIComponent(seg)).join('/')}`;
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

  function isSshRemote() {
    try {
      return window.sshRemote?.kind === 'ssh';
    } catch {
      return false;
    }
  }

  function isExcludedZone(element) {
    if (!element || typeof element.closest !== 'function') return true;
    if (element.closest('[data-sidebar-row-id], [data-testid^="conversation-row-"], [data-testid="project-header"], .group\\/header')) {
      return true;
    }
    if (element.closest('input, textarea')) return true;
    if (element.closest('[data-testid="media-modal-video"], [data-testid="image-strip-viewer-caption"]')) {
      return true;
    }
    const editable = element.closest('[contenteditable="true"]');
    if (editable && !element.closest('[data-uri]')) return true;
    return false;
  }

  function inferDirectoryHintFromPill(el) {
    if (!el) return null;
    let fiber = currentFiber(el);
    for (let i = 0; fiber && i < 10; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (p && typeof p.isDirectory === 'boolean') return p.isDirectory;
    }
    const iconSrc = el.querySelector?.('img')?.getAttribute?.('src') || '';
    if (iconSrc.includes('/folders/')) return true;
    if (iconSrc.includes('/files/')) return false;
    return null;
  }

  function resolveFromTreeItem(treeItem) {
    let fiber = currentFiber(treeItem);
    for (let i = 0; fiber && i < 14; i++, fiber = fiber.return) {
      const entry = fiber.memoizedProps?.entry;
      if (entry && typeof entry.uri === 'string') {
        const fsPath = decodeLocalPath(entry.uri);
        if (fsPath) {
          return {
            path: fsPath,
            uri: encodeFileUri(fsPath),
            source: 'treeitem',
            isDirectoryHint: entry.fileType === 2 ? true : entry.fileType === 1 ? false : null,
          };
        }
      }
    }
    return null;
  }

  function resolveFromChangedFileRow(row) {
    let fiber = currentFiber(row);
    for (let i = 0; fiber && i < 14; i++, fiber = fiber.return) {
      const uri = fiber.memoizedProps?.fileUri;
      if (typeof uri === 'string') {
        const fsPath = decodeLocalPath(uri);
        if (fsPath) {
          return {
            path: fsPath,
            uri: encodeFileUri(fsPath),
            source: 'changed-file-row',
            isDirectoryHint: false,
          };
        }
      }
    }
    return null;
  }

  function resolveFromImageStripTile(tile) {
    const candidates = [tile.querySelector?.('img'), tile].filter(Boolean);
    for (const node of candidates) {
      let fiber = currentFiber(node);
      for (let i = 0; fiber && i < 16; i++, fiber = fiber.return) {
        const img = fiber.memoizedProps?.image;
        if (!img || typeof img !== 'object') continue;
        const rawCandidates = [
          img.originalFilePath,
          img.resolution?.kind === 'readFile' ? img.resolution.src : '',
          img.itemSrc,
        ];
        for (const raw of rawCandidates) {
          const fsPath = decodeLocalPath(raw);
          if (fsPath) {
            return {
              path: fsPath,
              uri: encodeFileUri(fsPath),
              source: 'image-strip-tile',
              isDirectoryHint: false,
            };
          }
        }
      }
    }
    return null;
  }

  function resolveFromMediaAttachment(element) {
    let fiber = currentFiber(element);
    for (let i = 0; fiber && i < 20; i++, fiber = fiber.return) {
      const p = fiber.memoizedProps;
      if (!p || typeof p !== 'object') continue;
      if (p.mediaItem && typeof p.mediaItem === 'object') {
        for (const raw of [p.mediaItem.originalFilePath, p.mediaItem.uri]) {
          const fsPath = decodeLocalPath(raw);
          if (fsPath) {
            return {
              path: fsPath,
              uri: encodeFileUri(fsPath),
              source: 'media-attachment',
              isDirectoryHint: false,
            };
          }
        }
      }
      if (p.attachment && typeof p.attachment === 'object') {
        for (const raw of [p.attachment.filePath, p.attachment.path, p.attachment.uri]) {
          const fsPath = decodeLocalPath(raw);
          if (fsPath) {
            return {
              path: fsPath,
              uri: encodeFileUri(fsPath),
              source: 'composer-attachment',
              isDirectoryHint: false,
            };
          }
        }
      }
    }
    return null;
  }

  function resolveLocalFileTarget(rawTarget) {
    const element = rawTarget instanceof Element ? rawTarget : rawTarget?.parentElement || null;
    if (!element || isExcludedZone(element)) return null;

    // 1. [data-uri]: chat markdown pills (folder/image/text/video), tool step pills, @file pills, breadcrumbs.
    const uriEl = element.closest('[data-uri]');
    if (uriEl) {
      const rawUri = uriEl.getAttribute('data-uri') || '';
      const fsPath = decodeLocalPath(rawUri);
      if (!fsPath) return null;
      return {
        path: fsPath,
        uri: encodeFileUri(fsPath),
        source: 'data-uri',
        isDirectoryHint: inferDirectoryHintFromPill(uriEl),
      };
    }

    // 2. Native <a href="file://..."> links (never hijack web or internal /c/... links).
    const anchor = element.closest('a[href]');
    if (anchor) {
      const href = (anchor.getAttribute('href') || '').trim();
      if (!/^file:\/\//i.test(href)) return null;
      const fsPath = decodeLocalPath(href);
      if (!fsPath) return null;
      return {
        path: fsPath,
        uri: encodeFileUri(fsPath),
        source: 'anchor',
        isDirectoryHint: null,
      };
    }

    // 3. File Explorer / Directory View rows.
    const treeItem = element.closest('[role="treeitem"]');
    if (treeItem) {
      return resolveFromTreeItem(treeItem);
    }

    // 4. Review Changes file rows.
    const changedRow = element.closest('[data-testid="changed-file-row"]');
    if (changedRow) {
      return resolveFromChangedFileRow(changedRow);
    }

    // 5. Inline image strip thumbnails in chat messages.
    const imageTile = element.closest('[data-testid="image-strip-tile"]');
    if (imageTile) {
      return resolveFromImageStripTile(imageTile);
    }

    // 6. User-sent media attachments or composer attachment cards.
    if (element.closest('[data-testid="user-message-media-scroll"], [data-testid="chat-composer-attachment"]')) {
      return resolveFromMediaAttachment(element);
    }

    return null;
  }

  function getSelectedText() {
    try {
      const sel = window.getSelection?.();
      const text = sel ? sel.toString() : '';
      return text && text.trim() ? text : '';
    } catch {
      return '';
    }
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

  function buildContextMenuItems(selectedText) {
    const items = [
      { id: 'reveal', label: 'Reveal in Finder', type: 'normal' },
      { id: 'open', label: 'Open', type: 'normal' },
      { id: 'sep-1', type: 'separator' },
    ];
    if (selectedText) {
      items.push({ id: 'copy-selection', label: 'Copy', type: 'normal' });
    }
    items.push({ id: 'copy-path', label: 'Copy Path', type: 'normal' });
    return items;
  }

  function dispatchDaemonRequest(action, target) {
    const binding = window[BINDING];
    if (typeof binding !== 'function') {
      return Promise.resolve({ fallback: true, error: '后台服务未连接' });
    }
    const requestId = makeUuid();
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        resolve({ fallback: true, error: '后台响应超时' });
      }, REQUEST_TIMEOUT_MS);
      pendingRequests.set(requestId, {
        payload: { requestId, action, path: target.path, uri: target.uri },
        resolve,
        timer,
      });
      try {
        binding(requestId);
      } catch {
        clearTimeout(timer);
        pendingRequests.delete(requestId);
        resolve({ fallback: true, error: '无法发送后台请求' });
      }
    });
  }

  async function executeMenuAction(actionId, target, selectedText) {
    if (removed || !actionId) return;

    if (actionId === 'copy-selection') {
      const ok = await copyText(selectedText);
      if (ok) {
        totalCopied += 1;
        lastAction = 'copy-selection';
        showNotice('已复制选中文本');
      } else {
        showNotice('复制失败，请重试', '', 3200);
      }
      return;
    }

    if (actionId === 'copy-path') {
      const ok = await copyText(target.path);
      if (ok) {
        totalCopied += 1;
        lastPath = target.path;
        lastAction = 'copy-path';
        showNotice('已复制本机路径', target.path);
      } else {
        showNotice('复制路径失败，请重试', target.path, 3600);
      }
      return;
    }

    if (actionId === 'reveal' || actionId === 'open') {
      const res = await dispatchDaemonRequest(actionId, target);
      if (res?.ok) {
        if (actionId === 'reveal') totalRevealed += 1;
        else totalOpened += 1;
        lastPath = res.path || target.path;
        lastAction = actionId;
        return;
      }

      // If daemon binding was unavailable or timed out during reveal, fall back to Electron native API.
      if (res?.fallback && actionId === 'reveal' && typeof window.electronNative?.revealInFilePicker === 'function') {
        try {
          await window.electronNative.revealInFilePicker(target.uri);
          totalRevealed += 1;
          lastPath = target.path;
          lastAction = 'reveal-native-fallback';
          return;
        } catch {}
      }

      const heading = actionId === 'reveal' ? '无法在访达中显示' : '无法打开文件或文件夹';
      showNotice(heading, res?.error || target.path, 4200);
    }
  }

  function openMenu(items, clientX, clientY) {
    if (typeof window.electronNative?.showContextMenu === 'function') {
      return Promise.resolve(window.electronNative.showContextMenu(items)).catch(() =>
        showFallbackMenu(items, clientX, clientY),
      );
    }
    return showFallbackMenu(items, clientX, clientY);
  }

  function onContextMenu(event) {
    if (removed || !state.supported || isSshRemote()) return;
    const target = resolveLocalFileTarget(event.target);
    if (!target) return;

    const selectedText = getSelectedText();
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') {
      event.stopImmediatePropagation();
    }

    const sessionId = ++menuSessionId;
    const items = buildContextMenuItems(selectedText);
    void openMenu(items, event.clientX || 0, event.clientY || 0).then(actionId => {
      if (removed || sessionId !== menuSessionId || !actionId) return;
      return executeMenuAction(actionId, target, selectedText);
    });
  }

  document.addEventListener('contextmenu', onContextMenu, true);

  window[KEY] = {
    version: VERSION,
    build: BUILD,
    inspect() {
      return {
        version: VERSION,
        build: BUILD,
        supported: state.supported,
        sshRemote: isSshRemote(),
        nativeMenuAvailable: typeof window.electronNative?.showContextMenu === 'function',
        nativeRevealAvailable: typeof window.electronNative?.revealInFilePicker === 'function',
        bindingAvailable: typeof window[BINDING] === 'function',
        totalRevealed,
        totalOpened,
        totalCopied,
        lastAction,
        lastPath,
      };
    },
    update(next) {
      if (!next || typeof next !== 'object') return;
      state = {
        supported: next.supported !== false,
        message: typeof next.message === 'string' ? next.message : '',
      };
      if (!state.supported) closeFallbackMenu();
    },
    takeRequest(requestId) {
      const entry = pendingRequests.get(requestId);
      if (!entry || entry.taken) return null;
      entry.taken = true;
      return entry.payload;
    },
    complete(requestId, result) {
      const entry = pendingRequests.get(requestId);
      if (!entry) return;
      clearTimeout(entry.timer);
      pendingRequests.delete(requestId);
      entry.resolve(result || { ok: false, error: '未知错误' });
    },
    resolveTarget(element) {
      return resolveLocalFileTarget(element);
    },
    remove() {
      if (removed) return;
      removed = true;
      menuSessionId += 1;
      clearTimeout(noticeTimer);
      document.removeEventListener('contextmenu', onContextMenu, true);
      closeFallbackMenu();
      for (const entry of pendingRequests.values()) {
        clearTimeout(entry.timer);
        entry.resolve({ cancelled: true });
      }
      pendingRequests.clear();
      noticeHost.remove();
      menuHost.remove();
      if (window[KEY]?.build === BUILD) delete window[KEY];
    },
  };
})();
