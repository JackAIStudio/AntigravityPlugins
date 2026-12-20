import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  buildFallbackNoticeSummary,
  diffAcceptedItems,
  doesPlainTextMatchFilenames,
  extractUploadLimitModalReason,
  fileUriToPath,
  formatQuotedPath,
  guessMimeFromExtension,
  inspectLocalClipboardPath,
  isBlockingAttachmentErrorMessage,
  isBlockingUploadLimitViolation,
  isKnownUploadLimitModalText,
  isPotentialFinderFilenamePaste,
  isSupported,
  isValidUuid,
  matchesExpectedRejectionError,
  mergeLocalItems,
  parseClipboardPathsOutput,
  parseInvalidMediaCardText,
  predictLikelyRejected,
  readClipboardLocalFiles,
  translateInvalidMediaReason,
} from './file-drop.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');

test('isSupported validates minimum Antigravity version >= 2.32.0 and isValidUuid checks UUIDs', () => {
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.36.0'), true);
  assert.equal(isSupported('3.0.0-beta.1'), true);
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported(''), false);
  assert.equal(isSupported(null), false);

  assert.equal(isValidUuid('12345678-1234-4123-8123-123456789abc'), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid(''), false);
});

test('formatQuotedPath wraps raw absolute paths cleanly in quotes', () => {
  assert.equal(formatQuotedPath('/Users/demo/Movies/demo.mov'), '"/Users/demo/Movies/demo.mov"');
  assert.equal(formatQuotedPath('/Users/demo/My Videos/测试 01.mp4'), '"/Users/demo/My Videos/测试 01.mp4"');
  assert.equal(formatQuotedPath('/Users/demo/clip "final".mov'), "'/Users/demo/clip \"final\".mov'");
  assert.equal(formatQuotedPath('/Users/demo/a\r\nb.mov'), '"/Users/demo/ab.mov"');
  assert.equal(formatQuotedPath(''), '');
});

test('fileUriToPath decodes file:// URIs and normalizes trailing slashes', () => {
  assert.equal(fileUriToPath('file:///Users/demo/My%20Videos/demo.mov'), '/Users/demo/My Videos/demo.mov');
  assert.equal(fileUriToPath('file:///Users/demo/folder/'), '/Users/demo/folder');
  assert.equal(fileUriToPath('/Users/demo/folder/'), '/Users/demo/folder');
  assert.equal(fileUriToPath('https://example.com/a.mov'), '');
  assert.equal(guessMimeFromExtension('clip.MOV'), 'video/quicktime');
  assert.equal(guessMimeFromExtension('shot.png'), 'image/png');
  assert.equal(guessMimeFromExtension('unknown.xyz'), '');
});

test('predictLikelyRejected & matchesExpectedRejectionError mirror Antigravity attachment limits', () => {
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
  // Folders pasted via Cmd+V are always unsupported natively.
  assert.equal(
    predictLikelyRejected({ name: 'dir', isDirectory: true }, { source: 'paste' }),
    true,
  );

  assert.equal(isBlockingAttachmentErrorMessage('Total media size exceeds 20MB limit'), true);
  assert.equal(isBlockingAttachmentErrorMessage('Videos must be at least 1 second long'), true);
  assert.equal(isBlockingAttachmentErrorMessage('File size exceeds 20MB limit'), false);

  assert.equal(
    matchesExpectedRejectionError({ name: 'big.mov', type: 'video/quicktime', size: 50 * MB }, 'File size exceeds 20MB limit'),
    true,
  );
  // 2MB text file should NOT match a general 20MB video error from another file in a mixed drop.
  assert.equal(
    matchesExpectedRejectionError({ name: 'big.txt', type: 'text/plain', size: 2 * MB }, 'File size exceeds 20MB limit'),
    false,
  );
  assert.equal(
    matchesExpectedRejectionError({ name: 'big.txt', type: 'text/plain', size: 2 * MB }, 'Text file size exceeds 1MB limit'),
    true,
  );
  assert.equal(
    matchesExpectedRejectionError({ name: 'big.mov', type: 'video/quicktime', size: 50 * MB }, 'Total media size exceeds 20MB limit'),
    false,
  );
});

test('translateInvalidMediaReason & buildFallbackNoticeSummary produce concise Chinese corner toast text', () => {
  assert.equal(translateInvalidMediaReason('File size exceeds 20MB limit'), '超出原生 20MB 附件限制');
  assert.equal(translateInvalidMediaReason('PDF file size exceeds 10MB limit'), 'PDF 超出原生 10MB 限制');

  const single = buildFallbackNoticeSummary(
    [{ absPath: '/Users/demo/big.mov', name: 'big.mov', isDirectory: false }],
    ['File size exceeds 20MB limit'],
    'drop',
  );
  assert.equal(single.title, '已转为本地路径');
  assert.equal(single.detail, '超出原生 20MB 附件限制 · big.mov');

  const multi = buildFallbackNoticeSummary(
    [
      { absPath: '/Users/demo/a.mov', name: 'a.mov', isDirectory: false },
      { absPath: '/Users/demo/b.mov', name: 'b.mov', isDirectory: false },
      { absPath: '/Users/demo/Raw', name: 'Raw', isDirectory: true },
    ],
    ['File size exceeds 20MB limit'],
    'paste',
  );
  assert.equal(multi.title, '已将 3 项转为本地路径');
  assert.equal(multi.detail, '超出原生 20MB 附件限制 · a.mov、b.mov 等 3 项');

  const dirPaste = buildFallbackNoticeSummary(
    [{ absPath: '/Users/demo/Raw', name: 'Raw', isDirectory: true }],
    [],
    'paste',
  );
  assert.equal(dirPaste.title, '已转为本地文件夹路径');
  assert.equal(dirPaste.detail, '原生不支持直接粘贴文件夹 · Raw');
});

