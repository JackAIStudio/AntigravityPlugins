import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  AudioPlayerStore,
  DEFAULT_CONFIG,
  formatModeLabel,
  isSupported,
  isValidUuid,
  normalizeAutoplayMode,
  normalizeConfig,
  normalizeVolume,
} from './audio-player.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');

test('isSupported checks >= 2.32.0', () => {
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.38.0'), true);
  assert.equal(isSupported('3.0.0-beta.1'), true);
  assert.equal(isSupported(''), false);
  assert.equal(isSupported(null), false);
});

test('normalize helpers validate modes, volume, config, and UUID', () => {
  assert.equal(normalizeAutoplayMode('ALWAYS'), 'always');
  assert.equal(normalizeAutoplayMode(' follow '), 'follow');
  assert.equal(normalizeAutoplayMode('off'), 'off');
  assert.equal(normalizeAutoplayMode('invalid', 'off'), 'off');
  assert.equal(normalizeVolume(1.5), 1);
  assert.equal(normalizeVolume(-0.2), 0);
  assert.equal(normalizeVolume(0.654), 0.65);
  assert.equal(normalizeVolume(NaN, 0.8), 0.8);
  assert.equal(isValidUuid('4af56170-d161-4ec2-87e1-c28542126c96'), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.match(formatModeLabel('follow'), /切歌续播/);
  assert.match(formatModeLabel('off'), /手动/);
  assert.match(formatModeLabel('always'), /自动播放/);

  assert.deepEqual(normalizeConfig(null), { ...DEFAULT_CONFIG });
  assert.deepEqual(
    normalizeConfig({
      autoplayMode: 'follow',
      rememberVolume: false,
      rememberedMuted: true,
      rememberedVolume: 0.427,
      loop: true,
      syncTime: true,
    }),
    {
      version: 1,
      autoplayMode: 'follow',
      rememberVolume: false,
      rememberedMuted: true,
      rememberedVolume: 0.43,
      loop: true,
      syncTime: true,
    },
  );
});

test('AudioPlayerStore persists config atomically with 0600 mode and reloads cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-test-'));
  const filePath = path.join(tmpDir, 'config.json');

  try {
    const store = new AudioPlayerStore(filePath);
    assert.deepEqual(store.snapshot(), {
      autoplayMode: 'always',
      rememberVolume: true,
      rememberedMuted: false,
      rememberedVolume: 1,
      loop: false,
      syncTime: false,
    });

    const r1 = store.applyRequest({ action: 'setConfig', autoplayMode: 'follow', loop: true, syncTime: true }, 1700000100000);
    assert.equal(r1.ok, true);
    assert.equal(r1.changed, true);
    assert.equal(r1.config.autoplayMode, 'follow');
    assert.equal(r1.config.loop, true);
    assert.equal(r1.config.syncTime, true);

    // No-op should not bump revision
    const rev = store.revision;
    const r1Same = store.applyRequest({ action: 'setConfig', autoplayMode: 'follow', loop: true }, 1700000100500);
    assert.equal(r1Same.changed, false);
    assert.equal(store.revision, rev);

    const r2 = store.applyRequest({ action: 'rememberAudio', muted: false, volume: 0.546 }, 1700000200000);
    assert.equal(r2.changed, true);
    assert.equal(r2.config.rememberedVolume, 0.55);

    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);

    const reloaded = new AudioPlayerStore(filePath);
    assert.deepEqual(reloaded.snapshot(), store.snapshot());

    const r3 = reloaded.applyRequest({ action: 'resetRemembered' }, 1700000300000);
    assert.equal(r3.changed, true);
    assert.equal(r3.config.rememberedMuted, false);
    assert.equal(r3.config.rememberedVolume, 1);

    assert.throws(() => reloaded.applyRequest({ action: 'setConfig', autoplayMode: 'invalid' }));
    assert.throws(() => reloaded.applyRequest({ action: 'setConfig', loop: 'yes' }));
    assert.throws(() => reloaded.applyRequest({ action: 'unknown' }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AudioPlayerStore tolerates corrupted JSON gracefully', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-corrupt-'));
  const filePath = path.join(tmpDir, 'config.json');
  try {
    fs.writeFileSync(filePath, '{bad json');
    const store = new AudioPlayerStore(filePath);
    assert.deepEqual(store.snapshot(), {
      autoplayMode: 'always',
      rememberVolume: true,
      rememberedMuted: false,
      rememberedVolume: 1,
      loop: false,
      syncTime: false,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---- Minimal DOM harness for client.js end-to-end tests ----

function createFakeDom({ initialPathname = '/c/conv-1', initialSearch = '?tab=file__01' } = {}) {
  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.key = init.key || '';
      this.target = null;
      this.defaultPrevented = false;
      this.propagationStopped = false;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this.propagationStopped = true; }
    composedPath() {
      const out = [];
      let cur = this.target;
      while (cur) {
        out.push(cur);
        cur = cur.parentElement || cur.host || null;
      }
      return out;
    }
  }

  function matchSingleSelector(el, sel) {
    const trimmed = sel.trim();
    if (!trimmed) return false;
    if (trimmed === 'audio') return el.tagName === 'AUDIO';
    if (trimmed.startsWith('#')) return el.id === trimmed.slice(1);
    if (trimmed.startsWith('.')) {
      const cls = trimmed.slice(1).replace(/\\\//g, '/');
      return (el.className || '').split(/\s+/).includes(cls);
    }
    const attrEq = trimmed.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
    const attrHas = trimmed.match(/^\[([^=\]]+)\]$/);
    if (attrHas) return el.hasAttribute(attrHas[1]);
    return el.tagName.toLowerCase() === trimmed.toLowerCase();
  }

  function matchesSelector(el, selector) {
    return selector.split(',').some(part => {
      const tokens = part.trim().split(/\s+/);
      if (tokens.length === 1) return matchSingleSelector(el, tokens[0]);
      const leaf = tokens[tokens.length - 1];
      if (!matchSingleSelector(el, leaf)) return false;
      let cur = el.parentElement;
      for (let i = tokens.length - 2; i >= 0; i--) {
        let matched = false;
        while (cur) {
          if (matchSingleSelector(cur, tokens[i])) {
            matched = true;
            cur = cur.parentElement;
            break;
          }
          cur = cur.parentElement;
        }
        if (!matched) return false;
      }
      return true;
    });
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this.attributes = new Map();
      this.children = [];
      this.parentElement = null;
      this.shadowRoot = null;
      this.dataset = {};
      this.style = {};
      this.hidden = false;
      this.inert = false;
      this.disabled = false;
      this.title = '';
      this.type = '';
      this._textContent = '';
      this._innerHTML = '';
      this._listeners = new Map();
      if (this.tagName === 'AUDIO') {
        this.controls = false;
        this.autoplay = false;
        this.loop = false;
        this.muted = false;
        this.volume = 1;
        this.paused = true;
        this.ended = false;
        this.seeking = false;
        this.currentTime = 0;
        this.duration = NaN;
        this.readyState = 0;
        this.src = '';
        this.currentSrc = '';
        this.playCalls = 0;
        this.pauseCalls = 0;
        this._playImpl = null;
      }
    }

    get id() { return this.getAttribute('id') || ''; }
    set id(v) { this.setAttribute('id', String(v)); }

    get className() { return this.getAttribute('class') || ''; }
    set className(v) { this.setAttribute('class', String(v)); }

    get textContent() { return this._textContent; }
    set textContent(v) { this._textContent = String(v); }

    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) { this._innerHTML = String(v); }

    get firstElementChild() { return this.children[0] || null; }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentElement || cur.host || null;
      }
      return false;
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (this.tagName === 'AUDIO') {
        if (name === 'controls') this.controls = true;
        if (name === 'autoplay') this.autoplay = true;
        if (name === 'loop') this.loop = true;
        if (name === 'src') {
          const v = String(value);
          // Emulate real Chromium behavior where <audio src=""> resolves .src to location.href
          this.src = v === '' ? win.location.href : v;
          this.currentSrc = v;
        }
      }
    }

    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    hasAttribute(name) {
      return this.attributes.has(name);
    }

    removeAttribute(name) {
      this.attributes.delete(name);
      if (this.tagName === 'AUDIO' && name === 'src') {
        this.src = '';
        this.currentSrc = '';
      }
    }

    attachShadow() {
      const root = new FakeElement('#shadow-root');
      root.host = this;
      this.shadowRoot = root;
      return root;
    }

    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.parentElement) n.remove();
        n.parentElement = this;
        this.children.push(n);
      }
    }

    insertBefore(node, ref) {
      if (!node) return node;
      if (node.parentElement) node.remove();
      const idx = ref ? this.children.indexOf(ref) : -1;
      node.parentElement = this;
      if (idx >= 0) this.children.splice(idx, 0, node);
      else this.children.push(node);
      return node;
    }

    insertAdjacentElement(pos, node) {
      if (pos === 'afterend' && this.parentElement) {
        if (node.parentElement) node.remove();
        const idx = this.parentElement.children.indexOf(this);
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

    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement || cur.host || null;
      }
      return false;
    }

    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }

    querySelectorAll(selector) {
      const out = [];
      const walk = node => {
        for (const child of node.children) {
          if (matchesSelector(child, selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }

    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }

    getBoundingClientRect() {
      if (this.hidden || this.style.display === 'none' || this.style.width === '0px' || this.style.height === '0px') {
        return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      }
      return { left: 100, top: 40, right: 420, bottom: 96, width: 320, height: 56 };
    }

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
      event.target = event.target || this;
      // Document capture listeners first if connected
      if (this !== doc && this.isConnected) {
        for (const fn of [...(doc._listeners.get(`${event.type}:c`) || [])]) {
          fn(event);
          if (event.propagationStopped) return !event.defaultPrevented;
        }
      }
      for (const fn of [...(this._listeners.get(`${event.type}:c`) || [])]) {
        fn(event);
        if (event.propagationStopped) return !event.defaultPrevented;
      }
      for (const fn of [...(this._listeners.get(`${event.type}:b`) || [])]) {
        fn(event);
        if (event.propagationStopped) return !event.defaultPrevented;
      }
      return !event.defaultPrevented;
    }

    click() {
      const ev = new FakeEvent('click', { bubbles: true, cancelable: true });
      ev.target = this;
      return this.dispatchEvent(ev);
    }

    play() {
      if (this.tagName !== 'AUDIO') return Promise.resolve();
      this.playCalls += 1;
      if (this._playImpl) return this._playImpl();
      this.paused = false;
      this.ended = false;
      this.dispatchEvent(new FakeEvent('play'));
      this.dispatchEvent(new FakeEvent('playing'));
      return Promise.resolve();
    }

    pause() {
      if (this.tagName !== 'AUDIO') return;
      this.pauseCalls += 1;
      const wasPlaying = !this.paused;
      this.paused = true;
      if (wasPlaying) this.dispatchEvent(new FakeEvent('pause'));
    }
  }

  const doc = {
    documentElement: new FakeElement('html'),
    head: new FakeElement('head'),
    body: new FakeElement('body'),
    hidden: false,
    _listeners: new Map(),
    createElement(tag) { return new FakeElement(tag); },
    querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel); },
    querySelector(sel) { return this.documentElement.querySelector(sel); },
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
      event.target = event.target || this.body;
      for (const fn of [...(this._listeners.get(`${event.type}:c`) || [])]) fn(event);
      for (const fn of [...(this._listeners.get(`${event.type}:b`) || [])]) fn(event);
    },
  };
  doc.documentElement.append(doc.head, doc.body);

  const observers = [];
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; observers.push(this); }
    observe() {}
    disconnect() {}
    trigger(records = [{ type: 'childList', addedNodes: [doc.body] }]) { this.cb(records); }
  }

  const winListeners = new Map();
  const win = {
    location: {
      hostname: '127.0.0.1',
      origin: 'https://127.0.0.1:56140',
      href: `https://127.0.0.1:56140${initialPathname}${initialSearch}`,
      pathname: initialPathname,
      search: initialSearch,
    },
    innerWidth: 1280,
    innerHeight: 800,
    document: doc,
    crypto: globalThis.crypto,
    MutationObserver: FakeMutationObserver,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    getComputedStyle(el) {
      return {
        display: el.style.display || 'block',
        visibility: el.style.visibility || 'visible',
        opacity: el.style.opacity || '1',
        overflow: el.style.overflow || 'visible',
        overflowX: el.style.overflowX || el.style.overflow || 'visible',
        overflowY: el.style.overflowY || el.style.overflow || 'visible',
      };
    },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  };
  win.top = win;
  win.window = win;

  function triggerScan() {
    for (const obs of observers) obs.trigger();
  }

  function simulateUserClick(target = doc.body) {
    const pd = new FakeEvent('pointerdown', { bubbles: true });
    pd.target = target;
    doc.dispatchEvent(pd);
    const ck = new FakeEvent('click', { bubbles: true });
    ck.target = target;
    doc.dispatchEvent(ck);
  }

  function createSideAudioViewer({ uri = 'file:///Users/test/01.wav', src = 'blob:audio-1', duration = 83, readyState = 4 } = {}) {
    const panel = doc.createElement('div');
    const header = doc.createElement('div');
    header.setAttribute('aria-label', 'File Viewer header');
    header.className = 'flex items-center justify-between group/file-row';

    const crumbs = doc.createElement('div');
    const uriBtn = doc.createElement('button');
    uriBtn.setAttribute('data-uri', uri);
    crumbs.append(uriBtn);

    const actions = doc.createElement('div');
    const moreBtn = doc.createElement('button');
    moreBtn.setAttribute('data-testid', 'more-actions-overflow');
    actions.append(moreBtn);
    header.append(crumbs, actions);

    const body = doc.createElement('div');
    const audio = doc.createElement('audio');
    audio.setAttribute('controls', '');
    if (src) audio.setAttribute('src', src);
    audio.duration = duration;
    audio.readyState = readyState;
    body.append(audio);

    panel.append(header, body);
    doc.body.append(panel);
    return { panel, header, uriBtn, actions, body, audio };
  }

  function createSettingsModal({ withVideoSound = false } = {}) {
    const modal = doc.createElement('div');
    modal.setAttribute('aria-label', 'Settings');
    const container = doc.createElement('div');
    const perms = doc.createElement('div');
    perms.id = 'agent-permissions';
    const voice = doc.createElement('div');
    voice.id = 'voice';
    container.append(perms, voice);
    let vsCard = null;
    if (withVideoSound) {
      vsCard = doc.createElement('div');
      vsCard.setAttribute('data-ag-video-sound-settings', 'true');
      container.append(vsCard);
    }
    modal.append(container);
    doc.body.append(modal);
    return { modal, container, perms, voice, vsCard };
  }

  return { doc, win, FakeEvent, triggerScan, simulateUserClick, createSideAudioViewer, createSettingsModal };
}

