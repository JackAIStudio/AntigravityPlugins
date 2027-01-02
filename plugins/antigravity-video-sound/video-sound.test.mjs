import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  DEFAULT_CONFIG,
  VideoSoundStore,
  formatModeLabel,
  isSupported,
  isValidUuid,
  normalizeConfig,
  normalizeMode,
  normalizeVolume,
} from './video-sound.mjs';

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

test('normalizeMode, normalizeVolume, normalizeConfig, and UUID helpers validate inputs', () => {
  assert.equal(normalizeMode('UNMUTED'), 'unmuted');
  assert.equal(normalizeMode(' remember '), 'remember');
  assert.equal(normalizeMode('muted'), 'muted');
  assert.equal(normalizeMode('unknown', 'muted'), 'muted');
  assert.equal(normalizeVolume(1.5), 1);
  assert.equal(normalizeVolume(-0.2), 0);
  assert.equal(normalizeVolume(0.654), 0.65);
  assert.equal(normalizeVolume(NaN, 0.8), 0.8);
  assert.equal(isValidUuid('4af56170-d161-4ec2-87e1-c28542126c96'), true);
  assert.equal(isValidUuid('not-a-uuid'), false);
  assert.match(formatModeLabel('remember'), /记住上次/);

  assert.deepEqual(normalizeConfig(null), { ...DEFAULT_CONFIG });
  assert.deepEqual(normalizeConfig({ mode: 'remember', rememberedMuted: true, rememberedVolume: 0.427 }), {
    version: 1,
    mode: 'remember',
    rememberedMuted: true,
    rememberedVolume: 0.43,
  });
});

