import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  MediaStreamServer,
  ProxyCacheManager,
  analyzeVideoCompatibility,
  classifyMediaPath,
  decodeLocalPath,
  formatBytes,
  formatDuration,
  isAllowedLoopbackOrigin,
  isSupported,
  isValidUuid,
  parseByteRange,
  parseFfprobeOutput,
  validateLocalMediaFile,
} from './media-preview.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const clientSource = fs.readFileSync(path.join(dir, 'client.js'), 'utf8');
const videoSoundClientSource = fs.readFileSync(
  path.join(dir, '../antigravity-video-sound/client.js'),
  'utf8',
);

test('version, UUID, formatting, origin, and local path helpers work safely', () => {
  assert.equal(isSupported('2.31.9'), false);
  assert.equal(isSupported('2.32.0'), true);
  assert.equal(isSupported('2.37.0'), true);
  assert.equal(isValidUuid('4af56170-d161-4ec2-87e1-c28542126c96'), true);
  assert.equal(isValidUuid('invalid'), false);

  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(119161183), '114 MB');
  assert.equal(formatDuration(101.4), '01:41');
  assert.equal(formatDuration(3665), '1:01:05');

  assert.equal(isAllowedLoopbackOrigin('https://127.0.0.1:52844'), true);
  assert.equal(isAllowedLoopbackOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedLoopbackOrigin('https://example.com'), false);
  assert.equal(isAllowedLoopbackOrigin('javascript:alert(1)'), false);

  assert.equal(
    decodeLocalPath('file:///Users/demo/Videos/%E6%88%90%E7%89%87%2001.mov'),
    '/Users/demo/Videos/成片 01.mov',
  );
  assert.equal(decodeLocalPath('/Users/demo/a/b/../c.mp4'), '/Users/demo/a/c.mp4');
  assert.equal(decodeLocalPath('https://example.com/a.mp4'), '');
  assert.equal(decodeLocalPath('file://remote-host/Users/demo/a.mp4'), '');
  assert.equal(decodeLocalPath('/google/src/cloud/test.mp4'), '');
  assert.equal(decodeLocalPath('/Users/demo/bad\0.mp4'), '');
});

test('classifyMediaPath identifies video, audio, image, pdf and rejects non-media', () => {
  assert.deepEqual(classifyMediaPath('/Users/demo/demo.mov'), {
    path: '/Users/demo/demo.mov',
    ext: '.mov',
    kind: 'video',
    mime: 'video/mp4',
    direct: true,
    label: 'MOV',
    basename: 'demo.mov',
  });
  assert.equal(classifyMediaPath('/Users/demo/clip.mkv')?.direct, false);
  assert.equal(classifyMediaPath('/Users/demo/voice.wav')?.kind, 'audio');
  assert.equal(classifyMediaPath('/Users/demo/voice.aiff')?.direct, false);
  assert.equal(classifyMediaPath('/Users/demo/photo.heic')?.kind, 'image');
  assert.equal(classifyMediaPath('/Users/demo/photo.heic')?.direct, false);
  assert.equal(classifyMediaPath('/Users/demo/big.png')?.direct, true);
  assert.equal(classifyMediaPath('/Users/demo/book.pdf')?.kind, 'pdf');
  assert.equal(classifyMediaPath('/Users/demo/archive.zip'), null);
  assert.equal(classifyMediaPath('/Users/demo/README.md'), null);
});