test('Finder plain-text filename heuristics, matching, and mergeLocalItems work accurately', () => {
  assert.equal(isPotentialFinderFilenamePaste('RawFootage', ''), true);
  assert.equal(isPotentialFinderFilenamePaste('clip 01.mov\nclip 02.mov', ''), true);
  assert.equal(isPotentialFinderFilenamePaste('/Users/demo/clip.mov', ''), false);
  assert.equal(isPotentialFinderFilenamePaste('  const x = 1;', ''), false);
  assert.equal(isPotentialFinderFilenamePaste('a.mov', '<b>a.mov</b>'), false);
  assert.equal(isPotentialFinderFilenamePaste('line1\n\nline2', ''), false);

  const items = [
    { absPath: '/Users/demo/a.mov', name: 'a.mov', isDirectory: false },
    { absPath: '/Users/demo/RawFootage', name: 'RawFootage', isDirectory: true },
  ];
  assert.equal(doesPlainTextMatchFilenames('a.mov\nRawFootage', items), true);
  assert.equal(doesPlainTextMatchFilenames('RawFootage\na.mov', items), true);
  assert.equal(doesPlainTextMatchFilenames('a\nRawFootage', items), true);
  assert.equal(doesPlainTextMatchFilenames('hello world', items), false);

  const merged = mergeLocalItems(
    [
      { absPath: '/Users/demo/a.mov', name: 'a.mov', size: 50000000, type: '', isDirectory: false },
      { absPath: '/Users/demo/Raw', name: 'Raw', size: 0, type: '', isDirectory: true },
    ],
    [
      { absPath: '/Users/demo/a.mov', name: 'a.mov', size: 50000000, type: 'video/quicktime', isDirectory: false },
    ],
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].type, 'video/quicktime');
  assert.equal(merged[1].isDirectory, true);
});

test('parseClipboardPathsOutput, inspectLocalClipboardPath, and readClipboardLocalFiles validate local entries', async () => {
  assert.deepEqual(
    parseClipboardPathsOutput('["/Users/demo/a.mov/","/Users/demo/a.mov","/google/src/x","relative.txt","/Users/demo/Raw"]'),
    ['/Users/demo/a.mov', '/Users/demo/Raw'],
  );
  assert.deepEqual(parseClipboardPathsOutput('not-json'), []);

  const mockStatMap = new Map([
    ['/Users/demo/a.mov', { isDirectory: () => false, isSymbolicLink: () => false, size: 60 * 1024 * 1024 }],
    ['/Users/demo/Raw', { isDirectory: () => true, isSymbolicLink: () => false, size: 128 }],
    ['/Users/demo/link-dir', { isDirectory: () => false, isSymbolicLink: () => true, size: 12 }],
  ]);
  const lstatFn = p => {
    const s = mockStatMap.get(p);
    if (!s) throw new Error('ENOENT');
    return s;
  };
  const statFn = p => {
    if (p === '/Users/demo/link-dir') return { isDirectory: () => true, size: 128 };
    return lstatFn(p);
  };

  assert.deepEqual(inspectLocalClipboardPath('/Users/demo/link-dir', { lstatFn, statFn }), {
    absPath: '/Users/demo/link-dir',
    name: 'link-dir',
    size: 0,
    type: '',
    isDirectory: true,
  });

  const spawner = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    queueMicrotask(() => {
      child.stdout.emit('data', JSON.stringify(['/Users/demo/a.mov', '/Users/demo/missing.mp4', '/Users/demo/Raw', '/Users/demo/link-dir']));
      child.emit('close', 0);
    });
    return child;
  };

  const resolved = await readClipboardLocalFiles({ spawner, lstatFn, statFn });
  assert.deepEqual(resolved, [
    { absPath: '/Users/demo/a.mov', name: 'a.mov', size: 60 * 1024 * 1024, type: 'video/quicktime', isDirectory: false },
    { absPath: '/Users/demo/Raw', name: 'Raw', size: 0, type: '', isDirectory: true },
    { absPath: '/Users/demo/link-dir', name: 'link-dir', size: 0, type: '', isDirectory: true },
  ]);
});