test('VideoSoundStore persists setMode, rememberAudio, resetRemembered with 0600 mode and reloads cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-test-'));
  const filePath = path.join(tmpDir, 'config.json');

  try {
    const store = new VideoSoundStore(filePath);
    assert.deepEqual(store.snapshot(), {
      mode: 'unmuted',
      rememberedMuted: false,
      rememberedVolume: 1,
    });

    const r1 = store.applyRequest({ action: 'setMode', mode: 'remember' }, 1700000100000);
    assert.equal(r1.ok, true);
    assert.equal(r1.changed, true);
    assert.equal(r1.config.mode, 'remember');

    // No-op update should not bump revision.
    const revAfterMode = store.revision;
    const r1Same = store.applyRequest({ action: 'setMode', mode: 'remember' }, 1700000100500);
    assert.equal(r1Same.changed, false);
    assert.equal(store.revision, revAfterMode);

    const r2 = store.applyRequest({ action: 'rememberAudio', muted: true, volume: 0.646 }, 1700000200000);
    assert.equal(r2.changed, true);
    assert.equal(r2.config.rememberedMuted, true);
    assert.equal(r2.config.rememberedVolume, 0.65);

    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);

    const reloaded = new VideoSoundStore(filePath);
    assert.deepEqual(reloaded.snapshot(), store.snapshot());

    const r3 = reloaded.applyRequest({ action: 'resetRemembered' }, 1700000300000);
    assert.equal(r3.changed, true);
    assert.equal(r3.config.rememberedMuted, false);
    assert.equal(r3.config.rememberedVolume, 1);

    assert.throws(() => reloaded.applyRequest({ action: 'setMode', mode: 'invalid' }));
    assert.throws(() => reloaded.applyRequest({ action: 'unknown' }));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('VideoSoundStore tolerates corrupted JSON gracefully', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-corrupt-'));
  const filePath = path.join(tmpDir, 'config.json');
  try {
    fs.writeFileSync(filePath, '{bad json');
    const store = new VideoSoundStore(filePath);
    assert.deepEqual(store.snapshot(), {
      mode: 'unmuted',
      rememberedMuted: false,
      rememberedVolume: 1,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---- Minimal DOM harness for client.js end-to-end tests ----

function createFakeDom() {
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
    if (trimmed === 'video') return el.tagName === 'VIDEO';
    if (trimmed.startsWith('#')) return el.id === trimmed.slice(1);
    if (trimmed.startsWith('.')) {
      const cls = trimmed.slice(1);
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
      // Simple ancestor-descendant matcher for two-part selectors like '[aria-label="Settings"] #agent-permissions'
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
      this.disabled = false;
      this.title = '';
      this.type = '';
      this._textContent = '';
      this._innerHTML = '';
      this._listeners = new Map();
      if (this.tagName === 'VIDEO') {
        this.controls = false;
        this.autoplay = false;
        this.loop = false;
        this.muted = false;
        this.defaultMuted = false;
        this.volume = 1;
        this.paused = true;
        this.ended = false;
        this.src = '';
        this.currentSrc = '';
        this.playCalls = 0;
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
      if (this.tagName === 'VIDEO') {
        if (name === 'controls') this.controls = true;
        if (name === 'autoplay') this.autoplay = true;
        if (name === 'muted') { this.muted = true; this.defaultMuted = true; }
        if (name === 'src') { this.src = String(value); this.currentSrc = String(value); }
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

    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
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

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }

    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }

    dispatchEvent(event) {
      event.target = event.target || this;
      const set = this._listeners.get(event.type);
      if (set) {
        for (const fn of [...set]) fn.call(this, event);
      }
      if (typeof this[`on${event.type}`] === 'function') {
        this[`on${event.type}`](event);
      }
      return !event.defaultPrevented;
    }

    click() {
      this.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true }));
    }

    getBoundingClientRect() {
      return { left: 900, right: 928, top: 44, bottom: 72, width: 28, height: 28 };
    }

    play() {
      this.playCalls += 1;
      if (typeof this._playImpl === 'function') return this._playImpl();
      this.paused = false;
      return Promise.resolve();
    }

    pause() {
      this.pauseCalls = (this.pauseCalls || 0) + 1;
      this.paused = true;
    }
  }

  const root = new FakeElement('html');
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  root.append(head, body);

  const docListeners = new Map();
  const winListeners = new Map();
  const observers = [];

  const doc = {
    documentElement: root,
    head,
    body,
    createElement: tag => new FakeElement(tag),
    querySelectorAll: sel => root.querySelectorAll(sel),
    querySelector: sel => root.querySelector(sel),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of [...(docListeners.get(event.type) || [])]) fn(event);
    },
  };

  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.active = false;
      observers.push(this);
    }
    observe() { this.active = true; }
    disconnect() { this.active = false; }
    trigger(records = [{ type: 'childList', addedNodes: [{}], removedNodes: [] }]) {
      if (this.active) this.cb(records);
    }
  }

  const win = {
    top: null,
    location: { hostname: '127.0.0.1', origin: 'https://127.0.0.1:64084' },
    innerWidth: 1440,
    innerHeight: 900,
    document: doc,
    MutationObserver: FakeMutationObserver,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
  };
  win.top = win;
  win.window = win;

  return {
    win,
    doc,
    FakeEvent,
    triggerMutation(records) {
      for (const ob of observers) ob.trigger(records);
    },
  };
}

function createSidePanelVideo(doc, { src = 'blob:https://127.0.0.1/video-1', headerLabel = 'File Viewer header' } = {}) {
  const panel = doc.createElement('div');
  panel.className = 'flex flex-col flex-1 min-h-0 w-full h-full';

  const header = doc.createElement('div');
  header.className = 'flex items-center justify-between group/file-row';
  header.setAttribute('aria-label', headerLabel);
  const left = doc.createElement('div');
  const actions = doc.createElement('div');
  actions.className = 'flex items-center gap-1 shrink';
  const refresh = doc.createElement('button');
  refresh.setAttribute('data-testid', 'file-view-refresh');
  const sidebarToggle = doc.createElement('button');
  sidebarToggle.setAttribute('data-testid', 'sidebar-toggle');
  actions.append(refresh, sidebarToggle);
  header.append(left, actions);

  const bodyWrap = doc.createElement('div');
  bodyWrap.className = 'flex-1 min-h-0';
  const video = doc.createElement('video');
  video.setAttribute('src', src);
  video.setAttribute('controls', '');
  video.setAttribute('autoplay', '');
  video.setAttribute('muted', '');
  video.loop = true;
  bodyWrap.append(video);

  panel.append(header, bodyWrap);
  doc.body.append(panel);
  return { panel, header, actions, video };
}