test('parseByteRange handles standard, open-ended, suffix, and unsatisfiable ranges', () => {
  assert.equal(parseByteRange(undefined, 100), null);
  assert.equal(parseByteRange('items=0-10', 100), null);
  assert.deepEqual(parseByteRange('bytes=0-9', 100), { start: 0, end: 9, length: 10 });
  assert.deepEqual(parseByteRange('bytes=90-', 100), { start: 90, end: 99, length: 10 });
  assert.deepEqual(parseByteRange('bytes=0-999', 100), { start: 0, end: 99, length: 100 });
  assert.deepEqual(parseByteRange('bytes=-15', 100), { start: 85, end: 99, length: 15 });
  assert.deepEqual(parseByteRange('bytes=-500', 100), { start: 0, end: 99, length: 100 });
  assert.deepEqual(parseByteRange('bytes=100-105', 100), { unsatisfiable: true });
  assert.deepEqual(parseByteRange('bytes=50-10', 100), { unsatisfiable: true });
  assert.deepEqual(parseByteRange('bytes=0-1', 0), { unsatisfiable: true });
  assert.deepEqual(parseByteRange('bytes=-', 100), { unsatisfiable: true });
  assert.deepEqual(parseByteRange('bytes=abc-def', 100), { unsatisfiable: true });
});

test('parseFfprobeOutput and analyzeVideoCompatibility classify direct vs remux vs transcode', () => {
  const davinciMeta = parseFfprobeOutput(JSON.stringify({
    format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '101.366', bit_rate: '9404368' },
    streams: [
      {
        codec_type: 'video',
        codec_name: 'hevc',
        codec_tag_string: 'hvc1',
        profile: 'Main 10',
        pix_fmt: 'yuv420p10le',
        width: 1080,
        height: 1920,
        avg_frame_rate: '30/1',
      },
      {
        codec_type: 'audio',
        codec_name: 'pcm_s24le',
        sample_rate: '48000',
        channels: 2,
      },
    ],
  }));
  assert.equal(davinciMeta.width, 1080);
  assert.equal(davinciMeta.height, 1920);
  assert.equal(davinciMeta.fps, 30);
  assert.equal(davinciMeta.videoCodec, 'hevc');
  assert.equal(davinciMeta.audioCodec, 'pcm_s24le');

  // DaVinci HEVC 10-bit + PCM .mov plays direct first, with fast copy-remux fallback.
  assert.deepEqual(analyzeVideoCompatibility('.mov', davinciMeta), {
    mode: 'direct',
    reason: 'native',
    strategy: 'remux',
    audioCopyableInMp4: false,
  });

  // MKV containing H.264 needs container remux proxy (fast copy).
  assert.deepEqual(
    analyzeVideoCompatibility('.mkv', { videoCodec: 'h264', pixFmt: 'yuv420p', audioCodec: 'aac' }),
    { mode: 'proxy', reason: 'container', strategy: 'remux', audioCopyableInMp4: true },
  );

  // ProRes MOV needs transcode proxy.
  assert.deepEqual(
    analyzeVideoCompatibility('.mov', { videoCodec: 'prores', pixFmt: 'yuv422p10le', audioCodec: 'pcm_s24le' }),
    { mode: 'proxy', reason: 'video-codec', strategy: 'transcode', audioCopyableInMp4: false },
  );
});

