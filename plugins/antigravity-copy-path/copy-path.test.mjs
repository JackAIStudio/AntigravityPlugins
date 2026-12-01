import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  decodeLocalPath,
  extractLocalPathsFromResources,
  formatPathsForClipboard,
  isSupported,
  isValidUuid,
  resolveConversationPathsFromState,
  resolveProjectPathsFromState,
} from './copy-path.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');

test('isSupported checks >= 2.32.0', () => {
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.36.0'), true);
  assert.equal(isSupported('2.36.0-beta.1'), true);
  assert.equal(isSupported('3.0.0'), true);
  assert.equal(isSupported(''), false);
  assert.equal(isSupported(null), false);
});

test('isValidUuid validates standard UUID strings', () => {
  assert.equal(isValidUuid('882b9325-e210-4aac-9320-f233e26c0fe0'), true);
  assert.equal(isValidUuid(' 882B9325-E210-4AAC-9320-F233E26C0FE0 '), true);
  assert.equal(isValidUuid('outside-of-project'), false);
  assert.equal(isValidUuid(''), false);
});

test('decodeLocalPath decodes file URIs, spaces, CJK, and rejects remote/internal paths', () => {
  assert.equal(decodeLocalPath('file:///Users/demo/Projects/AntigravityPlugins'), '/Users/demo/Projects/AntigravityPlugins');
  assert.equal(decodeLocalPath('file:///Users/demo/Projects/Demo%20Player/'), '/Users/demo/Projects/Demo Player');
  assert.equal(decodeLocalPath('file://localhost/Users/demo/%E9%A1%B9%E7%9B%AE/%E6%B5%8B%E8%AF%95'), '/Users/demo/项目/测试');
  assert.equal(decodeLocalPath('/Users/demo/Projects/demo-notes///'), '/Users/demo/Projects/demo-notes');
  assert.equal(decodeLocalPath('/'), '/');
  assert.equal(decodeLocalPath({ fsPath: '/Users/demo/Projects/ObjPath/' }), '/Users/demo/Projects/ObjPath');
  assert.equal(decodeLocalPath({ toString: () => 'file:///Users/demo/Projects/ToStringPath' }), '/Users/demo/Projects/ToStringPath');

  assert.equal(decodeLocalPath('file://remote-host/Users/demo/Projects/App'), '');
  assert.equal(decodeLocalPath('ssh://devbox/home/demo/repo'), '');
  assert.equal(decodeLocalPath('https://example.com/repo'), '');
  assert.equal(decodeLocalPath('file:///google/src/cloud/user/citc'), '');
  assert.equal(decodeLocalPath('/google/src/cloud/user/citc'), '');
  assert.equal(decodeLocalPath('relative/path'), '');
  assert.equal(decodeLocalPath('file:///Users/demo/%E0%A4%A'), '');
  assert.equal(decodeLocalPath('/Users/demo/bad\0path'), '');
});

test('extractLocalPathsFromResources extracts deduplicated folderUri and gitFolder paths', () => {
  const paths = extractLocalPathsFromResources([
    { type: { case: 'folderUri', value: 'file:///Users/demo/Projects/A' } },
    { type: { case: 'gitFolder', value: { folderUri: 'file:///Users/demo/Projects/B%20Repo' } } },
    { type: { case: 'folderUri', value: '/Users/demo/Projects/A/' } },
    { type: { case: 'remote', value: 'ssh://box/repo' } },
  ]);
  assert.deepEqual(paths, ['/Users/demo/Projects/A', '/Users/demo/Projects/B Repo']);
});

