import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  decodeLocalPath,
  encodeFileUri,
  isSupported,
  isValidUuid,
  revealOrOpenPath,
  validateLocalPath,
} from './reveal-finder.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');

test('isSupported checks >= 2.32.0', () => {
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.36.0'), true);
  assert.equal(isSupported('2.36.0-beta.1'), true);
  assert.equal(isSupported(''), false);
  assert.equal(isSupported(null), false);
});

test('isValidUuid validates standard UUIDs', () => {
  assert.equal(isValidUuid('908f67ff-7222-4bf6-8566-c1ebc8b51638'), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid(''), false);
});

test('decodeLocalPath decodes file URIs with CJK, spaces, anchors, and rejects non-local URIs', () => {
  assert.equal(
    decodeLocalPath('file:///Users/jkw/Downloads/AI%E8%8E%B7%E5%AE%A2%E5%9B%BE%E6%96%87%E5%8D%A1%E7%89%87_20261130'),
    '/Users/jkw/Downloads/AI获客图文卡片_20261130',
  );
  assert.equal(
    decodeLocalPath('file:///Users/jkw/Downloads/my%20video.mov#L10-L20'),
    '/Users/jkw/Downloads/my video.mov',
  );
  assert.equal(
    decodeLocalPath('file://localhost/Users/jkw/Downloads/%E9%85%8D%E6%96%87.txt?raw=1'),
    '/Users/jkw/Downloads/配文.txt',
  );
  assert.equal(
    decodeLocalPath('file:///Users/jkw/foo%231.txt'),
    '/Users/jkw/foo#1.txt',
  );
  assert.equal(decodeLocalPath('/Users/jkw/Downloads/folder///'), '/Users/jkw/Downloads/folder');
  assert.equal(decodeLocalPath('/'), '/');

  assert.equal(decodeLocalPath('https://example.com/a.jpg'), '');
  assert.equal(decodeLocalPath('conversation://908f67ff-7222-4bf6-8566-c1ebc8b51638'), '');
  assert.equal(decodeLocalPath('sidecar://preview'), '');
  assert.equal(decodeLocalPath('file://remote-host/Users/jkw/a.txt'), '');
  assert.equal(decodeLocalPath('file:///google/src/cloud/user/citc'), '');
  assert.equal(decodeLocalPath('/google/src/cloud/user/citc'), '');
  assert.equal(decodeLocalPath('relative/path.txt'), '');
  assert.equal(decodeLocalPath('/bad\0path'), '');
});

test('encodeFileUri produces round-trippable file URIs', () => {
  const original = '/Users/jkw/Downloads/AI获客图文卡片_20261130/01_封面 1#a.jpg';
  const uri = encodeFileUri(original);
  assert.equal(uri.startsWith('file:///Users/jkw/Downloads/'), true);
  assert.equal(decodeLocalPath(uri), original);
  assert.equal(encodeFileUri('/'), 'file:///');
  assert.equal(encodeFileUri('https://example.com'), '');
});