test('diffAcceptedItems distinguishes mentions, valid media, duplicate names, and blocking total-size errors', () => {
  const MB = 1024 * 1024;
  const res1 = diffAcceptedItems(
    [
      { absPath: '/Users/demo/app.ts', name: 'app.ts', size: 2048, type: 'text/x-typescript' },
      { absPath: '/Users/demo/pic.png', name: 'pic.png', size: 2 * MB, type: 'image/png' },
      { absPath: '/Users/demo/big.mov', name: 'big.mov', size: 80 * MB, type: 'video/quicktime' },
    ],
    { mediaNames: ['old.png'], mediaCount: 1, mentionPaths: [], mentionTexts: [], errors: [] },
    {
      mediaNames: ['old.png', 'pic.png'],
      mediaCount: 2,
      mentionPaths: ['/Users/demo/app.ts'],
      mentionTexts: ['@app.ts'],
      errors: ['File size exceeds 20MB limit'],
    },
  );
  assert.equal(res1.accepted.has('/Users/demo/app.ts'), true);
  assert.equal(res1.accepted.has('/Users/demo/pic.png'), true);
  assert.deepEqual(res1.unresolved.map(i => i.absPath), ['/Users/demo/big.mov']);

  const res2 = diffAcceptedItems(
    [{ absPath: '/Users/demo/audio.mp3', name: 'audio.mp3', size: 10 * MB, type: 'audio/mpeg' }],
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
  assert.deepEqual(res2.unresolved.map(i => i.absPath), ['/Users/demo/audio.mp3']);
});

// ---- Minimal DOM + Lexical + Fake Timer + Daemon Binding Harness for client.js end-to-end tests ----

function createHarness({
  hasGetPathForFile = true,
  agentCanReadLocalPaths = true,
  multiPane = false,
  clipboardItemsProvider = null,
  clipboardDelayMs = 40,
  compactTextContent = false,
} = {}) {
  let now = 1000;
  let nextTimerId = 1;
  const timers = new Map();
  let clipboardLookupCalls = 0;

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

  const observers = new Set();
  function notifyMutations(targetNode) {
    for (const obs of Array.from(observers)) {
      if (obs.root && obs.root.contains(targetNode)) {
        obs.callback([]);
      }
    }
  }

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.root = null;
    }
    observe(root) {
      this.root = root;
      observers.add(this);
    }
    disconnect() {
      observers.delete(this);
      this.root = null;
    }
  }

  class FakeNode {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.parentElement = null;
      this.children = [];
      this.attributes = new Map();
      this._textContent = '';
      this.isConnected = false;
      this._rect = { left: 0, top: 0, right: 600, bottom: 200, width: 600, height: 200 };
      this._listeners = new Map();
      this.classList = new Set();
      this.style = {};
      this.hidden = false;
      this.innerHTML = '';
      this.shadowRoot = null;
    }
    attachShadow() {
      const sr = new FakeElement('shadow-root');
      sr.isConnected = this.isConnected;
      this.shadowRoot = sr;
      return sr;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    removeAttribute(k) { this.attributes.delete(k); }
    _setConnected(val) {
      this.isConnected = val;
      if (this.shadowRoot) this.shadowRoot._setConnected(val);
      for (const c of this.children) c._setConnected(val);
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n.parentElement) n.remove();
        n.parentElement = this;
        n._setConnected(this.isConnected);
        this.children.push(n);
      }
      notifyMutations(this);
    }
    remove() {
      const parent = this.parentElement;
      if (!parent) return;
      const idx = parent.children.indexOf(this);
      if (idx >= 0) parent.children.splice(idx, 1);
      this.parentElement = null;
      this._setConnected(false);
      notifyMutations(parent);
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this.children.map(c => c.textContent).join(compactTextContent ? '' : ' ');
    }
    set textContent(v) {
      this.children = [];
      this._textContent = String(v);
      notifyMutations(this);
    }
    hasAttribute(k) { return this.attributes.has(k); }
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
        if (/^[a-z0-9-]+$/i.test(part)) {
          return this.tagName === part.toUpperCase();
        }
        const m = part.match(/^([a-z0-9-]*)?\[([^=\]]+)(?:="([^"]*)")?\]$/i);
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
    click() {
      this.dispatchEvent({ type: 'click', target: this });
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
    replace(nextNode) {
      if (!this._parent) return nextNode;
      const idx = this._parent._children.indexOf(this);
      if (idx >= 0) {
        nextNode._parent = this._parent;
        this._parent._children[idx] = nextNode;
      }
      this._parent = null;
      return nextNode;
    }
    setTextContent(nextText) {
      this.text = String(nextText);
    }
    getTextContent() {
      if (this._type === 'text') return this.text;
      if (this._type === 'linebreak') return '\n';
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
      insertPlainTextAtEnd(text) {
        const parts = String(text).replace(/\r\n?/g, '\n').split('\n');
        let last = root.getChildren()[root.getChildren().length - 1];
        if (!last) {
          last = new FakeParagraphNode();
          root.append(last);
        }
        if (parts[0]) last.append(new FakeTextNode(parts[0]));
        for (let i = 1; i < parts.length; i++) {
          const p = new FakeParagraphNode();
          if (parts[i]) p.append(new FakeTextNode(parts[i]));
          root.append(p);
        }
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

  const docHtml = new FakeElement('html');
  docHtml.isConnected = true;
  const docHead = new FakeElement('head');
  const docBody = new FakeElement('body');
  docHtml.append(docHead, docBody);
  const doc = {
    documentElement: docHtml,
    head: docHead,
    body: docBody,
    activeElement: null,
    createElement(tag) {
      const el = new FakeElement(tag);
      el.focus = () => { doc.activeElement = el; };
      return el;
    },
    querySelectorAll(sel) { return docHtml.querySelectorAll(sel); },
    querySelector(sel) { return docHtml.querySelector(sel); },
    dispatchEvent() {},
    createRange() { return { selectNodeContents() {}, collapse() {} }; },
  };

  function showUploadLimitModal({
    kind = 'file_size',
    maxBytes = 20 * 1024 * 1024,
    title = 'Upload exceeds size limit',
    body = 'This file exceeds the 20 MB upload limit.',
    includeCta = true,
    attachFiber = true,
  } = {}) {
    const portal = doc.createElement('div');
    const backdrop = doc.createElement('div');
    backdrop.setAttribute('data-modal-shell', '');
    backdrop.setAttribute('data-testid', 'modal-backdrop');

    const wrapper = doc.createElement('div');
    const popup = doc.createElement('div');
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('data-modal-shell', '');
    popup.setAttribute('data-testid', 'upload-limit-modal');

    const heading = doc.createElement('h2');
    heading.textContent = title;
    const desc = doc.createElement('p');
    desc.textContent = body;
    const footer = doc.createElement('div');
    const dismissBtn = doc.createElement('button');
    dismissBtn.setAttribute('data-testid', 'upload-limit-modal-dismiss');
    dismissBtn.textContent = includeCta ? 'Not now' : 'Got it';
    let dismissed = false;
    const closeModal = () => {
      dismissed = true;
      portal.remove();
    };
    dismissBtn.addEventListener('click', closeModal);
    footer.append(dismissBtn);

    let ctaBtn = null;
    if (includeCta) {
      ctaBtn = doc.createElement('button');
      ctaBtn.setAttribute('data-testid', 'upload-limit-modal-drive-cta');
      ctaBtn.textContent = 'Set up Google Drive';
      footer.append(ctaBtn);
    }

    if (attachFiber) {
      popup.__reactFiber$test = {
        return: {
          memoizedProps: {
            violation: kind ? { kind, maxBytes } : null,
            onClose: closeModal,
          },
          return: null,
        },
      };
    }

    popup.append(heading, desc, footer);
    wrapper.append(popup);
    portal.append(backdrop, wrapper);
    docBody.append(portal);
    // Simulate Base UI modal autofocus stealing focus from the composer.
    doc.activeElement = ctaBtn || dismissBtn;
    return { portal, backdrop, wrapper, popup, dismissBtn, ctaBtn, isDismissed: () => dismissed };
  }

  function createComposerPane(scopeName, initialLines = [], rect = { left: 0, top: 0, right: 600, bottom: 200, width: 600, height: 200 }) {
    const scope = new FakeElement('div');
    scope.setAttribute('data-media-drop-scope', scopeName);

    const inputBox = new FakeElement('div');
    inputBox.setAttribute('data-testid', 'agent-input-box');

    const floating = new FakeElement('div');
    const card = new FakeElement('div');
    card.classList.add('surface-composer-card');
    card._rect = rect;

    const editable = doc.createElement('div');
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

    function showAlert(titleText, message, { withIcons = false } = {}) {
      const alertCard = doc.createElement('div');
      const header = doc.createElement('div');
      if (withIcons) {
        const icon = doc.createElement('span');
        icon.classList.add('google-symbols');
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = 'error';
        header.append(icon);
      }
      const title = doc.createElement('span');
      title.textContent = titleText;
      const dismiss = doc.createElement('button');
      dismiss.setAttribute('aria-label', 'Dismiss');
      if (withIcons) {
        const closeIcon = doc.createElement('span');
        closeIcon.classList.add('google-symbols');
        closeIcon.setAttribute('aria-hidden', 'true');
        closeIcon.textContent = 'close';
        dismiss.append(closeIcon);
      }
      dismiss.addEventListener('click', () => {
        alertCard.remove();
      });
      header.append(title, dismiss);
      const body = doc.createElement('div');
      body.textContent = message;
      alertCard.append(header, body);
      floating.append(alertCard);
      return alertCard;
    }

    function showInvalidMedia(message, opts) {
      return showAlert('Invalid Media', message, opts);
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

    return { scope, inputBox, floating, card, editable, editor, mediaList, showAlert, showInvalidMedia, addMedia, setZipping };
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
    MutationObserver: FakeMutationObserver,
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

  if (clipboardItemsProvider) {
    win.__antigravityFileDropRequestV1 = (requestId) => {
      clipboardLookupCalls += 1;
      fakeSetTimeout(() => {
        const req = win.__antigravityFileDropV1?.takeRequest(requestId);
        if (!req || req.action !== 'readClipboardFiles') return;
        const items = typeof clipboardItemsProvider === 'function' ? clipboardItemsProvider() : clipboardItemsProvider;
        win.__antigravityFileDropV1?.complete(requestId, { ok: true, items: items || [] });
      }, clipboardDelayMs);
    };
  }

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

  function dispatchPaste(targetEl, { entries = [], plainText = '', htmlText = '', types = null, nativeHandler = null } = {}) {
    const files = entries.map(e => e.file);
    const items = entries.map(e => e.item);
    const computedTypes = types || [
      ...(files.length ? ['Files'] : []),
      ...(plainText ? ['text/plain'] : []),
      ...(htmlText ? ['text/html'] : []),
    ];
    const event = {
      type: 'paste',
      target: targetEl,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      clipboardData: {
        types: computedTypes,
        files,
        items,
        getData(mime) {
          if (mime === 'text/plain') return plainText;
          if (mime === 'text/html') return htmlText;
          return '';
        },
      },
    };
    for (const fn of Array.from(captureListeners.get('paste') || [])) fn(event);
    if (nativeHandler) nativeHandler(event);
    for (const fn of Array.from(bubbleListeners.get('paste') || [])) fn(event);
    return event;
  }

  function dispatchKeyDown(targetEl, { key = '', metaKey = false, ctrlKey = false, shiftKey = false } = {}) {
    const event = { type: 'keydown', target: targetEl, key, metaKey, ctrlKey, shiftKey };
    for (const fn of Array.from(captureListeners.get('keydown') || [])) fn(event);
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

  function getNoticeHost() {
    return docBody.querySelector('ag-file-drop-notice');
  }

  return {
    win,
    doc,
    pane1,
    pane2,
    makeFile,
    dispatchDrop,
    dispatchPaste,
    dispatchKeyDown,
    dispatchDragOver,
    advanceTimers,
    getNoticeHost,
    showUploadLimitModal,
    clipboardLookupCalls: () => clipboardLookupCalls,
    pendingTimerCount: () => timers.size,
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

test('Option A drop: >20MB video auto-dismisses non-blocking Invalid Media, inserts path, and shows auto-hiding corner toast', () => {
  const h = createHarness();
  const MB = 1024 * 1024;
  const video = h.makeFile({
    absPath: '/Users/demo/Movies/screen recording 01.mov',
    name: 'screen recording 01.mov',
    size: 55 * MB,
    type: 'video/quicktime',
  });

  // Unrelated native alert (MCP prompt error) must NEVER be auto-dismissed.
  h.pane1.showAlert('Error fetching MCP prompt', 'Network timeout');

  h.dispatchDrop(h.pane1.card, [video], {
    nativeHandler() {
      h.pane1.showInvalidMedia('File size exceeds 20MB limit');
    },
  });

  // Instant match via MutationObserver dismisses the Invalid Media card immediately without waiting.
  assert.equal(h.pane1.floating.children.length, 1);
  assert.match(h.pane1.floating.children[0].textContent, /Error fetching MCP prompt/);

  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Movies/screen recording 01.mov"',
    '',
  ]);
  const snap1 = h.win.__antigravityFileDropV1.inspect();
  assert.equal(snap1.totalInserted, 1);
  assert.equal(snap1.totalDismissedAlerts, 1);
  assert.equal(snap1.lastNotice.visible, true);
  assert.equal(snap1.lastNotice.title, '已转为本地路径');
  assert.match(snap1.lastNotice.detail, /超出原生 20MB 附件限制/);

  // Hovering the toast pauses auto-hide; mouseleave resumes and hides after countdown.
  const toastBox = h.getNoticeHost().shadowRoot.querySelector('.box');
  toastBox.dispatchEvent({ type: 'mouseenter' });
  h.advanceTimers(5000);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice.visible, true);

  toastBox.dispatchEvent({ type: 'mouseleave' });
  h.advanceTimers(2200);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice.visible, false);

  // Second consecutive drop reuses trailing blank line and refreshes toast.
  const video2 = h.makeFile({
    absPath: '/Users/demo/Movies/part2.mp4',
    name: 'part2.mp4',
    size: 80 * MB,
    type: 'video/mp4',
  });
  h.dispatchDrop(h.pane1.card, [video2], {
    nativeHandler() {
      h.pane1.showInvalidMedia('File size exceeds 20MB limit');
    },
  });
  h.advanceTimers(200);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Movies/screen recording 01.mov"',
    '"/Users/demo/Movies/part2.mp4"',
    '',
  ]);
  assert.equal(h.pane1.floating.children.length, 1);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice.visible, true);
  h.advanceTimers(3600);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice.visible, false);
});

