import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  buildConversationDropPayload,
  chooseTargetProjectId,
  CIDER_SCOPE_ITEM_MIME,
  extractExistingMentionIdsFromLexical,
  filterAndSortConversations,
  formatProtoTimestamp,
  formatRelativeTime,
  isSupported,
  isValidUuid,
  protoTimestampToMs,
  resolveConversationTitle,
  resolveProjectForConversation,
} from './convo-drop.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');

const ID_1 = 'b060d411-88e6-4d99-9ce3-a7548765a5b8';
const ID_2 = '70df4f9a-fe26-4d07-9f5b-94ef03dfe79b';
const ID_3 = '940980d7-fdea-4fae-b505-ebbb707ffa2c';
const ID_4 = 'c0831bda-47c6-408d-b35b-d3d9d6dea869';
const PROJ_A = '48ab72d8-d03d-4818-a260-e28967c0f184';
const PROJ_B = '621d0290-e45f-46a2-80e7-e13096eff804';

test('isSupported validates minimum Antigravity version >= 2.32.0', () => {
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.39.0'), true);
  assert.equal(isSupported('3.0.0-rc.1'), true);
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported(''), false);
  assert.equal(isSupported(null), false);
});

test('isValidUuid accepts canonical UUIDs and rejects malformed strings', () => {
  assert.equal(isValidUuid(ID_2), true);
  assert.equal(isValidUuid(`  ${ID_1.toUpperCase()} `), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.equal(isValidUuid(''), false);
});

test('formatProtoTimestamp & protoTimestampToMs handle protobuf Timestamps and RFC3339', () => {
  assert.equal(
    formatProtoTimestamp({ seconds: 1795876230n, nanos: 574502000 }),
    '2026-11-28T14:30:30.574502Z',
  );
  assert.equal(protoTimestampToMs({ seconds: 1795876230n, nanos: 574502000 }), 1795876230574);
  assert.equal(formatProtoTimestamp({ seconds: '1700000000', nanos: 0 }), '2023-11-14T22:13:20Z');
  assert.equal(formatProtoTimestamp('2026-11-28T14:30:30Z'), '2026-11-28T14:30:30Z');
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

test('buildConversationDropPayload supports single item, batched array, and deduplication', () => {
  const single = buildConversationDropPayload({
    cascadeId: ID_1,
    title: '平台音频归一化处理机制',
    lastModifiedTime: { seconds: 1795876230n, nanos: 574502000 },
    source: 'cli',
  });
  assert.deepEqual(JSON.parse(single), {
    conversation: {
      id: ID_1,
      title: '平台音频归一化处理机制',
      lastModifiedTime: '2026-11-28T14:30:30.574502Z',
      source: 'cli',
    },
  });

  const batch = buildConversationDropPayload([
    { cascadeId: ID_1, title: '会话一' },
    { cascadeId: ID_2, title: '会话二' },
    { cascadeId: ID_1, title: '会话一重复' },
  ]);
  assert.deepEqual(JSON.parse(batch), [
    { conversation: { id: ID_1, title: '会话一' } },
    { conversation: { id: ID_2, title: '会话二' } },
  ]);

  const singleFromArr = buildConversationDropPayload([{ cascadeId: ID_2, title: '' }]);
  assert.deepEqual(JSON.parse(singleFromArr), {
    conversation: { id: ID_2, title: 'conversation' },
  });

  assert.throws(() => buildConversationDropPayload([]), /未选择可引用的会话/);
  assert.throws(() => buildConversationDropPayload({ cascadeId: 'invalid', title: 'x' }), /无效的会话编号/);
});

test('resolveProjectForConversation & chooseTargetProjectId map projects accurately', () => {
  const projects = [
    { id: PROJ_A, name: 'AntigravityPlugins', folderUris: ['file:///Users/jkw/Projects/AntigravityPlugins'] },
    { id: PROJ_B, name: 'JackAICutForDaVinci', folderUris: ['file:///Users/jkw/Projects/JackAICutForDaVinci'] },
  ];

  // 1. projectIdsByCascadeId takes precedence
  assert.deepEqual(
    resolveProjectForConversation({
      cascadeId: ID_1,
      projects,
      projectIdsByCascadeId: { [ID_1]: PROJ_A },
    }),
    { projectId: PROJ_A, projectName: 'AntigravityPlugins' },
  );

  // 2. domSectionId fallback
  assert.deepEqual(
    resolveProjectForConversation({
      cascadeId: ID_2,
      domSectionId: PROJ_B,
      projects,
    }),
    { projectId: PROJ_B, projectName: 'JackAICutForDaVinci' },
  );

  // 3. workspace URI match fallback
  assert.deepEqual(
    resolveProjectForConversation({
      cascadeId: ID_3,
      summary: { workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/jkw/Projects/AntigravityPlugins/' }] },
      projects,
    }),
    { projectId: PROJ_A, projectName: 'AntigravityPlugins' },
  );

  // 4. chooseTargetProjectId: single project wins over different currentProjectId
  assert.equal(chooseTargetProjectId([{ projectId: PROJ_B }, { projectId: PROJ_B }], PROJ_A), PROJ_B);
  // Cross-project prefers currentProjectId when valid
  assert.equal(chooseTargetProjectId([{ projectId: PROJ_A }, { projectId: PROJ_B }], PROJ_A), PROJ_A);
  // Cross-project without currentProjectId uses last selected project
  assert.equal(chooseTargetProjectId([{ projectId: PROJ_A }, { projectId: PROJ_B }], ''), PROJ_B);
  // No project falls back to currentProjectId
  assert.equal(chooseTargetProjectId([{ projectId: '' }], PROJ_A), PROJ_A);
});

test('extractExistingMentionIdsFromLexical finds nested conversation mention IDs', () => {
  const editorJson = {
    root: {
      children: [
        {
          type: 'paragraph',
          children: [
            { type: 'text', text: '看看 ' },
            { type: 'context-scope', data: { data: JSON.stringify({ conversation: { id: ID_1, title: '一' } }) } },
            { type: 'context-scope', data: JSON.stringify({ conversation: { id: ID_2, title: '二' } }) },
          ],
        },
      ],
    },
  };
  const ids = extractExistingMentionIdsFromLexical(editorJson);
  assert.deepEqual([...ids].sort(), [ID_1, ID_2].sort());
});

test('filterAndSortConversations & formatRelativeTime filter multi-token queries and scopes', () => {
  const items = [
    { cascadeId: ID_1, title: '排查 Token 速度问题', projectId: PROJ_A, projectName: 'AntigravityPlugins', lastModifiedMs: 1000 },
    { cascadeId: ID_2, title: '音频自动播放插件', projectId: PROJ_A, projectName: 'AntigravityPlugins', lastModifiedMs: 3000 },
    { cascadeId: ID_3, title: '达芬奇字幕精剪方案', projectId: PROJ_B, projectName: 'JackAICutForDaVinci', lastModifiedMs: 2000 },
  ];

  const allSorted = filterAndSortConversations(items, { scope: 'all' });
  assert.deepEqual(allSorted.map(i => i.cascadeId), [ID_2, ID_3, ID_1]);

  const byQuery = filterAndSortConversations(items, { query: 'plugins token' });
  assert.deepEqual(byQuery.map(i => i.cascadeId), [ID_1]);

  const byProject = filterAndSortConversations(items, { scope: 'project', currentProjectId: PROJ_A });
  assert.deepEqual(byProject.map(i => i.cascadeId), [ID_2, ID_1]);

  const bySelected = filterAndSortConversations(items, { scope: 'selected', selectedIds: [ID_3, ID_1] });
  assert.deepEqual(bySelected.map(i => i.cascadeId), [ID_3, ID_1]);

  const now = Date.UTC(2026, 11, 10, 12, 0, 0);
  assert.equal(formatRelativeTime(now - 20_000, now), '刚刚');
  assert.equal(formatRelativeTime(now - 5 * 60_000, now), '5 分钟前');
  assert.equal(formatRelativeTime(now - 3 * 3600_000, now), '3 小时前');
  assert.equal(formatRelativeTime(now - 4 * 86400_000, now), '4 天前');
});

// ---- Minimal DOM + Event harness to test client.js end-to-end ----
function createMockBrowserEnv(initialPath = `/c/${ID_2}`) {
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

  class MockClassList {
    constructor(node) { this._node = node; }
    _tokens() { return this._node.className ? this._node.className.split(/\s+/).filter(Boolean) : []; }
    add(...names) {
      const set = new Set(this._tokens());
      for (const n of names) if (n) set.add(n);
      this._node.className = [...set].join(' ');
    }
    remove(...names) {
      const set = new Set(this._tokens());
      for (const n of names) set.delete(n);
      this._node.className = [...set].join(' ');
    }
    toggle(name, force) {
      const has = this._tokens().includes(name);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.add(name);
      else this.remove(name);
      return next;
    }
    contains(name) { return this._tokens().includes(name); }
  }

  class MockNode {
    constructor(tag = 'DIV') {
      this.tagName = tag.toUpperCase();
      this.parentElement = null;
      this.children = [];
      this.attrs = new Map();
      this.dataset = {};
      this.style = {};
      this.className = '';
      this.classList = new MockClassList(this);
      this._textContent = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.shadowRoot = null;
      this._listeners = { capture: new Map(), bubble: new Map() };
      this._rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }
    get textContent() { return this._textContent; }
    set textContent(v) {
      this._textContent = String(v ?? '');
      if (this._textContent === '') this.children = [];
    }
    get innerHTML() { return this._innerHTML || ''; }
    set innerHTML(v) {
      this._innerHTML = String(v ?? '');
      // Minimal parsing for dock summary spans used by client.js
      if (this._innerHTML.includes('class="summary-text"')) {
        this.children = [];
        const dot = new MockNode('SPAN'); dot.className = 'dot';
        const txt = new MockNode('SPAN'); txt.className = 'summary-text';
        const caret = new MockNode('SPAN'); caret.className = 'caret';
        this.append(dot, txt, caret);
      } else if (this._innerHTML.startsWith('<svg')) {
        this.children = [];
        const svg = new MockNode('SVG');
        this.append(svg);
      }
    }
    get firstElementChild() { return this.children[0] || null; }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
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
    insertBefore(node, ref) {
      if (node.parentElement) node.remove();
      node.parentElement = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
      return node;
    }
    insertAdjacentElement(pos, node) {
      if (!this.parentElement) return null;
      if (pos === 'afterend') {
        const idx = this.parentElement.children.indexOf(this);
        if (node.parentElement) node.remove();
        node.parentElement = this.parentElement;
        this.parentElement.children.splice(idx + 1, 0, node);
        return node;
      }
      return null;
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
      return selector.split(',').map(s => s.trim()).some(part => matchSelector(this, part));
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
      const parts = selector.split(',').map(s => s.trim());
      const walk = node => {
        for (const ch of node.children) {
          if (parts.some(p => {
            if (p.startsWith(':scope > ')) return ch.parentElement === this && matchSelector(ch, p.slice(9));
            return matchSelector(ch, p);
          })) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    focus() {
      doc.activeElement = this;
      this.dispatchEvent(new MockEvent('focusin', { bubbles: true }));
    }
    click() {
      if (typeof this.onclick === 'function') this.onclick(new MockEvent('click', { bubbles: true, cancelable: true }));
      this.dispatchEvent(new MockEvent('click', { bubbles: true, cancelable: true }));
    }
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
      const capturePath = [win, ...chain.slice().reverse()];
      for (const node of capturePath) {
        const list = [...(node._listeners.capture.get(event.type) || [])];
        for (const fn of list) {
          fn(event);
          if (event.immediateStopped) return !event.defaultPrevented;
        }
        if (event.propagationStopped) return !event.defaultPrevented;
      }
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
    const tokens = sel.match(/(?:\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\]|^[a-zA-Z0-9_-]+)/g) || [];
    if (!tokens.length) return false;
    return tokens.every(tok => {
      if (tok.startsWith('.')) return el.className.split(/\s+/).includes(tok.slice(1));
      if (tok.startsWith('#')) return el.id === tok.slice(1);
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

  function matchSelector(el, sel) {
    // Split descendant combinator spaces only outside [...] attribute brackets.
    const parts = [];
    let curPart = '';
    let depth = 0;
    for (const ch of sel.trim()) {
      if (ch === '[') depth += 1;
      else if (ch === ']') depth = Math.max(0, depth - 1);
      if (/\s/.test(ch) && depth === 0) {
        if (curPart) { parts.push(curPart); curPart = ''; }
      } else {
        curPart += ch;
      }
    }
    if (curPart) parts.push(curPart);
    if (parts.length === 1) return matchSimple(el, parts[0]);
    if (!matchSimple(el, parts[parts.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      let found = false;
      while (cur) {
        if (matchSimple(cur, parts[i])) { found = true; cur = cur.parentElement; break; }
        cur = cur.parentElement;
      }
      if (!found) return false;
    }
    return true;
  }

  const html = new MockNode('HTML');
  const head = new MockNode('HEAD');
  const body = new MockNode('BODY');
  html.append(head, body);

  const storageMap = new Map();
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
    location: { hostname: '127.0.0.1', pathname: initialPath, search: '' },
    document: doc,
    Node: MockNode,
    Element: MockNode,
    Event: MockEvent,
    PointerEvent: MockEvent,
    DragEvent: MockEvent,
    KeyboardEvent: MockEvent,
    DataTransfer: MockDataTransfer,
    URLSearchParams,
    URL,
    CSS: { escape: s => s },
    sessionStorage: {
      getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: k => storageMap.delete(k),
    },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: fn => setTimeout(fn, 1),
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

function attachMockSidebarAndStore({ doc, MockNode }, { dispatchedActions = [], routerCalls = [] } = {}) {
  const mockStore = {
    dispatch: action => dispatchedActions.push(action),
    getState: () => ({
      trajectorySummaries: {
        summaries: {
          [ID_1]: {
            annotations: { title: '平台音频归一化处理机制' },
            lastModifiedTime: { seconds: 1795876230n, nanos: 574502000 },
            source: 0,
            workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/jkw/Projects/AntigravityPlugins' }],
          },
          [ID_2]: {
            annotations: { title: '会话引用工作台设计' },
            lastModifiedTime: { seconds: 1795879000n, nanos: 0 },
            source: 0,
            workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/jkw/Projects/AntigravityPlugins' }],
          },
          [ID_3]: {
            annotations: { title: '达芬奇字幕精剪方案' },
            lastModifiedTime: { seconds: 1795878000n, nanos: 0 },
            source: 0,
            workspaces: [{ workspaceFolderAbsoluteUri: 'file:///Users/jkw/Projects/JackAICutForDaVinci' }],
          },
        },
        externalSummaries: {},
      },
      sidebarProjects: {
        projects: [
          { id: PROJ_A, name: 'AntigravityPlugins', folderUris: ['file:///Users/jkw/Projects/AntigravityPlugins'] },
          { id: PROJ_B, name: 'JackAICutForDaVinci', folderUris: ['file:///Users/jkw/Projects/JackAICutForDaVinci'] },
        ],
      },
      newConvoWorkspace: {
        projectIdsByCascadeId: { [ID_1]: PROJ_A, [ID_2]: PROJ_A, [ID_3]: PROJ_B },
      },
      conversation: { convoState: { type: 'active', cascadeId: ID_2 } },
      multiConvoLayout: { rootNode: { type: 'pane', id: 'pane-1', cascadeId: ID_2 }, focusedPaneId: 'pane-1' },
    }),
  };

  const mockRouter = {
    buildLocation: () => ({}),
    navigate: async opts => { routerCalls.push(opts); },
  };

  // Sidebar shell matching Antigravity 2.39.0 4-level nesting
  const shell = new MockNode('DIV');
  shell._rect = { left: 0, top: 0, right: 296, bottom: 860, width: 296, height: 860 };
  const listWrap3 = new MockNode('DIV');
  const listWrap2 = new MockNode('DIV');
  const listWrap1 = new MockNode('DIV');
  const listSidebar = new MockNode('DIV');
  listSidebar.setAttribute('data-testid', 'conversation-list-sidebar');
  const divider = new MockNode('DIV');
  const settings = new MockNode('DIV');

  listWrap1.append(listSidebar);
  listWrap2.append(listWrap1);
  listWrap3.append(listWrap2);
  shell.append(listWrap3, divider, settings);

  function makeRow(id, secId, top, titleText) {
    const row = new MockNode('DIV');
    row.setAttribute('data-sidebar-row-id', id);
    row.setAttribute('data-sidebar-section-id', secId);
    row._rect = { left: 8, top, right: 288, bottom: top + 34, width: 280, height: 34 };
    const inner = new MockNode('DIV');
    inner.setAttribute('data-testid', 'conversation-row-sidebar');
    inner.setAttribute('data-cascade-id', id);
    const link = new MockNode('A');
    link.setAttribute('href', `/c/${id}`);
    const span = new MockNode('SPAN');
    span.className = 'truncate';
    span.textContent = titleText;
    const pinBtn = new MockNode('BUTTON');
    pinBtn.textContent = 'Pin';
    link.append(span);
    inner.append(link, pinBtn);
    row.append(inner);
    row.__reactFiber$mock = {
      memoizedProps: {},
      return: {
        memoizedProps: { store: mockStore },
        return: { memoizedProps: { value: mockRouter }, return: null },
      },
    };
    listSidebar.append(row);
    return { row, inner, link, pinBtn };
  }

  const r1 = makeRow(ID_1, PROJ_A, 100, '截断1');
  const r2 = makeRow(ID_2, PROJ_A, 140, '截断2');
  const r3 = makeRow(ID_3, PROJ_B, 180, '截断3');

  doc.body.append(shell);
  return { shell, listSidebar, r1, r2, r3, mockStore, mockRouter };
}

function makePane(MockNode, id, rect, existingMentionIds = []) {
  const view = new MockNode('DIV');
  view.setAttribute('data-testid', 'conversation-view');
  if (id) view.setAttribute('data-cascade-id', id);
  const card = new MockNode('DIV');
  card.className = 'surface-composer-card';
  card._rect = rect;
  const editable = new MockNode('DIV');
  editable.setAttribute('contenteditable', 'true');
  editable.__lexicalEditor = {
    getEditorState: () => ({
      toJSON: () => ({
        root: {
          children: existingMentionIds.map(cid => ({
            type: 'context-scope',
            data: { data: JSON.stringify({ conversation: { id: cid, title: 'existing' } }) },
          })),
        },
      }),
    }),
  };
  const toolbar = new MockNode('DIV');
  const addCtxBtn = new MockNode('BUTTON');
  addCtxBtn.setAttribute('aria-label', 'Add context');
  toolbar.append(addCtxBtn);
  card.append(editable, toolbar);
  view.append(card);
  return { view, card, editable, addCtxBtn };
}

test('v1 drag-to-mention regression + bundled multi-drag works cleanly', () => {
  const env = createMockBrowserEnv();
  const { win, doc, MockNode, MockEvent } = env;
  const { r1, r2, r3 } = attachMockSidebarAndStore(env);

  const leftPane = makePane(MockNode, ID_2, { left: 300, top: 600, right: 650, bottom: 720, width: 350, height: 120 });
  const rightPane = makePane(MockNode, ID_3, { left: 700, top: 600, right: 1050, bottom: 720, width: 350, height: 120 });
  doc.body.append(leftPane.view, rightPane.view);

  let nativeSplitCommits = 0;
  let nativeCancels = 0;
  const dropped = [];
  let shield = null;

  const mountNativeDrag = () => {
    shield = new MockNode('DIV');
    shield.setAttribute('data-testid', 'pointer-drag-shield');
    doc.body.append(shield);
    doc.body.style.cursor = 'grabbing';
  };
  const unmountNativeDrag = () => {
    shield?.remove();
    shield = null;
    doc.body.style.cursor = '';
  };

  win.addEventListener('pointerup', () => { if (shield) { nativeSplitCommits += 1; unmountNativeDrag(); } });
  win.addEventListener('pointercancel', () => { if (shield) { nativeCancels += 1; unmountNativeDrag(); } });
  for (const [name, pane] of [['left', leftPane], ['right', rightPane]]) {
    win.addEventListener('drop', ev => {
      if (pane.view.contains(ev.target) && ev.dataTransfer?.types.includes(CIDER_SCOPE_ITEM_MIME)) {
        ev.preventDefault();
        dropped.push({ pane: name, payload: JSON.parse(ev.dataTransfer.getData(CIDER_SCOPE_ITEM_MIME)) });
      }
    });
  }

  // 1. Plain click does not intercept
  r1.link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 110, pointerId: 1 }));
  r1.link.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 51, clientY: 110, pointerId: 1 }));
  assert.equal(dropped.length, 0);

  // 2. Drag outside composer keeps native split commit
  r1.link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 110, pointerId: 2 }));
  mountNativeDrag();
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 400, clientY: 300, pointerId: 2 }));
  win.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 400, clientY: 300, pointerId: 2 }));
  assert.equal(nativeSplitCommits, 1);
  assert.equal(dropped.length, 0);

  // 3. Single drag to right composer card
  r1.link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 110, pointerId: 3 }));
  mountNativeDrag();
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 820, clientY: 650, pointerId: 3 }));
  assert.equal(doc.documentElement.getAttribute('data-ag-convo-drop-hover'), '1');
  win.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 820, clientY: 650, pointerId: 3 }));
  assert.equal(nativeSplitCommits, 1);
  assert.equal(nativeCancels, 1);
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].pane, 'right');
  assert.equal(dropped[0].payload.conversation.id, ID_1);

  // 4. Cmd+Click multi-select r1 and r2, then drag r1 -> bundled drop inserts BOTH and clears basket!
  const cmdDown1 = new MockEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, metaKey: true });
  r1.link.dispatchEvent(cmdDown1);
  assert.equal(cmdDown1.defaultPrevented, true);
  assert.equal(r1.row.getAttribute('data-ag-convo-selected'), '1');
  assert.equal(r1.row.getAttribute('data-ag-convo-order'), '1');

  // Trailing click on r1 must be suppressed so sidebar never navigates
  const suppressedClick = new MockEvent('click', { bubbles: true, cancelable: true, metaKey: true });
  r1.link.dispatchEvent(suppressedClick);
  assert.equal(suppressedClick.defaultPrevented, true);

  // Shift+Click on r3 selects range r1..r3 (all 3 rows!)
  const shiftDown3 = new MockEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, shiftKey: true });
  r3.link.dispatchEvent(shiftDown3);
  assert.deepEqual([...win.__antigravityConvoDropV1.inspect().basketIds], [ID_1, ID_2, ID_3]);
  assert.equal(r2.row.getAttribute('data-ag-convo-order'), '2');
  assert.equal(r3.row.getAttribute('data-ag-convo-order'), '3');

  // Bundled drag of r2 onto left composer card
  r2.link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 150, pointerId: 5 }));
  mountNativeDrag();
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 400, clientY: 650, pointerId: 5 }));
  win.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 400, clientY: 650, pointerId: 5 }));

  assert.equal(dropped.length, 2);
  assert.equal(dropped[1].pane, 'left');
  assert.ok(Array.isArray(dropped[1].payload));
  assert.deepEqual(dropped[1].payload.map(x => x.conversation.id), [ID_1, ID_2, ID_3]);
  assert.equal(win.__antigravityConvoDropV1.inspect().basketCount, 0, 'bundled drop should clear basket');
});