test('MediaStreamServer serves 200, 206 Range, HEAD, 416, enforces token & loopback origin, and revokes cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mp-srv-'));
  const sampleVideo = path.join(tmpDir, '测试视频.mov');
  const samplePdf = path.join(tmpDir, '手册.pdf');
  const payload = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ');
  fs.writeFileSync(sampleVideo, payload);
  fs.writeFileSync(samplePdf, Buffer.from('%PDF-1.4\n%%EOF\n'));

  const server = new MediaStreamServer();
  await server.start();
  try {
    const info = validateLocalMediaFile(sampleVideo);
    assert.equal(info.size, payload.length);

    const reg = server.register({
      filePath: info.realPath,
      mime: info.mime,
      kind: info.kind,
      displayName: info.basename,
    });

    // Full GET with allowed loopback Origin
    const rFull = await fetch(reg.url, { headers: { Origin: 'https://127.0.0.1:52844' } });
    assert.equal(rFull.status, 200);
    assert.equal(rFull.headers.get('content-type'), 'video/mp4');
    assert.equal(rFull.headers.get('accept-ranges'), 'bytes');
    assert.equal(rFull.headers.get('access-control-allow-origin'), 'https://127.0.0.1:52844');
    assert.equal(await rFull.text(), payload.toString());

    // Partial Range GET (middle chunk)
    const rRange = await fetch(reg.url, { headers: { Range: 'bytes=10-19' } });
    assert.equal(rRange.status, 206);
    assert.equal(rRange.headers.get('content-range'), `bytes 10-19/${payload.length}`);
    assert.equal(rRange.headers.get('content-length'), '10');
    assert.equal(await rRange.text(), 'abcdefghij');

    // Suffix Range GET
    const rSuffix = await fetch(reg.url, { headers: { Range: 'bytes=-6' } });
    assert.equal(rSuffix.status, 206);
    assert.equal(await rSuffix.text(), 'UVWXYZ');

    // HEAD request
    const rHead = await fetch(reg.url, { method: 'HEAD' });
    assert.equal(rHead.status, 200);
    assert.equal(rHead.headers.get('content-length'), String(payload.length));
    assert.equal(await rHead.text(), '');

    // Out-of-bounds Range -> 416
    const r416 = await fetch(reg.url, { headers: { Range: `bytes=${payload.length + 10}-` } });
    assert.equal(r416.status, 416);
    assert.equal(r416.headers.get('content-range'), `bytes */${payload.length}`);

    // Disallowed external Origin -> 403
    const rEvil = await fetch(reg.url, { headers: { Origin: 'https://evil.example' } });
    assert.equal(rEvil.status, 403);

    // PDF serves inline Content-Disposition
    const pdfReg = server.register({
      filePath: samplePdf,
      mime: 'application/pdf',
      kind: 'pdf',
      displayName: '手册.pdf',
    });
    const rPdf = await fetch(pdfReg.url);
    assert.equal(rPdf.status, 200);
    assert.equal(rPdf.headers.get('content-type'), 'application/pdf');
    assert.match(rPdf.headers.get('content-disposition') || '', /^inline;/);

    // Revoked token -> 404
    assert.equal(server.revoke(reg.token), true);
    const rRevoked = await fetch(reg.url);
    assert.equal(rRevoked.status, 404);
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ProxyCacheManager evicts LRU unpinned files and preserves pinned ones', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-mp-cache-'));
  try {
    const cache = new ProxyCacheManager(tmpDir, { maxBytes: 150, maxAgeMs: 60_000 });
    const oldPinned = path.join(tmpDir, 'a.mp4');
    const oldUnpinned = path.join(tmpDir, 'b.mp4');
    const newerUnpinned = path.join(tmpDir, 'c.mp4');
    const stalePart = path.join(tmpDir, 'd.123.part.mp4');

    fs.writeFileSync(oldPinned, Buffer.alloc(100, 1));
    fs.writeFileSync(oldUnpinned, Buffer.alloc(100, 2));
    fs.writeFileSync(newerUnpinned, Buffer.alloc(100, 3));
    fs.writeFileSync(stalePart, Buffer.alloc(50, 4));

    const now = Date.now();
    fs.utimesSync(oldPinned, (now - 30_000) / 1000, (now - 30_000) / 1000);
    fs.utimesSync(oldUnpinned, (now - 20_000) / 1000, (now - 20_000) / 1000);
    fs.utimesSync(newerUnpinned, (now - 5_000) / 1000, (now - 5_000) / 1000);
    fs.utimesSync(stalePart, (now - 3_600_000) / 1000, (now - 3_600_000) / 1000);

    cache.pin(oldPinned);
    cache.prune(now);

    assert.equal(fs.existsSync(stalePart), false);
    assert.equal(fs.existsSync(oldPinned), true);
    assert.equal(fs.existsSync(oldUnpinned), false);
    assert.equal(fs.existsSync(newerUnpinned), false);
    assert.equal(cache.stats().bytes, 100);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---- Minimal DOM harness for client.js & video-sound co-existence tests ----

function createFakeDom() {
  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.deltaY = init.deltaY || 0;
      this.button = init.button || 0;
      this.clientX = init.clientX || 0;
      this.clientY = init.clientY || 0;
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
    const trimmed = sel.trim().replace(/\\\//g, '/');
    if (!trimmed) return false;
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

  class FakeClassList {
    constructor(el) { this.el = el; }
    _tokens() { return (this.el.className || '').split(/\s+/).filter(Boolean); }
    add(...names) {
      const set = new Set(this._tokens());
      for (const n of names) if (n) set.add(n);
      this.el.className = [...set].join(' ');
    }
    remove(...names) {
      const rm = new Set(names);
      this.el.className = this._tokens().filter(t => !rm.has(t)).join(' ');
    }
    contains(name) { return this._tokens().includes(name); }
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
      this.tabIndex = -1;
      this._textContent = '';
      this._innerHTML = '';
      this._listeners = new Map();
      this.classList = new FakeClassList(this);
      if (this.tagName === 'VIDEO' || this.tagName === 'AUDIO') {
        this.controls = false;
        this.autoplay = false;
        this.muted = false;
        this.defaultMuted = false;
        this.volume = 1;
        this.paused = true;
        this.ended = false;
        this.src = '';
        this.currentSrc = '';
        this.videoWidth = 1080;
        this.videoHeight = 1920;
        this.duration = 101;
        this.error = null;
        this.playCalls = 0;
        this.pauseCalls = 0;
      }
      if (this.tagName === 'IMG') {
        this.src = '';
        this.naturalWidth = 3840;
        this.naturalHeight = 2160;
      }
    }

    get id() { return this.getAttribute('id') || ''; }
    set id(v) { this.setAttribute('id', String(v)); }
    get className() { return this.getAttribute('class') || ''; }
    set className(v) { this.setAttribute('class', String(v)); }

    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map(c => c.textContent).join('');
    }
    set textContent(v) {
      this._textContent = String(v);
      for (const c of this.children) c.parentElement = null;
      this.children = [];
    }

    get innerHTML() { return this._innerHTML; }
    set innerHTML(v) {
      this._innerHTML = String(v);
      if (v === '') {
        for (const c of this.children) c.parentElement = null;
        this.children = [];
        this._textContent = '';
      }
    }

    get firstElementChild() { return this.children[0] || null; }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
    }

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
      if (this.tagName === 'VIDEO' || this.tagName === 'AUDIO') {
        if (name === 'controls') this.controls = true;
        if (name === 'autoplay') this.autoplay = true;
        if (name === 'muted') { this.muted = true; this.defaultMuted = true; }
        if (name === 'src') { this.src = String(value); this.currentSrc = String(value); }
      }
    }
    getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
    hasAttribute(name) { return this.attributes.has(name); }
    removeAttribute(name) {
      this.attributes.delete(name);
      if ((this.tagName === 'VIDEO' || this.tagName === 'AUDIO') && name === 'src') {
        this.src = '';
        this.currentSrc = '';
      }
      if (this.tagName === 'VIDEO' && name === 'muted') {
        this.defaultMuted = false;
      }
    }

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
      if (idx === -1) this.children.push(node);
      else this.children.splice(idx, 0, node);
      return node;
    }

    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }

    attachShadow() {
      if (!this.shadowRoot) {
        const root = new FakeElement('#shadow-root');
        root.host = this;
        this.shadowRoot = root;
      }
      return this.shadowRoot;
    }

    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    closest(selector) {
      let cur = this;
      while (cur && cur.tagName) {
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

    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatchEvent(event) {
      event.target = event.target || this;
      for (const fn of [...(this._listeners.get(event.type) || [])]) fn(event);
      if (event.bubbles && !event.propagationStopped && this.parentElement) {
        this.parentElement.dispatchEvent(event);
      }
      return !event.defaultPrevented;
    }
    click() {
      const ev = new FakeEvent('click', { bubbles: true, cancelable: true });
      this.dispatchEvent(ev);
    }
    getBoundingClientRect() { return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }; }
    play() {
      this.playCalls = (this.playCalls || 0) + 1;
      this.paused = false;
      this.dispatchEvent(new FakeEvent('play'));
      return Promise.resolve();
    }
    pause() {
      this.pauseCalls = (this.pauseCalls || 0) + 1;
      this.paused = true;
    }
    load() {}
  }

  const doc = {
    hidden: false,
    documentElement: new FakeElement('html'),
    head: new FakeElement('head'),
    body: new FakeElement('body'),
    _listeners: new Map(),
    createElement: tag => new FakeElement(tag),
    querySelectorAll: sel => doc.documentElement.querySelectorAll(sel),
    querySelector: sel => doc.documentElement.querySelector(sel),
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); },
  };
  doc.documentElement.append(doc.head, doc.body);

  const win = {
    location: { hostname: '127.0.0.1', origin: 'https://127.0.0.1:52844' },
    document: doc,
    Element: FakeElement,
    Event: FakeEvent,
    innerWidth: 1280,
    innerHeight: 800,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
    crypto,
    URL,
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', overflow: 'visible' }),
  };
  win.window = win;
  win.top = win;
  win.self = win;
  win.globalThis = win;

  return { win, doc, FakeEvent };
}