test('resolveProjectPathsFromState resolves from sidebarProjects or falls back to projectResources', () => {
  const sidebarProjects = [
    { id: 'proj-1', name: 'Plugins', folderUris: ['file:///Users/demo/Projects/AntigravityPlugins'] },
    { id: 'proj-cloud', name: 'CloudOnly', folderUris: [] },
  ];
  assert.deepEqual(
    resolveProjectPathsFromState({ projectIds: ['proj-1'], sidebarProjects }),
    ['/Users/demo/Projects/AntigravityPlugins'],
  );
  assert.deepEqual(
    resolveProjectPathsFromState({ projectIds: ['outside-of-project'], sidebarProjects }),
    [],
  );
  assert.deepEqual(
    resolveProjectPathsFromState({
      projectIds: ['proj-cloud'],
      sidebarProjects,
      projectResources: [{ type: { case: 'gitFolder', value: { folderUri: 'file:///Users/demo/Projects/Fallback' } } }],
    }),
    ['/Users/demo/Projects/Fallback'],
  );
});

test('resolveConversationPathsFromState handles workspaces, project fallback, and standalone conversations', () => {
  const cidWithWs = '4af56170-d161-4ec2-87e1-c28542126c96';
  const cidProjOnly = 'd15b8d2f-950d-4c86-9e61-28fee3f15519';
  const cidStandalone = 'ba07ea7c-88ee-4b35-a9cf-73ac3c9be28c';
  const cidGitRootOnly = '70df4f9a-fe26-4d07-9f5b-94ef03dfe79b';

  const sidebarProjects = [
    { id: 'proj-demo-player', name: 'Demo Player', folderUris: ['file:///Users/demo/Projects/Demo%20Player'] },
    { id: 'outside-of-project', name: 'Outside of Project', folderUris: [] },
  ];

  const summaries = {
    [cidWithWs]: {
      workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/demo/Projects/demo-notes' }],
      trajectoryMetadata: { projectId: 'proj-demo-notes' },
    },
    [cidProjOnly]: {
      workspaces: [],
      trajectoryMetadata: { projectId: 'proj-demo-player' },
    },
    [cidStandalone]: {
      workspaces: [],
      trajectoryMetadata: { projectId: 'outside-of-project' },
    },
    [cidGitRootOnly]: {
      workspaces: [{ workspaceFolderAbsoluteUri: '', gitRootAbsoluteUri: 'file:///Users/demo/Projects/GitOnly' }],
      trajectoryMetadata: { projectId: 'outside-of-project' },
    },
  };

  assert.deepEqual(
    resolveConversationPathsFromState({ cascadeId: cidWithWs, summaries, sidebarProjects }),
    ['/Users/demo/Projects/demo-notes'],
  );
  assert.deepEqual(
    resolveConversationPathsFromState({ cascadeId: cidProjOnly, summaries, sidebarProjects }),
    ['/Users/demo/Projects/Demo Player'],
  );
  assert.deepEqual(
    resolveConversationPathsFromState({ cascadeId: cidStandalone, summaries, sidebarProjects }),
    [],
  );
  assert.deepEqual(
    resolveConversationPathsFromState({ cascadeId: cidGitRootOnly, summaries, sidebarProjects }),
    ['/Users/demo/Projects/GitOnly'],
  );
  assert.equal(formatPathsForClipboard(['/a', '/b']), '/a\n/b');
  assert.equal(formatPathsForClipboard([]), '');
});