test('non-empty composer: appends quoted path on a new trailing line and auto-dismisses Invalid Media', () => {
  const h = createHarness();
  h.pane1.editor.setLines(['帮我把这个视频剪辑成 1080p']);
  const MB = 1024 * 1024;
  const video = h.makeFile({
    absPath: '/Users/demo/Desktop/raw.mov',
    name: 'raw.mov',
    size: 42 * MB,
    type: 'video/quicktime',
  });

  h.dispatchDrop(h.pane1.card, [video], {
    nativeHandler() {
      h.pane1.showInvalidMedia('File size exceeds 20MB limit');
    },
  });

  h.advanceTimers(200);
  assert.equal(h.pane1.floating.children.length, 0);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '帮我把这个视频剪辑成 1080p',
    '"/Users/demo/Desktop/raw.mov"',
  ]);

  h.pane1.editor.setLines(['帮我处理', '']);
  const pdf = h.makeFile({
    absPath: '/Users/demo/Docs/deck.pdf',
    name: 'deck.pdf',
    size: 14 * MB,
    type: 'application/pdf',
  });
  h.dispatchDrop(h.pane1.card, [pdf], {
    nativeHandler() {
      h.pane1.showInvalidMedia('PDF file size exceeds 10MB limit');
    },
  });
  h.advanceTimers(200);
  assert.equal(h.pane1.floating.children.length, 0);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '帮我处理',
    '"/Users/demo/Docs/deck.pdf"',
  ]);
});

