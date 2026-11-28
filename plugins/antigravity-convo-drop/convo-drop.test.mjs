import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  buildConversationDropPayload,
  CIDER_SCOPE_ITEM_MIME,
  formatProtoTimestamp,
  isSupported,
  isValidUuid,
  resolveConversationTitle,
} from './convo-drop.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');

test('isSupported validates minimum Antigravity version >= 2.32.0', () => {
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.36.0'), true);
  assert.equal(isSupported('3.0.0-rc.1'), true);
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported(''), false);
  assert.equal(isSupported(null), false);
});

test('isValidUuid accepts canonical UUIDs and rejects malformed strings', () => {
  assert.equal(isValidUuid('70df4f9a-fe26-4d07-9f5b-94ef03dfe79b'), true);
  assert.equal(isValidUuid('  B060D411-88E6-4D99-9CE3-A7548765A5B8 '), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid(''), false);
});

test('formatProtoTimestamp converts protobuf Timestamp objects (BigInt/number/string) to RFC3339', () => {
  assert.equal(
    formatProtoTimestamp({ seconds: 1795876230n, nanos: 574502000 }),
    '2026-11-28T14:30:30.574502Z',
  );
  assert.equal(
    formatProtoTimestamp({ seconds: '1700000000', nanos: 0 }),
    '2023-11-14T22:13:20Z',
  );
  assert.equal(
    formatProtoTimestamp({ seconds: 1700000000, nanos: 12000000 }),
    '2023-11-14T22:13:20.012Z',
  );
  assert.equal(
    formatProtoTimestamp('2026-11-28T14:30:30Z'),
    '2026-11-28T14:30:30Z',
  );
  assert.equal(formatProtoTimestamp({ seconds: 1700000000, nanos: -1 }), '');
  assert.equal(formatProtoTimestamp({ seconds: 'bad', nanos: 0 }), '');
  assert.equal(formatProtoTimestamp(null), '');
});

test('resolveConversationTitle prioritizes annotations.title over summary and fallback', () => {
  assert.equal(
    resolveConversationTitle({ annotations: { title: '  自定义标题  ' }, summary: '自动摘要' }, 'DOM 标题'),
    '自定义标题',
  );
  const longSummary = '这是一个非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常非常长的自动生成摘要标题用于测试截断行为';
  const resolvedLong = resolveConversationTitle({ summary: longSummary }, 'DOM 标题');
  assert.equal(resolvedLong.length, 61);
  assert.ok(resolvedLong.endsWith('\u2026'));

  assert.equal(resolveConversationTitle(null, '  行内   标题  '), '行内 标题');
  assert.equal(resolveConversationTitle(null, ''), 'conversation');
});

test('buildConversationDropPayload produces valid ContextScopeItem Proto3 JSON', () => {
  const json = buildConversationDropPayload({
    cascadeId: 'b060d411-88e6-4d99-9ce3-a7548765a5b8',
    title: '平台音频归一化处理机制',
    lastModifiedTime: { seconds: 1795876230n, nanos: 574502000 },
    source: 'cli',
  });
  assert.deepEqual(JSON.parse(json), {
    conversation: {
      id: 'b060d411-88e6-4d99-9ce3-a7548765a5b8',
      title: '平台音频归一化处理机制',
      lastModifiedTime: '2026-11-28T14:30:30.574502Z',
      source: 'cli',
    },
  });

  const minimal = buildConversationDropPayload({
    cascadeId: '70df4f9a-fe26-4d07-9f5b-94ef03dfe79b',
    title: '',
  });
  assert.deepEqual(JSON.parse(minimal), {
    conversation: {
      id: '70df4f9a-fe26-4d07-9f5b-94ef03dfe79b',
      title: 'conversation',
    },
  });

  assert.throws(() => buildConversationDropPayload({ cascadeId: 'invalid', title: 'x' }), /无效的会话编号/);
});

