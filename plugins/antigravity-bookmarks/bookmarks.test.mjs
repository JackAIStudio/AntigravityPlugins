import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  BookmarkStore,
  MAX_LABEL_LENGTH,
  isSupported,
  isValidStepIndex,
  isValidUuid,
  normalizeCid,
  sanitizeLabel,
} from './bookmarks.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');

test('isSupported checks >= 2.32.0', () => {
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.36.0'), true);
  assert.equal(isSupported('3.0.0-beta.1'), true);
  assert.equal(isSupported(''), false);
  assert.equal(isSupported(null), false);
});

test('normalizeCid, isValidStepIndex, and sanitizeLabel validate & normalize inputs', () => {
  assert.equal(normalizeCid(' 4AF56170-D161-4EC2-87E1-C28542126C96 '), '4af56170-d161-4ec2-87e1-c28542126c96');
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidStepIndex(0), true);
  assert.equal(isValidStepIndex(42), true);
  assert.equal(isValidStepIndex(-1), false);
  assert.equal(isValidStepIndex(1.5), false);
  assert.equal(sanitizeLabel('  hello \n\t  world  '), 'hello world');
  const longText = 'a'.repeat(MAX_LABEL_LENGTH + 30);
  const clipped = sanitizeLabel(longText);
  assert.equal(clipped.length, MAX_LABEL_LENGTH);
  assert.ok(clipped.endsWith('…'));
});