test('dedupe skips already-present mentions when inserting into current composer', () => {
  const env = createMockBrowserEnv();
  const { win, doc, MockNode } = env;
  attachMockSidebarAndStore(env);

  // Composer already contains ID_1
  const pane = makePane(MockNode, ID_2, { left: 300, top: 600, right: 650, bottom: 720, width: 350, height: 120 }, [ID_1]);
  doc.body.append(pane.view);

  const dropped = [];
  win.addEventListener('drop', ev => {
    if (ev.dataTransfer?.types.includes(CIDER_SCOPE_ITEM_MIME)) {
      ev.preventDefault();
      dropped.push(JSON.parse(ev.dataTransfer.getData(CIDER_SCOPE_ITEM_MIME)));
    }
  });

  win.__antigravityConvoDropV1.addToBasket(ID_1);
  win.__antigravityConvoDropV1.addToBasket(ID_3);
  const ok = win.__antigravityConvoDropV1.insertBasket(pane.card);
  assert.equal(ok, true);
  assert.equal(dropped.length, 1);
  // Only ID_3 should be inserted since ID_1 already exists in Lexical state
  assert.equal(dropped[0].conversation.id, ID_3);
  assert.equal(win.__antigravityConvoDropV1.inspect().basketCount, 0);
});

test('menu injection & new-conversation-with-mentions navigates to target project and inserts all mentions', async () => {
  const env = createMockBrowserEnv(`/c/${ID_2}`);
  const { win, doc, MockNode, MockEvent } = env;
  const dispatched = [];
  const routerCalls = [];
  const { r3 } = attachMockSidebarAndStore(env, { dispatchedActions: dispatched, routerCalls });

  const oldPane = makePane(MockNode, ID_2, { left: 300, top: 600, right: 650, bottom: 720, width: 350, height: 120 });
  doc.body.append(oldPane.view);

  // Simulate right-click context on r3 (belongs to PROJ_B) and opening native sidebar menu
  r3.link.dispatchEvent(new MockEvent('contextmenu', { bubbles: true }));
  const menu = new MockNode('DIV');
  menu.setAttribute('role', 'menu');
  const markUnread = new MockNode('DIV');
  markUnread.setAttribute('role', 'menuitem');
  markUnread.setAttribute('data-testid', 'conversation-mark-read-menu-item');
  markUnread.className = 'menu-item-cls';
  const iconSpan = new MockNode('SPAN');
  iconSpan.setAttribute('data-icon', '');
  markUnread.append(iconSpan);
  menu.append(markUnread);
  doc.body.append(menu);

  // Trigger update/scan to mount menu items
  win.__antigravityConvoDropV1.update({ supported: true, message: '' });

  const newChatItem = menu.querySelector('[data-testid="conversation-convo-drop-new-chat-item"]');
  const insertItem = menu.querySelector('[data-testid="conversation-convo-drop-insert-item"]');
  const basketItem = menu.querySelector('[data-testid="conversation-convo-drop-basket-item"]');
  assert.ok(newChatItem, 'should inject 新会话并引用 menu item');
  assert.ok(insertItem, 'should inject 引用到当前框 menu item');
  assert.ok(basketItem, 'should inject 加入待引用 menu item');

  // Wire mock router navigation to swap DOM to New Conversation page ("/") with a fresh composer card
  const dropped = [];
  win.addEventListener('drop', ev => {
    if (ev.dataTransfer?.types.includes(CIDER_SCOPE_ITEM_MIME)) {
      ev.preventDefault();
      dropped.push(JSON.parse(ev.dataTransfer.getData(CIDER_SCOPE_ITEM_MIME)));
    }
  });

  // Override router.navigate to simulate route transition to "/"
  const origNavigate = routerCalls;
  const newPane = makePane(MockNode, '', { left: 300, top: 500, right: 900, bottom: 640, width: 600, height: 140 });
  const r3Router = r3.row.__reactFiber$mock.return.return.memoizedProps.value;
  r3Router.navigate = async opts => {
    origNavigate.push(opts);
    setTimeout(() => {
      win.location.pathname = '/';
      win.location.search = opts?.search?.project ? `?project=${opts.search.project}` : '';
      oldPane.view.remove();
      doc.body.append(newPane.view);
    }, 10);
  };

  // Trigger "新会话并引用" menu item
  newChatItem.click();
  await new Promise(r => setTimeout(r, 120));

  assert.equal(routerCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(routerCalls[0])), { to: '/', search: { project: PROJ_B } });
  assert.ok(dispatched.some(a => a.type === 'newConvoResourceSelector/setLastSelectedProject' && a.payload === PROJ_B));
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].conversation.id, ID_3);
  assert.equal(win.__antigravityConvoDropV1.inspect().totalNewConvoTriggered, 1);
});