// Minimal DOM harness for client.js end-to-end menu mounting & clipboard behavior tests.
function createFakeDom({ storeState, projectResourcesById = {}, clipboardShouldFail = false }) {
  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.key = init.key || '';
      this.code = init.code || '';
      this.defaultPrevented = false;
      this.propagationStopped = false;
      this.target = null;
      this.currentTarget = null;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this.propagationStopped = true; }
  }

  function matchSingleSelector(el, sel) {
    sel = sel.trim();
    if (!sel) return false;
    if (sel.startsWith(':scope > ')) sel = sel.slice(9).trim();
    if (sel === '*') return true;
    const parts = sel.match(/(?:\[[^\]]+\]|\.[A-Za-z0-9_\\/-]+|[A-Za-z0-9_-]+)/g) || [];
    for (const part of parts) {
      if (part.startsWith('[')) {
        const m = part.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (!m) return false;
        const [, attr, expected] = m;
        if (!el.hasAttribute(attr)) return false;
        if (expected !== undefined && el.getAttribute(attr) !== expected) return false;
      } else if (part.startsWith('.')) {
        const cls = part.slice(1).replace(/\\/g, '');
        const list = (el.className || '').split(/\s+/).filter(Boolean);
        if (!list.includes(cls)) return false;
      } else {
        if (el.tagName.toLowerCase() !== part.toLowerCase()) return false;
      }
    }
    return parts.length > 0;
  }

  function matches(el, selector) {
    return selector.split(',').some(s => matchSingleSelector(el, s));
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.attributes = new Map();
      this.children = [];
      this.parentElement = null;
      this.style = { cssText: '', display: '' };
      this.dataset = new Proxy({}, {
        get: (_, prop) => this.attributes.get(`data-${String(prop).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`),
        set: (_, prop, val) => {
          this.attributes.set(`data-${String(prop).replace(/[A-Z]/g, m => `-${m.toLowerCase()}`)}`, String(val));
          return true;
        },
      });
      this.listeners = new Map();
      this.shadowRoot = null;
      this._textContent = '';
      this._innerHTML = '';
      this.value = '';
      this.hidden = false;
      this.title = '';
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === document.documentElement) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    get className() { return this.attributes.get('class') || ''; }
    set className(v) { this.attributes.set('class', String(v || '')); }
    get id() { return this.attributes.get('id') || ''; }
    set id(v) { this.attributes.set('id', String(v || '')); }
    get textContent() {
      if (this.children.length) return this.children.map(c => c.textContent).join('');
      return this._textContent;
    }
    set textContent(v) {
      this.children = [];
      this._textContent = String(v ?? '');
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
      this._innerHTML = String(v ?? '');
      if (this._innerHTML.trim().startsWith('<svg')) {
        this.children = [];
        const svg = new FakeElement('svg');
        svg.parentElement = this;
        this.children.push(svg);
      }
    }
    get firstElementChild() { return this.children[0] || null; }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) { this.attributes.delete(k); }
    attachShadow() {
      this.shadowRoot = new FakeElement('#shadow-root');
      return this.shadowRoot;
    }
    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue;
        if (node.parentElement) node.remove();
        node.parentElement = this;
        this.children.push(node);
      }
    }
    insertAdjacentElement(pos, node) {
      const parent = this.parentElement;
      if (!parent) return null;
      if (node.parentElement) node.remove();
      const idx = parent.children.indexOf(this);
      if (idx === -1) return null;
      node.parentElement = parent;
      if (pos === 'afterend') parent.children.splice(idx + 1, 0, node);
      else if (pos === 'beforebegin') parent.children.splice(idx, 0, node);
      return node;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx !== -1) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matches(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const results = [];
      const directOnly = selector.trim().startsWith(':scope > ');
      const walk = node => {
        for (const child of node.children) {
          if (matches(child, selector)) results.push(child);
          if (!directOnly) walk(child);
        }
      };
      walk(this);
      return results;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!this.listeners.has(key)) this.listeners.set(key, new Set());
      this.listeners.get(key).add(fn);
    }
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      this.listeners.get(key)?.delete(fn);
    }
    dispatchEvent(event) {
      event.target = event.target || this;
      const pathNodes = [];
      let cur = this;
      while (cur) { pathNodes.push(cur); cur = cur.parentElement; }
      for (let i = pathNodes.length - 1; i >= 0; i--) {
        if (event.propagationStopped) break;
        const n = pathNodes[i];
        event.currentTarget = n;
        for (const fn of [...(n.listeners.get(`${event.type}:true`) || [])]) fn(event);
      }
      for (let i = 0; i < pathNodes.length; i++) {
        if (event.propagationStopped) break;
        const n = pathNodes[i];
        event.currentTarget = n;
        for (const fn of [...(n.listeners.get(`${event.type}:false`) || [])]) fn(event);
        if (!event.bubbles) break;
      }
      return !event.defaultPrevented;
    }
    focus() {}
    select() {}
  }

  const documentElement = new FakeElement('html');
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  documentElement.append(head, body);

  const docListeners = new Map();
  const winListeners = new Map();
  const copiedValues = [];
  let execCopyValue = '';
  let escapeCount = 0;

  const store = { getState: () => storeState };
  const projectManagementService = {
    getProjectStateProvider(id) {
      const resources = projectResourcesById[id];
      return resources ? { getState: () => ({ project: { projectResources: { resources } } }) } : null;
    },
  };
  const rootFiber = {
    memoizedProps: { store, value: { core: { projectManagementService } } },
    return: null,
  };
  body.__reactFiber$test = rootFiber;

  const document = {
    documentElement,
    head,
    body,
    activeElement: body,
    createElement: tag => new FakeElement(tag),
    querySelector: sel => documentElement.querySelector(sel),
    querySelectorAll: sel => documentElement.querySelectorAll(sel),
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!docListeners.has(key)) docListeners.set(key, new Set());
      docListeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      docListeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    },
    dispatchEvent(event) {
      if (event.type === 'keydown' && event.key === 'Escape') escapeCount += 1;
      for (const fn of [...(docListeners.get(`${event.type}:true`) || [])]) fn(event);
      for (const fn of [...(docListeners.get(`${event.type}:false`) || [])]) fn(event);
      return !event.defaultPrevented;
    },
    execCommand(cmd) {
      if (cmd !== 'copy') return false;
      const ta = body.querySelector('textarea');
      if (!ta) return false;
      execCopyValue = ta.value;
      copiedValues.push(ta.value);
      return true;
    },
  };

  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; }
    observe() {}
    disconnect() {}
  }

  const windowObj = {
    location: { hostname: '127.0.0.1', origin: 'https://127.0.0.1:64084', pathname: '/' },
    document,
    Element: FakeElement,
    Event: FakeEvent,
    KeyboardEvent: FakeEvent,
    MutationObserver: FakeMutationObserver,
    navigator: {
      clipboard: {
        async writeText(text) {
          if (clipboardShouldFail) throw new Error('clipboard denied');
          copiedValues.push(text);
        },
      },
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!winListeners.has(key)) winListeners.set(key, new Set());
      winListeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      winListeners.get(`${type}:${Boolean(capture)}`)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of [...(winListeners.get(`${event.type}:true`) || [])]) fn(event);
      for (const fn of [...(winListeners.get(`${event.type}:false`) || [])]) fn(event);
      return !event.defaultPrevented;
    },
  };
  windowObj.top = windowObj;
  windowObj.window = windowObj;

  vm.runInNewContext(clientSource, {
    ...windowObj,
    window: windowObj,
    globalThis: windowObj,
    console,
    URL,
    Date,
    Set,
    Map,
  });

  return {
    window: windowObj,
    document,
    FakeElement,
    FakeEvent,
    rootFiber,
    copiedValues,
    getExecCopyValue: () => execCopyValue,
    getEscapeCount: () => escapeCount,
  };
}