test('BookmarkStore persists toggle, enrich, remove, clear, sorting, and reloads cleanly from disk', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-bm-test-'));
  const filePath = path.join(tmpDir, 'bookmarks.json');
  const cidA = '4af56170-d161-4ec2-87e1-c28542126c96';
  const cidB = 'd15b8d2f-950d-4c86-9e61-28fee3f15519';

  try {
    const store = new BookmarkStore(filePath);
    assert.deepEqual(store.list(cidA), []);

    // Add out of order; list should stay sorted by stepIndex.
    const r1 = store.applyRequest({ action: 'toggle', cid: cidA.toUpperCase(), stepIndex: 18, label: '第二条收藏', timeMs: 1700000200000 }, 1001);
    assert.equal(r1.bookmarked, true);
    const r2 = store.applyRequest({ action: 'toggle', cid: cidA, stepIndex: 4, timeMs: 1700000100000 }, 1002);
    assert.equal(r2.bookmarked, true);
    assert.deepEqual(store.list(cidA).map(x => x.stepIndex), [4, 18]);

    // Enrich fills missing label without toggling bookmark off.
    const r3 = store.applyRequest({ action: 'enrich', cid: cidA, stepIndex: 4, label: '  第一条\n补全摘要  ' });
    assert.equal(r3.bookmarked, true);
    assert.equal(store.list(cidA)[0].label, '第一条 补全摘要');

    // Reload from disk verifies atomic persistence and file mode 0600.
    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);
    const reloaded = new BookmarkStore(filePath);
    assert.deepEqual(reloaded.list(cidA), store.list(cidA));

    // Toggle existing removes it; snapshotFor only returns requested ids.
    reloaded.applyRequest({ action: 'toggle', cid: cidB, stepIndex: 0, label: '另一会话' }, 1003);
    const r4 = reloaded.applyRequest({ action: 'toggle', cid: cidA, stepIndex: 18 });
    assert.equal(r4.bookmarked, false);
    assert.deepEqual(reloaded.list(cidA).map(x => x.stepIndex), [4]);

    const snap = reloaded.snapshotFor([cidA]);
    assert.deepEqual(Object.keys(snap), [cidA]);
    assert.equal(snap[cidA].length, 1);

    // Clear removes entire conversation key cleanly.
    reloaded.applyRequest({ action: 'clear', cid: cidA });
    assert.deepEqual(reloaded.list(cidA), []);
    const afterClear = new BookmarkStore(filePath);
    assert.deepEqual(afterClear.list(cidA), []);
    assert.equal(afterClear.list(cidB).length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BookmarkStore tolerates corrupted JSON gracefully', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-bm-corrupt-'));
  const filePath = path.join(tmpDir, 'bookmarks.json');
  try {
    fs.writeFileSync(filePath, '{not valid json');
    const store = new BookmarkStore(filePath);
    assert.equal(store.conversations.size, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---- Minimal DOM & React Fiber harness for client.js end-to-end tests ----

function createFakeDom({ pathname = '/c/4af56170-d161-4ec2-87e1-c28542126c96', store } = {}) {
  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.isTrusted = init.isTrusted !== undefined ? Boolean(init.isTrusted) : true;
      this.altKey = Boolean(init.altKey);
      this.shiftKey = Boolean(init.shiftKey);
      this.ctrlKey = Boolean(init.ctrlKey);
      this.metaKey = Boolean(init.metaKey);
      this.key = init.key || '';
      this.defaultPrevented = false;
      this.propagationStopped = false;
      this.target = null;
      this.currentTarget = null;
      this._path = [];
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this.propagationStopped = true; }
    composedPath() { return this._path; }
  }

  function matchSingleSelector(el, sel, scopeRoot = null) {
    sel = sel.trim();
    if (!sel) return false;
    if (sel.startsWith(':scope > ')) {
      if (el.parentElement !== scopeRoot) return false;
      sel = sel.slice(9).trim();
    }
    // Support simple descendant selector "A > B" or "A B"
    if (sel.includes(' > ')) {
      const [parentSel, ...rest] = sel.split(' > ');
      const childSel = rest.join(' > ');
      if (!matchSingleSelector(el, childSel, scopeRoot)) return false;
      return Boolean(el.parentElement && matchSingleSelector(el.parentElement, parentSel, scopeRoot));
    }
    if (sel.includes(' ')) {
      const parts = sel.split(/\s+/);
      const last = parts.pop();
      if (!matchSingleSelector(el, last, scopeRoot)) return false;
      const ancSel = parts.join(' ');
      let cur = el.parentElement;
      while (cur) {
        if (matchSingleSelector(cur, ancSel, scopeRoot)) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    // Handle :not([...])
    let working = sel;
    const notMatches = [...working.matchAll(/:not\(([^)]+)\)/g)];
    working = working.replace(/:not\([^)]+\)/g, '');
    for (const m of notMatches) {
      if (matchSingleSelector(el, m[1], scopeRoot)) return false;
    }

    const parts = working.match(/(?:\[[^\]]+\]|\.[A-Za-z0-9_\\/-]+|[A-Za-z0-9_-]+)/g) || [];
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

  function matchSelectorList(el, selector, scopeRoot = null) {
    return selector.split(',').some(s => matchSingleSelector(el, s, scopeRoot));
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.parentElement = null;
      this.parentNode = null;
      this.children = [];
      this.childNodes = this.children;
      this.attrs = new Map();
      this.style = { cssText: '' };
      this.className = '';
      this.disabled = false;
      this.hidden = false;
      this.title = '';
      this.type = '';
      this._textContent = '';
      this._innerHTML = '';
      this.shadowRoot = null;
      this._listeners = new Map();
      this.onclick = null;
      this._rect = { left: 10, top: 200, right: 38, bottom: 230, width: 28, height: 30 };
    }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() {
      if (!this.parentElement) return null;
      const i = this.parentElement.children.indexOf(this);
      return i >= 0 ? this.parentElement.children[i + 1] || null : null;
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentElement || cur.host || null;
      }
      return false;
    }
    get offsetWidth() { return this._rect.width; }
    get textContent() {
      if (this.children.length) return this.children.map(c => c.textContent).join('');
      return this._textContent;
    }
    set textContent(val) {
      this._textContent = String(val ?? '');
      if (this._textContent === '') {
        for (const c of this.children) { c.parentElement = null; c.parentNode = null; }
        this.children.length = 0;
      }
    }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(val) { this._innerHTML = String(val ?? ''); }
    getBoundingClientRect() { return { ...this._rect }; }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'class') this.className = String(v);
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    matches(sel) { return matchSelectorList(this, sel, null); }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur instanceof FakeElement && matchSelectorList(cur, sel, null)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue;
        if (node.parentElement) node.remove();
        node.parentElement = this;
        node.parentNode = this;
        this.children.push(node);
      }
    }
    insertBefore(node, ref) {
      if (!ref) return this.append(node);
      if (node.parentElement) node.remove();
      const idx = this.children.indexOf(ref);
      node.parentElement = this;
      node.parentNode = this;
      if (idx < 0) this.children.push(node);
      else this.children.splice(idx, 0, node);
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
      this.parentNode = null;
    }
    cloneNode(deep = false) {
      const copy = new FakeElement(this.tagName);
      copy.className = this.className;
      copy._textContent = this._textContent;
      for (const [k, v] of this.attrs) copy.attrs.set(k, v);
      if (deep) {
        for (const ch of this.children) copy.append(ch.cloneNode(true));
      }
      return copy;
    }
    attachShadow() {
      const sr = new FakeElement('shadow-root');
      sr.host = this;
      this.shadowRoot = sr;
      return sr;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (matchSelectorList(child, sel, this)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? 'c' : 'b'}`;
      if (!this._listeners.has(key)) this._listeners.set(key, new Set());
      this._listeners.get(key).add(fn);
    }
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? 'c' : 'b'}`;
      this._listeners.get(key)?.delete(fn);
    }
    dispatchEvent(event) {
      event.target = this;
      const chain = [];
      let cur = this;
      while (cur) {
        chain.push(cur);
        cur = cur.parentElement || cur.host || null;
      }
      event._path = chain;

      // Window capture first
      for (const fn of win._listeners.get(`${event.type}:c`) || []) {
        if (event.propagationStopped) break;
        event.currentTarget = win;
        fn(event);
      }
      // Element capture down to target
      for (const node of [...chain].reverse()) {
        if (event.propagationStopped) break;
        for (const fn of node._listeners.get(`${event.type}:c`) || []) {
          if (event.propagationStopped) break;
          event.currentTarget = node;
          fn(event);
        }
      }
      // Target + bubble
      for (const node of chain) {
        if (event.propagationStopped) break;
        event.currentTarget = node;
        if (event.type === 'click' && typeof node.onclick === 'function') node.onclick(event);
        for (const fn of node._listeners.get(`${event.type}:b`) || []) {
          if (event.propagationStopped) break;
          fn(event);
        }
        if (!event.bubbles) break;
      }
      if (event.bubbles && !event.propagationStopped) {
        for (const fn of win._listeners.get(`${event.type}:b`) || []) {
          if (event.propagationStopped) break;
          event.currentTarget = win;
          fn(event);
        }
      }
      return !event.defaultPrevented;
    }
  }

  const html = new FakeElement('html');
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  html.append(head, body);

  const doc = {
    documentElement: html,
    head,
    body,
    activeElement: body,
    createElement: tag => new FakeElement(tag),
    querySelector: sel => html.querySelector(sel),
    querySelectorAll: sel => html.querySelectorAll(sel),
  };

  const win = {
    window: null,
    top: null,
    document: doc,
    location: { hostname: '127.0.0.1', pathname },
    innerWidth: 1280,
    innerHeight: 800,
    Element: FakeElement,
    Node: FakeElement,
    crypto: globalThis.crypto,
    Intl: globalThis.Intl,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)),
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    _listeners: new Map(),
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? 'c' : 'b'}`;
      if (!this._listeners.has(key)) this._listeners.set(key, new Set());
      this._listeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? 'c' : 'b'}`;
      this._listeners.get(key)?.delete(fn);
    },
    dispatchEvent(event) {
      event.target = event.target || body;
      for (const fn of this._listeners.get(`${event.type}:c`) || []) fn(event);
      for (const fn of this._listeners.get(`${event.type}:b`) || []) fn(event);
      return !event.defaultPrevented;
    },
  };
  win.window = win;
  win.top = win;

  // Wire CDP binding backed by BookmarkStore if provided.
  const bindingCalls = [];
  win.__antigravityBookmarksRequestV1 = requestId => {
    bindingCalls.push(requestId);
    const api = win.__antigravityBookmarksV1;
    const req = api?.takeRequest(requestId);
    if (!req) return;
    if (req.action === 'sync') {
      const items = store ? store.snapshotFor([req.cid]) : {};
      api.update({ supported: true, message: '', revision: store?.revision || 1, bookmarks: items });
      api.complete(requestId, { ok: true, action: 'sync' });
      return;
    }
    if (store) {
      const result = store.applyRequest(req);
      api.complete(requestId, result);
      api.update({ supported: true, message: '', revision: store.revision, bookmarks: store.snapshotFor([req.cid]) });
    }
  };

  return { win, doc, FakeElement, FakeEvent, bindingCalls };
}