test('blocking total-size >20MB Invalid Media alert MUST remain visible and not be auto-dismissed', () => {
  const h = createHarness();
  const MB = 1024 * 1024;
  h.pane1.addMedia('existing.mp3');

  const secondAudio = h.makeFile({
    absPath: '/Users/demo/Audio/part2.mp3',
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

  h.advanceTimers(300);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Audio/part2.mp3"',
    '',
  ]);
  // Blocking alert must stay on screen so user knows attachments exceed 20MB send limit.
  assert.equal(h.pane1.floating.children.length, 1);
  assert.match(h.pane1.floating.children[0].textContent, /Total media size exceeds 20MB limit/);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalDismissedAlerts, 0);
});

test('mixed drop: valid async PNG is kept native while oversized MOV gets path fallback and Invalid Media closes', () => {
  const h = createHarness();
  const MB = 1024 * 1024;
  const img = h.makeFile({
    absPath: '/Users/demo/Desktop/shot.png',
    name: 'shot.png',
    size: 2 * MB,
    type: 'image/png',
  });
  const bigMov = h.makeFile({
    absPath: '/Users/demo/Movies/huge.mov',
    name: 'huge.mov',
    size: 120 * MB,
    type: 'video/quicktime',
  });

  h.dispatchDrop(h.pane1.card, [img, bigMov], {
    nativeHandler() {
      h.pane1.showInvalidMedia('File size exceeds 20MB limit');
      h.win.setTimeout(() => {
        h.pane1.addMedia('shot.png');
      }, 350);
    },
  });

  h.advanceTimers(150);
  assert.equal(h.pane1.floating.children.length, 0);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Movies/huge.mov"',
    '',
  ]);

  h.advanceTimers(2000);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Movies/huge.mov"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalInserted, 1);
});

test('Cmd+C / Cmd+V single oversized video: suppresses flash, auto-dismisses Invalid Media, inserts path + toast', async () => {
  const MB = 1024 * 1024;
  const h = createHarness({
    clipboardItemsProvider: () => [
      { absPath: '/Users/demo/Movies/clip.mov', name: 'clip.mov', size: 65 * MB, type: 'video/quicktime', isDirectory: false },
    ],
    clipboardDelayMs: 50,
  });

  // Simulate Chromium exposing the File object but getPathForFile returning empty string (daemon resolves it).
  const pastedFile = h.makeFile({ absPath: '', name: 'clip.mov', size: 65 * MB, type: 'video/quicktime' });
  let createdAlert = null;

  h.dispatchPaste(h.pane1.editable, {
    entries: [pastedFile],
    nativeHandler() {
      createdAlert = h.pane1.showInvalidMedia('File size exceeds 20MB limit');
    },
  });

  // While daemon lookup is pending, alert is temporarily hidden so it does not flash.
  assert.equal(createdAlert.style.display, 'none');

  h.advanceTimers(60);
  await flushMicrotasks();

  assert.equal(h.pane1.floating.children.length, 0);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Movies/clip.mov"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalPastesObserved, 1);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice.visible, true);
  assert.match(h.win.__antigravityFileDropV1.inspect().lastNotice.detail, /clip\.mov/);
});

test('Cmd+C / Cmd+V single supported small image stays 100% native with no path or toast', async () => {
  const MB = 1024 * 1024;
  const h = createHarness({
    clipboardItemsProvider: () => [
      { absPath: '/Users/demo/Desktop/shot.png', name: 'shot.png', size: 1.5 * MB, type: 'image/png', isDirectory: false },
    ],
    clipboardDelayMs: 40,
  });

  const img = h.makeFile({ absPath: '/Users/demo/Desktop/shot.png', name: 'shot.png', size: 1.5 * MB, type: 'image/png' });
  h.dispatchPaste(h.pane1.editable, {
    entries: [img],
    nativeHandler() {
      h.win.setTimeout(() => h.pane1.addMedia('shot.png'), 250);
    },
  });

  h.advanceTimers(60);
  await flushMicrotasks();
  h.advanceTimers(2200);

  assert.deepEqual(h.pane1.editor.getLines(), []);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalInserted, 0);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice, null);
});

test('Cmd+C / Cmd+V multiple oversized videos + folder: daemon resolves all, strips Finder filenames, inserts all paths', async () => {
  const MB = 1024 * 1024;
  const h = createHarness({
    clipboardItemsProvider: () => [
      { absPath: '/Users/demo/Movies/part1.mov', name: 'part1.mov', size: 48 * MB, type: 'video/quicktime', isDirectory: false },
      { absPath: '/Users/demo/Movies/part2.mov', name: 'part2.mov', size: 72 * MB, type: 'video/quicktime', isDirectory: false },
      { absPath: '/Users/demo/Movies/B-Roll', name: 'B-Roll', size: 0, type: '', isDirectory: true },
    ],
    clipboardDelayMs: 50,
  });

  // Chromium only passes the first file in clipboardData.files, while Finder also provides plain-text filenames.
  const firstOnly = h.makeFile({ absPath: '/Users/demo/Movies/part1.mov', name: 'part1.mov', size: 48 * MB, type: 'video/quicktime' });
  h.dispatchPaste(h.pane1.editable, {
    entries: [firstOnly],
    plainText: 'part1.mov\npart2.mov\nB-Roll',
    nativeHandler() {
      h.pane1.showInvalidMedia('File size exceeds 20MB limit');
      // Native PASTE_COMMAND falls through to text paste when text/plain is present alongside files.
      h.pane1.editor.insertPlainTextAtEnd('part1.mov\npart2.mov\nB-Roll');
    },
  });

  h.advanceTimers(60);
  await flushMicrotasks();

  assert.equal(h.pane1.floating.children.length, 0);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Movies/part1.mov"',
    '"/Users/demo/Movies/part2.mov"',
    '"/Users/demo/Movies/B-Roll"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice.title, '已将 3 项转为本地路径');
});