function buildFileViewer(doc, { fileUri, errorText = '', binaryNoPreview = false }) {
  const wrapper = doc.createElement('div');
  wrapper.className = 'flex flex-col flex-1 min-h-0 w-full h-full';

  const header = doc.createElement('div');
  header.setAttribute('aria-label', 'File Viewer header');
  header.className = 'flex items-center justify-between group/file-row';
  const crumbs = doc.createElement('div');
  const dirCrumb = doc.createElement('span');
  dirCrumb.setAttribute('data-uri', 'file:///Users/demo/Videos');
  const fileCrumb = doc.createElement('span');
  fileCrumb.setAttribute('data-uri', fileUri);
  crumbs.append(dirCrumb, fileCrumb);
  const actions = doc.createElement('div');
  const refreshBtn = doc.createElement('button');
  refreshBtn.setAttribute('data-testid', 'file-view-refresh');
  actions.append(refreshBtn);
  header.append(crumbs, actions);

  const body = doc.createElement('div');
  body.className = 'flex-1 min-h-0';
  if (errorText) {
    const p1 = doc.createElement('p');
    p1.textContent = 'Failed to read file content';
    const p2 = doc.createElement('p');
    p2.textContent = errorText;
    body.append(p1, p2);
  }
  if (binaryNoPreview) {
    const noPrev = doc.createElement('div');
    noPrev.setAttribute('data-testid', 'binary-file-no-preview');
    noPrev.textContent = 'Preview is not available for this file type.';
    body.append(noPrev);
  }

  wrapper.append(header, body);
  doc.body.append(wrapper);
  return { wrapper, header, body, fileCrumb, refreshBtn };
}