// Minimal DOM + Event harness to test client.js end-to-end state machine without browser dependencies.
function createMockBrowserEnv() {
  class MockEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.defaultPrevented = false;
      this.propagationStopped = false;
      this.immediateStopped = false;
      this.target = null;
      Object.assign(this, init);
    }
    preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
    stopPropagation() { this.propagationStopped = true; }
    stopImmediatePropagation() { this.propagationStopped = true; this.immediateStopped = true; }
  }

  class MockDataTransfer {
    constructor() { this._map = new Map(); }
    get types() { return [...this._map.keys()]; }
    setData(type, val) { this._map.set(type, String(val)); }
    getData(type) { return this._map.get(type) ?? ''; }
  }

  class MockNode {
    constructor(tag = 'DIV') {
      this.tagName = tag.toUpperCase();
      this.parentElement = null;
      this.children = [];
      this.attrs = new Map();
      this.style = {};
      this.className = '';
      this.textContent = '';
      this.shadowRoot = null;
      this._listeners = { capture: new Map(), bubble: new Map() };
      this._rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    removeAttribute(k) { this.attrs.delete(k); }
    hasAttribute(k) { return this.attrs.has(k); }
    getBoundingClientRect() { return this._rect; }
    attachShadow() { this.shadowRoot = new MockNode('SHADOW'); return this.shadowRoot; }
    append(...nodes) {
      for (const n of nodes) {
        if (n.parentElement) n.remove();
        n.parentElement = this;
        this.children.push(n);
      }
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    matches(selector) {
      return selector.split(',').map(s => s.trim()).some(part => matchSimple(this, part));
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
      const walk = node => {
        for (const ch of node.children) {
          if (ch.matches(selector)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    focus() { doc.activeElement = this; }
    addEventListener(type, fn, capture = false) {
      const bucket = capture ? this._listeners.capture : this._listeners.bubble;
      if (!bucket.has(type)) bucket.set(type, []);
      bucket.get(type).push(fn);
    }
    removeEventListener(type, fn, capture = false) {
      const bucket = capture ? this._listeners.capture : this._listeners.bubble;
      const arr = bucket.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    }
    dispatchEvent(event) {
      event.target = this;
      const chain = [];
      for (let cur = this; cur; cur = cur.parentElement) chain.push(cur);
      // Capture phase from window -> root -> target
      const capturePath = [win, ...chain.slice().reverse()];
      for (const node of capturePath) {
        const list = [...(node._listeners.capture.get(event.type) || [])];
        for (const fn of list) {
          fn(event);
          if (event.immediateStopped) return !event.defaultPrevented;
        }
        if (event.propagationStopped) return !event.defaultPrevented;
      }
      // Bubble phase from target -> window
      const bubblePath = event.bubbles ? [...chain, win] : [this];
      for (const node of bubblePath) {
        const list = [...(node._listeners.bubble.get(event.type) || [])];
        for (const fn of list) {
          fn(event);
          if (event.immediateStopped) return !event.defaultPrevented;
        }
        if (event.propagationStopped) return !event.defaultPrevented;
      }
      return !event.defaultPrevented;
    }
  }

  function matchSimple(el, sel) {
    if (!sel) return false;
    // Handle chained tag/class/attr tokens like div[a="b"] or .surface-composer-card
    const tokens = sel.match(/(?:\.[a-zA-Z0-9_-]+|\[[^\]]+\]|^[a-zA-Z0-9_-]+)/g) || [];
    if (!tokens.length) return false;
    return tokens.every(tok => {
      if (tok.startsWith('.')) {
        return el.className.split(/\s+/).includes(tok.slice(1));
      }
      if (tok.startsWith('[')) {
        const m = tok.match(/^\[([^=\]]+)(?:(\*)?="([^"]*)")?\]$/);
        if (!m) return false;
        const [, attr, containsOp, expected] = m;
        if (expected === undefined) return el.hasAttribute(attr);
        const actual = el.getAttribute(attr);
        if (actual === null) return false;
        return containsOp ? actual.includes(expected) : actual === expected;
      }
      return el.tagName === tok.toUpperCase();
    });
  }

  const html = new MockNode('HTML');
  const head = new MockNode('HEAD');
  const body = new MockNode('BODY');
  html.append(head, body);

  const doc = {
    documentElement: html,
    head,
    body,
    activeElement: body,
    createElement: tag => new MockNode(tag),
    querySelector: sel => html.querySelector(sel),
    querySelectorAll: sel => html.querySelectorAll(sel),
  };

  const win = {
    location: { hostname: '127.0.0.1', pathname: '/c/70df4f9a-fe26-4d07-9f5b-94ef03dfe79b' },
    document: doc,
    Node: MockNode,
    Element: MockNode,
    Event: MockEvent,
    PointerEvent: MockEvent,
    DragEvent: MockEvent,
    KeyboardEvent: MockEvent,
    DataTransfer: MockDataTransfer,
    setTimeout,
    clearTimeout,
    Date,
    _listeners: { capture: new Map(), bubble: new Map() },
    addEventListener(type, fn, capture = false) {
      const bucket = capture ? this._listeners.capture : this._listeners.bubble;
      if (!bucket.has(type)) bucket.set(type, []);
      bucket.get(type).push(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const bucket = capture ? this._listeners.capture : this._listeners.bubble;
      const arr = bucket.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatchEvent(event) {
      event.target = win;
      for (const phase of ['capture', 'bubble']) {
        const list = [...(this._listeners[phase].get(event.type) || [])];
        for (const fn of list) {
          fn(event);
          if (event.immediateStopped) return !event.defaultPrevented;
        }
        if (event.propagationStopped) return !event.defaultPrevented;
      }
      return !event.defaultPrevented;
    },
  };
  win.top = win;
  win.window = win;

  const ctx = vm.createContext(win);
  vm.runInContext(clientSource, ctx, { filename: 'client.js' });
  return { win, doc, MockNode, MockEvent };
}

test('client.js intercepts composer-card drop, cancels split drag, and preserves non-composer drag & normal clicks', () => {
  const { win, doc, MockNode, MockEvent } = createMockBrowserEnv();

  const rowId = 'b060d411-88e6-4d99-9ce3-a7548765a5b8';
  const row = new MockNode('DIV');
  row.setAttribute('data-sidebar-row-id', rowId);
  const link = new MockNode('A');
  link.setAttribute('href', `/c/${rowId}`);
  const titleSpan = new MockNode('SPAN');
  titleSpan.className = 'truncate';
  titleSpan.textContent = '截断标题';
  const pinBtn = new MockNode('BUTTON');
  pinBtn.textContent = 'Pin';
  link.append(titleSpan);
  row.append(link, pinBtn);

  // Attach mock React fiber with Redux store providing full title & timestamp.
  const mockStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: {
          [rowId]: {
            annotations: { title: '平台音频归一化处理机制' },
            summary: '旧摘要',
            lastModifiedTime: { seconds: 1795876230n, nanos: 574502000 },
            source: 0,
          },
        },
      },
    }),
  };
  row.__reactFiber$mock = { memoizedProps: {}, return: { memoizedProps: { store: mockStore }, return: null } };

  // Create two split panes, each with its own composer card + editable.
  function makePane(id, rect) {
    const view = new MockNode('DIV');
    view.setAttribute('data-testid', 'conversation-view');
    view.setAttribute('data-cascade-id', id);
    const card = new MockNode('DIV');
    card.className = 'surface-composer-card';
    card._rect = rect;
    const editable = new MockNode('DIV');
    editable.setAttribute('contenteditable', 'true');
    card.append(editable);
    view.append(card);
    return { view, card, editable };
  }

  const leftPane = makePane('70df4f9a-fe26-4d07-9f5b-94ef03dfe79b', { left: 300, top: 600, right: 650, bottom: 720, width: 350, height: 120 });
  const rightPane = makePane('940980d7-fdea-4fae-b505-ebbb707ffa2c', { left: 700, top: 600, right: 1050, bottom: 720, width: 350, height: 120 });
  doc.body.append(row, leftPane.view, rightPane.view);

  // Simulate native UKc drag shield + split commit + vZb drop handler.
  let nativeSplitCommits = 0;
  let nativeCancels = 0;
  const droppedPanes = [];
  let shield = null;

  function mountNativeDrag() {
    shield = new MockNode('DIV');
    shield.setAttribute('data-testid', 'pointer-drag-shield');
    doc.body.append(shield);
    doc.body.style.cursor = 'grabbing';
  }
  function unmountNativeDrag() {
    shield?.remove();
    shield = null;
    doc.body.style.cursor = '';
  }

  // Native UKc listens on window bubble for pointerup and pointercancel.
  win.addEventListener('pointerup', () => {
    if (shield) {
      nativeSplitCommits += 1;
      unmountNativeDrag();
    }
  });
  win.addEventListener('pointercancel', () => {
    if (shield) {
      nativeCancels += 1;
      unmountNativeDrag();
    }
  });

  // Native vZb listens on window bubble for drop and routes by targetRef.contains(e.target).
  for (const [name, pane] of [['left', leftPane], ['right', rightPane]]) {
    win.addEventListener('drop', ev => {
      if (pane.view.contains(ev.target) && ev.dataTransfer?.types.includes(CIDER_SCOPE_ITEM_MIME)) {
        ev.preventDefault();
        droppedPanes.push({ pane: name, payload: JSON.parse(ev.dataTransfer.getData(CIDER_SCOPE_ITEM_MIME)) });
      }
    });
  }

  // 1. Plain click on sidebar row (no drag): must not intercept or drop.
  link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50, pointerId: 1 }));
  link.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 51, clientY: 50, pointerId: 1 }));
  assert.equal(droppedPanes.length, 0);
  assert.equal(nativeCancels, 0);

  // 2. Dragging onto chat body (outside composer cards): native split commit must still run.
  link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50, pointerId: 2 }));
  mountNativeDrag();
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 400, clientY: 300, pointerId: 2 }));
  assert.equal(doc.documentElement.getAttribute('data-ag-convo-drop-hover'), null);
  win.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 400, clientY: 300, pointerId: 2 }));
  assert.equal(nativeSplitCommits, 1);
  assert.equal(droppedPanes.length, 0);

  // 3. Dragging over right composer card -> hover highlight activates -> leave -> highlight clears -> re-enter right -> drop inserts mention!
  link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50, pointerId: 3 }));
  mountNativeDrag();
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 800, clientY: 660, pointerId: 3 }));
  assert.equal(doc.documentElement.getAttribute('data-ag-convo-drop-hover'), '1');
  assert.ok(rightPane.card.querySelector('[data-ag-convo-drop-overlay="1"]'));

  // Leave composer card back to chat body: highlight disappears cleanly.
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 800, clientY: 300, pointerId: 3 }));
  assert.equal(doc.documentElement.getAttribute('data-ag-convo-drop-hover'), null);
  assert.equal(rightPane.card.querySelector('[data-ag-convo-drop-overlay="1"]'), null);

  // Re-enter right composer card and release.
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 820, clientY: 650, pointerId: 3 }));
  win.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 820, clientY: 650, pointerId: 3 }));

  assert.equal(nativeSplitCommits, 1, 'split commit must not fire when released on composer card');
  assert.equal(nativeCancels, 1, 'native drag must be cleanly cancelled via pointercancel');
  assert.equal(shield, null, 'pointer-drag-shield should be unmounted');
  assert.equal(doc.documentElement.getAttribute('data-ag-convo-drop-hover'), null);
  assert.equal(doc.activeElement, rightPane.editable, 'target composer editable should receive focus');
  assert.equal(droppedPanes.length, 1);
  assert.equal(droppedPanes[0].pane, 'right');
  assert.deepEqual(droppedPanes[0].payload, {
    conversation: {
      id: rowId,
      title: '平台音频归一化处理机制',
      lastModifiedTime: '2026-11-28T14:30:30.574502Z',
    },
  });

  // Trailing synthetic click on the dragged row immediately after drop should be suppressed.
  const trailingClick = new MockEvent('click', { bubbles: true, cancelable: true });
  link.dispatchEvent(trailingClick);
  assert.equal(trailingClick.defaultPrevented, true);

  // 4. Dragging from an inner button (Pin) must be ignored.
  pinBtn.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 200, clientY: 50, pointerId: 4 }));
  mountNativeDrag();
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 350, clientY: 650, pointerId: 4 }));
  assert.equal(doc.documentElement.getAttribute('data-ag-convo-drop-hover'), null);
  unmountNativeDrag();

  // 5. remove() cleans up everything cleanly.
  assert.equal(win.__antigravityConvoDropV1.inspect().totalInserted, 1);
  win.__antigravityConvoDropV1.remove();
  assert.equal(win.__antigravityConvoDropV1, undefined);
  assert.equal(doc.head.querySelector('#ag-convo-drop-global-style-v1'), null);
});