test('validateLocalPath and revealOrOpenPath handle files, folders, anchors, and missing paths', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-reveal-test-'));
  const subDir = path.join(tmpRoot, '小红书 零竞品安全版');
  const imgFile = path.join(subDir, '01_封面.jpg');
  const txtFile = path.join(subDir, '配文与标题.txt');
  const movFile = path.join(subDir, '成片 demo.mov');
  fs.mkdirSync(subDir, { recursive: true });
  fs.writeFileSync(imgFile, 'jpg');
  fs.writeFileSync(txtFile, 'txt');
  fs.writeFileSync(movFile, 'mov');

  try {
    const dirInfo = validateLocalPath(encodeFileUri(subDir));
    assert.deepEqual(dirInfo, { path: subDir, isDirectory: true, isSymbolicLink: false });

    const imgInfo = validateLocalPath(encodeFileUri(imgFile));
    assert.deepEqual(imgInfo, { path: imgFile, isDirectory: false, isSymbolicLink: false });

    const anchoredInfo = validateLocalPath(`${txtFile}#L1-L5`);
    assert.deepEqual(anchoredInfo, { path: txtFile, isDirectory: false, isSymbolicLink: false });

    assert.equal(validateLocalPath(path.join(subDir, 'does-not-exist.png')), null);

    const calls = [];
    const fakeSpawner = (cmd, args) => {
      calls.push({ cmd, args });
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      queueMicrotask(() => child.emit('close', 0));
      return child;
    };

    const r1 = await revealOrOpenPath(encodeFileUri(subDir), { action: 'reveal', spawner: fakeSpawner });
    assert.equal(r1.isDirectory, true);
    assert.deepEqual(calls[0], { cmd: '/usr/bin/open', args: ['-R', subDir] });

    const r2 = await revealOrOpenPath(encodeFileUri(movFile), { action: 'open', spawner: fakeSpawner });
    assert.equal(r2.isDirectory, false);
    assert.deepEqual(calls[1], { cmd: '/usr/bin/open', args: [movFile] });

    await assert.rejects(
      () => revealOrOpenPath(path.join(subDir, 'missing.mp4'), { action: 'reveal', spawner: fakeSpawner }),
      /本机路径不存在/,
    );

    await assert.rejects(
      () => revealOrOpenPath(encodeFileUri(imgFile), { action: 'delete', spawner: fakeSpawner }),
      /不支持的操作类型/,
    );

    await assert.rejects(
      () => revealOrOpenPath('https://example.com/a.jpg', { action: 'reveal', spawner: fakeSpawner }),
      /仅支持本机文件或文件夹路径/,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// Lightweight DOM + Event harness to test client.js end-to-end without external deps.
class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = ownerDocument;
    this.parentElement = null;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = { cssText: '' };
    this.className = '';
    this.textContent = '';
    this.hidden = false;
    this.tabIndex = 0;
    this.listeners = new Map();
    this.shadowRoot = null;
  }

  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.body || cur === this.ownerDocument.head) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  get lastChild() {
    return this.children.at(-1) || null;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node.parentElement) node.remove();
      node.parentElement = this;
      this.children.push(node);
    }
  }

  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx !== -1) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  attachShadow() {
    this.shadowRoot = new FakeElement('#shadow-root', this.ownerDocument);
    this.shadowRoot.activeElement = null;
    return this.shadowRoot;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 180, height: 120 };
  }

  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  select() {}

  addEventListener(type, fn, capture = false) {
    const key = `${type}:${Boolean(capture)}`;
    if (!this.listeners.has(key)) this.listeners.set(key, []);
    this.listeners.get(key).push(fn);
  }

  removeEventListener(type, fn, capture = false) {
    const key = `${type}:${Boolean(capture)}`;
    const list = this.listeners.get(key);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx !== -1) list.splice(idx, 1);
  }

  matchesSingle(sel) {
    const trimmed = sel.trim();
    if (!trimmed) return false;
    if (trimmed === '.group\\/header') {
      return this.className.split(/\s+/).includes('group/header');
    }
    if (trimmed === 'a[href]') {
      return this.tagName === 'A' && this.hasAttribute('href');
    }
    const attrPrefix = trimmed.match(/^\[([^=\]]+)\^="([^"]*)"\]$/);
    if (attrPrefix) {
      const val = this.getAttribute(attrPrefix[1]);
      return typeof val === 'string' && val.startsWith(attrPrefix[2]);
    }
    const attrEq = trimmed.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    if (attrEq) {
      return this.getAttribute(attrEq[1]) === attrEq[2];
    }
    const attrHas = trimmed.match(/^\[([^\]]+)\]$/);
    if (attrHas) {
      return this.hasAttribute(attrHas[1]);
    }
    return this.tagName.toLowerCase() === trimmed.toLowerCase();
  }

  matches(selectorList) {
    return selectorList.split(',').some(sel => this.matchesSingle(sel));
  }

  closest(selectorList) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(selectorList)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
}

