import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  diffAcceptedItems,
  fileUriToPath,
  formatQuotedPath,
  isSupported,
  predictLikelyRejected,
} from './file-drop.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');

test('isSupported validates minimum Antigravity version >= 2.32.0', () => {
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.36.0'), true);
  assert.equal(isSupported('3.0.0-beta.1'), true);
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported(''), false);
  assert.equal(isSupported(null), false);
});

test('formatQuotedPath wraps raw absolute paths cleanly in quotes', () => {
  assert.equal(formatQuotedPath('/Users/jkw/Movies/demo.mov'), '"/Users/jkw/Movies/demo.mov"');
  assert.equal(formatQuotedPath('/Users/jkw/My Videos/测试 01.mp4'), '"/Users/jkw/My Videos/测试 01.mp4"');
  assert.equal(formatQuotedPath('/Users/jkw/clip "final".mov'), "'/Users/jkw/clip \"final\".mov'");
  assert.equal(formatQuotedPath('/Users/jkw/a\r\nb.mov'), '"/Users/jkw/ab.mov"');
  assert.equal(formatQuotedPath(''), '');
});

test('fileUriToPath decodes file:// URIs and normalizes trailing slashes', () => {
  assert.equal(fileUriToPath('file:///Users/jkw/My%20Videos/demo.mov'), '/Users/jkw/My Videos/demo.mov');
  assert.equal(fileUriToPath('file:///Users/jkw/folder/'), '/Users/jkw/folder');
  assert.equal(fileUriToPath('/Users/jkw/folder/'), '/Users/jkw/folder');
  assert.equal(fileUriToPath('https://example.com/a.mov'), '');
});

test('predictLikelyRejected mirrors Antigravity attachment size/type limits', () => {
  const MB = 1024 * 1024;
  assert.equal(predictLikelyRejected({ name: 'a.mov', type: 'video/quicktime', size: 25 * MB }), true);
  assert.equal(predictLikelyRejected({ name: 'a.mp4', type: 'video/mp4', size: 25 * MB }), true);
  assert.equal(predictLikelyRejected({ name: 'a.mp4', type: 'video/mp4', size: 15 * MB }), false);
  assert.equal(predictLikelyRejected({ name: 'a.pdf', type: 'application/pdf', size: 11 * MB }), true);
  assert.equal(predictLikelyRejected({ name: 'a.pdf', type: 'application/pdf', size: 9 * MB }), false);
  assert.equal(predictLikelyRejected({ name: 'a.docx', type: '', size: 12 * MB }), true);
  assert.equal(predictLikelyRejected({ name: 'a.zip', type: 'application/zip', size: 21 * MB }), true);
  assert.equal(predictLikelyRejected({ name: 'a.mp3', type: 'audio/mpeg', size: 21 * MB }), true);
  assert.equal(predictLikelyRejected({ name: 'a.png', type: 'image/png', size: 25 * MB }), false);
  assert.equal(
    predictLikelyRejected({ name: 'dir', isDirectory: true }, { afterErrors: ['Folders cannot be attached'] }),
    true,
  );
  assert.equal(
    predictLikelyRejected({ name: 'dir', isDirectory: true }, { afterErrors: [] }),
    false,
  );
});

test('diffAcceptedItems distinguishes mentions, valid media, duplicate names, and blocking total-size errors', () => {
  const MB = 1024 * 1024;
  // Mixed drop: 1 code file -> mention, 1 small png -> media, 1 big mov -> rejected
  const res1 = diffAcceptedItems(
    [
      { absPath: '/Users/jkw/app.ts', name: 'app.ts', size: 2048, type: 'text/x-typescript' },
      { absPath: '/Users/jkw/pic.png', name: 'pic.png', size: 2 * MB, type: 'image/png' },
      { absPath: '/Users/jkw/big.mov', name: 'big.mov', size: 80 * MB, type: 'video/quicktime' },
    ],
    { mediaNames: ['old.png'], mediaCount: 1, mentionPaths: [], mentionTexts: [], errors: [] },
    {
      mediaNames: ['old.png', 'pic.png'],
      mediaCount: 2,
      mentionPaths: ['/Users/jkw/app.ts'],
      mentionTexts: ['@app.ts'],
      errors: ['File size exceeds 20MB limit'],
    },
  );
  assert.equal(res1.accepted.has('/Users/jkw/app.ts'), true);
  assert.equal(res1.accepted.has('/Users/jkw/pic.png'), true);
  assert.deepEqual(res1.unresolved.map(i => i.absPath), ['/Users/jkw/big.mov']);

  // Blocking total-size error: newly added attachment triggers "Total media size exceeds 20MB limit"
  const res2 = diffAcceptedItems(
    [{ absPath: '/Users/jkw/audio.mp3', name: 'audio.mp3', size: 10 * MB, type: 'audio/mpeg' }],
    { mediaNames: ['existing.mp3'], mediaCount: 1, mentionPaths: [], mentionTexts: [], errors: [] },
    {
      mediaNames: ['existing.mp3', 'audio.mp3'],
      mediaCount: 2,
      mentionPaths: [],
      mentionTexts: [],
      errors: ['Total media size exceeds 20MB limit'],
    },
  );
  assert.equal(res2.blockingErrorActive, true);
  assert.deepEqual(res2.unresolved.map(i => i.absPath), ['/Users/jkw/audio.mp3']);
});