test('quick picker opens via Option+Shift+R, respects IME composition, supports Tab multi-select + Enter insert, and remove() cleans up completely', () => {
  const env = createMockBrowserEnv();
  const { win, doc, MockNode, MockEvent } = env;
  attachMockSidebarAndStore(env);
  const pane = makePane(MockNode, ID_2, { left: 300, top: 600, right: 650, bottom: 720, width: 350, height: 120 });
  doc.body.append(pane.view);
  win.__antigravityConvoDropV1.update({ supported: true, message: '' });

  const dropped = [];
  win.addEventListener('drop', ev => {
    if (ev.dataTransfer?.types.includes(CIDER_SCOPE_ITEM_MIME)) {
      ev.preventDefault();
      dropped.push(JSON.parse(ev.dataTransfer.getData(CIDER_SCOPE_ITEM_MIME)));
    }
  });

  // Picker button should be mounted next to Add context button
  assert.equal(win.__antigravityConvoDropV1.inspect().pickerButtons, 1);

  // Press Option+Shift+R to open picker
  const openKey = new MockEvent('keydown', { bubbles: true, cancelable: true, altKey: true, shiftKey: true, code: 'KeyR', key: '‰' });
  win.dispatchEvent(openKey);
  assert.equal(openKey.defaultPrevented, true);
  assert.equal(win.__antigravityConvoDropV1.inspect().pickerOpen, true);

  const pickerHost = doc.querySelector('[data-ag-convo-drop-picker="1"]');
  const searchInput = pickerHost.shadowRoot.querySelector('.search-input');
  assert.ok(searchInput);

  // IME composing Enter must NOT close or submit the picker
  searchInput.dispatchEvent(new MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', isComposing: true }));
  assert.equal(win.__antigravityConvoDropV1.inspect().pickerOpen, true);
  assert.equal(dropped.length, 0);

  // Tab selects top result (ID_2, most recent), ArrowDown + Tab selects second result (ID_3)
  searchInput.dispatchEvent(new MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab' }));
  searchInput.dispatchEvent(new MockEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }));
  searchInput.dispatchEvent(new MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab' }));
  assert.deepEqual([...win.__antigravityConvoDropV1.inspect().basketIds], [ID_2, ID_3]);

  // Enter commits both selected conversations into the active composer and closes picker
  searchInput.dispatchEvent(new MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
  assert.equal(win.__antigravityConvoDropV1.inspect().pickerOpen, false);
  assert.equal(dropped.length, 1);
  assert.ok(Array.isArray(dropped[0]));
  assert.deepEqual(dropped[0].map(x => x.conversation.id), [ID_2, ID_3]);
  assert.equal(win.__antigravityConvoDropV1.inspect().basketCount, 0);

  // Reopen and close via Escape
  win.dispatchEvent(new MockEvent('keydown', { bubbles: true, cancelable: true, altKey: true, shiftKey: true, code: 'KeyR', key: '‰' }));
  assert.equal(win.__antigravityConvoDropV1.inspect().pickerOpen, true);
  const escKey = new MockEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
  win.dispatchEvent(escKey);
  assert.equal(win.__antigravityConvoDropV1.inspect().pickerOpen, false);

  // remove() cleans everything
  win.__antigravityConvoDropV1.addToBasket(ID_1);
  win.__antigravityConvoDropV1.remove();
  assert.equal(win.__antigravityConvoDropV1, undefined);
  assert.equal(doc.head.querySelector('#ag-convo-drop-global-style-v2'), null);
  assert.equal(doc.querySelector('[data-ag-convo-picker-btn="1"]'), null);
  assert.equal(doc.querySelector('[data-ag-convo-drop-dock="1"]'), null);
  assert.equal(doc.querySelector('[data-ag-convo-selected="1"]'), null);
});

test('2.43+ New Chat canvas/toolbar drop, Add Context button, fallback drag without shield, and setPendingChatDrop fallback', () => {
  const env = createMockBrowserEnv('/');
  const { win, doc, MockNode, MockEvent } = env;
  const dispatched = [];
  const { shell, r1, r2 } = attachMockSidebarAndStore(env, { dispatchedActions: dispatched });
  shell.setAttribute('role', 'navigation');
  shell.setAttribute('aria-label', 'Sidebar');

  // Build 2.43.1 New Chat home structure: [data-chat-drop-id="new-conversation"] -> [data-testid="agent-input-box"] -> .surface-composer-card
  const newChatPage = new MockNode('DIV');
  newChatPage.setAttribute('data-chat-drop-id', 'new-conversation');
  newChatPage._rect = { left: 320, top: 40, right: 1500, bottom: 860, width: 1180, height: 820 };

  const inputBox = new MockNode('DIV');
  inputBox.setAttribute('data-testid', 'agent-input-box');
  inputBox._rect = { left: 520, top: 680, right: 1290, bottom: 832, width: 770, height: 152 };

  const card = new MockNode('DIV');
  card.className = 'surface-composer-card';
  card.setAttribute('data-chat-mention-drop-target', '');
  card._rect = { left: 520, top: 724, right: 1290, bottom: 832, width: 770, height: 108 };

  const editable = new MockNode('DIV');
  editable.setAttribute('contenteditable', 'true');
  editable.__lexicalEditor = { getEditorState: () => ({ toJSON: () => ({ root: { children: [] } }) }) };

  const toolbar = new MockNode('DIV');
  const addCtxBtn = new MockNode('BUTTON');
  addCtxBtn.setAttribute('data-testid', 'add-context-button');
  addCtxBtn.setAttribute('aria-label', 'Add Context');
  toolbar.append(addCtxBtn);
  card.append(editable, toolbar);
  inputBox.append(card);
  newChatPage.append(inputBox);
  doc.body.append(newChatPage);

  win.__antigravityConvoDropV1.update({ supported: true, message: '' });

  // 1. Picker button mounts on 2.43+ capitalized "Add Context" / data-testid="add-context-button"
  assert.equal(win.__antigravityConvoDropV1.inspect().pickerButtons, 1);

  // 2. Style hides 2.43+ native drag tint and card highlight when convo-drop hovers
  const styleText = doc.head.querySelector('#ag-convo-drop-global-style-v2')?.textContent || '';
  assert.ok(styleText.includes('conversation-view-drag-tint'));
  assert.ok(styleText.includes('input-card-drag-highlight'));

  // 3. Fallback drag (NO native pointer-drag-shield!) dropped in New Chat upper canvas inserts via drop handler
  const dropped = [];
  const dropHandler = ev => {
    if (ev.dataTransfer?.types.includes(CIDER_SCOPE_ITEM_MIME)) {
      ev.preventDefault();
      dropped.push(JSON.parse(ev.dataTransfer.getData(CIDER_SCOPE_ITEM_MIME)));
    }
  };
  win.addEventListener('drop', dropHandler);

  r1.link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 60, clientY: 110, pointerId: 11 }));
  // Move out of sidebar (x=600, y=350 — New Chat blank canvas above composer card!) with NO shield mounted
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 600, clientY: 350, pointerId: 11 }));
  assert.equal(win.__antigravityConvoDropV1.inspect().activeDrag, true);
  assert.equal(win.__antigravityConvoDropV1.inspect().hoveredComposer, true);
  assert.ok(doc.querySelector('[data-ag-convo-drop-ghost="1"]'), 'should show lightweight fallback ghost pill');

  win.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 600, clientY: 350, pointerId: 11 }));
  assert.equal(doc.querySelector('[data-ag-convo-drop-ghost="1"]'), null, 'ghost pill should be cleaned up on drop');
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0].conversation.id, ID_1);

  // 4. Drop on New Chat top toolbar (inside agent-input-box, above surface-composer-card) also succeeds
  r2.link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 60, clientY: 150, pointerId: 12 }));
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 600, clientY: 700, pointerId: 12 }));
  assert.equal(win.__antigravityConvoDropV1.inspect().hoveredComposer, true);
  win.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 600, clientY: 700, pointerId: 12 }));
  assert.equal(dropped.length, 2);
  assert.equal(dropped[1].conversation.id, ID_2);

  // 5. When native drop listener is absent (defaultPrevented === false), falls back to 2.43+ layout/setPendingChatDrop
  win.removeEventListener('drop', dropHandler);
  r1.link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 60, clientY: 110, pointerId: 13 }));
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 600, clientY: 760, pointerId: 13 }));
  win.dispatchEvent(new MockEvent('pointerup', { bubbles: true, button: 0, clientX: 600, clientY: 760, pointerId: 13 }));

  const pendingAction = dispatched.find(a => a.type === 'layout/setPendingChatDrop');
  assert.ok(pendingAction, 'should fall back to layout/setPendingChatDrop when drop event is not handled');
  assert.equal(pendingAction.payload.cascadeId, 'new-conversation');
  assert.equal(pendingAction.payload.payload.type, 'conversation');
  assert.equal(pendingAction.payload.payload.conversationId, ID_1);

  // 6. Split-pane New Chat (wrapped in [data-pane-id]) keeps upper area free for native split, only captures input-box/card
  const paneWrap = new MockNode('DIV');
  paneWrap.setAttribute('data-pane-id', 'pane-2');
  paneWrap.append(newChatPage);
  doc.body.append(paneWrap);
  r2.link.dispatchEvent(new MockEvent('pointerdown', { bubbles: true, button: 0, clientX: 60, clientY: 150, pointerId: 14 }));
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 600, clientY: 350, pointerId: 14 }));
  assert.equal(win.__antigravityConvoDropV1.inspect().hoveredComposer, false, 'upper area of split-pane new chat stays open for native split');
  win.dispatchEvent(new MockEvent('pointermove', { bubbles: true, buttons: 1, clientX: 600, clientY: 700, pointerId: 14 }));
  assert.equal(win.__antigravityConvoDropV1.inspect().hoveredComposer, true, 'input-box toolbar in split-pane new chat still accepts mention drop');
  win.dispatchEvent(new MockEvent('pointercancel', { bubbles: true, pointerId: 14 }));
});