test('client.js mounts large MOV video preview, auto-falls back on decode error, cooperates with video-sound, and cleans up on tab switch/remove', async () => {
  const { win, doc, FakeEvent } = createFakeDom();
  const requests = [];
  const revokes = [];

  win.__antigravityMediaPreviewRequestV1 = requestId => {
    const req = win.__antigravityMediaPreviewV1?.takeRequest(requestId);
    if (!req) return;
    requests.push(req);
    queueMicrotask(() => {
      if (!win.__antigravityMediaPreviewV1) return;
      if (req.action === 'prepare') {
        const isProxy = Boolean(req.preferProxy || req.forceTranscode);
        win.__antigravityMediaPreviewV1.complete(requestId, {
          ok: true,
          kind: 'video',
          label: 'MOV',
          ext: '.mov',
          basename: 'demo_114mb.mov',
          size: 119161183,
          mtimeMs: 1700000000000,
          token: isProxy ? 'tok_proxy_1' : 'tok_direct_1',
          url: isProxy ? 'http://127.0.0.1:45555/media/tok_proxy_1/demo.mp4' : 'http://127.0.0.1:45555/media/tok_direct_1/demo_114mb.mov',
          mime: 'video/mp4',
          isProxy,
          proxyProfile: req.forceTranscode ? 'video-h264-v1' : (isProxy ? 'video-remux-v1' : ''),
          canProxy: true,
          meta: { width: 1080, height: 1920, duration: 101.36, hasVideo: true, videoCodec: 'hevc', audioCodec: 'pcm_s24le' },
        });
      } else if (req.action === 'revoke') {
        revokes.push(req);
        win.__antigravityMediaPreviewV1.complete(requestId, { ok: true, revoked: true });
      }
    });
  };

  // Load both antigravity-media-preview and antigravity-video-sound in the same page!
  vm.runInNewContext(clientSource, win);
  vm.runInNewContext(videoSoundClientSource, win);

  try {
    const fv = buildFileViewer(doc, {
      fileUri: 'file:///Users/demo/Videos/demo_114mb.mov',
      errorText: "File exceeds the 20MB display limit (114MB), so it can't be opened or downloaded here.",
    });

    win.__antigravityMediaPreviewV1.rescan();
    await new Promise(r => setTimeout(r, 20));

    // Verify direct video mounted without removing React error paragraphs
    assert.equal(fv.body.querySelectorAll('p').length >= 2, true);
    const video1 = fv.body.querySelector('[data-testid="ag-media-preview-video"]');
    assert.ok(video1, 'video element should be mounted');
    assert.match(video1.src, /tok_direct_1/);

    // Verify antigravity-video-sound automatically recognizes and unmutes our side-panel <video>!
    win.__antigravityVideoSoundV1.update({ supported: true, revision: 1, config: { mode: 'unmuted', rememberedMuted: false, rememberedVolume: 1 } });
    assert.equal(video1.muted, false, 'antigravity-video-sound should auto-unmute our preview video');
    assert.ok(fv.header.querySelector('[data-ag-video-sound-trigger]'), 'video-sound header trigger should appear');

    // Simulate browser runtime decode error -> auto-fallback to compatible proxy!
    video1.error = { code: 4 };
    video1.dispatchEvent(new FakeEvent('error'));
    await new Promise(r => setTimeout(r, 20));

    const video2 = fv.body.querySelector('[data-testid="ag-media-preview-video"]');
    assert.ok(video2);
    assert.match(video2.src, /tok_proxy_1/);
    assert.equal(requests.filter(r => r.action === 'prepare' && r.preferProxy).length, 1);
    assert.equal(revokes.some(r => r.token === 'tok_direct_1'), true);

    // Switch file to a non-media >20MB zip -> overlay should tear down & revoke proxy token
    fv.fileCrumb.setAttribute('data-uri', 'file:///Users/demo/archive_50mb.zip');
    win.__antigravityMediaPreviewV1.rescan();
    await new Promise(r => setTimeout(r, 10));
    assert.equal(fv.body.querySelector('[data-ag-media-preview-root]'), null);
    assert.equal(revokes.some(r => r.token === 'tok_proxy_1'), true);
  } finally {
    win.__antigravityVideoSoundV1?.remove();
    win.__antigravityMediaPreviewV1?.remove();
  }
  assert.equal(doc.querySelector('#ag-media-preview-global-style-v1'), null);
});