test('client.js mounts project and conversation menus, copies decoded path, and hides standalone conversations', async () => {
  const cidPinnedWithProj = '4af56170-d161-4ec2-87e1-c28542126c96';
  const cidStandalone = 'ba07ea7c-88ee-4b35-a9cf-73ac3c9be28c';
  const cidProjFallback = 'd15b8d2f-950d-4c86-9e61-28fee3f15519';

  const env = createFakeDom({
    storeState: {
      sidebarProjects: {
        projects: [
          { id: 'proj-plugins', name: 'AntigravityPlugins', folderUris: ['file:///Users/demo/Projects/AntigravityPlugins'] },
          { id: 'proj-demo-player', name: 'Demo Player', folderUris: ['file:///Users/demo/Projects/Demo%20Player'] },
          { id: 'proj-cloud', name: 'CloudOnly', folderUris: [] },
        ],
      },
      trajectorySummaries: {
        summaries: {
          [cidPinnedWithProj]: {
            workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/demo/Projects/demo-notes' }],
            trajectoryMetadata: { projectId: 'proj-demo-notes' },
          },
          [cidStandalone]: {
            workspaces: [],
            trajectoryMetadata: { projectId: 'outside-of-project' },
          },
          [cidProjFallback]: {
            workspaces: [],
            trajectoryMetadata: { projectId: 'proj-demo-player' },
          },
        },
      },
    },
  });

  const api = env.window.__antigravityCopyPathV1;
  assert.ok(api);

  // 1. Project menu with local folder -> mounts Copy Folder Path directly below Copy Project Name.
  const projectMenu = env.document.createElement('div');
  projectMenu.setAttribute('role', 'menu');
  const copyProjItem = env.document.createElement('div');
  copyProjItem.setAttribute('role', 'menuitem');
  copyProjItem.setAttribute('data-testid', 'group-header-copy-item');
  copyProjItem.className = 'agy-overlay-item native-proj-item';
  copyProjItem.textContent = 'Copy Project Name';
  copyProjItem.__reactFiber$test = { memoizedProps: { projectId: 'proj-plugins' }, return: env.rootFiber };
  const settingsItem = env.document.createElement('div');
  settingsItem.setAttribute('data-testid', 'group-header-settings-item');
  settingsItem.textContent = 'Project Settings';
  projectMenu.append(copyProjItem, settingsItem);
  env.document.body.append(projectMenu);

  let info = api.inspect();
  assert.equal(info.projectMenuItems, 1);
  assert.equal(projectMenu.children[1].getAttribute('data-testid'), 'group-header-copy-folder-path-item');
  assert.equal(projectMenu.children[1].textContent, 'Copy Folder Path');
  assert.equal(projectMenu.children[1].title, '/Users/demo/Projects/AntigravityPlugins');

  projectMenu.children[1].dispatchEvent(new env.FakeEvent('click', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 15));
  assert.equal(env.copiedValues.at(-1), '/Users/demo/Projects/AntigravityPlugins');
  assert.ok(env.getEscapeCount() >= 1);

  // Cloud-only project switches menu -> removes injected item.
  copyProjItem.__reactFiber$test = { memoizedProps: { projectId: 'proj-cloud' }, return: env.rootFiber };
  info = api.inspect();
  assert.equal(info.projectMenuItems, 0);
  projectMenu.remove();

  // 2. Pinned conversation with local workspace -> root menu below Copy + Copy submenu item.
  const convoMenu = env.document.createElement('div');
  convoMenu.setAttribute('role', 'menu');
  const markRead = env.document.createElement('div');
  markRead.setAttribute('role', 'menuitem');
  markRead.setAttribute('data-testid', 'conversation-mark-read-menu-item');
  markRead.className = 'agy-overlay-item native-convo-item';
  markRead.textContent = 'Mark Unread';
  markRead.__reactFiber$test = { memoizedProps: { cascadeId: cidPinnedWithProj }, return: env.rootFiber };
  const copySubTrigger = env.document.createElement('div');
  copySubTrigger.setAttribute('role', 'menuitem');
  copySubTrigger.setAttribute('aria-haspopup', 'menu');
  copySubTrigger.className = 'agy-overlay-item justify-between';
  copySubTrigger.textContent = 'Copy';
  const splitSubTrigger = env.document.createElement('div');
  splitSubTrigger.setAttribute('role', 'menuitem');
  splitSubTrigger.setAttribute('aria-haspopup', 'menu');
  splitSubTrigger.textContent = 'Split';
  convoMenu.append(markRead, copySubTrigger, splitSubTrigger);
  env.document.body.append(convoMenu);

  const copySubmenu = env.document.createElement('div');
  copySubmenu.setAttribute('role', 'menu');
  const copyIdItem = env.document.createElement('div');
  copyIdItem.setAttribute('role', 'menuitem');
  copyIdItem.setAttribute('data-testid', 'conversation-copy-conversation-id');
  copyIdItem.className = 'agy-overlay-item native-sub-item';
  copyIdItem.textContent = 'Conversation ID';
  copyIdItem.__reactFiber$test = { memoizedProps: { cascadeId: cidPinnedWithProj }, return: env.rootFiber };
  const copyProjNameItem = env.document.createElement('div');
  copyProjNameItem.setAttribute('role', 'menuitem');
  copyProjNameItem.setAttribute('data-testid', 'conversation-copy-project-name');
  copyProjNameItem.className = 'agy-overlay-item native-sub-item';
  copyProjNameItem.textContent = 'Project Name';
  copySubmenu.append(copyIdItem, copyProjNameItem);
  env.document.body.append(copySubmenu);

  info = api.inspect();
  assert.equal(info.conversationRootItems, 1);
  assert.equal(info.conversationSubmenuItems, 1);
  assert.equal(convoMenu.children[2].getAttribute('data-testid'), 'conversation-copy-folder-path-item');
  assert.equal(convoMenu.children[2].className, 'agy-overlay-item native-convo-item');
  assert.equal(convoMenu.children[2].textContent, 'Copy Folder Path');
  assert.equal(copySubmenu.children[2].getAttribute('data-testid'), 'conversation-copy-folder-path');
  assert.equal(copySubmenu.children[2].textContent, 'Folder Path');
  assert.equal(copySubmenu.children[2].children.length, 1);

  copySubmenu.children[2].dispatchEvent(new env.FakeEvent('click', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 15));
  assert.equal(env.copiedValues.at(-1), '/Users/demo/Projects/demo-notes');

  // 3. Conversation whose workspaces is empty but project has encoded path -> falls back to project path.
  markRead.__reactFiber$test = { memoizedProps: { cascadeId: cidProjFallback }, return: env.rootFiber };
  copyIdItem.__reactFiber$test = { memoizedProps: { cascadeId: cidProjFallback }, return: env.rootFiber };
  info = api.inspect();
  assert.equal(info.conversationRootItems, 1);
  assert.equal(convoMenu.children[2].title, '/Users/demo/Projects/Demo Player');
  convoMenu.children[2].dispatchEvent(new env.FakeEvent('click', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 15));
  assert.equal(env.copiedValues.at(-1), '/Users/demo/Projects/Demo Player');

  // 4. Standalone conversation (no local folder) -> both root item and submenu item hidden/removed.
  markRead.__reactFiber$test = { memoizedProps: { cascadeId: cidStandalone }, return: env.rootFiber };
  copyIdItem.__reactFiber$test = { memoizedProps: { cascadeId: cidStandalone }, return: env.rootFiber };
  info = api.inspect();
  assert.equal(info.conversationRootItems, 0);
  assert.equal(info.conversationSubmenuItems, 0);

  // 5. remove() cleans up everything.
  api.remove();
  assert.equal(env.window.__antigravityCopyPathV1, undefined);
  assert.equal(env.document.querySelectorAll('[data-ag-copy-path-menu]').length, 0);
});

test('client.js falls back to execCommand copy when navigator.clipboard fails', async () => {
  const env = createFakeDom({
    clipboardShouldFail: true,
    storeState: {
      sidebarProjects: {
        projects: [
          { id: 'proj-fallback', name: 'Fallback', folderUris: ['file:///Users/demo/Projects/Fallback%20Dir'] },
        ],
      },
      trajectorySummaries: { summaries: {} },
    },
  });

  const projectMenu = env.document.createElement('div');
  projectMenu.setAttribute('role', 'menu');
  const copyProjItem = env.document.createElement('div');
  copyProjItem.setAttribute('data-testid', 'group-header-copy-item');
  copyProjItem.__reactFiber$test = { memoizedProps: { projectId: 'proj-fallback' }, return: env.rootFiber };
  projectMenu.append(copyProjItem);
  env.document.body.append(projectMenu);

  env.window.__antigravityCopyPathV1.inspect();
  projectMenu.children[1].dispatchEvent(new env.FakeEvent('click', { bubbles: true, cancelable: true }));
  await new Promise(r => setTimeout(r, 15));
  assert.equal(env.getExecCopyValue(), '/Users/demo/Projects/Fallback Dir');
  env.window.__antigravityCopyPathV1.remove();
});