// ---- Minimal DOM + Lexical + Fake Timer Harness for client.js end-to-end tests ----

function createHarness({ hasGetPathForFile = true, agentCanReadLocalPaths = true, multiPane = false } = {}) {
  let now = 1000;
  let nextTimerId = 1;
  const timers = new Map();

  function fakeSetTimeout(fn, ms = 0) {
    const id = nextTimerId++;
    timers.set(id, { id, fn, at: now + Math.max(0, Number(ms) || 0) });
    return id;
  }

  function fakeClearTimeout(id) {
    timers.delete(id);
  }

  function advanceTimers(deltaMs) {
    const target = now + deltaMs;
    while (true) {
      let earliest = null;
      for (const entry of timers.values()) {
        if (entry.at <= target && (!earliest || entry.at < earliest.at)) {
          earliest = entry;
        }
      }
      if (!earliest) break;
      now = earliest.at;
      timers.delete(earliest.id);
      earliest.fn();
    }
    now = target;
  }

  class FakeNode {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.parentElement = null;
      this.children = [];
      this.attributes = new Map();
      this._textContent = '';
      this.isConnected = true;
      this._rect = { left: 0, top: 0, right: 600, bottom: 200, width: 600, height: 200 };
      this._listeners = new Map();
      this.classList = new Set();
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n.parentElement) n.remove();
        n.parentElement = this;
        n.isConnected = this.isConnected;
        this.children.push(n);
      }
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
      this.isConnected = false;
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this.children.map(c => c.textContent).join(' ');
    }
    set textContent(v) {
      this.children = [];
      this._textContent = String(v);
    }
    getBoundingClientRect() { return this._rect; }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    matches(selector) {
      return selector.split(',').map(s => s.trim()).some(part => {
        if (part.startsWith('.')) return this.classList.has(part.slice(1));
        if (part === 'div' || part === 'section' || part === 'aside' || part === 'input' || part === 'textarea') {
          return this.tagName === part.toUpperCase();
        }
        const m = part.match(/^([a-z0-9]*)?\[([^=\]]+)(?:="([^"]*)")?\]$/i);
        if (m) {
          const [, tag, attr, val] = m;
          if (tag && this.tagName !== tag.toUpperCase()) return false;
          if (!this.attributes.has(attr)) return false;
          return val === undefined ? true : this.attributes.get(attr) === val;
        }
        return false;
      });
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (c.matches(selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    focus() {
      doc.activeElement = this;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      for (const fn of (this._listeners.get(ev.type) || [])) fn(ev);
      return !ev.defaultPrevented;
    }
  }

  class FakeElement extends FakeNode {}

  // Fake Lexical node tree mirroring Lexical RootNode / ParagraphNode / TextNode / MentionNode.
  class FakeLexicalNode {
    constructor(type, extra = {}) {
      this._type = type;
      this._children = [];
      this._parent = null;
      this.text = extra.text || '';
      this.data = extra.data;
      this.value = extra.value;
    }
    getType() { return this._type; }
    getChildren() { return this._children.slice(); }
    append(node) {
      node._parent = this;
      this._children.push(node);
      return this;
    }
    remove() {
      if (!this._parent) return;
      const idx = this._parent._children.indexOf(this);
      if (idx >= 0) this._parent._children.splice(idx, 1);
      this._parent = null;
    }
    getTextContent() {
      if (this._type === 'text') return this.text;
      if (this._type === 'contextScopeItemMention') return this.value || '';
      if (this._type === 'root') return this._children.map(c => c.getTextContent()).join('\n');
      return this._children.map(c => c.getTextContent()).join('');
    }
    selectStart() { this._lastSelected = 'start'; }
    selectEnd() { this._lastSelected = 'end'; }
    toJSON() {
      if (this._type === 'text') return { type: 'text', text: this.text, version: 1 };
      if (this._type === 'contextScopeItemMention') {
        return { type: 'contextScopeItemMention', value: this.value, data: this.data, version: 1 };
      }
      return {
        type: this._type,
        children: this._children.map(c => c.toJSON()),
        version: 1,
      };
    }
  }

  class FakeParagraphNode extends FakeLexicalNode {
    constructor() { super('paragraph'); }
    static importJSON() { return new FakeParagraphNode(); }
  }
  class FakeTextNode extends FakeLexicalNode {
    constructor(text = '') { super('text', { text }); }
    static importJSON(json) { return new FakeTextNode(json.text || ''); }
  }

  function createFakeLexicalEditor(initialParagraphs = []) {
    const root = new FakeLexicalNode('root');
    for (const line of initialParagraphs) {
      const p = new FakeParagraphNode();
      if (line) p.append(new FakeTextNode(line));
      root.append(p);
    }
    const stateObj = {
      _nodeMap: new Map([['root', root]]),
      toJSON() { return { root: root.toJSON() }; },
    };
    return {
      _editorState: stateObj,
      _pendingEditorState: stateObj,
      _nodes: new Map([
        ['paragraph', { klass: FakeParagraphNode }],
        ['text', { klass: FakeTextNode }],
      ]),
      isEditable() { return true; },
      getEditorState() { return stateObj; },
      read(fn) { return fn(); },
      update(fn) { fn(); },
      getLines() {
        return root.getChildren().map(p => p.getTextContent());
      },
      addMention(absPath, displayName) {
        let p = root.getChildren()[root.getChildren().length - 1];
        if (!p) {
          p = new FakeParagraphNode();
          root.append(p);
        }
        p.append(new FakeLexicalNode('contextScopeItemMention', {
          value: `@${displayName}`,
          data: JSON.stringify({ file: { absoluteUri: `file://${encodeURI(absPath)}` } }),
        }));
      },
      setLines(lines) {
        for (const c of root.getChildren()) c.remove();
        for (const l of lines) {
          const p = new FakeParagraphNode();
          if (l) p.append(new FakeTextNode(l));
          root.append(p);
        }
      },
    };
  }

  const docBody = new FakeElement('body');
  const doc = {
    body: docBody,
    activeElement: null,
    querySelectorAll(sel) { return docBody.querySelectorAll(sel); },
    querySelector(sel) { return docBody.querySelector(sel); },
    dispatchEvent() {},
    createRange() { return { selectNodeContents() {}, collapse() {} }; },
  };

  function createComposerPane(scopeName, initialLines = [], rect = { left: 0, top: 0, right: 600, bottom: 200, width: 600, height: 200 }) {
    const scope = new FakeElement('div');
    scope.setAttribute('data-media-drop-scope', scopeName);

    const inputBox = new FakeElement('div');
    inputBox.setAttribute('data-testid', 'agent-input-box');

    const floating = new FakeElement('div');
    const card = new FakeElement('div');
    card.classList.add('surface-composer-card');
    card._rect = rect;

    const editable = new FakeElement('div');
    editable.setAttribute('contenteditable', 'true');
    const editor = createFakeLexicalEditor(initialLines);
    editable.__lexicalEditor = editor;

    card.append(editable);
    inputBox.append(floating, card);
    scope.append(inputBox);
    docBody.append(scope);

    const mediaList = [];
    const imperative = {
      lexicalRef: { current: editor },
      floatingContentRef: { current: floating },
      getMediaAttachments: () => mediaList.slice(),
      agentCanReadLocalPaths: () => agentCanReadLocalPaths,
    };
    card.__reactFiber$test = {
      return: {
        ref: { current: imperative },
        return: null,
      },
    };

    function showInvalidMedia(message) {
      const alertCard = new FakeElement('div');
      const header = new FakeElement('div');
      const title = new FakeElement('span');
      title.textContent = 'Invalid Media';
      const dismiss = new FakeElement('button');
      dismiss.setAttribute('aria-label', 'Dismiss');
      header.append(title, dismiss);
      const body = new FakeElement('div');
      body.textContent = message;
      alertCard.append(header, body);
      floating.append(alertCard);
      return alertCard;
    }

    function addMedia(description) {
      mediaList.push({ description, displayName: description });
    }

    function setZipping(folderName) {
      const status = new FakeElement('div');
      status.setAttribute('role', 'status');
      status.textContent = `Compressing ${folderName}...`;
      card.append(status);
      return status;
    }

    return { scope, inputBox, floating, card, editable, editor, mediaList, showInvalidMedia, addMedia, setZipping };
  }

  const pane1 = createComposerPane('pane-1', [], { left: 0, top: 0, right: 500, bottom: 200, width: 500, height: 200 });
  const pane2 = multiPane
    ? createComposerPane('pane-2', ['Pane 2'], { left: 520, top: 0, right: 1020, bottom: 200, width: 500, height: 200 })
    : null;

  const filePathMap = new WeakMap();
  const captureListeners = new Map();
  const bubbleListeners = new Map();

  const win = {
    location: { hostname: '127.0.0.1', origin: 'https://127.0.0.1:12345' },
    document: doc,
    Element: FakeElement,
    Node: FakeNode,
    Date: Object.assign(function FakeDate(...args) { return new Date(...args); }, { now: () => now }),
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    electronNative: hasGetPathForFile
      ? { getPathForFile: (file) => filePathMap.get(file) || '' }
      : {},
    addEventListener(type, fn, capture = false) {
      const map = capture ? captureListeners : bubbleListeners;
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const map = capture ? captureListeners : bubbleListeners;
      map.get(type)?.delete(fn);
    },
    getSelection() { return null; },
  };
  win.window = win;
  win.top = win;
  win.globalThis = win;

  vm.runInNewContext(clientSource, win);

  function makeFile({ absPath, name, size = 1024, type = '', isDirectory = false }) {
    const file = { name, size, type };
    if (absPath) filePathMap.set(file, absPath);
    const item = {
      kind: 'file',
      type,
      getAsFile: () => file,
      webkitGetAsEntry: () => ({ isDirectory, name }),
    };
    return { file, item };
  }

  function dispatchDrop(targetEl, entries, { types = ['Files'], nativeHandler = null, clientX = 100, clientY = 100 } = {}) {
    const files = entries.map(e => e.file);
    const items = entries.map(e => e.item);
    const event = {
      type: 'drop',
      target: targetEl,
      clientX,
      clientY,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      dataTransfer: { types, files, items, dropEffect: 'none' },
    };
    for (const fn of Array.from(captureListeners.get('drop') || [])) fn(event);
    if (nativeHandler) nativeHandler(event);
    for (const fn of Array.from(bubbleListeners.get('drop') || [])) fn(event);
    return event;
  }

  function dispatchDragOver(targetEl, { types = ['Files'], alreadyHandled = false, clientX = 100, clientY = 100 } = {}) {
    const event = {
      type: 'dragover',
      target: targetEl,
      clientX,
      clientY,
      defaultPrevented: alreadyHandled,
      preventDefault() { this.defaultPrevented = true; },
      dataTransfer: { types, dropEffect: 'none' },
    };
    for (const fn of Array.from(bubbleListeners.get('dragover') || [])) fn(event);
    return event;
  }

  return {
    win,
    pane1,
    pane2,
    makeFile,
    dispatchDrop,
    dispatchDragOver,
    advanceTimers,
    pendingTimerCount: () => timers.size,
  };
}

test('empty composer: >20MB video preserves native Invalid Media banner and inserts quoted path + trailing blank line', () => {
  const h = createHarness();
  const MB = 1024 * 1024;
  const video = h.makeFile({
    absPath: '/Users/jkw/Movies/screen recording 01.mov',
    name: 'screen recording 01.mov',
    size: 55 * MB,
    type: 'video/quicktime',
  });

  h.dispatchDrop(h.pane1.card, [video], {
    nativeHandler() {
      h.pane1.showInvalidMedia('File size exceeds 20MB limit');
    },
  });

  h.advanceTimers(150);

  // Native Invalid Media banner must remain untouched.
  assert.equal(h.pane1.floating.children.length, 1);
  assert.match(h.pane1.floating.children[0].textContent, /Invalid Media.*File size exceeds 20MB limit/);

  // Quoted absolute path on line 1, empty line 2 ready for user typing.
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/jkw/Movies/screen recording 01.mov"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalInserted, 1);

  // Second consecutive drop while native Invalid Media banner is still visible reuses the trailing blank line!
  const video2 = h.makeFile({
    absPath: '/Users/jkw/Movies/part2.mp4',
    name: 'part2.mp4',
    size: 80 * MB,
    type: 'video/mp4',
  });
  h.dispatchDrop(h.pane1.card, [video2], {
    nativeHandler() {
      // Banner stays the same without disappearing/re-creating.
    },
  });

  h.advanceTimers(150);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/jkw/Movies/screen recording 01.mov"',
    '"/Users/jkw/Movies/part2.mp4"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalInserted, 2);
});

test('non-empty composer: appends quoted path on a new trailing line without extra blank line', () => {
  const h = createHarness();
  h.pane1.editor.setLines(['帮我把这个视频剪辑成 1080p']);
  const MB = 1024 * 1024;
  const video = h.makeFile({
    absPath: '/Users/jkw/Desktop/raw.mov',
    name: 'raw.mov',
    size: 42 * MB,
    type: 'video/quicktime',
  });

  h.dispatchDrop(h.pane1.card, [video], {
    nativeHandler() {
      h.pane1.showInvalidMedia('File size exceeds 20MB limit');
    },
  });

  h.advanceTimers(150);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '帮我把这个视频剪辑成 1080p',
    '"/Users/jkw/Desktop/raw.mov"',
  ]);

  // If user already typed a trailing blank line, reuse it rather than doubling blank lines.
  h.pane1.editor.setLines(['帮我处理', '']);
  const pdf = h.makeFile({
    absPath: '/Users/jkw/Docs/deck.pdf',
    name: 'deck.pdf',
    size: 14 * MB,
    type: 'application/pdf',
  });
  h.dispatchDrop(h.pane1.card, [pdf], {
    nativeHandler() {
      h.pane1.showInvalidMedia('PDF file size exceeds 10MB limit');
    },
  });
  h.advanceTimers(150);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '帮我处理',
    '"/Users/jkw/Docs/deck.pdf"',
  ]);
});

