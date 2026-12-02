import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MediaStreamServer,
  ProxyCacheManager,
  analyzeVideoCompatibility,
  detectTools,
  discoverHubs,
  installedVersion,
  isSupported,
  isValidUuid,
  openLocalPath,
  probeMedia,
  validateLocalMediaFile,
} from './media-preview.mjs';

const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = path.join(os.homedir(), '.gemini/antigravity');
const appSupport = path.join(os.homedir(), 'Library/Application Support/Antigravity');
const cacheDir = path.join(os.homedir(), 'Library/Caches/Antigravity Media Preview');
const source = fs.readFileSync(path.join(sourceDir, 'client.js'), 'utf8');
const tools = detectTools();
const proxyCache = new ProxyCacheManager(cacheDir, { tools });
const streamServer = new MediaStreamServer({
  onPinChange(filePath, pinned) {
    if (pinned) proxyCache.pin(filePath);
    else proxyCache.unpin(filePath);
  },
});

const sessions = new Map();
const BINDING = '__antigravityMediaPreviewRequestV1';
const CLIENT = 'window.__antigravityMediaPreviewV1';
const log = text => console.log(`${new Date().toISOString()} ${text}`);
let ticking = false;
let stopped = false;

async function attach(target, hub) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const session = {
    ws,
    hub,
    origin: new URL(target.url).origin,
    seq: 0,
    pending: new Map(),
    contexts: new Set(),
    busy: false,
    scriptId: null,
    lastSyncKey: '',
  };
  session.send = (method, params = {}) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(new Error('Disconnected'));
    const id = ++session.seq;
    const timer = setTimeout(() => { session.pending.delete(id); reject(new Error('CDP timeout')); }, 4000);
    session.pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.addEventListener('message', event => {
    try {
      const msg = JSON.parse(event.data);
      const pending = session.pending.get(msg.id);
      if (pending) {
        clearTimeout(pending.timer);
        session.pending.delete(msg.id);
        msg.error ? pending.reject(new Error('Client protocol error')) : pending.resolve(msg.result);
      }
      if (msg.method === 'Runtime.executionContextCreated') {
        const c = msg.params.context;
        if (c.origin === session.origin && c.auxData?.isDefault) session.contexts.add(c.id);
      }
      if (msg.method === 'Runtime.executionContextDestroyed') session.contexts.delete(msg.params.executionContextId);
      if (msg.method === 'Runtime.executionContextsCleared') session.contexts.clear();
      if (
        msg.method === 'Runtime.bindingCalled'
        && msg.params.name === BINDING
        && session.contexts.has(msg.params.executionContextId)
        && isValidUuid(msg.params.payload || '')
      ) {
        void handleRequest(session, msg.params.payload, msg.params.executionContextId);
      }
    } catch { /* Never log media paths or protocol payloads. */ }
  });
  ws.addEventListener('close', () => {
    for (const p of session.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Disconnected')); }
    session.pending.clear();
    if (sessions.get(target.id) === session) sessions.delete(target.id);
  });
  ws.addEventListener('error', () => {});
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error('Connection timeout')); }, 3500);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Connection failed')); }, { once: true });
  });
  try {
    await session.send('Runtime.enable');
    await session.send('Page.enable');
    await session.send('Runtime.addBinding', { name: BINDING });
    const guardedSource = `if(location.origin===${JSON.stringify(session.origin)}){${source}\n}`;
    session.scriptId = (await session.send('Page.addScriptToEvaluateOnNewDocument', { source: guardedSource })).identifier;
    await session.send('Runtime.evaluate', { expression: guardedSource });
    sessions.set(target.id, session);
    log('Attached media preview controller');
    return session;
  } catch (error) {
    ws.close();
    throw error;
  }
}