function createHarness({ nativeMenuResult = null, selectedText = '', sshRemote = null } = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const clipboardWrites = [];
  const nativeMenuCalls = [];
  const nativeRevealCalls = [];
  const bindingCalls = [];

  const document = {
    body: null,
    head: null,
    activeElement: null,
    createElement(tag) {
      return new FakeElement(tag, document);
    },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      if (!docListeners.has(key)) docListeners.set(key, []);
      docListeners.get(key).push(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      const list = docListeners.get(key);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    execCommand() {
      return false;
    },
  };
  document.body = new FakeElement('body', document);
  document.head = new FakeElement('head', document);

  const window = {
    top: null,
    innerWidth: 1280,
    innerHeight: 800,
    location: { hostname: '127.0.0.1', origin: 'https://127.0.0.1:64084' },
    document,
    Element: FakeElement,
    navigator: {
      clipboard: {
        async writeText(text) {
          clipboardWrites.push(text);
        },
      },
    },
    sshRemote,
    electronNative: {
      async showContextMenu(items) {
        nativeMenuCalls.push(items);
        return typeof nativeMenuResult === 'function' ? nativeMenuResult(items) : nativeMenuResult;
      },
      async revealInFilePicker(uri) {
        nativeRevealCalls.push(uri);
      },
    },
    getSelection() {
      return { toString: () => selectedText };
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    setTimeout,
    clearTimeout,
    URL,
    crypto: globalThis.crypto,
    console,
    __antigravityRevealFinderRequestV1(requestId) {
      bindingCalls.push(requestId);
    },
  };
  window.top = window;

  const context = vm.createContext({
    ...window,
    window,
    document,
    location: window.location,
    navigator: window.navigator,
    Element: FakeElement,
  });
  vm.runInContext(clientSource, context);

  function fireContextMenu(target) {
    const event = {
      target,
      clientX: 300,
      clientY: 200,
      defaultPrevented: false,
      stopped: false,
      immediateStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; },
      stopImmediatePropagation() { this.immediateStopped = true; },
    };
    const captureListeners = [...(docListeners.get('contextmenu:true') || [])];
    for (const fn of captureListeners) fn(event);
    return event;
  }

  return {
    window,
    document,
    api: window.__antigravityRevealFinderV1,
    clipboardWrites,
    nativeMenuCalls,
    nativeRevealCalls,
    bindingCalls,
    fireContextMenu,
  };
}

test('client.js opens native Reveal in Finder menu for directory, image, text, and video pills', async () => {
  let chosen = 'reveal';
  const harness = createHarness({ nativeMenuResult: () => chosen });
  const { document, api, nativeMenuCalls, bindingCalls, clipboardWrites, fireContextMenu } = harness;

  // Directory pill inside conversation-view (which itself has data-cascade-id) with child text node click.
  const convoView = document.createElement('div');
  convoView.setAttribute('data-testid', 'conversation-view');
  convoView.setAttribute('data-cascade-id', '908f67ff-7222-4bf6-8566-c1ebc8b51638');
  const dirBtn = document.createElement('button');
  dirBtn.setAttribute('data-uri', 'file:///Users/jkw/Downloads/AI%E8%8E%B7%E5%AE%A2%E5%9B%BE%E6%96%87%E5%8D%A1%E7%89%87_20261130');
  const innerSpan = document.createElement('span');
  dirBtn.append(innerSpan);
  convoView.append(dirBtn);
  document.body.append(convoView);

  const textNode = { nodeType: 3, parentElement: innerSpan };
  const ev1 = fireContextMenu(textNode);
  assert.equal(ev1.defaultPrevented, true);
  assert.equal(ev1.immediateStopped, true);

  await new Promise(r => setTimeout(r, 10));
  assert.equal(nativeMenuCalls.length, 1);
  assert.deepEqual(
    Array.from(nativeMenuCalls[0], i => i.label || i.type),
    ['Reveal in Finder', 'Open', 'separator', 'Copy Path'],
  );
  assert.equal(bindingCalls.length, 1);
  const req1 = api.takeRequest(bindingCalls[0]);
  assert.equal(req1.action, 'reveal');
  assert.equal(req1.path, '/Users/jkw/Downloads/AI获客图文卡片_20261130');
  // Second takeRequest must return null (replay protection).
  assert.equal(api.takeRequest(bindingCalls[0]), null);
  api.complete(bindingCalls[0], { ok: true, path: req1.path, isDirectory: true });
  await new Promise(r => setTimeout(r, 5));
  assert.equal(api.inspect().totalRevealed, 1);

  // Video pill + Copy Path action.
  chosen = 'copy-path';
  const videoBtn = document.createElement('button');
  videoBtn.setAttribute('data-uri', 'file:///Users/jkw/Downloads/zhishiku_%E6%88%90%E7%89%87.mov');
  document.body.append(videoBtn);

  const ev2 = fireContextMenu(videoBtn);
  assert.equal(ev2.defaultPrevented, true);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(clipboardWrites, ['/Users/jkw/Downloads/zhishiku_成片.mov']);
  assert.equal(api.inspect().totalCopied, 1);

  api.remove();
});

test('client.js supports treeitem, changed-file-row, image-strip-tile, and user media attachments', async () => {
  const harness = createHarness({ nativeMenuResult: 'open', selectedText: '选中文字' });
  const { document, api, nativeMenuCalls, bindingCalls, fireContextMenu } = harness;

  // 1. Directory tree item
  const treeItem = document.createElement('div');
  treeItem.setAttribute('role', 'treeitem');
  treeItem.__reactFiber$test = {
    memoizedProps: { entry: { uri: 'file:///Users/jkw/Downloads/folder', fileType: 2 } },
    return: null,
  };
  document.body.append(treeItem);

  const evTree = fireContextMenu(treeItem);
  assert.equal(evTree.defaultPrevented, true);
  await new Promise(r => setTimeout(r, 10));
  // Selected text present -> includes Copy before Copy Path.
  assert.deepEqual(
    Array.from(nativeMenuCalls[0], i => i.label || i.type),
    ['Reveal in Finder', 'Open', 'separator', 'Copy', 'Copy Path'],
  );
  const reqTree = api.takeRequest(bindingCalls[0]);
  assert.equal(reqTree.action, 'open');
  assert.equal(reqTree.path, '/Users/jkw/Downloads/folder');
  api.complete(bindingCalls[0], { ok: true, path: reqTree.path, isDirectory: true });

  // 2. Changed file row
  const changedRow = document.createElement('div');
  changedRow.setAttribute('data-testid', 'changed-file-row');
  changedRow.__reactFiber$test = {
    memoizedProps: { fileUri: 'file:///Users/jkw/Projects/App/index.ts' },
    return: null,
  };
  document.body.append(changedRow);
  assert.equal(api.resolveTarget(changedRow)?.path, '/Users/jkw/Projects/App/index.ts');

  // 3. Inline image strip tile
  const tile = document.createElement('button');
  tile.setAttribute('data-testid', 'image-strip-tile');
  const tileImg = document.createElement('img');
  tileImg.__reactFiber$test = {
    memoizedProps: { image: { originalFilePath: '/Users/jkw/Downloads/01_封面.jpg' } },
    return: null,
  };
  tile.append(tileImg);
  document.body.append(tile);
  assert.equal(api.resolveTarget(tileImg)?.path, '/Users/jkw/Downloads/01_封面.jpg');

  // 4. User message media attachment
  const mediaScroll = document.createElement('div');
  mediaScroll.setAttribute('data-testid', 'user-message-media-scroll');
  const mediaCard = document.createElement('button');
  mediaCard.__reactFiber$test = {
    memoizedProps: { mediaItem: { uri: '/Users/jkw/.gemini/antigravity/brain/abc/.user_uploaded/pic.jpg' } },
    return: null,
  };
  mediaScroll.append(mediaCard);
  document.body.append(mediaScroll);
  assert.equal(api.resolveTarget(mediaCard)?.path, '/Users/jkw/.gemini/antigravity/brain/abc/.user_uploaded/pic.jpg');

  api.remove();
});

test('client.js does not hijack web links, sidebar menus, editable areas, media modal, or SSH windows', () => {
  const harness = createHarness({ nativeMenuResult: 'reveal' });
  const { document, api, nativeMenuCalls, fireContextMenu } = harness;

  // Web link pill
  const webPill = document.createElement('button');
  webPill.setAttribute('data-uri', 'https://example.com/docs');
  document.body.append(webPill);
  assert.equal(fireContextMenu(webPill).defaultPrevented, false);

  // Regular web anchor
  const webAnchor = document.createElement('a');
  webAnchor.setAttribute('href', 'https://google.com');
  document.body.append(webAnchor);
  assert.equal(fireContextMenu(webAnchor).defaultPrevented, false);

  // Sidebar conversation row (should keep native + copy-path menu)
  const sidebarRow = document.createElement('div');
  sidebarRow.setAttribute('data-sidebar-row-id', '908f67ff-7222-4bf6-8566-c1ebc8b51638');
  const sidebarInner = document.createElement('span');
  sidebarInner.setAttribute('data-uri', 'file:///Users/jkw/Downloads');
  sidebarRow.append(sidebarInner);
  document.body.append(sidebarRow);
  assert.equal(fireContextMenu(sidebarInner).defaultPrevented, false);

  // Media modal video (should keep native RK menu)
  const modalVideo = document.createElement('video');
  modalVideo.setAttribute('data-testid', 'media-modal-video');
  document.body.append(modalVideo);
  assert.equal(fireContextMenu(modalVideo).defaultPrevented, false);

  // Plain editable text inside composer
  const editor = document.createElement('div');
  editor.setAttribute('contenteditable', 'true');
  const editorSpan = document.createElement('span');
  editor.append(editorSpan);
  document.body.append(editor);
  assert.equal(fireContextMenu(editorSpan).defaultPrevented, false);

  assert.equal(nativeMenuCalls.length, 0);
  api.remove();

  // SSH remote window should skip entirely
  const sshHarness = createHarness({ nativeMenuResult: 'reveal', sshRemote: { kind: 'ssh' } });
  const remoteBtn = sshHarness.document.createElement('button');
  remoteBtn.setAttribute('data-uri', 'file:///Users/jkw/Downloads/a.txt');
  sshHarness.document.body.append(remoteBtn);
  assert.equal(sshHarness.fireContextMenu(remoteBtn).defaultPrevented, false);
  sshHarness.api.remove();
});

test('client.js falls back to revealInFilePicker when daemon binding is unavailable', async () => {
  const harness = createHarness({ nativeMenuResult: 'reveal' });
  delete harness.window.__antigravityRevealFinderRequestV1;

  const fileBtn = harness.document.createElement('button');
  fileBtn.setAttribute('data-uri', 'file:///Users/jkw/Downloads/%E9%85%8D%E6%96%87.txt');
  harness.document.body.append(fileBtn);

  harness.fireContextMenu(fileBtn);
  await new Promise(r => setTimeout(r, 15));
  assert.deepEqual(harness.nativeRevealCalls, ['file:///Users/jkw/Downloads/%E9%85%8D%E6%96%87.txt']);
  assert.equal(harness.api.inspect().lastAction, 'reveal-native-fallback');
  harness.api.remove();
});

test('client.js falls back to Shadow DOM menu when showContextMenu is unavailable', async () => {
  const harness = createHarness();
  delete harness.window.electronNative;

  const anchor = harness.document.createElement('a');
  anchor.setAttribute('href', 'file:///Users/jkw/Downloads/demo%20clip.mov');
  harness.document.body.append(anchor);

  const ev = harness.fireContextMenu(anchor);
  assert.equal(ev.defaultPrevented, true);

  const menuHost = harness.document.body.children.find(el => el.tagName === 'AG-REVEAL-FINDER-MENU');
  assert.ok(menuHost, 'fallback menu host should be mounted');
  const panel = menuHost.shadowRoot.children.find(el => el.getAttribute('role') === 'menu');
  assert.ok(panel, 'fallback menu panel should exist');
  const copyBtn = panel.children.find(el => el.dataset.actionId === 'copy-path');
  assert.ok(copyBtn, 'Copy Path item should exist in fallback menu');

  const clickListeners = copyBtn.listeners.get('click:false') || [];
  for (const fn of clickListeners) {
    fn({ preventDefault() {}, stopPropagation() {} });
  }
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(harness.clipboardWrites, ['/Users/jkw/Downloads/demo clip.mov']);
  assert.equal(menuHost.style.display, 'none');
  harness.api.remove();
});