test('mixed drop: valid async PNG is kept native while oversized MOV gets path fallback', () => {
  const h = createHarness();
  const MB = 1024 * 1024;
  const img = h.makeFile({
    absPath: '/Users/jkw/Desktop/shot.png',
    name: 'shot.png',
    size: 2 * MB,
    type: 'image/png',
  });
  const bigMov = h.makeFile({
    absPath: '/Users/jkw/Movies/huge.mov',
    name: 'huge.mov',
    size: 120 * MB,
    type: 'video/quicktime',
  });

  h.dispatchDrop(h.pane1.card, [img, bigMov], {
    nativeHandler() {
      // MOV fails synchronously; PNG finishes async compression after 350ms.
      h.pane1.showInvalidMedia('File size exceeds 20MB limit');
      h.win.setTimeout(() => {
        h.pane1.addMedia('shot.png');
      }, 350);
    },
  });

  h.advanceTimers(150);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/jkw/Movies/huge.mov"',
    '',
  ]);

  // Advance past async settlement window: PNG was accepted natively, must NOT be inserted as path.
  h.advanceTimers(2000);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/jkw/Movies/huge.mov"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalInserted, 1);
});

test('native @file mention drop is recognized as accepted and not duplicated', () => {
  const h = createHarness();
  const docFile = h.makeFile({
    absPath: '/Users/jkw/Projects/notes.md',
    name: 'notes.md',
    size: 4096,
    type: 'text/markdown',
  });

  h.dispatchDrop(h.pane1.card, [docFile], {
    nativeHandler() {
      h.pane1.editor.addMention('/Users/jkw/Projects/notes.md', 'notes.md');
    },
  });

  h.advanceTimers(2000);
  assert.deepEqual(h.pane1.editor.getLines(), ['@notes.md']);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalInserted, 0);
});