test('client.js handles large image zoom/background, audio, pdf, and ignores TypeScript .ts / File not found / SSH', async () => {
  const { win, doc } = createFakeDom();

  win.__antigravityMediaPreviewRequestV1 = requestId => {
    const req = win.__antigravityMediaPreviewV1?.takeRequest(requestId);
    if (!req) return;
    queueMicrotask(() => {
      if (!win.__antigravityMediaPreviewV1) return;
      if (req.action === 'prepare') {
        const isImg = req.path.endsWith('.png');
        const isPdf = req.path.endsWith('.pdf');
        win.__antigravityMediaPreviewV1.complete(requestId, {
          ok: true,
          kind: isImg ? 'image' : isPdf ? 'pdf' : 'audio',
          label: isImg ? 'PNG' : isPdf ? 'PDF' : 'WAV',
          ext: isImg ? '.png' : isPdf ? '.pdf' : '.wav',
          basename: path.basename(req.path),
          size: 32 * 1024 * 1024,
          mtimeMs: 1700000000000,
          token: `tok_${path.basename(req.path)}`,
          url: `http://127.0.0.1:45555/media/tok/${path.basename(req.path)}`,
          mime: isImg ? 'image/png' : isPdf ? 'application/pdf' : 'audio/wav',
          isProxy: false,
          canProxy: false,
          meta: isImg || isPdf ? null : { duration: 185, sampleRate: 48000, channels: 2, audioCodec: 'pcm_s24le' },
        });
      } else {
        win.__antigravityMediaPreviewV1.complete(requestId, { ok: true });
      }
    });
  };

  vm.runInNewContext(clientSource, win);

  // 1. Large PNG image
  const imgFv = buildFileViewer(doc, {
    fileUri: 'file:///Users/demo/cover_32mb.png',
    errorText: 'File exceeds the 20MB display limit (32MB).',
  });
  // 2. Large WAV audio
  const audFv = buildFileViewer(doc, {
    fileUri: 'file:///Users/demo/voice_48k.wav',
    errorText: 'File exceeds the 20MB display limit (45MB).',
  });
  // 3. Large PDF
  const pdfFv = buildFileViewer(doc, {
    fileUri: 'file:///Users/demo/manual_80mb.pdf',
    errorText: 'File exceeds the 20MB display limit (80MB).',
  });
  // 4. Giant TypeScript .ts file over 20MB -> must NOT be hijacked as MPEG-TS video!
  const tsFv = buildFileViewer(doc, {
    fileUri: 'file:///Users/demo/huge_generated.ts',
    errorText: 'File exceeds the 20MB display limit (25MB).',
  });

  win.__antigravityMediaPreviewV1.rescan();
  await new Promise(r => setTimeout(r, 25));

  assert.ok(imgFv.body.querySelector('[data-testid="ag-media-preview-image"]'));
  assert.ok(audFv.body.querySelector('[data-testid="ag-media-preview-audio"]'));
  assert.ok(pdfFv.body.querySelector('[data-testid="ag-media-preview-pdf"]'));
  assert.equal(tsFv.body.querySelector('[data-ag-media-preview-root]'), null, 'must not hijack .ts source file');

  // Test image zoom 1:1 button & background toggle
  const imgEl = imgFv.body.querySelector('[data-testid="ag-media-preview-image"]');
  assert.equal(imgEl.classList.contains('ag-mp-fit'), true);
  const oneToOneBtn = [...imgFv.body.querySelectorAll('button')].find(b => b.textContent === '1:1');
  assert.ok(oneToOneBtn);
  oneToOneBtn.click();
  assert.equal(imgEl.classList.contains('ag-mp-fit'), false);
  assert.match(imgEl.style.transform, /scale\(1\)/);

  // SSH remote should tear down all overlays
  win.sshRemote = { kind: 'ssh' };
  win.__antigravityMediaPreviewV1.rescan();
  assert.equal(win.__antigravityMediaPreviewV1.inspect().activePreviews, 0);

  win.__antigravityMediaPreviewV1.remove();
});
