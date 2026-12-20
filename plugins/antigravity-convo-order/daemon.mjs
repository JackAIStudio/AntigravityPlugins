import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installConversationOrder } from './client.mjs';
import { createOrderModel } from './order.mjs';
import { discoverHubs, installedVersion, isSupported } from './runtime.mjs';

const VERSION = '2.0.1';
const BUILD = '2.0.1-1';
const dataRoot = path.join(os.homedir(), '.gemini/antigravity');
const appSupport = path.join(os.homedir(), 'Library/Application Support/Antigravity');
const source = `(${installConversationOrder})(window, (${createOrderModel})())`;
const sessions = new Map();
const CLIENT = 'window.__antigravityConvoOrderV1';
const log = text => console.log(`${new Date().toISOString()} ${text}`);
let ticking = false;
let stopped = false;

async function attach(target, hub) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const session = { ws, hub, origin: new URL(target.url).origin, seq: 0, pending: new Map() };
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

    if (stopped) { ws.close(); return session; }
    sessions.set(target.id, session);
    log('Connected to Antigravity sidebar');
    return session;
  } catch (error) {
    ws.close();
    throw error;
  }
}

async function sync(session) {
  const guard = `location.origin === ${JSON.stringify(session.origin)} && document.readyState !== 'loading' && window.__APP_CONFIG__?.productName === 'antigravity' && ${CLIENT}?.build !== ${JSON.stringify(BUILD)}`;
  const probe = await session.send('Runtime.evaluate', { expression: guard, returnByValue: true });
  if (!stopped && probe.result?.value) {
    await session.send('Runtime.evaluate', { expression: `if (${guard}) { ${source} }` });
  }
}

async function tick() {
  if (ticking || stopped) return;
  ticking = true;
  try {
    const hubs = discoverHubs(dataRoot);
    if (!hubs.length || !isSupported(installedVersion())) return;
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
      await sync(session);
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
    s.ws.close();
  }
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
log(`Antigravity Convo Order ${VERSION} started; local only`);
const timer = setInterval(tick, 2000);
await tick();