test('client.js end-to-end: dot highlighting, right-click & Alt+click toggle, card/group/toolbar buttons, popover jump, shortcuts, and clean remove', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-bm-e2e-'));
  const store = new BookmarkStore(path.join(tmpDir, 'bookmarks.json'));
  const cid = '4af56170-d161-4ec2-87e1-c28542126c96';

  try {
    const { win, doc, FakeElement, FakeEvent } = createFakeDom({ pathname: `/c/${cid}`, store });

    const turns = [
      { startStepIndex: 0, startTimeMs: 1700000000000 },
      { startStepIndex: 6, startTimeMs: 1700000060000 },
      { startStepIndex: 14, startTimeMs: 1700000120000 },
      { startStepIndex: 22, startTimeMs: 1700000180000 },
    ];
    const jumpedTo = [];
    const sections = {
      sections: new Map(),
      startStepIndexByElement: new WeakMap(),
      pendingDetach: new Set(),
    };
    const navCtx = {
      turns,
      total: turns.length,
      activeIndex: 1,
      jumpTo: idx => { jumpedTo.push(idx); navCtx.activeIndex = idx; return true; },
      getTurnQueryArg: idx => ({
        conversationId: cid,
        turnIndex: idx,
        startStepIndex: turns[idx].startStepIndex,
        fetch: async ({ stepIndices }) => ({
          turns: stepIndices.map(s => ({
            startStepIndex: s,
            firstStep: { step: { case: 'userInput', value: { userResponse: `异步拉取的第 ${idx + 1} 轮摘要` } } },
          })),
        }),
      }),
    };

    const providerFiber = {
      memoizedProps: { value: navCtx, conversationId: cid, turns, sections },
      return: null,
    };

    // Build turn 1 section + toolbar DOM
    const turnSection1 = new FakeElement('div');
    const userStep1 = new FakeElement('div');
    userStep1.setAttribute('data-testid', 'user-input-step');
    const bubble1 = new FakeElement('div');
    bubble1.className = 'agy-user-bubble-frame';
    bubble1.textContent = '帮我把这段口播稿改成更像我的风格';
    userStep1.append(bubble1);

    const toolbar1 = new FakeElement('div');
    toolbar1.setAttribute('data-testid', 'cascade-system-message-toolbar');
    const btnGroup1 = new FakeElement('div');
    const copyBtn1 = new FakeElement('button');
    copyBtn1.setAttribute('aria-label', 'Copy');
    btnGroup1.append(copyBtn1);
    toolbar1.append(btnGroup1);
    turnSection1.append(userStep1, toolbar1);
    doc.body.append(turnSection1);

    sections.sections.set('sec-1', { element: turnSection1, startStepIndex: 6 });
    sections.startStepIndexByElement.set(turnSection1, 6);
    toolbar1.__reactFiber$test = {
      memoizedProps: { steps: [{ metadata: { sourceTrajectoryStepInfo: { stepIndex: 9 } } }], cascadeId: cid },
      return: providerFiber,
    };

    // Build conversation-navigator with 2 dots + 1 collapsed chapter bar (covering turns 2..4)
    const nav = new FakeElement('nav');
    nav.setAttribute('data-testid', 'conversation-navigator');
    nav.__reactFiber$test = { memoizedProps: {}, return: providerFiber };

    const ol = new FakeElement('ol');
    const dot0 = new FakeElement('button');
    dot0.setAttribute('data-testid', 'conversation-navigator-turn');
    dot0.setAttribute('data-turn-index', '0');
    dot0.append(new FakeElement('span'));

    const dot1 = new FakeElement('button');
    dot1.setAttribute('data-testid', 'conversation-navigator-turn');
    dot1.setAttribute('data-turn-index', '1');
    dot1.setAttribute('data-active', 'true');
    dot1.append(new FakeElement('span'));

    const groupBtn = new FakeElement('button');
    groupBtn.setAttribute('data-testid', 'conversation-navigator-group');
    groupBtn.setAttribute('data-group-key', 'chapter:14');
    groupBtn.append(new FakeElement('span'));
    groupBtn.__reactFiber$test = {
      memoizedProps: { chapter: { key: 'chapter:14', startIndex: 2, endIndexExclusive: 4 } },
      return: providerFiber,
    };

    ol.append(dot0, dot1, groupBtn);
    nav.append(ol);
    doc.body.append(nav);

    // Build hover preview card for turn 0
    const popoverWrap = new FakeElement('div');
    const card0 = new FakeElement('button');
    card0.setAttribute('data-testid', 'conversation-navigator-card');
    const cardTitle0 = new FakeElement('span');
    cardTitle0.className = 'font-medium';
    cardTitle0.textContent = '第一轮的原始需求说明';
    card0.append(cardTitle0);
    card0.__reactFiber$test = {
      memoizedProps: { arg: { conversationId: cid, turnIndex: 0, startStepIndex: 0 } },
      return: providerFiber,
    };
    popoverWrap.append(card0);
    doc.body.append(popoverWrap);

    // Build chapter group card for turn 2 (stepIndex 14)
    const groupCard = new FakeElement('div');
    groupCard.setAttribute('data-testid', 'conversation-navigator-group-card');
    const ul = new FakeElement('ul');
    const li2 = new FakeElement('li');
    const rowBtn2 = new FakeElement('button');
    const rowText2 = new FakeElement('span');
    rowText2.className = 'truncate';
    rowText2.textContent = '第三轮：探讨变色和收藏清单方案';
    rowBtn2.append(rowText2);
    rowBtn2.__reactFiber$test = {
      memoizedProps: { arg: { conversationId: cid, turnIndex: 2, startStepIndex: 14 } },
      return: providerFiber,
    };
    li2.append(rowBtn2);
    ul.append(li2);
    groupCard.append(ul);
    doc.body.append(groupCard);

    // Evaluate client.js
    vm.runInNewContext(clientSource, win);
    const api = win.__antigravityBookmarksV1;
    assert.ok(api);

    // Initial state: rail trigger hidden, no dots highlighted
    const railTrigger = nav.querySelector('ag-bookmark-rail-trigger');
    assert.ok(railTrigger);
    assert.equal(railTrigger.hidden, true);
    assert.equal(dot1.getAttribute('data-ag-bookmarked'), null);

    // 1. Click toolbar bookmark button on turn 1 (stepIndex 6)
    const tbHost = toolbar1.querySelector('ag-bookmark-toolbar-btn');
    assert.ok(tbHost);
    const tbBtn = tbHost.shadowRoot.querySelector('button');
    tbBtn.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }));

    assert.equal(dot1.getAttribute('data-ag-bookmarked'), '1');
    assert.equal(bubble1.getAttribute('data-ag-turn-bookmarked'), '1');
    assert.equal(tbBtn.getAttribute('data-active'), '1');
    assert.equal(railTrigger.hidden, false);
    assert.equal(store.list(cid).length, 1);
    assert.equal(store.list(cid)[0].stepIndex, 6);
    assert.equal(store.list(cid)[0].label, '帮我把这段口播稿改成更像我的风格');

    // 2. Click hover preview card footer button for turn 0 (stepIndex 0)
    const cardFooter = popoverWrap.querySelector('ag-bookmark-card-footer');
    assert.ok(cardFooter);
    const cardToggleBtn = cardFooter.shadowRoot.querySelector('button');
    cardToggleBtn.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(dot0.getAttribute('data-ag-bookmarked'), '1');
    assert.equal(cardToggleBtn.getAttribute('data-active'), '1');
    assert.equal(store.list(cid).length, 2);
    assert.equal(store.list(cid)[0].label, '第一轮的原始需求说明');

    // 3. Click chapter group row bookmark button for turn 2 (stepIndex 14) -> group bar highlights!
    const rowHost = li2.querySelector('ag-bookmark-row-btn');
    assert.ok(rowHost);
    rowHost.shadowRoot.querySelector('button').dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(groupBtn.getAttribute('data-ag-bm-group'), '1');
    assert.equal(groupBtn.getAttribute('data-ag-bm-count'), '1');
    assert.equal(li2.getAttribute('data-ag-bookmarked'), '1');
    assert.equal(store.list(cid).length, 3);

    // 4. Right-click dot0 toggles it off
    const ctxEv = new FakeEvent('contextmenu', { bubbles: true, cancelable: true });
    dot0.dispatchEvent(ctxEv);
    assert.equal(ctxEv.defaultPrevented, true);
    assert.equal(dot0.getAttribute('data-ag-bookmarked'), null);
    assert.equal(store.list(cid).length, 2);

    // 5. Alt+click dot0 toggles it back on
    const altEv = new FakeEvent('click', { bubbles: true, cancelable: true, altKey: true });
    dot0.dispatchEvent(altEv);
    assert.equal(altEv.defaultPrevented, true);
    assert.equal(dot0.getAttribute('data-ag-bookmarked'), '1');
    assert.equal(store.list(cid).length, 3);

    // 6. Open ★ N popover & jump to turn 2 (stepIndex 14)
    const railBtn = railTrigger.shadowRoot.querySelector('button');
    railBtn.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }));
    const popHost = doc.body.querySelector('ag-bookmark-popover');
    assert.ok(popHost);
    assert.equal(popHost.style.display, 'block');
    const jumpBtns = popHost.shadowRoot.querySelectorAll('.jump');
    assert.equal(jumpBtns.length, 3);
    jumpBtns[2].dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }));
    assert.deepEqual(jumpedTo, [2]);
    assert.equal(popHost.style.display, 'none');

    // 7. Keyboard shortcut Option+Shift+ArrowUp jumps to previous bookmarked turn (turn 1)
    const keyUp = new FakeEvent('keydown', { bubbles: true, cancelable: true, altKey: true, shiftKey: true, key: 'ArrowUp' });
    win.dispatchEvent(keyUp);
    assert.equal(keyUp.defaultPrevented, true);
    assert.deepEqual(jumpedTo, [2, 1]);

    // 8. When focus is inside an editable input, Option+Shift+ArrowDown must NOT be intercepted
    const editor = new FakeElement('div');
    editor.setAttribute('contenteditable', 'true');
    doc.body.append(editor);
    doc.activeElement = editor;
    const keyInInput = new FakeEvent('keydown', { bubbles: true, cancelable: true, altKey: true, shiftKey: true, key: 'ArrowDown' });
    keyInInput.target = editor;
    win.dispatchEvent(keyInInput);
    assert.equal(keyInInput.defaultPrevented, false);
    assert.deepEqual(jumpedTo, [2, 1]);

    // 9. Clean remove restores DOM completely
    api.remove();
    assert.equal(win.__antigravityBookmarksV1, undefined);
    assert.equal(doc.head.querySelector('#ag-bookmarks-style-v1'), null);
    assert.equal(nav.querySelector('ag-bookmark-rail-trigger'), null);
    assert.equal(toolbar1.querySelector('ag-bookmark-toolbar-btn'), null);
    assert.equal(dot0.getAttribute('data-ag-bookmarked'), null);
    assert.equal(groupBtn.getAttribute('data-ag-bm-group'), null);
    assert.equal(bubble1.getAttribute('data-ag-turn-bookmarked'), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