async function sync(session, version, { force = false } = {}) {
  if (session.busy) return;
  session.busy = true;
  try {
    const res = await session.send('Runtime.evaluate', { expression: `${CLIENT}?.inspect()`, returnByValue: true });
    const view = res.result?.value;
    if (!view) {
      const guardedSource = `if(location.origin===${JSON.stringify(session.origin)}){${source}\n}`;
      await session.send('Runtime.evaluate', { expression: guardedSource });
      session.lastSyncKey = '';
      return;
    }
    const supported = isSupported(version);
    const syncKey = `${supported ? 1 : 0}:${streamServer.port}`;
    if (!force && syncKey === session.lastSyncKey) return;
    const payload = {
      supported,
      message: supported ? '' : `当前版本 ${version || '未知'} 低于 2.32.0，暂不支持。`,
      capabilities: {
        ffmpeg: Boolean(tools.ffmpeg),
        ffprobe: Boolean(tools.ffprobe),
        sips: Boolean(tools.sips),
        afconvert: Boolean(tools.afconvert),
      },
    };
    await session.send('Runtime.evaluate', { expression: `${CLIENT}?.update(${JSON.stringify(payload)})` });
    if (!session.lastSyncKey) {
      log(`Synced media preview (port=${streamServer.port}, active=${view.activePreviews ?? 0})`);
    }
    session.lastSyncKey = syncKey;
  } catch {} finally {
    session.busy = false;
  }
}

async function prepareMedia(request) {
  const fileInfo = validateLocalMediaFile(request.path);
  const preferProxy = Boolean(request.preferProxy);
  const forceTranscode = Boolean(request.forceTranscode);
  let meta = null;

  if (fileInfo.kind === 'video' || fileInfo.kind === 'audio') {
    meta = await probeMedia(fileInfo.realPath, tools);
  }

  let needsProxy = false;
  let proxyStrategy = 'auto';
  let proxyReason = '';

  if (fileInfo.kind === 'pdf') {
    needsProxy = false;
  } else if (fileInfo.kind === 'image') {
    needsProxy = !fileInfo.direct || preferProxy;
    proxyReason = needsProxy ? 'image-format' : '';
  } else if (fileInfo.kind === 'audio') {
    needsProxy = !fileInfo.direct || preferProxy;
    proxyReason = needsProxy ? 'audio-format' : '';
  } else if (fileInfo.kind === 'video') {
    const compat = analyzeVideoCompatibility(fileInfo.ext, meta);
    proxyStrategy = forceTranscode ? 'transcode' : compat.strategy;
    if (forceTranscode || preferProxy || compat.mode === 'proxy') {
      needsProxy = true;
      proxyReason = forceTranscode ? 'force-transcode' : preferProxy ? 'runtime-fallback' : compat.reason;
    }
  }

  let servedPath = fileInfo.realPath;
  let servedMime = fileInfo.mime;
  let isProxy = false;
  let proxyProfile = '';
  let proxyCached = false;

  if (needsProxy) {
    const proxy = await proxyCache.ensureProxy(fileInfo, meta, {
      strategy: proxyStrategy,
      forceTranscode,
    });
    servedPath = proxy.filePath;
    servedMime = proxy.mime;
    isProxy = true;
    proxyProfile = proxy.profile;
    proxyCached = proxy.cached;
  }

  const registered = streamServer.register({
    filePath: servedPath,
    mime: servedMime,
    kind: fileInfo.kind,
    displayName: fileInfo.basename,
    isProxy,
  });

  const canProxy = fileInfo.kind === 'video'
    ? Boolean(tools.ffmpeg)
    : fileInfo.kind === 'audio'
      ? Boolean(tools.afconvert || tools.ffmpeg)
      : fileInfo.kind === 'image'
        ? Boolean(tools.sips || tools.ffmpeg)
        : false;

  return {
    ok: true,
    kind: fileInfo.kind,
    label: fileInfo.label,
    ext: fileInfo.ext,
    basename: fileInfo.basename,
    size: fileInfo.size,
    mtimeMs: fileInfo.mtimeMs,
    token: registered.token,
    url: registered.url,
    mime: servedMime,
    isProxy,
    proxyProfile,
    proxyCached,
    proxyReason,
    canProxy,
    meta,
  };
}