test('Cmd+C / Cmd+V mixed (small image + oversized video + folder): keeps native image, inserts remaining paths cleanly', async () => {
  const MB = 1024 * 1024;
  const h = createHarness({
    clipboardItemsProvider: () => [
      { absPath: '/Users/demo/Desktop/shot.png', name: 'shot.png', size: 1 * MB, type: 'image/png', isDirectory: false },
      { absPath: '/Users/demo/Movies/huge.mov', name: 'huge.mov', size: 90 * MB, type: 'video/quicktime', isDirectory: false },
      { absPath: '/Users/demo/Movies/Clips', name: 'Clips', size: 0, type: '', isDirectory: true },
    ],
    clipboardDelayMs: 40,
  });

  const img = h.makeFile({ absPath: '/Users/demo/Desktop/shot.png', name: 'shot.png', size: 1 * MB, type: 'image/png' });
  h.dispatchPaste(h.pane1.editable, {
    entries: [img],
    plainText: 'shot.png\nhuge.mov\nClips',
    nativeHandler() {
      // Native handles the first image asynchronously and inserts plain-text filenames.
      h.pane1.editor.insertPlainTextAtEnd('shot.png\nhuge.mov\nClips');
      h.win.setTimeout(() => h.pane1.addMedia('shot.png'), 250);
    },
  });

  h.advanceTimers(60);
  await flushMicrotasks();
  h.advanceTimers(2200);

  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Movies/huge.mov"',
    '"/Users/demo/Movies/Clips"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalInserted, 2);
});

test('Cmd+C / Cmd+V folders with no clipboardData.files (empty & non-empty composer): strips folder names and inserts quoted paths', async () => {
  const h = createHarness({
    clipboardItemsProvider: () => [
      { absPath: '/Users/demo/Projects/FootageA', name: 'FootageA', size: 0, type: '', isDirectory: true },
      { absPath: '/Users/demo/Projects/FootageB', name: 'FootageB', size: 0, type: '', isDirectory: true },
    ],
    clipboardDelayMs: 40,
  });

  // Case 1: Empty composer
  h.dispatchPaste(h.pane1.editable, {
    entries: [],
    plainText: 'FootageA\nFootageB',
    nativeHandler() {
      h.pane1.editor.insertPlainTextAtEnd('FootageA\nFootageB');
    },
  });
  h.advanceTimers(60);
  await flushMicrotasks();

  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Projects/FootageA"',
    '"/Users/demo/Projects/FootageB"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice.title, '已将 2 项转为本地路径');

  // Case 2: Non-empty composer with existing prompt text
  h.pane1.editor.setLines(['帮我整理这两个素材目录']);
  h.dispatchPaste(h.pane1.editable, {
    entries: [],
    plainText: 'FootageA\nFootageB',
    nativeHandler() {
      h.pane1.editor.insertPlainTextAtEnd('FootageA\nFootageB');
    },
  });
  h.advanceTimers(60);
  await flushMicrotasks();

  assert.deepEqual(h.pane1.editor.getLines(), [
    '帮我整理这两个素材目录',
    '"/Users/demo/Projects/FootageA"',
    '"/Users/demo/Projects/FootageB"',
  ]);
});

test('Cmd+C / Cmd+V guards: ignores plain text, screenshots without file URLs, Cmd+Shift+V, and unrelated inputs', async () => {
  const h = createHarness({
    clipboardItemsProvider: () => [],
    clipboardDelayMs: 30,
  });

  // 1. Plain text containing slash/path does not even query daemon.
  h.dispatchPaste(h.pane1.editable, {
    plainText: '/Users/demo/already/a/path.mov',
    nativeHandler() {
      h.pane1.editor.insertPlainTextAtEnd('/Users/demo/already/a/path.mov');
    },
  });
  assert.equal(h.clipboardLookupCalls(), 0);
  assert.deepEqual(h.pane1.editor.getLines(), ['/Users/demo/already/a/path.mov']);

  // 2. Single word plain text queries daemon, gets [], and leaves text completely untouched.
  h.pane1.editor.setLines([]);
  h.dispatchPaste(h.pane1.editable, {
    plainText: 'hello',
    nativeHandler() {
      h.pane1.editor.insertPlainTextAtEnd('hello');
    },
  });
  assert.equal(h.clipboardLookupCalls(), 1);
  h.advanceTimers(100);
  await flushMicrotasks();
  assert.deepEqual(h.pane1.editor.getLines(), ['hello']);

  // 3. Screenshot paste that fails natively restores suppressed alert when daemon confirms no file URLs.
  const shot = h.makeFile({ absPath: '', name: 'image.png', size: 2048, type: 'image/png' });
  let shotAlert = null;
  h.dispatchPaste(h.pane1.editable, {
    entries: [shot],
    nativeHandler() {
      shotAlert = h.pane1.showInvalidMedia('Failed to process image');
    },
  });
  assert.equal(shotAlert.style.display, 'none');
  h.advanceTimers(100);
  await flushMicrotasks();
  assert.equal(shotAlert.style.display, '');
  assert.equal(h.pane1.floating.children.length, 1);

  // 4. Cmd+Shift+V skips paste handling.
  const prevCalls = h.clipboardLookupCalls();
  h.dispatchKeyDown(h.pane1.editable, { key: 'v', metaKey: true, shiftKey: true });
  h.dispatchPaste(h.pane1.editable, { plainText: 'RawFootage' });
  assert.equal(h.clipboardLookupCalls(), prevCalls);

  // 5. Paste into unrelated <input> skips paste handling.
  const searchInput = h.doc.createElement('input');
  h.doc.body.append(searchInput);
  h.dispatchPaste(searchInput, { plainText: 'RawFootage' });
  assert.equal(h.clipboardLookupCalls(), prevCalls);
});