test('total media size >20MB blocking error triggers fallback even when attachment was appended', () => {
  const h = createHarness();
  const MB = 1024 * 1024;
  h.pane1.addMedia('existing.mp3');

  const secondAudio = h.makeFile({
    absPath: '/Users/jkw/Audio/part2.mp3',
    name: 'part2.mp3',
    size: 12 * MB,
    type: 'audio/mpeg',
  });

  h.dispatchDrop(h.pane1.card, [secondAudio], {
    nativeHandler() {
      h.pane1.addMedia('part2.mp3');
      h.pane1.showInvalidMedia('Total media size exceeds 20MB limit');
    },
  });

  h.advanceTimers(200);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/jkw/Audio/part2.mp3"',
    '',
  ]);
});

test('silent video decode failure (no Invalid Media banner) still falls back after async window', () => {
  const h = createHarness();
  const MB = 1024 * 1024;
  const corruptMp4 = h.makeFile({
    absPath: '/Users/jkw/Movies/hevc-corrupt.mp4',
    name: 'hevc-corrupt.mp4',
    size: 5 * MB,
    type: 'video/mp4',
  });

  h.dispatchDrop(h.pane1.card, [corruptMp4], {
    nativeHandler() {
      // Simulates Antigravity swallowing IUa(video) decode failure without showing a banner.
    },
  });

  h.advanceTimers(500);
  assert.deepEqual(h.pane1.editor.getLines(), []);

  h.advanceTimers(1400);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/jkw/Movies/hevc-corrupt.mp4"',
    '',
  ]);
});