async function handleRequest(session, requestId, contextId) {
  let result;
  const version = installedVersion();
  try {
    if (!isSupported(version)) throw new Error(`当前 Antigravity 版本（${version || '未知'}）低于 2.32.0，暂不支持。`);
    const read = await session.send('Runtime.evaluate', {
      expression: `${CLIENT}?.takeRequest(${JSON.stringify(requestId)})`,
      returnByValue: true,
      contextId,
    });
    const request = read.result?.value;
    if (!request || request.requestId !== requestId) return;

    if (request.action === 'prepare') {
      result = await prepareMedia(request);
      log(`Prepared ${result.kind} preview (${result.isProxy ? `proxy:${result.proxyProfile}` : 'direct'})`);
    } else if (request.action === 'revoke') {
      const revoked = streamServer.revoke(request.token);
      if (typeof request.cancelPath === 'string' && request.cancelPath) {
        try {
          const real = fs.realpathSync(request.cancelPath);
          proxyCache.cancelBySourcePath(real);
        } catch {}
      }
      result = { ok: true, revoked };
    } else if (request.action === 'open' || request.action === 'reveal') {
      result = await openLocalPath(request.path, request.action);
    } else if (request.action === 'clearCache') {
      proxyCache.clearAll();
      result = { ok: true, cache: proxyCache.stats() };
      log('Cleared media preview cache');
    } else {
      result = { ok: false, error: '不支持的操作' };
    }
  } catch (error) {
    result = {
      ok: false,
      aborted: Boolean(error?.aborted),
      error: error?.message || '媒体预览准备失败',
    };
    if (!error?.aborted) {
      log(`Media preview request failed: ${result.error}`);
    }
  }

  await session.send('Runtime.evaluate', {
    expression: `${CLIENT}?.complete(${JSON.stringify(requestId)},${JSON.stringify(result)})`,
    contextId,
  }).catch(() => {});
}

async function tick() {
  if (ticking || stopped) return;
  ticking = true;
  try {
    const hubs = discoverHubs(dataRoot);
    if (!hubs.length) return;
    const port = Number(fs.readFileSync(path.join(appSupport, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return;
    const targets = (await r.json()).filter(t => {
      try {
        const u = new URL(t.url);
        return t.type === 'page' && ['127.0.0.1', 'localhost'].includes(u.hostname) && hubs.some(h => [String(h.httpPort), String(h.httpsPort)].includes(u.port));
      } catch {
        return false;
      }
    });
    const ids = new Set(targets.map(t => t.id));
    for (const [id, s] of sessions) if (!ids.has(id)) { s.ws.close(); sessions.delete(id); }
    const version = installedVersion();
    for (const target of targets) {
      const targetPort = new URL(target.url).port;
      const hub = hubs.find(h => [String(h.httpPort), String(h.httpsPort)].includes(targetPort));
      let session = sessions.get(target.id);
      if (session && session.hub.pid !== hub.pid) {
        session.ws.close();
        sessions.delete(target.id);
        session = null;
      }
      session ||= await attach(target, hub);
      await sync(session, version);
    }
  } catch {} finally {
    ticking = false;
  }
}

async function shutdown() {
  if (stopped) return;
  stopped = true;
  clearInterval(timer);
  for (const entry of proxyCache.inFlight.values()) {
    entry.controller.abort();
  }
  proxyCache.inFlight.clear();
  for (const s of sessions.values()) {
    await s.send('Runtime.evaluate', { expression: `${CLIENT}?.remove()` }).catch(() => {});
    if (s.scriptId) await s.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.scriptId }).catch(() => {});
    await s.send('Runtime.removeBinding', { name: BINDING }).catch(() => {});
    s.ws.close();
  }
  await streamServer.stop();
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await streamServer.start();
proxyCache.prune();
log(`Antigravity Media Preview 1.0.0 started; loopback Range server on 127.0.0.1:${streamServer.port} (ffmpeg=${Boolean(tools.ffmpeg)}, sips=${Boolean(tools.sips)}, afconvert=${Boolean(tools.afconvert)})`);
const timer = setInterval(tick, 1500);
await tick();