test('silent video decode failure and folder zipping still work cleanly with Option A toast', () => {
  const h = createHarness();
  const MB = 1024 * 1024;
  const corruptMp4 = h.makeFile({
    absPath: '/Users/demo/Movies/hevc-corrupt.mp4',
    name: 'hevc-corrupt.mp4',
    size: 5 * MB,
    type: 'video/mp4',
  });

  h.dispatchDrop(h.pane1.card, [corruptMp4], { nativeHandler() {} });
  h.advanceTimers(500);
  assert.deepEqual(h.pane1.editor.getLines(), []);

  h.advanceTimers(1400);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Movies/hevc-corrupt.mp4"',
    '',
  ]);
  assert.equal(h.win.__antigravityFileDropV1.inspect().lastNotice.visible, true);

  // Folder drop succeeds via native zipping -> no insertion, no new notice.
  const h2 = createHarness();
  const okFolder = h2.makeFile({ absPath: '/Users/demo/Projects/assets', name: 'assets', size: 0, isDirectory: true });
  h2.dispatchDrop(h2.pane1.card, [okFolder], {
    nativeHandler() {
      const statusEl = h2.pane1.setZipping('assets');
      h2.win.setTimeout(() => {
        statusEl.remove();
        h2.pane1.addMedia('assets.zip');
      }, 2200);
    },
  });
  h2.advanceTimers(3000);
  assert.deepEqual(h2.pane1.editor.getLines(), []);
  assert.equal(h2.win.__antigravityFileDropV1.inspect().totalInserted, 0);
  assert.equal(h2.win.__antigravityFileDropV1.inspect().lastNotice, null);
});

test('skips SSH remote windows, cider conversation drops, routes multi-pane drops, and cleans up completely', () => {
  const ssh = createHarness({ hasGetPathForFile: false });
  const f = ssh.makeFile({ absPath: '/Users/demo/big.mov', name: 'big.mov', size: 50 * 1024 * 1024 });
  ssh.dispatchDrop(ssh.pane1.card, [f]);
  ssh.dispatchPaste(ssh.pane1.editable, { entries: [f] });
  ssh.advanceTimers(2000);
  assert.deepEqual(ssh.pane1.editor.getLines(), []);

  const local = createHarness({ multiPane: true });
  const cider = local.makeFile({ absPath: '/Users/demo/big.mov', name: 'big.mov', size: 50 * 1024 * 1024 });
  local.dispatchDrop(local.pane1.card, [cider], { types: ['application/context-scope-item-cider'] });
  local.advanceTimers(2000);
  assert.deepEqual(local.pane1.editor.getLines(), []);

  const pane2Video = local.makeFile({ absPath: '/Users/demo/Movies/p2.mov', name: 'p2.mov', size: 50 * 1024 * 1024, type: 'video/quicktime' });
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
    '"/Users/demo/Movies/p2.mov"',
  ]);
  assert.equal(local.pane2.floating.children.length, 0);

  const unhandledEv = local.dispatchDragOver(local.pane1.card, { types: ['Files'], alreadyHandled: false });
  assert.equal(unhandledEv.defaultPrevented, true);
  assert.equal(unhandledEv.dataTransfer.dropEffect, 'copy');

  local.win.__antigravityFileDropV1.remove();
  assert.equal(local.win.__antigravityFileDropV1, undefined);
  assert.equal(local.getNoticeHost(), null);
  assert.equal(local.doc.querySelector('style[data-ag-file-drop-style="true"]'), null);
  assert.equal(local.doc.documentElement.getAttribute('data-ag-file-drop-suppress-limit-modal'), null);
  assert.equal(local.pendingTimerCount(), 0);
});

test('2.42+ pure helpers: parses compact Invalid Media text and classifies upload-limit modal violations', () => {
  // Real browser DOM concatenates adjacent blocks without spaces.
  assert.deepEqual(
    parseInvalidMediaCardText('Invalid MediaFile size exceeds 20MB limit'),
    { isInvalidMedia: true, message: 'File size exceeds 20MB limit' },
  );
  assert.deepEqual(
    parseInvalidMediaCardText(['Invalid Media', 'Total media size exceeds 20MB limit']),
    { isInvalidMedia: true, message: 'Total media size exceeds 20MB limit' },
  );
  assert.deepEqual(
    parseInvalidMediaCardText('Error fetching MCP promptNetwork timeout'),
    { isInvalidMedia: false, message: '' },
  );

  assert.equal(isBlockingUploadLimitViolation('total_size', ''), true);
  assert.equal(isBlockingUploadLimitViolation('file_size', ''), false);
  assert.equal(isBlockingUploadLimitViolation('attachment_count', ''), false);
  assert.equal(isBlockingUploadLimitViolation('folder_file_count', ''), false);
  assert.equal(isBlockingUploadLimitViolation('', "Combined attachments can't exceed 20 MB per message."), true);
  assert.equal(isBlockingUploadLimitViolation('', 'This file exceeds the 20 MB upload limit.'), false);

  assert.equal(isKnownUploadLimitModalText('Upload exceeds size limit This file exceeds the 20 MB upload limit.'), true);
  assert.equal(isKnownUploadLimitModalText('Settings General'), false);

  assert.equal(extractUploadLimitModalReason('file_size', '', 20 * 1024 * 1024), 'This file exceeds the 20 MB upload limit.');
  assert.equal(extractUploadLimitModalReason('total_size', ''), 'Total media size exceeds 20MB limit');
  assert.equal(extractUploadLimitModalReason('folder_depth', ''), 'Folder is nested too deeply');

  assert.equal(translateInvalidMediaReason('This file exceeds the 20 MB upload limit.'), '超出原生 20MB 附件限制');
  assert.equal(translateInvalidMediaReason('Invalid Media'), '');
});

test('2.42+ drop oversized video: parses compact DOM with icon glyphs, auto-dismisses upload-limit-modal, and restores focus', () => {
  const h = createHarness({ compactTextContent: true });
  const MB = 1024 * 1024;
  const video = h.makeFile({
    absPath: '/Users/demo/Videos/VID_20261220_191132_1.mp4',
    name: 'VID_20261220_191132_1.mp4',
    size: 88 * MB,
    type: 'video/mp4',
  });

  let modal = null;
  h.dispatchDrop(h.pane1.card, [video], {
    nativeHandler() {
      h.pane1.showInvalidMedia('File size exceeds 20MB limit', { withIcons: true });
      modal = h.showUploadLimitModal({
        kind: 'file_size',
        maxBytes: 20 * MB,
        title: 'Upload exceeds size limit',
        body: 'This file exceeds the 20 MB upload limit.',
      });
    },
  });

  assert.equal(modal.isDismissed(), true);
  assert.equal(h.doc.querySelector('[data-testid="upload-limit-modal"]'), null);
  assert.equal(h.pane1.floating.children.length, 0);
  // Even if modal autofocus runs after portal mount, focus guard restores focus to composer.
  h.advanceTimers(50);
  assert.equal(h.doc.activeElement, h.pane1.editable);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Videos/VID_20261220_191132_1.mp4"',
    '',
  ]);

  const snap = h.win.__antigravityFileDropV1.inspect();
  assert.equal(snap.totalInserted, 1);
  assert.equal(snap.totalDismissedAlerts, 1);
  assert.equal(snap.totalDismissedModals, 1);
  assert.equal(snap.lastNotice.title, '已转为本地路径');
  assert.equal(snap.lastNotice.detail, '超出原生 20MB 附件限制 · VID_20261220_191132_1.mp4');

  // After tail window completes, suppression attribute is released cleanly.
  h.advanceTimers(600);
  assert.equal(h.doc.documentElement.getAttribute('data-ag-file-drop-suppress-limit-modal'), null);
});