test('folder drop waits during zipping and falls back only if zipping fails or folders are disallowed', () => {
  const h = createHarness();
  const okFolder = h.makeFile({
    absPath: '/Users/jkw/Projects/assets',
    name: 'assets',
    size: 0,
    isDirectory: true,
  });

  h.dispatchDrop(h.pane1.card, [okFolder], {
    nativeHandler() {
      const statusEl = h.pane1.setZipping('assets');
      h.win.setTimeout(() => {
        statusEl.remove();
        h.pane1.addMedia('assets.zip');
      }, 2200);
    },
  });

  h.advanceTimers(3000);
  assert.deepEqual(h.pane1.editor.getLines(), []);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalInserted, 0);

  // Now drop a disallowed folder.
  const rejectedFolder = h.makeFile({
    absPath: '/Users/jkw/Movies/RawFootage',
    name: 'RawFootage',
    size: 0,
    isDirectory: true,
  });
  h.dispatchDrop(h.pane1.card, [rejectedFolder], {
    nativeHandler() {
      h.pane1.showInvalidMedia('Folders cannot be attached');
    },
  });

  h.advanceTimers(200);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/jkw/Movies/RawFootage"',
    '',
  ]);
});

test('skips SSH remote windows, cider conversation drops, and routes multi-pane drops to matching scope', () => {
  // SSH window (no getPathForFile)
  const ssh = createHarness({ hasGetPathForFile: false });
  const f = ssh.makeFile({ absPath: '/Users/jkw/big.mov', name: 'big.mov', size: 50 * 1024 * 1024 });
  ssh.dispatchDrop(ssh.pane1.card, [f]);
  ssh.advanceTimers(2000);
  assert.deepEqual(ssh.pane1.editor.getLines(), []);

  // Cider conversation drop (antigravity-convo-drop)
  const local = createHarness({ multiPane: true });
  const cider = local.makeFile({ absPath: '/Users/jkw/big.mov', name: 'big.mov', size: 50 * 1024 * 1024 });
  local.dispatchDrop(local.pane1.card, [cider], { types: ['application/context-scope-item-cider'] });
  local.advanceTimers(2000);
  assert.deepEqual(local.pane1.editor.getLines(), []);

  // Multi-pane drop on pane2 scope writes only to pane2
  const pane2Video = local.makeFile({ absPath: '/Users/jkw/Movies/p2.mov', name: 'p2.mov', size: 50 * 1024 * 1024, type: 'video/quicktime' });
  local.dispatchDrop(local.pane2.scope, [pane2Video], {
    clientX: 700,
    clientY: 50,
    nativeHandler() {
      local.pane2.showInvalidMedia('File size exceeds 20MB limit');
    },
  });
  local.advanceTimers(200);
  assert.deepEqual(local.pane1.editor.getLines(), []);
  assert.deepEqual(local.pane2.editor.getLines(), [
    'Pane 2',
    '"/Users/jkw/Movies/p2.mov"',
  ]);

  // Bubble dragover enables dropping unknown MIME files on composer card without disturbing native dragover
  const unhandledEv = local.dispatchDragOver(local.pane1.card, { types: ['Files'], alreadyHandled: false });
  assert.equal(unhandledEv.defaultPrevented, true);
  assert.equal(unhandledEv.dataTransfer.dropEffect, 'copy');

  // Cleanup removes listeners and timers cleanly
  local.win.__antigravityFileDropV1.remove();
  assert.equal(local.win.__antigravityFileDropV1, undefined);
  assert.equal(local.pendingTimerCount(), 0);
});
