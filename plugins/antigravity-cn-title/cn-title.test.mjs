import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { extractStepText } from './proto.mjs';
import { formatTranscriptForPrompt, groupRowsIntoTurns } from './transcript.mjs';
import {
  buildTitlePrompt,
  generateChineseTitle,
  looksLikeEnglishTitle,
  parseTitleResponse,
  sanitizeTitle,
  testGeminiConnection,
} from './gemini.mjs';
import {
  ConfigStore,
  KeychainStore,
  TitleStateStore,
  maskApiKey,
  normalizeConfig,
  normalizeThinkingLevel,
} from './store.mjs';
import { TitleEngine } from './engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CID_1 = '11111111-1111-4111-8111-111111111111';
const CID_2 = '22222222-2222-4222-8222-222222222222';

// ---- Protobuf test helpers ----
function encodeVarint(n) {
  let v = BigInt(n);
  const out = [];
  do {
    let b = Number(v & 127n);
    v >>= 7n;
    if (v > 0n) b |= 128;
    out.push(b);
  } while (v > 0n);
  return Uint8Array.from(out);
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function encodeFieldBytes(fieldNum, bytes) {
  const tag = encodeVarint((fieldNum << 3) | 2);
  const len = encodeVarint(bytes.length);
  return concatBytes(tag, len, bytes);
}

function encodeFieldString(fieldNum, str) {
  return encodeFieldBytes(fieldNum, new TextEncoder().encode(str));
}

function makeUserStepPayload(text, { useFallback = false } = {}) {
  const inner = useFallback
    ? encodeFieldBytes(3, encodeFieldString(1, text))
    : encodeFieldString(2, text);
  return encodeFieldBytes(19, inner);
}

function makeAssistantStepPayload(text, { field = 1, toolOnly = false } = {}) {
  if (toolOnly) {
    return encodeFieldBytes(20, encodeFieldString(7, 'call_tool_only'));
  }
  return encodeFieldBytes(20, encodeFieldString(field, text));
}

test('proto.extractStepText extracts user text, fallback parts, and ignores tool-only assistant steps', () => {
  const u1 = makeUserStepPayload('你好，帮我优化 Antigravity 标题');
  assert.equal(extractStepText(14, u1), '你好，帮我优化 Antigravity 标题');

  const uFallback = makeUserStepPayload('来自 fallback 字段的文本', { useFallback: true });
  assert.equal(extractStepText(14, uFallback), '来自 fallback 字段的文本');

  const aTool = makeAssistantStepPayload('', { toolOnly: true });
  assert.equal(extractStepText(15, aTool), '');

  const aReply = makeAssistantStepPayload('已完成插件方案分析。', { field: 1 });
  assert.equal(extractStepText(15, aReply), '已完成插件方案分析。');

  const aReply8 = makeAssistantStepPayload('字段 8 兜底回复。', { field: 8 });
  assert.equal(extractStepText(15, aReply8), '字段 8 兜底回复。');
});

test('transcript grouping and long-conversation prompt truncation preserve head, middle outline, and latest turns', () => {
  const rows = [];
  for (let i = 1; i <= 12; i++) {
    rows.push({ idx: i * 3, step_type: 14, step_payload: makeUserStepPayload(`第 ${i} 轮用户需求说明`) });
    rows.push({ idx: i * 3 + 1, step_type: 15, step_payload: makeAssistantStepPayload('', { toolOnly: true }) });
    rows.push({ idx: i * 3 + 2, step_type: 15, step_payload: makeAssistantStepPayload(`第 ${i} 轮助手已完成处理`) });
  }
  const turns = groupRowsIntoTurns(rows);
  assert.equal(turns.length, 12);
  assert.equal(turns[0].user, '第 1 轮用户需求说明');
  assert.equal(turns[11].assistant, '第 12 轮助手已完成处理');

  const formattedLatest = formatTranscriptForPrompt(turns, { maxChars: 4000, focusStrategy: 'latest' });
  assert.match(formattedLatest, /前置上下文背景/);
  assert.match(formattedLatest, /最新一轮对话（第 12 轮 · 核心概括焦点）/);
  assert.ok(formattedLatest.length <= 4000);

  const formattedOverall = formatTranscriptForPrompt(turns, { maxChars: 4000, focusStrategy: 'overall' });
  assert.match(formattedOverall, /第 1 轮 · 开篇目标/);
  assert.match(formattedOverall, /中间推进脉络/);
  assert.match(formattedOverall, /第 12 轮 · 最新进展/);
  assert.ok(formattedOverall.length <= 4000);
});

test('gemini language detection, title sanitization, and JSON response parsing', () => {
  assert.equal(looksLikeEnglishTitle('Customizing Anti Gravity Chat Summaries'), true);
  assert.equal(looksLikeEnglishTitle(''), true);
  assert.equal(looksLikeEnglishTitle('Fix login timeout'), true);
  assert.equal(looksLikeEnglishTitle('Antigravity 中文标题插件开发'), false);
  assert.equal(looksLikeEnglishTitle('MCP API 调试'), false);
  assert.equal(looksLikeEnglishTitle('修复 CDP 注入问题'), false);

  assert.equal(sanitizeTitle('《标题："**Antigravity** 中文标题插件"》\n附加说明'), 'Antigravity 中文标题插件');
  assert.equal(sanitizeTitle('`Gemini API` 接入测试'), 'Gemini API 接入测试');

  const parsed1 = parseTitleResponse('```json\n{"shouldUpdate": true, "title": "开发 Antigravity 中文标题插件"}\n```');
  assert.deepEqual(parsed1, { shouldUpdate: true, title: '开发 Antigravity 中文标题插件' });

  const parsed2 = parseTitleResponse('{"shouldUpdate": false, "title": "保持当前标题"}');
  assert.deepEqual(parsed2, { shouldUpdate: false, title: '保持当前标题' });

  const prompt = buildTitlePrompt({
    currentTitle: 'Antigravity 标题插件方案',
    transcriptText: '[第 1 轮]\n用户：开始编码',
    totalTurns: 4,
    evaluateDelta: true,
  });
  assert.match(prompt, /shouldUpdate/);
  assert.match(prompt, /Antigravity 标题插件方案/);
});

test('gemini API retries without thinkingConfig on HTTP 400 thinking error and formats 402 cleanly', async () => {
  let calls = 0;
  const mockFetch = async (url, init) => {
    calls += 1;
    assert.equal(init.headers['x-goog-api-key'], 'AQ.TestSecretKey1234567890');
    const body = JSON.parse(init.body);
    assert.ok(body.generationConfig.maxOutputTokens >= 4096);
    if (calls === 1) {
      assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'extra_high');
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'thinkingLevel is not supported for this model' } }),
      };
    }
    assert.equal(body.generationConfig.thinkingConfig, undefined);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"shouldUpdate":true,"title":"自定义模型标题概括"}' }] } }],
        usageMetadata: { thoughtsTokenCount: 0 },
      }),
    };
  };

  const res = await generateChineseTitle({
    apiKey: 'AQ.TestSecretKey1234567890',
    model: 'gemini-custom-test',
    thinkingLevel: 'xhigh',
    currentTitle: 'Old English Title',
    transcriptText: '[第 1 轮]\n用户：你好',
    totalTurns: 1,
    isInitial: true,
    fetcher: mockFetch,
  });
  assert.equal(calls, 2);
  assert.equal(res.title, '自定义模型标题概括');
  assert.equal(res.thinkingLevel, 'extra_high');

  await assert.rejects(
    () => testGeminiConnection({
      apiKey: 'AQ.TestSecretKey1234567890',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'low',
      fetcher: async () => ({
        ok: false,
        status: 402,
        json: async () => ({ error: { message: 'Your prepayment credits are depleted.' } }),
      }),
    }),
    /预付余额不足/,
  );
});