test('2.42+ Cmd+C / Cmd+V oversized video: suppresses upload-limit-modal during daemon lookup, then dismisses and restores focus', async () => {
  const MB = 1024 * 1024;
  const h = createHarness({
    compactTextContent: true,
    clipboardItemsProvider: () => [
      { absPath: '/Users/demo/Videos/clip_big.mp4', name: 'clip_big.mp4', size: 72 * MB, type: 'video/mp4', isDirectory: false },
    ],
    clipboardDelayMs: 50,
  });

  const pastedVideo = h.makeFile({
    absPath: '/Users/demo/Videos/clip_big.mp4',
    name: 'clip_big.mp4',
    size: 72 * MB,
    type: 'video/mp4',
  });
  let alertEl = null;
  let modal = null;

  h.dispatchPaste(h.pane1.editable, {
    entries: [pastedVideo],
    nativeHandler() {
      alertEl = h.pane1.showInvalidMedia('File size exceeds 20MB limit', { withIcons: true });
      modal = h.showUploadLimitModal({
        kind: 'file_size',
        maxBytes: 20 * MB,
      });
    },
  });

  // Zero-flash suppression active while daemon resolves clipboard files.
  assert.equal(h.doc.documentElement.getAttribute('data-ag-file-drop-suppress-limit-modal'), '1');
  assert.equal(alertEl.style.display, 'none');
  assert.equal(modal.popup.style.display, 'none');
  assert.equal(modal.backdrop.style.display, 'none');

  h.advanceTimers(60);
  await flushMicrotasks();

  assert.equal(modal.isDismissed(), true);
  assert.equal(h.pane1.floating.children.length, 0);
  assert.equal(h.doc.activeElement, h.pane1.editable);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Videos/clip_big.mp4"',
    '',
  ]);
  const snap = h.win.__antigravityFileDropV1.inspect();
  assert.equal(snap.totalDismissedModals, 1);
  assert.equal(snap.lastNotice.detail, '超出原生 20MB 附件限制 · clip_big.mp4');

  h.advanceTimers(600);
  assert.equal(h.doc.documentElement.getAttribute('data-ag-file-drop-suppress-limit-modal'), null);
});

test('2.42+ blocking total_size modal and compact Invalid Media card MUST NOT be suppressed or auto-dismissed', () => {
  const h = createHarness({ compactTextContent: true });
  const MB = 1024 * 1024;
  h.pane1.addMedia('existing.mp3');

  const secondAudio = h.makeFile({
    absPath: '/Users/demo/Audio/part2.mp3',
    name: 'part2.mp3',
    size: 12 * MB,
    type: 'audio/mpeg',
  });

  let modal = null;
  h.dispatchDrop(h.pane1.card, [secondAudio], {
    nativeHandler() {
      h.pane1.addMedia('part2.mp3');
      h.pane1.showInvalidMedia('Total media size exceeds 20MB limit', { withIcons: true });
      modal = h.showUploadLimitModal({
        kind: 'total_size',
        maxBytes: 20 * MB,
        title: 'Upload exceeds size limit',
        body: "Combined attachments can't exceed 20 MB per message.",
      });
    },
  });

  // Blocking modal immediately releases suppression and remains visible.
  assert.equal(modal.isDismissed(), false);
  assert.notEqual(modal.popup.style.display, 'none');
  assert.equal(h.doc.documentElement.getAttribute('data-ag-file-drop-suppress-limit-modal'), null);

  h.advanceTimers(600);
  assert.equal(modal.isDismissed(), false);
  assert.equal(h.pane1.floating.children.length, 1);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalDismissedAlerts, 0);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalDismissedModals, 0);
});

test('2.42+ oversized folder zipping failure auto-dismisses folder_file_count upload-limit-modal and inserts folder path', () => {
  const h = createHarness({ compactTextContent: true });
  const bigDir = h.makeFile({
    absPath: '/Users/demo/Projects/HugeAssets',
    name: 'HugeAssets',
    size: 0,
    isDirectory: true,
  });

  let modal = null;
  h.dispatchDrop(h.pane1.card, [bigDir], {
    nativeHandler() {
      const status = h.pane1.setZipping('HugeAssets');
      h.win.setTimeout(() => {
        status.remove();
        h.pane1.showInvalidMedia('Could not attach folder "HugeAssets": too many files', { withIcons: true });
        modal = h.showUploadLimitModal({
          kind: 'folder_file_count',
          title: 'Too many files to upload',
          body: '"HugeAssets" exceeds the 1,000-file folder limit.',
        });
      }, 900);
    },
  });

  h.advanceTimers(1100);
  assert.equal(modal.isDismissed(), true);
  assert.equal(h.pane1.floating.children.length, 0);
  assert.deepEqual(h.pane1.editor.getLines(), [
    '"/Users/demo/Projects/HugeAssets"',
    '',
  ]);
  const snap = h.win.__antigravityFileDropV1.inspect();
  assert.equal(snap.totalDismissedModals, 1);
  assert.equal(snap.lastNotice.title, '已转为本地文件夹路径');
});

test('2.42+ manual button upload-limit-modal outside drop/paste transaction is never touched', () => {
  const h = createHarness({ compactTextContent: true });
  const modal = h.showUploadLimitModal({
    kind: 'file_size',
    maxBytes: 20 * 1024 * 1024,
  });
  h.advanceTimers(1000);
  assert.equal(modal.isDismissed(), false);
  assert.equal(h.doc.documentElement.getAttribute('data-ag-file-drop-suppress-limit-modal'), null);
  assert.equal(h.win.__antigravityFileDropV1.inspect().totalDismissedModals, 0);
});
