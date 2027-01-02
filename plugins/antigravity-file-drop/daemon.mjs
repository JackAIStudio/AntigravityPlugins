import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  discoverHubs,
  installedVersion,
  isSupported,
  isValidUuid,
  readClipboardLocalFiles,
  readGrantedClipboardFile,
  registerClipboardFileGrants,
} from './file-drop.mjs';

const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = path.join(os.homedir(), '.gemini/antigravity');
const appSupport = path.join(os.homedir(), 'Library/Application Support/Antigravity');
const source = fs.readFileSync(path.join(sourceDir, 'client.js'), 'utf8');
const sessions = new Map();
const BINDING = '__antigravityFileDropRequestV1';
const CLIENT = 'window.__antigravityFileDropV1';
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
    clipboardFileGrants: new Map(),
    busy: false,
    scriptId: null,
  };
  session.send = (method, params = {}, timeoutMs = 4000) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(new Error('Disconnected'));
    const id = ++session.seq;
    const timer = setTimeout(() => { session.pending.delete(id); reject(new Error('CDP timeout')); }, timeoutMs);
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
      if (msg.method === 'Runtime.bindingCalled' && msg.params.name === BINDING && session.contexts.has(msg.params.executionContextId) && isValidUuid(msg.params.payload || '')) {
        void handleRequest(session, msg.params.payload, msg.params.executionContextId);
      }
    } catch {}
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
    log('Attached file drop & paste fallback handler');
    return session;
  } catch (error) {
    ws.close();
    throw error;
  }
}

async function handleRequest(session, requestId, contextId) {
  let result;
  let sendTimeoutMs = 4000;
  try {
    const version = installedVersion();
    if (!isSupported(version)) throw new Error(`当前 Antigravity 版本（${version || '未知'}）低于 2.32.0，暂不支持。`);
    const read = await session.send('Runtime.evaluate', {
      expression: `${CLIENT}?.takeRequest(${JSON.stringify(requestId)})`,
      returnByValue: true,
      contextId,
    });
    const request = read.result?.value;
    if (!request || request.requestId !== requestId) return;
    if (request.action === 'readClipboardFiles') {
      const items = await readClipboardLocalFiles();
      registerClipboardFileGrants(session.clipboardFileGrants, items);
      result = { ok: true, items };
      if (items.length > 0) {
        log(`Resolved ${items.length} clipboard local item(s) for paste fallback`);
      }
    } else if (request.action === 'readClipboardFileData') {
      sendTimeoutMs = 10000;
      const file = await readGrantedClipboardFile(request.path, session.clipboardFileGrants);
      result = { ok: true, file };
      log(`Supplied clipboard file bytes for native paste attachment: ${file.name} (${file.size} bytes)`);
    } else {
      throw new Error('不支持的剪贴板请求类型。');
    }
  } catch (error) {
    result = { ok: false, items: [], file: null, error: error?.message || '读取剪贴板本地文件失败。' };
    log(`Clipboard file lookup failed: ${result.error}`);
  }
  await session.send('Runtime.evaluate', {
    expression: `${CLIENT}?.complete(${JSON.stringify(requestId)},${JSON.stringify(result)})`,
    contextId,
  }, sendTimeoutMs).catch(() => {});
}

async function sync(session, version) {
  if (session.busy) return;
  session.busy = true;
  try {
    const res = await session.send('Runtime.evaluate', { expression: `${CLIENT}?.inspect()`, returnByValue: true });
    if (!res.result?.value) {
      const guardedSource = `if(location.origin===${JSON.stringify(session.origin)}){${source}\n}`;
      await session.send('Runtime.evaluate', { expression: guardedSource });
      return;
    }
    const payload = {
      supported: isSupported(version),
      message: isSupported(version) ? '' : `当前版本 ${version || '未知'} 低于 2.32.0，暂不支持。`,
    };
    await session.send('Runtime.evaluate', { expression: `${CLIENT}?.update(${JSON.stringify(payload)})` });
  } catch {} finally {
    session.busy = false;
  }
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
  for (const s of sessions.values()) {
    await s.send('Runtime.evaluate', { expression: `${CLIENT}?.remove()` }).catch(() => {});
    if (s.scriptId) await s.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.scriptId }).catch(() => {});
    await s.send('Runtime.removeBinding', { name: BINDING }).catch(() => {});
    s.ws.close();
  }
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
log('Antigravity File Drop 1.3.0 started; local only');
const timer = setInterval(tick, 2000);
await tick();
