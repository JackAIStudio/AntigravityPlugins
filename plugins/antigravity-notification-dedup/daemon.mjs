import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NotificationDedupArbiter,
  discoverHubs,
  installedVersion,
  isSupported,
  isValidUuid,
} from './notification-dedup.mjs';

const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const dataRoot = path.join(os.homedir(), '.gemini/antigravity');
const appSupport = path.join(os.homedir(), 'Library/Application Support/Antigravity');
const support = path.join(os.homedir(), 'Library/Application Support/Antigravity Notification Dedup');
const statsFile = path.join(support, 'stats.json');
const clientSource = fs.readFileSync(path.join(sourceDir, 'client.js'), 'utf8');

const arbiter = new NotificationDedupArbiter();
const sessions = new Map();
const BINDING = '__antigravityNotifDedupRequestV1';
const CLIENT = 'window.__antigravityNotifDedupV1';
const log = text => console.log(`${new Date().toISOString()} ${text}`);

let ticking = false;
let stopped = false;
let statsDirty = false;
const startedAt = new Date().toISOString();

function persistStats() {
  try {
    fs.mkdirSync(support, { recursive: true, mode: 0o700 });
    const snapshot = {
      startedAt,
      updatedAt: new Date().toISOString(),
      attachedWindows: sessions.size,
      ...arbiter.stats(),
    };
    const tmp = `${statsFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, statsFile);
    statsDirty = false;
  } catch {}
}

function shortCascade(id) {
  return typeof id === 'string' && id.length >= 8 ? `${id.slice(0, 8)}…` : 'none';
}

async function attach(target, hub) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const session = {
    targetId: target.id,
    ws,
    hub,
    origin: new URL(target.url).origin,
    seq: 0,
    pending: new Map(),
    contexts: new Set(),
    busy: false,
    scriptId: null,
    windowState: null,
  };

  session.send = (method, params = {}, timeoutMs = 4000) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(new Error('Disconnected'));
    const id = ++session.seq;
    const timer = setTimeout(() => {
      session.pending.delete(id);
      reject(new Error('CDP timeout'));
    }, timeoutMs);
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
      if (msg.method === 'Runtime.executionContextDestroyed') {
        session.contexts.delete(msg.params.executionContextId);
      }
      if (msg.method === 'Runtime.executionContextsCleared') {
        session.contexts.clear();
      }
      if (
        msg.method === 'Runtime.bindingCalled'
        && msg.params.name === BINDING
        && session.contexts.has(msg.params.executionContextId)
        && isValidUuid(msg.params.payload || '')
      ) {
        void handleRequest(session, msg.params.payload, msg.params.executionContextId);
      }
    } catch {
      /* Never log raw conversation text or protocol payloads. */
    }
  });

  ws.addEventListener('close', () => {
    for (const p of session.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Disconnected'));
    }
    session.pending.clear();
    if (sessions.get(target.id) === session) {
      sessions.delete(target.id);
      statsDirty = true;
    }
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
    const guardedSource = `if(location.origin===${JSON.stringify(session.origin)}){${clientSource}\n}`;
    session.scriptId = (await session.send('Page.addScriptToEvaluateOnNewDocument', { source: guardedSource })).identifier;
    await session.send('Runtime.evaluate', { expression: guardedSource });
    sessions.set(target.id, session);
    statsDirty = true;
    log(`Attached notification dedup controller (windows=${sessions.size})`);
    return session;
  } catch (error) {
    ws.close();
    throw error;
  }
}

async function collectFreshWindowStates() {
  const list = [...sessions.values()];
  const states = await Promise.all(list.map(async s => {
    if (s.ws.readyState !== WebSocket.OPEN) return s.windowState;
    try {
      const res = await s.send('Runtime.evaluate', {
        expression: `${CLIENT}?.getState()`,
        returnByValue: true,
      }, 150);
      const fresh = res.result?.value;
      if (fresh && typeof fresh === 'object') {
        s.windowState = fresh;
        return fresh;
      }
    } catch {}
    return s.windowState;
  }));
  return states.filter(Boolean);
}

async function handleRequest(session, requestId, contextId) {
  let response = { allow: true, reason: 'fail_open' };
  try {
    const read = await session.send('Runtime.evaluate', {
      expression: `${CLIENT}?.takeRequest(${JSON.stringify(requestId)})`,
      returnByValue: true,
      contextId,
    }, 500);
    const req = read.result?.value;
    if (!req || req.requestId !== requestId) return;
    if (req.state && typeof req.state === 'object') {
      session.windowState = req.state;
    }

    if (req.action === 'reportState') {
      response = { ok: true };
    } else if (req.action === 'acquireNotification') {
      // 第一阶段：Node 单线程内立即同步原子抢锁，杜绝多窗口毫秒级并发竞态
      const reservation = arbiter.reserveNotification({ options: req.options, now: Date.now() });
      if (!reservation.reserved) {
        response = { allow: false, reason: reservation.reason };
        statsDirty = true;
      } else {
        // 第二阶段：仅对唯一抢到锁的请求实时核验是否有任意窗口正聚焦查看同一会话
        const activeWindows = reservation.cascadeId
          ? await collectFreshWindowStates()
          : [...sessions.values()].map(s => s.windowState).filter(Boolean);

        if (session.ws.readyState !== WebSocket.OPEN) {
          arbiter.rollbackReservation(reservation);
          return;
        }
        response = arbiter.finalizeNotification(reservation, { activeWindows, now: Date.now() });
        statsDirty = true;
        if (response.allow) {
          log(`Allowed 1 notification (cascade=${shortCascade(response.cascadeId)}, windows=${sessions.size})`);
        } else if (response.reason === 'focused_in_window') {
          log(`Suppressed background notification for focused cascade=${shortCascade(response.cascadeId)}`);
        }
      }
    } else if (req.action === 'acquireSound') {
      const activeWindows = [...sessions.values()].map(s => s.windowState).filter(Boolean);
      response = arbiter.acquireSound({
        soundFile: req.soundFile,
        cascadeId: req.cascadeId,
        activeWindows,
        now: Date.now(),
      });
      statsDirty = true;
    }
  } catch {
    response = { allow: true, reason: 'fail_open' };
  }

  await session.send('Runtime.evaluate', {
    expression: `${CLIENT}?.complete(${JSON.stringify(requestId)},${JSON.stringify(response)})`,
    contextId,
  }, 500).catch(() => {});
}

async function sync(session) {
  if (session.busy) return;
  session.busy = true;
  try {
    const res = await session.send('Runtime.evaluate', {
      expression: `${CLIENT}?.inspect()`,
      returnByValue: true,
    }, 1500);
    const view = res.result?.value;
    if (!view?.active) {
      const guardedSource = `if(location.origin===${JSON.stringify(session.origin)}){${clientSource}\n}`;
      await session.send('Runtime.evaluate', { expression: guardedSource }, 1500);
      return;
    }
    if (view.state) session.windowState = view.state;
  } catch {} finally {
    session.busy = false;
  }
}

async function tick() {
  if (ticking || stopped) return;
  ticking = true;
  try {
    const version = installedVersion();
    if (version && !isSupported(version)) return;
    const hubs = discoverHubs(dataRoot);
    if (!hubs.length) return;
    const portFile = path.join(appSupport, 'DevToolsActivePort');
    if (!fs.existsSync(portFile)) return;
    const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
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
      if (!ids.has(id)) {
        s.ws.close();
        sessions.delete(id);
        statsDirty = true;
      }
    }
    for (const target of targets) {
      const targetPort = new URL(target.url).port;
      const hub = hubs.find(h => [String(h.httpPort), String(h.httpsPort)].includes(targetPort));
      let session = sessions.get(target.id);
      if (session && session.hub.pid !== hub.pid) {
        session.ws.close();
        sessions.delete(target.id);
        session = null;
        statsDirty = true;
      }
      session ||= await attach(target, hub);
      await sync(session);
    }
    if (statsDirty) persistStats();
  } catch {} finally {
    ticking = false;
  }
}

async function shutdown() {
  if (stopped) return;
  stopped = true;
  clearInterval(timer);
  persistStats();
  for (const s of sessions.values()) {
    await s.send('Runtime.evaluate', { expression: `${CLIENT}?.remove()` }, 1000).catch(() => {});
    if (s.scriptId) {
      await s.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.scriptId }, 1000).catch(() => {});
    }
    await s.send('Runtime.removeBinding', { name: BINDING }, 1000).catch(() => {});
    s.ws.close();
  }
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
log('Antigravity Notification Dedup 1.0.0 started; local only');
persistStats();
const timer = setInterval(tick, 1500);
await tick();
