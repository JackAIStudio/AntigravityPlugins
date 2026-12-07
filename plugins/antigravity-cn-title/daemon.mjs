import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ConfigStore,
  KeychainStore,
  PRESET_MODELS,
  TitleStateStore,
  discoverHubs,
  installedVersion,
  isSupported,
  isValidUuid,
} from './store.mjs';
import { ConversationReader } from './transcript.mjs';
import { TitleEngine } from './engine.mjs';

const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = path.join(os.homedir(), '.gemini/antigravity');
const appSupport = path.join(os.homedir(), 'Library/Application Support/Antigravity');
const support = path.join(os.homedir(), 'Library/Application Support/Antigravity CN Title');
const configFile = path.join(support, 'config.json');
const stateFile = path.join(support, 'state.json');
const source = fs.readFileSync(path.join(sourceDir, 'client.js'), 'utf8');

const configStore = new ConfigStore(configFile);
const stateStore = new TitleStateStore(stateFile);
const keychain = new KeychainStore({
  service: configStore.config.keychainService,
  account: configStore.config.keychainAccount,
});
const reader = new ConversationReader(dataRoot);
const sessions = new Map();

const BINDING = '__antigravityCnTitleRequestV1';
const CLIENT = 'window.__antigravityCnTitleV1';
const log = text => console.log(`${new Date().toISOString()} ${text}`);

let ticking = false;
let stopped = false;
let lastBroadcastVersion = 0;

const engine = new TitleEngine({
  reader,
  configStore,
  stateStore,
  keychain,
  log,
  onStateChange: () => {
    lastBroadcastVersion += 1;
    broadcastSync();
  },
});

function buildPayload(version) {
  const supported = isSupported(version);
  const keyStatus = keychain.status();
  const busy = engine.busyIds();
  const locked = stateStore.lockedMap();
  return {
    supported,
    message: supported ? '' : `当前 Antigravity 版本（${version || '未知'}）低于 2.32.0，暂不支持中文标题插件。`,
    config: configStore.snapshot(),
    presets: PRESET_MODELS,
    keyStatus,
    busy,
    locked,
    stats: stateStore.stats(),
    revision: `${configStore.revision}:${stateStore.revision}:${lastBroadcastVersion}:${keyStatus.configured ? 1 : 0}:${keyStatus.masked}`,
  };
}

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
    const timer = setTimeout(() => { session.pending.delete(id); reject(new Error('CDP timeout')); }, 4500);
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
    } catch { /* Never log protocol payloads or API keys. */ }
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
    log('Attached CN title controller');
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
    const payload = buildPayload(version);
    const syncKey = `${payload.supported ? 1 : 0}:${payload.revision}:${payload.busy.join(',')}`;
    if (!force && syncKey === session.lastSyncKey) return;
    await session.send('Runtime.evaluate', { expression: `${CLIENT}?.update(${JSON.stringify(payload)})` });
    session.lastSyncKey = syncKey;
  } catch {} finally {
    session.busy = false;
  }
}

function broadcastSync() {
  const version = installedVersion();
  for (const s of sessions.values()) {
    s.lastSyncKey = '';
    void sync(s, version, { force: true });
  }
}

async function handleRequest(session, requestId, contextId) {
  let result;
  const version = installedVersion();
  try {
    if (!isSupported(version)) {
      throw new Error(`当前 Antigravity 版本（${version || '未知'}）低于 2.32.0，暂不支持。`);
    }
    const read = await session.send('Runtime.evaluate', {
      expression: `${CLIENT}?.takeRequest(${JSON.stringify(requestId)})`,
      returnByValue: true,
      contextId,
    });
    const request = read.result?.value;
    if (!request || request.requestId !== requestId) return;

    if (request.action === 'sync') {
      session.lastSyncKey = '';
      await sync(session, version, { force: true });
      result = { ok: true, action: 'sync' };
    } else if (request.action === 'updateConfig') {
      const updated = configStore.update(request.patch || {});
      keychain.configure({
        service: configStore.config.keychainService,
        account: configStore.config.keychainAccount,
      });
      if (updated.changed) {
        log(`Config updated (mode=${updated.config.mode}, focus=${updated.config.focusStrategy}, model=${updated.config.model}, thinking=${updated.config.thinkingLevel}, turns=${updated.config.updateEveryTurns})`);
        broadcastSync();
      }
      result = { ok: true, action: 'updateConfig', ...updated };
    } else if (request.action === 'saveApiKey') {
      const status = keychain.saveKey(request.apiKey, configStore.config.keychainAccount);
      log(`Saved Gemini API key to Keychain (${status.account}, ${status.masked})`);
      broadcastSync();
      result = { ok: true, action: 'saveApiKey', keyStatus: status };
    } else if (request.action === 'testConnection') {
      keychain.invalidate();
      const test = await engine.runConnectionTest();
      log(`Connection test OK (${test.model}/${test.thinkingLevel}, ${test.elapsedMs}ms)`);
      broadcastSync();
      result = { ok: true, action: 'testConnection', ...test };
    } else if (request.action === 'summarize') {
      result = await engine.summarizeManual(session.hub, request.cascadeId);
    } else if (request.action === 'toggleLock') {
      const cid = request.cascadeId;
      if (!isValidUuid(cid)) throw new Error('无效的会话编号');
      const cur = stateStore.get(cid);
      const nextLocked = typeof request.locked === 'boolean' ? request.locked : !cur?.locked;
      const rec = stateStore.setLocked(cid, nextLocked, nextLocked ? 'manual-lock' : '');
      log(`${nextLocked ? 'Locked' : 'Unlocked'} auto-title for ${cid.slice(0, 8)}…`);
      broadcastSync();
      result = { ok: true, action: 'toggleLock', cascadeId: cid, locked: rec.locked };
    } else {
      throw new Error('不支持的操作请求');
    }
  } catch (error) {
    result = { error: error?.message || '操作失败，请稍后再试。' };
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
    await engine.pollAuto(hubs[0]);

    const port = Number(fs.readFileSync(path.join(appSupport, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return;

    const targets = (await r.json()).filter(t => {
      try {
        const u = new URL(t.url);
        return t.type === 'page'
          && ['127.0.0.1', 'localhost'].includes(u.hostname)
          && hubs.some(h => [String(h.httpPort), String(h.httpsPort)].includes(u.port));
      } catch {
        return false;
      }
    });

    const ids = new Set(targets.map(t => t.id));
    for (const [id, s] of sessions) {
      if (!ids.has(id)) { s.ws.close(); sessions.delete(id); }
    }

    const version = installedVersion();
    for (const target of targets) {
      const targetPort = new URL(target.url).port;
      const hub = hubs.find(h => [String(h.httpPort), String(h.httpsPort)].includes(targetPort));
      if (!hub) continue;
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
    if (s.scriptId) {
      await s.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.scriptId }).catch(() => {});
    }
    await s.send('Runtime.removeBinding', { name: BINDING }).catch(() => {});
    s.ws.close();
  }
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

const ks = keychain.status();
log(`Antigravity CN Title 1.0.0 started (mode=${configStore.config.mode}, model=${configStore.config.model}, thinking=${configStore.config.thinkingLevel}, key=${ks.configured ? `${ks.source}:${ks.masked}` : 'unset'})`);
const timer = setInterval(tick, 1500);
await tick();