function mountClientWithStore(dom, store) {
  const { win, doc } = dom;
  const requests = [];
  win.__antigravityVideoSoundRequestV1 = requestId => {
    const req = win.__antigravityVideoSoundV1.takeRequest(requestId);
    if (!req) return;
    requests.push(req);
    if (req.action === 'sync') {
      const payload = { supported: true, message: '', revision: store.revision, config: store.snapshot() };
      win.__antigravityVideoSoundV1.update(payload);
      win.__antigravityVideoSoundV1.complete(requestId, { ok: true, action: 'sync', config: store.snapshot(), revision: store.revision });
      return;
    }
    const result = store.applyRequest(req);
    win.__antigravityVideoSoundV1.complete(requestId, result);
    if (result.changed) {
      win.__antigravityVideoSoundV1.update({ supported: true, message: '', revision: store.revision, config: store.snapshot() });
    }
  };

  vm.runInNewContext(clientSource, {
    window: win,
    document: doc,
    location: win.location,
    MutationObserver: win.MutationObserver,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    Promise,
    Set,
    Map,
    Error,
    Object,
    Array,
    Number,
    String,
    Boolean,
    console,
  });

  return { api: win.__antigravityVideoSoundV1, requests };
}

test('client.js unmutes side-panel and inline control videos while ignoring thumbnails, promos, and media modal', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-dom-'));
  const store = new VideoSoundStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { doc } = dom;

  try {
    const { video: sideVideo } = createSidePanelVideo(doc, { src: 'blob:side-1' });

    const inlineVideo = doc.createElement('video');
    inlineVideo.setAttribute('src', 'blob:inline-1');
    inlineVideo.setAttribute('controls', '');
    inlineVideo.setAttribute('muted', '');
    doc.body.append(inlineVideo);

    const linkPreview = doc.createElement('video');
    linkPreview.setAttribute('data-testid', 'media-link-preview-video');
    linkPreview.setAttribute('src', 'blob:thumb');
    linkPreview.setAttribute('muted', '');
    doc.body.append(linkPreview);

    const promoVideo = doc.createElement('video');
    promoVideo.setAttribute('src', 'blob:promo');
    promoVideo.setAttribute('autoplay', '');
    promoVideo.setAttribute('muted', '');
    doc.body.append(promoVideo);

    const coverVideo = doc.createElement('video');
    coverVideo.setAttribute('src', 'blob:cover');
    coverVideo.setAttribute('muted', '');
    coverVideo.className = 'w-full pointer-events-none';
    doc.body.append(coverVideo);

    const modalPlayer = doc.createElement('div');
    modalPlayer.setAttribute('data-testid', 'media-modal-video-player');
    const modalVideo = doc.createElement('video');
    modalVideo.setAttribute('data-testid', 'media-modal-video');
    modalVideo.setAttribute('src', 'blob:modal');
    modalVideo.setAttribute('controls', '');
    modalVideo.setAttribute('muted', '');
    modalPlayer.append(modalVideo);
    doc.body.append(modalPlayer);

    const { api } = mountClientWithStore(dom, store);

    assert.equal(sideVideo.muted, false);
    assert.equal(sideVideo.defaultMuted, false);
    assert.equal(sideVideo.hasAttribute('muted'), false);
    assert.equal(sideVideo.playCalls, 1);

    assert.equal(inlineVideo.muted, false);
    assert.equal(inlineVideo.defaultMuted, false);

    // Non-target videos remain untouched.
    assert.equal(linkPreview.muted, true);
    assert.equal(promoVideo.muted, true);
    assert.equal(coverVideo.muted, true);
    assert.equal(modalVideo.muted, true);

    const info = api.inspect();
    assert.equal(info.trackedVideos, 2);
    assert.equal(info.sidePanelVideos, 1);
    assert.equal(info.inlineVideos, 1);
    assert.equal(info.mountedTriggers, 1);

    api.remove();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client.js header popover switches modes immediately and unmounts trigger when video closes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-pop-'));
  const store = new VideoSoundStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { doc } = dom;

  try {
    const { panel, header, video } = createSidePanelVideo(doc, { src: 'blob:side-pop' });
    const { api } = mountClientWithStore(dom, store);

    const trigger = header.querySelector('[data-ag-video-sound-trigger]');
    assert.ok(trigger, 'should mount header sound trigger');
    assert.equal(video.muted, false);

    // Open popover and switch to muted mode.
    trigger.click();
    assert.equal(api.inspect().popoverOpen, true);

    const popHost = doc.querySelector('[data-ag-video-sound-popover]');
    const mutedOption = popHost.shadowRoot.querySelector('[data-mode="muted"]');
    assert.ok(mutedOption);
    mutedOption.click();

    assert.equal(store.config.mode, 'muted');
    assert.equal(video.muted, true);
    assert.equal(api.inspect().popoverOpen, false);

    // Remove video panel -> trigger should disappear cleanly.
    panel.remove();
    dom.triggerMutation();
    await new Promise(r => setTimeout(r, 60));
    assert.equal(api.inspect().trackedVideos, 0);
    assert.equal(api.inspect().mountedTriggers, 0);

    api.remove();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client.js remember mode preserves user mute & volume across src changes and reloads, without overriding user edits', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-rem-'));
  const store = new VideoSoundStore(path.join(tmpDir, 'config.json'));
  store.applyRequest({ action: 'setMode', mode: 'remember' });
  store.applyRequest({ action: 'rememberAudio', muted: false, volume: 0.72 });

  const dom = createFakeDom();
  const { doc, FakeEvent } = dom;

  try {
    const { video } = createSidePanelVideo(doc, { src: 'blob:video-a' });
    const { api } = mountClientWithStore(dom, store);

    assert.equal(video.muted, false);
    assert.equal(video.volume, 0.72);

    // Wait past programmatic echo protection window, then simulate user muting & adjusting volume.
    await new Promise(r => setTimeout(r, 240));
    video.muted = true;
    video.volume = 0.35;
    video.dispatchEvent(new FakeEvent('volumechange'));

    // Wait for debounced persistence.
    await new Promise(r => setTimeout(r, 320));
    assert.equal(store.config.rememberedMuted, true);
    assert.equal(store.config.rememberedVolume, 0.35);

    // Metadata refresh on same video must NOT override user's manual choice.
    video.dispatchEvent(new FakeEvent('loadedmetadata'));
    assert.equal(video.muted, true);

    // Reusing the same <video> DOM node for a new src resets per-video override and applies remembered state.
    store.applyRequest({ action: 'rememberAudio', muted: false, volume: 0.45 });
    api.update({ supported: true, message: '', revision: store.revision, config: store.snapshot() });
    // Still same src -> should not disrupt current video since mode didn't change.
    assert.equal(video.muted, true);

    video.setAttribute('src', 'blob:video-b');
    video.muted = true;
    video.dispatchEvent(new FakeEvent('loadstart'));
    assert.equal(video.muted, false);
    assert.equal(video.volume, 0.45);

    api.remove();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client.js mounts native-style General Settings card, updates mode, resets remembered state, and cleans up on remove()', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-settings-'));
  const store = new VideoSoundStore(path.join(tmpDir, 'config.json'));
  store.applyRequest({ action: 'rememberAudio', muted: true, volume: 0.4 });
  const dom = createFakeDom();
  const { doc } = dom;

  try {
    // Build Settings -> General DOM structure.
    const modal = doc.createElement('div');
    modal.setAttribute('aria-label', 'Settings');
    const space = doc.createElement('div');
    space.className = 'space-y-6';
    const perms = doc.createElement('div');
    perms.id = 'agent-permissions';
    space.append(perms);
    modal.append(space);
    doc.body.append(modal);

    const { video } = createSidePanelVideo(doc, { src: 'blob:settings-video' });
    video._playImpl = () => {
      const err = new Error('Autoplay blocked');
      err.name = 'NotAllowedError';
      return Promise.reject(err);
    };

    const { api } = mountClientWithStore(dom, store);
    await new Promise(r => setTimeout(r, 20));

    // NotAllowedError keeps video unmuted and shows notice.
    assert.equal(video.muted, false);
    assert.equal(api.inspect().settingsMounted, true);

    const settingsSection = doc.querySelector('[data-ag-video-sound-settings]');
    assert.ok(settingsSection);

    const rememberBtn = settingsSection.querySelector('[data-testid="ag-video-sound-mode-remember"]');
    rememberBtn.click();
    assert.equal(store.config.mode, 'remember');
    assert.equal(video.muted, true);

    const resetBtn = settingsSection.querySelector('[data-testid="ag-video-sound-reset"]');
    assert.equal(resetBtn.disabled, false);
    resetBtn.click();
    assert.equal(store.config.rememberedMuted, false);
    assert.equal(store.config.rememberedVolume, 1);
    assert.equal(video.muted, false);
    assert.equal(video.volume, 1);

    // Clean removal removes all injected nodes & global handle.
    api.remove();
    assert.equal(doc.querySelector('[data-ag-video-sound-settings]'), null);
    assert.equal(doc.querySelector('[data-ag-video-sound-trigger]'), null);
    assert.equal(doc.querySelector('[data-ag-video-sound-popover]'), null);
    assert.equal(doc.querySelector('[data-ag-video-sound-notice]'), null);
    assert.equal(dom.win.__antigravityVideoSoundV1, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client.js immediately mutes and pauses side-panel video when sidebar collapses, without polluting remembered audio, and restores on reopen', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-collapse-'));
  const store = new VideoSoundStore(path.join(tmpDir, 'config.json'));
  store.applyRequest({ action: 'setMode', mode: 'remember' });
  store.applyRequest({ action: 'rememberAudio', muted: false, volume: 0.78 });

  const dom = createFakeDom();
  const { doc, FakeEvent } = dom;

  try {
    // Wrap side panel inside an aux-pane-split second container matching Antigravity shc/thc.
    const splitSecond = doc.createElement('div');
    splitSecond.style = { position: 'relative', width: '480px', overflow: 'hidden', visibility: '' };
    const { panel, video } = createSidePanelVideo(doc, { src: 'blob:collapse-video' });
    splitSecond.append(panel);
    doc.body.append(splitSecond);

    const { api } = mountClientWithStore(dom, store);

    assert.equal(video.muted, false);
    assert.equal(video.volume, 0.78);
    assert.equal(video.paused, false);
    assert.equal(api.inspect().visibleVideos, 1);
    assert.equal(api.inspect().suppressedVideos, 0);

    // Collapse the side panel just like Antigravity does (width: 0px, overflow: hidden, visibility: hidden).
    splitSecond.style.width = '0px';
    splitSecond.style.visibility = 'hidden';
    dom.triggerMutation([{ type: 'attributes', target: splitSecond, attributeName: 'style' }]);

    // Must be silenced and paused synchronously at 0ms without polluting rememberedMuted.
    assert.equal(video.muted, true);
    assert.equal(video.paused, true);
    assert.equal(api.inspect().visibleVideos, 0);
    assert.equal(api.inspect().suppressedVideos, 1);

    // Simulate a stray volumechange echo or browser play attempt while collapsed.
    video.dispatchEvent(new FakeEvent('volumechange'));
    video.paused = false;
    video.dispatchEvent(new FakeEvent('play'));
    assert.equal(video.muted, true);
    assert.equal(video.paused, true);

    await new Promise(r => setTimeout(r, 320));
    assert.equal(store.config.rememberedMuted, false);
    assert.equal(store.config.rememberedVolume, 0.78);

    // Changing global mode while sidebar is collapsed must NOT wake hidden video up.
    await api.setMode('unmuted');
    assert.equal(video.muted, true);
    assert.equal(video.paused, true);

    // Reopen side panel -> should unmute and resume cleanly under current mode.
    splitSecond.style.width = '480px';
    splitSecond.style.visibility = '';
    dom.triggerMutation([{ type: 'attributes', target: splitSecond, attributeName: 'style' }]);
    await new Promise(r => setTimeout(r, 60));

    assert.equal(video.muted, false);
    assert.equal(video.paused, false);
    assert.equal(api.inspect().visibleVideos, 1);
    assert.equal(api.inspect().suppressedVideos, 0);

    api.remove();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client.js suppresses hidden video mounted when switching back to a conversation with collapsed sidebar until expanded', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-hidden-mount-'));
  const store = new VideoSoundStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { doc, FakeEvent } = dom;

  try {
    // Sidebar is already collapsed before conversation mounts its video.
    const splitSecond = doc.createElement('div');
    splitSecond.style = { position: 'relative', width: '0px', overflow: 'hidden', visibility: 'hidden' };
    const { panel, video } = createSidePanelVideo(doc, { src: 'blob:conv-switch-video' });
    video.paused = false; // Simulate browser autoPlay starting inside hidden collapsed panel.
    splitSecond.append(panel);
    doc.body.append(splitSecond);

    const { api } = mountClientWithStore(dom, store);

    // Must stay muted and paused while collapsed, even in default unmuted mode.
    assert.equal(video.muted, true);
    assert.equal(video.paused, true);
    assert.equal(api.inspect().mountedTriggers, 0);
    assert.equal(api.inspect().suppressedVideos, 1);

    // Metadata load or play attempt while still hidden must remain silenced.
    video.dispatchEvent(new FakeEvent('loadedmetadata'));
    assert.equal(video.muted, true);
    assert.equal(video.paused, true);

    // Once user expands the sidebar, unmuted policy applies and plays automatically.
    splitSecond.style.width = '500px';
    splitSecond.style.visibility = '';
    dom.triggerMutation([{ type: 'attributes', target: splitSecond, attributeName: 'style' }]);
    await new Promise(r => setTimeout(r, 60));

    assert.equal(video.muted, false);
    assert.equal(video.paused, false);
    assert.equal(api.inspect().mountedTriggers, 1);
    assert.equal(api.inspect().suppressedVideos, 0);

    api.remove();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('client.js mounts on 2.42+ General Settings without #agent-permissions and skips dedicated Permissions screen', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-vs-242-'));
  const store = new VideoSoundStore(path.join(tmpDir, 'config.json'));
  const dom = createFakeDom();
  const { doc } = dom;

  try {
    const modal = doc.createElement('div');
    modal.setAttribute('aria-label', 'Settings');
    const heading = doc.createElement('h1');
    heading.textContent = 'General';
    const space = doc.createElement('div');
    space.className = 'space-y-6';
    const nativeSec = doc.createElement('div');
    nativeSec.className = 'space-y-2';
    const nativeH3 = doc.createElement('h3');
    nativeH3.textContent = 'Input Box';
    const nativeCard = doc.createElement('div');
    nativeCard.className = 'agy-card';
    nativeSec.append(nativeH3, nativeCard);
    space.append(nativeSec);
    modal.append(heading, space);
    doc.body.append(modal);

    const { api } = mountClientWithStore(dom, store);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(api.inspect().settingsMounted, true);
    assert.ok(space.querySelector('[data-ag-video-sound-settings]'));

    // Switching to dedicated Permissions screen (even with #agent-permissions) unmounts the card.
    heading.textContent = 'Permissions';
    const perms = doc.createElement('div');
    perms.id = 'agent-permissions';
    space.append(perms);
    dom.triggerMutation([{ type: 'childList', addedNodes: [perms], removedNodes: [] }]);
    await new Promise(r => setTimeout(r, 60));
    assert.equal(api.inspect().settingsMounted, false);
    assert.equal(doc.querySelector('[data-ag-video-sound-settings]'), null);

    api.remove();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