test('ConfigStore, TitleStateStore, and KeychainStore persist safely and mask API keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cn-title-test-'));
  try {
    assert.equal(normalizeThinkingLevel('xhigh'), 'extra_high');
    assert.equal(normalizeConfig({ mode: 'invalid', updateEveryTurns: 99 }).mode, 'auto');
    assert.equal(normalizeConfig({ updateEveryTurns: 99 }).updateEveryTurns, 20);
    assert.equal(maskApiKey('AQ.AbcdefghijklmnopVoCQ'), 'AQ.A...VoCQ');

    const cfgPath = path.join(dir, 'config.json');
    const cfg = new ConfigStore(cfgPath);
    assert.equal(cfg.config.model, 'gemini-4-hydrogen');
    assert.equal(cfg.config.focusStrategy, 'latest');
    assert.equal(cfg.config.thinkingLevel, 'low');
    cfg.update({ mode: 'first-only', focusStrategy: 'overall', model: 'gemini-pro-latest', thinkingLevel: 'extra_high', updateEveryTurns: 1 });

    const reloadedCfg = new ConfigStore(cfgPath);
    assert.equal(reloadedCfg.config.mode, 'first-only');
    assert.equal(reloadedCfg.config.focusStrategy, 'overall');
    assert.equal(reloadedCfg.config.model, 'gemini-pro-latest');
    assert.equal(reloadedCfg.config.thinkingLevel, 'extra_high');
    assert.equal(reloadedCfg.config.updateEveryTurns, 1);

    const statePath = path.join(dir, 'state.json');
    const st = new TitleStateStore(statePath);
    st.put(CID_1, { lastWrittenTitle: '中文标题', lastSummarizedTurns: 2 });
    st.setLocked(CID_1, true, 'manual-lock');

    const reloadedSt = new TitleStateStore(statePath);
    assert.equal(reloadedSt.get(CID_1).locked, true);
    assert.equal(reloadedSt.get(CID_1).lockedReason, 'manual-lock');
    assert.deepEqual(reloadedSt.lockedMap(), { [CID_1]: 'manual-lock' });

    let savedSecret = '';
    const kc = new KeychainStore({
      platform: 'darwin',
      env: {},
      runner: (cmd, args) => {
        assert.equal(cmd, 'security');
        if (args[0] === 'add-generic-password') {
          savedSecret = args[args.indexOf('-w') + 1];
          return '';
        }
        if (args[0] === 'find-generic-password') {
          if (!savedSecret) throw new Error('not found');
          return savedSecret;
        }
        throw new Error('unexpected');
      },
    });
    assert.equal(kc.status().configured, false);
    const afterSave = kc.saveKey('AQ.AbcdefghijklmnopVoCQ');
    assert.equal(afterSave.configured, true);
    assert.equal(afterSave.masked, 'AQ.A...VoCQ');
    assert.equal(kc.getKey(), 'AQ.AbcdefghijklmnopVoCQ');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TitleEngine respects startup baseline, initial race protection, user-rename auto-lock, and milestone progress', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cn-title-engine-'));
  try {
    const configStore = new ConfigStore(path.join(dir, 'config.json'));
    configStore.update({ mode: 'auto', updateEveryTurns: 3 });
    const stateStore = new TitleStateStore(path.join(dir, 'state.json'));
    const keychain = { getKey: () => 'AQ.MockKey12345678901234', status: () => ({ configured: true }) };

    const summaries = new Map([
      [CID_1, { conversation_id: CID_1, title: 'Old Historical English Chat', step_count: 10, status: 'CASCADE_RUN_STATUS_IDLE', not_fully_idle: 0, parent_conversation_id: '', battle_id: '', killed: 0 }],
    ]);
    const turnsMap = new Map([
      [CID_1, [{ turn: 1, user: '旧会话', assistant: '旧回复' }]],
    ]);

    const reader = {
      listRecentSummaries: () => [...summaries.values()],
      getSummary: cid => summaries.get(cid) || null,
      readTurns: cid => turnsMap.get(cid) || [],
    };

    const rpcWrites = [];
    const llmCalls = [];
    let nextLlmResult = { shouldUpdate: true, title: '新建中文标题插件首轮方案', elapsedMs: 1200, model: 'gemini-4-hydrogen', thinkingLevel: 'low', thoughtsTokens: 500 };

    const engine = new TitleEngine({
      reader,
      configStore,
      stateStore,
      keychain,
      updateTitle: async (_hub, cid, title) => {
        rpcWrites.push({ cid, title });
        const cur = summaries.get(cid);
        if (cur) cur.title = title;
        return { ok: true, title };
      },
      generateTitle: async (args) => {
        llmCalls.push(args);
        return nextLlmResult;
      },
    });

    const hub = { httpPort: 12345, csrfToken: 'tok' };
    let now = 1_700_000_000_000;

    // 1. Baseline poll: historical English conversation CID_1 must NOT be auto-renamed.
    await engine.pollAuto(hub, now);
    assert.equal(llmCalls.length, 0);
    assert.equal(rpcWrites.length, 0);

    // 2. New conversation CID_2 starts running, then becomes IDLE.
    summaries.set(CID_2, { conversation_id: CID_2, title: 'Designing Title Plugin', step_count: 2, status: 'CASCADE_RUN_STATUS_RUNNING', not_fully_idle: 0, parent_conversation_id: '', battle_id: '', killed: 0 });
    turnsMap.set(CID_2, [{ turn: 1, user: '做一个中文标题插件', assistant: '好的，我们设计一下方案。' }]);
    now += 1000;
    await engine.pollAuto(hub, now);
    assert.equal(llmCalls.length, 0);

    summaries.get(CID_2).status = 'CASCADE_RUN_STATUS_IDLE';
    now += 1000;
    await engine.pollAuto(hub, now);
    // Still inside 2.5s settle window.
    assert.equal(llmCalls.length, 0);

    now += 3000;
    await engine.pollAuto(hub, now);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(llmCalls.length, 1);
    assert.equal(llmCalls[0].isInitial, true);
    assert.equal(rpcWrites.length, 1);
    assert.equal(rpcWrites[0].title, '新建中文标题插件首轮方案');

    // 3. Native English title arrives 4 seconds later and clobbers our Chinese title -> engine restores without calling LLM!
    summaries.get(CID_2).title = 'Late Native English Overwrite';
    now = stateStore.get(CID_2).lastWrittenAt + 4000;
    await engine.pollAuto(hub, now);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(llmCalls.length, 1);
    assert.equal(rpcWrites.length, 2);
    assert.equal(rpcWrites[1].title, '新建中文标题插件首轮方案');
    assert.equal(stateStore.get(CID_2).locked, false);

    // 4. Advance 3 more turns -> triggers milestone delta evaluation (evaluateDelta=true).
    turnsMap.set(CID_2, [
      { turn: 1, user: '做一个中文标题插件', assistant: '方案分析' },
      { turn: 2, user: '接入 Gemini API', assistant: '已接入' },
      { turn: 3, user: '加上 Settings 面板', assistant: '已完成' },
      { turn: 4, user: '跑单元测试并安装', assistant: '测试全过' },
    ]);
    summaries.get(CID_2).step_count = 14;
    nextLlmResult = { shouldUpdate: true, title: '中文标题插件已完成编码与单测', elapsedMs: 1500, model: 'gemini-4-hydrogen', thinkingLevel: 'low', thoughtsTokens: 600 };
    now += 30_000;
    await engine.pollAuto(hub, now);
    now += 1000;
    await engine.pollAuto(hub, now);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(llmCalls.length, 2);
    assert.equal(llmCalls[1].evaluateDelta, true);
    assert.equal(summaries.get(CID_2).title, '中文标题插件已完成编码与单测');

    // 5. User manually renames CID_2 -> auto-locked!
    summaries.get(CID_2).title = '我的专属手工标题';
    now += 5000;
    await engine.pollAuto(hub, now);
    assert.equal(stateStore.get(CID_2).locked, true);
    assert.equal(stateStore.get(CID_2).lockedReason, 'user-edited');

    // 6. Manual summarize works on historical CID_1 even in manual mode.
    configStore.update({ mode: 'manual' });
    nextLlmResult = { shouldUpdate: true, title: '历史会话一键中文化标题', elapsedMs: 900, model: 'gemini-4-hydrogen', thinkingLevel: 'low', thoughtsTokens: 400 };
    const manualRes = await engine.summarizeManual(hub, CID_1);
    assert.equal(manualRes.ok, true);
    assert.equal(manualRes.title, '历史会话一键中文化标题');
    assert.equal(summaries.get(CID_1).title, '历史会话一键中文化标题');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Minimal DOM test harness for client.js ----
function createFakeDom() {
  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.attributes = new Map();
      this.dataset = {};
      this.children = [];
      this.parentElement = null;
      this.className = '';
      this.style = { cssText: '', display: '' };
      this.listeners = new Map();
      this.disabled = false;
      this.hidden = false;
      this.value = '';
      this.type = '';
      this.title = '';
      this.textContent = '';
      this._innerHTML = '';
      this.shadowRoot = null;
      this.classList = {
        set: new Set(),
        toggle: (cls, force) => {
          const on = force === undefined ? !this.classList.set.has(cls) : Boolean(force);
          if (on) this.classList.set.add(cls);
          else this.classList.set.delete(cls);
        },
        contains: cls => this.classList.set.has(cls),
      };
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    get firstElementChild() { return this.children[0] || null; }

    set innerHTML(html) {
      this._innerHTML = String(html || '');
      this.children = [];
      if (this._innerHTML.includes('<svg')) {
        const svg = new FakeElement('svg');
        svg.parentElement = this;
        this.children.push(svg);
      }
    }
    get innerHTML() { return this._innerHTML; }

    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }

    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue;
        if (node.parentElement) node.remove();
        node.parentElement = this;
        this.children.push(node);
      }
    }

    insertBefore(node, ref) {
      if (node.parentElement) node.remove();
      node.parentElement = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
    }

    insertAdjacentElement(pos, node) {
      if (!this.parentElement) return;
      if (node.parentElement) node.remove();
      node.parentElement = this.parentElement;
      const idx = this.parentElement.children.indexOf(this);
      if (pos === 'afterend') this.parentElement.children.splice(idx + 1, 0, node);
      else if (pos === 'beforebegin') this.parentElement.children.splice(idx, 0, node);
    }

    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }

    attachShadow() {
      const root = new FakeElement('#shadow-root');
      this.shadowRoot = root;
      return root;
    }

    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }

    removeEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      this.listeners.set(type, list.filter(x => x !== fn));
    }

    dispatchEvent(event) {
      event.target ||= this;
      event.preventDefault ||= () => {};
      event.stopPropagation ||= () => {};
      for (const fn of this.listeners.get(event.type) || []) fn(event);
      if (event.type === 'click' && typeof this.onclick === 'function') this.onclick(event);
      return true;
    }

    matches(selector) {
      const parts = selector.split(',').map(s => s.trim()).filter(Boolean);
      return parts.some(sel => {
        const clean = sel.replace(/^:scope\s*>\s*/, '');
        const tagMatch = clean.match(/^([a-z0-9-]+)(?=\[|$|\.)/i);
        if (tagMatch && this.tagName !== tagMatch[1].toUpperCase()) return false;
        const idMatch = clean.match(/#([a-zA-Z0-9_-]+)/);
        if (idMatch && this.getAttribute('id') !== idMatch[1]) return false;
        const classMatches = [...clean.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
        if (classMatches.length) {
          const classes = (this.className || '').split(/\s+/);
          for (const [, cls] of classMatches) {
            if (!classes.includes(cls)) return false;
          }
        }
        const attrMatches = [...clean.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
        for (const [, attr, val] of attrMatches) {
          if (val === undefined) {
            if (!this.hasAttribute(attr)) return false;
          } else if (this.getAttribute(attr) !== val) {
            return false;
          }
        }
        return Boolean(tagMatch || idMatch || classMatches.length || attrMatches.length);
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
      const walk = node => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  const documentElement = new FakeElement('html');
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  documentElement.append(head, body);

  const doc = {
    documentElement,
    head,
    body,
    activeElement: null,
    createElement: tag => new FakeElement(tag),
    querySelector: sel => documentElement.querySelector(sel),
    querySelectorAll: sel => documentElement.querySelectorAll(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };

  return { doc, FakeElement };
}

test('client.js mounts header button, sidebar menu items, Settings card, and cleans up on remove()', async () => {
  const { doc } = createFakeDom();

  // Header More actions button
  const headerBar = doc.createElement('div');
  const moreBtn = doc.createElement('button');
  moreBtn.setAttribute('aria-label', 'More actions');
  headerBar.append(moreBtn);
  doc.body.append(headerBar);

  // Sidebar menu with Rename anchor and React Fiber cascadeId
  const menu = doc.createElement('div');
  menu.setAttribute('role', 'menu');
  const renameItem = doc.createElement('div');
  renameItem.setAttribute('data-testid', 'conversation-rename-menu-item');
  renameItem.className = 'menu-item-cls';
  const iconSpan = doc.createElement('span');
  iconSpan.setAttribute('data-icon', '');
  renameItem.append(iconSpan);
  renameItem.__reactFiber$test = { memoizedProps: { cascadeId: CID_2 }, return: null };
  menu.append(renameItem);
  doc.body.append(menu);

  // Settings -> General container
  const settingsModal = doc.createElement('div');
  settingsModal.setAttribute('aria-label', 'Settings');
  const settingsList = doc.createElement('div');
  const perms = doc.createElement('div');
  perms.setAttribute('id', 'agent-permissions');
  settingsList.append(perms);
  settingsModal.append(settingsList);
  doc.body.append(settingsModal);

  const dispatched = [];
  const sandbox = {
    window: null,
    document: doc,
    Element: doc.body.constructor,
    location: { hostname: '127.0.0.1', pathname: `/c/${CID_1}` },
    crypto: { randomUUID: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(dispatched.length + 1).padStart(12, '0')}` },
    MutationObserver: class { observe() {} disconnect() {} },
    KeyboardEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;

  const clientCode = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  sandbox.__antigravityCnTitleRequestV1 = (reqId) => {
    const req = sandbox.__antigravityCnTitleV1.takeRequest(reqId);
    if (!req) return;
    dispatched.push(req);
    if (req.action === 'summarize') {
      sandbox.__antigravityCnTitleV1.complete(reqId, { ok: true, title: '实测生成的新中文标题', elapsedMs: 6200 });
    } else if (req.action === 'toggleLock') {
      sandbox.__antigravityCnTitleV1.complete(reqId, { ok: true, locked: req.locked });
    } else if (req.action === 'saveApiKey') {
      sandbox.__antigravityCnTitleV1.complete(reqId, { ok: true, keyStatus: { configured: true, source: 'keychain', account: 'jkgiftkey', masked: 'AQ.A...VoCQ' } });
    } else {
      sandbox.__antigravityCnTitleV1.complete(reqId, { ok: true });
    }
  };

  vm.runInNewContext(clientCode, sandbox);
  const api = sandbox.__antigravityCnTitleV1;
  assert.ok(api);

  api.update({
    supported: true,
    config: { mode: 'auto', model: 'gemini-4-hydrogen', thinkingLevel: 'low', updateEveryTurns: 3, keychainAccount: 'jkgiftkey' },
    keyStatus: { configured: true, source: 'keychain', account: 'jkgiftkey', masked: 'AQ.A...VoCQ' },
    busy: [],
    locked: {},
  });

  const info = api.inspect();
  assert.equal(info.headerButtons, 1);
  assert.equal(info.menuItems, 2);
  assert.equal(info.settingsMounted, true);

  // Click header button -> dispatches summarize for CID_1
  const headerHost = headerBar.querySelector('ag-cn-title-action');
  assert.ok(headerHost);
  headerHost.shadowRoot.querySelector('button').dispatchEvent({ type: 'click' });
  await new Promise(r => setTimeout(r, 10));
  assert.ok(dispatched.some(d => d.action === 'summarize' && d.cascadeId === CID_1));

  // Click sidebar lock menu item -> dispatches toggleLock for CID_2
  const lockItem = menu.querySelector('[data-testid="conversation-cn-title-lock-item"]');
  assert.ok(lockItem);
  lockItem.dispatchEvent({ type: 'click' });
  await new Promise(r => setTimeout(r, 10));
  assert.ok(dispatched.some(d => d.action === 'toggleLock' && d.cascadeId === CID_2 && d.locked === true));

  // Click Extra High thinking level, 每 1 轮, and 全篇主线 in Settings -> dispatches updateConfig
  const extraHighBtn = settingsList.querySelector('[data-testid="ag-cn-title-thinking-extra_high"]');
  assert.ok(extraHighBtn);
  extraHighBtn.dispatchEvent({ type: 'click' });
  const turns1Btn = settingsList.querySelector('[data-testid="ag-cn-title-turns-1"]');
  assert.ok(turns1Btn);
  turns1Btn.dispatchEvent({ type: 'click' });
  const focusOverallBtn = settingsList.querySelector('[data-testid="ag-cn-title-focus-overall"]');
  assert.ok(focusOverallBtn);
  focusOverallBtn.dispatchEvent({ type: 'click' });
  await new Promise(r => setTimeout(r, 10));
  assert.ok(dispatched.some(d => d.action === 'updateConfig' && d.patch?.thinkingLevel === 'extra_high'));
  assert.ok(dispatched.some(d => d.action === 'updateConfig' && d.patch?.updateEveryTurns === 1));
  assert.ok(dispatched.some(d => d.action === 'updateConfig' && d.patch?.focusStrategy === 'overall'));

  // Clean unmount removes all injected elements
  api.remove();
  assert.equal(headerBar.querySelector('ag-cn-title-action'), null);
  assert.equal(doc.querySelectorAll('[data-ag-cn-title-menu]').length, 0);
  assert.equal(doc.querySelector('[data-ag-cn-title-settings]'), null);
  assert.equal(sandbox.__antigravityCnTitleV1, undefined);
});

test('client.js mounts Settings card on 2.42+ General page without #agent-permissions and skips Permissions page', () => {
  const { doc } = createFakeDom();
  const settingsModal = doc.createElement('div');
  settingsModal.setAttribute('aria-label', 'Settings');
  const heading = doc.createElement('h1');
  heading.textContent = 'General';
  const space = doc.createElement('div');
  space.className = 'space-y-6';
  const nativeSec = doc.createElement('div');
  nativeSec.className = 'space-y-2';
  const nativeCard = doc.createElement('div');
  nativeCard.className = 'agy-card';
  nativeSec.append(nativeCard);
  space.append(nativeSec);
  settingsModal.append(heading, space);
  doc.body.append(settingsModal);

  const sandbox = {
    window: null,
    document: doc,
    Element: doc.body.constructor,
    location: { hostname: '127.0.0.1', pathname: '/' },
    crypto: { randomUUID: () => 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001' },
    MutationObserver: class { observe() {} disconnect() {} },
    KeyboardEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  sandbox.__antigravityCnTitleRequestV1 = () => {};

  const clientCode = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');
  vm.runInNewContext(clientCode, sandbox);
  const api = sandbox.__antigravityCnTitleV1;
  api.update({
    supported: true,
    config: { mode: 'auto', model: 'gemini-4-hydrogen', thinkingLevel: 'low', updateEveryTurns: 3, keychainAccount: 'jkgiftkey' },
    keyStatus: { configured: false },
    busy: [],
    locked: {},
  });

  assert.equal(api.inspect().settingsMounted, true);
  assert.ok(space.querySelector('[data-ag-cn-title-settings]'));

  // Dedicated Permissions screen must not mount CN Title card even if #agent-permissions exists there.
  heading.textContent = 'Permissions';
  const perms = doc.createElement('div');
  perms.setAttribute('id', 'agent-permissions');
  space.append(perms);
  api.update({
    supported: true,
    config: { mode: 'auto', model: 'gemini-4-hydrogen', thinkingLevel: 'low', updateEveryTurns: 3, keychainAccount: 'jkgiftkey' },
    keyStatus: { configured: false },
    busy: [],
    locked: {},
  });
  assert.equal(api.inspect().settingsMounted, false);
  assert.equal(doc.querySelector('[data-ag-cn-title-settings]'), null);
  api.remove();
});