function mountClient(dom, store = null) {
  const requests = [];
  if (store) {
    dom.win.__antigravityAudioPlayerRequestV1 = requestId => {
      const api = dom.win.__antigravityAudioPlayerV1;
      const req = api.takeRequest(requestId);
      requests.push(req);
      if (!req) return;
      if (req.action === 'sync') {
        api.update({ supported: true, revision: store.revision, config: store.snapshot() });
        api.complete(requestId, { ok: true, action: 'sync', config: store.snapshot(), revision: store.revision });
        return;
      }
      const res = store.applyRequest(req);
      api.complete(requestId, res);
    };
  }
  const context = vm.createContext({
    ...dom.win,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
    Error,
    RegExp,
    JSON,
    console,
  });
  vm.runInContext(clientSource, context);
  return { api: dom.win.__antigravityAudioPlayerV1, requests };
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('cold start does not surprise-autoplay existing audio, but applies remembered volume and mounts trigger', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  store.applyRequest({ action: 'rememberAudio', muted: false, volume: 0.45 });
  store.applyRequest({ action: 'setConfig', loop: true });

  const dom = createFakeDom();
  const { audio } = dom.createSideAudioViewer({ uri: 'file:///Users/test/01.wav', src: 'blob:1' });
  const { api } = mountClient(dom, store);

  try {
    assert.equal(audio.playCalls, 0);
    assert.equal(audio.paused, true);
    assert.equal(audio.volume, 0.45);
    assert.equal(audio.loop, true);
    assert.equal(api.inspect().mountedTriggers, 1);
    assert.equal(api.inspect().sidePanelAudios, 1);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('always mode auto-plays on file switch including transient empty blob src', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { uriBtn, audio } = dom.createSideAudioViewer({ uri: 'file:///Users/test/01.wav', src: 'blob:1' });
  const { api } = mountClient(dom, store);

  try {
    // Cold start remains paused
    assert.equal(audio.playCalls, 0);

    // User clicks another audio link in chat -> React updates header URI, transiently clears src, then sets new blob URL
    const chatLink = dom.doc.createElement('a');
    dom.doc.body.append(chatLink);
    dom.simulateUserClick(chatLink);

    uriBtn.setAttribute('data-uri', 'file:///Users/test/02.wav');
    audio.setAttribute('src', '');
    dom.triggerScan();
    await wait(50);
    assert.equal(audio.playCalls, 0);

    // New blob arrives
    audio.setAttribute('src', 'blob:2');
    audio.dispatchEvent(new dom.FakeEvent('loadstart'));
    audio.dispatchEvent(new dom.FakeEvent('loadedmetadata'));
    await wait(50);

    assert.equal(audio.playCalls, 1);
    assert.equal(audio.paused, false);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('follow mode continues playing only when previous track was playing, stays silent if user paused', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  store.applyRequest({ action: 'setConfig', autoplayMode: 'follow' });

  const dom = createFakeDom();
  const { uriBtn, audio } = dom.createSideAudioViewer({ uri: 'file:///Users/test/01.wav', src: 'blob:1' });
  const { api } = mountClient(dom, store);

  try {
    const link = dom.doc.createElement('a');
    dom.doc.body.append(link);

    // User starts playing track 01 manually
    await audio.play();
    audio.currentTime = 12.5;
    audio.dispatchEvent(new dom.FakeEvent('timeupdate'));
    assert.equal(audio.paused, false);

    // Switch to 02 while 01 is playing -> should auto-play!
    dom.simulateUserClick(link);
    audio.paused = true; // Browser stops old playback on src swap
    uriBtn.setAttribute('data-uri', 'file:///Users/test/02.wav');
    audio.setAttribute('src', 'blob:2');
    audio.dispatchEvent(new dom.FakeEvent('loadstart'));
    await wait(50);
    assert.equal(audio.paused, false);
    const playsAfter02 = audio.playCalls;

    // Now user manually pauses track 02
    audio.pause();
    assert.equal(audio.paused, true);

    // Switch to 03 while paused -> follow mode must NOT auto-play
    dom.simulateUserClick(link);
    uriBtn.setAttribute('data-uri', 'file:///Users/test/03.wav');
    audio.setAttribute('src', 'blob:3');
    audio.dispatchEvent(new dom.FakeEvent('loadstart'));
    await wait(50);
    assert.equal(audio.playCalls, playsAfter02);
    assert.equal(audio.paused, true);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('syncTime A/B mode seeks new track to previous time before playing and safely falls back on shorter tracks or ended tracks', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  store.applyRequest({ action: 'setConfig', autoplayMode: 'always', syncTime: true });

  const dom = createFakeDom();
  const { uriBtn, audio } = dom.createSideAudioViewer({ uri: 'file:///Users/test/01.wav', src: 'blob:1', duration: 83, readyState: 4 });
  const { api } = mountClient(dom, store);

  try {
    const link = dom.doc.createElement('a');
    dom.doc.body.append(link);

    await audio.play();
    audio.currentTime = 32.5;
    audio.dispatchEvent(new dom.FakeEvent('timeupdate'));

    // Switch to 02.wav (83s) with metadata arriving asynchronously
    dom.simulateUserClick(link);
    audio.paused = true;
    audio.currentTime = 0;
    audio.duration = NaN;
    audio.readyState = 0;
    uriBtn.setAttribute('data-uri', 'file:///Users/test/02.wav');
    audio.setAttribute('src', 'blob:2');
    audio.dispatchEvent(new dom.FakeEvent('loadstart'));

    // Should wait for loadedmetadata before seeking & playing
    assert.equal(audio.paused, true);

    audio.duration = 83;
    audio.readyState = 1;
    audio.dispatchEvent(new dom.FakeEvent('loadedmetadata'));
    await wait(30);

    assert.equal(audio.currentTime, 32.5);
    assert.equal(audio.paused, false);

    // Now switch to a shorter track (20s < 32.5s) -> should start from 0s
    dom.simulateUserClick(link);
    audio.paused = true;
    audio.currentTime = 0;
    audio.duration = 20;
    audio.readyState = 1;
    uriBtn.setAttribute('data-uri', 'file:///Users/test/03_short.wav');
    audio.setAttribute('src', 'blob:3');
    audio.dispatchEvent(new dom.FakeEvent('loadstart'));
    await wait(30);

    assert.equal(audio.currentTime, 0);
    assert.equal(audio.paused, false);

    // If track finishes naturally (ended = true), next track should start at 0s
    audio.currentTime = 20;
    audio.ended = true;
    audio.paused = true;
    audio.dispatchEvent(new dom.FakeEvent('ended'));

    dom.simulateUserClick(link);
    audio.ended = false;
    audio.currentTime = 0;
    audio.duration = 83;
    audio.readyState = 1;
    uriBtn.setAttribute('data-uri', 'file:///Users/test/04.wav');
    audio.setAttribute('src', 'blob:4');
    audio.dispatchEvent(new dom.FakeEvent('loadstart'));
    await wait(30);

    assert.equal(audio.currentTime, 0);
    assert.equal(audio.paused, false);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('conversation switch pauses old audio and blocks surprise autoplay, while subsequent in-conversation click auto-plays', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom({ initialPathname: '/c/conv-A' });
  const { panel, audio } = dom.createSideAudioViewer({ uri: 'file:///Users/test/old.wav', src: 'blob:old' });
  const { api } = mountClient(dom, store);

  try {
    await audio.play();
    assert.equal(audio.paused, false);

    // Click another conversation in sidebar -> pathname changes to /c/conv-B
    dom.simulateUserClick(dom.doc.body);
    dom.win.location.pathname = '/c/conv-B';
    dom.win.location.search = '?tab=file__restored';
    panel.remove();

    const restored = dom.createSideAudioViewer({ uri: 'file:///Users/test/restored.wav', src: 'blob:restored' });
    dom.triggerScan();
    await wait(60);

    assert.equal(audio.paused, true);
    assert.equal(restored.audio.playCalls, 0);
    assert.equal(restored.audio.paused, true);

    // Now inside conv-B, user explicitly clicks another audio link -> should auto-play
    const chatLink = dom.doc.createElement('a');
    dom.doc.body.append(chatLink);
    dom.simulateUserClick(chatLink);
    dom.win.location.search = '?tab=file__picked';
    restored.uriBtn.setAttribute('data-uri', 'file:///Users/test/picked.wav');
    restored.audio.setAttribute('src', 'blob:picked');
    restored.audio.dispatchEvent(new dom.FakeEvent('loadstart'));
    await wait(50);

    assert.equal(restored.audio.playCalls, 1);
    assert.equal(restored.audio.paused, false);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('global mutual exclusion, inline audio safety, and sidebar collapse/reopen behavior', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { panel, uriBtn, audio: sideAudio } = dom.createSideAudioViewer({ uri: 'file:///Users/test/side.wav', src: 'blob:side' });

  // Inline chat audio (must NEVER auto-play, only participate in exclusion + volume)
  const inlineWrap = dom.doc.createElement('div');
  const inlineAudio = dom.doc.createElement('audio');
  inlineAudio.setAttribute('controls', '');
  inlineAudio.setAttribute('src', 'blob:inline');
  inlineWrap.append(inlineAudio);
  dom.doc.body.append(inlineWrap);

  // Control-less waveform audio (must be ignored)
  const waveAudio = dom.doc.createElement('audio');
  waveAudio.setAttribute('src', 'blob:wave');
  dom.doc.body.append(waveAudio);

  const { api } = mountClient(dom, store);

  try {
    assert.equal(api.inspect().trackedAudios, 2);
    assert.equal(inlineAudio.playCalls, 0);

    // Play side audio -> then manually play inline audio -> side audio must auto-pause
    await sideAudio.play();
    assert.equal(sideAudio.paused, false);

    await inlineAudio.play();
    assert.equal(sideAudio.paused, true);
    assert.equal(inlineAudio.paused, false);

    // Play side audio again -> inline audio must auto-pause
    await sideAudio.play();
    assert.equal(inlineAudio.paused, true);
    assert.equal(sideAudio.paused, false);

    // Collapse sidebar -> sideAudio becomes hidden and immediately pauses
    panel.style.width = '0px';
    panel.style.overflow = 'hidden';
    dom.triggerScan();
    await wait(50);
    assert.equal(sideAudio.paused, true);
    const playsBeforeReopen = sideAudio.playCalls;

    // Expand sidebar back to SAME audio -> stays paused without surprise playback
    dom.simulateUserClick(dom.doc.body);
    panel.style.width = '';
    panel.style.overflow = '';
    dom.triggerScan();
    await wait(50);
    assert.equal(sideAudio.playCalls, playsBeforeReopen);
    assert.equal(sideAudio.paused, true);

    // Switch viewer to an image file (non-audio), then switch back to same audio -> should auto-play!
    sideAudio.remove();
    uriBtn.setAttribute('data-uri', 'file:///Users/test/cover.png');
    dom.triggerScan();
    await wait(50);

    dom.simulateUserClick(dom.doc.body);
    uriBtn.setAttribute('data-uri', 'file:///Users/test/side.wav');
    const returnedAudio = dom.doc.createElement('audio');
    returnedAudio.setAttribute('controls', '');
    returnedAudio.setAttribute('src', 'blob:side-2');
    returnedAudio.duration = 40;
    returnedAudio.readyState = 4;
    panel.children[1].append(returnedAudio);
    dom.triggerScan();
    await wait(50);

    assert.equal(returnedAudio.playCalls, 1);
    assert.equal(returnedAudio.paused, false);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('media-preview large/proxy audio mounted asynchronously auto-plays seamlessly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { panel, uriBtn, body, audio: initialAudio } = dom.createSideAudioViewer({ uri: 'file:///Users/test/small.mp3', src: 'blob:small' });
  const { api } = mountClient(dom, store);

  try {
    // User clicks a >20MB WAV file -> native audio unmounts, header URI updates immediately, media-preview mounts audio after delay
    dom.simulateUserClick(dom.doc.body);
    initialAudio.remove();
    uriBtn.setAttribute('data-uri', 'file:///Users/test/master_50mb.wav');
    dom.triggerScan();
    await wait(60);

    // Simulate media-preview overlay mounting <audio controls> after proxy/stream preparation
    const overlay = dom.doc.createElement('div');
    overlay.setAttribute('data-ag-media-preview-root', 'true');
    overlay.setAttribute('data-ag-media-path', '/Users/test/master_50mb.wav');
    const bigAudio = dom.doc.createElement('audio');
    bigAudio.setAttribute('data-testid', 'ag-media-preview-audio');
    bigAudio.setAttribute('controls', '');
    bigAudio.setAttribute('src', 'http://127.0.0.1:43210/stream/token123');
    bigAudio.duration = 180;
    bigAudio.readyState = 4;
    overlay.append(bigAudio);
    body.append(overlay);

    dom.triggerScan();
    await wait(60);

    assert.equal(bigAudio.playCalls, 1);
    assert.equal(bigAudio.paused, false);
    assert.equal(api.inspect().mountedTriggers, 1);
    assert.ok(panel.querySelector('[data-ag-audio-player-trigger]'));
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('header popover, Settings -> General card placement, volume persistence, and clean remove()', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { header, audio } = dom.createSideAudioViewer({ uri: 'file:///Users/test/01.wav', src: 'blob:1' });
  const { container, vsCard } = dom.createSettingsModal({ withVideoSound: true });
  const { api } = mountClient(dom, store);

  try {
    // Settings card mounted right after Video Sound card
    const settingsEl = container.querySelector('[data-ag-audio-player-settings]');
    assert.ok(settingsEl);
    assert.equal(container.children.indexOf(settingsEl), container.children.indexOf(vsCard) + 1);

    // Toggle syncTime & loop from Settings card
    const syncBtn = settingsEl.querySelector('[data-testid="ag-audio-player-toggle-sync-time"]');
    const loopBtn = settingsEl.querySelector('[data-testid="ag-audio-player-toggle-loop"]');
    syncBtn.click();
    loopBtn.click();
    await wait(30);

    assert.equal(store.config.syncTime, true);
    assert.equal(store.config.loop, true);
    assert.equal(audio.loop, true);

    // Open header popover and switch mode to 'follow'
    const trigger = header.querySelector('[data-ag-audio-player-trigger]');
    assert.ok(trigger);
    trigger.click();
    assert.equal(api.inspect().popoverOpen, true);

    const popHost = dom.doc.querySelector('[data-ag-audio-player-popover]');
    const followBtn = popHost.shadowRoot.querySelector('[data-mode="follow"]');
    followBtn.click();
    await wait(30);
    assert.equal(store.config.autoplayMode, 'follow');

    // User adjusts audio volume -> debounced persist
    audio.volume = 0.6;
    audio.dispatchEvent(new dom.FakeEvent('volumechange'));
    await wait(320);
    assert.equal(store.config.rememberedVolume, 0.6);

    // Reset volume via Settings button
    const resetBtn = settingsEl.querySelector('[data-testid="ag-audio-player-reset"]');
    resetBtn.click();
    await wait(30);
    assert.equal(store.config.rememberedVolume, 1);
    assert.equal(audio.volume, 1);

    // Clean remove tears down all injected nodes and global bridge
    api.remove();
    assert.equal(dom.doc.querySelector('[data-ag-audio-player-trigger]'), null);
    assert.equal(dom.doc.querySelector('[data-ag-audio-player-settings]'), null);
    assert.equal(dom.doc.querySelector('[data-ag-audio-player-popover]'), null);
    assert.equal(dom.win.__antigravityAudioPlayerV1, undefined);
  } finally {
    dom.win.__antigravityAudioPlayerV1?.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('kept-alive multi-tab audio switching pauses old tab and auto-plays newly revealed tab with syncTime', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  store.applyRequest({ action: 'setConfig', autoplayMode: 'always', syncTime: true });

  const dom = createFakeDom();
  const tab1 = dom.createSideAudioViewer({ uri: 'file:///Users/test/tab1.wav', src: 'blob:tab1', duration: 90, readyState: 4 });
  const tab2 = dom.createSideAudioViewer({ uri: 'file:///Users/test/tab2.wav', src: 'blob:tab2', duration: 90, readyState: 4 });
  tab2.panel.style.display = 'none';

  const { api } = mountClient(dom, store);

  try {
    await tab1.audio.play();
    tab1.audio.currentTime = 24;
    tab1.audio.dispatchEvent(new dom.FakeEvent('timeupdate'));
    assert.equal(tab1.audio.paused, false);
    assert.equal(tab2.audio.paused, true);

    // User clicks tab2 in header bar -> tab1 hides, tab2 reveals
    dom.simulateUserClick(dom.doc.body);
    tab1.panel.style.display = 'none';
    tab2.panel.style.display = '';
    dom.triggerScan();
    await wait(60);

    assert.equal(tab1.audio.paused, true);
    assert.equal(tab2.audio.paused, false);
    assert.equal(tab2.audio.currentTime, 24);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('closing an audio tab does not unexpectedly auto-play the underlying audio tab', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-e2e-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const tab1 = dom.createSideAudioViewer({ uri: 'file:///Users/test/tab1.wav', src: 'blob:tab1', duration: 60, readyState: 4 });
  const tab2 = dom.createSideAudioViewer({ uri: 'file:///Users/test/tab2.wav', src: 'blob:tab2', duration: 60, readyState: 4 });
  tab1.panel.style.display = 'none';

  const closeBtn = dom.doc.createElement('button');
  closeBtn.setAttribute('aria-label', 'Close tab');
  dom.doc.body.append(closeBtn);

  const { api } = mountClient(dom, store);

  try {
    // Click close button to dismiss tab2 and reveal tab1 underneath
    dom.simulateUserClick(closeBtn);
    tab2.panel.remove();
    tab1.panel.style.display = '';
    dom.triggerScan();
    await wait(60);

    assert.equal(tab1.audio.playCalls, 0);
    assert.equal(tab1.audio.paused, true);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client.js mounts on 2.42+ General Settings without #agent-permissions and skips dedicated Permissions screen', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ap-242-'));
  const store = new AudioPlayerStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { doc } = dom;

  const modal = doc.createElement('div');
  modal.setAttribute('aria-label', 'Settings');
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
  modal.append(heading, space);
  doc.body.append(modal);

  const { api } = mountClient(dom, store);
  try {
    await wait(20);
    assert.equal(api.inspect().settingsMounted, true);
    assert.ok(space.querySelector('[data-ag-audio-player-settings]'));

    heading.textContent = 'Permissions';
    const perms = doc.createElement('div');
    perms.id = 'agent-permissions';
    space.append(perms);
    dom.triggerScan();
    await wait(60);
    assert.equal(api.inspect().settingsMounted, false);
    assert.equal(doc.querySelector('[data-ag-audio-player-settings]'), null);
  } finally {
    api.remove();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
